"use strict";
// GAME-039-CTRL-1 step 2a (31 號第六節-2): the per-run table of differing hours, from the a2-run.cjs outputs.
// One line per run pair: set, kind, id, workers, noise, a.diffHours (calls where the a controller and the pre controller give a
// different complete output on a's own input), pre.diffHours (the same on pre's input), first differing hour on a's side, the
// categories meeting the clause there, whether the two trajectories differ, aux differing calls (chooseK / warm-up), a / pre status.
const fs = require("fs"), path = require("path");
const H = "C:/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/c2a", OUT = H + "/out";
const list = JSON.parse(fs.readFileSync(H + "/run-list.json", "utf8"));
const rows = new Map();
for (const [set, side, kind, id, workers, noise] of list) {
  const f = path.join(OUT, set, side, [kind, id, workers ?? ""].join("-"), noise + ".json");
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  const k = [set, kind, id, workers ?? "", noise].join("\t");
  (rows.get(k) ?? rows.set(k, {}).get(k))[side] = r;
}
const lines = ["set\tkind\tid\tworkers\tnoise\ta.diffHours\tpre.diffHours\ta.firstDiffHour\tclause\ttrajDiffer\ta.auxDiff\tpre.auxDiff\tpre.status\ta.status"];
for (const [k, { a, pre }] of rows) {
  const c = a.firstDiff ? Object.entries(a.firstDiff.clause).filter(([, v]) => v).map(([n]) => n).join("+") : "";
  lines.push([k, a.diffHours ?? "-", pre.diffHours ?? "-", a.firstDiff?.h ?? "", c, a.trajDigest && pre.trajDigest ? (a.trajDigest !== pre.trajDigest ? 1 : 0) : "-",
    a.aux.diff, pre.aux.diff, pre.status ?? "", a.status ?? ""].join("\t"));
}
fs.writeFileSync(OUT + "/diff-hours.tsv", lines.join("\n") + "\n");
const withDiff = [...rows.values()].filter(({ a, pre }) => a.diffHours || pre.diffHours || a.aux.diff || pre.aux.diff).length;
process.stdout.write("rows " + rows.size + ", with any differing call " + withDiff + "\n");
