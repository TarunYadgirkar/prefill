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
  // Page rules that match the host (e.g. `body ~ div { line-height: 0 }`) outrank :host, so reset inline.
  host.style.cssText =
    "all:initial!important;position:fixed!important;top:0!important;left:0!important;width:0!important;height:0!important;z-index:2147483647!important;pointer-events:none!important;";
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
