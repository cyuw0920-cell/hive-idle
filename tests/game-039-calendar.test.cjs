"use strict";
// GAME-039-0 T2 (parameters) and T3 (task sheet v3: seasons and the bee calendar, derived from the tick, nothing stored).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const colony = require("../src/colony.js");
const worldTime = require("../src/world-time.js");
const params = require("../src/colony-params.js");
const calendar = require("../src/bee-calendar.js");
const { loadFixture } = require("../tools/sim/lib.js");

const day = colony.ticksPerDay;
const year = 360 * day;

test("T2: parameters are frozen, versioned, marked calibrated or not, and can be overridden for the harness", () => {
  assert.ok(Object.isFrozen(params) && Object.isFrozen(params.definitions) && Object.isFrozen(params.defaults));
  assert.equal(params.paramsVersion, 1);
  const walk = (defs, visit) => { for (const def of Object.values(defs)) Object.hasOwn(def, "calibrated") ? visit(def) : walk(def, visit); };
  let entries = 0;
  walk(params.definitions, (def) => { entries++; assert.equal(typeof def.calibrated, "boolean"); assert.ok(def.source); assert.ok(Object.isFrozen(def)); });
  assert.ok(entries >= 25);
  assert.equal(params.defaults.transition.graceTicks, 30 * day);
  const tried = params.values({ satiety: { max: 80 } });
  assert.equal(tried.satiety.max, 80);
  assert.equal(tried.satiety.seekBelow, params.defaults.satiety.seekBelow);
  assert.equal(params.defaults.satiety.max, 100, "an override leaves the defaults alone");
  assert.throws(() => params.values({ satiety: { maxx: 1 } }), /unknown colony param satiety.maxx/);
  assert.equal(params.ticksPerDay, day);
});

test("T2: the legacy rules do not read the new parameters", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/colony.js"), "utf8");
  const legacy = source.slice(source.indexOf("function stepLegacy"), source.indexOf("function advance(state"));
  const before = source.slice(0, source.indexOf("// ---- GAME-039-0: rules version"));
  assert.ok(!/paramsOf\(/.test(before.replace(/function initialState[\s\S]*?\n  }\n/, "")), "only initialState (defaults) and the 039 block read params");
  assert.ok(!/paramsOf\(/.test(legacy.slice(0, legacy.indexOf("// ---- GAME-039-0"))));
});

const day0 = (days) => days * day;

test("T3 (v3): seasons from day 0: spring 0–89, summer 90–179, autumn 180–269, winter 270–359, day 1-based", () => {
  const at = (days) => calendar.seasonAt(day0(days));
  assert.deepEqual(at(0), { season: 0, seasonName: "春", dayOfSeason: 1, dayOfYear: 0, cycle: 0 });
  assert.deepEqual(at(89), { season: 0, seasonName: "春", dayOfSeason: 90, dayOfYear: 89, cycle: 0 });
  assert.deepEqual(at(90), { season: 1, seasonName: "夏", dayOfSeason: 1, dayOfYear: 90, cycle: 0 });
  assert.deepEqual(at(179), { season: 1, seasonName: "夏", dayOfSeason: 90, dayOfYear: 179, cycle: 0 });
  assert.deepEqual(at(180), { season: 2, seasonName: "秋", dayOfSeason: 1, dayOfYear: 180, cycle: 0 });
  assert.deepEqual(at(269), { season: 2, seasonName: "秋", dayOfSeason: 90, dayOfYear: 269, cycle: 0 });
  assert.deepEqual(at(270), { season: 3, seasonName: "冬", dayOfSeason: 1, dayOfYear: 270, cycle: 0 });
  assert.deepEqual(at(299), { season: 3, seasonName: "冬", dayOfSeason: 30, dayOfYear: 299, cycle: 0 });
  assert.deepEqual(at(300), { season: 3, seasonName: "冬", dayOfSeason: 31, dayOfYear: 300, cycle: 0 });
  assert.deepEqual(at(359), { season: 3, seasonName: "冬", dayOfSeason: 90, dayOfYear: 359, cycle: 0 });
  assert.deepEqual(at(360), { season: 0, seasonName: "春", dayOfSeason: 1, dayOfYear: 0, cycle: 1 });
  assert.equal(calendar.seasonAt(day0(90) - 1).season, 0, "the last tick of day 89 is still spring");
  assert.deepEqual(calendar.seasonAt(-5), calendar.seasonAt(0));
});

test("T3 (v3): the bee calendar starts on 2050-03-01, months 3…12, 1, 2, and the year turns on 1 January", () => {
  const at = (days) => calendar.beeCalendarAt(day0(days));
  const date = (year, month, d, seasonName) => ({ year, month, day: d, season: ["春", "夏", "秋", "冬"].indexOf(seasonName), seasonName });
  assert.deepEqual(at(0), date(2050, 3, 1, "春"));
  assert.deepEqual(at(89), date(2050, 5, 30, "春"));
  assert.deepEqual(at(90), date(2050, 6, 1, "夏"));
  assert.deepEqual(at(179), date(2050, 8, 30, "夏"));
  assert.deepEqual(at(180), date(2050, 9, 1, "秋"));
  assert.deepEqual(at(269), date(2050, 11, 30, "秋"));
  assert.deepEqual(at(270), date(2050, 12, 1, "冬"));
  assert.deepEqual(at(299), date(2050, 12, 30, "冬"));
  assert.deepEqual(at(300), date(2051, 1, 1, "冬"), "winter spans two calendar years");
  assert.deepEqual(at(359), date(2051, 2, 30, "冬"));
  assert.deepEqual(at(360), date(2051, 3, 1, "春"));
  assert.deepEqual(params.defaults.calendar.beeEpoch, { year: 2050, month: 3, day: 1 });
});

test("T3 (v3): seasons repeat every 432,000 ticks; days agree with WorldTime; no Date; WorldTime unchanged", () => {
  for (let d = 0; d < 3 * 360; d++) {
    const tick = d * day + (d * 37) % day;
    const s = calendar.seasonAt(tick), next = calendar.seasonAt(tick + 432000);
    assert.equal(next.season, s.season);
    assert.equal(next.dayOfSeason, s.dayOfSeason);
    assert.equal(next.cycle, s.cycle + 1);
    const date = worldTime.date(tick);
    assert.equal(calendar.totalDaysAt(tick), (date.year * 12 + date.month) * 30 + date.day);
  }
  const source = fs.readFileSync(path.join(__dirname, "../src/bee-calendar.js"), "utf8");
  assert.ok(!/Date\b|Math\.random|world-time|WorldTime\.date/.test(source.replace(/\/\/.*$/gm, "")));
  const RealDate = globalThis.Date;
  try {
    globalThis.Date = function () { throw new Error("Date used"); };
    assert.equal(calendar.beeCalendarAt(123456).month, 6);
  } finally {
    globalThis.Date = RealDate;
  }
  assert.deepEqual(worldTime.date(4724113), { year: 10, month: 11, day: 6, hour: 18 });
  assert.equal(worldTime.label(4724113), "10年 11月 6日 18時");
});

test("T3 (v3): F1 = 2061-02-07 winter day 67, F2 = 2061-10-05 autumn day 35 (04 task sheet, section 1)", () => {
  const f1 = loadFixture("F1"), f2 = loadFixture("F2");
  assert.equal(calendar.totalDaysAt(f1.tick), 3936);
  assert.equal(calendar.totalDaysAt(f2.tick), 4174);
  assert.deepEqual(calendar.beeCalendarAt(f1.tick), { year: 2061, month: 2, day: 7, season: 3, seasonName: "冬" });
  assert.equal(calendar.seasonAt(f1.tick).dayOfSeason, 67);
  assert.deepEqual(calendar.beeCalendarAt(f2.tick), { year: 2061, month: 10, day: 5, season: 2, seasonName: "秋" });
  assert.equal(calendar.seasonAt(f2.tick).dayOfSeason, 35);
});

test("T3 (v3): the calendar is not stored, not in the HUD, and no seasonStartDay is left", () => {
  const state = colony.initialState(1);
  for (const name of ["calendar", "season", "beeCalendar", "seasonStartDay"]) assert.ok(!Object.hasOwn(state, name));
  for (const file of ["app.js", "hud-summary.js", "world-time.js"]) {
    assert.ok(!/BeeCalendar|bee-calendar|beeCalendarAt|seasonAt/.test(fs.readFileSync(path.join(__dirname, "../src", file), "utf8")), file);
  }
  assert.ok(!fs.readFileSync(path.join(__dirname, "../index.html"), "utf8").includes("bee-calendar"));
  assert.ok(!JSON.stringify(params.definitions).includes("seasonStartDay"));
});
