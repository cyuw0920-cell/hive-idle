"use strict";
// GAME-039-CTRL-1 補充審查 R1／R2／R4 batch (ctrl1-design 3.3). Each spec is the step-1 spec of the same run
// (root, side, kind, id, noise, fixedK) with a new out path. R1: the 58 runs with original emergency-trim flags
// (inventory.json). R2: M + N (68), counts only. R4: S b3 overload-S7 none / noise-d100 / noise-s01 (noise-d200 is in R1).
//   node sup-batch.cjs [--jobs 22] [--only R1,R2,R4] [--list]
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const HERE = __dirname, STEP1 = path.join(HERE, "..", "out"), OUT = path.join(HERE, "out");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const parallel = Number(arg("--jobs", 22)), only = arg("--only", "R1,R2,R4").split(",");
const inv = JSON.parse(fs.readFileSync(path.join(HERE, "inventory.json"), "utf8"));
const list = [];
const add = (R, set, side, item, noise, extra = {}) => {
  const step1 = path.join(STEP1, set, side, item, noise + ".json");
  const s1 = JSON.parse(fs.readFileSync(step1.replace(/\.json$/, ".spec.json"), "utf8"));
  const out = path.join(OUT, R, set, side, item, noise + ".json");
  if (list.some((x) => x.step1 === step1)) return; // de-duplicated
  list.push({ root: s1.root, side, kind: s1.kind, id: s1.id, noise: s1.noise, fixedK: s1.fixedK ?? null, set: R, step1, out, ...extra });
};
if (only.includes("R1")) for (const r of inv.runs) add("R1", r.set, r.side, r.item, r.noise);
if (only.includes("R2")) for (const set of ["M", "N"]) for (const side of ["b4", "b3"]) {
  const d = path.join(STEP1, set, side);
  for (const it of fs.readdirSync(d)) for (const f of fs.readdirSync(path.join(d, it))) if (!f.includes(".spec.")) add("R2", set, side, it, f.replace(".json", ""), { countsOnly: true });
}
if (only.includes("R4")) for (const n of ["none", "noise-d100", "noise-d200", "noise-s01"]) add("R4", "S", "b3", "overload-S7", n);
if (process.argv.includes("--list")) {
  const by = {}; for (const s of list) by[s.set] = (by[s.set] ?? 0) + 1;
  console.log(JSON.stringify(by), list.length);
  fs.writeFileSync(path.join(HERE, "run-list.json"), JSON.stringify(list.map((s) => [s.set, s.side, s.kind, s.id, s.noise?.[0] ?? "none", s.fixedK]), null, 0));
  process.exit(0);
}
(async () => {
  let next = 0, done = 0; const t0 = Date.now();
  const todo = list.filter((s) => !fs.existsSync(s.out));
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= todo.length) return resolve();
      const s = todo[next++];
      fs.mkdirSync(path.dirname(s.out), { recursive: true });
      const sf = s.out.replace(/\.json$/, ".spec.json");
      fs.writeFileSync(sf, JSON.stringify(s));
      const child = spawn(process.execPath, ["--max-old-space-size=6144", path.join(HERE, "sup-run.cjs"), sf], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      child.stdout.on("data", (d) => process.stdout.write(d));
      child.stderr.on("data", (d) => { err += d; });
      child.on("exit", (code) => { done++; if (code) process.stdout.write("FAILED " + sf + " " + err.slice(0, 400) + "\n"); if (done % 20 === 0) process.stdout.write(`-- ${done}/${todo.length} ${Math.round((Date.now() - t0) / 1000)} s\n`); take(); });
    };
    take();
  })));
  process.stdout.write("SUPBATCH_DONE\n");
})();
