import { ensurePageFonts, SHADOW_CSS } from "./tokens";

export interface ClosedShadowSurface {
  host: HTMLElement;
  root: ShadowRoot;
  destroy: () => void;
}

export function createClosedSurface(doc: Document): ClosedShadowSurface {
  ensurePageFonts(doc);
  const host = doc.createElement("div");
  host.setAttribute("data-prefill-clean", "ui");
  host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
  const root = host.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = SHADOW_CSS;
  const wrapper = doc.createElement("div");
  wrapper.style.pointerEvents = "auto";
  root.append(style, wrapper);
  (doc.documentElement || doc.body).append(host);
  return {
    host,
    root,
    destroy: () => host.remove(),
  };
}
