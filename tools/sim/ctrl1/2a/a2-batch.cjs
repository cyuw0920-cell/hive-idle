"use strict";
// GAME-039-CTRL-1 step 2a batch (ctrl1-design 5.3). Both sides ("a" = the 2a checkout, "pre" = a worktree of 2075de0, src =
// 9df5d5d), the same specs, through a2-run.cjs. Sets:
//   G   the whole gate-b1 jobList (379 jobs), as gate-b1 runs them (no SIM_REVERSAL_DAYS); runOut = the gate runs/ file
//   NS  nurse-emergency and water-emergency × 7 starts × the 20 supplementary noises (tick ((at − 1) mod 11998) + 1)
//   KS  overload S99 / S1 / S7, the k chosen by the side itself (chooseK runs), no noise + the 20 primary noises
//   KF  overload S99 / S1 at the fixed k of CTRL-1 step 1's K set (B-3's own k for the same noise), no noise + 20
//   SF  overload S7 at k = 11 (CTRL-1 step 1's S set), no noise + 20
// KS / KF / SF with SIM_REVERSAL_DAYS = 1 (the step-1 specs). Existing outputs are kept.
//   node a2-batch.cjs [--jobs 22] [--only G,NS,…] [--sides a,pre] [--list]
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad";
const HERE = SP + "/c2a", OUT = HERE + "/out";
const ROOT = { a: "C:/Users/User/hive-idle-GAME-039-CTRL-1-2a", pre: HERE + "/pre" };
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const parallel = Number(arg("--jobs", 22)), only = arg("--only", "G,NS,KS,KF,SF").split(","), sides = arg("--sides", "a,pre").split(",");
const primary = JSON.parse(fs.readFileSync(SP + "/b4/noise-list.json", "utf8"));
const mapped = primary.map(([n, at, c]) => [n, ((at - 1) % 11998) + 1, c]);
const gate = require(ROOT.pre + "/tools/sim/gate-b1.js");
const STEP1 = SP + "/ctrl1/out";
const list = [];
const nm = (n) => (n ? n[0] : "none");
for (const side of sides) {
  const root = ROOT[side];
  const add = (set, s) => {
    const key = [s.kind, s.id, s.workers ?? ""].join("-");
    const out = path.join(OUT, set, side, key, nm(s.noise) + ".json");
    const spec = { root, side, set, noise: null, ...s, out };
    if (set === "G") spec.runOut = path.join(OUT, "G", side, "runs", key + ".json");
    list.push(spec);
  };
  if (only.includes("G")) for (const job of gate.jobList()) add("G", { kind: job.kind, grade: job.grade, id: job.id, ...(job.workers != null ? { workers: job.workers } : {}) });
  if (only.includes("NS")) for (const kind of ["nurse-emergency", "water-emergency"]) for (const id of ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"])
    for (const n of mapped) add("NS", { kind, id, noise: n });
  if (only.includes("KS")) for (const id of ["S99", "S1", "S7"]) for (const n of [null, ...primary]) add("KS", { kind: "overload", id, noise: n, reversalDays: true });
  if (only.includes("KF")) for (const id of ["S99", "S1"]) for (const n of [null, ...primary]) {
    const s1 = JSON.parse(fs.readFileSync(path.join(STEP1, "K", "b4", "overload-" + id, nm(n) + ".spec.json"), "utf8"));
    if (JSON.stringify(s1.noise) !== JSON.stringify(n)) throw new Error("KF noise mismatch " + id + " " + nm(n));
    add("KF", { kind: "overload", id, noise: n, fixedK: s1.fixedK, reversalDays: true, step1: path.join(STEP1, "K", "b4", "overload-" + id, nm(n) + ".json") });
  }
  if (only.includes("SF")) for (const n of [null, ...primary]) {
    const s1 = JSON.parse(fs.readFileSync(path.join(STEP1, "S", "b4", "overload-S7", nm(n) + ".spec.json"), "utf8"));
    if (JSON.stringify(s1.noise) !== JSON.stringify(n) || s1.fixedK !== 11) throw new Error("SF spec mismatch " + nm(n));
    add("SF", { kind: "overload", id: "S7", noise: n, fixedK: 11, reversalDays: true, step1: path.join(STEP1, "S", "b4", "overload-S7", nm(n) + ".json") });
  }
}
if (process.argv.includes("--list")) {
  const by = {}; for (const s of list) by[s.set + ":" + s.side] = (by[s.set + ":" + s.side] ?? 0) + 1;
  console.log(JSON.stringify(by), list.length);
  fs.writeFileSync(HERE + "/run-list.json", JSON.stringify(list.map((s) => [s.set, s.side, s.kind, s.id, s.workers ?? null, nm(s.noise), s.fixedK ?? null])));
  process.exit(0);
}
(async () => {
  // the longest jobs first (overload / near-cap run chooseK), then the rest
  const weight = (s) => (s.kind === "overload" || s.kind === "near-cap" ? 0 : s.kind.startsWith("sweep") || s.kind === "robust" ? 2 : 1);
  const todo = list.filter((s) => !fs.existsSync(s.out)).sort((x, y) => weight(x) - weight(y));
  let next = 0, done = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= todo.length) return resolve();
      const s = todo[next++];
      fs.mkdirSync(path.dirname(s.out), { recursive: true });
      const sf = s.out.replace(/\.json$/, ".spec.json");
      fs.writeFileSync(sf, JSON.stringify(s));
      const child = spawn(process.execPath, ["--max-old-space-size=6144", HERE + "/a2-run.cjs", sf], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      child.stdout.on("data", (d) => process.stdout.write(d));
      child.stderr.on("data", (d) => { err += d; });
      child.on("exit", (code) => { done++; if (code) process.stdout.write("FAILED " + sf + " " + err.slice(0, 400) + "\n"); if (done % 50 === 0) process.stdout.write(`-- ${done}/${todo.length} ${Math.round((Date.now() - t0) / 1000)} s\n`); take(); });
    };
    take();
  })));
  process.stdout.write("A2BATCH_DONE\n");
})();
