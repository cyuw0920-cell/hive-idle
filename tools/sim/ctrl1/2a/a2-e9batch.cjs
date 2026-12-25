"use strict";
// GAME-039-CTRL-1 step 2a E9 batch (ctrl1-design 5.5): sides a and pre × the 7 starts × (no noise + the 20 of noise-list.json with
// the tick mapped into the 30-day run, at' = ((at − 1) mod 36000) + 1, B1-B2's "mapped" set), through a2-e9.cjs.
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad", H = SP + "/c2a", OUT = H + "/out/E9";
const starts = ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"];
const mapped = JSON.parse(fs.readFileSync(SP + "/b4/noise-list.json", "utf8")).map(([n, at, c]) => [n, ((at - 1) % 36000) + 1, c]);
const list = [];
for (const side of ["a", "pre"]) for (const id of starts) for (const [n, at, c] of [["none", 0, 0], ...mapped]) {
  const out = path.join(OUT, side, id + "-" + n + ".json");
  if (!fs.existsSync(out)) list.push([side, id, n, at, c, out]);
}
let next = 0, done = 0;
Promise.all(Array.from({ length: Math.min(Number(process.env.E9_JOBS || 22), list.length) }, () => new Promise((resolve) => {
  const take = () => {
    if (next >= list.length) return resolve();
    const a = list[next++];
    const child = spawn(process.execPath, [H + "/a2-e9.cjs", ...a.map(String)], { stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; child.stderr.on("data", (d) => { err += d; });
    child.on("exit", (code) => { done++; if (code) process.stdout.write("FAILED " + a.join(" ") + " " + err.slice(0, 300) + "\n"); take(); });
  };
  take();
}))).then(() => process.stdout.write("E9BATCH_DONE " + done + "\n"));
