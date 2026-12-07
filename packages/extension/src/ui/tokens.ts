export const SHADOW_CSS = /* css */ `
:host {
  all: initial;
  --pf-canvas: #F4F4F1;
  --pf-surface: #FFFFFF;
  --pf-ink: #16181A;
  --pf-pencil: #5C6166;
  --pf-rule: #DEDED8;
  --pf-fill: #FFDD33;
  --pf-on-fill: #16181A;
  --pf-saved: #1F7A4A;
  --pf-needs: #B85C00;
  --pf-danger: #C4321F;
  --pf-hover: rgba(22, 24, 26, 0.05);
  --pf-shadow: 0 14px 36px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(22, 24, 26, 0.08);
  --pf-font-display: "Funnel Display", "Funnel Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --pf-font-sans: "Funnel Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --pf-font-mono: "Spline Sans Mono", ui-monospace, SFMono-Regular, monospace;
  font-family: var(--pf-font-sans);
  color: var(--pf-ink);
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :host {
    --pf-canvas: #1A1C1E;
    --pf-surface: #222528;
    --pf-ink: #ECEDE8;
    --pf-pencil: #9BA1A6;
    --pf-rule: #2E3235;
    --pf-fill: #F5D547;
    --pf-on-fill: #16181A;
    --pf-saved: #6CCB8E;
    --pf-needs: #F2A04A;
    --pf-danger: #FF7A66;
    --pf-hover: rgba(236, 237, 232, 0.07);
    --pf-shadow: 0 16px 40px rgba(0, 0, 0, 0.48), 0 2px 10px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(236, 237, 232, 0.10);
  }
}

*, *::before, *::after {
  box-sizing: border-box;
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
  .pf-btn, .pf-drawer, .pf-picker, .pf-pill {
    transition: none !important;
    animation: none !important;
  }
}

/* Field Picker */
.pf-picker {
  position: fixed;
  z-index: 2147483646;
  width: min(320px, calc(100vw - 16px));
  background: var(--pf-surface);
  color: var(--pf-ink);
  border-radius: 10px;
  box-shadow: var(--pf-shadow);
  overflow: hidden;
  font-family: var(--pf-font-sans);
}

.pf-picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  background: var(--pf-canvas);
  border-bottom: 1px solid var(--pf-rule);
  font-family: var(--pf-font-mono);
  font-size: 11px;
  color: var(--pf-pencil);
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.pf-picker-list {
  max-height: 220px;
  overflow-y: auto;
}

.pf-picker-item {
  width: 100%;
  text-align: start;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--pf-rule);
}

.pf-picker-item:last-child {
  border-bottom: 0;
}

.pf-picker-item:hover, .pf-picker-item[data-active="true"] {
  background: var(--pf-hover);
}

.pf-picker-val {
  font-size: 14px;
  font-weight: 500;
  color: var(--pf-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pf-picker-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--pf-font-mono);
  font-size: 11px;
  color: var(--pf-pencil);
}

.pf-pin-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--pf-fill);
  display: inline-block;
}

/* Split Pill */
.pf-pill {
  position: fixed;
  z-index: 2147483646;
  display: inline-flex;
  align-items: stretch;
  border-radius: 999px;
  box-shadow: var(--pf-shadow);
  overflow: hidden;
  font-family: var(--pf-font-sans);
}

.pf-pill-primary {
  background: var(--pf-fill);
  color: var(--pf-on-fill);
  font-size: 13px;
  font-weight: 600;
  padding: 6px 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.pf-pill-primary[data-done="true"] {
  background: var(--pf-surface);
  color: var(--pf-ink);
}

.pf-pill-secondary {
  background: var(--pf-surface);
  color: var(--pf-ink);
  border-inline-start: 1px solid var(--pf-rule);
  font-size: 12px;
  font-weight: 500;
  padding: 6px 11px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pf-pill-secondary:hover {
  background: var(--pf-hover);
}

.pf-pill-badge {
  font-family: var(--pf-font-mono);
  font-size: 11px;
  color: var(--pf-needs);
  font-weight: 600;
}

/* Stage & Commit Drawer */
.pf-drawer {
  position: fixed;
  z-index: 2147483647;
  right: 16px;
  bottom: 16px;
  width: min(392px, calc(100vw - 24px));
  max-height: min(78vh, 640px);
  background: var(--pf-surface);
  color: var(--pf-ink);
  border-radius: 14px;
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

.pf-drawer-head {
  padding: 12px 16px;
  background: var(--pf-canvas);
  border-bottom: 1px solid var(--pf-rule);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.pf-eyebrow {
  font-family: var(--pf-font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--pf-pencil);
  margin-bottom: 2px;
}

.pf-title {
  font-family: var(--pf-font-display);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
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
}

.pf-section-bar {
  padding: 7px 16px;
  background: var(--pf-canvas);
  border-bottom: 1px solid var(--pf-rule);
  font-family: var(--pf-font-mono);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.03em;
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
  padding: 10px 16px;
  border-bottom: 1px solid var(--pf-rule);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pf-ledger-row {
  padding: 9px 16px;
  border-bottom: 1px solid var(--pf-rule);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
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
  font-family: var(--pf-font-mono);
  font-size: 10px;
  color: var(--pf-pencil);
}

.pf-swap-btn {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--pf-rule);
  font-family: var(--pf-font-mono);
  font-size: 11px;
  color: var(--pf-ink);
  background: var(--pf-canvas);
  white-space: nowrap;
}

.pf-swap-btn:hover {
  background: var(--pf-hover);
}

.pf-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid var(--pf-rule);
  background: var(--pf-canvas);
  color: var(--pf-ink);
  font-family: var(--pf-font-sans);
  font-size: 14px;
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
  font-family: var(--pf-font-mono);
  font-size: 11px;
  color: var(--pf-pencil);
  cursor: pointer;
}

.pf-drawer-foot {
  padding: 12px 16px;
  background: var(--pf-canvas);
  border-top: 1px solid var(--pf-rule);
  display: flex;
  gap: 8px;
}

.pf-commit-btn {
  flex: 1 1 auto;
  padding: 10px 14px;
  border-radius: 9px;
  background: var(--pf-fill);
  color: var(--pf-on-fill);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.pf-undo-btn {
  padding: 10px 14px;
  border-radius: 9px;
  background: var(--pf-surface);
  border: 1px solid var(--pf-rule);
  color: var(--pf-ink);
  font-size: 14px;
  font-weight: 500;
}
`;

let fontsInjected = false;

export function ensurePageFonts(doc: Document): void {
  if (fontsInjected) return;
  fontsInjected = true;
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
  } catch {
    // Skip font injection in non-extension test environments.
  }
}
