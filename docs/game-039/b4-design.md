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

## 七、B0b 小範圍補充診斷（2026-12-23 登記，任何 B0b 模擬之前）

依據：`rounds/GAME-039/13 GAME-039-B-4 B0b 指令.md`（小6 授權，只授權 B0b）。`src/` 對 `c39871e` 維持 0 diff；原型與診斷開關只在 scratch worktree；不選速率、不登記最終 E10／B1 門檻、不放寬任何凍結 Gate。雜訊基準、E4a 邊界名單（只有 S425 出生）、判讀腳本沿用 B0（第三節；`borderline-fixed.json` SHA-256 `0475234177a2…`，`noise-list.json` `983474a52288…`，`b4judge.cjs` `4f6d268f7747…`，不改）。

### 7.1 原型（scratch，`mkproto2.cjs` SHA-256 `0668837b14cc…`）

三個 worktree，都從本 commit 開，tools 一致：

| 名稱 | src | 用途 |
|---|---|---|
| `b3h` | `c39871e` ＋ H | B-3 的供給量測、fieldCrews 變體、legacy＋等量蜜 |
| `b0h` | B0 原型 ＋ H | B0 12 候選的供給量測（規則同 B0） |
| `p2` | B0 原型 ＋ H ＋ B | 本輪原型 |

**H（只量測、診斷）**：自然規則每 tick 的外勤配額掛鉤（`globalThis.__b4field`：budget、committed、fieldNeed、可派外勤蜂數、配額、nectarCrew）；蜂蜜用途掛鉤（`__b4spend`：保母取蜜、花粉加工、造巢、進食）；環境變數 `B4_CREW`（`uncap`：nectarCrew = 蜂數；`x2`：nectarCrew × 2；只作用在自然規則的那一次 `fieldCrews` 呼叫）。未設 `B4_CREW` 且沒有掛鉤時，行為與原本相同（7.3 驗證）。

**B（本輪規則，已裁決 2～4、6）**：
- **P**：衰弱只禁止開始外勤（外勤類衰弱蜂不進外勤池，不會被派出）；進食、搬運、扇風、加工、接水都照常（`tired` 以外不再因衰弱釋放）。衰弱判定同 B0（satiety ≤ 0 且過寬限期）。
- **#3 睡前先吃**：`updateStamina` 之前，凡是這 tick 會入睡的 `rest` 蜂（同一條件），若飢餓且能預留到蜂蜜，就先開始進食（吃完回 `rest`，下一 tick 照常入睡）。
- **#4 回巢先吃**：`deliverCargo` 時，飢餓且身上有花蜜（非水、非花粉）的蜂在入口先吃身上 1 份花蜜，吃完剩下的貨照一般回巢 `startStore`。吃掉的那份在結束當 tick 從 `cargo` 與 `trips.nectarReserved` 同時扣（B0 已有的 `store` 等待時吃身上花蜜路徑保留）。
- 蜂蜜預留改成每 tick 一本帳（第一次使用時建立），#3 與後面的決策共用。開始進食的那一 tick 不前進（各路徑都從下一 tick 開始計 15 tick）。
- **比較方案（不定版）** `spendAtStart: 1`：決定進食時就 `storage.spend`，扣不到就不開始；結束時一定回復。ledger 在開始那 tick 記帳。
- 速率與其他參數同 B0（第二節）。

### 7.2 tools（本 commit）

- `natural.js`：`economy.weakWork`（衰弱蜂時中做巢內工作／進食／閒置／其他的蜂時、衰弱時開始 `leave` 的次數 `weakLeaves`、進食前後 `job` 是否相同：`mealsKept`／中間有評估才變 `mealsChangedAtEval`／中間沒有評估卻變 `mealsChangedNoEval`）；`economy.supply`（花蜜入庫／被吃／回巢被吃每日量、逐時的外勤席位、在外、閒置、`forage.nectar` 計數、控制器 desired／granted／need、各 limit 小時數；掛鉤存在時另有白天每 tick「crew 限制」＝還有可派外勤蜂但配額已滿、「席位限制」＝配額還有但沒有可派外勤蜂、夜間另計；外勤席位蜂時的狀態占比：在外、卸貨中、滿倉等待、巢內睡、進食、閒置、累、衰弱閒置）。
- `ledger.js`：`spendAtStart` 的開始扣帳。花蜜「被吃」一項已在 B0（結束時 cargo −1）。
- `node --test`：369，367 過、2 略過、0 失敗（Node v22.23.5）。

### 7.3 不變性檢查（先做）

`b3h-plain`（無變體）22 起點 2 年的 `economy` 去掉新欄位後須與 B0 的 `out/b3-orig` 完全相同；`b0h-<候選>` 須與 B0 篩選對應檔完全相同。不同就停下查明，不往下跑。

### 7.4 問題一：供給面

- 量測：B-3（`b3h-plain`）、B0 12 候選（`b0h-*`）、本輪 8 候選（`p2-*`）× 22 起點 × 2 年，`economy.supply`。
- 診斷變體（不是候選）：`B4_CREW=uncap`、`x2`，套在 `b3h`、`p2-R050-j0`、`p2-R080-j0`，各 22 起點 2 年。對 legacy 的 E4a（同 B0 判讀）；`p2` 變體另跑 legacy＋等量蜜。
- 判讀（先定）：變體「有效」＝ 同一規則下，出生 ÷ legacy 中位數提高 ≥ 0.01（B-3 雜訊 env 寬度 0.006）**且**花蜜入庫／日中位數提高。有效時再看變體下的「席位限制」占比與 granted／desired／need：席位限制占比低 → 瓶頸主要是 fieldCrews 本身；席位限制占比高 → 控制器的席位（need 估計／滯後／最少停留）接著成為限制。B-3 自己的變體反應一起列，用來分辨是不是 B-4 才有的問題。結果照實寫，包括「供給面不是瓶頸」。

### 7.5 問題二：P＋#3＋#4

- 候選：R025-j0、R050-j0、R080-j0、DRAFT-j0；對照 R050-j8、R080-j8；為了看既有滅群：DRAFT-j8、DRAFT-j15。參數同 B0 `cands.txt`。
- 篩選：22 起點 2 年＋lowstore＋legacy＋等量蜜，B0 同一判讀（對 B-3、對 legacy、對 legacy＋等量蜜）。
- F1 3 日：8 候選＋2 個比較方案，看是否仍有蜂到 0。
- 壓力：R025-j0、R050-j0、R080-j0、DRAFT-j0、R080-j8、DRAFT-j8 × F1、F2、S7、S2024、S1、S42、S99 × {none、P1、P2、P3、P4、P5}，第 744 小時注入、之後 30 日。P5 ＝ P3（蜂蜜與未熟花蜜全清）＋全群 satiety 0，只記錄、不列判準。
  - 衰弱回到 0：30 日結束時衰弱數 0。
  - 蜂蜜回升：結束時蜂蜜 ≥ 20 或高於注入當時。
  - 不可恢復（同 B0 定義，可用數依 P 改）：衰弱數單調不降且結束時全群衰弱，或任一類「有指派但可用 0」連續 ≥ 24 小時。可用：外勤 ＝ 醒著、不累、不衰弱；內勤／保母 ＝ 醒著、不累（衰弱可以）。
- 複核：R050-j0、R080-j0 × 前 15 組擾動（同 B0）；DRAFT-j8 × 同 15 組（看 B0 的 5／15 滅群）。
- 結構檢查：`weakLeaves` 必須 0；`mealsChangedNoEval` 必須 0（進食不掉席位；完整席位守恆測試留 B1）；ledger 22 起點 × R025／R050／R080／DRAFT（j0）× 30 日 0 不符；fixture-a／b（第五節，fixture-b 為 B0 登記後追加）× 4 個 j0 候選：預約與重算每 tick 相同、房間不高估，並記回巢吃花蜜餐數（若仍 0 要說明）；E7b 反轉；壓力的卡死；效能資訊 bench（F1 48k：R050-j0、R080-j0、DRAFT-j0 對 `b3h`）。
- 衰弱的後果：衰弱蜂時、其中做巢內工作的蜂時、衰弱期間的外勤蜂數。

### 7.6 問題三：吃不到的餐

- 逐筆追蹤（`evidence2.cjs failmeals`）：`p2` R050-j0、R080-j0、DRAFT-j0 × 22 起點 × 1 年。蜂蜜餐開始時記錄庫存，結束時扣不到就分類，依序判定：
  - (c) 失敗當下庫存仍 ≥ 1（口徑問題）；
  - (b) 期間被保母取蜜、加工或造巢取走（記最大者）；
  - (a) 期間只有其他餐取蜜（進食者互相競爭）；
  - (d) 其他。
  各類占比與前 5 例（tick、蜂、開始／結束庫存、期間各用途量）。
- 比較方案 `spendAtStart`（R050-j0、R080-j0）：篩選＋legacy＋等量蜜、F1 3 日、壓力（R080-j0 × 7 起點 × {none、P2、P4}）、ledger（R080-j0 × 22 起點 × 30 日）。比較吃不到的餐、蜂蜜消耗、ledger 口徑、與 D-4-1 守恆相容性、E4a 與恢復性。只比較，不定版。

### 7.7 停止條件（指令）

- 任何一項需要改正式 `src/` 才能回答 → 停止回報。
- 原型出現新的卡死／不可恢復（P5 除外）→ 停止回報，不自行改規則再跑。
- 三個問題完成後停止；不選速率、不登記最終 E10／B1 門檻。

### 7.8 執行腳本（scratch，之後複製到證據資料夾）

`screen2.sh`、`cands2.txt`、`ev2.sh`、`evidence2.cjs`；SHA-256 前 12 碼：`mkproto2.cjs` `0668837b14cc`、`evidence2.cjs` `f2b3b5806c8c`、`screen2.sh` `5c869c15441c`、`ev2.sh` `8cb307043c98`、`cands2.txt` `15cc296266b1`。登記後若有追加或修改，報告逐項揭露。

## 八、B0b 結果摘要（2026-12-23，第七節登記之後新增；細節見 B-4 B0b 報告）

- 不變性（7.3）：`b3h`、`b0h` 加掛鉤後與 B0 逐檔相同。
- 問題一：2 年花蜜收入 ≈ B-3（0.95～1.00），F1 的增加只在開局。外勤閒置主要在雨天與夜間；夜間 55～59% 的 tick 被 fieldCrews 的夜間配額擋住，白天 4～5%。放寬（uncap／×2）有效：出生 ÷ legacy 中位 R050-j0 0.911 → 0.997／0.960、R080-j0 0.854 → 0.962／0.916，E4a 22 → 7／8、33 → 11／24；但 E8b 全部不過，B-3 自己也有同樣反應。放寬後控制器席位成為限制（granted = desired）；`forage.nectar` 對進食消耗幾乎沒有反應（假說，未驗證）。
- 問題二：P＋#3＋#4 解除 B0 的死鎖與滅群（P1～P4 231 組 0 件不可恢復；篩選、複核 0 滅群，DRAFT-j8 複核 5／15 → 0／15）；衰弱大幅變輕、衰弱開始外勤 0；F1 3 日只剩 DRAFT-j0 1 隻在進食中到 0。E4a 不變（11～40）。ledger 110／110 0 不符，回巢吃花蜜路徑實際被走到。
- 問題三：吃不到的餐 100% 是進食期間蜂蜜被其他用途取走，其中 99% 是保母取蜜；互搶、口徑、其他皆 0。開始扣蜜可讓它歸 0、守恆相容，但 E4a 略差。
- 登記後修改：`mealsChangedNoEval` 的同 tick 評估漏算（已修正、受影響兩組重跑）；外勤閒置分日夜雨（追加）。

## 九、B0c 新餓死規則原型驗證（2026-12-24 登記，任何 B0c 模擬之前）

依據：`18 GAME-039-B-4 B0c 指令`、任務單第三版（11）、裁決 14／16、小6 對 17 的確認。只改 scratch 原型與 `tools/sim` 量測；正式 `src/` 對 `c39871e` 維持 0 diff。B0／B0b 的「衰弱、P、#3、`seekJitter`、結束扣蜜」全部不在 B0c 原型內。

### 9.1 原型（scratch，`mkproto3.cjs` SHA-256 `2edc47b92030…`，疊在 `mkproto2.cjs` 的 H 掛鉤之上）
- worktree `p3` = `803ce2f` ＋ H ＋ C。`src/` 差異：colony.js +132／−8、colony-params.js +8、save.js +9（含量測掛鉤與存檔白名單）。
- 下降：事件 `(tick+id) % decayTicks === 0`；清醒每事件 −1；`phase === "sleep"`（含外勤睡眠）只在 `⌊(tick+id)/decayTicks⌋ % sleepDecayEvery === 0` 時 −1（`sleepDecayEvery` 3 = ×1/3；1 = Q1 的 ×1 對照）；最低 0。在 `updateStamina` 之後、建工作池之前。
- 進食：`rest`（`elapsed ≥ 0`）且 satiety < `seekBelow`（30，無偏移）→ 建池時 `storage.spend(honeyPerMeal)`；成功才開始 `eat`（`eatTicks` 15，原地），扣不到就照常閒置（記 `noHoneyRestTicks`）。結束時 `satiety = min(max, satiety + restorePerMeal)`，satiety > 0 即刪 `zeroSince`。睡眠中不進食、沒有睡前先吃。吃巢內蜂蜜**不改** `trips.room`、`nectarReserved`、`pollenView`（與 B-3 加工扣蜜相同；任務單 3.3 收窄）。`eat` 不占外勤席位（不計 committed），控制器 `busy` 視為工作中；`colony-jobs.js` 不動。
- #4（`eatCargo`，預設 0）：花蜜蜂回巢（`deliverCargo`）且飢餓 → 身上花蜜 −1（開始即扣），只把本 tick 計畫的 `trips.nectarReserved` −1（雨天沒有計畫，不扣），在入口吃，結束後剩貨照一般到巢卸貨；計畫把進食蜂身上的貨計入預約。
- 餓死：satiety 為 0 且 `tick ≥ transitionGraceUntil` 時記 `zeroSince = tick`（寬限內不啟動計時；寬限結束仍為 0 者從寬限結束起算）。`tick − zeroSince ≥ starveDeathTicks`（3,600）、不在進食中、已過寬限 → 在 `expireWorkers`（老死同一條移除路徑，先判老死）移除，`record` 一筆「一隻工蜂餓死了。」、`mealLog.starved`、身上花蜜記 `starvedCargo`，呼叫 `__b4death` 掛鉤。`starveObserve` 1 = 觀察模式（不死，只記錄）。
- satiety=0 不影響任何工作。轉換初值 `max − hash(id) % initSpread`（30）。
- 存檔白名單（scratch save.js）：satiety 整數 0～max；`zeroSince` 只在 satiety 0、整數 0～tick；`phase eat` ⇔ 有 `eat`（from honey／cargo、resume rest／deliver、ticks ≥ 1、started ≤ tick、elapsed < ticks、resume rest 時無貨）。

### 9.2 候選（`cands3.txt` `cd531d48984e…`）
沿用 B0 的設定、j0、無 `seekJitter`：R025 `decayTicks` 69／R050 34／R080 21（`restorePerMeal` 70）、DRAFT 15（100）。對照：R050-s1（睡眠 ×1）；R050-c4、R080-c4（#4 開）；R050／R080／DRAFT-obs（觀察模式）。名目餐數不作比較，一律報實測。

### 9.3 tools（本 commit，`patch-tools-b0c.cjs` `6c98228e8976…`）
- `natural.js`：`economy.starve`＝餓死數、餓死日、睡眠占比（全群 bee-tick）、最長連續睡眠、最長「清醒且自上一餐後未進食」、最長兩餐間隔、satiety=0 次數與每段長度（以 meal 或餓死結束；直方圖 <300／600／1,200／2,400／3,600／≥3,600 tick；中位／p90／p99／最大）、未結束段（期末仍為 0 或老死）、`noHoneyRestTicks`、回巢吃花蜜餐數。
- `ledger.js`：開始即扣的一餐扣 `honeyPerMeal`，#4 扣 1 花蜜；死亡蜂身上的貨另計 `stats.deathLoss`（原本就是合法 −Q）。

### 9.4 問題與執行（`evidence3.cjs` `68c9ba36df1c…`；`screen3.sh` `b9959c2eb47b…`；`ev3.sh` `4f919eb7eb34…`）
- 不變性：`p3` 的 legacy 22 起點 × 2 年與 B-3 原始 legacy 逐檔相同。
- Q1：四速率與 R050-s1 的 22 × 2 年 `economy.starve`／`satiety`；F1 3 日。
- Q2：四速率 22 × 2 年（gate-b1 baseline＋legacy、lowstore、legacy＋等量蜜），以 `b4judge.cjs judge` 對 B-3 雜訊分佈判讀（E4a 照記、不判）；F1 3 日。餓死人口損失（＝餓死數；並以觀察模式同速率的人口差對照）與資源成本（＝進食消耗；legacy＋等量蜜）分開報告。
- Q3：起點 F1、F2、S7、S2024、S1、S42、S99；第 744 小時注入 P1～P5（P5 = P3＋全群 satiety 0，只記錄）與 none，再 30 日；四速率＋#4 開（P1～P5）＋觀察模式（P1～P4）。報餓死數、滅群、蜂蜜恢復時間（注入後第一個 honey ≥ min(注入前蜂蜜, 100) 的小時）、人口與蜂蜜逐時曲線、最後一次餓死的日、期末 satiety=0 數。
- Q4：`death`：18 種狀態（帶花蜜／花粉回巢、出巢、採集、離巢、外勤睡眠〔S2024 一隻採集蜂體力設 1 使其外勤入睡〕、巢內睡眠、卸貨走路、持有格位預約、卸貨等待〔F2 滿庫＋一隻合成等待蜂〕、水的 unload／receive、保母搬運（取蜜前／後）、搧風、加工、閒置、進食中）。每種從同一時刻做雙胞胎：A 老死、B 餓死（同一隻、同 satiety 0 與 `zeroSince`）。要求：B 被移除（進食中則不死、餐後清除計時）、掛鉤與日誌各 1 次、B 與 A 在該 tick 與 1 日後（日誌除外）逐位元相同、不在控制器名單、存檔合法、ledger 0 不符、每 tick 預約＝重算、`trips.room` 不超過實際。`fixture`：B0b fixture-a／b（滿庫＋全群飢餓，等待蜂 0／12）× R050、R080 #4 關／開，3 日 ledger＋預約＋room＋`pollenView` 檢查（D-4-9 #4 開始即扣）。
- Q5：`det`：R080、DRAFT、R080-c4 × F1、S7；第 744 小時起 3,000 tick：(a) 餓死情境（P3＋全群 satiety 0、`zeroSince = tick − 3,000`），(b) 一般情境；`advance(N)`、N×`advance(1)`、`advanceElapsed` 分段、3 組亂數分段、存→讀→繼續（5 個存點，每點 `validNaturalState`）逐位元相同，死亡 (tick, id) 序列相同；白名單 10 個壞例全拒、3 個好例接受。
- Q6：R050、R080 #4 開／關：22 × 2 年、F1、壓力、ledger、fixture、bench、原型行數差。判準照指令：預設傾向移除；只有明確、實際、值得複雜度的效益才建議保留；不得因「沒傷害」保留，不得依賴它過任何 Gate。
- Q7：觀察模式 R050／R080／DRAFT：22 × 2 年＋壓力 P1～P4；報每段連續 0 的長度分布（含未被判死者）。
- E1：四速率＋#4 開 × 22 起點 × 30 日 ledger；有死亡的 ledger：R080、DRAFT × 7 起點 × P3／P5、R080-c4 × 7 × P5，注入後 10 日。
- bench：最後在空機做（R050、R080、DRAFT、R050-c4、R080-c4 對 `b3h`，各兩輪 5 次）。
- 複核（15 組自身擾動）：B0c 不做（指令未要求；不選速率）。

### 9.5 執行順序與停止（`master3.sh` `6c3923d227a6…`；`gate3.cjs` `4359c5b8aea1…`）
1. 不變性、Q4 death、四速率與 #4 開的 22 × 2 年、F1 → `gate3 phase1`：death 任何不一致、或候選（含 #4 開）正常起點 22 × 2 年／F1 3 日有任何餓死或滅群 → **停止**，不跑後續、不改規則。
2. 壓力 → `gate3 phase2`：P1～P4（候選與 #4 開）任何滅群 → **停止**。P5 與觀察模式只記錄。
3. 睡眠 ×1 對照、觀察模式、fixture、det、ledger、有死亡的 ledger → `gate3 phase3`（報告；任何帳目／預約／快取不一致照指令停止回報）。
4. 需要改正式 `src/` 才能回答 → 停止回報。答完 Q1～Q7 即停，不選速率、不訂 E10／B1 門檻、不進 B1。

### 9.6 登記前的開發
寫原型時在 `p3` 跑過 F1 45 日、death／det／fixture／S42 P5 各一次（確認程式可跑、補齊 death 的取樣狀態），不作證據；正式證據全部在本 commit 之後由 `master3.sh` 重跑。

### 9.7 B1-A：P0 原型等價與早期 bench（2026-12-24 登記，P0 與 bench 執行之前；21 號指令三 B1-A）

- 範圍：只做 B1-A（實作、單元測試、P0、早期 bench）；B1-B 未授權。正式 `src/` 只改 `colony.js`、`colony-params.js`、`save.js`；tools 只改 `ledger.js`（B1 的 `eat` 物件 `{ ticks, started }` 視為開始即扣）。
- B1 實作 = B0c 原型 `p3` 去掉下列項目：量測掛鉤（`globalThis.__b4*`）、B0b `B4_CREW`、`mealLog` 計數、#4（`eatCargo` 與 `deliverCargo` 分支、進食蜂身上的貨的預約）、觀察模式（`starveObserve`）、睡眠倍數開關（`sleepDecayEvery`，固定 ×1/3）。另外 `starveDeathTicks` 改成 `starveDeathDays`（3）× `ticksPerDay`（等於 3,600）。`eat` 物件只留 `{ ticks, started }`：#4 關閉時，`p3` 的 `from`／`resume`／`paid` 固定為 `"honey"`／`"rest"`／`true`。
- **P0**：
  - 重建 `p3`：`git worktree add --detach p3 803ce2f` → `node mkproto2.cjs p3 H` → `node mkproto3.cjs p3` → `node patch-tools-b0c.cjs p3`。重建後的 `src` diff 與 B0c 證據 `p3-src.diff` 已用 `cmp` 確認相同；tools 去掉換行差異後也相同。
  - 跑法：B1（預設參數即 R025）對 `p3`（`{"decayTicks":69,"restorePerMeal":70}`）。22 起點（F1、F2、20 合成）× 2 年。從 `N.gradeA` 到 `upgradeToNatural`，之後逐 tick `advance(1)`。
  - 比對方式：每 tick 取正規化狀態 = `JSON.stringify(state)`，其中 `bee.eat` 寫成 `{ ticks, started }`，其他欄位都不排除。每個遊戲小時對該小時 50 個 tick 的正規化狀態取一個 SHA-256，另比對轉換時與結束時的完整狀態。
  - 判準：**22／22 每小時的摘要全部相同才算通過。** 有任何差異就重跑分歧的那一小時，逐 tick 找出最早分歧的 tick、頂層欄位與蜂欄位，查原因後停止回報。**不以 TECH-034 雜訊豁免，不自行判定可接受。**
  - 腳本：`p0.cjs` `3336321a674f…`、`p0.sh` `78599862f9bf…`、`p0cmp.cjs` `8f9d5e2e0bd2…`。
- **早期 bench**：
  - 條件：空機（開跑前取樣 CPU 與 node 行程數）、同機、Node v22.23.5，兩輪各 5 次。
  - `bench-b4.cjs` `0ae52d73ae14…`：沿用 B-3 `bench-b1.cjs` 的方法，每輪三側（B-3 `c39871e`、B-1 `ba5a107`、B-4）同輪配對、輪流先後；F1／F2 × 12k／48k。
  - `tools/sim/bench-natural.js 5`：離線 F1 48k、natural ÷ legacy、評估時間。
  - `tools/sim/bench-legacy.js <c06dede> 5`。
  - 執行腳本：`bench1a.sh` `3b08b9d10a99…`。
  - 判準（任務單 E12）：B-4 ÷ B-3 ≤ ×1.10（資訊線 ×1.05）；B-4 ÷ B-1 ≤ ×1.25；legacy ÷ `c06dede` ≤ ×1.03；離線 F1 48k ≤ 5 s。natural ÷ legacy 與評估 100 µs 只作資訊（L14）。**兩輪中任一案例的配對中位數 > ×1.10，即停止回報，不做優化。**
- **`node --test`**：
  - 預期 22 項 B-1 natural golden（雜湊表）因規則改變而不符。依 E14 程序重建屬 B1-B，B1-A 不重建、不改表，照實列出。
  - 其餘 347 項須 345 過、2 略過（B0c 基線 369 項，367 過、2 略過），新增的 B-4 測試全過。
  - 除 natural golden 外，任何既有測試失敗都算退步。
- 登記前的開發：寫 B-4 單元測試時在 B1 跑過多次；`p0.cjs` 用 F1 48 小時冒煙一次（兩側相同），不作證據。

### 9.8 B1-A2：效能補驗（2026-12-24 登記，任何 B1-A2 量測之前；22 號指令）

本節登記方法與判準，數字照 22 號指令，**不因結果調整**。事後若改任何一項，在第十二節以「登記後修改」揭露並寫明原因。腳本放在 scratch 的 `b1/a2/`，交付時複製到 `039-B-4施工證據/B1-A2/`。SHA-256 前 12 碼：

| 腳本 | 雜湊 |
|---|---|
| `p0probe.cjs` | `5dc8972517c7` |
| `p0probe.sh` | `03875e3c40ce` |
| `mkvar.cjs` | `69dd2751f241` |
| `mkvar.sh` | `f529142ea06f` |
| `load-a2.cjs` | `98afbecbe39a` |
| `micro-a2.cjs` | `baed4fbc9643` |
| `prof-a2.sh` | `1aa57d00044f` |
| `profsum.cjs` | `63144b2f81c6` |
| `bench-a2.cjs` | `c501f79e5658` |
| `bench9.cjs` | `30c04330ed79` |
| `idle.sh` | `82385231b554` |
| `step2.sh` | `991fecfd3df9` |
| `step3.sh` | `8a6534b2ce18` |

`p0.cjs`、`p0.sh`、`p0cmp.cjs`、`bench-b4.cjs`、`bench1a.sh` 沿用 9.7 的版本，`p0.sh` 為修正後的 `20f72f58466f`。所有量測都在同一台機器、Node v22.23.5 上進行；每段量測前用 `idle.sh` 記錄 CPU 與 node 行程數。

**步驟 1（P0 涵蓋範圍）**
- 用文字回答 `p0.cjs` 屬於哪一種：(a) 每小時一個 SHA-256，涵蓋該小時 50 個 tick 的正規化狀態；或 (b) 只取小時末快照。
- 若是 (a)，附反例。`p0probe.sh` 以 `-r p0probe.cjs` 預載方式，跑**未修改的** `p0.cjs` F1 6 小時三次：
  - 原樣跑一次。
  - `field`：第 125 次呼叫後把 `bees[0].satiety` 改一個 tick，下一次呼叫前還原，模擬本身不受影響。
  - `key`：第 125 次呼叫後加一個頂層鍵，在該小時最後一次呼叫前移除。
- 判定為 (a) 的條件，以下三項都要成立：
  - 只有第 2 小時的摘要不同。
  - 小時末快照的雜湊全部相同。
  - 最終狀態相同。
- 若不是 (a)，或無法證明是 (a)：改為逐 tick 滾動雜湊，兩側同法，在 `9df5d5d` 上重跑 22 起點 × 2 年，必須 22／22 相同，否則停止回報。
- 之後的 P0 一律用逐 tick 涵蓋的版本。

**步驟 2（成本歸因；scratch，不動分支上的 `src/`）**

變體（`mkvar.cjs`）以 `9df5d5d` 為底，各自建一個 detached worktree，只改 `src/colony.js`，規則不必正確：

| 變體 | 內容 |
|---|---|
| V0 | 分支本身（`9df5d5d`） |
| V1 | 拿掉 `decaySatiety(state)` 這次呼叫 |
| V2 | `expireWorkers` 換回 `c39871e` 的原文 |
| V3 | 拿掉三處：休息蜂的飢餓門檻與扣蜜、`stepEat` 分支、`startEat` 分支 |
| V4 | V1＋V2＋V3 |
| B3 | `w-b3` = `c39871e` |
| V0m | V0 加上一個只供微型量測的內部函式把手，不參與計時 |

- **計時**（`bench-a2.cjs`）：
  - 案例：F1 12k、F2 12k、F1 48k。
  - 9 輪；每輪每側每案例跑 5 次。每次重複的側序由 mulberry32 洗牌決定，種子為 20261224 + 序號。
  - 跑法與 `bench-b4.cjs` 相同：子行程，另一份副本暖機 2,000 tick。
  - 報表：每輪各側的中位 ms、每輪配對比值 ÷ B3 的中位；9 輪中位數與四分位距（排序後第 [2]、[6] 個）。
- **負載對照**（`load-a2.cjs`）：每側、每案例，從與計時副本相同的起點逐 tick 跑，記錄以下各項，並報「每蜂 tick 耗時」= 9 輪中位 ms ÷ 累積蜂 tick：
  - 結束時蜂口。
  - 累積蜂 tick：Σ 每 tick 之後的蜂數。
  - 出勤趟數：進入 `outbound` 的次數。
  - 進食次數：進入 `eat` 的次數。
  - 加工次數：進入 `process` 的次數。
  - 結束時蜂蜜、新鮮花蜜（`storage.summary`）與蜂糧。
  - **負載已對齊**的定義：累積蜂 tick、出勤、進食、加工四項，與 V0 的差都 ≤ 2%。進食次數若兩邊都是 0，視為相同。
- **固定工作量方法（兩種都做）**：
  - (a) `node --cpu-prof`（取樣間隔 100 µs），在 V0 的 F1 12k、F2 12k 上跑，含暖機。`profsum.cjs` 統計 `colony.js` 的 `advance` 底下各函式的自身時間及其占 `advance` 的比例。被 V8 內聯的函式會算進呼叫它的函式，所以這些數字是下限。
  - (b) `micro-a2.cjs`（V0m）。狀態取 F1、F2 計時起點 +600 tick；若當 tick 有蜂到壽，逐 tick 往後移（最多 50）。每區塊 ≥ 250 ms，9 區塊、成對交替，取每次呼叫的中位 ns。三個量：
    - `decaySatiety` 輪流在一整個下降週期（69 個 tick）上呼叫，每次呼叫後還原 satiety；量值為減去「只還原」的迴圈。
    - `expireWorkers`（V0）減 `expireWorkersB3`。
    - 休息蜂的飢餓門檻：有條件減無條件。
- **占比（判準）**：
  - 分母 D：「B3 → V0 差」每 tick 的耗時。主值為負載調整後的 D_adj =（V0 ms ÷ V0 蜂 tick − B3 ms ÷ B3 蜂 tick）× V0 蜂 tick ÷ tick 數。未調整的 D 一併列出。
  - 各成分占比 = (b) 每 tick 成本 ÷ D_adj。每 tick 成本：`decaySatiety` 取每次呼叫的成本；`expireWorkers` 取 V0 − B3 的差；門檻取差 × 1。
  - 變體時間差只有在該變體負載已對齊時才計入占比；未對齊的只列出、不用於歸因。(a) 只作佐證。
  - **主要成本確認**：在 F1 12k 與 F2 12k 上，(b) 的 `decaySatiety` 與 `expireWorkers` 合計占比都 ≥ 60%，或以負載已對齊的變體資料計算 ≥ 60%。不成立時，列出其他來源（profile 前列、負載差異）。
  - 回報步驟 2 後繼續；步驟 4 只能動被確認的成分。

**步驟 3（legacy 重測；`bench9.cjs legacy`、`step3.sh`）**
- 比較：legacy（rulesVersion 1）的 `9df5d5d` ÷ `c06dede`（`w-c06`）。
- 跑法與 `tools/sim/bench-legacy.js` 的單次程式相同；案例 F1 12k、F1 48k、F2 12k、F2 48k。
- **9 輪**；每輪每側每案例 5 次。第 r 輪第 k 次，(5r + k) 為偶數時 base 先跑。
- 輪值 = 5 次配對比值的中位。
- **判定**：新增九輪輪值的中位數，每個案例 ≤ ×1.03 為過。另列九輪全部輪值與最大、最小值。
- 原始兩輪（B1-A：第 1 輪 ×1.008／×1.013／×1.038／×1.028，第 2 輪 ×1.003～×1.014）分開列表，只作對照，不併入、不用來推翻或支持判定。
- 中位數 ≤ ×1.03 但單輪 > ×1.03：判過，並標「未確認的波動」。除非有 V2／(a)／(b) 的證據，不得稱為雜訊。
- 中位數 > ×1.03：視為真實差異，交給 V2 歸因（`lives()`）處理；處理後仍不過 → 停止。
- 若步驟 4 有改碼，在步驟 5 對最終版本重做九輪，不沿用。

**步驟 4（最小範圍調整）**
- **允許**：
  - 把每 tick 的下降與 `zeroSince` 檢查併入既有的蜂迴圈。
  - 把 `lives()` 閉包提到迴圈外或改為內聯，不再每 tick 配置。
  - 避免重複計算 `(tick+id) % decayTicks`、`⌊(tick+id)/decayTicks⌋ % 3`、`satP`／`satOf` 的查表。
  - 把門檻改成等價且較便宜的寫法。
  - 以上全部以「結果逐位元相同」為前提。
- **禁止**：
  - 改產品規則、參數值、事件 tick，或同 tick 內會影響結果的執行順序。
  - 動 `colony-jobs.js`、`hive-storage.js`、Q 模型、`nursery.js`、顯示層。
  - 新增需要存檔欄位的快取。
  - 放寬 Gate、加特例、犧牲確定性。
  - `src/` 淨增超過 260 行。
- 只能動步驟 2 確認的成分。
- 最多 2 輪，每輪 = 改碼＋P0 快速自檢（F1、F2、S7 各 30 日，逐 tick 版，對 `p3`）＋步驟 5 的 bench。
- 每輪單獨 commit，訊息寫明成分與預期收益。

**步驟 5（重驗；有改碼才全做，沒改碼只補步驟 3 與第 4 點）**
1. P0 完整重跑（`p0.sh`，逐 tick 版，22 起點 × 2 年，對 `p3`），必須 22／22 相同。有差異 → 停止，報最早分歧的 tick、欄位與原因，不以雜訊豁免。
2. `tests/game-039-b4.test.cjs` 10 項全過。`node --test` 的失敗必須正好是 B1-A 那 22 項 natural golden，以名稱比對 `node-test-b1a.out`。
3. E12 沿用 `bench1a.sh` 的方法（輸出改到 `a2/e12/`）：兩輪、各 5 次、三側配對輪換。四個案例 × 兩輪全部要過，不挑輪：
   - B-4 ÷ B-3 ≤ ×1.10（資訊線 ×1.05）。
   - B-4 ÷ B-1 ≤ ×1.25。
   - 離線 F1 48k ≤ 5 s。
   - legacy 以步驟 3 的九輪判定，有改碼則用最終版本重量。
4. `bench9.cjs natural`：B-3（`w-b3`）對最終版本，F1 12k、F2 12k，9 輪；判定為 9 輪中位數 ≤ ×1.10。不論有沒有改碼都要做。

**停止條件**：
1. 步驟 1 或步驟 5 的 P0 有差異。
2. 主要成本不在全蜂迴圈／`lives()`，且無從做最小調整 → 回報歸因，不硬改。
3. 2 輪調整後 E12（含第 4 點）仍不過。
4. `src/` 淨增超過 260 行，或需要動 `colony-jobs.js`、`hive-storage.js`、`nursery.js`、顯示層、saveVersion。
5. 出現 22 項 golden 以外的新失敗。
6. 必須修改登記的判準。

### 9.9 B1-B：正式驗收（2026-12-25 登記，任何 B1-B 執行之前；23 號指令、11 號第四版）

本節登記驗收方法，數字照 11 號第四版與 23 號，**不因結果調整**；事後若修改，在結果節以「登記後修改」揭露。

**基本條件**
- `src/` 凍結：`src/` 對 `9df5d5d` 必須 0 diff。需要動 `src/` → 停止回報。
- 本 commit 修改了 `tools/sim/natural.js`（SHA-256 `c52bcc7600c6`），由 `patch-natural.cjs` 產生。改動只在量測：B0c 的餐數與餓死數靠原型掛鉤（`colony.mealLog`、`__b4death`）取得，`src/` 沒有這些掛鉤，原寫法會一律記成 0。新寫法直接從蜂的狀態判斷：
  - 一餐：蜂進入 `eat` 且 `eat.started` 等於當 tick，一餐記 `honeyPerMeal`。
  - 一隻餓死：該 tick 從 `state.bees` 消失，且有 `zeroSince`、未到壽命（老死優先，與 `expireWorkers` 相同）。
  - 原型掛鉤存在時仍優先使用掛鉤。
- 腳本在 scratch 的 `b1b/`，交付時複製到 `039-B-4施工證據/B1-B/`。
- 執行順序：`master.sh` 依序跑 s1 → s2 → s3 → s5 → s4。步驟 1 有任何 golden 無法追溯，就在 s1 之後停止。
- 環境：Node v22.23.5；R025 即 `src/` 的預設值，不用 `SIM_SATIETY`。

腳本雜湊（SHA-256 前 12 碼）：

| 腳本 | 雜湊 |
|---|---|
| `patch-natural.cjs` | `7c071624c6ee` |
| `golden-trace.cjs` | `b57500ff238b` |
| `write-golden.cjs` | `390a93afb697` |
| `ev.cjs` | `50ea359e28ed` |
| `lsdrain.cjs` | `30526fbca243` |
| `e7judge.cjs` | `343cf414e367` |
| `master.sh` | `984bf8af996f` |
| `s1-golden.sh` | `9c73f4907630` |
| `s2-screen.sh` | `2f54904036f8` |
| `s3-review.sh` | `c60604b5cc94` |
| `s4-matrix.sh` | `2e66ad260b5f` |
| `s5-ev.sh` | `85f3efea6ded` |

另沿用 B0c 的 `b4judge.cjs`、`noise-list.json`、`borderline-fixed.json`（S425 出生）、`out/b3-orig`（B-3 原始跑），以及 `b3h`（legacy＋等量蜜）。

**步驟 1｜E14 natural golden（s1）**

`golden-trace.cjs` 對 22 起點，各從同一起點、同時以 B-3 natural（`w-b3` = `c39871e`）與 B-4 natural 逐 tick 前進 48,000 tick，記錄：
1. 轉換當下哪些頂層欄位、哪些蜂欄位不同。
2. 第一次 satiety 下降的 tick。
3. 第一餐的 tick；第一隻餓死的 tick（預期沒有）。
4. 把蜂的 `satiety`、`zeroSince`、`eat` 投影掉之後，各頂層欄位第一次不同的 tick（每 tick 比，不抽樣），以及第一隻不同的蜂與欄位。
5. 不受影響欄位（tick、天氣、晝夜、speed、pendingMs）每 tick 是否相同。

**可追溯**的定義，以下三項都要成立：
- 轉換當下只差 `bees[].satiety`（`initSpread` 初值）。
- 不受影響欄位每 tick 相同。
- 投影後的第一個差異不早於第一餐。

依 23 號，可追溯的規則依序是初值 → 基礎代謝下降（含睡眠 ×1/3）→ 進食 → 餓死。有任何一項不可追溯 → 停止回報。

其後：
- `golden-natural.js compare 48000`：對 legacy 的不受影響欄位 0 分歧。
- 兩次獨立產表（full、projected），`cmp` 相同。
- `write-golden.cjs` 寫入 `tests/game-039-natural-golden.test.cjs` 並加註，B-3 的雜湊留在 git。
- `node --test`：預期 379 項中 377 過、2 略過；實際數字以實測為準。

**步驟 2｜篩選與複核（s2、s3；TECH-034）**
- 篩選：分支的 baseline＋legacy，22 起點 × 2 年（`gate-b1 --only baseline,legacy`），另跑 lowstore。
- legacy 不受影響：分支的 legacy 跑逐檔與 `b3-orig` 比對，必須 22／22 相同。
- legacy＋等量蜜：`b3h`，`SIM_DRAIN_FROM`。
- 判定：`b4judge.cjs judge`，對照 B-3 的 N=20 雜訊分佈。
- 複核：`noise-list.json` 前 15 組自身擾動（`SIM_NOISE`），`b4judge.cjs review`，每組另做 judge。

**判準（11 號第四版）**

| 項 | 判準 |
|---|---|
| **E4** | E4a 照實記 FAIL（L22）；邊界名單固定為 S425 出生，不擴張 |
| | 停止條件 4：E4a 出現邊界名單以外的**新型**失敗，即項目不是出生或年末人口、或出現滅群 |
| | E4b、E7b、E8b 必須過（篩選），複核同列 |
| | **防退化**：對 legacy＋等量蜜的硬失敗 ≤ 2，且失敗起點必須是 B0c `c-R025`（`out3/c-R025/judge.json`）出現過的起點 |
| | 餓死造成的人口損失（`economy.starve.starved`）與資源成本分開報告 |
| **E8** | E8b 過，且不比 B0c R025 差：`lwMean` 不高於 R025 × 1.02、逐起點超過 B-3 ×1.10 的數量不多於 R025 |
| **E9** | F1 3 日 0 餓死、0 隻 satiety 到 0（`ev.cjs f1`） |
| | E14a／b／c 對 `ba5a107`（lowstore judge）必須過 |
| | 對 B-3：只列 F1 2y、F2 2y、7 起點合計的倍率（B-4 ÷ B-3），不設硬判準 |
| | 每個高於 B-3 原判準（×1.5／×1.2）的項目，另列「legacy＋等量蜜 ÷ legacy」（`lsdrain.cjs`，定義與 lowstore 相同）。兩者都 > 1 為「同方向」；大者 ÷ 小者 ≤ 2 為「同量級」；照實列出 |
| | **首輪倍率不凍結**，交小6 審查 |
| **E10** | S1、S2 只報告；S2 若正常起點出現 satiety=0 的蜂時，列為「原因待查」 |
| | S3：每蜂每日餐數 ∈ [0.20, 0.26]，22 起點都要在內 |
| | S4：黎明同小時進食開始的最大值 ≤ 14 |
| | S5：進食占蜂時 ≤ 0.5% |
| | S6（硬）：0 滅群、E1 守恆 0 不符、無 NaN／負值 |
| | S3～S5 超標：先查原因再報告，不調門檻 |
| **E15(1)** | 22 起點 × 2 年 baseline：餓死 0（硬）、0 滅群 |
| **E15(6)** | 最長連續睡眠 ≤ 600 tick；最長清醒未進食只報告 |

**步驟 3｜E7 控制器 Gate 矩陣（s4）**
- 分支跑完整 `gate-b1` 矩陣，B-3（`c39871e`）同機重跑作對照。
- `e7judge.cjs` 套用 B-3 第二 checkpoint 的接受規則（j19，b3-design 15.1～15.2）。已接受的是：
  - B-2 最終 Gate 的失敗。
  - 單日反轉類「5 (1 days)」，限 F2、S2024、S42、S4096。
  - 全部 low-water（L12）。
  - L6 nurse-burst F1。
  - 持續類情境只允許 indoor-bread F2 甲2a 與 forage-pollen S1 第5日撥給，且不得有供給、帳目或其他失敗。
- 其他任何失敗都算新失敗 → 停止回報。對照組的差異只列出。

**步驟 4｜E1、E15 壓力、E11（s5）**
- **E1**：22 起點 × 速率 0／¼／1／2（蜂糧測試消耗器）× 30 日，以 `ledger.check` 逐 tick 比對。判準：0 不符；結束狀態無 NaN／負值。
- **E1（有死亡）**：7 起點 × P3／P5，第 744 小時注入後 10 日，同樣以 ledger 比對，記錄 `deathLoss`。
- **E15(3)(4) 壓力**：P1～P5 與 none × 7 起點（F1、F2、S7、S2024、S1、S42、S99），第 744 小時注入（B0c 的注入法，P2 = 全群設為 `seekBelow`），之後 30 日。判準：
  - 0 全群滅絕（硬）。
  - P1～P4 餓死 0（硬）。
  - P5 的餓死數與恢復時間只報告。
  - 注入後 120 小時（6,000 tick）內，蜂蜜回到 `min(注入前蜂蜜, 100)`。
  - S42 P5 用逐小時資料核對文字。
- **E11**：`rates-natural.js`，30 日，資訊項。

**其餘項目**

| 項 | 做法 |
|---|---|
| E2 | 由 `node --test` 中既有的 E2 測試判定 |
| E3 | 由 `node --test` 中既有的 E3 測試判定；餓死計時單元已在 B-4 的 10 項測試內 |
| E5、E6 | B-4 單元測試，雙胞胎、席位、確定性、白名單，隨 `node --test` 重跑 |
| E6 | 另以 E1（有死亡）的帳目佐證 |
| E12 | 依 23 號第三節：`src/` 0 diff，不重量，引用 B1-A／A2 數據。F1 12k、F2 12k 記為「FAIL（已知限制 L23，例外接受）」 |
| E13 | 紅線檔案（顯示層、`nursery.js`、`colony-jobs.js`、`hive-storage.js`）對 `c39871e` 0 diff；`src/` 對 `9df5d5d` 0 diff；`node --test` 不退步 |

**停止條件**：23 號第五節 1～7。

**登記前的開發（不是證據）**：
- F1 72 小時冒煙一次（13 餐、0 餓死）。
- 合成餓死檢查一次：F1，寬限縮短、清空蜂蜜，一半蜂 `zeroSince` = tick − 3,590。結果 27 隻被記為餓死，與設定一致。
- `lsdrain` 第一版在 legacy 下因 lowstore 需要控制器列而失敗，已改寫成只計算兩個 E14 量（定義照抄 lowstore）。

### 9.10 B1-B2：診斷補驗（2026-12-25 登記，任何 B1-B2 執行之前；24 號指令與小6 補充七點）

本節登記 B1-B2 的方法與判準，數字照 24 號，**不因結果調整**；事後修改在結果節以「登記後修改」揭露。

**本輪的性質**
- 只做診斷，不修復，不下「已接受」結論，裁決交小6／Owner。
- `src/` 對 `9df5d5d` 必須 0 diff。
- 診斷變體只放 scratch worktree，不提交。
- 不改 `colony-jobs.js`、參數與門檻，不放寬任何 Gate。

**10.0 登記後修改（D-B1B-1，小6 已裁決接受）**

9.9 的可追溯定義：轉換當下只差 `bees[].satiety`，不受影響欄位每 tick 相同，且投影後第一個差異不早於第一餐。這個定義過窄，17 個 1 隻蜂、全程無蜜的合成起點沒有任何一餐，因此不符。9.9 原文保留不改。

**新定義**：第一分歧必須落在下列已授權規則之一，而且不受影響欄位每 tick 相同。

| 規則 | 判定 |
|---|---|
| (i) 轉換時 satiety 初值（`initSpread`） | 轉換當下只差 `bees[].satiety` |
| (ii) 基礎代謝下降（含睡眠 ×1/3） | 只有 satiety 變動，投影後沒有差異 |
| (iii) 進食 | 投影後第一個差異就在第一餐那一 tick，該蜂 rest → eat |
| (iv) 寬限期與 `zeroSince` | 寬限結束才開始記 `zeroSince` |
| (v) 餓死 | 投影後第一個差異是一隻蜂移除：沒有任何一餐、非老死，時點 = 寬限結束 + 3,600 tick（推得 `zeroSince` = 寬限結束） |

- 判定程式：`golden-check.cjs`。只讀 B1-B 原有證據（`golden/trace`、`golden/why.jsonl`），不重跑、不覆蓋。
- 任何一起點不可追溯 → 停止條件 5。

**10.1 步驟 1｜golden**
1. `golden-check.cjs` 全部可追溯，才用 `write-golden2.cjs` 寫入 B1-B 已產出、兩次 `cmp` 相同的表（`b1b/golden/full-1.json`、`proj-1.json`），並更新測試檔的註記。
2. `node --test`：預期 379 項中 377 過、2 略過、0 失敗；golden 以外出現失敗 → 停止條件 3。
3. 報告另立一節「17 個合成起點的死亡」（D-B1B-2）。

**10.2 步驟 2｜E4b**

文件更正：在 b4-design 第十節旁加一行更正。B0c R025 的 `judge.json` 本來就是 E4b 未過。

**10.3 步驟 3｜E7 診斷**

診斷項目：
- `ne-S99`：nurse-emergency S99
- `fp-S1`：forage-pollen S1 甲1
- `rx2-F2`：ripen-x2 F2
- `ovl-S7`：overload S7 保母反轉
- `ovl-S1`：overload S1 外勤反轉
- `ovl-S99`：overload S99 全程超席
- E7b d200 的三個起點：`bl-S99`、`bl-S424242`、`bl-S999999`（baseline 外勤反轉）

**比較的五側**

| 側 | 內容 |
|---|---|
| b3 | `w-b3` = `c39871e` |
| b4 | 分支，`src` = `9df5d5d` |
| c1 | 資源成本：b3 加蜂蜜排水 |
| c2 | 進食占用：B-4 但進食不扣蜂蜜 |
| c3 | 席位保留：B-4 但進食中的蜂不算 `busy` |

- c1：在**同一項目、同一擾動**的 B-4 跑實際每餐開始 tick（`eat.started`），每餐扣 `honeyPerMeal`；不足時下一 tick 再試。記錄實際扣除、失敗次數、與 B-4 時點的 tick 差分布。
- c2：一行改動，pool loop 的 `storage.spend(state, sat.honeyPerMeal)` 改為 `true`。
- c3：一行改動，`busy` 去掉 `bee.phase === "eat"`。仍保留 `bee.job`、仍不占外勤席位。
- 變體由 `patch-variants.cjs` 套用在 scratch worktree，**不可直接採用為修正**。

**執行方式**
- 每側跑「無擾動 ＋ `noise-list.json` 的 20 組」，`SIM_NOISE = at:c`，與 B1-B 複核相同。
- 用各側自己的 `tools/sim/gate-b1.js` 的 `runJob`／`judge`。
- `diag-run.cjs` 在該行程內以 require cache 換掉 `colony-jobs` 的 exports，只做記錄，不改行為。
- C4：nurse-emergency 時另以「插樁副本」重放 `allocate`，記錄各階段值，並核對與實際結果相同。
- C5：在事件小時並列 B-3、B-4 的 `demands`（各來源的 count、urgency、wait）。
- 無擾動的 b3、b4 輸出事件 ±24 小時逐小時時間線（b3 用 b4 的事件小時），內容：need、alloc、prevDesired、desired、granted、limits、working、各類別進食中蜂數、成熟蜂蜜、emergency、demands。

**4.1 每項的失敗、嚴重程度與持續時間**（失敗一律依 gate 自己的 judge）

| 類型 | 嚴重程度 | 持續時間 |
|---|---|---|
| 反轉 | `nonEmergencyMaxPerDay` | `daysOver4` |
| 全程超席 | `whole` | 每日差 > 1 席的日數 |
| 室內第一次上升（`rx2-F2`） | (before+1) − [hB, hB+12) 內 granted 最大值 | hB 到 granted ≥ before+1 的小時數；搜尋到 72，72 = 截尾 |
| 緊急 | e 時 need − granted | e 到 granted ≥ 該 need 的小時數；搜尋 24，24 = 截尾。gate 未觸發緊急者記 untested，不計失敗 |
| 甲1 | (before+1) − [T0, T0+24) 內 granted 最大值 | T0 到 granted ≥ before+1 的小時數；搜尋到 72 |

**同量級**（只用 20 組擾動，無擾動跑另列）：以下三項都滿足才稱同量級；缺任一項要寫明哪一項不滿足。B-3 為 0 時比值不存在，即不滿足。
- 重現率比 B-4 ÷ B-3 ∈ [0.5, 2]。
- 失敗者嚴重程度的中位數比 ∈ [1/1.5, 1.5]。
- 持續時間的中位數比 ∈ [0.5, 2]。

**軌跡敏感性**
- B-3 重現 ≥ 3／20：只代表舊版本也可能出現，不代表 B-4 沒有退化。
- B-3 0／20 且 B-4 ≥ 17／20：強烈警訊，但仍須結合機制判讀。

**4.2 反事實判讀**
- C2、C3（移除式）：
  - B-4 重現 ≥ 6／20 時，變體 ≤ 1／20 才算門檻成立，並附逐組配對與直接機制證據。
  - B-4 < 6／20 時寫「無法以此判定」。
- C1（加入式）：B-3 ≤ 1／20 且 C1 ≥ 6／20 才算「資源成本足以重現」，並附機制證據。B-3 本身 > 1／20 時不以此判定。
- 允許多因素共同作用，未能判定者寫「未能判定」。

**分類**（可多選，各註「已驗證／推測」）：資源成本、進食占用、席位保留、控制器需求變化、緊急路徑（含 TECH-028）、軌跡敏感性、量測判讀。

**特別問題**：照 24 號步驟 3 的四題逐一回答。E7b d200 引用 10 號任務單 14.3 的原文，B-3、B-4 各 20 組的 forageRevStarts 由 `e7bsum.cjs` 列出：
- B-4 第 16～20 組由 `e7b.sh` 跑 baseline 22 × 2 年。
- B-3 的 20 組沿用 `b4/out/b3-noise-*`。B-3 雜訊基底 `45391fa` 與 `c39871e` 的 `src/` 0 diff。

**4.3 變體檢查**
- `variant-check.cjs`：b4、c2、c3 各 7 起點 × 30 日，以 `ledger.check` 逐 tick 比對帳目（E6／E1）。
- c2、c3 另跑 `tests/game-039-b4.test.cjs` 作為資訊；失敗者照列並說明原因。
- 每跑記錄控制器的不可能狀態：負值、granted 超過可分配數。

**4.4 步驟 4｜E9**

**指標**：lowstore `dueNoHoneyHours`，30 日。定義：有餵食到期且成熟蜂蜜為 0 的 tick 數 ÷ 50，單位為小時。

| 側 | 內容 |
|---|---|
| b4 | 分支 |
| b3 | B-3 |
| ba | `ba5a107`，scratch worktree |
| drain | legacy＋等量蜜：`b3h`，permille 取 B1-B 篩選值 |
| legacy | permille 0 |

- 起點：7 個。
- 主要擾動集：`noise-list.json` 原樣。其中只有 t1、t1n2、t12k 在 30 日（36,000 tick）內生效，d30 落在最後一 tick；其餘 16 組對 30 日跑沒有作用。這點照實報告。
- 補充擾動集（登記於此）：同 20 組，tick 改為 ((at − 1) mod 36000) + 1，蜜量不變，標「補充」。
- 擾動施加方式：一律以 onTick 包裝施加，順序與 `SIM_NOISE` 相同（該 tick 之後、run 自己的 onTick 之前）。理由：`ba5a107` 沒有 `SIM_NOISE`，legacy 跑也不讀它。登記前在 b4 S2024 t12k 核對過，包裝與 `SIM_NOISE` 都是 48.0。

報告內容：
- 每起點、每側的分布（最小、四分位、中位、最大）。
- B-3 無擾動值在 B-3 自己 20 組中的位置；B-4 無擾動值是否在 B-3 的 20 組範圍內。
- S2024、S42 與七起點合計：同一擾動編號的配對差值 B-4 − B-3、等量蜜 − B-3。
- 七起點合計：每組擾動直接加總。B-4 合計落在 B-3 的 20 個合計範圍內者標「不可與 B-3 軌跡雜訊區分」，之外者標「超出 B-3 雜訊」。這只是有限樣本的描述，不代表統計等價。
- `e9trace.cjs`：S2024、S42 無擾動 30 日的 B-3／B-4／ba5a107 逐日、逐小時並列，並找每一對第一個 tick 的分歧（蜂數、成熟蜂蜜、儲存總量、幼蟲、巢格）。
- 對 B-3 的倍率維持「未凍結」。

**10.5 步驟 5、6**
- 在 `known-limitations.md` 起草 L22、L23，標「起草稿，尚未接受」。
- 寫 `B-4 B1-B2 診斷報告.md`。B-4 正式工作回報不寫。

**停止條件**：24 號第四節 1～5。

**腳本**：在 scratch 的 `b1b2/`，交付時複製到證據；SHA-256 前 12 碼：

| 腳本 | 雜湊 |
|---|---|
| `diag-run.cjs` | `8cb10610425e` |
| `e7batch.cjs` | `1793e0d337ea` |
| `e7b.sh` | `e6425a595681` |
| `e7sum.cjs` | `ea873fa6425a` |
| `e7bsum.cjs` | `f165050f205d` |
| `e9run.cjs` | `d572bdb24fcc` |
| `e9batch.cjs` | `a8ee42141877` |
| `e9trace.cjs` | `d3a915f598f0` |
| `e9sum.cjs` | `e7a0c6b4ddb3` |
| `golden-check.cjs` | `400d0fb62705` |
| `write-golden2.cjs` | `733415738404` |
| `variant-check.cjs` | `1ecd08e1cac2` |
| `patch-variants.cjs` | `6b364f4f2046` |
| `master.sh` | `ffa4b2abc90f` |

**登記前的開發跑（不是證據）**：
- b4 `ne-S99` 無擾動一次：33 秒；插樁副本與實際相同；`calls` 與 rows 相同；judge 一致。
- e9run 六次：b4／b3／ba／drain／legacy S2024 無擾動重現 B1-B 的 62.2／33.4／62.7／66.6／84.6；另 t12k 包裝與 env 各一次。
- 修正：插樁的錨點因 CRLF 失敗，改為先轉 LF。

## 十、B0c 結果摘要（2026-12-24，第九節登記之後新增；細節見 B-4 B0c 報告）

- 不變性：`p3` legacy 22／22 與 B-3 原始逐檔相同。
- Q1：全群睡眠占比 5.2～7.1%（不是推估的 15～30%）；最長連續睡眠 300 tick。實測餐數／蜂／日 R025 0.228、R050 0.473、R080 0.773、DRAFT 1.035；R050 睡眠 ×1 為 0.492（×1/3 只省約 4%）。睡眠不造成餓死。
- Q2：四速率與 #4 開 × 22 起點 × 2 年：**餓死 0、滅群 0**；F1 3 日 0 到 0。E4a 硬失敗 14／26／33／39（照記）；出生 ÷ B-3 中位 0.955／0.911／0.855／0.799。人口損失全部來自資源成本（觀察模式與一般模式逐項相同）。
- Q3：322 組壓力（含 P5、#4 開、觀察模式）**0 餓死、0 滅群**；P5 最長連續 0 為 1,573 tick（約 1.3 日），蜂蜜 6～77 小時恢復。
- Q4：18 種狀態的餓死與同一隻蜂老死逐位元相同；日誌與掛鉤各 1 次；ledger、預約、room 全部一致；進食中不判死。`pollenView` 兩次不一致都來自 B-3 既有路徑（存花蜜、保母取蜜），與進食、死亡無關。
- Q5：有餓死（最多 20 隻）的 3,000 tick，任意分段、`advanceElapsed`、存→讀→繼續逐位元相同、死亡序列相同；白名單 10 壞例全拒。
- Q6：#4 對餓死、出生、E4a、壓力恢復沒有明確效益（R050 E4a 26→24、R080 33→35；兩者皆 0 餓死），只降低 satiety=0 蜂時；多約 20 行與一條花蜜帳路徑。依判準建議移除。
- Q7：一般與壓力下所有連續 0 段都在約 1.3 日內以進食結束；3 日門檻從未觸發，觀察模式與一般模式相同。
- 登記後修改：Q4 death 取樣（加起點、延長到 16 日、R025／DRAFT 的花粉回巢與加工改用合成狀態）；`pollenView` 方向診斷；`sum3.cjs` 彙整。
- **更正（2026-12-25，B1-B2，小6 D-B1B-3）**：本節與 B0c 報告只列 E7b／E8b，**漏列 E4b**。同一判定工具 `b4judge.cjs` 在 B0c R025 的輸出（`out3/c-R025/judge.json`）本來就是 **E4b 未過**（22 起點全在 env 外）。11 號、23 號「B0c R025 全過」的前提因此不成立，已由小6 更正；B1-B 實測同樣未過（第十三節）。E4b 如實記 FAIL，併入 L22。

## 十一、B1-A 結果摘要（2026-12-24，9.7 登記之後新增；細節見 B-4 B1-A 報告）

- 實作：`src/` 對 `c39871e` 淨增約 97 行（`colony.js`、`colony-params.js`、`save.js`）；`colony-jobs.js`、`hive-storage.js`、`nursery.js`、顯示層 0 diff；saveVersion 不變。
- 單元測試：`tests/game-039-b4.test.cjs` 10 項全過。`node --test` 共 379 項：355 過、2 略過、22 失敗。22 項失敗全部是 B-1 natural golden，和 9.7 的預期相同（重建屬 B1-B），沒有其他退步。
- **P0：22／22 起點 × 2 年，每小時的摘要與最終狀態都和重建後的 `p3` 逐位元相同。**
- **早期 bench：觸發停止（E12／停止條件 10）。** B-4 ÷ B-3：
  - F1 12k ×1.099／**×1.108**；F1 48k ×1.065／×1.081
  - F2 12k **×1.128／×1.125**；F2 48k ×1.073／×1.060
  - 其他：B-4 ÷ B-1 ≤ ×1.20（過）；離線 F1 48k 1.86 s（過）；legacy ÷ `c06dede` 第 1 輪 F2 12k **×1.038**（其餘 ×1.003～×1.028）；評估中位數 98.7～106.1 µs（資訊）。
  - 沒有做優化，等小6／Owner 裁決。
- 登記後修改（揭露）：`p0.sh` 第一次啟動時，`xargs` 把 `p3` 側參數 JSON 的引號吃掉，22 個 `p3` 行程在開始時就因 JSON 錯誤退出，B1 側正常。修正方式是只加 `xargs -d '\n'`（SHA-256 `20f72f58466f…`），其他不變；兩側 44 個行程全部重跑。第一次的輸出保存在 `p0-aborted/`。

## 十二、B1-A2 結果摘要（2026-12-25，9.8 登記之後新增；細節見 B-4 B1-A2 報告）

- **步驟 1：P0 屬 (a)。** `p0.cjs` 每小時一個 SHA-256，涵蓋該小時 50 個 tick 的正規化狀態。反例（`field`、`key`）都只改變第 2 小時的摘要，小時末快照雜湊全部相同，最終狀態相同。B1-A 的 P0（22／22）本來就是逐 tick 涵蓋，不需重跑。
- **步驟 2：主要成本未確認 → 停止條件 2。**
  - (b) 微型量測，每 tick 成本：`decaySatiety` 0.32／0.28 µs，`expireWorkers` 差 0.30／0.35 µs，飢餓門檻差 0.38／0.36 µs。
  - D_adj 為 4.56／4.49 µs／tick。`decaySatiety`＋`expireWorkers` 占 **13.7%／14.0%**（< 60%）；三者合計約 22%。
  - 唯一負載已對齊的 V2，只拿回差距的 12.0%／12.2%。
  - V1、V3、V4 沒有進食，負載與 B3 完全相同、與 V0 不同，依登記只列不用：V0 − V1 = 33.6／25.7 ms，V0 − V3 = 43.9／45.8 ms，V4 ≈ B3。
  - 結論：差距大部分隨「進食本身與它引起的模擬變化」而來（F1 109 餐、F2 100 餐；F2 出勤多 35 趟），不在全蜂迴圈或 `lives()`。**未進入步驟 4，`src/` 未改。**
- **步驟 3：legacy 新增九輪中位數**（判定：≤ ×1.03 為過）：
  - F1 12k ×1.013、F1 48k ×1.015、F2 12k ×1.011、F2 48k ×1.027，**四案例都過**。
  - 單輪最大 ×1.030／×1.022／×1.038／×1.039，超過 ×1.03 者標為「未確認的波動」。
- **步驟 5.4：natural 9 輪**（B-3 對 `9df5d5d`）：F1 12k 中位 ×1.1009、F2 12k 中位 ×1.1217，**未過 ×1.10**。
- 登記後追加（揭露）：`prof-b3-diag.sh` 對 B3 做同樣的 profile，只用來列出其他成本來源，不用於判定。其他登記內容沒有修改。

## 十三、B1-B 結果摘要（2026-12-25；登記 9.9 = `6f3dd50`）

**結論：停止回報。** `src/` 對 `9df5d5d` 0 diff，沒有改碼。

停止或待裁決的四項：
1. **E14 golden**：17 起點不符 9.9 的「可追溯」定義，依 9.9 暫停，未寫入新表。
2. **E4b 未過**：篩選與 15 組複核都未過。23 號寫「B0c R025 全過」，但同一判定工具在 B0c R025 的輸出本來就是未過，B0c 報告只列了 E7b／E8b。前提不成立。
3. **E7 新失敗 6 項**，在已接受集合之外，屬停止條件 4。
4. **E9 對 B-3**：S2024 E14c ×1.862，legacy＋等量蜜是反方向（×0.787），等量蜜無法解釋。只列出，交小6 審查。

**登記後的處理（揭露）**
- 步驟 1 停在 s1 之後。依 AGENTS「暫停受影響的步驟，其餘可獨立進行的工作繼續」，s2～s5 照登記的腳本另行啟動（`master2.log`），腳本內容未改。
- 登記後新增三支腳本，只做診斷與彙整，不改任何判準：`golden-why.cjs`（`9c4a87254e2a`）、`collect.cjs`（`162213e305f1`）、`e9table.cjs`（`03e7f7c1e412`）。

**E14 golden**
- F1、F2、S2024、S424242、S999999：符合 9.9 定義。F1 第一餐 2915，F2 第一餐 3037，投影後的第一個差異都在第一餐那一 tick。
- 其餘 17 個 S 起點：都是 1 隻蜂、成熟蜂蜜全程 0 的合成起點。鏈條如下：
  1. satiety 初值 79，到第 5,936 tick 降到 0。
  2. 沒有蜜，所以從未進食。
  3. 寬限到 36,000 結束，開始記 `zeroSince`。
  4. 3,600 tick 後，於 39,600 餓死，事件為「一隻工蜂餓死了。」。
- 每一步都是 23 號列出的授權規則（初值、下降、餓死），但不符 9.9「第一個差異不早於第一餐」的定義：這些起點沒有任何一餐。
- S2024、S424242、S999999 的蜂在 39,600 之前就老死，所以與 B-3 相同。
- 對 legacy（`compare 48000`）：22 起點不受影響欄位 0 分歧。
- 兩次產表 `cmp` 相同，表已備妥，未寫入。
- `node --test`：379 項中 355 過、2 略過、22 失敗，失敗的全是 natural golden。

**篩選（與 B0c R025 逐項相同）**
- legacy 跑對 `b3-orig`：22／22 相同。
- E4a：硬失敗 14 項（含邊界 1 項），記 FAIL（L22）。
- 防退化：對 legacy＋等量蜜失敗 2 項（S424242、S425 出生），與 R025 同起點，**過**。
- E4b：**未過**。22 起點全在 env 外；人口中位數 0.981，下限 1.0074。
- E7b：過。E8b：過，`lwMean` 2.2121。
- E9 對 `ba5a107`：**過**。
- 2 年 baseline：0 餓死、0 滅群；最長睡眠 300；最長清醒未進食 5,604。

**複核（15 組）**
- 每組 E4a 硬失敗 10～14 項，沒有新型（只有出生、年末人口），0 滅群。
- E4b：0／15 組過。出生、人口彙總嚴格 env 與 ×0.99 都在範圍外：出生平均 0.950，B-3 env 0.992～0.998。
- E7b：14／15 組過（d200 反轉起點 3 > 2；15 組平均 0.6 在 env 內）。
- E8b：15／15 組過。`lwMean` 嚴格 env 外，×0.99 過。

**E10**

| 項 | 結果 | 判準 |
|---|---|---|
| S1 | 最低 15～25；逐小時 P5 為 28 | 只報告 |
| S2 | 0 | — |
| S3 | 0.2266～0.2283 | 過 |
| S4 | 最大 11，黎明最大 6 | 過 |
| S5 | 0.283%～0.285% | 過 |
| S6 | 0 滅群 | 過 |

S3 的失敗餐數（`failed`）因量測改為不依賴掛鉤而與 R025 不同：222,106 對 198,497，屬資訊項。

**E1**
- 22 起點 × 4 速率：0 不符、0 NaN／負值。
- 有死亡（P3／P5 × 7）：14 組 0 不符；`deathLoss` 0～30。

**E15 壓力**
- P1～P5 與 none × 7 起點：0 滅群、**0 餓死（含 P5）**。
- 蜂蜜回到 `min(注入前, 100)` 最長 35 小時，≤ 120 小時。
- 最長睡眠 300 tick；最長清醒未進食 5,503 tick；P5 最長連續 0 為 1,318 tick。
- S42 P5：逐小時成熟蜂蜜 0 的連續段為 1、2、16、4、5、3、3、10、6 小時，最長 16 小時，共 46 小時；28 小時回到目標；每隻蜂連續 0 的長度都在 600～1,200 tick。

**F1 3 日**：0 餓死；最低 satiety 28；satiety 到 0 的蜂時 0；共 13 餐。

**E11**：`forage.nectar` 381，對 351 為 ×1.085，在 10% 內。pollen 557、bread 3333 維持 399／2000，`calibrated:false`。

**E7 矩陣**
- 379 組，失敗 33 項。在已接受集合外的 **6 項**：
  - overload S7 保母反轉 5（1 日）
  - overload S1 外勤反轉 5（1 日）
  - ripen-x2 F2 burst 第一次上升 > 12 h
  - overload S99 全程超席 1.024
  - nurse-emergency S99 緊急求援
  - forage-pollen S1 甲1
- 同機重跑 B-3（`c39871e`）：37 項失敗、0 新失敗。判定工具在 B-3 參考輸出上也是 0 新失敗，判定本身成立。
- B-4 與 B-3 的失敗集合互有消長：只有 B-4 有 10 項，只有 B-3 有 14 項。

**E12**：不重量，引用 B1-A／A2。F1 12k、F2 12k 記為「FAIL（已知限制 L23，例外接受）」。

**E13**
- 紅線檔案對 `c39871e`：0 diff。
- `src/` 對 `9df5d5d`：0 diff。

## 十四、B1-B2 診斷結果摘要（2026-12-25；登記 9.10 = `ff8de55`；細節見 B-4 B1-B2 診斷報告）

本節只記證據與分類，**不下「已接受」結論**。`src/` 對 `9df5d5d` 為 0 diff。

**golden（D-B1B-1）**
- 9.10 新定義下 22／22 可追溯：
  - F1、F2 屬 (iii)：第一餐。
  - S2024、S424242、S999999 屬 (i)+(ii)：只有 satiety，蜂先老死。
  - 其餘 17 個合成起點屬 (iv)+(v)：寬限 36,000 結束，39,600 餓死。
- 測試檔已重寫（`f477c4d`）。`node --test` 379 項：377 過、2 略過、0 失敗。

**E4b（D-B1B-3）**：第十節已加一行更正。

**E7 判讀的登記後修改（揭露）**
- 三個注入項目的事件在第 12,000 tick（`ne-S99`、`fp-S1`、`rx2-F2`），`noise-list.json` 只有 t1、t1n2 落在事件前。這三項 20 組主要擾動中，有 18 組與無擾動軌跡在事件時刻相同，主要集的「18～19／20」不是獨立重現。
- 因此登記後追加補充集：tick 改為 ((at − 1) mod 11998) + 1，20 個 tick 互不相同。腳本 `e7supp.cjs`，SHA-256 前 12 碼 `03df852e3c50`。
- 主要集照原樣保留，兩集並列。

**補充集各項結果**

| 項目 | B-3 | B-4 | C1 | C2 | C3 | 判讀 |
|---|---|---|---|---|---|---|
| `ne-S99` | 1 | 2 | 2 | 0 | 1 | 同量級三項皆成立 |
| `fp-S1` | 14 | 2 | 7 | 13 | 2 | B-3 自己更常失敗 |
| `rx2-F2` | 2 | 5 | 3 | 5 | 5 | 重現率比 2.5、嚴重程度比 0.59，不同量級；持續時間比 1 |

- 數字為 /20。
- 補充集各項的 B-4 都低於 6／20，移除式判讀一律寫「無法以此判定」。

**主要集（擾動在 2 年跑內都生效）**

| 項目 | B-3 | B-4 | C1 | C2 | C3 |
|---|---|---|---|---|---|
| `ovl-S7` | 0 | 13 | 2 | 4 | 1 |
| `ovl-S1` | 1 | 7 | 1 | 0 | 0 |
| `ovl-S99` | 0 | 12 | 0 | 0 | 0 |
| baseline S99 | 0 | 1 | — | — | — |
| baseline S424242 | 0 | 2 | — | — | — |
| baseline S999999 | 0 | 2 | — | — | — |

- 數字為 /20。
- 沒有任何獨立集合同時符合「B-3 0／20 且 B-4 ≥ 17／20」。

**TECH-028（已驗證）**
- B-4 `ne-S99` 無擾動跑在 tick 51,200：need 8、前值 7、deadband 把 +1 去掉，granted 7。
- 補充集中 B-3 1 次、B-4 2 次、C1 2 次、C3 1 次的失敗，全部是 need = 前值 + 1 且限制為 deadband。
- 這是 B-3 既有的控制器行為：一席短缺，不是結構性缺席。

**`rx2-F2` 的「值 0」**：是 `needAboveMeanAt`（`gate-b1.js:246`、`:454`），不是上升時間。
- 原始序列：注入時 need 6 > 事前平均 5.88，所以 hB = 0。
- 其後 12 小時 granted 都是 6，接著 3，沒有到 ≥ 6.88。
- 結論：屬 (a)「窗內未發生上升」，失敗訊息印的是 hB 位移；判準與結果未改。

**變體檢查**
- C3：ledger 7 起點逐 tick 一致；`game-039-b4` 測試 10／10 過。
- C2：預期的帳目不符 `meal-paid`，5／10 測試依設計失敗。
- 各側的負值與 `grantedOverAssignBudget` 都是 0。

**E7b**
- 擾動 20 組的 forageRevStarts：B-3 為 [0, 2]，平均 1.0；B-4 為 [0, 3]，平均 0.55。
- B-4 只有 d200 一組是 3。
- 無擾動跑：B-4 0、B-3 2。

**E9（補充集；主要集 20 組中 17～20 組相同，不具資訊）**
- S2024 B-3 原值 33.4 是 B-3 自己 20 組的最小值（B-3 範圍 33.4～68.4，中位 41.6）。B-4 62.2 在範圍內。
- S42 B-4 78.9 在 B-3 範圍 48.2～71.2 之外。
- 七起點合計：B-3 210.4 也是自身最小值（範圍 210.4～308.4）。B-4 無擾動 298.1 標「不可與 B-3 軌跡雜訊區分」；B-4 逐組標籤 1／20 在範圍外。
- 對 B-3 的倍率維持「未凍結」。

**L22、L23**：已起草於 `known-limitations.md`，標「起草稿，尚未接受」（`bd0eb3c`）。
