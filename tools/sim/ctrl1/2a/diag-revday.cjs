"use strict";
// 2a diagnostic (stop-condition trace, disclosed): forage-pollen S2024 with SIM_REVERSAL_DAYS=1 on one side, to list the days
// with > 4 non-emergency reversals. Unchanged gate-b1 runJob; prints result.reversalDays.over4 and the reversal classes.
for (const k of Object.keys(process.env)) if (k.startsWith("SIM_") || k === "B4_CREW") delete process.env[k];
process.env.SIM_REVERSAL_DAYS = "1";
const [root, kind, id] = process.argv.slice(2);
const gate = require(root + "/tools/sim/gate-b1.js");
const r = gate.runJob({ kind, grade: "A", id });
console.log(JSON.stringify({ over4: r.reversalDays?.over4 ?? null, classes: Object.fromEntries(["forage", "indoor", "nurse"].map((n) => [n, r.metrics.reversalClasses[n].nonEmergencyMaxPerDay])),
  injected: r.injected ?? null, days: (r.reversalDays?.perDay ?? null) && Object.keys(r.reversalDays.perDay).length }));
