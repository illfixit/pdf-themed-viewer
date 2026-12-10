import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString } from "pdf-lib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(width, height, pixel, alpha) {
  const channels = alpha ? 4 : 3;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * channels + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const px = pixel(x, y);
      const o = y * (width * channels + 1) + 1 + x * channels;
      for (let c = 0; c < channels; c++) raw[o + c] = px[c];
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const photo = png(240, 160, (x, y) => {
  const sky = y < 90;
  if (sky) return [120 + y, 170 + y / 2, 255, 255];
  const hill = Math.sin(x / 25) * 12 + 110 > y;
  if (hill) return [60, 140 + (x % 40), 70, 255];
  return [250, 250, 245];
});
const whiteImage = png(160, 80, (x, y) => (x + y) % 40 < 20 ? [255, 255, 255] : [0, 0, 0]);
const logo = png(120, 120, (x, y) => {
  const d = Math.hypot(x - 60, y - 60);
  return d < 50 ? [230, 80, 40, d < 30 ? 255 : 160] : [0, 0, 0, 0];
}, true);

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const photoImg = await doc.embedPng(photo);
const whiteImg = await doc.embedPng(whiteImage);
const logoImg = await doc.embedPng(logo);

const page = doc.addPage([595, 842]);
let y = 790;
page.drawText("Themed PDF viewer test", { x: 50, y, size: 24, font: bold, color: rgb(0, 0, 0) });
y -= 30;
page.drawText("A red heading that should keep its hue", { x: 50, y, size: 16, font: bold, color: rgb(0.8, 0.1, 0.1) });
y -= 24;
for (const line of [
  "Black body text should become the theme foreground. The white page should become the",
  "theme background. Grey text and table rules become shades in between.",
]) {
  page.drawText(line, { x: 50, y, size: 11, font, color: rgb(0, 0, 0) });
  y -= 16;
}
page.drawText("Grey secondary text (60% grey)", { x: 50, y, size: 11, font, color: rgb(0.4, 0.4, 0.4) });
y -= 22;

page.drawRectangle({ x: 46, y: y - 4, width: 330, height: 18, color: rgb(1, 1, 0.6) });
page.drawText("Text on a pale yellow highlight box", { x: 50, y, size: 11, font, color: rgb(0, 0, 0) });
y -= 26;

const linkText = "A blue hyperlink to example.org";
page.drawText(linkText, { x: 50, y, size: 11, font, color: rgb(0.1, 0.2, 0.8) });
const linkAnnot = doc.context.obj({
  Type: "Annot",
  Subtype: "Link",
  Rect: [50, y - 2, 50 + font.widthOfTextAtSize(linkText, 11), y + 11],
  Border: [0, 0, 0],
  A: { Type: "Action", S: "URI", URI: PDFString.of("https://example.org/") },
});
page.node.set(PDFName.of("Annots"), doc.context.obj([doc.context.register(linkAnnot)]));
y -= 30;

const rows = [["Item", "Qty", "Price"], ["Apples", "3", "1.20"], ["Pears", "5", "2.40"]];
for (let r = 0; r <= rows.length; r++) {
  page.drawLine({ start: { x: 50, y: y - r * 18 + 13 }, end: { x: 350, y: y - r * 18 + 13 }, thickness: 0.8, color: rgb(0.5, 0.5, 0.5) });
}
rows.forEach((row, r) => row.forEach((cell, c) => {
  page.drawText(cell, { x: 56 + c * 100, y: y - r * 18, size: 11, font: r === 0 ? bold : font, color: rgb(0, 0, 0) });
}));
y -= rows.length * 18 + 30;

page.drawText("Photo (must look identical in every theme):", { x: 50, y, size: 11, font, color: rgb(0, 0, 0) });
page.drawImage(photoImg, { x: 50, y: y - 175, width: 240, height: 160 });
page.drawText("Checkerboard image with pure white:", { x: 320, y, size: 11, font, color: rgb(0, 0, 0) });
page.drawImage(whiteImg, { x: 320, y: y - 95, width: 160, height: 80 });
page.drawImage(logoImg, { x: 340, y: y - 230, width: 120, height: 120 });
y -= 260;

page.drawText("Chart lines keep their color:", { x: 50, y, size: 11, font, color: rgb(0, 0, 0) });
const series = [
  [rgb(0.85, 0.2, 0.2), (i) => 30 + 20 * Math.sin(i / 3)],
  [rgb(0.15, 0.55, 0.2), (i) => 30 + 15 * Math.cos(i / 4)],
];
for (const [color, f] of series) {
  for (let i = 0; i < 40; i++) {
    page.drawLine({ start: { x: 50 + i * 7, y: y - 80 + f(i) }, end: { x: 57 + i * 7, y: y - 80 + f(i + 1) }, thickness: 1.5, color });
  }
}

const page2 = doc.addPage([595, 842]);
page2.drawText("Page 2", { x: 50, y: 790, size: 24, font: bold, color: rgb(0, 0, 0) });
let y2 = 760;
for (let i = 0; i < 40; i++) {
  page2.drawText(`Line ${i + 1}: The quick brown fox jumps over the lazy dog.`, { x: 50, y: y2, size: 11, font, color: rgb(0, 0, 0) });
  y2 -= 17;
}

mkdirSync(join(root, "dev"), { recursive: true });
writeFileSync(join(root, "dev", "sample.pdf"), await doc.save());
console.log("dev/sample.pdf written");
