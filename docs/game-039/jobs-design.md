# GAME-039 工作分配控制器（jobs）設計｜039-A

- 依據：`rounds/GAME-039/06 GAME-039-A 正式任務單.md`（2026-12-20 正式版，第七節裁決）。
- 狀態：**A 完成控制器、影子觀測與人造負載驗證；B 才接管遊戲。** 本文件描述 A 的產物與 B 的接法。
- 程式：`src/colony-jobs.js`（純函式，**不被 `index.html` 載入**）、`src/colony-params.js` 的 `jobs` 群組、`tools/sim/shadow.js`、`tools/sim/plant.js`、`tests/game-039-jobs.test.cjs`。
- 結果資料：`docs/game-039/plant-results.json`、`plant-charts.html`（人造負載）、`shadow-report.json`（影子觀測）。

## 一、類別與 legacy 階段對照

工作類別有四類，另外有「閒置預備」與「睡眠」兩種非工作狀態。分配的是「有需求就從預備池徵召，需求消退就放回預備池」，不是把四類分滿全部蜜蜂。

| legacy 階段（`bee.phase`） | 觀測類別 | 備註 |
|---|---|---|
| `leave`、`outbound`、`gather`、`inbound`、`shelter` | 外勤 forage | |
| `sleep` 且 `sleep.outside` | 外勤 forage | 在野外睡著，legacy 仍算佔外勤席位（`advanceWorkers` 的 `committed++`） |
| `store`、`unload`、`receive`、`fan` | 內勤 indoor | |
| `haul`，`haul.role` 為 `queen` 或 `larva` | 保母 nurse | 其他 role 記為 `other`（legacy 目前沒有） |
| `rest` | 閒置預備 reserve | 不是工作類別 |
| 室內 `sleep` | 睡眠 sleep | 不是預備，不計入可用人數 |
| （無） | 建築 build | legacy 擴建瞬間完成，觀測恆為 0 |

實作：`ColonyJobs.phaseCategory`、`observeBee`、`observe(state)`。測試會確認每隻蜂只歸一類，且總數等於蜂數。

**建築類只有介面與結構。** 需求來源、壓力、分配都處理建築類，但 A 不為它編任何實測數值：`workPerBee["build.expansion"]` 是 `null`，標 `calibrated: false`、「待 D」。未校準前，每個待辦項目給一席。

**B～D 新增工作的歸類登記**（只列欄位，B 前與小6定案）：

| 未來工作 | 預定類別 | 定案 |
|---|---|---|
| 採集花粉 | 外勤 | 已定（任務單） |
| 製作蜂糧 | 內勤或建築 | 待 B 前定案 |
| 封蓋 | 內勤或建築 | 待 B 前定案 |
| 清巢 | 內勤或建築 | 待 B 前定案 |
| 造蠟 | 內勤或建築 | 待 B 前定案 |

## 二、需求來源表（已讀程式核對）

每個來源都是純函式 `measure(state, ctx) → { count, oldestWaitTicks | null, urgency }`，`urgency` 以千分比表示，每個來源屬於一個類別。測試確認：量測不改 `state`、重複量測結果相同、計數是非負整數。

| 來源 | 類別 | count（legacy 推導） | 等待時間 | urgency | 核對結果 |
|---|---|---|---|---|---|
| `forage.nectar` | 外勤 | ⌈max(0, capacity − total) ÷ `settings.load`⌉（`hive-storage.summary`） | null（legacy 無時間戳） | 300 | 一致。**注意**：量的是「存量缺口」，不是速率。legacy 外勤實際受花朵再生限制，所以開環影子會給遠多於 legacy 的外勤（見第六節） |
| `forage.water` | 外勤 | ⌈max(0, `initialWater(workers)` − `waterStock`) ÷ `waterLoad`⌉（比照 `planTrips`） | null | 存量 ≤ 容量 ¼ 為 900；≤ `lowWater` 為 500；否則 200；無缺口為 0 | 一致 |
| `indoor.ripen` | 內勤 | `storage.processable` 為真的格數 | 旁路 `ctx.firstSeen`（key `ripen:<i>`） | 300 | 一致 |
| `indoor.water` | 內勤 | `phase === "unload"` 且 `cargo > 0` 的蜂 | 這些蜂的 `elapsed` 最大值 | 已等超過 `unloadTimeout` 的 ¾ 為 900，否則 600 | 一致 |
| `nurse.larva` | 保母 | `brood` 中 `nursery.feedingDue(young, tick)` 為真者 | 由 `brood` 推導：年齡 −（卵期 + 已餵次數 × `feedGap`） | 等待 ≥ `feedGap` 為 900，否則 500 | 一致（`feedingDue` 需要 tick 參數） |
| `nurse.queen` | 保母 | `queen.wait` 存在且 `nursery.cellFree`：max(1, ⌈(need − got) ÷ `settings.load`⌉) 趟 | 旁路 `ctx.firstSeen`（key `queen`） | 500 | 條件一致。計數用「趟」（約 14～16），對齊 `openHaulJobs` 一趟一席的粒度。任務單只寫「存在」（0／1），此處說明差異 |
| `build.expansion` | 建築 | `cells.length < maxCells` 且 `tick >= buildAt` 時為 1 | tick − `buildAt` | 100 | **與任務單的描述不完全一致，見下方說明** |

**`build.expansion` 的差異（停止條件 4 的回報，未自行改定義）：** legacy `expandHive` 除了格數與 `buildAt` 兩個條件，還要 `storage.spend` 扣得到蜂蜜。蜂蜜不夠時擴建不會發生，條件會一直成立，所以在 F1、F2 這個值**長期是 1**（F1 等待約 397 萬 tick），而不是任務單說的「只產生 0 或 1 的瞬間值」。A 依任務單的定義實作，沒有把蜂蜜條件加進來。要不要加，請小6在 B 前裁決。在 A 的影響只有建築類多佔一席。

**裁決（2026-12-20，06 任務單第九節第 5 點）：照現狀接受，不補蜂蜜條件。** 目前的 `build.expansion` **只供 legacy 影子做結構驗證，不代表 natural gameplay 的正式建築需求**。B 不得把這個 legacy 瞬間擴建需求直接當成正式建築需求；真正的 `build.expansion` 等 D 有造蠟、材料、施工時間與建築工作後重新定義與校準（可併入蜂蜜／造蠟條件）。

**旁路等待時間：** `indoor.ripen` 與 `nurse.queen` 在 legacy 狀態裡沒有逐項時間戳。影子模式把「第一次看到」的 tick 記在 WeakMap 旁路（`waitKeys`、`nextFirstSeen`），不寫進 `state`。**B 之後的新來源，等待時間必須能由狀態推導，或存在格子狀態裡，不能依賴旁路。**

## 三、控制器規格（`ColonyJobs.allocate`）

**輸入：** `{ demands, bees, tick, prev?, params?, working? }`
- `bees`：`[{ id, age, available, job, jobSince, lastJob }]`。`available` 為「清醒且不疲勞」，用 legacy 規則 `ColonyJobs.available(state, bee)`：`phase !== "sleep"` 且 `Colony.staminaOf(bee) >= Colony.lowAt(tick)`。沒有新增任何 `colony.js` 匯出。
- `working`：用來估計到達量的實際工作人數。省略時用上一輪的 `granted`（閉環）；影子模式傳 legacy 實際人數。

**輸出：** `{ desired, granted, order, assignment, reasons, reserve, budget, planBudget, pool, available, next }`。

**步驟**（整數運算；分享以千分比、工作量以千分之一蜂·小時計）：

1. **工作量與壓力。** 每個來源的工作量 = ⌈count × 10⁶ ÷ `workPerBee`⌉（毫蜂·小時）；沒有速率的來源，每件記 1 蜂·小時。
   - 壓力 = Σ（工作量 × `urgencyWeight` ×（1 + 等待階數）÷ 1000）。等待階數 = min(`waitStepsMax`, ⌊等待 ÷ `ageStepTicks`⌋)。
   - 壓力上限為 `pressureCap`，計數上限 10⁶。
   - 任一來源的 urgency ≥ `urgencyEmergency` 時，該類別進入緊急狀態。
2. **需要人數 need = 平滑到達量 + 殘餘 ÷ `clearHorizonHours`。**
   - 到達量估計：本輪工作量 −（上一輪工作量 − 實際工作人數 × 經過小時）。用 `inflowSmoothing` 做指數平滑。
   - 只用待辦量回饋時，常數負載會出現極限環，達不到「穩定後 0 次切換」，所以加了這一項前饋。
   - need 上限為全群蜂數；有需求時至少 1。
3. **預備池與分配。**
   - 預備池 = ⌈可用人數 × `reserveShare`⌉，不超過「可用人數 − 有需求的類別數」；緊急時為 0。
   - 目標用「全群」規劃（睡著或疲勞的蜂會回來）：規劃預算 = 全群 − 預備。
   - need 總和放得下就照給；放不下時，每個有需求的類別先給一席（輪流概念，同 `seatQuotas`；緊急類別先給足），其餘**依各類 need 的比例**分配，用最大餘數法，不超過 need。
   - **不依壓力比例分配**（2026-12-20 裁決，06 任務單第九節後的補修裁決）：壓力跟著待辦量走，用它瓜分席位會形成回授——某類少分 → 待辦上升 → 壓力上升 → 下一輪多分 → 換別類待辦上升——在近滿載 ×4 造成類別輪流搶席。壓力保留，用於緊急判斷、優先順序（第一席、餘數與指派順序）、削減順序，以及 B／C 真實閉環需要的待辦狀態。
   - 持續超載時 need 會頂到全群上限，各類 need 趨近相等，分配也趨近平均（3× 超載約 26％／26％／26％／22％）；修改前壓力頂到 `pressureCap` 也是同樣結果。B 用真實負載重驗時要留意。
4. **遲滯**（對上一輪 `desired`）：
   - **死區 ±1**：但不會把類別卡在「低於到達量所需」的人數。
   - **反轉保持**：改變方向後 `reversalHoldHours` 內不再反向（緊急除外）。保持不會把有需求（need > 0、分配 > 0）的類別留在 0 席，至少保留 min(1, 分配)（B-1 R1 修補，見文末）。
   - **變化率**：每小時最多 max(1, ⌈`slewPerHour` × 可用人數⌉)；緊急時可以直接上升。
   - 最後削回規劃預算：先削被變化率拖住的下降，再削低壓力類別。**削減同樣服從反轉保持與變化率**（以最終 desired 為準，方案 b）：先只削到合法下限（不在保持期內反轉、不比 slew 降得快；緊急類別下限為 0）。削到合法下限仍超出預算時，才強制削減，原因標 `forced`。順序：合法削到分配值 → 合法削到一席 → 強制削到分配值 → 強制削到一席 → 削到 0。所以有需求的類別保留一席（公平）排在保持之前。
5. **指派**（最多「可用人數 − 預備池」隻）：
   - 每個類別的候選排序是穩定的：`score` = 年齡偏好 × 10 + `hash32(id, 類別) % 200`，**不加時間鹽**。現任者優先，平手依 `id`。
   - 第 1 輪：依優先序（緊急 > 壓力 > 類別序），現任者留任。
   - 第 2 輪：依同一優先序補人，換類別的蜂要停留滿 `minDwellTicks`，緊急時繞過。
   - **公平席**：有目標卻 0 人的類別，不看停留時間給一隻；必要時從預備池拿（解讀性質 3 與性質 4 衝突時的取捨，見第七節）。
6. **`next`**：`{ tick, categories: {c: {work, inflow, desired, granted, direction, turnedAt}}, jobs: Map<id, {job, jobSince, lastJob}> }`。睡著或疲勞的蜂保留原類別（不算切換）。

性質 1～10 對應 `tests/game-039-jobs.test.cjs` 的同名測試，包含「打亂順序」與「邊界」案例。

## 四、接到 B 的方式（wiring sketch）

`colony.js` 的 `advanceWorkers`（d9955a6 第 999 行起）會在 B 這樣改：

| 現在（legacy） | B 換成 |
|---|---|
| `const ranks = roleRanks(state)`（每 48 tick 換 salt） | 每遊戲小時一次 `allocate(...).order`：穩定排序、現任優先 |
| `rebalance = tick % 48 === 0`、`turn` | `ColonyJobs.shouldEvaluate(tick)`（每 50 tick） |
| `seatQuotas(pool.size, [fan, queen, larva, field, receive], turn)` | 類別配額：forage → `field`；indoor → `fan` + `receive`；nurse → `queen` + `larva`。類別內部仍用 legacy 的項目數拆分（例如 `assignable("queen")`、`openCells`） |
| `takeIds(ranks.<role>, pool, …)` | `takeIds(order.<類別>, pool, …)`，只從被指派到該類別的蜂中取 |
| `fieldNeed = budget − committed`（`fieldCrews`） | 保留 `fieldCrews` 作為外勤上限：外勤配額 = min(控制器 granted.forage, legacy budget) |

**B 必須保持不變的 legacy 行為：**
- 夜間限制 `nightNectar`／`nightFan`：套在類別配額之後。
- 疲勞 `tired(state, bee)`：控制器的 `available` 用同一條規則。
- 雨天 `fieldNeed = 0`。
- 在野外睡著者佔外勤席；已撿起貨的搬運蜂先送達。

## 五、`next` 與存檔欄位的對應（任務單第八節第 3 點）

| 控制器旁路狀態 | B 的存檔欄位（039-0 預留） | A 的處理 |
|---|---|---|
| `next.jobs.get(id).job`（類別或 null） | `bee.job` | A 不寫入，保持預設 |
| `next.jobs.get(id).jobSince` | `bee.jobSince` | A 不寫入 |
| 最短停留剩餘 =（`jobSince` + `minDwellTicks`）− tick，下限 0 | `bee.jobDebt` | A 不寫入 |
| `next.categories`（`work`、`inflow`、`desired`、`direction`、`turnedAt`） | B 需要新增巢層級欄位（例如 `state.jobs`），或在讀檔時由第一輪評估重建 | 待 B 決定。重建會讓第一小時的到達量估計重新起算 |

## 六、影子觀測的意義與限制

- 影子是**開環**：控制器的輸出不影響 legacy 的待辦，所以**不能證明閉環穩定**。閉環穩定性在 A 由人造負載承擔，到 B 由真實 `stepNatural` 重測。
- 預期差異：legacy 外勤約 5 隻，控制器想給 30～40 隻。原因是 `forage.nectar` 量的是存量缺口，legacy 的採集又受花朵再生限制，開環時「實際工作人數」很低，到達量估計就偏高。
- 這是**開環對照資料**，不是控制器錯誤。B 接上真實到達量（花朵再生、天候）後要重新校準 `workPerBee["forage.*"]` 或來源定義。

## 七、A 刻意不做的事

- 不接 HUD。
- 不碰存檔：不寫 `bee.job`／`jobSince`／`jobDebt`，不加欄位，不升 `saveVersion`。
- 不改 `colony.js`，也不改其他遊戲檔。新模組不被 `index.html` 載入（有測試檢查）。
- 不定建築類的實測數值。
- 不用 legacy 待辦量定絕對門檻：legacy 工作量太小，絕對值在 B／C 有工作量後校準。

**已知取捨：**
- **公平席可以動用預備池。** 性質 3 要保留 10%，性質 4 要有需求的類別至少一席；兩者衝突時，A 讓公平席優先。A5 的公平指標（「有預備池時空席 > 1 小時為 0」）也是這個前提。
- **目標用全群規劃、指派受可用人數限制。** 夜間目標不會因為大家睡著而下修、早上再上修，所以夜間不會製造反轉。

## 後續修補（B-1 R1，2026-12-20，07 任務單 15.2）

- **問題**：B-1 真實閉環中，某類別剛降到 0 席（方向 −1），下一小時又出現需求；上升被當成 `reversalHoldHours` 內的反轉而擋住，該類別有需求卻 0 席數小時，違反性質 4 與 A5 公平指標。人造負載沒有「剛壓到 0 又出現需求」的序列，所以 A 沒抓到。039-A 補修修過削減步驟的同類漏洞，這次在保持步驟。
- **修法**：保持時 `target = max(before, need > 0 ? min(1, alloc) : 0)`，只改這一行；保持仍然有效（只多一席，不跟著整段上升）。緊急不受影響（緊急本來就不受保持）。
- **回歸測試**：`tests/game-039-jobs.test.cjs` 的「B-1 R1」兩項（重現實際序列；緊急不受影響）。修正前第一項失敗。
- **人造負載重跑**：`node tools/sim/plant.js 50`，12 個情境的 metrics 與逐時序列和 `62dfc80` 的 `plant-results.json` **逐位元相同**（整檔 `cmp` 相同），全部門檻照舊通過。
- **已知代價**：保持期內，需求大的類別（例如保母 need 18）只有 1 席，直到保持結束。經濟影響在 B-1 的 natural 對照 legacy 檢查。

## 後續修補（B-1 R5，2026-12-20，07 任務單 16.2）

- **改動**：`const smoothing = p.inflowSmoothingByCategory?.[name] ?? p.inflowSmoothing`。可以逐類別指定到達量平滑；沒指定的類別照舊。A 的預設不指定。
- **人造負載**：12 個情境與 `62dfc80` 逐位元相同。
- **結果**：natural 只對 nurse 設 42‰，B-1 真實閉環仍不過。原因見下一節：16.2 判斷有誤。

## 後續修補（B-1 R7，2026-12-20，07 任務單第十七節）

- **16.2 的判斷有誤，更正為 R7。**
  - 第三節第 2 步「有需求時至少 1」的實作是 `need = count ? … : 0`。count = 0 時 need 直接歸 0，平滑後的到達量完全用不上，所以 R5 只改平滑無效。
  - 保母工作一件一件到來、中間有空檔（女王約每 20 小時一餐，幼蟲餐間斷）。每個空檔都會讓 need 歸 0、席位降到 0，下一件工作到來又要升回來，形成反轉。
- **改動**（`allocate` 第 2 步）：只對 `standbyByCategory` 標記的類別，在 count = 0 時令 need = min(pool, floor((inflow + `standbyRoundMilli`) ÷ 1000))，`standbyRoundMilli` = 500。count > 0 的公式不變。
- **為什麼四捨五入**：預期到達量不到半隻蜂就不設待命席。否則指數平滑留下的微小估計值（永遠不會真正歸零）會被無條件進位，永久占一席。
- **預設不標記任何類別**：A 的人造負載與 `62dfc80` 的 `plant-results.json` 整檔逐位元相同（`cmp` 通過）。natural 由 `colony-params.js` 的 `naturalStandby` 標記 nurse 與 indoor（17.4 第二步）。
- **測試**（`tests/game-039-jobs.test.cjs` 的「B-1 R7」）：
  - 預設不改變結果；
  - 標記後 count = 0 時的 need；
  - 未標記的類別不受影響；
  - 脈衝序列。
- **脈衝序列測試**，與任務單登記不同：
  - 照 17.3 登記的序列（每 20 小時 17 件，30 天），待命關閉時無法重現問題（每日最多 3 次反轉，R1 一席 0 次）。原因是空檔比反轉保持長。
  - 因此另加一項較密的序列（每 3 小時 1 件，模擬幼蟲餐）：待命關閉時至少 1 天超過 4 次、R1 一席 > 0；開啟後通過。
  - 登記的序列只斷言開啟時的結果，並在註解寫明這一點。
- **已知代價**：被標記的類別在沒有工作時仍保留約等於到達量的席位。B-1 兩年基線中，保母待命席平均約 3（F1 3.13、F2 2.62），保母閒置占比 53～63%。
