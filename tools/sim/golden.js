"use strict";
// GAME-039-0 T9: prints the legacy-projection SHA-256 of every start after 1,000 / 12,000 / 48,000 ticks.
// Run once on c06dede to make the expected table in tests/game-039-golden.test.cjs:  node tools/sim/golden.js
// TECH-013: `--projected` prints the same table with the start headings left out (fromCell and fromK of every
// walk.from and crawl.from), the fields the route cache used to share between bees.
const colony = require("../../src/colony.js");
const { start, startIds, legacyHash } = require("./lib.js");
const marks = [1000, 12000, 48000];

// Every `walk` or `crawl` object anywhere in the state, wherever the job keeps it.
function withoutStartHeadings(state) {
  const copy = structuredClone(state);
  (function visit(value) {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if ((key === "walk" || key === "crawl") && child?.from && typeof child.from === "object") {
        delete child.from.fromCell;
        delete child.from.fromK;
      }
      visit(child);
    }
  })(copy);
  return copy;
}
const projectedHash = (state) => legacyHash(withoutStartHeadings(state));

function table(hash) {
  const result = {};
  for (const id of startIds) {
    const state = start(id);
    let done = 0;
    result[id] = {};
    for (const mark of marks) {
      colony.advance(state, mark - done);
      done = mark;
      result[id][mark] = hash(state);
    }
    process.stderr.write(id + " ");
  }
  return result;
}

if (require.main === module) {
  console.log(JSON.stringify(table(process.argv.includes("--projected") ? projectedHash : legacyHash), null, 1));
}
module.exports = { marks, withoutStartHeadings, projectedHash, table };
