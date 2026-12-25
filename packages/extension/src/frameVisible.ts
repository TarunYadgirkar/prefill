import { isRendered } from "@prefill/engine";
import { fills, hasPseudo, isPicture, shadowOf, shownOpacity, withDescendants } from "./ui/clickGuard";

// A frame cannot see how its parent shows it, so it asks the parent page's content script.
// The answer comes back through the extension, where neither page can forge it.
const CHANNEL = "prefill_frame";
const ANSWER_TIMEOUT_MS = 1500;
const MIN_FRAME_WIDTH = 100;
const MIN_FRAME_HEIGHT = 50;
const COVER_ALPHA = 0.9;

interface FrameAnswer {
  channel?: string;
  token?: string;
  visible?: boolean;
}

const api = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser ?? globalThis.chrome;

export async function isFrameVisible(): Promise<boolean> {
  if (window.top === window) return true;
  const runtime = api?.runtime;
  if (!runtime?.onMessage) return false;
  const token = crypto.randomUUID();
  return new Promise((resolve) => {
    const finish = (visible: boolean): void => {
      clearTimeout(timer);
      runtime.onMessage.removeListener(onAnswer);
      resolve(visible);
    };
    const onAnswer = (msg: FrameAnswer): void => {
      if (msg?.channel === CHANNEL && msg.token === token) finish(msg.visible === true);
    };
    const timer = setTimeout(() => finish(false), ANSWER_TIMEOUT_MS);
    runtime.onMessage.addListener(onAnswer);
    window.parent.postMessage({ prefillFrame: token }, "*");
  });
}

function findFrame(root: ParentNode, source: MessageEventSource): Element | undefined {
  for (const el of root.querySelectorAll("*")) {
    if ((el.localName === "iframe" || el.localName === "frame") && (el as HTMLIFrameElement).contentWindow === source) return el;
    const shadow = shadowOf(el);
    const inner = shadow ? findFrame(shadow, source) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

function isFixed(el: Element): boolean {
  for (let cur: Element | null = el; cur; cur = cur.parentElement ?? (cur.getRootNode() as Partial<ShadowRoot>).host ?? null) {
    if (window.getComputedStyle(cur).position === "fixed") return true;
  }
  return false;
}

function stackAt(root: Document | ShadowRoot, x: number, y: number): Element[] {
  return root.elementsFromPoint(x, y).filter((el) => el.getRootNode() === root).flatMap((el) => {
    const inner = shadowOf(el);
    return inner ? [...stackAt(inner, x, y), el] : [el];
  });
}

// Whether most of what is on screen of the frame has something opaque in front.
function isCovered(frame: Element, rect: DOMRect): boolean {
  const doc = frame.ownerDocument;
  const page = doc.documentElement;
  const hides = (el: Element): boolean => {
    const style = window.getComputedStyle(el);
    // The body's background is drawn behind everything unless the root has its own.
    if (el === page || (el === doc.body && !fills(window.getComputedStyle(page), 0))) return false;
    // A hit on a pseudo-element is reported as one on its element.
    const drawn = [style, ...["::before", "::after"].map((p) => window.getComputedStyle(el, p)).filter(hasPseudo)];
    return (isPicture(el) || drawn.some((s) => fills(s, COVER_ALPHA))) && shownOpacity(el) >= COVER_ALPHA;
  };
  const [left, right] = [Math.max(0, rect.left), Math.min(window.innerWidth, rect.right)];
  const [top, bottom] = [Math.max(0, rect.top), Math.min(window.innerHeight, rect.bottom)];
  // Hit tests skip what lets clicks through, so for a moment nothing does.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("*{pointer-events:auto!important}");
  const sheets = [...doc.adoptedStyleSheets];
  doc.adoptedStyleSheets = [...sheets, sheet];
  try {
    // Inline !important and shadow roots withstand that. Nothing says whether those are in front, so they count.
    const others = withDescendants(page)
      .filter((el) => el !== frame && window.getComputedStyle(el).pointerEvents === "none" && hides(el))
      .map((el) => el.getBoundingClientRect());
    // At random places, so that a cover can't leave holes for them.
    const thirds = [0, 1, 2];
    const covered = thirds.flatMap((i) => thirds.map((j) =>
      [left + (right - left) * (i + Math.random()) / 3, top + (bottom - top) * (j + Math.random()) / 3] as const)).filter(([x, y]) => {
      const stack = stackAt(doc, x, y);
      const at = stack.indexOf(frame);
      return at < 0 || stack.slice(0, at).some(hides) || others.some((r) => r.left <= x && r.right >= x && r.top <= y && r.bottom >= y);
    });
    return covered.length > 4;
  } finally {
    doc.adoptedStyleSheets = sheets;
  }
}

export function isFrameShown(frame: Element): boolean {
  const rect = frame.getBoundingClientRect();
  if (rect.width < MIN_FRAME_WIDTH || rect.height < MIN_FRAME_HEIGHT || !isRendered(frame)) return false;
  if (rect.right <= 0 || rect.left >= window.innerWidth) return false;
  // Scrolling up or down can still show it, unless it stays in place.
  if (rect.bottom <= 0 || rect.top >= window.innerHeight) return !isFixed(frame);
  return !isCovered(frame, rect);
}

// Runs in every frame, also ones Prefill does not fill, because the form can be nested inside them.
// The page sees the tokens too, and could have a visible frame repeat one. So this starts before the page's own
// scripts, which makes it the first to hear each token. Only the first sender counts, and the background passes on
// answers only from the first frame that said it heard the token.
export function answerFrameChecks(doc: Document): () => void {
  const seen = new Set<string>();
  const onMessage = (ev: MessageEvent): void => {
    const token = (ev.data as { prefillFrame?: unknown } | null)?.prefillFrame;
    if (typeof token !== "string" || !ev.source || seen.has(token)) return;
    seen.add(token);
    void api?.runtime?.sendMessage({ channel: CHANNEL, token }).catch(() => undefined);
    const frame = findFrame(doc, ev.source);
    void (frame && isFrameShown(frame) ? isFrameVisible() : Promise.resolve(false)).then((visible) =>
      api?.runtime?.sendMessage({ channel: CHANNEL, token, visible }),
    ).catch(() => undefined);
  };
  window.addEventListener("message", onMessage, true);
  return () => window.removeEventListener("message", onMessage, true);
}
