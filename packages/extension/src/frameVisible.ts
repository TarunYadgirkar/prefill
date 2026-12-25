import { isRendered } from "@prefill/engine";

// A frame cannot see how its parent shows it, so it asks the parent page's content script.
// The answer comes back through the extension, where neither page can forge it.
const CHANNEL = "prefill_frame";
const ANSWER_TIMEOUT_MS = 1500;
const MIN_FRAME_WIDTH = 100;
const MIN_FRAME_HEIGHT = 50;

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
    const inner = el.shadowRoot ? findFrame(el.shadowRoot, source) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

export function isFrameShown(frame: Element): boolean {
  const rect = frame.getBoundingClientRect();
  return rect.width >= MIN_FRAME_WIDTH && rect.height >= MIN_FRAME_HEIGHT && isRendered(frame);
}

// Runs in every frame, also ones Prefill does not fill, because the form can be nested inside them.
export function answerFrameChecks(doc: Document): () => void {
  const onMessage = (ev: MessageEvent): void => {
    const token = (ev.data as { prefillFrame?: unknown } | null)?.prefillFrame;
    if (typeof token !== "string" || !ev.source) return;
    const frame = findFrame(doc, ev.source);
    if (!frame) return;
    void (isFrameShown(frame) ? isFrameVisible() : Promise.resolve(false)).then((visible) =>
      api?.runtime?.sendMessage({ channel: CHANNEL, token, visible }),
    ).catch(() => undefined);
  };
  window.addEventListener("message", onMessage, true);
  return () => window.removeEventListener("message", onMessage, true);
}
