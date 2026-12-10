export const PALETTES = {
  dark: { foreground: "#d4d4d4", background: "#1e1e1e" },
  darker: { foreground: "#b8b8b8", background: "#000000" },
  sepia: { foreground: "#3b2f1e", background: "#f4ecd8" },
  "solarized-dark": { foreground: "#93a1a1", background: "#002b36" },
  "solarized-light": { foreground: "#586e75", background: "#fdf6e3" },
};

export function resolvePalette(settings, cssVar) {
  const theme = settings?.theme ?? "auto";
  if (theme === "original") return null;
  if (theme === "custom") {
    const fg = parseColor(settings.customColors?.foreground);
    const bg = parseColor(settings.customColors?.background);
    return fg && bg ? { foreground: toHex(fg), background: toHex(bg) } : PALETTES.dark;
  }
  if (theme === "auto") {
    const fg = parseColor(cssVar("--vscode-editor-foreground"));
    const bg = parseColor(cssVar("--vscode-editor-background"));
    return fg && bg ? { foreground: toHex(fg), background: toHex(bg) } : PALETTES.dark;
  }
  return PALETTES[theme] ?? PALETTES.dark;
}

export function makeRecolor(palette, { keepColoredText = true } = {}) {
  if (!palette) return null;
  const fg = parseColor(palette.foreground);
  const bg = parseColor(palette.background);
  const cache = new Map();
  return (hex) => {
    let out = cache.get(hex);
    if (out === undefined) {
      const rgb = parseColor(hex);
      out = rgb ? toHex(mapColor(rgb, fg, bg, keepColoredText)) : hex;
      cache.set(hex, out);
    }
    return out;
  };
}

export function mapColor(rgb, fg, bg, keepHue) {
  const [L, a, b] = rgbToOklab(rgb);
  const fgLab = rgbToOklab(fg);
  const bgLab = rgbToOklab(bg);
  const t = clamp(1 - L, 0, 1) ** 0.7;
  const base = [mix(bgLab[0], fgLab[0], t), mix(bgLab[1], fgLab[1], t), mix(bgLab[2], fgLab[2], t)];
  if (!keepHue) return oklabToRgb(base);
  for (let k = 1; k > 0.01; k *= 0.8) {
    const out = oklabToRgb([base[0], base[1] + a * k, base[2] + b * k], false);
    if (out) return out;
  }
  return oklabToRgb(base);
}

function srgbToLinear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c) {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return v * 255;
}

function rgbToOklab(rgb) {
  const [r, g, b] = rgb.map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b], clampOut = true) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  if (!clampOut && lin.some((c) => c < -0.0005 || c > 1.0005)) return null;
  return lin.map((c) => linearToSrgb(clamp(c, 0, 1)));
}

export function parseColor(value) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

export function toHex(rgb) {
  return "#" + rgb.map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, "0")).join("");
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
