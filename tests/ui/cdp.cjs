// Minimal Chrome DevTools Protocol driver for the UI checks (Node built-ins only, no dependencies).
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// CHROME_PATH first, then the usual install locations. Never guess silently: the caller fails without one.
function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env) return fs.existsSync(env) ? { path: env } : { error: "CHROME_PATH 指向的檔案不存在：" + env };
  const local = process.env.LOCALAPPDATA || "";
  const candidates = {
    win32: [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      path.join(local, "Google/Chrome/Application/chrome.exe"),
      "C:/Program Files/Chromium/Application/chrome.exe",
    ],
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"],
  }[process.platform] || [];
  const found = candidates.find((file) => file && fs.existsSync(file));
  return found ? { path: found } : { error: "找不到 Chrome／Chromium。請安裝，或以環境變數 CHROME_PATH 指定執行檔路徑。" };
}

async function launch(chromePath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hive-ui-check-"));
  const proc = spawn(chromePath, [
    "--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
    "about:blank",
  ], { stdio: "ignore" });
  // Chrome writes its chosen port to DevToolsActivePort inside the profile.
  const portFile = path.join(profile, "DevToolsActivePort");
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    if (fs.existsSync(portFile)) port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]) || undefined;
  }
  if (!port) {
    proc.kill();
    throw new Error("Chrome 未能啟動（等待 DevTools 連接埠逾時）：" + chromePath);
  }
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const first = targets.find((target) => target.type === "page");
  const page = await connect(first.webSocketDebuggerUrl);
  // A second real tab in the same browser profile (shares localStorage and storage events with the first).
  page.newTab = async () => {
    const target = await (await fetch("http://127.0.0.1:" + port + "/json/new?about:blank", { method: "PUT" })).json();
    const tab = await connect(target.webSocketDebuggerUrl);
    tab.close = async () => {
      try { await tab.send("Page.close"); } catch {}
      tab.socket.close();
    };
    return tab;
  };
  const closeConnection = page.close;
  page.close = async () => {
    await closeConnection();
    proc.kill();
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  return page;
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  const errors = [];
  ws.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      errors.push(details.exception?.description || details.text);
    }
    for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const once = (method) => new Promise((resolve) => {
    listeners.add(function listener(message) {
      if (message.method !== method) return;
      listeners.delete(listener);
      resolve(message.params);
    });
  });
  await send("Page.enable");
  await send("Runtime.enable");

  const page$ = {
    errors,
    send,
    socket: ws,
    async viewport(width, height, mobile = false) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    },
    async goto(url) {
      const loaded = once("Page.loadEventFired");
      await send("Page.navigate", { url });
      await loaded;
    },
    async reload() {
      const loaded = once("Page.loadEventFired");
      await send("Page.reload", {});
      await loaded;
    },
    // Runs in every document this tab loads from now on, before the page's own scripts.
    async beforeLoad(source) {
      await send("Page.addScriptToEvaluateOnNewDocument", { source });
    },
    async eval(expression) {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    },
    // A real pointer click at the element's centre (so the browser's own focus and scroll behaviour runs).
    async click(selector) {
      const box = await page$.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!box) throw new Error("找不到元素 " + selector);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
      }
    },
    // A conditional breakpoint whose condition records a value and returns false: a logpoint that never pauses.
    async logpoint(urlRegex, lineNumber, expression) {
      await send("Debugger.enable");
      const condition = `((globalThis.__uiLog ||= []).push(${expression}), false)`;
      await send("Debugger.setBreakpointByUrl", { urlRegex, lineNumber, condition });
    },
    async close() {
      try { await send("Browser.close"); } catch {}
      ws.close();
    },
  };
  return page$;
}

module.exports = { findChrome, launch, sleep };
