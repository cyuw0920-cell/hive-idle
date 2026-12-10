const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony");
const time = require("../src/world-time");

const hour = 50;
const day = 24 * hour;
const month = 30 * day;
const year = 12 * month;

test("world time: 50 ticks per hour, built on the simulation's 1,200-tick day", () => {
  assert.equal(time.ticksPerDay, colony.ticksPerDay);
  assert.equal(time.ticksPerHour, hour);
  assert.equal(day, 1200);
  assert.equal(time.daysPerYear, 360);
});

test("world time: unit boundaries count from 0 with no leap years", () => {
  assert.deepEqual(time.date(0), { year: 0, month: 0, day: 0, hour: 0 });
  assert.deepEqual(time.date(hour - 1), { year: 0, month: 0, day: 0, hour: 0 });
  assert.deepEqual(time.date(hour), { year: 0, month: 0, day: 0, hour: 1 });
  assert.deepEqual(time.date(day - 1), { year: 0, month: 0, day: 0, hour: 23 });
  assert.deepEqual(time.date(day), { year: 0, month: 0, day: 1, hour: 0 });
  assert.deepEqual(time.date(month - 1), { year: 0, month: 0, day: 29, hour: 23 });
  assert.deepEqual(time.date(month), { year: 0, month: 1, day: 0, hour: 0 });
  assert.deepEqual(time.date(year - 1), { year: 0, month: 11, day: 29, hour: 23 });
  assert.deepEqual(time.date(year), { year: 1, month: 0, day: 0, hour: 0 });
  assert.deepEqual(time.date(360 * day), { year: 1, month: 0, day: 0, hour: 0 });
});

test("world time: many years stay exact and the year has no cap", () => {
  const tick = 1234 * year + 7 * month + 19 * day + 5 * hour + 49;
  assert.deepEqual(time.date(tick), { year: 1234, month: 7, day: 19, hour: 5 });
  assert.equal(time.label(tick), "1234年 7月 19日 5時");
});

test("world time label: year, month and day are hidden when 0; the hour always shows", () => {
  const cases = [
    [0, "0時"],
    [day, "1日 0時"],
    [month, "1月 0時"],
    [year, "1年 0時"],
    [year + 2 * day + 8 * hour, "1年 2日 8時"],
    [6 * month + 6 * day + 8 * hour, "6月 6日 8時"],
    [2 * year + 6 * month + 6 * day + 8 * hour, "2年 6月 6日 8時"],
    [2 * year + 6 * day, "2年 6日 0時"],
    [6 * month, "6月 0時"],
    [23 * hour, "23時"],
  ];
  for (const [tick, expected] of cases) assert.equal(time.label(tick), expected, "tick " + tick);
});
