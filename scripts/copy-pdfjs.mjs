import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const dest = join(root, "media", "pdfjs");

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });

const files = {
  "legacy/build/pdf.min.mjs": "pdf.min.js",
  "legacy/build/pdf.worker.min.mjs": "pdf.worker.min.js",
  LICENSE: "LICENSE",
};
for (const [from, to] of Object.entries(files)) {
  cpSync(join(src, from), join(dest, to));
}
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(join(src, dir), join(dest, dir), { recursive: true });
}

console.log(`pdf.js copied to ${dest}`);
