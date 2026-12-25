const STYLES = /* css */ `
:host {
  all: initial;
  --pf-canvas: #242424;
  --pf-surface: #2D2D2D;
  --pf-surface-subtle: #383838;
  --pf-ink: #F2F2F2;
  --pf-pencil: #9B9B9B;
  --pf-rule: #3C3C3C;
  --pf-fill: #4F78DD;
  --pf-fill-hover: #5D85E8;
  --pf-fill-soft: #2F3850;
  --pf-accent-text: #93B0F5;
  --pf-on-fill: #FFFFFF;
  --pf-saved: #8FCB9F;
  --pf-needs: #E0B474;
  --pf-danger: #E8877C;
  --pf-hover: rgba(255, 255, 255, 0.06);
  --pf-shadow: 0 12px 32px rgba(0, 0, 0, 0.35), 0 0 0 1px rgba(255, 255, 255, 0.08);
  --pf-font-display: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --pf-font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --pf-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-family: var(--pf-font-sans);
  color: var(--pf-ink);
  color-scheme: dark;
  accent-color: var(--pf-fill);
}

*, *::before, *::after {
  box-sizing: border-box;
}

:host > * {
  font-family: var(--pf-font-sans);
  color: var(--pf-ink);
  color-scheme: dark;
  pointer-events: auto;
}

/* In Chrome a page can search the text of a closed shadow root with window.find(), but not generated content. */
[data-text]::before {
  content: attr(data-text);
}

.pf-btn {
  appearance: none;
  border: 0;
  margin: 0;
  font: inherit;
  color: inherit;
  background: transparent;
  cursor: pointer;
  transition: transform 120ms cubic-bezier(0.2, 0, 0, 1), background-color 120ms ease, opacity 120ms ease;
}

.pf-btn:active {
  transform: scale(0.96);
}

.pf-btn:focus-visible, input:focus-visible, select:focus-visible {
  outline: 2px solid var(--pf-fill);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .pf-btn, .pf-drawer, .pf-picker, .pf-pill, .pf-field-undo {
    transition: none !important;
    animation: none !important;
  }
}

/* Field Picker */
.pf-picker {
  position: fixed;
  z-index: 2147483646;
  min-width: 168px;
  max-width: min(320px, calc(100vw - 16px));
  padding: 4px;
  background: var(--pf-surface);
  color: var(--pf-ink);
  border-radius: 10px;
  box-shadow: var(--pf-shadow);
  font-family: var(--pf-font-sans);
  font-size: 13px;
  max-height: 196px;
  overflow-y: auto;
}

.pf-picker-item {
  width: 100%;
  text-align: start;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  padding: 6px 9px;
  border-radius: 7px;
  line-height: 1.3;
}

.pf-picker-item:hover, .pf-picker-item[data-active="true"] {
  background: var(--pf-fill);
}

.pf-picker-item:hover .pf-picker-val, .pf-picker-item[data-active="true"] .pf-picker-val,
.pf-picker-item:hover .pf-picker-meta, .pf-picker-item[data-active="true"] .pf-picker-meta {
  color: var(--pf-on-fill);
}

.pf-picker-val {
  font-size: 13px;
  color: var(--pf-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.pf-picker-meta {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--pf-pencil);
  white-space: nowrap;
}

/* Split Pill */
.pf-pill {
  position: fixed;
  z-index: 2147483646;
  display: inline-flex;
  align-items: stretch;
  border-radius: 8px;
  background: var(--pf-surface);
  box-shadow: var(--pf-shadow);
  overflow: hidden;
  font-family: var(--pf-font-sans);
  line-height: 1.2;
  padding: 3px;
  gap: 2px;
  cursor: grab;
  user-select: none;
  touch-action: none;
  transition: opacity 160ms ease;
}

.pf-pill[data-dragging="true"] {
  cursor: grabbing;
}

.pf-pill[data-dragging="true"] .pf-btn {
  cursor: grabbing;
}

.pf-pill-primary {
  background: var(--pf-fill);
  color: var(--pf-on-fill);
  font-size: 12px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 6px;
  font-variant-numeric: tabular-nums;
}

.pf-pill-primary:hover {
  background: var(--pf-fill-hover);
}

.pf-pill-primary[data-done="true"] {
  background: transparent;
  color: var(--pf-ink);
  font-weight: 500;
  cursor: default;
}

/* On a narrow screen only the text wraps. */
.pf-pill .pf-btn:not([data-done="true"]) {
  flex-shrink: 0;
}

.pf-pill-note {
  align-self: center;
  color: var(--pf-ink);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 10px;
}

.pf-pill-secondary {
  color: var(--pf-ink);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 9px;
  border-radius: 6px;
}

.pf-pill-secondary:hover {
  color: var(--pf-ink);
  background: var(--pf-hover);
}

.pf-pill-close {
  color: var(--pf-ink);
  opacity: 0.55;
  font-size: 13px;
  line-height: 1;
  padding: 4px 6px;
  border-radius: 6px;
}

.pf-pill-close:hover {
  opacity: 1;
  background: var(--pf-hover);
}

/* Per-field undo */
.pf-field-undo {
  position: fixed;
  z-index: 2147483645;
  font-family: var(--pf-font-sans);
  font-size: 11px;
  line-height: 1;
  padding: 4px 7px;
  border-radius: 6px;
  color: var(--pf-ink);
  background: var(--pf-surface);
  box-shadow: var(--pf-shadow);
}

.pf-field-undo:hover {
  background: var(--pf-hover);
}

/* Stage & Commit Drawer */
.pf-drawer {
  position: fixed;
  z-index: 2147483647;
  right: 16px;
  bottom: 16px;
  width: min(392px, calc(100vw - 24px));
  max-height: min(78vh, 640px);
  background: var(--pf-canvas);
  color: var(--pf-ink);
  border-radius: 12px;
  box-shadow: var(--pf-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: var(--pf-font-sans);
}

@media (max-width: 640px) {
  .pf-drawer {
    left: 8px;
    right: 8px;
    bottom: 8px;
    width: auto;
    max-height: 76vh;
  }
}

/* The title and the button alone would fill what a landscape keyboard leaves. */
.pf-drawer[data-tight] {
  display: block;
  overflow-y: auto;
}

.pf-drawer[data-tight] .pf-drawer-body {
  overflow: visible;
}

.pf-drawer-head {
  padding: 14px 16px 10px;
  background: var(--pf-canvas);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.pf-eyebrow {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--pf-pencil);
  margin-bottom: 2px;
}

.pf-title {
  font-family: var(--pf-font-display);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.15;
  color: var(--pf-ink);
  font-variant-numeric: tabular-nums;
}

.pf-close {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--pf-pencil);
  font-size: 16px;
  flex-shrink: 0;
}

.pf-close:hover {
  background: var(--pf-hover);
  color: var(--pf-ink);
}

.pf-drawer-body {
  overflow-y: auto;
  flex: 1 1 auto;
  padding: 0 12px 12px;
}

.pf-section-bar {
  padding: 12px 4px 6px;
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--pf-pencil);
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.pf-section-bar[data-tone="needs"] {
  color: var(--pf-needs);
}

.pf-row {
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pf-ledger-row {
  padding: 9px 14px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
}

/* Rows between two section bars read as one rounded group. */
.pf-row, .pf-ledger-row {
  background: var(--pf-surface);
  border: 1px solid var(--pf-rule);
  border-top-width: 0;
}

.pf-section-bar + .pf-row, .pf-section-bar + .pf-ledger-row {
  border-top-width: 1px;
  border-top-left-radius: 10px;
  border-top-right-radius: 10px;
}

.pf-row:last-child, .pf-ledger-row:last-child,
.pf-row:has(+ .pf-section-bar), .pf-ledger-row:has(+ .pf-section-bar) {
  border-bottom-left-radius: 10px;
  border-bottom-right-radius: 10px;
}

.pf-row-label {
  font-size: 12px;
  color: var(--pf-pencil);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pf-row-value {
  font-size: 13px;
  font-weight: 500;
  color: var(--pf-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pf-row-meta {
  font-size: 11px;
  color: var(--pf-pencil);
}

.pf-swap-btn,
.pf-add-resume {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--pf-rule);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--pf-ink);
  background: var(--pf-surface-subtle);
  white-space: nowrap;
}

.pf-swap-btn:hover,
.pf-add-resume:hover {
  background: var(--pf-hover);
}

.pf-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid var(--pf-rule);
  background: var(--pf-surface-subtle);
  color: var(--pf-ink);
  font-family: var(--pf-font-sans);
  font-size: 14px;
  scroll-margin: 12px;
}

@media (max-width: 640px) {
  .pf-input {
    font-size: 16px;
  }
}

.pf-save-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--pf-pencil);
  cursor: pointer;
}

.pf-drawer-foot {
  padding: 12px;
  background: var(--pf-canvas);
  border-top: 1px solid var(--pf-rule);
  display: flex;
  gap: 8px;
}

.pf-commit-btn {
  flex: 1 1 auto;
  padding: 9px 14px;
  border-radius: 6px;
  background: var(--pf-fill);
  color: var(--pf-on-fill);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.pf-commit-btn:hover {
  background: var(--pf-fill-hover);
}

.pf-undo-btn {
  padding: 9px 14px;
  border-radius: 6px;
  background: var(--pf-surface-subtle);
  border: 1px solid var(--pf-rule);
  color: var(--pf-ink);
  font-size: 14px;
  font-weight: 500;
}
`;

// CSS.registerProperty on the page changes custom properties even in here, so the rules carry the values themselves.
const TOKENS = new Map([...STYLES.matchAll(/(--pf-[\w-]+): (.+);/gu)].map(([, name, value]) => [name, value]));
export const SHADOW_CSS = STYLES.replace(/var\((--pf-[\w-]+)\)/gu, (_, name: string) => TOKENS.get(name)!);

let fontStyle: HTMLStyleElement | null = null;

export function ensurePageFonts(doc: Document): void {
  if (fontStyle) {
    if (!fontStyle.isConnected) doc.head?.append(fontStyle);
    return;
  }
  const getUrl = (globalThis as { chrome?: typeof chrome; browser?: typeof chrome }).browser?.runtime?.getURL
    ?? globalThis.chrome?.runtime?.getURL;
  if (!getUrl || !doc.head) return;
  try {
    const style = doc.createElement("style");
    style.textContent = `
      @font-face { font-family: "Funnel Display"; src: url("${getUrl("fonts/FunnelDisplay.ttf")}") format("truetype"); font-weight: 300 800; font-display: swap; }
      @font-face { font-family: "Funnel Sans"; src: url("${getUrl("fonts/FunnelSans.ttf")}") format("truetype"); font-weight: 300 800; font-display: swap; }
      @font-face { font-family: "Spline Sans Mono"; src: url("${getUrl("fonts/SplineSansMono.ttf")}") format("truetype"); font-weight: 300 700; font-display: swap; }
    `;
    doc.head.append(style);
    fontStyle = style;
  } catch {
    // Skip font injection in non-extension test environments.
  }
}
