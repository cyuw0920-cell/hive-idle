# GAME-039-B-1 設計：控制器接管 `stepNatural`（B0 產出，待 Claude 核准）

- 依據：`rounds/GAME-039/07 GAME-039-B-1 正式任務單.md`。對照表、需求來源、存檔欄位、注入與預估各表在 `rounds/GAME-039/B-1 B0 報告.md`。
- 基線：`game-039-a` `62dfc80`。本文件的行號都指這個 commit 的 `src/colony.js`。
- 狀態：B0 設計（以下第一～九節，原文保留）；**B1 施工實況與裁決後的變更見第十節**，兩者不一致時以第十節為準。

## 一、原則

1. **legacy 一行不改。** natural 用新函式，legacy 函式（`advanceWorkers`、`roleRanks`、`seatQuotas` 等）的程式碼與行為都不變。legacy golden、equivalence、bench 以零變動證明。
2. **natural 與 legacy 共用逐蜂的階段機器。** 飛行、存蜜、搧風、搬運、接水、避雨、睡眠的逐 tick 程式完全相同；只換「誰可以接哪種工作」的決定。B-1 不改採集、不加資源，所以這是最小改動。
3. **控制器決定類別人數，legacy 決定類別內的工作。** 控制器每遊戲小時把可用的蜂分到外勤、內勤、保母（建築在 natural 為 0）。每個 tick，legacy 的項目數（開放的搧風格、待餵的幼蟲、女王的餐、外勤預算、等人接水的採水蜂）照舊算，但只能從「該類別、閒著的蜂」裡取人。

## 二、共用函式：選 (a) 複製

新增 `advanceWorkersNatural(state, workers, room, raining, capacity, water)`，由 `advanceWorkers`（`colony.js:999-1193`）複製，原函式不動。理由：

- (b) 的注入點要在原函式加分支；即使預設不作用，也要靠 golden、equivalence 和 bench 證明。(a) 則是 legacy 程式碼一個字元都不變，證明更直接。
- 兩份大約有 190 行相同。差異只在「角色分配」那一段，逐 tick 的階段機器呼叫的都是同一批共用 helper（`stepStore`、`stepLeave`、`stepHaul`、`startFan`、`dispatchWorker`、`gatherCargo`、`deliverCargo`…），所以將來改 helper 會兩邊一起改。

**與 `advanceWorkers` 的差異清單（B1 的 diff 以此為限）：**

| # | 原本（行號） | natural |
|---|---|---|
| 1 | `const ranks = roleRanks(state)`（1003） | 刪去。排序改用最近一次評估的 `order`（存在 `state.jobs`，見第五節）。 |
| 2 | `rebalance = tick % 48 === 0`（1005） | `rebalance = tick % 50 === 0`，也就是評估 tick。搧風蜂在評估 tick 回到類別內的候選池，和 legacy 的 48 tick 重抽同一個作用。 |
| 3 | `turn = floor(tick / 48)`（1006） | **保留**。只用於類別內的輪流（`seatQuotas` 的 ring 與 `mealOrder`）。 |
| 4 | （無） | 在 `updateStamina`、`planTrips` 之後，若是評估 tick 就呼叫 `evaluateJobs(state)`（第四節），寫入 `bee.job`、`jobSince`、`jobDebt` 與 `state.jobs`。 |
| 5 | `pool = resting`（1030） | 依 `bee.job` 拆成 `pools.forage`、`pools.indoor`、`pools.nurse`；`job === null`（預備池）的蜂不進任何候選池。 |
| 6 | `receivers` 的同分排序用 `fanRank`（1059） | 改用 `order.indoor` 的名次。 |
| 7 | `seatQuotas(pool.size, [fan, queen, larva, field, receive], turn)`（1061-1067） | 分三次呼叫同一個 `seatQuotas`：`seatQuotas(pools.indoor.size, [fan, receive], turn)`、`seatQuotas(pools.nurse.size, [queen, larva], turn)`；外勤為 `min(fieldNeed, pools.forage.size)`。項目數的算法（含 `nightFan`、`nightNectar`、雨天 `fieldNeed = 0`）一字不改。 |
| 8 | `takeIds(ranks.field / fan / queen / larva, pool, …)`（1070、1089、1095） | `takeIds(order.forage / indoor / nurse, pools.<類別>, …)`。 |
| 9 | 搬運中、未撿貨的蜂（1038-1043） | 多一個條件：`bee.job !== "nurse"` 時放手，和疲勞同樣處理。已撿貨的照舊先送達。 |
| 10 | 搧風中的蜂（1045-1049） | 多一個條件：`bee.job !== "indoor"` 時，在評估 tick 放手。 |

逐蜂的迴圈（1098-1192）一字不改。

## 三、`stepNatural` 的順序

```
stepNatural(state):
  state.tick++
  expireWorkers(state)                       // 同 legacy（178）
  storage.restore(state)
  stock = storage.summary(state); room = capacity − total; workers = bees.length
  consumeWater(state, workers)               // 同 legacy（264）
  water = advanceWater(state, workers)       // 同 legacy（277，含 unloadTimeout 與 receive）
  regrowFlowers(state)                       // 同 legacy（329）
  raining = updateWeather(state)             // 同 legacy（340）
  advanceWorkersNatural(state, workers, room, raining, stock.capacity, water)   // 唯一不同
  expandHive(state)                          // 暫沿用 legacy 的瞬間擴建（佔位，D 取代）
  nursery.step(state, newWorker, record, storage)
  settleRest(state)
```

`step()` 的分派（1467-1474）與 `afterStep` 不變；`naturalSteps++` 保留給既有測試的計數。

## 四、A → B 的接線（`evaluateJobs`，每 50 tick 一次）

位置：`advanceWorkersNatural` 內、`updateStamina` 與 `planTrips` 之後，`tick % 50 === 0` 時執行。它在疲勞與入睡更新之後，和 legacy 的工作許可看到同一個門檻。

**輸入（全部由真實 state 取得）：**

- `demands = ColonyJobs.measureAll(state, ctx)`。natural 的來源定義見 B0 報告表 2。`ctx.firstSeen` 由 `state.jobs.ripenSince` 與 `state.jobs.queenSince` 組成，**不用 WeakMap 旁路**。
- `bees = state.bees.map(bee => ({ id, age: tick − bornAt, available: ColonyJobs.available(state, bee), job: bee.job ?? null, jobSince: bee.jobSince ?? 0, lastJob: bee.job ?? lastJobOf(id) }))`。`lastJobOf` 查 `state.jobs.lastJob`。
- `prev = state.jobs.categories`（加上 `tick: state.jobs.at`）。
- `working[c]`：`bee.job === c` 且正在做工作階段（`workPhases`，或在野外睡著）的蜂數。這是實際工作人數，不用 `granted`，讓到達量估計反映「分到了但沒事做」的情況。
- `params = ColonyParams.values(state 的覆寫)`。sim 的 `--params` 只用於注入情境。

**輸出如何落到 state：**

- `result.next.jobs` → 每隻蜂的 `job`、`jobSince`；`jobDebt = max(0, jobSince + minDwellTicks − tick)`。
- 睡著或疲勞的蜂保留原類別（A 的語意）。
- `job` 從類別變成 `null` 而停留未滿的蜂，寫入 `state.jobs.lastJob`。停留期滿或改回有類別時移除。
- `result.order` → `state.jobs.order`。只存「該類別目前有 job 的蜂」的名次，供逐 tick 的 `takeIds` 使用，詳見第五節。
- `result.next.categories` → `state.jobs.categories`；`state.jobs.at = tick`。

**逐 tick 的工作許可：**

- 一隻蜂只有在 `bee.job === c` 而且閒著時，才會被類別 c 的項目取用。
- 正在外勤飛行的蜂若被改派，**先完成這一趟**（不中途取消），回巢閒下來後才換類別。

**與 A 規格的偏差：**

- 外勤的實際派出 = `min(legacy fieldNeed, 外勤候選池)`。legacy 的外勤預算（`fieldCrews`、`nightNectar`）留作上限，這是 A wiring sketch 原本的設計。
- 控制器的 `granted.forage` 是「可以出外勤的蜂」，不是「正在外面的蜂」。

## 五、存檔（`saveVersion` 維持 15）

欄位逐項見 B0 報告表 3。重點：

- **`state.jobs` 只在 natural 存在。** 寫入者是 `upgradeToNatural`，`naturalDefaults` 不加這個欄位。legacy 存檔多一個欄位就會改變 legacy golden 的完整雜湊，所以不加。
- 格式（陣列依 id 或格子排序，JSON 有唯一的序列化）：

```
state.jobs = {
  at: tick | null,                                // 上次評估的 tick
  categories: { forage|indoor|nurse|build: { work, inflow, desired, granted, direction, turnedAt } } | null,
  order: { forage: [id…], indoor: [id…], nurse: [id…] },   // 上次評估的名次（只含該類別的蜂）
  lastJob: [[id, 類別]…],                           // job 為 null、停留未滿的蜂
  ripenSince: [[cell, tick]…],                     // indoor.ripen 的等待起點（格子第一次可搧的評估 tick）
  queenSince: tick | null,                         // nurse.queen 的等待起點
}
```

- `order` 也可以在讀檔後重建（由 `bee.job` 與 A 的穩定 `score` 重算）。依任務單第五節「預設存」，B1 先存，再以存讀等價測試確認。
- `save.js`：`read()` 不改，natural 存檔在遊戲裡仍是 `unsupportedRules`。新增一個只供 sim 與測試的驗證函式 `validNaturalState(state)`：檢查 `bee.job`、`jobSince`、`jobDebt` 的型別與範圍，以及 `state.jobs` 的結構。玩家路徑不會呼叫它。

## 六、`upgradeToNatural` 補完（只給 sim 與測試）

**建議（待裁決 D2）：不打斷任何蜂。** B-1 的 natural 與 legacy 共用逐蜂階段機器，legacy 的每個合法階段在 natural 裡都合法。所以轉換時：

- 飛行中、搬運中、走動中、搧風中、接水中、野外睡眠的蜂，**原狀繼續**。
- 每隻蜂的 `job` 依目前在做的事決定：
  - `leave`、`outbound`、`gather`、`inbound`、`shelter`、野外睡眠，以及 `store`、`unload`（外勤這一趟的回程）→ `forage`；
  - `fan`、`receive` → `indoor`；
  - `haul` → `nurse`；
  - `rest`、室內睡眠 → `null`。
- `jobSince = tick`、`jobDebt = minDwellTicks`。正在做的蜂留在原類別，不會一轉換就重洗。
- `state.jobs.categories`：每類的 `desired` 與 `granted` = 依上面算出的人數，`direction = 0`，`turnedAt = tick`，`work` 與 `inflow` 為 0。第一次評估就受變化率限制，不會一口氣分完。
- 守恆：沒有任何貨物或水被移動，花蜜、蜂蜜、水的總量不變（含攜帶中的）。測試逐項比對。
- 女王：`queen.wait`、`crawl`、`layAt`、`moveAt` 原樣保留。`nursery.step` 在 natural 與 legacy 相同。

**備案（若裁決要求「帶到安全閒置」）：**

| 蜂的狀態 | 處理 | 貨物去向 |
|---|---|---|
| `leave`／`outbound`／`gather` | 回到巢口閒置 | 沒有貨 |
| `inbound`／`store`（花蜜） | 閒置 | `storage.deposit`；巢滿時無處可放（**會遺失，或須留在蜂身上，但閒置狀態不允許有貨**） |
| `inbound`／`unload`（水） | 閒置 | 轉入 `heldWater`；超過 `heldWaterCapacity` 的部分**會遺失** |
| `haul`（已撿貨） | 閒置 | `storage.deposit(cargo, true)`；巢滿時同上 |
| 野外睡眠 | 改為室內睡眠 | 依 `resume.phase`，同上 |

備案在巢滿時會讓資源不守恆，這正是建議不打斷的主要理由。

## 七、需求來源（natural）

見 B0 報告表 2。B1 在 `colony-jobs.js` 以 `ctx.rules === "natural"` 切換兩處：

- `forage.nectar` 的定義（待裁決 D1）；
- `build.expansion` 恆為 0。

`indoor.ripen` 與 `nurse.queen` 的等待時間來自 `ctx.firstSeen`，B1 改由 `state.jobs` 提供。A 的影子與人造負載照舊用自己的旁路，結果不變。

## 八、sim

- 現有的 `--rules 2`（`tools/sim/sim.js:39`，039-0）就是 natural 旗標：`upgradeToNatural` 後執行。不新增旗標。
- 不加旗標時輸出逐位元不變（既有測試）。
- 新增工具：
  - `tools/sim/inject.js`：B0 報告表 4 的注入操作，皆為對 state 的明確操作，記錄在輸出中；
  - `tools/sim/gate-b1.js`：真實閉環矩陣與指標，指標函式沿用 `plant.js`；
  - `tools/sim/bench-natural.js`：natural 對同分支 legacy 的每 tick 成本、離線 48k、每次評估的 µs。

## 九、B-2 之後的接點（只記錄，不預留行為）

- `forage.nectar` 在 B-2 會換成「抽象採集的供應速率」。B-1 的花朵上限定義只是過渡。
- 預定的欄位名稱建議：`state.jobs.supply`（B-2）、`state.jobs.bread`（B-3）。只寫在報告，B-1 不建立。

## 十、B1 施工實況（2026-12-20，依 07 任務單第十四～十七節裁決）

### 10.1 裁決後的變更

- **D2 轉換**：採「不打斷」。job 對照照第六節，另加 `unload` → forage、`receive` → indoor（`jobOfPhase`）。測試：`tests/game-039-natural.test.cjs`。
  - 轉換前後資源總量相同（花蜜、蜂蜜、水，含攜帶中的）。
  - 每隻蜂除了新增的 natural 欄位外完全相同。
- **轉換後 1 tick 的比較（D2 ③，可成立的範圍）**：
  - 原本在途中的蜂（不在 `rest`／`fan`），階段與 legacy 相同。
  - 資源總量相同。
  - **閒著或搧風的蜂可能拿到不同的新工作**：legacy 每 48 tick 重抽，控制器每 50 tick 評估，評估 tick 的重抽對象不同。748 組（全部起點、轉換點 0～99）實測只有 7 隻蜂不同，都是 `rest` 或 `fan`。
- **D1 外勤需求**：用過渡的花朵上限定義；`forage.nectar` 速率採 R4 的 floor。
- **差異清單 #11（R6，16.3）**：接水恢復 legacy 語意。任何有空位的閒蜂都可接水，不看 job、不占席、不改 job；排序用 legacy 的 `roleRanks(state).fan`。natural 的 `indoor.water` 需求固定為 0。
- **公平席**：見 jobs-design 第三節第 5 點。R1 一席屬非緊急反轉，不豁免（16.2）。
- **R5 → R7（17.2）**：
  - R5 只把 nurse 的到達量平滑改為 42‰（`naturalInflowSmoothing`），但沒有效果。原因是 need 公式在 count = 0 時直接歸 0，平滑後的到達量用不上。16.2 的判斷有誤，已更正為 R7。
  - R7：natural 對 `naturalStandby` 標記的類別，count = 0 時 need = floor((inflow + 500) ÷ 1000)。
  - 依 17.4：先只開 nurse；內勤仍不過，再依登記的第二步對 indoor 套同一設定（待命與 42‰）。
  - 數值與理由在 `colony-params.js` 的 source 欄。

### 10.2 `advanceWorkersNatural` 與 `advanceWorkers` 的機械 diff

- 證據：`rounds/GAME-039/039-B-1施工證據/B1-續工3/aw.diff`。共 52 行 `+`／`-`，全部落在第二節差異 #1、#2、#4～#8、#9、#11 的範圍。
- 逐蜂迴圈一字不改。
- #10（搧風蜂 job 不是 indoor 時放手）由 `keepers` 只取 `pools.indoor` 達成，不另加條件。

### 10.3 存檔與驗證

- `state.jobs` 實際多一個欄位 `at`（上次評估的 tick），格式同第五節。
- `save.js` 新增 `validNaturalState(state)`，只給 sim 與測試使用。檢查：
  - jobs 結構、各類 direction 與範圍；
  - order 的 id 存在、不重複，且屬於該類別，有 job 的蜂都在 order 裡；
  - lastJob 依 id 排序，只放 job 為 null 的蜂；
  - jobDebt = max(0, jobSince + minDwellTicks − jobs.at)；
  - ripenSince 依格排序、格子存在；
  - queenSince ≤ tick。
- `read()` 不改，rulesVersion 2 仍回 `unsupportedRules`。
- 存讀等價：在評估 tick 前、當下、後 1 tick 及其他時點，存讀後再跑 1300 tick，整個 state 的 JSON 相同，零排除。
- 守恆帳本 `tools/sim/ledger.js` 逐 tick 核對花蜜與蜂蜜總量 Q、水 W 的變化，legacy 與 natural 都適用。
  - 帳本本身先在 legacy 上驗過：5 個起點 × 20 天，無不符。
  - 驗證時找到一條原本漏記的路徑：採水蜂逾時放棄後，同一個 tick 就入睡。已補入帳本，未改規則。

### 10.4 sim

- `tools/sim/natural.js`：A／B 兩級起點、注入、閉環執行與指標，指標共用 `plant.js` 的 `newMetrics`／`collect`／`finish`。
- `tools/sim/gate-b1.js`：第六節矩陣的執行與判定。
- `tools/sim/ledger.js`：上面說的守恆帳本。
- 第八節原先計畫的 `tools/sim/inject.js` 併入 `natural.js`。

### 10.5 Gate 量法的重新登記（07 任務單第十八節，2026-12-20，**重跑前寫定**）

第一版與第二版的判定都留在 `rounds/GAME-039/039-B-1施工證據/B1-續工3/gate.json`。下表是第三版，`tools/sim/gate-b1.js` 照此實作後才重跑。所有門檻數字都沿用 A5，沒有新的數字。

| 項目 | 舊（第二版） | 新（第三版） | 理由 |
|---|---|---|---|
| 一次性注入 `ripen-x2`、`ripen-x4`、`ripen-to-0`、`forage-pulse`、`nurse-burst` | `stepResponse`：t90 ≤ 12 h、超調 ≤ max(1, 15%)，基準為第 3～5 天平均 | `burstResponse` 加上 18.4 判準 1～5（見下）；峰值不設上限，列出峰值與峰值時刻 | 這些注入是一次性脈衝，第 3～5 天已回原水準，整個峰值都被算成超調（18.4） |
| 保母緊急 `nurse-emergency` | 在空格放 k 隻已等待 ≥ `feedGap` 的幼蟲，注入在評估之後 | 把**既有**幼蟲設為已等待 = `feedGap`，在**評估的前一個 tick** 注入（見下），至少 3 隻 | 空格不足時注入 0 隻；而且 `nursery.step` 每 tick 會用 `holdHungry` 把等待吸收進 `paused`（下面的事實），所以在其他時刻注入一定會被抹掉 |
| 緊急增援判準（保母、水） | 緊急小時起 1 小時內 granted 上升 | 同左；**或**緊急的那一小時 granted 已 ≥ need，計為通過並寫明（量測假象）。need > granted 而 desired 在 1 小時內沒有上升，屬真實漏洞，停止回報 | 18.5 第 2 點 |
| 3× 超載占比 | 逐時：每個非全頂上限的超載小時，各類 \|granted − granted 總量 × need 占比\| < 2 席 | **日平均**：注入後每一天，只取該日非全頂上限的超載小時，算各類 granted 平均占比與 need 平均占比，差 × 當日 granted 總量平均 ≤ **2 席**；另外注入後整段（約 2 年）的同一個差 ≤ **1 席**。逐時結果照算，只當資訊 | 18.6：slew 與 6 小時反轉保持使逐時追上 need 占比不可能；量法保護的是「不系統性偏袒或餓死某一類」 |
| near-cap ×4 的超調與 t90 | 計入 | **已知限制，附診斷**（18.7 的 a～d），不計入通過或失敗。反轉 ≤ 4、公平空席 0、數值檢查、守恆（注入後 3 天的帳本）、決定性（注入後 30 天重跑相同）、經濟仍然計入 | 18.7 |
| 單日非緊急反轉 5 | 失敗 | 全矩陣只有 1 例（單一起點、單一情境、單日），且不在 A 級基線時，列「已知例外」並附逐時軌跡，不停止；超過 1 例或在 A 級基線，停止 | 18.8 |

**18.4 判準的操作定義。** 受影響的類別：`ripen-*` 為 indoor，`forage-pulse` 為 forage，`nurse-burst` 為 nurse。注入後第 0 小時為注入後第一次評估。before 是注入前 24 小時的 granted 平均。

1. **首次增援**：起點是注入後第一個 need > 注入前一小時 granted 的小時 h₀（需求超過原席位）。從 h₀ 起 12 小時內，必須有一小時的 granted 大於注入前一小時的 granted。72 小時內都沒有 h₀ 時，記為「需求未超過原席位，未觸發」，不計失敗，照列數據。注入量為 0（例如沒有空格可填）時記為「未注入」，照列。
2. **公平與不餓死**：注入後 72 小時內，有預備池時，有需求的類別空席超過 1 小時的次數為 0；且沒有類別在 need > 0 時由「上一小時 granted > 0」降到 0。
3. **不棘輪**：第 5 天（注入後第 96～119 小時）受影響類別的 granted 平均，在 before ± max(1, 15% × before) 以內。A 的 `burstResponse` 用的單一小時值（第 119 小時）照列，只當資訊。用日平均，是因為單一小時含死區 ±1 的雜訊，而帶寬只有 1 席。
4. 非緊急反轉每日最大 ≤ 4（全程，不變）。
5. **`ripen-to-0`**：注入後 12 小時內，有一小時 indoor 的 granted ≤ max(1, 15% × before)。不套判準 1 與 3。

**保母緊急的事實與注入。**
- `nursery.step` 的每條路徑結尾都呼叫 `settle()`，也就是對每隻幼蟲呼叫 `holdHungry`。幼蟲到了餐點沒吃到時，生長暫停（`paused` 增加），等待時間不累積。
- 所以評估時看到的 `nurse.larva` 等待最多 1 tick。F1 跑 60 天、1440 次評估，等待最大 1，urgency ≥ 850 的小時數 0。
- 結論：**保母緊急在 B-1 的真實規則下不會自然出現**，legacy 也一樣。在其他時刻注入的等待，下一個 tick 就被抹掉。
- 注入方式：從注入時刻起，在每次評估的前一個 tick（`tick % 50 === 49` 之後），檢查合格幼蟲（幼蟲期、`feeds < 4`）。第一次有 ≥ 3 隻時，把它們的 `bornAt` 前移，使等待 = `feedGap`，並記下實際注入的小時。
- 這一小時的評估會看到 urgency 900。下一個 tick `holdHungry` 把前移量吸收進 `paused`，發育時程不變，資源不動。
- 只有那一列的 `emergencySources` 含 `nurse.larva:900`，才算緊急測到。量測以實際注入的小時為第 0 小時。

**18.7 的診斷（只用 sim 覆寫，不提交為正式值）。**

- (a) 每個起點的 k 與 Σneed ÷ 規劃預算（D5）。
- (b) 注入後每類逐時 need 的平均、峰值、p90。尖峰定義為 need > 該類注入後平均 × 1.5 的連續小時，列出持續時間分布（中位數、p90、最大）。另列 granted 高於其平均 × 1.5 的連續小時長度，以及 sd(granted) ÷ sd(need)。
- (c) F2 與 S7 兩個起點，各跑兩個對照：只把 `reversalHoldHours` 6 → 2，或只把 `slewPerHour` 50 → 25。列出各類的超調、t90，以及 (b) 的持續時間。
- (d) 資訊掃描 12、16、20 隻工蜂（1 年，20 個 synthetic）：Σneed ÷ 規劃預算的分布（平均、p90、> 1 的小時占比），以及反轉、公平、不餓死的結果。

### 10.6 natural golden（第七節 4）

- **(a) natural 對 legacy**（`node tools/sim/golden-natural.js compare 48000`）：22 個起點，同一起點兩邊同步跑 48,000 tick。
  - **每個 tick 都逐位元相同的欄位**：tick、weatherStart 與天氣相位、日夜、speed、pendingMs。
  - **全程沒有分歧的欄位**（每 10 tick 抽樣比較）：legacyReserve、zones、temperature、paramsVersion、ended。
  - 不同的欄位，以及它們為什麼是分配的直接後果：
    - `bees`：job 欄位；誰做什麼工作。
    - `queen`、`brood`：轉換時補上 039-0 的稀疏 natural 預設欄位；之後餵食時機不同。
    - `rulesVersion`、`naturalSince`、`transitionGraceUntil`、`resources`、`cellStates`：轉換本身寫入；`jobs` 只在 natural 存在。
    - `stores`、`nextFlower`、`flowers`、`delivered`：誰出外勤、去哪朵花、何時存蜜不同。
    - `events`：事件文字跟著行為變。
    - `emergence`、`nextWorkerId`、`stats`：出生時刻不同。
    - `cells`、`hive3d`、`buildAt`：蜂蜜存量不同，擴建時刻也就不同。22 個起點中有 20 個分歧。
  - 花朵再生與水消耗用守恆帳本當作**規則**核對：兩邊每個 tick 的變化都等於規則算出的量。它們的狀態值不同，只因為採集與工蜂數不同。
- **(b)** 守恆與不變量：`tests/game-039-natural.test.cjs`。
- **(c)** `tests/game-039-natural-golden.test.cjs`：22 個起點 × 1,000／12,000／48,000 tick，兩種雜湊。
  - **完整**：整個 canonical state，含所有 v15 與 natural 欄位。
  - **投影**：拿掉 walk 與 crawl 起點朝向（`from.fromCell`、`from.fromK`），與 legacy 投影表相同（TECH-013 的理由）。這是唯一的投影欄位。

#### 10.5 補：第四版（07 任務單第十九節，2026-12-20，**最後一次登記，之後凍結**）

此後量法凍結。凍結後若計入項仍失敗，就是真實的控制器問題，停止回報，由 Owner 決定。第三版判定保留在 `039-B-1施工證據/B1-續工4/gate-v3.json`。

| 項目 | 第三版 | 第四版（凍結） | 理由（19.2） |
|---|---|---|---|
| R9-1 保母緊急 | 既有幼蟲 ≥ 3 隻 | 評估前一個 tick，把**全部**既有幼蟲（幼蟲期、`feeds < 4`，≥ 1 隻）設為等待 = `feedGap`。從第 10 天起找第一個有幼蟲的評估前 tick。該小時 `emergencySources` 含 `nurse.larva` 且 urgency ≥ 850，才算觸發；證明不了就記「未觸發」，不算失敗也不算通過。判準不變：增援 ≤ 1 h，或那一小時 granted ≥ need（量測假象） | 真實規則下同時最多 2 隻幼蟲。另記為已知事實：保母緊急在 B-1 真實規則下不會自然出現，因為 `holdHungry` 每 tick 吸收等待；C 若引入飢餓規則必須重驗 |
| R9-2 3× 超載占比 | 日平均 ≤ 2 席、整段 ≤ 1 席 | **計入**：整段 ≤ 1 席，以及公平空席 0、反轉 ≤ 4（18.8 例外除外）、經濟。**資訊**：日平均、逐時 | 整段平均保護「不系統性偏袒或餓死」；日平均量到的是追蹤落後，與 TECH-027 同源 |
| R9-3 不棘輪（ripen-x2、x4、外勤脈衝、保母爆量） | 第 5 天 granted 平均對注入前 granted | 第 5 天（第 96～119 小時）granted 平均對同一段 need 平均：\|granted − need\| ≤ max(1, 15% × need) | 5 天後需求不會回到原水準 |
| R9-4 `ripen-to-0` | 12 h 內 granted ≤ max(1, 15% × before) | 第 12～17 小時：granted 平均 ≤ need 平均 + max(1, 15% × need 平均) | 新蜜持續進來，need 不會到 0 |
| R9-5 首次增援的參照 | 注入前一小時的 granted | 注入前 24 h 的 granted 平均 B。h₀ = 第一個 need > B 的小時（72 h 內）；首次增援 = h₀ 起 12 h 內，granted ≥ B + 1 | 前一小時可能剛好是保持中的高點 |
| R9-6 評估成本 | 未定義統計量 | **計入**：中位數 ≤ 100 µs。**資訊**：p95、最大值（可能來源是 GC 與 JIT） | 每 50 tick 才評估一次；端對端的 natural bench（≤ ×1.10）才是守門員 |

「未注入不判定」照舊：幼蟲 0 隻或填格 0 格時，照列不判定。

#### 10.5 補：Owner 裁決（07 任務單第二十節，2026-12-21）

- 第四版凍結判定後仍失敗的 6 項，Owner 全部**接受為已知限制**。
- 不改 A，不重新定義量法，判定程式的計入與資訊分類不變。這 6 項在 Gate 結果中照列為「**失敗，Owner 接受**」：不移到資訊欄，不算通過。

| 類 | 項目 | 處置 | 工程待辦 |
|---|---|---|---|
| 1 | 保母緊急 S2024：緊急那一小時 need 3、desired 2，被死區留住（A 的死區沒有緊急例外），少 1 席、1 小時 | 接受。**C 若加入飢餓等會讓保母緊急自然出現的規則，必須重驗**這一項與保母緊急路徑 | TECH-028 |
| 2 | ripen-x4 S7（第 5 天 granted 4.25、need 5.63）、外勤脈衝 S99（6.92、5.83）：6 小時反轉保持與 slew 造成追蹤落後 | 接受 | TECH-027 |
| 3 | 保母爆量 F1、F2、S2024：need 峰值只比注入前平均 B 高不到 1 席，「granted ≥ B + 1」無法達成；控制器在 0～1 小時內已給到 need | 接受為量法限制 | — |

完整的已知限制清單在 `known-limitations.md`。
