"use strict";
// GAME-039-B-3 (10 任務單 15.3, 16.2): the test consumer of bee bread. It is tools/sim only, never a rule: the game
// has no bee-bread eater until C. spec "N/H" (or "N" = "N/1"): N bee bread from state.pollenStore.bread every H game
// hours, at each tick where (tick − startTick) is a whole number of H hours. What it cannot take is a short hour.
// The registered rates (b3-design.md 10.2): 0, low "1/4", mid "1", high "2".
const hour = 50;
function parse(spec) {
  const [n, h] = String(spec ?? "0").split("/");
  const amount = +n || 0, every = +(h || 1);
  if (!Number.isInteger(amount) || amount < 0 || !Number.isInteger(every) || every < 1) throw new Error("consumer spec " + spec);
  return { amount, every, label: amount ? amount + "/" + every : "0" };
}
// Takes the bread due at this tick; returns { due, taken } (taken ≤ due).
function step(state, consumer, startTick) {
  if (!consumer.amount || !state.pollenStore || (state.tick - startTick) % (consumer.every * hour) !== 0) return { due: 0, taken: 0 };
  const taken = Math.min(consumer.amount, state.pollenStore.bread);
  state.pollenStore.bread -= taken;
  return { due: consumer.amount, taken };
}
module.exports = { parse, step, hour };
