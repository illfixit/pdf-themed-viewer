# PDF Themed Viewer

A VS Code PDF viewer built on [pdf.js](https://mozilla.github.io/pdf.js/) that recolors **text,
vector shapes and the page background** to a theme, while **images stay exactly as authored**. It
does not invert the canvas.

## How it works

pdf.js turns each page into an operator list (set color, draw path, show text, paint image, ...).
Before a page is drawn, the viewer rewrites only the `setFillRGBColor` and `setStrokeRGBColor`
operators (gray and CMYK colors arrive as RGB by then):

- Black becomes the theme foreground, white becomes the theme background, and greys land in between.
- Colored text and lines keep their hue. Only their lightness is flipped, computed in OKLab so
  that a dark blue link becomes a readable light blue on a dark page.
- Image operators, soft-mask groups and shadings are left alone, so photos, diagrams, logos and
  transparency masks render unchanged.
- The page background passed to pdf.js is the theme background.

Text selection and copy, URL links and internal links work.

## Themes

`pdfThemed.theme`:

| Value | Result |
| --- | --- |
| `auto` (default) | Uses the current VS Code editor foreground and background, so it follows your color theme |
| `original` | The PDF as authored |
| `dark`, `darker`, `sepia`, `solarized-dark`, `solarized-light` | Built-in palettes |
| `custom` | Uses `pdfThemed.customColors` (`{ "foreground": "#rrggbb", "background": "#rrggbb" }`) |

`pdfThemed.keepColoredText` (default `true`): when this is off, every color becomes a shade between
the foreground and the background.

You can switch the theme from the dropdown in the viewer toolbar or with the **PDF Themed Viewer:
Cycle Theme** and **PDF Themed Viewer: Select Theme** commands.

Zoom with the toolbar, <kbd>Ctrl/Cmd</kbd> + scroll, or <kbd>Ctrl/Cmd</kbd> + <kbd>+</kbd> /
<kbd>-</kbd> / <kbd>0</kbd>. The file reloads automatically when it changes on disk.

## Install

Download `pdf-themed-viewer-<version>.vsix` from the
[latest release](https://github.com/illfixit/pdf-themed-viewer/releases/latest), then run:

```bash
code --install-extension pdf-themed-viewer-0.1.0.vsix
```

Or use **Extensions: Install from VSIX...** in VS Code.

## Build from source

```bash
npm install
npm run package
code --install-extension pdf-themed-viewer-0.1.0.vsix
```

The extension registers itself as the default editor for `*.pdf`. If you have another PDF extension
installed, use **Reopen Editor With...** to choose between them, or set
`"workbench.editorAssociations": { "*.pdf": "pdfThemed.viewer" }`.

## Developing

- `npm run copy-pdfjs` copies the pdf.js build, cmaps, fonts and wasm into `media/pdfjs`.
- `npm run sample` writes `dev/sample.pdf`, a test page with black, grey and colored text, a
  highlight box, a table, a photo, a black-and-white image, an image with alpha, and chart lines.
- `dev/harness.html` runs the webview in a plain browser with a mocked VS Code API. Serve the
  repository root (for example `python3 -m http.server`) and open
  `/dev/harness.html?theme=dark&file=sample.pdf`.
- Press <kbd>F5</kbd> in VS Code with this folder open to run the extension in a development host.

## Limitations

- Shadings (gradients) and tiling patterns are not recolored, so a gradient page background stays
  light.
- Scanned PDFs are images, so they are not changed.
- Form fields and annotations other than links are drawn but are not interactive.
- The viewer hooks into an internal pdf.js method (`PDFPageProxy._renderPageChunk`), so it is
  pinned to pdf.js `6.5.438`. Check the hook still applies before upgrading.
