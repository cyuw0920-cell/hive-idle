"use strict";
// GAME-039-0 T8 — online = offline. The same start and the same N ticks give the same complete state by every
// route the game has: one advance(N); N × advance(1); advanceElapsed in irregular millisecond pieces at speed
// 1, 2 and 4 with a pendingMs remainder; and save.catchUp with the tab closed and reopened (write → read) in
// between, each session at most the 20-minute offline limit.
//
// EXCLUDED: no field. The whole state is compared with deepEqual. (If a field ever has to be left out, list it
// here with the reason; a field that any rule reads may never be listed.)
const EXCLUDED = Object.freeze([]);
// TECH-013 (fixed in CombWalk.plan): the closed-tab route with write → read between sessions used to differ in
// fromCell/fromK of walk start poses and had its own exclusion list; it is compared whole now, like every route.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const saves = require("../src/save.js");
const { start } = require("../tools/sim/lib.js");

const starts = ["F1", "F2", "S1", "S425", "S65535"];
const counts = [1, 599, 12000, 48000];
const stepMs = colony.settings.stepMs;
const compare = (actual, expected, label) => {
  const strip = (state) => { const copy = structuredClone(state); for (const name of EXCLUDED) delete copy[name]; return copy; };
  assert.deepEqual(strip(actual), strip(expected), label);
};

// Deterministic irregular pieces (0 ms, sub-tick, several ticks, a few seconds) summing exactly to total.
function pieces(total, salt) {
  const out = [];
  let left = total, k = salt;
  while (left > 0) {
    k = (Math.imul(k ^ (k >>> 13), 0x5bd1e995) + 0x9e3779b9) >>> 0;
    const size = [0, 1, 37, 99, 100, 101, 250, 1234, 4999][k % 9];
    const piece = Math.min(left, size);
    out.push(piece);
    left -= piece;
  }
  return out;
}

for (const id of starts) {
  test("T8: " + id + " gives the same state by advance(N), N × advance(1), advanceElapsed and catch-up", () => {
    const origin = start(id);
    for (const n of counts) {
      const expected = colony.advance(structuredClone(origin), n);
      const single = structuredClone(origin);
      for (let i = 0; i < n; i++) colony.advance(single, 1);
      compare(single, expected, id + " N=" + n + " ×advance(1)");

      for (const speed of colony.speeds) {
        // the remainder r: r × speed < one tick, so it stays in pendingMs
        const remainder = Math.floor((stepMs - 1) / speed);
        const from = Object.assign(structuredClone(origin), { speed, pendingMs: 0 });
        const reference = colony.advance(structuredClone(from), n);
        reference.pendingMs = remainder * speed;

        const live = structuredClone(from);
        let ticks = 0;
        for (const ms of pieces(n * stepMs / speed + remainder, n + speed)) ticks += colony.advanceElapsed(live, ms);
        assert.equal(ticks, n);
        compare(live, reference, id + " N=" + n + " advanceElapsed ×" + speed);

        // closed tab: each reopening reads the last save and catches up at most offlineLimitMs of real time
        let save = { saveVersion: saves.saveVersion, savedAt: 0, state: structuredClone(from) };
        let left = n * stepMs / speed + remainder, now = 0, sessions = 0;
        while (left > 0) {
          const span = Math.min(left, saves.offlineLimitMs);
          now += span;
          left -= span;
          saves.catchUp(save, now);
          const reopened = saves.read(saves.write(save.state, now));
          assert.equal(reopened.kind, "ready");
          save = reopened.save;
          sessions++;
        }
        assert.ok(sessions >= 1);
        compare(save.state, reference, id + " N=" + n + " catch-up ×" + speed + " in " + sessions + " session(s)");
        // the same sessions without a reload in between are compared whole
        const unbroken = { saveVersion: saves.saveVersion, savedAt: 0, state: structuredClone(from) };
        const total = n * stepMs / speed + remainder;
        for (let t = 0, at = 0; t < sessions; t++) { at = Math.min(at + saves.offlineLimitMs, total); saves.catchUp(unbroken, at); unbroken.savedAt = at; }
        compare(unbroken.state, reference, id + " N=" + n + " catch-up ×" + speed + " without reload");
      }
    }
  });
}
