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
  const b4 = (value, unit, note) => entry(value, unit, false, "B0c 暫選／過渡（GAME-039-B-4）：" + note);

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
    // GAME-039-B-4 (11 任務單第四版 3.1～3.8): the worker's satiety, a transition model. Every adult worker eats hive
    // honey whatever its job; no field meals, no bee bread, no production costs yet (C／D, 19 號裁決). The rate is the
    // B0c pick R025 (about 0.23 meals per bee-day measured), a basal-metabolism candidate only: re-calibrated once C／D
    // add the productive costs, not the final meal frequency (known-limitations L22).
    satiety: Object.freeze({
      max: draft(100, "point"),
      decayTicks: b4(69, "tick per point", "R025：清醒每 69 tick −1；睡眠 ×1/3（下降事件序號 mod 3 = 0 才 −1）"),
      seekBelow: b4(30, "point", "rest 且 satiety 低於此值才進食；無個體偏移（seekJitter 已移除）"),
      honeyPerMeal: b4(1, "honey", "每餐開始時從巢內蜂蜜扣；扣不到不開始"),
      restorePerMeal: b4(70, "point", "R025：一餐結束時回復"),
      eatTicks: b4(15, "tick", "原地進食（無實體位置，D-4-4）"),
      initSpread: b4(30, "point", "轉換初值 max − hash(id) % initSpread"),
      starveDeathDays: b4(3, "day", "連續 satiety 0 滿 3 遊戲日未進食即死（裁決 14，暫定）；換算 starveDeathDays × 1,200 tick"),
      queenStarveMultiplierPermille: b4(2500, "permille", "女王耐餓 2.5×（裁決 16，D-4-11）；B-4 只登記，C 才使用"),
      weakBelow: draft(0, "point", "B-4 不使用：衰弱屬未來 HP 系統（TECH-036）"),
      weakGraceTicks: draft(2 * day, "tick", "B-4 不使用：衰弱屬未來 HP 系統（TECH-036）"),
    }),
    forage: Object.freeze({
      nectarLoad: draft(6, "unit", "03 B：每趟只帶一種資源，max 6。B-2：forageYield 花蜜的上限與現值（不讀日曆、季節、天氣）；須 ≤ colony.settings.load（存檔的 cargo 上限）"),
      pollenLoad: draft(6, "unit"),
      waterLoad: draft(6, "unit", "未使用：水的規則與 forageYield 水 用 colony.waterLoad（4）；兩者不一致見 TECH-030"),
      tripTicks: draft(135, "tick", "01：12～15 秒／趟"),
      // GAME-039-B-2 (09 任務單 3.3 third version, 第十七節): the natural forage.nectar demand's reserve target.
      reserveTargetPermille: entry(200, "permille of storage.summary capacity", false,
        "B-2 工作值，Owner 2026-12-21 自 B0 補充一的 7 個候選選定（09 第十七節）。過渡需求的儲備比例目標，不是最終蜂蜜安全儲備、不是黃金值；B-3（花粉、蜂糧占格）須重驗分母，C／D 前由正式安全儲備規則取代（known-limitations L10）"),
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
    // GAME-039-A: the job controller (src/colony-jobs.js, docs/game-039/jobs-design.md). Integers only: shares and
    // urgencies are permille (1000 = 100 %), work rates are milli-items per bee per game hour. Nothing here is
    // calibrated against a real natural-rules colony yet: A tests the controller on the legacy shadow (open loop)
    // and on a synthetic load (tools/sim/plant.js); B re-measures in the first real closed loop.
    jobs: Object.freeze({
      switchDebt: draft(600, "tick", "工作切換遲滯"),
      evaluateEveryTicks: entry(hour, "tick", true, "06 任務單 A2 性質 9：每遊戲小時評估一次"),
      minDwellTicks: entry(600, "tick", false, "06 A2 性質 7：沿用 switchDebt 600 tick（12 遊戲小時）；B 校準"),
      reserveShare: entry(100, "permille of available bees", false, "06 A2 性質 3：暫定 10%；B 校準"),
      slewPerHour: entry(50, "permille of available bees per hour (at least 1)", false, "06 A2 性質 6：max(1, ⌈5% × 可用人數⌉)／小時；B 校準"),
      deadband: entry(1, "bee", true, "06 A2 性質 6：死區 ±1"),
      urgencyEmergency: entry(850, "permille urgency", false, "039-A：來源 urgency ≥ 此值視為緊急（繞過變化率、最短停留與預備池）；B 校準"),
      pressureCap: entry(1000000, "pressure units per category", false, "039-A：單一類別壓力上限，避免無限放大；B 校準"),
      ageStepTicks: entry(100, "tick", false, "039-A：等待時間加成每 100 tick（2 遊戲小時）加一階；B／C 校準"),
      waitStepsMax: entry(4, "step", false, "039-A：等待加成最多 4 階（壓力 ×5）；B／C 校準"),
      clearHorizonHours: entry(4, "game hour", false, "039-A：殘餘待辦預計在幾小時內清完（決定增援量）；人造負載調定，B 校準"),
      reversalHoldHours: entry(6, "game hour", false, "039-A：目標人數改變方向後，至少隔幾小時才可再反向（緊急除外）；限制反轉次數 ≤ 24÷6 = 4 次／日；人造負載調定，B 校準"),
      inflowSmoothing: entry(250, "permille per evaluation", false, "039-A：到達量估計的指數平滑係數；人造負載調定，B 校準"),
      // B-1 R5 (07 任務單 16.2): per-category smoothing under the natural rules only (null = inflowSmoothing).
      // tools/sim/plant.js and the A defaults never read it.
      // B-1 R7 (07 任務單 17.2): standby seats. standbyRoundMilli is the rounding of the expected arrivals to whole
      // bees; naturalStandby marks the categories that keep them under the natural rules (A defaults: none).
      standbyRoundMilli: entry(500, "milli bee", false,
        "B-1 R7 登記固定值：四捨五入語意，floor((inflow + 500) ÷ 1000)；預期到達量不到半隻蜂不設待命席，避免截斷後殘留的微小估計值永久占一席。C 重訂"),
      naturalStandby: Object.freeze({
        forage: entry(false, "flag", false, "B-1 R7：不啟用"),
        indoor: entry(true, "flag", false, "B-1 R7 依 17.4 第 2 點第二步啟用：只開保母時 F1／F2 兩年內勤非緊急反轉每日最多 5、超過 4 的天數 18／26（R1 一席 271／319 次）；開啟後 4／0。C／D 重訂"),
        nurse: entry(true, "flag", false, "B-1 R7：保母工作持續到來、中間有空檔（女王約每 20 小時一餐、幼蟲餐間斷），count = 0 的空檔仍保留預期到達量的席位。C 重訂"),
        build: entry(false, "flag", false, "B-1 R7：不啟用"),
      }),
      naturalInflowSmoothing: Object.freeze({
        forage: entry(null, "permille per evaluation", false, "null：沿用 inflowSmoothing"),
        indoor: entry(42, "permille per evaluation", false, "B-1 R7 依 17.4 第 2 點第二步，與 nurse 同值（不另試）：內勤到達量（熟成格、間斷）的間隔長於 250‰ 的時間常數。C／D 重訂"),
        nurse: entry(42, "permille per evaluation", false,
          "B-1 R5 預先登記單一值：1 ÷ 24 小時 ≈ 41.7‰（時間常數約一遊戲日）。推導：女王約每 20 小時一餐、每餐約 17 趟，加幼蟲餐約 20 趟／日 ÷ 每蜂時 0.4 趟 ≈ 持續約 2 隻蜂的工作量；脈衝間隔長於 250‰（約 4 小時）的時間常數，估計會在餐間衰退到 0。C（女王飽食度、幼蟲新規則）重訂"),
        build: entry(null, "permille per evaluation", false, "null：沿用 inflowSmoothing"),
      }),
      // Items one bee finishes per game hour, by demand source (a category's sources differ up to 37×).
      // null: no rate can be derived yet; the controller then gives such a source one seat per pending item.
      workPerBee: Object.freeze({
        "forage.nectar": entry(399, "milli-trip per bee-hour", false,
          "B-2 依 09 任務單第八節重訂（tools/sim/rates-natural.js：natural 路徑、儲備比例需求 200‰、A 級起點 F1、F2、S7、S2024、S1、S42、S99 各 30 天，leave 到回到非外勤工作，含巢內行走、等待、避雨與野外睡眠）：F1 359、F2 423、S7 395、S2024 363、S1 439、S42 426、S99 417；排除帶蜜等待 > 1 小時的趟次（0%）後蜂時加權 P = 399，與 351 差 13.7% > 10%，依預先登記判準改為 P。先前：B-1 R2 legacy 實測取最慢值 351（07 任務單 15.3、16.4）"),
        "forage.water": entry(664, "milli-trip per bee-hour", false,
          "由 legacy 時間常數推導：3 處水源 phaseTicks(outbound+inbound) 平均 51.3 + 取水 16 + receiveTicks 8 = 75.3 tick／趟 → 50÷75.3；未含等待接水，B 校準"),
        "indoor.ripen": entry(167, "milli-cell per bee-hour", false,
          "由 hive-storage.ripenTicks 推導：一格最多需 300 個搧風 tick（一隻蜂每 tick 一次）＝6 蜂時 → 1÷6；B 以 resources.nectarRipenTicks 重訂"),
        "indoor.water": entry(6250, "milli-handover per bee-hour", false,
          "由 receiveTicks 8 推導：50÷8；未含走到巢口，B 校準"),
        "nurse.larva": entry(400, "milli-meal per bee-hour", false,
          "B-1 R2 legacy 逐趟實測（30 天，haul 起訖計時，含巢內行走）每蜂時趟數：F1 0.44、F2 0.62、S7 0.64、S2024 0.75；取最慢值（大巢保守）0.4，原值 2500 由取蜜 10＋餵食 10 tick 推導、未含行走；速率隨巢大小與走動距離變，C（幼蟲餵食）／D（巢大小）重訂"),
        "nurse.queen": entry(400, "milli-load per bee-hour", false,
          "B-1 R2 legacy 逐趟實測（30 天，haul 起訖計時，含巢內行走）每蜂時趟數：F1 0.41、F2 0.64、S7 0.60、S2024 0.62；取最慢值（大巢保守）0.4，原值 2500 同 nurse.larva 推導；C（女王飽食度）／D（巢大小）重訂"),
        "forage.pollen": entry(399, "milli-trip per bee-hour", false, "B-3 B0 草案值（沿用 forage.nectar）。B1 實測 565（+42%）不採用：改值使 S2024 出生在 15 組複核 4／15 低於 0.95（L17，10 任務單 17.4）；C 重校準"),
        "indoor.bread": entry(2000, "milli-process per bee-hour", false, "B-3 B0 草案值（15 tick 動作＋巢內行走約 10 tick → 50÷25）。B1 實測 3333（+67%）不採用，原因同 forage.pollen（L17，10 任務單 17.4）；C 重校準"),
        "build.expansion": entry(null, "milli-item per bee-hour", false,
          "待 D：造蠟、施工時間與建築工作出現後校準。legacy 擴建瞬間完成，沒有可推導的工作量；未校準前每個待辦項目給一席"),
      }),
      // Pressure weight per item-hour of work, by source (used only to split bees when demand exceeds them).
      urgencyWeight: Object.freeze({
        "forage.nectar": entry(1, "weight", false, "039-A 暫定：一般外勤"),
        "forage.water": entry(3, "weight", false, "039-A 暫定：水是短期緩衝，缺水影響全群"),
        "indoor.ripen": entry(2, "weight", false, "039-A 暫定"),
        "indoor.water": entry(4, "weight", false, "039-A 暫定：採水蜂在巢口等待，逾時（unloadTimeout）就白跑"),
        "nurse.larva": entry(5, "weight", false, "039-A 暫定：幼蟲錯過餵食會延誤發育"),
        "nurse.queen": entry(5, "weight", false, "039-A 暫定：女王等蜜才能產卵"),
        "forage.pollen": entry(1, "weight", false, "B-3 工作值：同 forage.nectar"),
        "indoor.bread": entry(2, "weight", false, "B-3 工作值：同 indoor.ripen"),
        "build.expansion": entry(1, "weight", false, "039-A 暫定；D 校準"),
      }),
    }),
    // GAME-039-B-3 (10 任務單 16.3): pollen and bee bread under the natural rules, the counted store (Q). Working
    // values from B0, not a final bee-bread reserve; C (real consumers) recalibrates them.
    pollen: Object.freeze({
      perBrood: entry(6, "pollen + curing + bread per nursery slot", false,
        "B-3 R2 工作值（10 第十六節 16.1-5）：目標＝nursery.limit(巢格數) × 6；不是最終蜂糧安全儲備，C 重訂"),
      perProcess: entry(6, "pollen per process", false, "01 第六節：一次加工 6 花粉（= forage.pollenLoad）"),
      processTicks: entry(15, "tick", false, "01 第六節：約 1.5 秒動作；另加巢內行走"),
      honeyPerProcess: entry(1, "honey", false, "01 第六節：每次加工 1 蜂蜜"),
      cureTicks: entry(300, "tick", false, "01 第六節：約 30 秒熟成（牆鐘時間，不需工作）"),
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
