import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const X = "/Users/tarunyadgirkar/TarunsCode/prefill/.worktrees/wording";
const { chromium } = createRequire(X + "/packages/extension/package.json")("playwright-core");
const O = new URL("..", import.meta.url).pathname;
const exe = process.env.HOME + "/.local/cft/chrome/mac-159.0.8154.59/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

const rr = (x0, y0, x1, y1, r) => `M${x0 + r} ${y0}H${x1 - r}A${r} ${r} 0 0 1 ${x1} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 1 ${x1 - r} ${y1}H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${y0}Z`;
const ring = (x0, y0, x1, y1, r, t) => rr(x0, y0, x1, y1, r) + rr(x0 + t, y0 + t, x1 - t, y1 - t, Math.max(r - t, 0));
// I-beam: stem half-width w, serif half-length s, serif thickness t, fillet f
const beam = (cx, y0, y1, w, s, t, f) => {
  const e = t / 2;
  return `M${cx - s + e} ${y0}H${cx + s - e}A${e} ${e} 0 0 1 ${cx + s - e} ${y0 + t}H${cx + w + f}Q${cx + w} ${y0 + t} ${cx + w} ${y0 + t + f}V${y1 - t - f}Q${cx + w} ${y1 - t} ${cx + w + f} ${y1 - t}H${cx + s - e}A${e} ${e} 0 0 1 ${cx + s - e} ${y1}H${cx - s + e}A${e} ${e} 0 0 1 ${cx - s + e} ${y1 - t}H${cx - w - f}Q${cx - w} ${y1 - t} ${cx - w} ${y1 - t - f}V${y0 + t + f}Q${cx - w} ${y0 + t} ${cx - w - f} ${y0 + t}H${cx - s + e}A${e} ${e} 0 0 1 ${cx - s + e} ${y0}Z`;
};
const sheet = (x0, y0, x1, y1, r, k) => `M${x0 + r} ${y0}H${x1 - k}L${x1} ${y0 + k}V${y1 - r}A${r} ${r} 0 0 1 ${x1 - r} ${y1}H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${y0}Z`;
const fold = (x1, y0, k, r) => `M${x1 - k} ${y0}V${y0 + k - r}A${r} ${r} 0 0 0 ${x1 - k + r} ${y0 + k}H${x1}Z`;

// Layers run back to front. Fills: [light, dark, tinted, extension].
const INK = "#1F3E8F", CUR = "#2E6BF0", PAPER = "#F6F5F0", SOFT = "#A9BCF2", FROST = "#EDF1FD", W = "#FFFFFF";
const EXT = ["#3A64D0", "#2748A6"], ON = "#2A4CAA", PALE = "#C4D2F7";
const paperGround = [["#FBFAF7", "#ECEAE2"], ["#232B45", "#11162A"], ["#2B2B2B", "#121212"], EXT];
const aNext = [INK, SOFT, "#A6A6A6", PALE], aType = [INK, "#7389CC", "#858585", PALE], aCur = [CUR, W, W, W];
const aDone = [INK, FROST, "#F0F0F0", W], aText = [PAPER, "#2A3766", "#3A3A3A", ON];
const a = (next, typing, cursor, done, text) => [["field-next", next, aNext], ["typing", typing, aType], ["cursor", cursor, aCur], ["field-done", done, aDone], ["done-text", text, aText]];
const bSheet = [W, "#DCE4FB", "#E8E8E8", W], bInk = [INK, "#1D2C62", "#1E1E1E", ON], bEdge = ["#7F96D6", "#5B72BE", "#6E6E6E", "#6F8BD8"];
const b = (sheet, filled, text, empty, tick, label) => [["sheet", sheet, bSheet], ["field-filled", filled, bInk], ["filled-text", text, bSheet], ["field-empty", empty, bEdge], ...(tick ? [["checkbox", tick, bInk], ["checkbox-label", label, bEdge]] : [])];
const cText = [INK, SOFT, "#C8C8C8", PALE], cCur = [CUR, W, W, W];
const c = (cursor, ...lines) => [...lines.map((l, i) => [`line-${i + 1}`, l, cText]), ["cursor", cursor, cCur]];
const D = {
  "a-filled-field": {
    ground: paperGround,
    layers: {
      1024: a(ring(144, 536, 880, 800, 72, 40), rr(232, 640, 432, 696, 28), rr(504, 600, 560, 736, 24), rr(144, 224, 880, 488, 72), rr(232, 328, 656, 384, 28)),
      32: a(ring(4, 17, 28, 28, 2.5, 2), rr(8, 21, 13, 24, 1), rr(16, 20, 18, 25, 0), rr(4, 4, 28, 15, 2.5), rr(8, 8, 20, 11, 1)),
      24: a(ring(3, 13, 21, 21, 2, 1), rr(6, 16, 10, 18, 0.7), rr(12, 15, 13, 19, 0), rr(3, 3, 21, 11, 2), rr(6, 6, 15, 8, 0.7)),
      19: a(ring(2, 10, 17, 17, 1.5, 1), rr(4, 13, 7, 14, 0), rr(9, 12, 10, 15, 0), rr(2, 2, 17, 9, 1.5), rr(4, 5, 12, 6, 0)),
      // An outline leaves no room round a 3px cursor at 16px, so the second field is a flat tint.
      16: [
        ["field-next", rr(2, 9, 14, 14, 1.2), ["#BCCAF2", "#4C5F9E", "#626262", "#6C8DE0"]],
        ["typing", rr(4, 11, 6, 12, 0), [INK, W, W, W]],
        ["cursor", rr(8, 10, 9, 13, 0), [INK, W, W, W]],
        ["field-done", rr(2, 2, 14, 7, 1.2), aDone],
        ["done-text", rr(4, 4, 10, 5, 0), aText],
      ],
    },
  },
  "b-the-form": {
    ground: [["#2B4FAE", "#1A357E"], ["#232B45", "#11162A"], ["#2B2B2B", "#121212"], EXT],
    layers: {
      1024: b(rr(176, 136, 848, 888, 72), rr(256, 216, 768, 392, 44), rr(320, 280, 576, 328, 24), ring(256, 448, 768, 624, 44, 32), ring(256, 688, 384, 816, 36, 28), rr(440, 728, 696, 776, 24)),
      32: b(rr(4, 3, 28, 29, 2.5), rr(7, 6, 25, 13, 1.5), rr(9, 9, 18, 10, 0), ring(7, 15, 25, 21, 1.5, 1), ring(7, 23, 11, 27, 0.8, 1), rr(13, 24, 23, 26, 0.5)),
      24: b(rr(3, 2, 21, 22, 2), rr(5, 4, 19, 9, 1), rr(7, 6, 14, 7, 0), ring(5, 11, 19, 16, 1, 1), ring(5, 17, 8, 20, 0.3, 1), rr(10, 18, 17, 19, 0)),
      19: b(rr(2, 2, 17, 17, 1.5), rr(4, 4, 15, 9, 0.8), rr(6, 6, 11, 7, 0), ring(4, 10, 15, 15, 0.8, 1)),
      16: b(rr(2, 1, 14, 15, 1.2), rr(3, 2, 13, 7, 0.6), rr(5, 4, 9, 5, 0), ring(3, 9, 13, 14, 0.6, 1)),
    },
  },
  "c-arriving-text": {
    ground: paperGround,
    layers: {
      1024: c(beam(728, 192, 832, 32, 144, 64, 36), rr(152, 296, 552, 384, 44), rr(152, 468, 448, 556, 44), rr(152, 640, 520, 728, 44)),
      32: c(beam(23, 5, 27, 1, 5, 2, 1), rr(4, 8, 16, 11, 1.2), rr(4, 14, 13, 17, 1.2), rr(4, 20, 15, 23, 1.2)),
      24: c(beam(17, 4, 20, 1, 4, 2, 0.5), rr(3, 6, 12, 8, 0.8), rr(3, 11, 10, 13, 0.8), rr(3, 16, 11, 18, 0.8)),
      19: c(`M10 3H16V4H14V15H16V16H10V15H12V4H10Z`, rr(3, 6, 9, 8, 0.4), rr(3, 11, 8, 13, 0.4)),
      16: c(`M8 2H14V3H12V13H14V14H8V13H10V3H8Z`, rr(2, 5, 7, 7, 0.4), rr(2, 9, 6, 11, 0.4)),
    },
  },
};

const MODES = ["light", "dark", "tinted"];
const squircle = (n) => {
  const p = [];
  for (let i = 0; i < 360; i++) {
    const a = (i * Math.PI) / 180, f = (v) => Math.sign(v) * Math.abs(v) ** (2 / 5);
    p.push(`${((n / 2) * (1 + f(Math.cos(a)))).toFixed(3)} ${((n / 2) * (1 + f(Math.sin(a)))).toFixed(3)}`);
  }
  return "M" + p.join("L") + "Z";
};
const compose = (key, n, mode, masked) => {
  const d = D[key], m = mode === "extension" ? 3 : MODES.indexOf(mode), [a, b] = d.ground[m];
  const shape = !masked ? `<rect id="ground" width="${n}" height="${n}" fill="url(#g)"/>`
    : n === 1024 ? `<path id="ground" d="${squircle(n)}" fill="url(#g)"/>`
    : `<rect id="ground" width="${n}" height="${n}" rx="${n * 0.22}" fill="url(#g)"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 ${n} ${n}">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
${shape}
${d.layers[n].map(([id, p, f]) => `<path id="${id}" fill-rule="evenodd" d="${p}" fill="${f[m]}"/>`).join("\n")}
</svg>
`;
};

const today = (mode) => {
  const [g, bar, pill, stem] = { light: [["#2667FF", "#1244CF"], "#164CE0", "#FFFFFF", "#FFFFFF"], dark: [["#2059E8", "#0D34A8"], "#1242C7", "#F5F9FF", "#F0F5FF"], tinted: [["#2B2B2B", "#121212"], "#3A3A3A", "#FFFFFF", "#F0F0F0"] }[mode];
  const inner = ["pill", "stem", "bar"].map((n) => readFileSync(`${X}/App/AppIcon.icon/Assets/${n}.svg`, "utf8").match(/<rect.*?\/>/)[0].replace("#000", { bar, pill, stem }[n])).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${g[0]}"/><stop offset="1" stop-color="${g[1]}"/></linearGradient></defs><path d="${squircle(1024)}" fill="url(#g)"/>${inner}</svg>`;
};

const uri = (s) => "data:image/svg+xml;base64," + Buffer.from(s).toString("base64");
const png = (f) => "data:image/png;base64," + readFileSync(f).toString("base64");
const browser = await chromium.launch({ executablePath: exe, headless: true });
const ctx = {};
const shot = async (html, w, h, out, dsf = 1) => {
  const p = (ctx[dsf] ??= await (await browser.newContext({ deviceScaleFactor: dsf, viewport: { width: 1500, height: 1300 } })).newPage());
  await p.setContent(`<style>*{box-sizing:border-box;margin:0}body{font-family:-apple-system,system-ui;overflow:hidden}img{display:block}</style><div style="width:${w}px;height:${h}px">${html}</div>`);
  await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await p.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
};
const raster = (svg, s, out) => shot(`<img src="${uri(svg)}" width=${s} height=${s}>`, s, s, out);

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => +v.toFixed(5));
const solid = (h) => ({ solid: `srgb:${hex(h).join(",")},1.00000` });
const grad = (g) => ({ "linear-gradient": g.map((h) => `srgb:${hex(h).join(",")},1.00000`) });
const spec = (v) => [{ value: v[0] }, { appearance: "dark", value: v[1] }, { appearance: "tinted", value: v[2] }];

const keys = Object.keys(D);
for (const k of keys) {
  const dir = `${O}${k}`;
  for (const s of ["svg", "png", "extension", `AppIcon.icon/Assets`]) mkdirSync(`${dir}/${s}`, { recursive: true });
  for (const mode of MODES) {
    writeFileSync(`${dir}/svg/${mode}-1024.svg`, compose(k, 1024, mode, false));
    await raster(compose(k, 1024, mode, false), 1024, `${dir}/png/${mode}-1024.png`);
    await raster(compose(k, 1024, mode, true), 180, `${dir}/png/${mode}-180-masked.png`);
    for (const n of [32, 16]) writeFileSync(`${dir}/svg/${mode}-${n}.svg`, compose(k, n, mode, true));
    for (const n of [32, 16]) await raster(compose(k, n, mode, true), n, `${dir}/png/${mode}-${n}.png`);
  }
  for (const n of [16, 19, 24, 32, 1024]) writeFileSync(`${dir}/svg/extension-${n}.svg`, compose(k, n, "extension", true));
  const ext = (s, n, name) => raster(compose(k, n, "extension", true), s, `${dir}/extension/${name}-${s}.png`);
  for (const [s, n] of [[48, 24], [96, 24], [128, 1024], [256, 1024], [512, 1024]]) await ext(s, n, "icon");
  // Every toolbar size is a whole multiple of a drawing on its own pixel grid.
  for (const [s, n] of [[16, 16], [19, 19], [32, 32], [38, 19], [48, 24], [72, 24]]) await ext(s, n, "toolbar-icon");
  const L = D[k].layers[1024];
  for (const [id, p] of L) writeFileSync(`${dir}/AppIcon.icon/Assets/${id}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><path fill-rule="evenodd" d="${p}" fill="#000"/></svg>\n`);
  writeFileSync(`${dir}/AppIcon.icon/icon.json`, JSON.stringify({
    "fill-specializations": spec(D[k].ground.map(grad)),
    groups: [{
      layers: [...L].reverse().map(([id, , f]) => ({ "image-name": `${id}.svg`, name: id, glass: id === "field-done" || id === "sheet" || (id === "cursor" && k[0] === "c"), "fill-specializations": spec(f.map(solid)) })),
      shadow: { kind: "neutral", opacity: 0.3 }, translucency: { enabled: false, value: 0.1 }, specular: true, lighting: "individual",
    }],
    "supported-platforms": { squares: ["iOS"] },
  }, null, 2) + "\n");
}

// Plain neighbours: generic shapes only, [name, light ground, glyph colour, glyph]
const ictool = "/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool";
const glass = (bundle, rendition, out, tint = []) => execFileSync(ictool, [bundle, "--export-image", "--output-file", out, "--platform", "iOS", "--rendition", rendition, "--width", "60", "--height", "60", "--scale", "3", ...tint]);
const sets = { today: `${X}/App/AppIcon.icon`, ...Object.fromEntries(keys.map((k) => [k, `${O}${k}/AppIcon.icon`])) };
mkdirSync(`${O}glass`, { recursive: true });
for (const [k, b] of Object.entries(sets)) {
  glass(b, "Default", `${O}glass/${k}-light.png`);
  glass(b, "Dark", `${O}glass/${k}-dark.png`);
  glass(b, "TintedDark", `${O}glass/${k}-tinted.png`, ["--tint-color", "0.6", "--tint-strength", "0.75"]);
  glass(b, "ClearLight", `${O}glass/${k}-clear.png`);
}
const N = [
  ["Weather", "#4AA3E8", "#FFF", '<circle cx="40" cy="40" r="15" fill="#FFD65A"/><rect x="30" y="50" width="46" height="22" rx="11" fill="#FFF"/>'],
  ["Notes", "#FFF", "", '<rect width="100" height="26" fill="#F4C63D"/><path d="M20 46H80M20 62H80M20 78H56" stroke="#B9B9BE" stroke-width="4"/>'],
  ["Fitness", "#17171A", "", '<circle cx="50" cy="50" r="27" fill="none" stroke="#E8485A" stroke-width="11"/>'],
  ["Messages", "#3CC45A", "", '<ellipse cx="50" cy="48" rx="30" ry="25" fill="#FFF"/><path d="M30 62L26 80L46 70Z" fill="#FFF"/>'],
  ["Maps", "#E9E6DA", "", '<path d="M0 70L100 20V44L0 94Z" fill="#F2B84B"/><path d="M56 0H76L60 100H40Z" fill="#7FB6E8"/>'],
  ["Music", "#F2495C", "", '<path d="M42 26L72 20V62" fill="none" stroke="#FFF" stroke-width="7"/><path d="M42 26V70" stroke="#FFF" stroke-width="7"/><circle cx="34" cy="70" r="10" fill="#FFF"/><circle cx="64" cy="63" r="10" fill="#FFF"/>'],
  ["Files", "#FFF", "", '<path d="M18 30H42L50 38H82V74H18Z" fill="#4596EE"/>'],
  ["Settings", "#8D8D93", "", '<circle cx="50" cy="50" r="22" fill="none" stroke="#FFF" stroke-width="13"/>'],
];
const neigh = ([, g, , s], mode) => {
  const dark = mode !== "light", bg = dark && ["#FFF", "#E9E6DA"].includes(g) ? "#202024" : g;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><clipPath id="c"><path d="${squircle(100)}"/></clipPath></defs><g clip-path="url(#c)"${""}><rect width="100" height="100" fill="${bg}"/>${s}</g></svg>`;
};
const edge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="${squircle(100)}" fill="none" stroke="#000" stroke-opacity=".10" stroke-width=".8"/></svg>`;
const P = O + "preview/";
mkdirSync(P, { recursive: true });
const cell = (svg, name, ink, tint) => `<div style="width:60px;position:relative"><div style="position:relative;width:60px;height:60px"><img width=60 height=60 src="${uri(svg)}" style="${tint ? "filter:grayscale(1)" : ""}">${tint ? `<div style="position:absolute;inset:0;background:${tint};mix-blend-mode:multiply;clip-path:path('${squircle(60)}')"></div>` : ""}<img width=60 height=60 src="${uri(edge)}" style="position:absolute;inset:0"></div><div style="width:84px;margin:5px 0 0 -12px;text-align:center;font-size:12px;color:${ink}">${name}</div></div>`;
const home = (mode, wall, ink, tint, out) => {
  const g = (k, t) => `<div style="width:60px"><img width=60 height=60 src="${png(`${O}glass/${k}-${mode}.png`)}"><div style="width:84px;margin:5px 0 0 -12px;text-align:center;font-size:12px;color:${ink}">${t}</div></div>`;
  const cand = [g("today", "Today"), ...keys.map((k, i) => g(k, "ABC"[i]))];
  const ns = N.map((n) => cell(neigh(n, mode), n[0], ink, tint));
  const rows = [...ns.slice(0, 4), ...cand, ...ns.slice(4)];
  return shot(`<div style="width:393px;height:310px;padding:24px 27px;background:${wall};display:grid;grid-template-columns:repeat(4,60px);justify-content:space-between;row-gap:12px;align-content:start;isolation:isolate">${rows.join("")}</div>`, 393, 310, `${P}home-${out}.png`, 3);
};
await home("light", "linear-gradient(160deg,#F4F1EC,#DDE3EA)", "#1C1C1E", "", "light");
await home("dark", "linear-gradient(160deg,#17181D,#050507)", "#F5F5F7", "", "dark");
await home("light", "linear-gradient(160deg,#4C8DF6,#1E4FC4)", "#FFF", "", "blue");
await home("dark", "linear-gradient(160deg,#4C8DF6,#1E4FC4)", "#FFF", "", "blue-dark-icons");
await home("tinted", "linear-gradient(160deg,#17181D,#050507)", "#F5F5F7", "#1FA8E0", "tinted");
await home("clear", "linear-gradient(160deg,#4C8DF6,#1E4FC4)", "#FFF", "#FFF", "clear");

const old = (s) => png(`${X}/packages/extension/assets/images/toolbar-icon-${s}.png`);
await shot(`<img src="${png(X + "/packages/extension/assets/images/icon-512.png")}" width=64 height=64>`, 64, 64, `${O}src/today-64.png`);
for (const k of keys) await raster(compose(k, 32, "extension", true), 64, `${O}src/${k}-64.png`);
const toolbar = (dsf) => {
  const bar = (css, dark) => {
    const px = css * dsf, fg = dark ? "#C7C7CC" : "#5F6368";
    const src = [px === 64 ? png(`${O}src/today-64.png`) : old(px), ...keys.map((k) => png(px === 64 ? `${O}src/${k}-64.png` : `${O}${k}/extension/toolbar-icon-${px}.png`))];
    const slot = (h) => `<div style="width:${css + 12}px;height:${css + 12}px;display:grid;place-items:center">${h}</div>`;
    const other = (d) => slot(`<svg width=${css} height=${css} viewBox="0 0 16 16" fill="none" stroke="${fg}" stroke-width="1.6">${d}</svg>`);
    const lab = (t) => `<span style="font-size:11px;color:${fg};margin-right:-4px">${t}</span>`;
    return `<div style="height:${css + 24}px;background:${dark ? "#35363A" : "#F1F3F4"};display:flex;align-items:center;gap:8px;padding:0 12px"><div style="flex:1;height:28px;border-radius:14px;background:${dark ? "#202124" : "#FFF"};color:${fg};font-size:13px;line-height:28px;padding:0 14px">jobs.example.com/apply</div>${other('<circle cx="8" cy="8" r="5.5"/>')}${["Today", "A", "B", "C"].map((t, i) => lab(t) + slot(`<img src="${src[i]}" width=${css} height=${css}>`)).join("")}${other('<path d="M3 3H13V13H3Z"/>')}${other('<path d="M8 3V13M3 8H13"/>')}</div>`;
  };
  return shot(`<div style="width:760px">${bar(16, false)}${bar(16, true)}${bar(32, false)}${bar(32, true)}</div>`, 760, 192, `${P}toolbar-${dsf}x.png`, dsf);
};
await toolbar(1);
await toolbar(2);

const zoom = (s) => `<div style="display:flex">${["#F1F3F4", "#35363A"].map((bg) => `<div style="display:flex;gap:20px;padding:20px;background:${bg}">${[old(s), ...keys.map((k) => png(`${O}${k}/extension/toolbar-icon-${s}.png`))].map((u) => `<img src="${u}" width=160 height=160 style="image-rendering:pixelated">`).join("")}</div>`).join("")}</div>`;
await shot(zoom(16) + `<div style="display:flex">${["#F1F3F4", "#35363A"].map((bg) => `<div style="display:flex;gap:20px;padding:20px;background:${bg}">${[X + "/packages/extension/assets/images", ...keys.map((k) => `${O}${k}/extension`)].map((d) => `<img src="${png(d + "/toolbar-icon-19.png")}" width=160 height=160 style="image-rendering:pixelated">`).join("")}</div>`).join("")}</div>` + zoom(32), 1480, 600, `${P}toolbar-zoomed.png`);
await shot(`<div style="display:grid;grid-template-columns:repeat(4,300px);gap:20px;padding:20px;background:#8A8F98">${MODES.map((m) => [today(m), ...keys.map((k) => compose(k, 1024, m, true))].map((s) => `<img src="${uri(s)}" width=300 height=300>`).join("")).join("")}<div></div>${keys.map((k) => `<img src="${uri(compose(k, 1024, "extension", true))}" width=300 height=300>`).join("")}</div>`, 1300, 1300, `${P}sheet.png`);
await browser.close();
