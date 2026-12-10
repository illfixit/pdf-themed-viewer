import * as pdfjsLib from "./pdfjs/pdf.min.js";
import { makeRecolor, resolvePalette, PALETTES } from "./recolor.js";

const { OPS } = pdfjsLib;
const vscode = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : window.__vscodeMock;
const app = document.getElementById("app");
const pdfjsBase = new URL(app.dataset.pdfjs.replace(/\/?$/, "/"), location.href).toString();

const THEMES = ["auto", "original", ...Object.keys(PALETTES), "custom"];
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

const state = {
  settings: { theme: "auto", customColors: null, keepColoredText: true, defaultZoom: "page-width" },
  bytes: null,
  doc: null,
  loadingTask: null,
  pages: [],
  zoomMode: null,
  scale: 1,
  palette: null,
  recolor: null,
  loadId: 0,
  observer: null,
};

const ui = buildUi();
const workerReady = setupWorker();

window.addEventListener("message", (event) => {
  const msg = event.data;
  if (msg?.type === "load") {
    const bytes = toBytes(msg.data);
    ui.title.textContent = msg.name ?? "";
    if (!bytes?.length) {
      showError("the viewer received no file data");
      return;
    }
    state.bytes = bytes;
    openDocument({ keepPosition: state.doc !== null });
  } else if (msg?.type === "settings") {
    const before = paletteKey();
    state.settings = { ...state.settings, ...msg.settings };
    ui.theme.value = state.settings.theme;
    if (state.zoomMode === null) state.zoomMode = state.settings.defaultZoom;
    if (paletteKey() !== before && state.bytes) openDocument({ keepPosition: true });
  } else if (msg?.type === "error") {
    showError(msg.message);
  }
});

new MutationObserver(() => {
  if (state.settings.theme === "auto" && state.bytes && paletteKey() !== state.lastPaletteKey) {
    openDocument({ keepPosition: true });
  }
}).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
new MutationObserver(() => {
  if (state.settings.theme === "auto" && state.bytes && paletteKey() !== state.lastPaletteKey) {
    openDocument({ keepPosition: true });
  }
}).observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });

window.addEventListener("unhandledrejection", (event) => {
  const err = event.reason;
  if (err?.name === "RenderingCancelledException") return;
  showError(err?.message ?? String(err), "Viewer error");
});

vscode.postMessage({ type: "ready" });

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return Uint8Array.from(data);
  if (data?.type === "Buffer" && Array.isArray(data.data)) return Uint8Array.from(data.data);
  return null;
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name);
}

function paletteKey() {
  const p = resolvePalette(state.settings, cssVar);
  return JSON.stringify([p, state.settings.keepColoredText]);
}

async function setupWorker() {
  const workerUrl = pdfjsBase + "pdf.worker.min.js";
  try {
    const source = await (await fetch(workerUrl)).text();
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(
      new Blob([source], { type: "text/javascript" }),
    );
  } catch {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
  }
}

function installChunkHook(page) {
  const proto = Object.getPrototypeOf(page);
  if (proto.__themedHook) return;
  const original = proto._renderPageChunk;
  if (typeof original !== "function") return;
  proto._renderPageChunk = function (chunk, intentState) {
    if (this.__recolor) recolorChunk(this, chunk);
    return original.call(this, chunk, intentState);
  };
  proto.__themedHook = true;
}

function recolorChunk(page, chunk) {
  const recolor = page.__recolor;
  const { fnArray, argsArray } = chunk;
  let maskDepth = page.__maskDepth ?? 0;
  let groupDepth = page.__groupDepth ?? 0;
  for (let i = 0, n = fnArray.length; i < n; i++) {
    const fn = fnArray[i];
    if (fn === OPS.beginGroup) {
      groupDepth++;
      if (maskDepth > 0 || argsArray[i]?.[0]?.smask) maskDepth++;
    } else if (fn === OPS.endGroup) {
      groupDepth = Math.max(0, groupDepth - 1);
      if (maskDepth > 0) maskDepth--;
    } else if (maskDepth === 0 && (fn === OPS.setFillRGBColor || fn === OPS.setStrokeRGBColor)) {
      const args = argsArray[i];
      if (args && typeof args[0] === "string") args[0] = recolor(args[0]);
    }
  }
  if (chunk.lastChunk) {
    maskDepth = 0;
    groupDepth = 0;
  }
  page.__maskDepth = maskDepth;
  page.__groupDepth = groupDepth;
}

async function openDocument({ keepPosition }) {
  const loadId = ++state.loadId;
  const position = keepPosition ? currentPosition() : null;
  state.palette = resolvePalette(state.settings, cssVar);
  state.lastPaletteKey = paletteKey();
  state.recolor = makeRecolor(state.palette, { keepColoredText: state.settings.keepColoredText });
  applyChromeColors();

  await workerReady;
  const task = pdfjsLib.getDocument({
    data: state.bytes.slice(),
    cMapUrl: pdfjsBase + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: pdfjsBase + "standard_fonts/",
    wasmUrl: pdfjsBase + "wasm/",
    iccUrl: pdfjsBase + "iccs/",
    isEvalSupported: false,
    useWorkerFetch: false,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    if (loadId === state.loadId) showError(err?.message ?? String(err));
    return;
  }
  if (loadId !== state.loadId) {
    task.destroy();
    return;
  }

  const old = state.loadingTask;
  state.loadingTask = task;
  state.doc = doc;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    if (loadId !== state.loadId) return;
    installChunkHook(page);
    page.__recolor = state.recolor;
    pages.push(page);
  }
  buildPages(pages);
  old?.destroy().catch(() => {});
  hideError();
  ui.pageCount.textContent = `/ ${doc.numPages}`;
  applyZoom(position);
  updatePageNumber();
}

function applyChromeColors() {
  const p = state.palette;
  document.body.classList.toggle("original", !p);
  document.body.style.setProperty("--page-bg", p ? p.background : "#ffffff");
}

function buildPages(pages) {
  state.observer?.disconnect();
  for (const entry of state.pages) entry.renderTask?.cancel();
  state.rendering = null;
  ui.pagesEl.replaceChildren();
  state.pages = pages.map((page, index) => {
    const base = page.getViewport({ scale: 1 });
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.index = String(index);
    const canvas = document.createElement("canvas");
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const links = document.createElement("div");
    links.className = "linkLayer";
    el.append(canvas, textLayer, links);
    ui.pagesEl.append(el);
    return { page, index, el, canvas, textLayer, links, base, renderedScale: 0, renderTask: null, visible: false };
  });
  state.observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const p = state.pages[Number(e.target.dataset.index)];
        if (!p) continue;
        p.visible = e.isIntersecting;
      }
      scheduleRender();
    },
    { root: ui.scroller, rootMargin: "100% 0px" },
  );
  for (const p of state.pages) state.observer.observe(p.el);
}

function layoutPages() {
  for (const p of state.pages) {
    const w = Math.floor(p.base.width * state.scale);
    const h = Math.floor(p.base.height * state.scale);
    p.el.style.width = `${w}px`;
    p.el.style.height = `${h}px`;
  }
}

const MAX_CANVAS_PIXELS = 16_777_216;

function scheduleRender() {
  if (state.rendering) {
    if (state.rendering.renderingScale !== state.scale) state.rendering.renderTask?.cancel();
    return;
  }
  const scroller = ui.scroller;
  const center = scroller.scrollTop + scroller.clientHeight / 2;
  let best = null;
  let bestDistance = Infinity;
  for (const p of state.pages) {
    if (!p.visible || p.renderedScale === state.scale) continue;
    const top = p.el.offsetTop;
    const bottom = top + p.el.offsetHeight;
    const distance = center < top ? top - center : center > bottom ? center - bottom : 0;
    if (distance < bestDistance) {
      best = p;
      bestDistance = distance;
    }
  }
  if (!best) return;
  state.rendering = best;
  renderPage(best).finally(() => {
    if (state.rendering === best) state.rendering = null;
    scheduleRender();
  });
}

async function renderPage(p) {
  if (p.renderedScale === state.scale || !state.doc) return;
  p.renderTask?.cancel();
  const scale = state.scale;
  p.renderingScale = scale;
  const viewport = p.page.getViewport({ scale });
  const dpr = Math.min(
    window.devicePixelRatio || 1,
    Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, viewport.width * viewport.height)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  const ctx = canvas.getContext("2d", { alpha: false });
  const task = p.page.render({
    canvasContext: ctx,
    viewport,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
    background: state.palette ? state.palette.background : "#ffffff",
  });
  p.renderTask = task;
  try {
    await task.promise;
  } catch (err) {
    if (err?.name !== "RenderingCancelledException") {
      console.error(err);
      showError(err?.message ?? String(err), `Could not render page ${p.index + 1}`);
    }
    return;
  }
  if (p.renderTask !== task) return;
  p.renderTask = null;
  p.canvas.replaceWith(canvas);
  p.canvas = canvas;
  p.renderedScale = scale;
  renderTextLayer(p, viewport);
  renderLinks(p, viewport);
}

async function renderTextLayer(p, viewport) {
  const div = document.createElement("div");
  div.className = "textLayer";
  try {
    const layer = new pdfjsLib.TextLayer({
      textContentSource: p.page.streamTextContent(),
      container: div,
      viewport,
    });
    await layer.render();
  } catch {
    return;
  }
  p.textLayer.replaceWith(div);
  p.textLayer = div;
}

async function renderLinks(p, viewport) {
  const div = document.createElement("div");
  div.className = "linkLayer";
  let annotations = [];
  try {
    annotations = await p.page.getAnnotations({ intent: "display" });
  } catch {
    return;
  }
  for (const a of annotations) {
    if (a.subtype !== "Link" || !a.rect) continue;
    const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
    const link = document.createElement("a");
    link.style.left = `${Math.min(x1, x2)}px`;
    link.style.top = `${Math.min(y1, y2)}px`;
    link.style.width = `${Math.abs(x2 - x1)}px`;
    link.style.height = `${Math.abs(y2 - y1)}px`;
    if (a.url) {
      link.title = a.url;
      link.href = "#";
      link.addEventListener("click", (e) => {
        e.preventDefault();
        vscode.postMessage({ type: "openLink", url: a.url });
      });
    } else if (a.dest) {
      link.href = "#";
      link.addEventListener("click", async (e) => {
        e.preventDefault();
        await goToDest(a.dest);
      });
    } else {
      continue;
    }
    div.append(link);
  }
  p.links.replaceWith(div);
  p.links = div;
}

async function goToDest(dest) {
  const explicit = typeof dest === "string" ? await state.doc.getDestination(dest) : dest;
  if (!Array.isArray(explicit)) return;
  const index = await state.doc.getPageIndex(explicit[0]).catch(() => null);
  if (index === null) return;
  const p = state.pages[index];
  let offset = 0;
  if (explicit[1]?.name === "XYZ" && typeof explicit[3] === "number") {
    const [, y] = p.page.getViewport({ scale: state.scale }).convertToViewportPoint(0, explicit[3]);
    offset = Math.max(0, y);
  }
  ui.scroller.scrollTop = p.el.offsetTop + offset - 8;
}

function computeScale(mode) {
  const first = state.pages[0];
  if (!first) return 1;
  const avail = ui.scroller.clientWidth - 32;
  const availH = ui.scroller.clientHeight - 24;
  if (mode === "page-width") return Math.max(0.1, avail / first.base.width);
  if (mode === "page-fit") return Math.max(0.1, Math.min(avail / first.base.width, availH / first.base.height));
  const n = Number(mode);
  return Number.isFinite(n) && n > 0 ? n / 100 : 1;
}

function applyZoom(position) {
  const pos = position ?? currentPosition();
  state.scale = computeScale(state.zoomMode ?? "page-width");
  ui.zoomLabel.textContent = `${Math.round(state.scale * 100)}%`;
  layoutPages();
  ui.pagesEl.style.setProperty("--total-scale-factor", String(state.scale));
  for (const p of state.pages) {
    if (p.renderedScale !== state.scale) {
      const stretch = p.renderedScale ? state.scale / p.renderedScale : 1;
      p.canvas.style.width = `${Math.floor(p.base.width * state.scale)}px`;
      p.canvas.style.height = `${Math.floor(p.base.height * state.scale)}px`;
      p.links.style.transform = `scale(${stretch})`;
    }
  }
  restorePosition(pos);
  scheduleRender();
}

function currentPosition() {
  if (!state.pages.length) return null;
  const top = ui.scroller.scrollTop;
  for (const p of state.pages) {
    if (p.el.offsetTop + p.el.offsetHeight > top) {
      return { index: p.index, frac: (top - p.el.offsetTop) / Math.max(1, p.el.offsetHeight) };
    }
  }
  return { index: state.pages.length - 1, frac: 0 };
}

function restorePosition(pos) {
  if (!pos || !state.pages[pos.index]) return;
  const p = state.pages[pos.index];
  ui.scroller.scrollTop = p.el.offsetTop + pos.frac * p.el.offsetHeight;
}

function stepZoom(direction) {
  const current = state.scale;
  const next =
    direction > 0
      ? ZOOM_STEPS.find((z) => z > current + 0.001) ?? ZOOM_STEPS.at(-1)
      : [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) ?? ZOOM_STEPS[0];
  state.zoomMode = String(Math.round(next * 100));
  ui.zoomSelect.value = "";
  applyZoom();
}

function updatePageNumber() {
  const pos = currentPosition();
  if (pos && document.activeElement !== ui.pageInput) ui.pageInput.value = String(pos.index + 1);
}

function showError(message, prefix = "Could not open PDF") {
  ui.error.textContent = `${prefix}: ${message}`;
  ui.error.hidden = false;
}

function hideError() {
  ui.error.hidden = true;
}

function buildUi() {
  app.innerHTML = `
    <div class="toolbar">
      <span class="title"></span>
      <span class="spacer"></span>
      <input class="pageInput" type="text" inputmode="numeric" aria-label="Page">
      <span class="pageCount"></span>
      <span class="sep"></span>
      <button class="zoomOut" title="Zoom out" aria-label="Zoom out">&minus;</button>
      <span class="zoomLabel"></span>
      <button class="zoomIn" title="Zoom in" aria-label="Zoom in">+</button>
      <select class="zoomSelect" aria-label="Zoom mode">
        <option value="">Zoom</option>
        <option value="page-width">Page width</option>
        <option value="page-fit">Whole page</option>
        <option value="100">100%</option>
      </select>
      <span class="sep"></span>
      <select class="theme" aria-label="Theme">
        ${THEMES.map((t) => `<option value="${t}">${t}</option>`).join("")}
      </select>
    </div>
    <div class="error" hidden></div>
    <div class="scroller"><div class="pages"></div></div>`;
  const q = (s) => app.querySelector(s);
  const refs = {
    title: q(".title"),
    pageInput: q(".pageInput"),
    pageCount: q(".pageCount"),
    zoomLabel: q(".zoomLabel"),
    zoomSelect: q(".zoomSelect"),
    theme: q(".theme"),
    error: q(".error"),
    scroller: q(".scroller"),
    pagesEl: q(".pages"),
  };
  q(".zoomIn").addEventListener("click", () => stepZoom(1));
  q(".zoomOut").addEventListener("click", () => stepZoom(-1));
  refs.zoomSelect.addEventListener("change", () => {
    if (!refs.zoomSelect.value) return;
    state.zoomMode = refs.zoomSelect.value;
    refs.zoomSelect.value = "";
    applyZoom();
  });
  refs.theme.addEventListener("change", () => {
    vscode.postMessage({ type: "setTheme", theme: refs.theme.value });
  });
  refs.pageInput.addEventListener("change", () => {
    const n = Number.parseInt(refs.pageInput.value, 10);
    const p = state.pages[n - 1];
    if (p) refs.scroller.scrollTop = p.el.offsetTop - 8;
    refs.pageInput.blur();
  });
  refs.scroller.addEventListener(
    "scroll",
    () => {
      updatePageNumber();
      scheduleRender();
    },
    { passive: true },
  );
  refs.scroller.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      stepZoom(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      stepZoom(1);
    } else if (e.key === "-") {
      e.preventDefault();
      stepZoom(-1);
    } else if (e.key === "0") {
      e.preventDefault();
      state.zoomMode = "page-width";
      applyZoom();
    }
  });
  let resizeTimer;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.pages.length && (state.zoomMode === "page-width" || state.zoomMode === "page-fit")) applyZoom();
    }, 100);
  }).observe(refs.scroller);
  return refs;
}
