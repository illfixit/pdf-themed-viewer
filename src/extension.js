const vscode = require("vscode");

const VIEW_TYPE = "pdfThemed.viewer";
const THEMES = ["auto", "original", "dark", "darker", "sepia", "solarized-dark", "solarized-light", "custom"];

class PdfDocument {
  constructor(uri) {
    this.uri = uri;
  }
  dispose() {}
}

class PdfEditorProvider {
  constructor(context) {
    this.context = context;
    this.panels = new Set();
    this.activePanel = undefined;
  }

  openCustomDocument(uri) {
    return new PdfDocument(uri);
  }

  async resolveCustomEditor(document, panel) {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const docFolder = vscode.Uri.joinPath(document.uri, "..");
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [media, docFolder],
    };
    panel.webview.html = this.html(panel.webview, media);
    this.panels.add(panel);
    this.activePanel = panel;

    let lastSent;
    const sendFile = async ({ force = false } = {}) => {
      const stat = await vscode.workspace.fs.stat(document.uri);
      const version = `${stat.mtime}:${stat.size}`;
      if (!force && version === lastSent) return;
      lastSent = version;
      const data = Uint8Array.from(await vscode.workspace.fs.readFile(document.uri));
      panel.webview.postMessage({ type: "load", data, name: document.uri.path.split("/").pop() });
    };

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(docFolder, document.uri.path.split("/").pop()),
    );
    let reloadTimer;
    const scheduleReload = () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => sendFile().catch(() => {}), 300);
    };
    watcher.onDidChange(scheduleReload);
    watcher.onDidCreate(scheduleReload);

    const configListener = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("pdfThemed")) {
        panel.webview.postMessage({ type: "settings", settings: readSettings() });
      }
    });

    panel.onDidChangeViewState(() => {
      if (panel.active) this.activePanel = panel;
    });

    panel.webview.onDidReceiveMessage(async (msg) => {
      if (msg.type === "ready") {
        panel.webview.postMessage({ type: "settings", settings: readSettings() });
        await sendFile({ force: true }).catch((err) =>
          panel.webview.postMessage({ type: "error", message: String(err) }),
        );
      } else if (msg.type === "setTheme" && THEMES.includes(msg.theme)) {
        await vscode.workspace
          .getConfiguration("pdfThemed")
          .update("theme", msg.theme, vscode.ConfigurationTarget.Global);
      } else if (msg.type === "openLink" && typeof msg.url === "string" && /^(https?|mailto):/i.test(msg.url)) {
        vscode.env.openExternal(vscode.Uri.parse(msg.url));
      }
    });

    panel.onDidDispose(() => {
      clearTimeout(reloadTimer);
      watcher.dispose();
      configListener.dispose();
      this.panels.delete(panel);
      if (this.activePanel === panel) this.activePanel = undefined;
    });
  }

  html(webview, media) {
    const nonce = randomNonce();
    const asset = (p) => webview.asWebviewUri(vscode.Uri.joinPath(media, p)).toString();
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data: blob:`,
      `script-src 'nonce-${nonce}' ${webview.cspSource} 'wasm-unsafe-eval'`,
      `connect-src ${webview.cspSource} data: blob:`,
      "worker-src blob:",
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset("viewer.css")}">
<title>PDF</title>
</head>
<body>
<div id="app" data-pdfjs="${asset("pdfjs")}"></div>
<script nonce="${nonce}">
window.addEventListener("error", (e) => {
  if (document.querySelector("#app .toolbar")) return;
  const div = document.createElement("pre");
  div.style.cssText = "color: var(--vscode-errorForeground); padding: 12px; white-space: pre-wrap;";
  div.textContent = "PDF Themed Viewer failed to start: " + (e.message || e.error || "unknown error") +
    "\\n" + (e.filename || "") + "\\n\\n" + navigator.userAgent;
  document.body.append(div);
}, true);
</script>
<script nonce="${nonce}" type="module" src="${asset("viewer.js")}"></script>
</body>
</html>`;
  }
}

function readSettings() {
  const c = vscode.workspace.getConfiguration("pdfThemed");
  return {
    theme: c.get("theme", "auto"),
    customColors: c.get("customColors", { foreground: "#d4d4d4", background: "#1e1e1e" }),
    keepColoredText: c.get("keepColoredText", true),
    defaultZoom: c.get("defaultZoom", "page-width"),
  };
}

function randomNonce() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function activate(context) {
  const provider = new PdfEditorProvider(context);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand("pdfThemed.cycleTheme", async () => {
      const c = vscode.workspace.getConfiguration("pdfThemed");
      const current = c.get("theme", "auto");
      const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
      await c.update("theme", next, vscode.ConfigurationTarget.Global);
      vscode.window.setStatusBarMessage(`PDF theme: ${next}`, 2000);
    }),
    vscode.commands.registerCommand("pdfThemed.selectTheme", async () => {
      const pick = await vscode.window.showQuickPick(THEMES, { placeHolder: "PDF theme" });
      if (pick) {
        await vscode.workspace
          .getConfiguration("pdfThemed")
          .update("theme", pick, vscode.ConfigurationTarget.Global);
      }
    }),
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
