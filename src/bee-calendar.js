(() => {
  "use strict";

  // GAME-039-0 T3 (task sheet v3): the bee calendar. Pure functions of the tick; nothing is stored in the save and
  // nothing here is shown in the HUD yet (the HUD keeps WorldTime's dates; switching the display is a later task).
  //
  //   totalDays = ⌊tick ÷ 1,200⌋ (the same days as WorldTime.date)
  //   seasons: 90 days each from day 0: days 0–89 spring, 90–179 summer, 180–269 autumn, 270–359 winter
  //   bee calendar: day 0 = 2050-03-01; 30-day months in the order 3, 4, …, 12, 1, 2; the year changes on 1 January,
  //   so a winter spans two calendar years. Counts of "year N" use totalDays (cycle), never the calendar year.
  //
  // The natural rules read seasons and dates only from here, never from WorldTime.date().month (WorldTime counts
  // months from 0 and is kept for the HUD, day and night).
  const params = typeof module === "object" ? require("./colony-params.js") : globalThis.ColonyParams;
  const { ticksPerDay } = params;
  const { daysPerYear, daysPerSeason, daysPerMonth, beeEpoch } = params.defaults.calendar;
  const monthsPerYear = daysPerYear / daysPerMonth;
  const seasonNames = Object.freeze(["春", "夏", "秋", "冬"]);

  const totalDaysAt = (tick) => Math.floor(Math.max(0, tick) / ticksPerDay);

  // { season 0..3, seasonName, dayOfSeason 1..90, dayOfYear 0..359, cycle (whole years since day 0) }
  function seasonAt(tick) {
    const days = totalDaysAt(tick);
    const dayOfYear = days % daysPerYear;
    const season = Math.floor(dayOfYear / daysPerSeason);
    return { season, seasonName: seasonNames[season], dayOfSeason: dayOfYear % daysPerSeason + 1, dayOfYear,
      cycle: Math.floor(days / daysPerYear) };
  }

  // { year, month 1..12, day 1..30, season, seasonName }
  function beeCalendarAt(tick) {
    const days = totalDaysAt(tick);
    const months = beeEpoch.month - 1 + Math.floor(days / daysPerMonth) + Math.floor((beeEpoch.day - 1) / daysPerMonth);
    const { season, seasonName } = seasonAt(tick);
    return { year: beeEpoch.year + Math.floor(months / monthsPerYear), month: months % monthsPerYear + 1,
      day: (beeEpoch.day - 1 + days) % daysPerMonth + 1, season, seasonName };
  }

  const calendar = Object.freeze({ seasonAt, beeCalendarAt, totalDaysAt, seasonNames });
  if (typeof module === "object") module.exports = calendar;
  else globalThis.BeeCalendar = calendar;
})();
