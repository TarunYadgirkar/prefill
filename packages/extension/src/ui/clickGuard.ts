import { isRendered } from "@prefill/engine";

const POLL_MS = 100;

function filterAmount(filter: string, names: RegExp): number {
  return [...filter.matchAll(/([a-z-]+)\(([\d.]+)(%?)\)/giu)]
    .filter(([, name]) => names.test(name!))
    .reduce((product, [, , value, percent]) => product * Math.min(1, Number(value) / (percent ? 100 : 1)), 1);
}

// Dark mode extensions put an SVG filter on the page. It is harmless when it only changes colors,
// keeps everything opaque and still tells black from white.
function isPlainColorFilter(filter: Element): boolean {
  const [matrix] = filter.children;
  if (filter.children.length !== 1 || matrix!.localName.toLowerCase() !== "fecolormatrix" || matrix!.children.length > 0) return false;
  if ([...filter.attributes].some((a) => !/^(?:id|style|class)$/iu.test(a.name))) return false;
  if ([...matrix!.attributes].some((a) => !/^(?:type|values)$/iu.test(a.name))) return false;
  const n = (matrix!.getAttribute("values") ?? "").trim().split(/[\s,]+/u).map(Number);
  if (n.length !== 20 || n.some(Number.isNaN) || n.slice(15).some((v, i) => v !== (i === 3 ? 1 : 0))) return false;
  const shown = (value: number): number => Math.min(1, Math.max(0, value));
  return [0, 5, 10].every((row) => {
    const black = n[row + 3]! + n[row + 4]!;
    return Math.abs(shown(black + n[row]! + n[row + 1]! + n[row + 2]!) - shown(black)) > 0.5;
  });
}

function filterHides(filter: string, doc: Document): boolean {
  if (/blur\((?!0(?:px)?\))/iu.test(filter)) return true;
  if (filterAmount(filter, /^opacity$/iu) < 0.9 || filterAmount(filter, /^(?:brightness|contrast)$/iu) < 0.3) return true;
  return [...filter.matchAll(/url\(\s*["']?([^"')]*)/giu)].some(([, url]) => {
    if (!url!.startsWith("#")) return true;
    // Browsers ignore a filter that is not on the page.
    const target = doc.getElementById(url!.slice(1));
    return target?.localName === "filter" && !isPlainColorFilter(target);
  });
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function paints(el: Element, style: CSSStyleDeclaration): boolean {
  if (/^(?:img|video|canvas|svg|iframe)$/u.test(el.localName) || style.backgroundImage.includes("(")) return true;
  const alpha = /^rgba\(.*,\s*([\d.]+)\)$/u.exec(style.backgroundColor)?.[1];
  return style.backgroundColor.startsWith("rgb") && Number(alpha ?? 1) > 0.1;
}

// A page can fade, move or cover Prefill's own buttons so that a real click meant for the page lands on them.
// Clicks count only after the buttons have been in plain view for a moment.
export class ClickGuard {
  static SETTLE_MS = 350;

  private hiddenAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly hostStyle: string;

  constructor(private readonly host: HTMLElement, private readonly openRects: () => DOMRect[]) {
    this.hostStyle = host.style.cssText;
  }

  watch(): void {
    this.check();
    this.timer ??= setInterval(() => {
      if (this.openRects().length === 0) this.stop();
      else this.check();
    }, POLL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  allowsClick(): boolean {
    this.check();
    return Date.now() - this.hiddenAt >= ClickGuard.SETTLE_MS;
  }

  private check(): void {
    if (this.wasTampered() || this.isPageFaded() || this.isCovered()) this.hiddenAt = Date.now();
  }

  private wasTampered(): boolean {
    const top = this.host.ownerDocument.documentElement;
    if (this.host.style.cssText === this.hostStyle && this.host.parentElement === top) return false;
    this.host.style.cssText = this.hostStyle;
    if (this.host.parentElement !== top) top.append(this.host);
    return true;
  }

  private isPageFaded(): boolean {
    const doc = this.host.ownerDocument;
    const style = doc.defaultView?.getComputedStyle(doc.documentElement);
    if (!style) return false;
    const set = (value: string | undefined): boolean => Boolean(value) && value !== "none";
    return Number.parseFloat(style.opacity || "1") < 0.9 || filterHides(style.filter, doc) ||
      set(style.clipPath) || set(style.transform) || set(style.maskImage);
  }

  // Only the top layer and elements after the host can draw over it; pointer-events: none lets the click through.
  private isCovered(): boolean {
    const doc = this.host.ownerDocument;
    const above: Element[] = [];
    for (let el = this.host.nextElementSibling; el; el = el.nextElementSibling) above.push(el);
    try {
      above.push(...doc.querySelectorAll(":popover-open, :modal, :fullscreen"));
    } catch {
      // Older engines do not know every selector.
    }
    if (above.length === 0) return false;
    const rects = this.openRects();
    return above.flatMap((el) => [el, ...el.querySelectorAll("*")]).some((el) => {
      const style = doc.defaultView?.getComputedStyle(el);
      if (style?.pointerEvents !== "none" || !paints(el, style) || !isRendered(el)) return false;
      const rect = el.getBoundingClientRect();
      return rects.some((open) => overlaps(rect, open));
    });
  }
}
