# GAME-039 rule map: legacy rules (rulesVersion 1) → natural rules (rulesVersion 2)

GAME-039-0 T1. Source: the 03 revision section A list, the 02 review, and the code at `c06dede`. Line numbers are from the `game-039-0` branch.

**Decision column:**
- **Keep:** the same rule is used under v2 too.
- **To target:** the old hard limit becomes a target or a pressure.
- **Replace:** v2 has a new rule.
- **Remove:** v2 drops it with no replacement.
- **Retire:** it stays in the code for v1 saves only, and v2 never calls it.

**Phase:** the 039 phase that handles it. **A** demand backlog and job allocation; **B** abstract foraging, resource chain and satiety; **C** brood, queen, population, death, and time-only capping and cleaning; **D** wax, construction and natural expansion.

**General rule:** every legacy rule below stays reachable from `stepLegacy` (colony.js) only. v2 adds its own functions, called from `stepNatural`. No legacy function gets a `rulesVersion` branch inside it.

## Population, brood and queen

| Legacy rule | File:function / constant | Decision | Phase | Note |
|---|---|---|---|---|
| Worker cap by cell count | `nursery.js` `capacity` (l.20), `scaled` (l.15), `maxWorkers` (l.19), `legacyCells`／`legacyWorkers` | To target | C | v2: a population target derived from cell count, with hysteresis (`ColonyParams.population`); no hard cap blocking an egg |
| Brood in progress limit | `nursery.js` `limit` (l.14) | Replace | C | v2: limited by brood cells, queen energy and bee bread |
| Development times | `nursery.js` `times` (l.6: egg 350, larva 650, capped 800, lay 620, move 60, pause 30) | Replace | C | v2: development advances with actual feeding (`brood.devProgress`, `brood.food`) |
| Larva feeding (4 meals × 6 nectar) | `nursery.js` `feedCount`／`feedGap`／`feedAmount` (l.9–11), `feedingDue`, `deliverFeed`, `holdHungry`; colony.js `openHaulJobs` (l.655, queen/larva roles), `giveHaul` | Replace | B, C | v2: nurse bees eat bee bread and produce larval food |
| Laying cost | `nursery.js` `cost` (l.26: 12 + 1.5 × workers), `queen.wait` | Replace | C | v2: queen satiety, `queen.layCycle`, `queen.emergency` |
| Laying and queen movement | `nursery.js` `lay` (l.74), `step` (l.84, crawl and cell choice) | Keep (movement) ／ Replace (laying decision) | C | The movement and crawl animation (CombWalk) can be reused |
| Emergence | `nursery.js` `step` (emergence, `makeWorker`) | Keep (one new worker) ／ Replace (timing) | C | After emergence the cell goes DIRTY → cleaned → EMPTY (`cellStates`) |
| Worker lifespan 30–60 days | colony.js `newWorker` (l.156), `lifeDraw`, `expireWorkers` (l.178), `minLifeTicks`／`maxLifeTicks` | Keep | — | Deterministic hash, kept. v2 adds starvation death (`bee.weakUntil`) |
| Queen death | none (the legacy rules cannot kill the queen; 039-0 report) | Replace | C | v2 starvation sets `queen.deadAt`; `Colony.detectQueenDeath` → `endGame` (built in 039-0) |

## Expansion

| Legacy rule | File:function / constant | Decision | Phase | Note |
|---|---|---|---|---|
| Expansion cost in honey (550 at 36 cells) | colony.js `expansionCost` (l.199), `storage.spend` | Replace | D | v2: wax + work time + spring + pressure; Small/Medium/Large rules per the 03 revision section D |
| Building interval | colony.js `buildDelay` (l.211), `state.buildAt` | Replace | D | v2: new cells start as BUILDING and are finished by relays of builder bees |
| Instant expansion | colony.js `expandHive` (l.1424), `space.appendCell`, `rerouteAfterGrowth` | Keep (geometry and rerouting) ／ Replace (trigger and cost) | D | Cell layout (hive-space.js) and entrance rerouting are reused; 038-C habitat tiers (21/61) unchanged |
| Expansion event text | colony.js l.1437「蜂群用 N 滴蜂蜜擴建了第 N 格蜂巢。」 | Replace | D | v2 text describes wax and construction |

## Job allocation and foraging

| Legacy rule | File:function / constant | Decision | Phase | Note |
|---|---|---|---|---|
| Age-ranked roles | colony.js `roleRanks` (l.389), `foragePreference` (l.354), `preferenceByDay` | Replace | A | v2: four dynamic job types, chosen by backlog pressure with hysteresis (`bee.job`, `bee.jobSince`, `bee.jobDebt`). **039-A：A 完成控制器（`src/colony-jobs.js`，不在遊戲路徑上），B 才接管**，見 `jobs-design.md` |
| Seat quotas | colony.js `seatQuotas` (l.428), `takeIds` | Replace | A | **039-A：A 完成控制器（`src/colony-jobs.js`，不在遊戲路徑上），B 才接管**，見 `jobs-design.md`；類別配額 → legacy 角色的對照在 jobs-design 第四節 |
| Field budget and crews | colony.js `fieldBudget` (l.365), `fieldCrews` (l.371), `nightNectar` (l.382), `nightFan` | Replace | A, B | Night limits (GAME-036) are kept as a modifier. **039-A：A 完成控制器（`src/colony-jobs.js`，不在遊戲路徑上），B 才接管**，見 `jobs-design.md` |
| Trip planning | colony.js `planTrips` (l.723), `dispatchWorker` (l.762), `startLeave`, `stepLeave` | Replace | A, B | |
| Fixed flower sites (6) | colony.js `flowerSites` (l.38), `tripSites`, `flightTicks`, `chooseFlower` (l.235), `state.nextFlower` | Retire | B | 03: kept only for future player-directed foraging; ordinary foraging no longer uses them (forager-contract.md) |
| Flower nectar and regrowth | colony.js `regrowFlowers` (l.329), `state.flowers`, `settings.flowerCapacity`／`regenTicks` | Retire | B | v2 foraging is abstract (season and environment set the yield); `state.flowers` stays in the save for drawing and future use |
| Load and cargo | colony.js `settings.load` (6), `maxCargo` (12), `gatherCargo` (l.921), `deliverCargo` (l.935) | Replace | B | v2: one resource per trip, at most 6 each (`ColonyParams.forage`) |
| Storing nectar in cells | colony.js `startStore`, `storeTo`, `arriveStore`, `unloadNectar`, `stepStore`; hive-storage.js `deposit` (l.27), `depositAt` (l.106), `nextStore` | Keep (walking and choosing a cell) ／ Replace (ripening) | B | v2 nectar → receiver → ripening; `resources.nectar` |
| Ripening by fanning | hive-storage.js `fan` (l.119), `ripenTicks` 300; colony.js `startFan`, `releaseFan` | Replace | B | v2 ripening is time plus inside workers (`ColonyParams.resources.nectarRipenTicks`) |
| Honey stock and capacity | hive-storage.js `summary` (l.16), `usableSlots` (l.7), `cellCapacity` 36, `takeHoney`, `spend` (l.145), `restore` (l.160), `state.legacyReserve` | Keep (honey in cells) ／ Replace (what uses it) | B, D | The `stores` honey is kept. v2 adds HONEY/CAPPED states and capping (D) |
| Honey hauling | colony.js `openHaulJobs` (l.655), `startHaul`, `stepHaul`, `haulStillOpen`, `releaseHaul` | Replace | A, B | |
| Weather and rain shelter | colony.js `updateWeather` (l.340), weather.js | Keep | — | Rain still stops foraging; seasons are added on top (B) |

## Water (the 04 task sheet note: there is no `state.water`)

| Legacy rule | File:function / constant | Decision | Phase | Note |
|---|---|---|---|---|
| Water carried by each bee | `bee.heldWater` (≤ `heldWaterCapacity` 12, colony.js l.49) | Keep | B | 03 decision 2: water is a short-term buffer |
| Total capacity | colony.js `waterCapacity` (l.52: max(12, 2 × workers)), `lowWater` (l.53), `initialWater` | Keep | B | The simulation can tune the numbers |
| Use and hand-over | colony.js `consumeWater` (l.264), `advanceWater` (l.277), `waterUseTicks`, `receiveTicks`, `unloadTimeout`, `waterLoad` 4 | Keep (adjust) | B | 039 keeps the basic water-fetching loop; cooling moves to GAME-040 |
| Water sites and river | colony.js `waterSites` (l.43), hive-world.js `targets` | Keep | — | Not changed (forager-contract.md) |

## Stamina (GAME-036)

| Legacy rule | File:function / constant | Decision | Phase | Note |
|---|---|---|---|---|
| Stamina | colony.js `stamina` (l.14), `updateStamina` (l.956), `lowAt`, `tired`, `wake`, `isNight` | Keep | — | 03 decision 3: stamina and satiety stay separate. satiety (`bee.satiety`) is a new axis (B) |
| Sleep and rest | colony.js `settleRest` (l.1267), `placeRest`, `restOrder`, `validRest` | Keep | — | |

## HUD, events and offline text

| Item | File:function | Decision | Phase | Note |
|---|---|---|---|---|
| Offline text「離開期間帶回 N 滴花蜜」 | app.js l.101 (boot) and l.230 (`enterLoaded`), from `catchUp().delivered` | Replace | B | v2 text sums the resources and births and deaths |
| Stats panel (nectar, stores, bees, cells) | app.js `refreshPanel` (l.607); hive-storage.js `summary` | Replace (add) | B, D | Pollen, bee bread, wax and satiety need a minimal UI (02 §4.3.5) |
| Activity summary | hud-summary.js `activity` (l.23), `doing` (l.119), `carrying` (l.158) | Replace | A | Four job types instead of phases. 039-A 不接 HUD；B 接管後再改 |
| Floors and cell info | hud-summary.js `floors` (l.40), `cellInfo` (l.66) | Replace (add) | B, C | Show `cellStates` (NECTAR, POLLEN, BREAD, DIRTY …) |
| Bee and queen details | hud-summary.js `beeInfo` (l.185), `queenInfo` (l.196) | Keep ／ add | B, C | Satiety, job, queen emergency |
| Event log texts | colony.js `record` calls: rain l.343–344, water l.290／307, larva feeding l.715, storage full l.856, store l.882, expansion l.1437; nursery.js laying l.81, emergence l.99 | Keep: rain／emergence. Replace: feeding／store／expansion／laying | A–D | Each phase rewrites only its own texts |
| Game Over results | app.js `showResults`, `finishColony` (039-0) | New, already built | 0 | No path shows them under v1 (except `?terminalPreview=1`) |

## Existing tests → expected owner (list only; none changed in 039-0 except the 14→15 updates in the 039-0 report)

| Test file | Mainly covers | Expected handling |
|---|---|---|
| game.test.cjs | core loop, save/load, offline | stays under v1; v2 gets new tests (B) |
| tick-order.test.cjs | step order | stays as the v1 order (`stepLegacy`); v2 has its own (A) |
| nursery.test.cjs, growth-cap.test.cjs | worker cap, brood, laying | v1 only; v2 → C |
| worker-life.test.cjs | lifespan, IDs | kept for both (lifespan kept) |
| roles.test.cjs | role ranks, quotas | v1 only; v2 → A (`tests/game-039-jobs.test.cjs`) |
| storage.test.cjs, fanning.test.cjs | storage, ripening | v1 only; v2 → B |
| haul.test.cjs | hauling, feeding trips | v1 only; v2 → A/B/C |
| water.test.cjs | water hand-over | kept (water kept); adjusted in B if numbers change |
| stamina.test.cjs, idle-rest.test.cjs | GAME-036 stamina, sleep, rest | kept for both |
| rain.test.cjs, weather.test.cjs, environment.test.cjs | weather | kept |
| entrances.test.cjs, comb-walk.test.cjs | walking in the comb | kept (movement reused) |
| save-v1.test.cjs, save-slots.test.cjs | migrations, slots | kept; Game Over slots in game-039-schema.test.cjs |
| hud-summary.test.cjs | HUD text | v1 kept; v2 texts → A/B/C |
| world-time.test.cjs, world-levels.test.cjs | calendar, levels | kept |
| hive-world, hive-flight, hive-shell, scenery, landscape-layers, near-plane, b2-*, c-habitat, prototype-3d | 3D | kept; flight targets change in B (forager-contract.md) |
| game-039-*.test.cjs (new) | 039-0 infrastructure | golden (T9) stays as the v1 red line through A–D |
