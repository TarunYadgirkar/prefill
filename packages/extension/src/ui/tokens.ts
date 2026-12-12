export const SHADOW_CSS = /* css */ `
:host {
  all: initial;
  --pf-canvas: #232220;
  --pf-surface: #1B1A18;
  --pf-surface-subtle: #2A2926;
  --pf-ink: #F2EFE6;
  --pf-pencil: #A39F95;
  --pf-rule: #34322E;
  --pf-fill: #F2EFE6;
  --pf-fill-hover: #FFFFFF;
  --pf-fill-soft: #2C2B28;
  --pf-accent-text: #F2EFE6;
  --pf-on-fill: #1B1A18;
  --pf-saved: #A8CDB1;
  --pf-needs: #D9AE78;
  --pf-danger: #E48C82;
  --pf-hover: rgba(242, 239, 230, 0.07);
  --pf-shadow: 0 10px 28px rgba(0, 0, 0, 0.30), 0 0 0 1px rgba(242, 239, 230, 0.12);
  --pf-font-display: "Iowan Old Style", Charter, "Palatino Linotype", Georgia, serif;
  --pf-font-sans: "Iowan Old Style", Charter, "Palatino Linotype", Georgia, serif;
  --pf-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-family: var(--pf-font-sans);
  color: var(--pf-ink);
  color-scheme: dark;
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
  min-width: 168px;
  max-width: min(320px, calc(100vw - 16px));
  padding: 4px;
  background: var(--pf-surface);
  color: var(--pf-ink);
  border-radius: 10px;
  box-shadow: var(--pf-shadow);
  font-family: var(--pf-font-sans);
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
  background: var(--pf-fill-soft);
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
  border-radius: 999px;
  background: var(--pf-surface);
  box-shadow: var(--pf-shadow);
  overflow: hidden;
  font-family: var(--pf-font-sans);
  line-height: 1.2;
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

.pf-pill-secondary {
  color: var(--pf-pencil);
  font-size: 12px;
  padding: 4px 9px 4px 8px;
}

.pf-pill-secondary:hover {
  color: var(--pf-ink);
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
  background: var(--pf-surface-subtle);
  white-space: nowrap;
}

.pf-swap-btn:hover {
  background: var(--pf-hover);
}

.pf-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--pf-rule);
  background: var(--pf-surface-subtle);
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
  border-radius: 8px;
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
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--pf-surface-subtle);
  border: 1px solid var(--pf-rule);
  color: var(--pf-ink);
  font-size: 14px;
  font-weight: 500;
}
`;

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
