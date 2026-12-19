(() => {
  "use strict";

  // GAME-039-0 T2: the one place for the numbers of the NEW colony rules (rulesVersion 2). Nothing in the legacy
  // rules (rulesVersion 1) reads this file: their constants stay where they are (Colony.settings, Nursery.times …).
  //
  // Every entry is { value, unit, calibrated, source }. calibrated: false means a provisional number taken from
  // the design documents (01 draft / 02 review / 03 revision); the 039 simulations decide the real value.
  // Time is in game time (ticks; 1 tick = 100 ms at 1×, 1 hour = 50 ticks, 1 day = 1,200 ticks), never real seconds.
  //
  // ColonyParams.values(overrides) gives plain frozen values ({ satiety: { max: 100, … }, … }); the headless
  // simulator passes overrides (same nesting) to try other numbers without editing this file.
  const hour = 50;
  const day = 1200;
  const entry = (value, unit, calibrated, source) => Object.freeze({ value, unit, calibrated, source });
  const draft = (value, unit, note = "") => entry(value, unit, false, "暫定（01 草案／02 審查）" + (note ? "：" + note : ""));

  const paramsVersion = 1;

  const definitions = Object.freeze({
    // The bee calendar (src/bee-calendar.js). Fixed by the Owner (04 task sheet v3): day 0 is spring day 1.
    calendar: Object.freeze({
      daysPerYear: entry(360, "day", true, "03 Owner 決策 1（world-time.js 現有的一年）"),
      daysPerSeason: entry(90, "day", true, "03 Owner 決策 1"),
      daysPerMonth: entry(30, "day", true, "04 任務單第三版 T3"),
      beeEpoch: entry(Object.freeze({ year: 2050, month: 3, day: 1 }), "date", true, "04 任務單第三版：第 0 日＝蜂曆 2050年3月1日"),
    }),
    transition: Object.freeze({
      // Rules 1 → 2: no starvation death or starvation weakness until naturalSince + graceTicks.
      graceTicks: entry(30 * day, "tick", false, "暫定 30 遊戲日（04 任務單 T5）"),
      // Bee bread given per brood item at the switch so that no larva starts the new rules unfed.
      breadPerBrood: draft(6, "unit", "切換時依育幼數給的蜂糧安全量"),
    }),
    satiety: Object.freeze({
      max: draft(100, "point"),
      // 01: −1 every 1.5 s at the draft's time scale = 15 ticks.
      decayTicks: draft(15, "tick per point", "01 的「每 1.5 秒 −1」，未換算季節與工作量"),
      seekBelow: draft(30, "point", "低於此值去吃蜜；02 §4.3 建議以 id 雜湊錯開門檻"),
      honeyPerMeal: draft(1, "honey"),
      weakBelow: draft(0, "point", "飢餓衰弱門檻"),
      weakGraceTicks: draft(2 * day, "tick", "衰弱後到餓死的緩衝"),
    }),
    forage: Object.freeze({
      nectarLoad: draft(6, "unit", "03 B：每趟只帶一種資源，max 6"),
      pollenLoad: draft(6, "unit"),
      waterLoad: draft(6, "unit"),
      tripTicks: draft(135, "tick", "01：12～15 秒／趟"),
    }),
    resources: Object.freeze({
      breadPerPollen: draft(1, "unit", "花粉 → 蜂糧"),
      nectarRipenTicks: draft(300, "tick", "01：約 30 秒轉成熟"),
    }),
    wax: Object.freeze({
      honeyPerBatch: draft(6, "honey", "6 蜜 → 8 蠟"),
      waxPerBatch: draft(8, "wax"),
      batchTicks: draft(12 * hour, "tick", "01：12 小時產蠟"),
      cellCost: draft(8, "wax", "新格"),
      capCost: draft(2, "wax", "封蓋"),
    }),
    queen: Object.freeze({
      eggsPerCycle: draft(10, "egg", "02 §4.1：大型蜂群需隨規模成長，不可固定"),
      emergencyBelow: draft(30, "point", "女王 satiety 低於此值進入緊急"),
      emergencyExitAbove: draft(60, "point", "離開緊急的較高門檻（遲滯）"),
    }),
    population: Object.freeze({
      targetPerCell: draft(1.5, "worker per cell", "人口 target 由巢格數推導"),
      hysteresis: draft(0.1, "ratio", "超過 target 多少才停止新 laying cycle"),
    }),
    jobs: Object.freeze({
      switchDebt: draft(600, "tick", "工作切換遲滯"),
    }),
    build: Object.freeze({
      springOnly: draft(true, "flag", "03 D：僅春季自動擴建"),
      mediumPerYear: draft(1, "expansion per year", "Medium 約每年不超過一次"),
      largeAuto: draft(false, "flag", "Large 不自動擴建"),
    }),
  });

  function plain(defs, overrides) {
    const out = {};
    for (const [key, def] of Object.entries(defs)) {
      const over = overrides?.[key];
      if (def && Object.hasOwn(def, "value") && Object.hasOwn(def, "calibrated")) out[key] = over !== undefined ? over : def.value;
      else out[key] = plain(def, over);
    }
    return Object.freeze(out);
  }

  // A key in overrides that no definition has is a typo: refuse it rather than silently ignore it.
  function checkKeys(defs, overrides, path) {
    for (const key of Object.keys(overrides ?? {})) {
      if (!Object.hasOwn(defs, key)) throw new Error("unknown colony param " + path + key);
      const def = defs[key];
      if (!(Object.hasOwn(def, "value") && Object.hasOwn(def, "calibrated"))) checkKeys(def, overrides[key], path + key + ".");
    }
  }

  const defaults = plain(definitions);
  function values(overrides) {
    if (!overrides) return defaults;
    checkKeys(definitions, overrides, "");
    return plain(definitions, overrides);
  }

  const params = Object.freeze({ paramsVersion, definitions, defaults, values, ticksPerHour: hour, ticksPerDay: day });
  if (typeof module === "object") module.exports = params;
  else globalThis.ColonyParams = params;
})();
