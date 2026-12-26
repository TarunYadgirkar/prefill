import { visibleArea } from "./viewport";

const POLL_MS = 100;
// Finding every shadow root takes a while on a large page. A longer wait than SETTLE_MS would miss a cover
// that goes away just before the click.
const ROOTS_POLL_MS = 200;
const CAN_HOST_SHADOW = /-|^(?:article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/u;
const TOP_LAYER = ":popover-open, :modal, :fullscreen";
const BUTTONS = ".pf-pill button, .pf-picker-item, .pf-commit-btn";
// The largest z-index there is, which Prefill's box uses.
const MAX_Z = 2147483647;
const LETTER = /\S/u;
// Nothing smaller can hide a button.
const ICON_PX = 24;
const THICK_PX = 8;
const ANYWHERE = 1e6;
// Boxes in boxes can add up to Infinity, and an area without an end overlaps nothing.
const LARGEST_SCALE = 1e25;
// Chrome writes large numbers as 3.35544e+07px.
const NUMBER = String.raw`-?[\d.]+(?:e[+-]?\d+)?`;
const NUMBERS = new RegExp(NUMBER, "gu");
const SIZES = new RegExp(`(${NUMBER})(px|%)`, "gu");
// Computed shadows read "rgb(0, 0, 0) 1px 2px 3px 4px": how far they are moved, blur and, around a box, spread.
const SHADOWS = new RegExp(String.raw`([a-z]+\([^()]*\)) (${NUMBER})px (${NUMBER})px (${NUMBER})px(?: (${NUMBER})px)?( inset)?`, "gu");

function filterAmount(filter: string, names: RegExp, most = 1): number {
  return [...filter.matchAll(/([a-z-]+)\(([\d.]+)(%?)\)/giu)]
    .filter(([, name]) => names.test(name!))
    .reduce((product, [, name, value, percent]) => {
      const amount = Math.min(most, Number(value) / (percent ? 100 : 1));
      // Halfway inverted, every color is the same gray.
      return product * (name!.toLowerCase() === "invert" ? Math.abs(1 - 2 * amount) : amount);
    }, 1);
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
  if (filterAmount(filter, /^opacity$/iu) < 0.9 || filterAmount(filter, /^(?:brightness|contrast|invert)$/iu) < 0.3) return true;
  // Much brighter, the buttons are as white as the page.
  if (filterAmount(filter, /^brightness$/iu, Infinity) > 2) return true;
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

export function contains(rect: DOMRect, x: number, y: number): boolean {
  return rect.left <= x && rect.right >= x && rect.top <= y && rect.bottom >= y;
}

// Looks at random places, so that a cover can't leave holes for them.
export function isMostly(area: DOMRect, isCoveredAt: (x: number, y: number) => boolean): boolean {
  const thirds = [0, 1, 2];
  return thirds.flatMap((i) => thirds.map((j) => isCoveredAt(
    area.left + area.width * (i + Math.random()) / 3, area.top + area.height * (j + Math.random()) / 3))).filter(Boolean).length > 4;
}

// A form's boxes stand in for its own properties: with one named "parentElement", form.parentElement is that box.
function real<K extends keyof HTMLElement>(el: Element, key: K): HTMLElement[K] {
  return Reflect.get(Object.getPrototypeOf(el) as object, key, el) as HTMLElement[K];
}

// document.host is the page's own form or picture when one is named "host", and a walk up from there never ends.
export function hostOf(root: Node): Element | null {
  return root instanceof ShadowRoot ? root.host : null;
}

export function parentOf(el: Element): Element | null {
  return real(el, "parentElement") ?? hostOf(el.getRootNode());
}

// Extensions can see into closed shadow roots, except in older Safari, where only open ones are checked.
export function shadowOf(el: Element): ShadowRoot | null {
  const api = (globalThis as { browser?: typeof chrome }).browser ?? globalThis.chrome;
  return (el instanceof HTMLElement ? api?.dom?.openOrClosedShadowRoot?.(el) : null) ?? el.shadowRoot;
}

export function withDescendants(el: Element): Element[] {
  const found: Element[] = [];
  const add = (each: Element): void => {
    found.push(each);
    const shadow = shadowOf(each);
    if (shadow) for (const inner of shadow.querySelectorAll("*")) add(inner);
  };
  add(el);
  for (const inner of el.querySelectorAll("*")) add(inner);
  return found;
}

function shadowRootsIn(root: Document | ShadowRoot): ShadowRoot[] {
  const found: ShadowRoot[] = [];
  for (const el of root.querySelectorAll("*")) {
    const shadow = CAN_HOST_SHADOW.test(el.localName) ? shadowOf(el) : null;
    if (shadow) found.push(shadow, ...shadowRootsIn(shadow));
  }
  return found;
}

function alphaOf(color: string): number {
  return color.includes("(") ? Number(/(?:^rgba\(.*,|\/)\s*([\d.]+)\)$/u.exec(color)?.[1] ?? 1) : 0;
}

export function fills(style: CSSStyleDeclaration, minAlpha: number): boolean {
  return style.backgroundImage.includes("(") || isSet(style.backdropFilter) || alphaOf(style.backgroundColor) > minAlpha;
}

export function isPicture(el: Element): boolean {
  return /^(?:img|video|canvas|svg|iframe|object|embed)$/u.test(el.localName);
}

function isControl(el: Element): boolean {
  return /^(?:input|select|textarea|button|progress|meter)$/u.test(el.localName);
}

// Thick borders, lines between columns, shadows and outlines can cover a button too.
function hasEdges(style: CSSStyleDeclaration, scale: number): boolean {
  return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth,
    style.columnRuleWidth, style.getPropertyValue("row-rule-width")].some((w) => Number.parseFloat(w) * scale >= THICK_PX);
}

function hasThickLine(style: CSSStyleDeclaration, scale: number): boolean {
  if (!isSet(style.textDecorationLine)) return false;
  const fontSize = Number.parseFloat(style.fontSize);
  // A usual line is a tenth as thick as its letters are high.
  return Math.max(fontSize / 10, ...sizesIn(style.getPropertyValue("text-decoration-thickness"), fontSize)) * scale >= THICK_PX;
}

function sizesIn(text: string, percentOf = 0): number[] {
  return [...text.matchAll(SIZES)].map(([, size, unit]) => Math.abs(Number(size)) * (unit === "%" ? percentOf / 100 : 1));
}

function sumOf(sizes: number[]): number {
  return sizes.reduce((sum, size) => sum + size, 0);
}

function edgeReach(style: CSSStyleDeclaration): number {
  const outline = style.outlineStyle === "none" ? "" : `${style.outlineWidth} ${style.outlineOffset}`;
  return Math.max(0, ...sizesIn(`${style.boxShadow} ${style.filter} ${outline}`));
}

// Shadows and outlines can also lie inside of the box.
function drawsInside(style: CSSStyleDeclaration): boolean {
  return (isSet(style.outlineStyle) && Number.parseFloat(style.outlineWidth) > 0) ||
    (style.boxShadow.includes("inset") && sizesIn(style.boxShadow).some((size) => size > 0));
}

function draws(style: CSSStyleDeclaration, scale: number): boolean {
  return fills(style, 0.1) || isSet(style.borderImageSource) || hasEdges(style, scale) || drawsInside(style);
}

interface Edge {
  // How far it is moved, and how much larger than its box it is.
  x: number;
  y: number;
  by: number;
  alpha: number;
}

function shadowsIn(text: string): Edge[] {
  return [...text.matchAll(SHADOWS)].filter(([, , , , , , inset]) => !inset).flatMap(([, color, x, y, blur, spread]) => {
    const edge = { x: Number(x), y: Number(y), by: Number(spread ?? 0), alpha: alphaOf(color!) };
    // The soft edge of one shadow hides little, but those of several add up.
    return Number(blur) > 0 ? [edge, { ...edge, by: edge.by + Number(blur), alpha: edge.alpha * 0.2 }] : [edge];
  });
}

function edgesOf(style: CSSStyleDeclaration): Edge[] {
  const outline = style.outlineStyle === "none" ? 0 : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
  return [...shadowsIn(style.boxShadow), { x: 0, y: 0, by: outline, alpha: alphaOf(style.outlineColor) }]
    .filter(({ x, y, by }) => x !== 0 || y !== 0 || by > 0);
}

function reachOf({ x, y, by }: Edge): number {
  return Math.abs(x) + Math.abs(y) + by;
}

// How much larger than its own pixels a transform draws it. In 3D there is no telling.
function enlargement(style: CSSStyleDeclaration, least = 1): number {
  if (/3d/u.test(style.transform) || /\S \S+ \S/u.test(style.translate) || /\S \S/u.test(style.rotate)) return ANYWHERE;
  const numbersIn = (value: string): number[] => (isSet(value) ? [...value.matchAll(NUMBERS)].map(Number) : []);
  const [a = 1, b = 0, c = 0, d = 1] = numbersIn(style.transform);
  const [x = 1, y = x] = numbersIn(style.scale);
  // Browsers ignore the transform of a box in a line of text and of a table's column.
  const atLeast = /^(?:inline(?!-)|contents|ruby|table-column)/u.test(style.display) ? least : 0;
  return Math.max(atLeast, (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2 * Math.max(Math.abs(x), Math.abs(y))) * (Number.parseFloat(style.zoom) || 1);
}

// Boxes that are or were in the top layer, which is not shrunk with the boxes around them.
const onTop = new WeakSet<Element>();

// There is no telling how large those are drawn.
function isInSlotOrPicture(el: Element): boolean {
  const around = real(el, "parentElement");
  return around instanceof SVGElement || (around !== null && shadowOf(around) !== null);
}

// How much larger than its own pixels a box is drawn: `least` or more, unless it is seen to be smaller.
function scaleOf(el: Element | null, least = 1): number {
  if (!el) return 1;
  const width = real(el, "offsetWidth");
  const height = real(el, "offsetHeight");
  const box = el.getBoundingClientRect();
  const measured = width && height ? Math.max(box.width / width, box.height / height) : 0;
  if (width && height && measured >= least) return measured;
  // The width and height are whole numbers, which say little about a box of a few pixels or one in several lines.
  if (width >= 10 && height >= 10 && el.getClientRects().length < 2) return measured;
  const around = scaleOf(parentOf(el), least);
  const scale = Math.min(LARGEST_SCALE, Math.max(measured, enlargement(el.ownerDocument.defaultView!.getComputedStyle(el), el instanceof SVGElement ? 0 : least) *
    (onTop.has(el) ? Math.max(least, around) : around)));
  return scale < least && isInSlotOrPicture(el) ? least : scale;
}

// On a plane that is tilted away, what is far from its box is drawn larger again.
function scaleAround(el: Element): number {
  const scale = scaleOf(el);
  const isTilted = (box: Element | null): boolean =>
    box !== null && (enlargement(box.ownerDocument.defaultView!.getComputedStyle(box)) >= ANYWHERE || isTilted(parentOf(box)));
  return scale < 1 && isTilted(el) ? 1 : scale;
}

// The most that a box and those around it can enlarge what it draws.
function mostEnlarged(el: Element | null): number {
  if (!el) return 1;
  if (isInSlotOrPicture(el)) return ANYWHERE;
  // Boxes in the top layer are not shrunk with those around them.
  return Math.min(LARGEST_SCALE, Math.max(1, enlargement(el.ownerDocument.defaultView!.getComputedStyle(el))) * mostEnlarged(parentOf(el)));
}

interface Drawn {
  // With no telling how large its box is drawn, it is in one of two places.
  rects: DOMRect[];
  alpha: number;
}

// Clicks go through what a box draws around itself, even when the box takes them.
function drawnAround(el: Element): Drawn[] {
  const edges = edgesOf(el.ownerDocument.defaultView!.getComputedStyle(el));
  if (edges.length === 0) return [];
  const opacity = shownOpacity(el);
  const scales = [scaleOf(el, 0), scaleOf(el)];
  const box = el.getBoundingClientRect();
  return edges.map(({ x, y, by, alpha }) => ({
    rects: scales.map((scale) => new DOMRect(box.x + (x - by) * scale, box.y + (y - by) * scale, box.width + 2 * by * scale, box.height + 2 * by * scale)),
    alpha: alpha * opacity,
  }));
}

// How far from the box each of its looks draws what clicks go through even when the box takes them.
function farReaches(el: Element, style: CSSStyleDeclaration): number[] {
  // A picture keeps what is in it inside.
  const picture = el instanceof SVGElement ? el.ownerSVGElement : null;
  if (picture && el.ownerDocument.defaultView!.getComputedStyle(picture).overflow !== "visible") return [0];
  if (style.filter.includes("url(") || isSet(style.getPropertyValue("-webkit-box-reflect"))) return [ANYWHERE];
  if (isSet(style.borderImageSource) && /[1-9]/u.test(style.borderImageOutset)) return [ANYWHERE];
  // Wavy and double lines take up to four times their thickness, and a reach is doubled for its soft edge.
  const lines = ["-webkit-text-stroke-width", "text-decoration-thickness", "text-decoration-thickness", "text-underline-offset"].map((name) => style.getPropertyValue(name));
  const blur = /blur\([^)]*/u.exec(style.filter)?.[0] ?? "";
  const shown = (text: string): number[] => shadowsIn(text).filter(({ alpha }) => alpha > 0.1).map(reachOf);
  // Each filter also moves what the ones before it drew.
  return [sumOf(shown(style.filter)), Math.max(0, ...shown(style.textShadow)), ...sizesIn(`${blur} ${lines.join(" ")}`, Number.parseFloat(style.fontSize))];
}

// The marker of a list hangs outside of its item. A page can't change how the usual ones look.
function markerReach(el: Element, style: CSSStyleDeclaration): number {
  if (!style.display.includes("list-item")) return 0;
  const marker = el.ownerDocument.defaultView!.getComputedStyle(el, "::marker");
  if (style.listStyleImage.includes("(") || isSet(marker.content)) return ANYWHERE;
  if (style.listStyleType === "none") return 0;
  return /^(?:disc|circle|square|decimal|disclosure-\w+)$/u.test(style.listStyleType) ? 3 * Number.parseFloat(marker.fontSize) : ANYWHERE;
}

// Clicks also go through what is inert. Safari has no property that says so, only the attribute.
function letsClicksThrough(el: Element, style: CSSStyleDeclaration): boolean {
  if (style.pointerEvents === "none") return true;
  const interactivity = style.getPropertyValue("interactivity");
  if (interactivity) return interactivity === "inert";
  for (let cur: Element | null = el; cur; cur = hostOf(cur.getRootNode())) {
    if (cur.closest("[inert]")) return true;
  }
  return false;
}

// Lines are also drawn under spaces, except those that fall away.
function keptText(style: CSSStyleDeclaration): RegExp {
  return /pre|break/u.test(style.whiteSpace) ? /[^]/u : /[^\t\n\f\r ]/u;
}

function textsIn(el: Element, shown: RegExp): Node[] {
  return [...real(el, "childNodes")].filter((n) => n.nodeType === Node.TEXT_NODE && shown.test(n.textContent!));
}

// Text can run out of its box. Spaces count only where they are, not up to what else is in there.
function textBoxes(el: Element, style: CSSStyleDeclaration, isThrown: boolean): DOMRect[] {
  const texts = textsIn(el, LETTER).length > 0 ? [el] : textsIn(el, keptText(style));
  return texts.map((text) => {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(text);
    const box = range.getBoundingClientRect();
    // A page's own font can say that its letters have no height. Where nothing is thrown, they are those of an icon, a turned arrow or a closed menu.
    const size = Number.parseFloat(style.fontSize) * scaleOf(el);
    return isThrown && box.width > 0 && box.height < size / 2 ? new DOMRect(box.x, box.y - size, box.width, box.height + 2 * size) : box;
  });
}

// isRendered can't tell this: it also calls boxes hidden that a page clips to their full size.
export function shownOpacity(el: Element): number {
  let opacity = 1;
  const win = el.ownerDocument.defaultView!;
  if (win.getComputedStyle(el).visibility === "hidden") return 0;
  for (let cur: Element | null = el; cur; cur = parentOf(cur)) {
    const style = win.getComputedStyle(cur);
    if (style.display === "none") return 0;
    opacity *= Number.parseFloat(style.opacity || "1");
  }
  return opacity;
}

function covers(el: Element, rects: DOMRect[]): boolean {
  const style = el.ownerDocument.defaultView!.getComputedStyle(el);
  const far = Math.max(...farReaches(el, style));
  const isThrough = letsClicksThrough(el, style);
  if (far === 0 && !isThrough) return false;
  const scale = scaleOf(el);
  // Chrome stops drawing Prefill's own buttons over a shadow that is enlarged so much.
  if (far > 0 && scale > ANYWHERE) return true;
  if (far * scale >= ICON_PX) return shownOpacity(el) > 0.1 && throwsOver(el, rects);
  return isThrough && isDrawnOver(el, style, edgeReach(style), rects);
}

// A filter draws around all that is in its box, however far out of it that is.
function throwsOver(el: Element, rects: DOMRect[]): boolean {
  const style = el.ownerDocument.defaultView!.getComputedStyle(el);
  // A filter also moves the text shadows, and those move the lines of the text.
  const far = sumOf(farReaches(el, style));
  // Nothing says where the content of a slot is, or the lines of a picture that shows what overflows.
  const isOpenPicture = el instanceof SVGElement && (el.ownerSVGElement !== null || style.overflow.includes("visible"));
  if (far === ANYWHERE || el.localName === "slot" || isOpenPicture) return true;
  // Nor where the line of a text is, since its letters can be moved away from it.
  if (hasThickLine(style, scaleOf(el))) return true;
  const edges = Math.max(0, ...edgesOf(style).map(reachOf));
  // Soft edges are up to twice as wide as their size. Looking at all the boxes around takes long.
  const by = far + edges > 0 ? 2 * (far + edges) * mostEnlarged(el) : 0;
  const around = rects.map(({ x, y, width, height }) => new DOMRect(x - by, y - by, width + 2 * by, height + 2 * by));
  if (isDrawnOver(el, style, edges, around, true) || ["::before", "::after"].some((pseudo) => pseudoCovers(el, pseudo, around, true))) return true;
  if (el instanceof SVGElement) return false;
  return [...(shadowOf(el)?.children ?? []), ...real(el, "children")].some((inner) => throwsOver(inner, around));
}

function isDrawnOver(el: Element, style: CSSStyleDeclaration, edges: number, rects: DOMRect[], isThrown = false): boolean {
  const scale = scaleOf(el);
  const drawn = textBoxes(el, style, isThrown);
  const reach = Math.max(edges && edges * scaleAround(el), markerReach(el, style) * scale);
  if (isPicture(el) || isControl(el) || textsIn(el, LETTER).length > 0 || reach > 0 || draws(style, scale)) {
    const box = el.getBoundingClientRect();
    drawn.push(new DOMRect(box.x - reach, box.y - reach, box.width + 2 * reach, box.height + 2 * reach));
  }
  return drawn.some((area) => area.width > 0 && area.height > 0 && rects.some((rect) => overlaps(area, rect))) && shownOpacity(el) > 0.1;
}

export function hasPseudo(style: CSSStyleDeclaration): boolean {
  return !/^(?:|none|normal)$/u.test(style.content);
}

// Nothing says where a pseudo-element is, so any that is larger than an icon counts.
function pseudoCovers(el: Element, pseudo: string, rects: DOMRect[], isFiltered = false): boolean {
  const style = el.ownerDocument.defaultView!.getComputedStyle(el, pseudo);
  if (pseudo !== "::backdrop" && !hasPseudo(style)) return false;
  if (style.display === "none" || style.visibility === "hidden") return false;
  // The backdrop is not in its box, so the box does not shrink or fade it.
  const isBackdrop = pseudo === "::backdrop";
  if (isBackdrop && (el as HTMLElement).checkVisibility?.() === false) return false;
  const scale = enlargement(style) * (isBackdrop ? Math.max(1, scaleOf(el)) : scaleAround(el));
  const reaches = [...farReaches(el, style), Math.max(0, ...edgesOf(style).filter(({ alpha }) => alpha > 0.1).map(reachOf))];
  const reach = isFiltered ? sumOf(reaches) : Math.max(...reaches);
  const isFar = reach * scale >= ICON_PX;
  const [text = ""] = /["'][^]*["']/u.exec(style.content) ?? [];
  const hasText = (isFiltered ? keptText(style) : LETTER).test(text.replace(/["']/gu, ""));
  const isDrawn = isFar || draws(style, scale) || edgeReach(style) > 0 || hasText || style.content.includes("(");
  if (!isDrawn || (!isFar && !isFiltered && !letsClicksThrough(el, style))) return false;
  if (Number.parseFloat(style.opacity || "1") * (isBackdrop ? 1 : shownOpacity(el)) <= 0.1) return false;
  const sum = (size: string, ...edges: string[]): number =>
    scale * edges.reduce((total, edge) => total + (Number.parseFloat(edge) || 0), Number.parseFloat(size));
  const width = sum(style.width, style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth);
  const height = sum(style.height, style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth);
  if (isFar || edgeReach(style) * scale >= ICON_PX || (hasText && Number.parseFloat(style.fontSize) * scale > ICON_PX)) return true;
  if (!Number.isNaN(width) && !Number.isNaN(height)) return width >= ICON_PX && height >= ICON_PX;
  const box = el.getBoundingClientRect();
  return box.width === 0 || box.height === 0 || rects.some((rect) => overlaps(box, rect));
}

function isSet(value: string | undefined): boolean {
  return Boolean(value) && value !== "none" && value !== "normal";
}

function zIndexOf(style: CSSStyleDeclaration): number {
  return style.position === "static" || style.display === "contents" ? NaN : Number.parseFloat(style.zIndex);
}

interface Place {
  rect: DOMRect;
  since: number;
}

function newPlace(rect: DOMRect): Place {
  const place = { rect, since: Infinity };
  // The second frame starts only after the first was drawn. A page that froze before that still shows what was there.
  requestAnimationFrame(() => requestAnimationFrame(() => (place.since = Date.now())));
  return place;
}

// Zooming in and the keyboard move what is on the screen, too.
function onScreen({ x, y, width, height }: DOMRect): DOMRect {
  const { left, top } = visibleArea();
  const scale = window.visualViewport?.scale ?? 1;
  return new DOMRect((x - left) * scale, (y - top) * scale, width * scale, height * scale);
}

function isNear(a: DOMRect, b: DOMRect): boolean {
  // Prefill's own buttons shrink by 4% while they are pressed.
  const most = 4 + a.width / 50;
  return [a.left - b.left, a.top - b.top, a.right - b.right, a.bottom - b.bottom].every((moved) => Math.abs(moved) <= most);
}

// A page can fade, move or cover Prefill's own buttons so that a real click meant for the page lands on them.
// Clicks count only after the buttons have been in plain view for a moment.
export class ClickGuard {
  static SETTLE_MS = 350;

  private hiddenAt = 0;
  // Where each button is, and since when it has been there with nothing of the page on top.
  private places = new Map<EventTarget, Place>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly hostStyle: string;
  private zoom: string;
  private roots: ShadowRoot[] = [];
  private nextRootsAt = 0;

  constructor(private readonly host: HTMLElement, private readonly root: ShadowRoot, private readonly openRects: () => DOMRect[]) {
    this.hostStyle = host.style.cssText;
    this.zoom = this.pageStyle().zoom;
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
    this.places.clear();
  }

  allowsClick(target: EventTarget | null): boolean {
    this.nextRootsAt = 0;
    this.check();
    const since = this.places.get(target!)?.since ?? 0;
    return Date.now() - Math.max(this.hiddenAt, since) >= ClickGuard.SETTLE_MS;
  }

  private check(): void {
    let isHidden = true;
    try {
      const wasTampered = this.wasTampered();
      const top = this.topLayer();
      const above = [...this.siblingsAbove(), ...top].flatMap(withDescendants);
      this.trackButtons(above.flatMap(drawnAround));
      isHidden = wasTampered || this.isPageFaded() || this.isCovered(top, above);
    } catch {
      // A page can make looking at it fail.
    }
    if (isHidden) this.hiddenAt = Date.now();
  }

  // A box that takes clicks can go away under the pointer, just before the click.
  private trackButtons(drawn: Drawn[]): void {
    const doc = this.host.ownerDocument;
    const isTaken = (x: number, y: number): boolean => {
      const target = doc.elementFromPoint(x, y);
      return (target !== null && target !== this.host) ||
        drawn.reduce((left, { rects, alpha }) => (rects.some((rect) => contains(rect, x, y)) ? left * (1 - alpha) : left), 1) < 0.5;
    };
    const before = [...this.places.values()];
    this.places = new Map([...this.root.querySelectorAll(BUTTONS)].map((button) => {
      const rect = button.getBoundingClientRect();
      const at = onScreen(rect);
      const known = before.find((place) => isNear(place.rect, at));
      return [button, known && !isMostly(rect, isTaken) ? known : newPlace(at)];
    }));
  }

  private wasTampered(): boolean {
    const top = this.host.ownerDocument.documentElement;
    if (this.host.style.cssText === this.hostStyle && this.host.parentElement === top) return false;
    this.host.style.cssText = this.hostStyle;
    if (this.host.parentElement !== top) top.append(this.host);
    return true;
  }

  private pageStyle(): CSSStyleDeclaration {
    const doc = this.host.ownerDocument;
    return doc.defaultView!.getComputedStyle(doc.documentElement);
  }

  private isPageFaded(): boolean {
    const style = this.pageStyle();
    // Some sites are zoomed a little all the time; only a change moves the buttons.
    const { zoom } = this;
    this.zoom = style.zoom;
    const scale = Number.parseFloat(style.zoom || "1");
    return Number.parseFloat(style.opacity || "1") < 0.9 || filterHides(style.filter, this.host.ownerDocument) ||
      zoom !== style.zoom || scale < 0.5 || scale > 2 ||
      [style.clipPath, style.transform, style.translate, style.scale, style.rotate, style.offsetPath, style.maskImage,
        style.webkitMaskBoxImageSource, style.getPropertyValue("-webkit-box-reflect"), style.mixBlendMode].some(isSet);
  }

  private everywhere(selector: string): Element[] {
    const doc = this.host.ownerDocument;
    if (Date.now() >= this.nextRootsAt) {
      this.roots = shadowRootsIn(doc);
      this.nextRootsAt = Date.now() + ROOTS_POLL_MS;
    }
    try {
      return [doc, ...this.roots].flatMap((root) => [...root.querySelectorAll(selector)]);
    } catch {
      // Older engines do not know every selector.
      return [];
    }
  }

  // Only the top layer and what comes after the host can draw over it, or what `order` moves there.
  private siblingsAbove(): Element[] {
    const siblings = [...this.host.parentElement!.children];
    const at = siblings.indexOf(this.host);
    return siblings.filter((el, i) => {
      const style = this.host.ownerDocument.defaultView!.getComputedStyle(el);
      // Everything in a box with a lower z-index stays below the host.
      return (i > at || Number(style.order) > 0) && !(zIndexOf(style) < MAX_Z);
    });
  }

  private topLayer(): Element[] {
    const open = this.everywhere(TOP_LAYER);
    const doc = this.host.ownerDocument;
    // A popover stays on top until its transition ends, which can take as long as the page likes.
    const closing = [doc, ...this.roots].flatMap((root) => root.getAnimations?.() ?? [])
      .filter((a) => (a as Partial<CSSTransition>).transitionProperty === "overlay")
      .flatMap((a) => (a.effect as KeyframeEffect | null)?.target ?? []);
    // In full screen the page itself is on top, with Prefill in it.
    const top = [...open, ...closing].filter((el) => el !== doc.documentElement);
    for (const el of top) onTop.add(el);
    return top;
  }

  private isCovered(top: Element[], above: Element[]): boolean {
    const page = this.host.ownerDocument.documentElement;
    const rects = this.openRects();
    const after = this.host.ownerDocument.defaultView!.getComputedStyle(page, "::after");
    if (zIndexOf(after) >= MAX_Z && pseudoCovers(page, "::after", rects)) return true;
    // Its pictures of the page from before are drawn over everything.
    if (this.everywhere(":active-view-transition").length > 0) return true;
    if (top.some((el) => pseudoCovers(el, "::backdrop", rects))) return true;
    return above.some((el) => covers(el, rects) || pseudoCovers(el, "::before", rects) || pseudoCovers(el, "::after", rects));
  }
}
