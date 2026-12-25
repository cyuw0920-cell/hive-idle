# GAME-039-CTRL-1 步驟 1：唯讀專項審查（方法登記）

依據：28 號〈GAME-039-CTRL-1 步驟1 審查指令〉、27 號〈專項審查與任務單草案〉（D-CTRL-1～5）。
本節在執行任何正式重播前登記，並與結果分開提交。步驟 1 只做唯讀審查：`src/` 與 `tests/` 皆為 0 diff，不修復、不選定方案、不進入步驟 2、不合併、不發布、不碰 C／D。

## 1. 方法登記（2026-12-25，執行前）

### 1.1 基線與工作副本

- 本機副本：`C:\Users\User\hive-idle-GAME-039-CTRL-1`，分支 `game-039-ctrl-1`，起點 `b31503c`（B-4 正式結案 D-B4-FINAL）。`src/` 對 `9df5d5d` 為 0 diff。
- 兩側：
  - **b4**：本副本，`src/` 等於 `9df5d5d`，即 B-4 候選。
  - **b3**：scratch 工作樹 `w-b3`，`c39871e`，與 B1-B / B1-B2 的 b3 側相同。
- 修補前基線維持不動，只讀不寫，與本輪新證據分開列出：
  - `039-B-4施工證據/`，含 B1-B2 的 e7、e7s、e9sum；
  - noise-list；
  - golden；
  - A plant；
  - E7 結果。

### 1.2 工具與修改紅線

- 新工具 `ctrl1-run.cjs`、`ctrl1-batch.cjs`：正本放 scratch，副本在 `tools/sim/ctrl1/`，雜湊見 1.6。只在**本行程內**替換 `require.cache` 中 `src/colony-jobs.js` 的 exports，做法同 B1-B2 的 `diag-run.cjs`。
  - 包裝的 `allocate()` 先呼叫真正的 allocate，原值回傳。回傳值不變，模擬不受影響。
  - 接著把同一份輸入深拷貝，交給三份腳本內副本：
    1. **插樁副本**：真 allocate 原文，只加記錄語句，按程式順序記錄各階段值。每次呼叫都核對結果與真實結果一致（`instrAllSame`）。
    2. **方案 A 副本**：死區條件加 `&& !(cat[name].emergency && target > before)`，即緊急且要上升時不受死區。直接寫在死區條件內，不改 `short`。
    3. **方案 B 副本**：死區條件加 `&& !cat[name].emergency`，即緊急時整個死區不作用。
  - 三份副本都由讀入的 `src/colony-jobs.js` 原文以唯一錨點字串替換產生。錨點不唯一即中止。
  - 不寫回任何檔案；`src/`、`tests/` 不改。
- 方案 A／B 的重播只以腳本內副本函式進行（28 號紅線）。

### 1.3 跑次範圍（登記）

| 集合 | 項目 | 兩側 | 擾動 | 用於 |
|---|---|---|---|---|
| M | nurse-emergency S99 | b4、b3 | 無擾動 + B1-B2 補充 20 組（tick = ((at − 1) mod 11998) + 1） | Q1～Q5、TECH-041 |
| N | nurse-emergency F1 F2 S7 S2024 S1 S42；water-emergency F1 F2 S7 S2024 S1 S42 S99 | b4、b3 | 無擾動 | Q2、Q4 |
| L | baseline，22 個起點（F1 F2 + 20 合成） | b4、b3 | 無擾動 | Q2、Q4（自然情境下的緊急次數） |
| K | overload S99、S1，固定 k | b4、b3 | 無擾動 + noise-list 20 組 | Q6 |
| S | overload S7，k = 11 | b4、b3 | 無擾動 + noise-list 20 組 | Q6（S7）、Q5 |

K 與 S 的 k 規則：

- **K（交叉固定 k）**：
  - b4 使用 b3 在**同一擾動**下自選的 k；b3 使用 b4 在同一擾動下自選的 k。
  - 自選 k 讀自 B1-B2 `e7/<side>/ovl-<id>/<noise>.json` 的 `k.k`。
  - 各側自選 k 的結果即 B1-B2 既有 e7，不重跑，作為保留的對照組。
  - 兩個比較各自回答自己的問題，不互相取代：
    - 同 k 比較：同一工作量切分下，控制器版本差異；
    - 自選 k 比較：各版本在登記的 Σneed／預算 比例下的結果。
- **S**：
  - 兩側都固定 k = 11。B1-B2 中 b4 自選為 11／12，b3 為 11／13，k = 11 是兩側共同的值。
  - b4 自動記錄「nurse 非緊急反轉 > 4 次／日」的每一天，逐 tick 記錄：nurse 在職數、nurse 進食中、nurse 睡眠中、轉入 nurse、轉出 nurse。
  - b3 記錄**配對 b4 跑次的同一天**。
- 固定 k 只在本行程內替換 `natural.js` 的 `chooseK` 回傳值；`src/` 不動。
- 總數約 238 跑。每跑約 40～55 秒，22 路並行。這不是參數搜尋：k 值與擾動清單都是既有證據裡的值。

### 1.4 量測與判準定義（登記）

每跑記錄全部逐小時控制器呼叫（2 年 17,280 次），在跑內彙總。逐小時明細只保留以下窗口：

- 緊急項目：事件時點 [e − 24, e + 48)；
- 過載項目：反轉 > 4 次日的前一天到後一天。

所有計數以 desired／granted 為「指派決策」。**實際個體轉職**另外由 natural.js 每小時的 `changes`／`switches`（bee.job 實際改變）計數。兩者不混用。

#### Q1：nurse-emergency S99 的逐小時經過

- **更新時點**：
  - 每次 allocate 呼叫的 tick；
  - 核對是否每 50 tick 一次（`updateTicks.allHourly`）；
  - 第一次呼叫的 tick。
- **限制檢查順序**：依程式碼順序，以插樁副本記錄各階段值：
  1. need；
  2. reserve／budget；
  3. alloc（含 overload 的輪流席）；
  4. 死區（含 short）；
  5. 保持（hold）；
  6. 減速（slew）；
  7. 修剪（budget／forced，含 legal）；
  8. 指派（dwell／available／fairness）→ granted；
  9. 實際上崗：輸入的 `working`，即有職且在工作階段的蜂。
- **四個量分開列**：need、alloc、desired／granted、實際上崗數。
- **分類**：在每個緊急小時、granted < need 時，按程式順序列出所有使「該階段後的值 < 該階段前的值」的階段，第一個為主因。類別如下：

| 類別 | 判定 |
|---|---|
| 預備池 | reserve > 0 |
| 預算 | alloc < need |
| 輪流席 | overload 且 alloc ≤ 1 < need |
| 死區 | 死區後 < alloc |
| 保持 | — |
| 減速 | — |
| 修剪 | trim 後 < slew 後 |
| 可用蜂不足 | granted < desired |
| 其他 | 以上都不成立 |

  - 「保持」「減速」在 28 號清單外，另列為「其他（保持／減速）」。
  - 報告不得只答「死區」；每個類別的次數都列出，0 也列。

#### Q2：緊急的進出

- 程式事實：
  - `emergency` 只由當小時來源的 urgency ≥ 850 決定（colony-jobs.js 第 263 行），沒有遲滯；
  - `emergencyExitAbove`（colony-params.js 第 75 行）屬於哪個機制、本控制器是否使用；
  - 全檔 `short` 的所有用途。
- 每跑每類別統計：緊急小時數、進入次數、退出次數、每段持續時間分布（1、2–3、4–12、13–24、> 24 小時，以及最小／中位／最大）。
- **一致性**：每小時由來源重算緊急（urgency ≥ 850 且 count > 0），與控制器旗標比對，記錄不一致數。

#### Q3：方案 A／B 的局部決策重播

兩種模式：

| 模式 | 做法 | 回答什麼 |
|---|---|---|
| (1) 一步重播 `one` | 真實輸入 + 真實 prev | 該小時的決策差異 |
| (2) 影子鏈 `chain` | 真實 demands／bees／working；prev.categories 改用副本自己上一小時的結果 | 控制器記憶的累積差異 |

- 兩者都**不是閉環**：副本的決定不回饋到蜂群。

每個緊急類別計數：

- **desired 方向反轉**：
  - 緊急內：本小時與前一小時都緊急；
  - 跨緊急邊界：兩小時一個緊急、一個不緊急；
  - 非緊急：都不緊急。
- **繞過保持後的來回**：緊急小時的反轉，距離同類別上一次反轉不到 `reversalHoldHours`（6）小時。
- **指派差異**：副本 assignment 與真實 assignment 不同的蜂數。這是決策層的差異，不是實際轉職。

報告必載：「不代表完整閉環下不會反覆轉職，完整影響待步驟 2」。

#### Q4：死區擋下的情形

每類別統計：

- 「緊急且 alloc = 前一 desired + 1」的小時數；
- 其中被死區擋回前值的次數，以及 `short` 成立的次數；
- 同類空隙：
  - 緊急且 alloc = 前一 − 1 被死區擋；
  - 非緊急 +1 被死區擋（參考，不是缺陷判定）；
  - 緊急 +2 以上（死區不作用，對照）。

#### Q5：方案 A 重播下的副作用

以影子鏈為主，一步重播並列。

- **是否超出預算**：
  - Σdesired > planBudget 的小時數；
  - Σgranted > assignBudget 的小時數，fairness 席另列。
- **其他類別**：
  - 副本 granted < 真實 granted 的小時數，以及最長連續小時數；
  - 「need > 0 且 granted = 0」的最長連續小時數，副本與真實並列。

  這些只是候選風險，不是結論。
- **與 overload S7／S1／S99 是否同一機制**：
  - 在 S、K 集合的 overload 跑次中計算同樣的 A／B 重播量；
  - 列出 overload 失敗日的限制原因分布；
  - 資料併在 Q5，不另開項目。

#### Q6：修補前基線（D-CTRL-4）

- **S99、S1 固定 k 配對**（集合 K）：
  - 每組擾動並列同 k 下 b4 與 b3 的狀態、判準值，以及 overloadWhole／反轉日；
  - 各自選 k 的 B1-B2 結果並列。
- **S7 機制追蹤**（集合 S）：
  - 兩側都在 k = 11、同擾動；
  - 對 b4 失敗日與 b3 配對日，逐 tick 記錄 nurse 在職／進食／睡眠／轉入／轉出；
  - 逐小時記錄 need／alloc／desired／granted／限制原因／緊急旗標。
  - 回答「為什麼同 k 下 S7 是 13/20 對 0/20」。證據只到推測時標「推測」，不要求因果歸屬。
- **基線清單**：與新證據分開列，見 1.1。

### 1.5 TECH-041 檢查（擾動）

- **有效時間**：擾動 tick 是否早於事件，或早於過載判定窗。M 集合的補充集全部落在注入前。
- **事件起點分歧**：每跑在注入前一 tick（run tick 11,999）取完整 state 的 SHA-256 前 16 碼（`obsDigest`）。相同的 digest 表示擾動未改變事件起點。
- **重複軌跡**：每跑對逐小時 [need, desired, granted, bees] 取雜湊鏈（`trajDigest`）。同一側內相同的 trajDigest 合併計數。
- 報告列出**有效擾動數**與**實際不同軌跡數（不暗示統計獨立）**。

### 1.6 腳本雜湊（登記時）

見本節提交的 `tools/sim/ctrl1/SHA256SUMS`。執行時使用的檔案必須與此相同；若需修改，在報告中列為「登記後追加」並給出新雜湊。

已揭露的登記前開發試跑：b4 nurse-emergency S99 無擾動 1 跑、b4 overload S7 k = 11 無擾動 1 跑，用於檢查工具能否跑通。結果不列入證據，正式跑次會重跑這兩項。

### 1.7 停止條件（28 號）

1. 回答需要改 `src/` 或 `tests/`。
2. 證據與 B1-B2 報告數字不一致，且影響分類。只列出，不判定。
   - 彙總時逐跑核對 B1-B2 既有狀態：M 的 b4／b3 各 21 跑、S 與 K 的自選 k 對照。
3. 需要大量參數搜尋。
4. `short` 另有用途，或死區以外有同類限制，使方案範圍改變。須先回報。

   登記時已讀碼評估：
   - `short` 只用於第 354–355 行（另一處是第 88 行的註解文字）。
   - 保持（第 361 行）與向上減速（第 367 行）都已有 `!emergency` 例外。
   - 向下減速（第 368 行）沒有緊急例外，但只限制下降，不擋緊急上升。
   - 修剪的 legal 對緊急類別為 0：緊急類別不受「合法下限」保護，但修剪依壓力由低到高，第一輪的下限仍是 alloc。

   因此登記時判定：第 4 條未觸發，向下減速與修剪列為「相鄰限制」，在 Q4／Q1 量化。若量化結果顯示某個相鄰限制實際擋下緊急上升，即觸發第 4 條，先停止並回報。

## 2. 結果摘要（2026-12-25，執行後；與第 1 節分開提交）

完整報告見 Drive `rounds/GAME-039/CTRL-1 專項審查報告.md`，證據見 `rounds/GAME-039/039-CTRL-1證據/步驟1/`。

### 2.1 執行情形

- 238 跑全部完成，0 失敗。
- 每跑都通過以下核對：
  - `callsMatchRows`；
  - `instrAllSame`；
  - `allHourly`：17,280 次逐時呼叫。
- 執行腳本雜湊與 1.6 相同。登記後只追加表格化腳本 `ctrl1-sum.cjs`。

### 2.2 各題結果

- **Q1**：nurse-emergency S99 的緊急不足共 4 例（B-4 3／21、B-3 1／21），**全部是死區**。形態：緊急、alloc = 前值 + 1、`short` 不成立。預算／預備池／輪流席／修剪／可用蜂不足皆 0。
- **Q2**：
  - 緊急沒有遲滯（第 263 行）。
  - `emergencyExitAbove` 是女王 satiety 的 draft 參數，本控制器未使用。
  - `short` 只用於第 354–355 行。
  - 重算的緊急旗標與控制器不一致 0 次。
  - nurse 緊急每次都剛好 1 小時。
- **Q3**：一步重播與影子鏈中，A、B 都讓 4 例 granted = need。B 另外在 alloc = 前值 − 1 的緊急小時多降 1。
- **Q4**：
  - 死區擋緊急 +1 是兩版共有的行為：nurse 與 forage（水）都有，N b4 12、b3 16；L 23、17。
  - 非過載時，所有「緊急且 +1」都被擋，`short` 例外除外。
- **Q5**：
  - A 在所有集合都沒有超出預算，也沒有新增 0 席。
  - 影子鏈（開環）中 forage 低於真實最長 8～17 小時，待閉環確認。
  - S7 的 A／B 差異為 0。
- **Q6**：
  - 固定 k 配對：S99 在 B-3 的 k 下 B-4 2 vs B-3 0，在 B-4 的 k 下 B-4 13 vs B-3 1；S1 同樣兩種 k 下分別是 1 vs 1、8 vs 0。
  - S7（k = 11）：B-4 14／21、B-3 0／21。依 TECH-041，B-4 的 14 次失敗只有 4 個不同的失敗日型態：11 跑共享第 395 日，其中 `t1`、`t1n2` 從未分歧，8 組在第 395 日後才分歧。

### 2.3 停止條件 4：觸發

- 過載時，修剪會把緊急類別壓到 alloc 以下。例：S7 b4 h9490，forage alloc 53，修剪後 33。
- 原因：緊急類別 legal = 0（第 382 行），其他類別的保持／減速 legal 則受保護。
- 這是死區以外擋下緊急上升的同類限制，方案 A／B 不涉及。
- 方案範圍、選項建議、步驟 2 驗收條件暫停，待小6 裁定。

### 2.4 紅線核對

- `src/`、`tests/` 對 `b31503c` 0 diff。
- 不修復、不選定方案、不進步驟 2、不合併、不發布。

## 3. 補充審查方法登記（R1／R2／R4；2026-12-25，執行前）

依據：30 號第三節、小6 D-CTRL-SUP-RUN-1～4。步驟 0 盤點見 Drive `CTRL-1 補充審查報告.md`，以及本 repo 的 `tools/sim/ctrl1/sup-inventory.json`。

### 3.1 紅線

- `src/`、`tests/` 0 diff。不改參數，不擴大跑次。
- 不選定正式修剪方案、不進 2a／2b、不重建 golden、不合併、不發布、不碰 C／D。
- 新模擬上限 130 跑；本登記為 129 跑。局部候選函式重播不計入。

### 3.2 工具

工具是 `tools/sim/ctrl1/sup-run.cjs` 與 `sup-batch.cjs`，正本在 scratch，雜湊見 `SHA256SUMS`。

- 每跑沿用同一跑的步驟 1 spec（side、kind、id、noise、固定 k），用該側自己的 `gate-b1.js runJob` 重跑。
- 只在本行程內替換 `colony-jobs.js` 的 exports：真實結果原樣回傳，模擬不受影響。
- 同一輸入另交給五份腳本內副本。副本以唯一錨點字串替換產生，不寫檔：

| 副本 | 內容 |
|---|---|
| O | 原控制器加記錄語句。每次呼叫核對與真實結果相同（`oSame`） |
| A | 死區條件加 `&& !(cat[name].emergency && target > before)` |
| T1 | 第 382 行：緊急類別 legal = `min(desired, alloc)`；before 未定義時仍為 0 |
| AT1 | A 與 T1 |
| T2 | 第 382 行：緊急類別 legal = `min(desired, max(1, before))`；在同一批輸入上比較，不另跑 |

- 每份副本都做兩種模式：
  - 一步重播：真實輸入 + 真實 prev；
  - 全期間影子鏈：prev.categories 用副本自己上一小時的結果。

  兩者都不回饋蜂群。
- 記錄語句按實際執行路徑，逐輪記錄修剪：輪次 1～6，以及每輪砍誰、砍多少、是否強制、下限多少。不依文件預設輪次。

### 3.3 跑次清單（去重後；`run-list.json`）

| 編號 | 跑次 | 記錄方式 |
|---|---|---|
| R1 | 58 跑：步驟 1 原控制器有「緊急不足且含修剪」旗標的全部跑次，即 K b4 13、K b3 19、S b4 21、S b3 5（`sup-inventory.json` 的 `runs`） | 完整明細 |
| R2 | 68 跑：M 42 + N 26 | 只取計數（`countsOnly`） |
| R4 | 3 跑：S b3 overload-S7（k = 11）的 none、noise-d100、noise-s01 | 完整明細 |

- R4 對應 S7 四個失敗日型態的同 k 配對；noise-d200 已在 R1，去重後剩 3 跑。
- R3 省略。一般情境的閉環驗證保留給步驟 2。

**一致性核對**：

- 每跑逐小時軌跡雜湊 `trajDigest` 必須等於步驟 1 同一跑。不一致時，該跑標為不一致，排除於比較，不換基準。
- `oSame` 必須為 true：插樁的原控制器與真實結果逐小時相同。

### 3.4 量測定義（登記）

**每小時旗標**：每個副本 × 每種模式都計算，定義全部用該決策自己的值。

| 旗標 | 定義 |
|---|---|
| `emTrimCut` | 緊急類別 need > 0，修剪中被砍，且修剪後 < alloc |
| `emBelowAlloc` | 緊急類別修剪後 < alloc，不論原因 |
| `forcedBreak` | 非緊急類別在強制輪被砍，且結果 < 其 legal，即保持或減速被強制突破 |
| `forced` | 有任何強制輪動作 |
| `infeasible` | 六輪後仍超出規劃預算 |
| `emFloorOver` | 緊急類別 legal 總和 > 規劃預算 |
| `plan0` | 規劃層：need > 0 但 desired = 0 |
| `assign0` | 指派層：need > 0 但 granted = 0 |
| `seatPlanLost` | alloc > 0 但 desired = 0 |

- `forcedBreak` 記錄：類別、席位降幅（legal − 結果）、legal 來源（hold 或 slew）。
- `assign0` 記錄停止原因：
  - `assignBudget`：指派預算用盡；
  - `dwell`：dwell 擋住；
  - `noFreeBee`：沒有可用蜂；
  - `met`：已滿足。

**新異常**：副本有某旗標，而同模式的原控制器同一小時沒有。

- 一步重播與真實比較，影子鏈與原控制器的影子鏈比較。
- 逐跑、逐旗標計數；明細最多保留 400 小時。
- **不只檢查步驟 1 已知的 101 個旗標小時。**

**全期間量**：

- 各旗標的小時數；
- `plan0`、`assign0` 的最長連續小時（規劃層與指派層分開）；
- 非緊急 desired 反轉的每日最大值、> 4 次的日子，以及 S7 第 168／395／583／674 日的各類別次數；
- 與真實不同的小時數；
- 指派差異的蜂數合計；
- 指派預算 < 規劃預算的小時數與最大缺口。

**四層明細**：真實旗標小時與新異常小時，各副本、各模式分開記錄。

| 層 | 內容 |
|---|---|
| ① | need、alloc、Σalloc、規劃預算、輪流席順序與給與、緊急補足後的值、同時緊急的類別數 |
| ② | 前值、遲滯後、legal、legal 來源、step、壓力、修剪順序 |
| ③ | 修剪前超額、逐輪動作、修剪後超額、修剪結果 |
| ④ | 指派預算、可用蜂、預備池、留任數、第二輪後、dwell 擋、停止原因、granted、限制標籤、實際上崗（只限真實） |

**其他**：

- **±24 小時窗**：真實旗標小時前後，各決策的 desired／granted。
- **真實軌跡**：真實旗標小時 ±6 小時內的 bee.job 改變與跨職次數。這是實際轉職，和決策差異分開。
- **Q-c 歸因**：
  - 修剪量 = 遲滯後 − 修剪後；
  - 指派缺口 = 修剪後 − granted，分項為留任、第二輪、dwell、停止原因。

### 3.5 已揭露的登記前開發試跑

- S b4 overload-S7 none 1 跑，用來確認工具跑通。
  - 軌跡與步驟 1 一致，`oSame` 成立，真實旗標 3 小時，與步驟 1 計數相同。
- 結果不列入證據；R1 會重跑這一跑。

### 3.6 停止條件（30 號第三節、D-CTRL-SUP-RUN-4）

1. 需要改 `src/`／`tests/` 或擴大跑次。
2. `trajDigest` 或 `oSame` 不一致：停止受影響的比較。
3. 候選方案出現不可行小時（`infeasible`、`emFloorOver`）或必要工作保障受損（新增 `plan0`／`assign0`）：回報並停止，不改設計。
4. 與步驟 1 報告（含更正後口徑）數字不一致。
5. 要自行宣告「已接受」。

## 4. 補充審查結果摘要（2026-12-25；完整報告在 Drive `CTRL-1 補充審查報告.md` 第七～十四節）

- **一致性**：129／129 跑的 `trajDigest` 相同，`oSame` 也是 129／129。原旗標 101 小時與步驟 1 相同。
- **T1**：
  - 101 旗標小時的「緊急修剪 < alloc」降為 0。
  - 沒有不可行小時，也沒有 0 席。
  - 每個旗標小時都在第 3 輪把非緊急兩類強制砍到 1 席，突破 hold／slew：一步重播新增 34／16／6／45 小時。
  - 指派層仍受 assignBudget 限制：101／101 小時的 granted 總和等於 assignBudget。
- **A**：只改死區造成的緊急小時。與 T1 不重疊，相加關係成立。
- **T2**：129 跑都與原控制器相同，下限從未起作用。
- **影子鏈**：S b4 第 395 日的失敗只在 T1 消失。第 168／583／674 日與修剪無關。
- 彙整工具 `sup-sum.cjs`、彙整結果 `sup-summary.json`。不選定方案，不進 2a／2b。

## 5. 步驟 2a 方法登記（方案 A；2026-12-25，修改 `src/` 之前）

依據：31 號（小6 D-CTRL-2A-FINAL）、27／30 號、CTRL-1 專項審查與補充審查。第三、四節的驗收條件與 3.4 的數值**照 31 號原文登記**；我只補上量測與計算方式，不增減門檻。

### 5.1 基線、分支、紅線

| 項目 | 內容 |
|---|---|
| 本機副本 | `C:\Users\User\hive-idle-GAME-039-CTRL-1-2a`（新 clone） |
| 分支 | `game-039-ctrl-1-2a`，從 `origin/game-039-ctrl-1` 開出 |
| Gate 0 | 本機 HEAD = `origin/game-039-ctrl-1` = `2075de0`；`origin/main` = `c06dede`；`src/` 對 `9df5d5d` 為 0 diff，與 31 號第一節一致 |
| 修正前（pre）側 | `2075de0` 的 detached worktree（scratch `c2a/pre`），`src/` = `9df5d5d` |
| B-3 | 只作歷史對照（`b1/w-b3`，`c39871e`，`src/` = `45391fa`），不改、不重跑閉環 |

紅線：
- `src/` 只改 5.2 的一個子句。
- 不改 `saveVersion`、其他參數、`short`、修剪、`legal`。
- 不重建 golden，不做 2b／T1／T2／T3。
- 不合併、不發布、不碰 C／D。
- 不自行結案。

### 5.2 唯一修改與單元測試

**`src/colony-jobs.js` 死區條件，改一行：**

```
if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short) {
if (target > 0 && before > 0 && Math.abs(target - before) <= p.deadband && !short && !(cat[name].emergency && target > before)) {
```

**新增單元測試**（`tests/game-039-jobs.test.cjs`，沿用既有寫法）：
- (a) 緊急、alloc = 前值 + 1、非 short：死區放行，desired = alloc，limits 不含 deadband。
- (b) 緊急、alloc = 前值 − 1：仍被死區留住。
- (c) 非緊急 ±1：仍被死區留住。
- (d) 緊急且 short 成立：與修正前副本相同。
- (e) before = 0 或 target = 0：與修正前副本相同。
- (f) 緊急上升仍受修剪與預算約束：Σdesired ≤ planBudget、granted ≤ desired、Σgranted ≤ budget。
- **性質測試**：隨機輸入加前一小時狀態，與測試內的修正前副本比較。
  - 修正前副本由 `src` 原文移除該子句後編譯。
  - 沒有任何類別落在子句條件時，完整輸出必須相同。
  - 兩者不同時，必須有某類別落在子句條件。

**legacy（`rulesVersion` 1）** 不呼叫控制器：
- 以 legacy golden 測試 0 變化證明；
- 另以 G 集的 legacy 跑次逐檔比對兩側相同（見 5.3）。

### 5.3 重驗矩陣與跑次（4.1-7：全部同批閉環重跑，不使用免跑）

- 兩側用同一工具、同一 spec：
  - a = 2a 分支；
  - pre = 修正前。
- 每次 `allocate()` 呼叫都在同一份完整輸入上，另跑一次對側的控制器（插樁）。範圍包括主跑，以及 chooseK 試跑、暖機、near-cap 檢查等輔助呼叫。
- 真實結果原樣回傳。
- 跑次清單見 `run-list.json`（每側 785 跑，合計 1,570 跑）：

| 集合 | 內容 | 每側跑次 |
|---|---|---|
| G | gate-b1 全部 jobList，照 gate-b1 方式（不設 `SIM_REVERSAL_DAYS`）。含 baseline 22 起點 × 2 年（R3）、13 種壓力 × 7 起點、legacy、robust、sweep、diag | 379 |
| NS | nurse-emergency 與 water-emergency × 7 起點 × 補充集 20 組（tick 映射 ((at−1) mod 11998)+1，與 B1-B2 e7s、CTRL-1 M 集相同）。無擾動由 G 提供 | 280 |
| KS | overload S99／S1／S7，各側自選 k（含 chooseK 搜尋），無擾動 + 主要集 20 組 | 63 |
| KF | overload S99／S1，固定 k = CTRL-1 步驟 1 K 集同一擾動的 k（B-3 自身 k），無擾動 + 20 | 42 |
| SF | overload S7，k = 11（CTRL-1 S 集），無擾動 + 20 | 21 |

- KS／KF／SF 設 `SIM_REVERSAL_DAYS=1`，與步驟 1 spec 相同。

**其他項目：**
- **E9**：
  - 7 起點 × 30 日 ×（無擾動 + B1-B2 mapped 20 組，tick ((at−1) mod 36000)+1），兩側共 294 跑；
  - 每次呼叫同樣插樁計數（`a2-e9.cjs`）。
- **E9-1**：
  - F1 3 日：B1-B `ev.cjs f1`，只把根目錄改成參數（`a2-ev.cjs`）；
  - E14 對 `ba5a107`：`lowstore.js` 原工具。
- **R3 篩選**：B1-B `s2-screen.sh` 的同一套工具（`a2-screen.sh`），兩側都跑，算出 E4a／E4b／E7b／E8b／E10 與 legacy＋等量蜜。
- **A plant**：兩側各跑 `tools/sim/plant.js 50`，與 `docs/game-039/plant-results.json` 同方法。
- **golden**：
  - 22 起點 × 48,000 tick，兩側（`a2-golden.cjs`），逐呼叫插樁，記錄首次輸出不同的呼叫；
  - 再跑 `node --test`。
- **E12**：`a2-bench.cjs`，同批交錯量測：
  - natural 4 案例：a、pre、B-3（`b1/w-b3`）、B-1（`b1b2/wt-ba`）；
  - legacy 4 案例：a、pre、`c06dede`（`b1/w-c06`）；
  - 9 輪 × 每輪 5 次；
  - 另跑 `tools/sim/bench-natural.js 5`（兩側），取離線 F1 48k；
  - 在其他模擬結束、機器閒置時執行。
- **免跑**：無。S7 k = 11 也重跑。

**一致性核對**（不一致時停止受影響的比較，不換基準；停止條件 5）：
- pre 側 G 的 runs 檔與 B1-B `matrix/b4/runs` 逐檔相同。
- pre 側 NS（S99）、KF、SF 的 `trajDigest` 與 CTRL-1 步驟 1 同跑相同。
- pre 側 E9 值與 B1-B2 `e9sum.json` 的 b4 值相同。
- pre 側 F1 3 日與 B1-B 相同。
- pre 側 plant 與 `plant-results.json` 相同。
- pre 側 golden 雜湊與測試檔 `EXPECTED` 相同。
- 兩側 legacy 跑次逐檔相同。
- 每跑的插樁副本與真實結果逐呼叫相同（`instrBad = 0`）。

登記前已揭露的開發跑：
- pre 側 ne-S99、baseline F1、overload S7 各 1 跑：runs 檔與 B1-B matrix 相同，`trajDigest` 與步驟 1 相同。
- pre E9 S42、pre F1 3 日、pre golden F1：與既有值相同。
- legacy bench 1 輪 1 次：工具冒煙；當時 a 側 `src/` 尚未修改。
- 以上都不列入證據。

### 5.4 量測定義（`a2-run.cjs`）

- **完整輸出**指 desired、granted、reserve、planBudget、budget、available、assignment、reasons、next.jobs、next.categories、next.tick。「相同」= 這些序列化後全等。
- **子句成立**（某類別、某呼叫），以下全部成立：
  - 緊急；
  - before > 0；
  - alloc > before；
  - alloc − before ≤ deadband；
  - 非 short（short 依程式原定義）。
- **差異分層**（31 號 3.2-5），每個不同的呼叫：

| 層 | 定義 |
|---|---|
| ① | 子句成立類別本身的 desired 不同 |
| ② | 其他類別的 desired 不同（預算／修剪競爭） |
| ③ | desired 全同，只有 granted／assignment 不同 |
| 其他 | 只有 reasons／next 不同 |

- **無緊急的呼叫**：任何類別都不在緊急時，完整輸出不同的次數 = `diffNoEmergency`，必須為 0。不為 0 → 停止條件 2。
- **緊急 +1 階段**（3.1-3），每小時：緊急、before > 0、alloc = before + 1。
  - 計 hours、被死區擋下（limits 含 deadband）、short、放行。
  - 同時記四層：死區後值、修剪後 desired、granted、下一小時的 `working`。
- **緊急不足原因**（3.1-4、3.3-10），緊急小時且 granted < need：沿用 CTRL-1 步驟 1 的 `classify`，依程式順序判定：
  - 預備池；
  - 預算／輪流席；
  - 死區；
  - 保持；
  - 減速；
  - 修剪；
  - 可用蜂不足。

  另記死區、修剪、可用蜂不足各自的小時數，以及最長連續不足小時。
- **0 席**：各工種 need > 0 且 granted = 0 的最長連續小時與總時數。
- **席位守恆**：每小時記 Σdesired > planBudget 的次數，以及 Σgranted > budget 的次數；後者分全部與不含公平席兩種。
- **多緊急**：同一小時 ≥ 2 個緊急類別，逐小時列 need／alloc／desired／granted。
- **實際轉職**：每列的 `changes`（bee.job 改變）與 `switches`（跨職）。分全期間、事件窗［e, e+6）、單日跨職最大值三種。
- **軌跡**：`trajDigest`、`hourDigest`、`finalDigest`（主跑結束時的 state）。
- **有效擾動**（TECH-041）：補充集各跑在注入小時（事件小時 e）之前的 `hourDigest`，是否已與無擾動跑不同。另記實際不同軌跡數，即不同 `trajDigest` 的數目。不暗示統計獨立。

### 5.5 驗收條件（31 號第三節、3.4；照原文，數值不改）

| # | 條件 | 本次的計算方式 |
|---|---|---|
| 1 | nurse-emergency S99（無擾動 + 補充集 20）0 失敗 | a 側 G 無擾動 + NS 20 跑，狀態全為 pass。列有效擾動數與不同軌跡數 |
| 2 | 其他 nurse 6 起點、水緊急 7 起點不新增失敗 | 每個（起點, 擾動）：pre pass 而 a fail 的數目 = 0 |
| 3 | 緊急 +1 被死區擋下 = 0 | a 側 G 主跑、NS、KS、KF、SF 全部小時。四層分開記；修剪與指派不足另列，不計入通過判定 |
| 4 | 死區造成的緊急不足 = 0 | a 側 classify 含「死區」的小時數 = 0。修剪、指派不足與 pre 同跑並列，只記錄 |
| 5 | 非緊急條件不變 | (i) `src` diff 僅一行；(ii) 單元測試；(iii) 全部跑次的 `diffNoEmergency` = 0（含輔助呼叫）；有緊急的差異逐小時分層列出 |
| 6 | R3：baseline 22 × 2 年 | a 側 0 餓死、0 滅絕。gate 判定：a 的 fails ⊆ pre 的 fails。B1-B 的 `e7judge` 規則 newFailures 不多於 pre。E4a／E4b 等有限例外照實並列兩側數值 |
| 7 | 實際跨職與 job 變化 | 每跑列 a 與 pre 的全期間值與事件窗值。a 較多者，以該跑的差異呼叫說明。以下任一 → 停止：無法解釋的反覆轉職、必要工作缺席、E7 反轉類判準退化（G 的反轉類 fail 在 a 新增，或 KS／KF／SF 的 over4 日數在 a 增加） |
| 8 | 必要工作缺席 | 每跑每工種的 0 席最長連續：a ≤ pre；守恆違規 a = 0（不含公平席；全部的值也列出）；多緊急小時逐項列出 |
| 9 | A plant 不新增失敗 | 兩側 12 情境 × 50 年的 metrics 並列。checks 與測試中的 A5 暫定門檻（t90 ≤ 12、overshoot ≤ limit、near-cap 反轉 ≤ 4）不新增失敗 |
| 10 | E7 矩陣 | 直接目標（第 1～3 項）與其他原因（修剪、指派、可用蜂）分開，逐跑與 pre 並列。新增或惡化（小時數、最長連續、類別）逐跑揭露，交小6 |
| 11 | E9 | 見 3.4-A |
| 12 | E12 | 見 3.4-B |
| 13 | golden | 首次 `node --test`：失敗只能是 natural golden 的起點測試，而且每個失敗起點的首次分歧呼叫都必須子句成立，且早於失敗的標記點。legacy golden 0 變化；其他測試不新增失敗。不重建 |
| 14 | 固定 k／自選 k 過載 | KS／KF／SF 逐跑並列兩側狀態與 over4 日。chooseK：各側 tried 列表（每個候選 k 的 ratio）逐項比對，並列輔助呼叫差異數。S7 原 FAIL、13／20 與 4 種失敗日型態照列 |
| 15 | B-4 有限例外 | L22 E4a／E4b、L23 效能、L24 ripen-x2 F2／overload S1／S99／S7 的兩側值照列，A 不解除任何一項 |
| 16 | 最終 | `src/` diff 僅一行。golden 重建（另行授權）後全綠 |

**3.4-A E9**（`dueNoHoneyHours`，越大越差）：
- **配對**：Δ = a − pre，同一起點、同一 mapped 擾動，20 組。無擾動的 Δ 另列。
- **中位數**：標準中位數（20 組取第 10、11 值平均）。
- **E9-1**：
  - F1 3 日 0 餓死，satiety 到 0 的蜂 0 隻；
  - E14a／b／c 對 `ba5a107` 通過；
  - F2 30 日無擾動值 = 0（mapped 20 組也列出）。
- **E9-2**：
  - (a) 七起點合計 Δ 的標準中位數 ≤ +1.0 小時；
  - (b) 每個起點 Δ 的標準中位數 ≤ +2.0 小時，F1 ≤ +1.0；
  - (c) 單組 Δ > +25 小時（每起點或合計），逐組揭露交小6；
  - (a)(b) 任一不成立 → FAIL；
  - 「七起點合計 Δ 為正的組數」只作觀察。
- **E9-3**：
  - 七起點合計：a 的 20 組合計之標準中位數 ÷ B-1（`ba5a107`，B1-B2 `e9sum.json` mapped 的 ba 值）20 組合計之標準中位數，≤ ×0.81。修正前同口徑 291.75 ÷ 371.55 = ×0.785。
  - S42：a 無擾動值 ÷ B-1 無擾動值 55.8，≤ ×1.46。修正前 78.9 ÷ 55.8 = ×1.414，即「×1.41」。S42 的 20 組中位數比另列，只作資訊。
  - 任一不成立 → FAIL。
- 既有 B-4 對 B-3 的退化事實原樣保留。

**3.4-B E12**（9 輪中位）：
- **natural 12k**（F1、F2）：
  - a ÷ pre ≤ ×1.01；
  - a ÷ B-3 ≤ F1 ×1.1109、F2 ×1.1317；
  - a ÷ B-1 ≤ ×1.25。
- **natural 48k**（F1、F2）：
  - a ÷ pre ≤ ×1.01；
  - a ÷ B-3 ≤ ×1.10，且 ≤ 同批 pre ÷ B-3 + 0.01；
  - a ÷ B-1 ≤ ×1.25。
- **legacy 四案例**：
  - a ÷ `c06dede` ≤ ×1.03；
  - 並列 a ÷ pre；
  - F2 48k 若 > ×1.0274 但仍 ≤ ×1.03，須同批配對確認並回報。
- **離線 F1 48k**：≤ 5 s，並列 a ÷ pre。
- 任一不成立 → FAIL。不調門檻，+0.01 不是預算。

### 5.6 停止條件（31 號第六節）

1. 需要改 5.2 以外的 `src/`，或牽動 short、修剪、legal。
2. 無緊急的相同完整輸入下輸出不同。
3. 任一驗收項 FAIL 且原因不明。
4. 守恆違規、0 席超過修正前、新增餓死或滅絕、無法解釋的反覆轉職、必要工作缺席、反轉 Gate 退化。
5. 與既有證據不一致且影響分類。
6. 需要新增候選或重跑大批補驗。
7. 想自行宣告接受。

FAIL 原因清楚時如實記 FAIL 並繼續其他項；不調門檻，不改判。

### 5.7 工具雜湊

見 `tools/sim/ctrl1/2a/SHA256SUMS`，在 scratch `c2a/` 執行。
- 結果彙整腳本只做加總，不新增定義；會在結果提交時另附雜湊。
- 證據放 Drive `039-CTRL-1證據/步驟2a/`。

## 6. 步驟 2a 結果摘要（2026-12-25；依第 5 節登記執行）

完整內容見 Drive `rounds/GAME-039/CTRL-1 步驟2a 工作回報.md`；證據在 `039-CTRL-1證據/步驟2a/`。本節只列結論，不另下接受判定。

**提交與跑次：**
- 實作：`a7fbef4`，`src/colony-jobs.js` 一行，加單元測試 7 項。
- `node --test`：386 項，384 pass、2 skipped、0 fail。
- 跑次：1,570 跑閉環（每側 785）、E9 294 跑，全部同批，沒有免跑。
- 一致性核對全部相同：pre 對 B1-B matrix 379／379、對步驟 1 119／119、對 E9 140／140；plant、F1、golden、篩選逐項相同。

**直接目標：**
- nurse-emergency S99：a 21／21 pass，pre 18／21。
- 緊急 +1 被死區擋下：pre 493 小時，a 0。
- 死區型不足：a 0。
- 其他緊急起點沒有新增失敗。

**範圍維持：**
- 3,088 萬次呼叫（含輔助）中，沒有緊急類別時的完整輸出差異 = 0；沒有子句時的差異 = 0。
- 差異全部屬第 ① 層。
- legacy 0 變化。
- golden 22 起點 0 差異（子句在 golden 範圍內從未成立），不需重建。

**E9：** 全部 PASS。
- 合計 Δ 中位 −12.6。
- ÷ B-1：×0.741。
- S42 ÷ B-1：×1.043。

**E12：** natural F2 12k a ÷ B-3 = ×1.1431 > ×1.1317，FAIL。
- 同批 pre ÷ B-3 = ×1.1352，修正前本身就已超過。
- a ÷ pre = ×1.0075。
- E12 其餘各項 PASS。

**觸發登記的停止條件（5.5 第 7 項）：**
- G forage-pollen S2024 新增「forage 非緊急反轉 5 次」：第 204 日；唯一一次子句放行在第 61 小時。
- KS overload S99 自選 k 的 over4 日：2 → 4，在第 581／467 日；唯一一次子句放行在第 47 小時。
- 兩件事都是單次放行後軌跡分歧所致。另一方向，pre 有 3 項反轉 fail 在 a 消失。
- 交小6判定。

**工具：**
- 登記後只改 `a2-e9batch.cjs` 的平行數（`E9_JOBS`）。
- 新增的彙整與診斷工具見 `tools/sim/ctrl1/2a/SHA256SUMS-results`。

## 7. 步驟 2a 窄範圍證據補驗方法登記（33 號，小6 D-CTRL-2A-CLOSE-1；2026-12-26，任何重跑之前）

**目的：** 只為補逐小時證據，不改控制器。`src/`、`tests/` 0 diff，不新增候選、不調門檻、不重建 golden、不做 2b、不合併、不發布、不碰 C／D。

### 7.1 精確跑次與去重（17 個不重複跑 × 2 側 = 34 跑，上限 38）

| # | 集 | 跑 | 所屬 |
|---|---|---|---|
| 1 | G | near-cap S2024（無擾動） | (c) |
| 2 | G | near-cap S42 | (c) |
| 3 | G | overload S2024 | (c) |
| 4 | G | overload S42 | (b)＋(c)（去重） |
| 5 | NS | water-emergency S2024 noise-s09 | (c) |
| 6 | KS | overload S99 noise-t1（自選 k、SIM_REVERSAL_DAYS） | (c) |
| 7 | KS | overload S99 noise-t1n2 | (c) |
| 8 | KF | overload S99 noise-t1（固定 k 12） | (c) |
| 9 | KF | overload S99 noise-t1n2（固定 k 11） | (c) |
| 10 | NS | water-emergency S99 noise-t1n2 | (b)＋(a)（去重） |
| 11 | NS | nurse-emergency S99 noise-t1 | (a) |
| 12 | NS | water-emergency S7 noise-s01 | (a) |
| 13 | NS | water-emergency S42 noise-s10 | (a) |
| 14 | NS | water-emergency S42 noise-s13 | (a) |
| 15 | NS | water-emergency S99 noise-t1 | (a) |
| 16 | NS | water-emergency S99 noise-s04 | (a) |
| 17 | NS | water-emergency S99 noise-s14 | (a) |

- (b) 2 跑、(c) 9 跑、(a) switches 增加的 8 跑；重疊 2 跑（#4、#10）只跑一次。
- 每跑從 2a 原 spec 檔（`out/<集>/<側>/<鍵>/<擾動>.spec.json`）原樣取 root、side、kind、id、noise、fixedK、reversalDays；只改輸出路徑（`c3/out/`）並加 `hourlyOut`。
- 兩側：a = 2a 施工副本（src = `a7fbef4`；`d244f2a` 與 `a7fbef4` 在 `src/`、`tools/sim/natural.js`、`gate-b1.js`、`plant.js` 0 diff）；pre = `2075de0` 工作副本（src = `9df5d5d`）。chooseK 在 KS 與 G overload／near-cap 由各側自選，與 2a 相同。
- 工具：`tools/sim/ctrl1/2a/a3-batch.cjs`（跑次清單固定 34，不同即拋錯）、`a3-run.cjs`（由 `mk-a3.cjs` 從 `a2-run.cjs` 以固定錨點補丁產生；`mk-a3.cjs` 在施工 scratch 版面執行，`a2-run.cjs` 位於其上一層）。雜湊見 `SHA256SUMS-c3`。

### 7.2 插樁（工具端，只讀）

`a3-run.cjs` 執行、比對、輸出的內容與 `a2-run.cjs` 完全相同（同一 runJob、同一雙控制器逐呼叫比對、同一 `instrBad`），另對**主跑的每一小時**全列（gzip JSON，`hourlyOut`）：
- 每類（forage／indoor／nurse／build）：need、該類需求最高 urgency、需求件數、emergency、alloc、死區後、hold 後、slew 後、修剪後、desired、granted、呼叫時 working（下一小時的 working 即「實際 working」）、limits、前一小時 desired。
- available、assignBudget、planBudget、reserve、Σgranted、Σdesired、帶 `fairness` 的類別。
- jobCount、changes、switches（取自 natural 的 row）；每隻蜂呼叫前工種 → 呼叫後工種的「來源>去向」計數（`res` = 預備池），並與 row 的 changes／switches 逐小時比對（`transCheck`，不一致的小時數照列，來源去向在該小時標「未驗證」）。
- 水：該評估 tick 的 `colony.waterStock`、`colony.lowWater(蜂數)`、出外採水的蜂數（target 為水點）；需求來源列表（來源:件數@urgency）。
- 取樣方式：包住 gate-b1 給 natural.run 的 `onTick`，只記下 state 參照；`colony.js` 延遲載入（控制器包裝安裝之後）。不寫入 state、不改任何輸出。

### 7.3 一致性核對（不一致即停止該跑的比較）

每跑新輸出對 2a 原輸出逐項比對：`trajDigest`、`hourDigest`（逐小時）、`finalDigest`、`k`、`diffHourList`、`shared`、`aux`、`instrBad`（須為 0）、`agg`、`allFails`、`status`、`emergencyCheck`、`over4Days`／`reversal`（有者）。G 組另比對 runOut 檔與 2a 原 runs 檔逐位元相同。任一項不同：該跑不做 (a)(b)(c) 比較，回報並依 7.5 停止。

### 7.4 比較方法

- **同時間比較：** 同一小時 h，a 對 pre。
- **各自事件窗比較：** a 的 [ea, ea+6) 對 pre 的 [ep, ep+6)；ea ≠ ep 時標明，不當同一事件的增量。
- 輸出範圍：全期間逐小時資料存檔；報告列事件窗 ±12 小時、全部緊急不足小時、全部 Σgranted > assignBudget 小時、事件窗內全部跨職小時。
- **(b)** 緊急不足小時（emergency 且 granted < need）：逐小時列 need、alloc、死區後、hold／slew 後、修剪後、desired、granted、下一小時 working、available、assignBudget、reserve，並依 2a 的 `classify` 次序列四層原因（死區／保持減速／修剪／指派可用蜂）；t1n2 另列第 230～300 小時的水存量、低水線、採水蜂數與 forage granted，a 對 pre。事實與影響判讀分開寫。
- **(c)** Σgranted > assignBudget 的每一小時判定合法：帶 fairness 類別數 ≥ 1、超額 ≤ 帶 fairness 類別數、每個 fairness 類別 granted = 1 且 desired > 0、Σgranted ≤ available；否則不合法。另核對全期間「無 fairness 類別的小時 Σgranted ≤ assignBudget」。列合法／不合法／無法判定（transCheck 或資料缺漏時）的小時數，含 2a 時增加的 28 小時。
- **(a)** 8 跑：兩側事件窗內 switches > 0 的小時，列來源>去向、隻數、各類 emergency、need／desired／granted 變化；判讀是否為緊急增員、回流（緊急結束後回原工種）、補位（他類 desired 上升）；不能歸類者列「未解釋」。
- 補驗後新增的彙整腳本（`a3-ana*.cjs`）在結果提交中附 SHA256。

### 7.5 停止條件（33 號第六節；任一成立即停止並回報，不擴大）

1. 必要工作保障受損：
   - 這 17 跑中，a 有 2a 彙整未計入的緊急不足小時（即逐小時資料與 2a `agg.short` 不符）；
   - 或 a 側緊急不足小時（除已知的 NS water S99 noise-t1n2 第 240、241 小時與 G overload S42 已計入的 1 小時外）在同時間比較中多於 pre；
   - 或任一類 need > 0 且 granted = 0 的最長連續小時 a > pre。
2. 非法超額分配：7.4 (c) 的任何不合法小時，或無 fairness 時 Σgranted > assignBudget。
3. 無法解釋的持續反覆轉職：a 側任一 24 小時內，同一對工種出現方向交替的跨職（X>Y 後 Y>X）達 3 小時以上，且 pre 對應窗內沒有，且不能由需求或 emergency 變化說明。
4. 重跑與 2a 原輸出不一致（7.3）。
5. 跑次需超過 38。

## 8. 步驟 2a 窄範圍補驗結果摘要（2026-12-26；依第 7 節執行，與登記分開提交）

完整內容見 Drive `rounds/GAME-039/CTRL-1 步驟2a 窄範圍補驗報告.md`；證據在 `039-CTRL-1證據/步驟2a/closeout2/`。本節只列結論，不下接受判定。

**跑次與一致性：**
- 34 跑（17 × 2 側），上限 38。
- 34／34 對 2a 原輸出逐項相同（7.3 所列全部欄位）；G 組 8 個 runOut 逐位元相同；`instrBad` 全部 0。
- 來源>去向：switches 逐小時與 row 0 不一致；changes 每跑 188～670 小時不一致，幾乎都是蜂數變動的小時（新生蜂首次指派），只涉及預備池進出。

**(b) 緊急不足：**
- NS water S99 noise-t1n2 第 240、241 小時：granted 7／8、8／9，Σgranted = assignBudget = available 22，同輸入子句開關結果相同。
  - forage 實際 working 第 241 小時兩側皆 8，第 242、243 小時 a 8、10，pre 7、8。
  - 緊急持續兩側皆 3 小時（第 240～242 小時）。
  - 水存量 a 在第 241～243 小時比 pre 少 4，第 244 小時追平；離開低水線晚 1 小時。
- G overload S42 a 新增不足：第 10606 小時（第 441 日），過載中 forage 緊急。
  - need 54、alloc 52（預算 −2）、死區後 52、修剪後 39（−13）、granted 39、working 16 → 13。
  - 同輸入子句開關結果相同。
  - 與 pre 在其他過載跑出現的修剪型不足同類（TECH-028-b）。
- 停止條件 1 未成立。

**(c) 公平席：**
- 9 跑全期間 Σgranted > assignBudget：a 98、pre 73 小時（+25），**全部合法**。
  - 每小時超額 1、帶 fairness 1 類、該類 granted 1、desired > 0、Σgranted ≤ available。
- 無 fairness 時超額 0。停止條件 2 未成立。

**(a) 8 跑真跨職：**
- a 事件窗內 12 次跨職（pre 同窗 0），全部可由同小時目標變化說明：
  - 緊急增員 4 次（nurse > forage）；
  - 緊急後補位 8 次（目標下降的 nurse 補到 forage／indoor）。
- 同小時 pre 由預備池派蜂。

**停止條件 3（依登記字面成立，交小6判定）：**
- 17 跑全期間的方向交替跨職事件：a 2,334、pre 2,320。
- 其中含代理判準未說明小時的：a 378、pre 361。
- 「pre 同時窗內沒有」的 a 事件 257 件；反向套用 pre 有 264 件。
- 8 跑的事件窗內 0 件。
- 判讀：兩側同率，屬既有控制器行為，非 2a 引入。但這是登記條件，依 33 號第六節停止擴大。
