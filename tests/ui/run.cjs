// UI regression checks that need a real browser. Run from the repo root: node tests/ui/run.cjs
// Kept apart from `node --test` (simulation and pure functions) on purpose; see README.
"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { findChrome, launch } = require("./cdp.cjs");

const root = path.resolve(__dirname, "..", "..");
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

// Static files of the repo on a random local port.
function serve() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    // /cached/… serves the same files with a cache lifetime, like GitHub Pages; everything else is no-store.
    const cached = url.pathname.startsWith("/cached/");
    const pathname = cached ? url.pathname.slice("/cached".length) : url.pathname;
    const file = path.join(root, decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "cache-control": cached ? "max-age=600" : "no-store" });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function main() {
  const chrome = findChrome();
  if (chrome.error) {
    console.error("UI 檢查無法執行：" + chrome.error);
    process.exitCode = 2;
    return;
  }
  const checks = fs.readdirSync(__dirname).filter((name) => name.endsWith(".check.cjs")).sort();
  const server = await serve();
  const origin = "http://127.0.0.1:" + server.address().port;
  let failed = 0;
  try {
    for (const name of checks) {
      const page = await launch(chrome.path);
      try {
        const result = await require(path.join(__dirname, name))({ page, origin, root });
        for (const line of result.passed) console.log("ok   " + name + " · " + line);
        for (const line of result.failed) console.log("FAIL " + name + " · " + line);
        if (page.errors.length) {
          result.failed.push("頁面例外");
          for (const error of page.errors) console.log("FAIL " + name + " · 頁面例外：" + error);
        }
        failed += result.failed.length;
      } finally {
        await page.close();
      }
    }
  } finally {
    server.close();
  }
  console.log(failed ? "\nUI 檢查失敗：" + failed + " 項" : "\nUI 檢查全部通過（" + checks.length + " 個檢查檔）");
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error("UI 檢查中止：" + (error.stack || error.message));
  process.exitCode = 1;
});
