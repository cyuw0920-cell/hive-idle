"use strict";
// GAME-039-CTRL-1 step 2a: judge one side's G set as tools/sim/gate-b1.js main() does (same jobList order, same judge,
// same gate.json fields), from the runs/ files a2-run.cjs wrote with runJob's unchanged result.
//   node a2-gate.cjs <root> <dir>      (<dir>/runs → <dir>/gate.json)
const fs = require("fs"), path = require("path");
const [root, dir] = process.argv.slice(2);
const gate = require(root + "/tools/sim/gate-b1.js");
const fileOf = (job) => path.join(dir, "runs", [job.kind, job.id, job.workers ?? ""].join("-") + ".json");
const queue = gate.jobList();
const results = queue.map((job) => fs.existsSync(fileOf(job)) ? JSON.parse(fs.readFileSync(fileOf(job), "utf8")) : { ...job, missing: true });
const fails = gate.judge(results);
fs.writeFileSync(path.join(dir, "gate.json"), JSON.stringify({ version: 4, limits: gate.limits, fails, exceptions: fails.exceptions, notes: fails.notes,
  notApplicable: fails.notApplicable, results }, null, 1));
process.stdout.write("runs " + results.length + ", missing " + results.filter((r) => r.missing).length + ", fails " + fails.length + "\n");
