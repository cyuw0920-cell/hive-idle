"use strict";
// GAME-039-CTRL-1 step 1 (ctrl1-design 1.3): every run of the review, through ctrl1-run.cjs, N at a time.
//   node ctrl1-batch.cjs [--jobs 22] [--sets M,N,L,K,S]
// Sides: b4 = C:/Users/User/hive-idle-GAME-039-CTRL-1 (src = 9df5d5d), b3 = scratch w-b3 (c39871e). Read-only.
// Sets (registered):
//   M  nurse-emergency S99, b4 and b3: none + the B1-B2 supplementary 20 (tick ((at − 1) mod 11998) + 1)   → Q1–Q5, TECH-041
//   N  nurse-emergency F1 F2 S7 S2024 S1 S42 and water-emergency F1 F2 S7 S2024 S1 S42 S99, b4 and b3, none → Q2, Q4
//   L  baseline, 22 starts, b4 and b3, none                                                                → Q2, Q4
//   K  overload S99 and S1, fixed k: b4 at b3's own k and b3 at b4's own k of the SAME noise (B1-B2 e7 evidence),
//      none + the 20 of noise-list.json                                                                  → Q6
//   S  overload S7, b4 and b3 both at k = 11, none + the 20; per-tick nurse trace: b4 "auto" (its own > 4 days),
//      b3 the paired b4 run's days                                                                       → Q6 (S7), Q5
// Existing outputs are kept (a rerun only fills what is missing).
const fs = require("fs"), path = require("path");
const { spawn } = require("child_process");
const SP = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad";
const HERE = SP + "/ctrl1", OUT = HERE + "/out";
const ROOT = { b4: "C:/Users/User/hive-idle-GAME-039-CTRL-1", b3: SP + "/b1/w-b3" };
const E7 = "G:/我的雲端硬碟/Codex/Game/蜂巢放置/rounds/GAME-039/039-B-4施工證據/B1-B2/e7";
const list20 = JSON.parse(fs.readFileSync(SP + "/b4/noise-list.json", "utf8"));
const supp20 = list20.map(([n, at, c]) => [n, ((at - 1) % 11998) + 1, c]);
const synthetic = require(ROOT.b4 + "/tools/sim/lib.js").syntheticSeeds.map((s) => "S" + s);
const arg = (name, d) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : d; };
const parallel = Number(arg("--jobs", 22));
const sets = arg("--sets", "M,N,L,K,S").split(",");
const nName = (n) => (n ? n[0] : "none");
const ownK = (side, item, n) => JSON.parse(fs.readFileSync(path.join(E7, side, item, nName(n) + ".json"), "utf8")).k?.k ?? null;
function specs(phase) {
  const list = [];
  const add = (set, side, kind, id, n, extra = {}) => {
    const out = path.join(OUT, set, side, kind + "-" + id, nName(n) + ".json");
    if (fs.existsSync(out)) return;
    list.push({ root: ROOT[side], side, kind, id, noise: n, out, set, ...extra });
  };
  if (phase === 1) {
    if (sets.includes("M")) for (const side of ["b4", "b3"]) for (const n of [null, ...supp20]) add("M", side, "nurse-emergency", "S99", n);
    if (sets.includes("N")) for (const side of ["b4", "b3"]) {
      for (const id of ["F1", "F2", "S7", "S2024", "S1", "S42"]) add("N", side, "nurse-emergency", id, null);
      for (const id of ["F1", "F2", "S7", "S2024", "S1", "S42", "S99"]) add("N", side, "water-emergency", id, null);
    }
    if (sets.includes("L")) for (const side of ["b4", "b3"]) for (const id of ["F1", "F2", ...synthetic]) add("L", side, "baseline", id, null);
    if (sets.includes("K")) for (const id of ["S99", "S1"]) for (const n of [null, ...list20]) {
      add("K", "b4", "overload", id, n, { fixedK: ownK("b3", "ovl-" + id, n), kFrom: "b3" });
      add("K", "b3", "overload", id, n, { fixedK: ownK("b4", "ovl-" + id, n), kFrom: "b4" });
    }
    if (sets.includes("S")) for (const n of [null, ...list20]) add("S", "b4", "overload", "S7", n, { fixedK: 11, tickTrace: "auto" });
  } else if (sets.includes("S")) {
    for (const n of [null, ...list20]) {
      const b4 = path.join(OUT, "S", "b4", "overload-S7", nName(n) + ".json");
      const days = fs.existsSync(b4) ? JSON.parse(fs.readFileSync(b4, "utf8")).tickDays ?? [] : [];
      add("S", "b3", "overload", "S7", n, { fixedK: 11, tickTrace: days });
    }
  }
  return list;
}
async function pool(list) {
  let next = 0, done = 0;
  const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(parallel, list.length) }, () => new Promise((resolve) => {
    const take = () => {
      if (next >= list.length) return resolve();
      const s = list[next++];
      fs.mkdirSync(path.dirname(s.out), { recursive: true });
      const specFile = s.out.replace(/\.json$/, ".spec.json");
      fs.writeFileSync(specFile, JSON.stringify(s));
      const child = spawn(process.execPath, ["--max-old-space-size=4096", HERE + "/ctrl1-run.cjs", specFile], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      child.stdout.on("data", (d) => process.stdout.write(s.set + " " + d));
      child.stderr.on("data", (d) => { err += d; });
      child.on("exit", (code) => {
        done++;
        if (code) process.stdout.write("FAILED " + specFile + " " + err.slice(0, 400) + "\n");
        if (done % 20 === 0) process.stdout.write(`-- ${done}/${list.length} ${Math.round((Date.now() - t0) / 1000)} s\n`);
        take();
      });
    };
    take();
  })));
}
(async () => {
  await pool(specs(1));
  await pool(specs(2));
  process.stdout.write("CTRL1BATCH_DONE\n");
})();
