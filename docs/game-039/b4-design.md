# GAME-039-B-4 設計紀錄｜工蜂飽食度閉環

- 依據：`rounds/GAME-039/11 GAME-039-B-4 正式任務單草案.md`（第二版，小6 複核通過，2026-12-23）。目前只授權 B0（6.1）。
- 基線：`game-039-b-3` `c39871e`；本分支 `game-039-b-4` 從 `c39871e` 開。驗收 Node v22.23.5。
- 本文件第一～五節是 **B0 先登記、後跑**：這一節到第五節 commit 並 push 之後，才跑任何模擬。結果寫在 B-4 B0 報告，不回頭改這幾節；要改只能新增章節。

## 一、B0 的邊界

- `src/` 不改。規則原型只放在 scratch worktree（`c39871e` 加補丁，不 commit、不 push），補丁原文與產生腳本放進施工證據。
- `tools/sim/` 只加量測開關（第三節），在 B-3 規則下輸出 0 或不出現，不改任何 B-3 結果。
- 進食來源已裁決 D-4-1 B，不是變數。
- 速率只作敏感度與經濟掃描（D-4-2）。B0 不選定候選，也不以「哪個最容易過 E4a」排序。
- 不動 A 控制器、`X`、`fieldCrews`、Q 模型、399／2000、任何凍結 Gate 的數值。不做飛行額外消耗，不新增 eat 需求來源，不做 HUD，不進 C／D。

## 二、原型規則（scratch，任務單第三節的具體化）

| 項目 | 原型做法 |
|---|---|
| 下降（3.1） | `advanceWorkersNatural` 開頭（`updateStamina` 之後）每隻蜂：`(tick + id) % decayTicks === 0` 且 `satiety > 0` → −1。睡眠中照降。整數、無亂數 |
| 門檻（3.2） | `seekAt = seekBelow + (h(id, 0x5ea7) % (2j + 1)) − j`，`j = seekJitter`；`h` 是 `lifeDraw` 的整數版（同樣的混合，不除以 2³²）。不隨時間變 |
| 決策時點（3.3） | (a) `rest` 的蜂：每 tick 建工作池時，若 `satiety < seekAt` 且有食物 → 本 tick 開始 `eat`，不進工作池（不佔走本 tick 的派工名額）。(b) `store` 等待（stage `wait`）的蜂：在它自己的重試節拍（`storeRetryTicks`）上，若餓 → 開始 `eat`。飛行、睡眠、`fan`／`haul`／`process`／`unload`／`receive` 中不進食 |
| 食物（D-4-1 B） | 身上有花蜜（`cargo > 0` 且不是花粉）→ 吃身上的 1；否則巢內蜂蜜 `honeyPerMeal`。開始時只檢查「有」：巢內蜂蜜 − 進行中的蜂蜜餐 ≥ `honeyPerMeal`。帶花粉等待的蜂吃巢內蜂蜜，不吃花粉 |
| 動作 | `phase: "eat"`、`bee.eat = { ticks, from, resume }`，原地 `eatTicks` tick。**結束那一刻才扣**：身上花蜜 `cargo − 1`，或 `storage.spend`；扣不到就不回復（`failed` 計數），回到原流程。回復 `min(max, satiety + restorePerMeal)` |
| 衍生狀態（D-4-1 守恆） | 吃身上花蜜：本 tick 的 `trips.nectarReserved − 1`；吃巢內蜂蜜：`trips.room + honeyPerMeal`、`trips.pollenView = null`（`spend` 可能清空格子，改變 `pollenRoom`）。`planTripsNatural` 把 `eat` 中的蜂身上的貨算進 `nectarReserved`／`pollenReserved`（否則進食的 15 tick 內會少算預約而超派） |
| 結束後 | 從 `store` 來且身上還有貨 → 回 `store` 等待；否則回 `rest`（保留姿勢） |
| 衰弱（3.5，D-4-3 a） | `satiety ≤ weakBelow`（0）且 `tick ≥ transitionGraceUntil` → 與 `tired` 同樣處理：不進工作池（不能 `leave`、不被派新工作），扇風者釋放，未取貨的搬運者釋放；飛行中的照常回來。只能 `eat` 或 `rest` |
| 恢復 | `weakRecoverAt` 20。所有候選的 `restorePerMeal ≥ weakRecoverAt`，一餐必定恢復，所以「衰弱 ⇔ satiety ≤ 0」，不需要新欄位（原型在 `setNaturalParams` 檢查此條件） |
| 控制器（3.4） | `busy`（`working` 計數）把 `eat` 算在該蜂的 `job`，席位不掉。`available` 不改（只看 stamina）：衰弱蜂對控制器仍是可用的，這個「granted 與實際可用」的差照實觀察。`colony-jobs.js` 在原型中不改 |
| 轉換初值（3.6） | `satiety = max − (h(id, 0x1a17) % initSpread)`，`initSpread` 30 |
| 存檔 | 只多 `phase: "eat"` 與 `bee.eat`；原型不改 `save.js`（natural 存檔不由玩家路徑讀取，見 B0 報告第一節） |

固定參數（所有候選相同，全部 `calibrated:false`）：`max` 100、`seekBelow` 30、`honeyPerMeal` 1、`eatTicks` 15、`weakBelow` 0、`weakRecoverAt` 20、`initSpread` 30。

## 三、量測工具（tools/sim，與本節同一個 commit）

- `natural.js`：
  - `SIM_SATIETY`（JSON）在轉換時覆寫 satiety 參數，只有原型接受新鍵。
  - `SIM_DRAIN`（每蜂每日蜂蜜 ‰）只在 legacy 規則下，每小時以 `storage.spend` 取蜂蜜（整數進位，不足部分記 `missed`）。
  - natural 時輸出 `economy.satiety`（S1～S5、食物量、帶蜜等待蜂時）與 `economy.lowHoneyHours`（蜂蜜 < 20 的時數）；`daily` 多每日累計進食量、當日 satiety 到 0 的蜂數、當日是否有衰弱。
- `gate-b1.js`：`SIM_DRAIN_FROM=<候選輸出資料夾>` 時，legacy 工作讀該候選同起點的每蜂每日食物量當作 `SIM_DRAIN`。
- `ledger.js`：本 tick 結束的一餐（`eat` → 其他階段且 satiety 上升）預期 ΔQ = −1（身上花蜜）或 −`honeyPerMeal`（巢內蜂蜜）。

## 四、候選（先登記）

速率靠 `decayTicks` 調；`restorePerMeal` 70（門檻 30 吃到約 100）。名目每蜂每日食物 = 1200 ÷ `decayTicks` ÷ 70；實際值隨門檻、上限截斷與吃不到而變，以量測為準。

| 速率 | `decayTicks` | `restorePerMeal` | 名目食物／蜂／日 | 名目餐數／日（原規格約 1） |
|---|---|---|---|---|
| R080 | 21 | 70 | 0.816 | 0.82 |
| R050 | 34 | 70 | 0.504 | 0.50（約兩日一餐） |
| R025 | 69 | 70 | 0.248 | 0.25（約四日一餐） |
| DRAFT（草案基準） | 15 | 100 | 任務單 0.3 的算術是 0.8（80 ÷ 100）；回復會被 `max` 截斷，實際預期約 80 ÷ 70 ≈ 1.1 | 約 1.1 |

× `seekJitter` ∈ {0, 8, 15} → 12 個候選，名稱如 `R080-j8`、`DRAFT-j15`。

## 五、方法（先登記）

1. **B-3 雜訊分佈**：`base`（本 commit，`src/` = `c39871e`），22 起點 2 年 baseline＋legacy 原跑 1 次，再以 `noise-list.json` 20 組（`SIM_NOISE=t:n`，同 B-3 的 14.2）各跑一次。env、留一法、6 個彙總項，**嚴格 env 與「env 下限 × 0.99」兩種形式都列**（判法同 B-3 `b3judge2.cjs`，基準由 B-2 換成 B-3）。
2. **E4a 邊界起點名單**：20 組中至少 1 組越過 95%（出生）／90%（年末人口）／滅群的「起點 × 項目」。雜訊跑完、任何候選開跑前寫入 `borderline-fixed.json`，之後不增不減。
3. **篩選**：12 候選 × 22 起點 2 年（消耗器速率 0）＋ E9 lowstore。逐候選列：E4a（凍結，帶邊界名單）、E4b／E7b／E8b（對 B-3 env，兩種形式）、E9（對 `ba5a107` 與對 B-3 原跑）、E10 S1～S6、經濟成本（食物／蜂／日、食物 ÷ 花蜜收入、蜂蜜均值、蜂蜜 < 20 時數、蜂蜜 0 占比）、與「約每日一餐」的偏離（實測餐數／蜂／日）。
4. **三組比較**（D-4-5）：每候選每起點列 (i) 對 B-3 原跑同起點的出生、年末人口比；(ii) 對 legacy（E4a）；(iii) 對 legacy＋等量蜂蜜消耗（`SIM_DRAIN_FROM` 取該候選同起點的實測食物量）。(iii) 只用來分辨差異來自 B-4 行為（進食占工時、驚群、衰弱）還是資源成本，不取代 Gate。
5. **複核**：不依篩選結果挑選。4 個速率的 `j8` 各用 `noise-list.json` 前 15 組自身擾動，6 個彙總的平均對 B-3 env（嚴格與 ×0.99）。
6. **證據情境**（原型、4 個速率的 `j8`；F1 3 日另跑全部 12 候選）：
   - **F1 3 日**：轉換後 3,600 tick，逐日蜂蜜、累計進食量、satiety 到 0 的蜂數（**不看寬限期遮罩**，因為寬限期內規則上不會衰弱）。硬條件：0 隻到 0。
   - **驚群（S4）**：篩選 2 年的每小時進食開始數最大值，與黎明（夜結束後 3 小時）尖峰。
   - **壓力注入**：F1、F2、S7、S2024、S1、S42、S99；第 744 小時（第 31 日，寬限期之後）注入，再看 30 日。P1：蜂蜜降到 ≤ 20（從最滿的格子扣）；P2：全群 `satiety = seekAt`（同時到門檻）；P4：P1＋P2。
   - **衰弱無法恢復**：同一組起點，第 744 小時 P3：巢內蜂蜜與未熟花蜜全清。判讀：衰弱蜂數單調上升至全群、或某類可用蜂 0 持續 ≥ 24 h ＝ 無法恢復。
7. **E1 帳目與快取**：(a) 原型 ledger：22 起點 × 4 個 `j8` × 30 日逐 tick 0 不符。(b) **重現型 fixture**：F1 第 744 小時把所有空位填滿蜂蜜（無空位、外勤帶蜜回巢等待）且全群 `satiety = seekAt`，跑 3 日；每 tick 結束時比較本 tick 的 `trips.nectarReserved` 與重新計算的 `planTripsNatural`（非雨天），並檢查身上花蜜餐數 > 0、ledger 0 不符。
8. **效能（資訊）**：原型 ÷ `base`，F1 48k tick 同機同 Node。
9. **現碼查證的實測**：B-3 原跑的「帶蜜等待蜂時」（`waitCargoBeeHours`）。

### 判讀與停止

- 判準都沿用凍結值或 B-3 已登記的形式，B0 不新訂門檻；E10 的數值門檻由 Claude 在 B0 後登記。
- 較低速率才過 E4a 時標「Gate 壓力」，不定版。
- 停止條件依任務單第七節。B0 結束一律停下，交 Claude／Owner／小6。

## 六、B0 結果摘要（2026-12-23，第一～五節登記之後新增；細節見 B-4 B0 報告）

- **停止條件 3、4 觸發，B0 停止。**
- B-3 雜訊（N = 20）：留一法上限 1；E4a 邊界名單只有 S425 出生（14／20）。B-3 原跑 22 起點的帶蜜等待蜂時全部 0。
- E4a 對 legacy：12 候選全部有非邊界硬失敗（R025 10～17、R050 22～24、R080 32～35、DRAFT 38～41）。速率越低越少，但沒有通過點（Gate 壓力，未解除）。
- legacy＋等量蜂蜜消耗：legacy 自己的出生降到 0.83～0.96。差異主要來自新增的資源成本；候選對它仍有 1～21 項，是 B-4 行為本身的部分。
- DRAFT 實測約 1.07 餐／蜂／日（回復被 `max` 截斷），不是 0.8。
- 衰弱無法恢復：S42、R080-j8、P2／P4 全群同時到門檻且蜂蜜 0 → 全群衰弱 → 不能扇風 → 未熟花蜜不熟 → 蜂蜜一直 0。DRAFT-j15 S425 正常起點第 523 日滅群。
- F1 3 日：9／12 候選 0 隻到 0；DRAFT-j0、DRAFT-j15、R080-j15 有蜂到 0（累＋餓先睡，睡著照降）。
- 守恆：原型 ledger 88 組 30 日 0 不符；fixture-b 吃身上花蜜 1～12 餐，預約每 tick 與重算相同；兩個故意弄壞的變體都被抓到。
- saveVersion 不需 bump；B1 `src/` 淨增估計 120～170 行。
- 複核（4 速率 j8 × 15 組自身擾動）：出生與人口四項在四個速率都低於 B-3 雜訊範圍（×0.99 也不過）；**DRAFT-j8 有 5／15 組滅群**（4 個起點），篩選原跑沒有。
- 資訊 bench（F1 48k，原型未最佳化、蜂群走向不同）：對 B-3 R025 ×1.05～1.10、R080 ×1.06～1.11、DRAFT ×1.12～1.15。
