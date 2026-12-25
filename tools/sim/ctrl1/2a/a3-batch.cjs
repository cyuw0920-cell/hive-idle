"use strict";
// GAME-039-CTRL-1 step 2a 窄範圍補驗 (33 號; ctrl1-design 第 7 節登記): the 17 distinct runs × 2 sides = 34 runs, each from its
// 2a spec file unchanged (root, side, set, kind, id, noise, fixedK, reversalDays), only the output paths moved to c3/out/ and
// hourlyOut added; through a3-run.cjs. Existing outputs are kept (no re-run of a finished run).
//   node a3-batch.cjs [--jobs 28] [--list]
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const HERE = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a";
const OLD = HERE + "/out", NEW = HERE + "/c3/out";
// [set, kind-id-workers, noise, items]
const RUNS = [
  ["G", "near-cap-S2024-", "none", "c"], ["G", "near-cap-S42-", "none", "c"], ["G", "overload-S2024-", "none", "c"], ["G", "overload-S42-", "none", "b,c"],
  ["NS", "water-emergency-S2024-", "noise-s09", "c"],
  ["KS", "overload-S99-", "noise-t1", "c"], ["KS", "overload-S99-", "noise-t1n2", "c"], ["KF", "overload-S99-", "noise-t1", "c"], ["KF", "overload-S99-", "noise-t1n2", "c"],
  ["NS", "water-emergency-S99-", "noise-t1n2", "a,b"],
  ["NS", "nurse-emergency-S99-", "noise-t1", "a"], ["NS", "water-emergency-S7-", "noise-s01", "a"], ["NS", "water-emergency-S42-", "noise-s10", "a"],
  ["NS", "water-emergency-S42-", "noise-s13", "a"], ["NS", "water-emergency-S99-", "noise-t1", "a"], ["NS", "water-emergency-S99-", "noise-s04", "a"],
  ["NS", "water-emergency-S99-", "noise-s14", "a"],
];
const list = [];
for (const side of ["a", "pre"]) for (const [set, key, noise, items] of RUNS) {
  const old = JSON.parse(fs.readFileSync(path.join(OLD, set, side, key, noise + ".spec.json"), "utf8"));
  const spec = { ...old, out: path.join(NEW, set, side, key, noise + ".json"), hourlyOut: path.join(NEW, set, side, key, noise + ".hourly.json.gz"), items,
    orig: path.join(OLD, set, side, key, noise + ".json") };
  if (old.runOut) { spec.runOut = path.join(NEW, set, side, "runs", key + ".json"); spec.origRunOut = old.runOut; }
  list.push(spec);
}
if (list.length !== 34 || new Set(list.map((s) => s.out)).size !== 34) throw new Error("run list must be 34 distinct runs");
if (process.argv.includes("--list")) { fs.mkdirSync(NEW, { recursive: true }); fs.writeFileSync(HERE + "/c3/run-list.json", JSON.stringify(list, null, 1)); console.log(list.length); process.exit(0); }
const parallel = Number(process.argv[process.argv.indexOf("--jobs") + 1]) || 28;
(async () => {
  const todo = list.filter((s) => !fs.existsSync(s.out)).sort((x, y) => (x.kind === "overload" || x.kind === "near-cap" ? 0 : 1) - (y.kind === "overload" || y.kind === "near-cap" ? 0 : 1));
  let next = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= todo.length) return resolve();
      const s = todo[next++];
      fs.mkdirSync(path.dirname(s.out), { recursive: true });
      const specFile = s.out.replace(/\.json$/, ".spec.json");
      fs.writeFileSync(specFile, JSON.stringify(s));
      const p = spawn(process.execPath, ["--max-old-space-size=4096", HERE + "/c3/a3-run.cjs", specFile], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      p.stdout.on("data", (d) => process.stdout.write(d));
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => { if (code) process.stdout.write("FAIL " + specFile + " " + err.slice(0, 400) + "\n"); take(); });
    };
    take();
  })));
  console.log("done", Math.round((Date.now() - t0) / 1000) + "s");
})();
