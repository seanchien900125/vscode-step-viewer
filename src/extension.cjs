const vscode = require('vscode');

const viewType = 'stepCadViewer.preview';

function activate(context) {
  const assets = vscode.Uri.joinPath(context.extensionUri, 'dist');
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, {
    openCustomDocument(uri) {
      return { uri, dispose() {} };
    },

    resolveCustomEditor(document, panel) {
      const { webview } = panel;
      webview.options = { enableScripts: true, localResourceRoots: [assets] };
      const name = document.uri.path.split('/').pop();
      let disposed = false;

      const messages = webview.onDidReceiveMessage(async (message) => {
        if (message?.type !== 'load' || !Number.isSafeInteger(message.id)) return;

        let response;
        try {
          const bytes = await vscode.workspace.fs.readFile(document.uri);
          const data = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
            ? bytes.buffer
            : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          response = { type: 'file', id: message.id, name, data };
        } catch (error) {
          response = { type: 'error', id: message.id, name, message: error.message };
        }

        if (!disposed) await webview.postMessage(response);
      });
      panel.onDidDispose(() => {
        disposed = true;
        messages.dispose();
      });

      webview.html = renderPage(webview, assets);
    }
  }, {
    supportsMultipleEditorsPerDocument: true,
    webviewOptions: { retainContextWhenHidden: true }
  }));
}

function renderPage(webview, assets) {
  const asset = (name) => webview.asWebviewUri(vscode.Uri.joinPath(assets, name));
  // The blob worker inherits this policy. OCCT's Emscripten bindings generate JS invokers at runtime.
  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource} 'unsafe-eval'; style-src ${webview.cspSource}; connect-src ${webview.cspSource}; worker-src blob:;">
  <link rel="stylesheet" href="${asset('viewer.css')}">
  <title>STEP CAD Viewer</title>
</head>
<body data-worker="${asset('step-worker.js')}" data-wasm="${asset('occt-import-js.wasm')}">
  <header class="toolbar">
    <h1 id="filename">STEP CAD Viewer</h1>
    <div class="actions" role="group" aria-label="檢視工具">
      <select id="view" aria-label="標準視角" disabled>
        <option value="custom" hidden>目前視角</option>
        <option value="iso" selected>等角視圖</option>
        <option value="front">前視圖</option>
        <option value="rear">後視圖</option>
        <option value="right">右視圖</option>
        <option value="left">左視圖</option>
        <option value="top">上視圖</option>
        <option value="bottom">下視圖</option>
      </select>
      <select id="mode" aria-label="顯示模式" disabled>
        <option value="edges">著色＋邊線</option>
        <option value="shaded">著色</option>
        <option value="wire">CAD 邊線</option>
      </select>
      <button id="fit" title="縮放到可見零件（Home）" disabled>全覽</button>
      <button id="move" aria-pressed="false" title="左鍵拖曳可見零件" disabled>移動零件</button>
      <button id="info-toggle" aria-controls="details" aria-expanded="false" disabled>模型資訊</button>
      <button id="reload" title="重新讀取檔案" disabled>重載</button>
    </div>
  </header>
  <main class="workbench">
    <section id="viewport" aria-label="3D 模型視窗" aria-busy="true">
      <canvas id="axes" width="104" height="104" aria-hidden="true" hidden></canvas>
      <div id="status" class="status" role="status" aria-live="polite">
        <span class="spinner" aria-hidden="true"></span>
        <strong id="status-title">讀取 STEP 檔案…</strong>
        <p id="status-detail" hidden></p>
      </div>
    </section>
    <aside id="details" aria-label="模型資訊" hidden>
      <h2>模型資訊</h2>
      <dl class="stats">
        <div><dt>零件</dt><dd id="part-count"></dd></div>
        <div><dt>三角形</dt><dd id="triangle-count"></dd></div>
        <div><dt>原始外接尺寸（毫米）</dt><dd id="dimensions"></dd></div>
      </dl>
      <fieldset>
        <legend>顯示零件</legend>
        <div id="parts"></div>
      </fieldset>
      <button id="reset-parts" disabled hidden>還原零件位置</button>
    </aside>
  </main>
  <footer><kbd>左鍵</kbd> <span id="orbit-hint">旋轉</span><span id="move-hint" hidden>拖移零件</span> <kbd>右鍵</kbd> 平移視角 <kbd>滾輪</kbd> 縮放</footer>
  <script defer src="${asset('viewer.js')}"></script>
</body>
</html>`;
}

module.exports = { activate };
