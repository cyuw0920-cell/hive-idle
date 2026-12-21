# GAME-039-B-2 設計紀錄：E8 診斷變體的預先登記

- **依據**：`rounds/GAME-039/09 GAME-039-B-2 正式任務單.md` 第十八節 18.2 第 2 點。
- **基線**：`game-039-b-2-wip` `cc74d06`（X = 200‰，`workPerBee["forage.nectar"]` = 399）。
- **狀態**：**跑之前寫定**（2026-12-21）。
- **性質**：以下是量測用的 scratch 變體，**不是修改提案，也不會合入**。
  - 變體只在 scratch 副本裡改，`src/` 不變。
  - 任何採用都要 Claude 與 Owner 裁決。
  - `jobs.naturalStandby` 是正式參數，採用要 Owner 同意。

## 一、診斷結果

F1、F2、S42、S2024 各 30 天，對照 `ba5a107`。逐次分類在缺水開始時做，缺水定義為 `waterStock < lowWater`，與 Gate 相同。

| 類別 | 判定 |
|---|---|
| (i) 需求沒登記 | 上一次評估時 `forage.water` 的 count 為 0 |
| (ii) 席位沒到 | 外勤 granted < need，而且沒有可派的閒置外勤蜂 |
| (iii) 沒有閒置蜂 | granted ≥ need，但外勤蜂都在外或在睡 |
| 其他 | 雨天；已有採水蜂在外；2 tick 內就派出 |

**結果**

- **(i) 在四個起點都是 0 次**：缺水時，`forage.water` 一定已經登記。
- **B-2 增加的缺水時數主要在 (iii) 與雨天。** 30 天合計：

  | 起點 | (iii) 時數 | 雨天時數 |
  |---|---|---|
  | F1 | 22.5 → 44.8 | |
  | F2 | 7.2 → 40.6 | 67.8 → 83.9 |
  | S42 | 14.3 → 57.2 | 65.5 → 88.9 |

- **(ii) 變動小**。限制原因多是 deadband，其次是 hold。

**機制**

1. 水的需求在存量低於 `initialWater`（容量的 2/3）時就登記，所以外勤會拿到席位。
2. 但水趟要等存量 ≤ `lowWater`（容量的 1/2）才開放。這條件沿用 legacy 的 `dispatchWorker` 和 `fieldCrews`。
3. 在這之前，閒著的外勤蜂只要庫房有空位，就被派去採花蜜。
4. 缺水真的開始時，這些蜂多半在花蜜趟上。

`ba5a107` 的花蜜需求大，外勤席位多，所以有餘量；B-2 的花蜜需求在存量到目標後接近 0，外勤席位主要是水的需求撐起來的。結果是這些席位被花蜜趟用掉。

## 二、變體（至多三個）

三者都只動 natural 專用的程式或參數。不動 A 控制器（`allocate`）、保持／slew、X、`workPerBee`，也不加特例。

| # | 名稱 | 改動（只在 scratch 副本） | 預期 |
|---|---|---|---|
| V1 | 外勤待命席（Claude 建議） | `jobs.naturalStandby.forage = true`。外勤 count = 0 但平滑後的流入量 ≥ 0.5 隻時，保留流入量對應的席位（B-1 R7 機制原樣延伸） | 只有外勤 count = 0 時才起作用。但缺水期間水的 count 幾乎都 > 0，所以預期**效果小** |
| V2 | 水趟門檻對齊需求 | natural 的 `dispatchNatural` 與 natural 的外勤預算（`fieldCrews` 的 natural 複製）把水趟開放條件從「存量 ≤ `lowWater` 或已有採水蜂在外」改為只看「存量＋在途 < `initialWater`」。水的趟數上限 `maxWaterCrew`、緊急倍數與 legacy 相同 | 水在跌破 1/2 前就補，**低水大幅下降**。風險：外勤更常用在水上，花蜜收入與 E14 可能變差 |
| V3 | 花蜜趟跟隨花蜜需求 | natural 的 `dispatchNatural` 在「存量＋在途 ≥ 儲備目標 ⌊capacity × X ÷ 1000⌋」時不派花蜜趟，與 `forage.nectar` 的 count = 0 是同一個條件。閒置的外勤蜂留在巢內，可接水趟 | 缺水時有閒置外勤蜂，**低水下降**。花蜜只在需求內才採，所以 E14 可能變差，外勤閒置上升 |

## 三、每個變體的量測（照 18.2 第 3 點）

- **E8 低水**：Gate v4 全矩陣，22 起點各 2 年。legacy 的跑次不受影響，直接沿用 `gate-b2` 的結果。
- **E4**：出生、年末人口。
- **E14**：用 `tools/sim/lowstore.js`，量法與基線同第十六節。
- **反轉**：Gate 全矩陣的非緊急反轉。
- **外勤閒置**：Gate baseline 的 `idleShareOfJob`。
- **工作率**：用 `tools/sim/rates-natural.js`，判準同第八節：P 與 399 相差 ≤ 10% 時不需重量，只作資訊。

判準沿用第四版凍結版。任何變體都不會因結果而再調整；結果只寫入工作回報的決策表，不做選擇。

## 四、第二輪變體 V4、V5（09 第十九節 19.2，**跑之前寫定**，2026-12-21）

- **基線**：`game-039-b-2-wip` `4e47412`。
- **性質**：與第二節相同，只在 scratch 副本裡改，`src/` 不變。
- **限制**：只動 natural 專用接線，不動 A 控制器、保持／slew、X、正式參數或 E8 判準。
- **不迭代**：兩者都不過就停，不試第三個。

| # | 名稱 | 改動（只在 scratch 副本） | 預期 |
|---|---|---|---|
| V4 | 保留水席位 | 水趟開放條件維持 legacy（存量 ≤ `lowWater`，或已有採水蜂在外）。`advanceWorkersNatural` 在建好外勤候選池（`pools.forage`，閒置、不疲倦的外勤蜂）後，算出這個 tick 可派的花蜜趟數：`nectarSlots = max(0, pools.forage.size − hold)`。`dispatchNatural` 的花蜜分支每派一趟就減 1，到 0 就不派 | 缺水開始時有閒置外勤蜂可派，(iii) 下降，低水下降。風險：花蜜趟變少，E14 與小巢收入可能變差 |
| V5 | 水需求對齊開放條件 | `forage.water` 在 natural 只在「存量 ≤ `lowWater`，或已有採水蜂在外」時登記，其餘時間 count = 0；開放時照原式補到 `initialWater`，urgency 不變。「已有採水蜂在外」取 `planTripsNatural` 的 `waterCrew`（與派遣同一個值），由 `evaluateJobs` 經 ctx 傳入 | 席位不會在 2/3～1/2 之間被提早分到、再被花蜜趟占用。風險：席位要等缺水才分，(ii) 席位沒到可能增加 |

V4 的保留量 `hold`：

- 公式：`hold = max(0, ⌈max(0, initialWater − 存量) ÷ waterLoad⌉ − waterCrew)`。
  - 前半段是 `forage.water` 的 count 公式，在當 tick 計算。
  - 再減去已在外的採水蜂（`planTripsNatural` 的 `waterCrew`）。
- 為什麼用當 tick 的值：評估一小時一次，用當 tick 的值才不會在存量回升後還留位。

**判準**（照 19.2）

1. 先跑 22 起點、各 2 年的 E8 與 E4。
   - Gate baseline，判準照第四版。
   - legacy 跑次沿用 `gate-b2`。
2. 兩項都過的變體，再跑：
   - E14（`tools/sim/lowstore.js`）；
   - Gate 全矩陣（含 baseline S4096、水緊急 S2024 的反轉）；
   - 缺水歸類（12.1 格式，F1、F2、S42、S2024 各 30 天）；
   - 工作率（`tools/sim/rates-natural.js`，與 399 相差 ≤ 10% 時不重量）；
   - 外勤閒置。
3. 結果只寫進工作回報的決策表，不做選擇。
