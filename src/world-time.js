(() => {
  "use strict";

  // GAME-031 R3: the formal game-world calendar. Pure functions of the simulation tick: nothing here is
  // stored in the state or the save. GAME-036: the simulation reads night and the dusk/dawn blend from here. Future systems (seasons,
  // flowering, multi-year events) should derive their dates from here rather than re-deriving them.
  //
  //   1 hour = ticksPerDay / 24 = 50 ticks   1 day = 24 hours (Colony.ticksPerDay = 1,200 ticks)
  //   1 month = 30 days   1 year = 12 months = 360 days   no leap years, no unit above the year
  //   tick 0 = year 0, month 0, day 0, hour 0; every unit counts from 0.
  const Colony = typeof module === "object" ? require("./colony.js") : globalThis.Colony;

  const hoursPerDay = 24;
  const daysPerMonth = 30;
  const monthsPerYear = 12;
  const daysPerYear = daysPerMonth * monthsPerYear;
  const ticksPerDay = Colony.ticksPerDay;
  const ticksPerHour = ticksPerDay / hoursPerDay;

  function date(tick) {
    const hours = Math.floor(Math.max(0, tick) / ticksPerHour);
    const days = Math.floor(hours / hoursPerDay);
    const months = Math.floor(days / daysPerMonth);
    return {
      year: Math.floor(months / monthsPerYear),
      month: months % monthsPerYear,
      day: days % daysPerMonth,
      hour: hours % hoursPerDay,
    };
  }

  // HUD text: year, month and day are each left out when 0; the hour is always shown. No minutes.
  function label(tick) {
    const { year, month, day, hour } = date(tick);
    const parts = [];
    if (year) parts.push(year + "年");
    if (month) parts.push(month + "月");
    if (day) parts.push(day + "日");
    parts.push(hour + "時");
    return parts.join(" ");
  }

  // ---- GAME-036 day and night ----
  // Night is 20:00 (included) to 06:00 (excluded). nightBlend rises 0 → 1 over the first `ramp` ticks after dusk and
  // falls 1 → 0 over the first `ramp` ticks after dawn: 0 by day, 1 deep in the night. Pure functions of the tick.
  const nightFrom = 20;
  const nightTo = 6;
  const nightTicks = ((nightTo - nightFrom + hoursPerDay) % hoursPerDay) * ticksPerHour;

  // Ticks since the most recent start of the given hour (0 … ticksPerDay − 1).
  function sinceHour(tick, hour) {
    const day = ((Math.max(0, tick) - hour * ticksPerHour) % ticksPerDay + ticksPerDay) % ticksPerDay;
    return day;
  }

  function isNight(tick) {
    return sinceHour(tick, nightFrom) < nightTicks;
  }

  function nightBlend(tick, ramp) {
    const dusk = sinceHour(tick, nightFrom);
    if (dusk < nightTicks) return ramp > 0 ? Math.min(1, dusk / ramp) : 1;
    const dawn = sinceHour(tick, nightTo);
    return ramp > 0 && dawn < ramp ? 1 - dawn / ramp : 0;
  }

  const worldTime = Object.freeze({
    hoursPerDay, daysPerMonth, monthsPerYear, daysPerYear, ticksPerDay, ticksPerHour, date, label,
    nightFrom, nightTo, nightTicks, sinceHour, isNight, nightBlend,
  });
  if (typeof module === "object") module.exports = worldTime;
  else globalThis.WorldTime = worldTime;
})();
