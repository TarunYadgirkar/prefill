import { isRendered } from "@prefill/engine";

const POLL_MS = 100;
const HIDING_FILTER = /opacity|blur|url|(?:brightness|contrast)\(0/iu;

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
    return Number.parseFloat(style.opacity || "1") < 0.9 || HIDING_FILTER.test(style.filter) ||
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
