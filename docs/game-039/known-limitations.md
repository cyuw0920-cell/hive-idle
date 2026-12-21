# GAME-039 已知限制清單

- 來源：`rounds/GAME-039/07 GAME-039-B-1 正式任務單.md` 第十八～二十節，以及 `B-1 B1 工作回報.md`。
- 本檔只記錄已由 Owner 或 Claude 裁決接受的限制。工程待辦的內容與處理時機以 `ENGINEERING_BACKLOG.md` 為準。
- 「失敗，Owner 接受」：Gate 判定為失敗，經 Owner 接受；不算通過，也不是資訊項。
- 「已知限制」：依裁決不計入通過或失敗，但必須照列。

## GAME-039-B-1（控制器接管 `stepNatural`）

| # | 限制 | 分類 | 證據 | 工程待辦 |
|---|---|---|---|---|
| L1 | near-cap ×4 的超調（5～11 席，上限約 1～2）與 t90（保母 16～37 h）。真實閉環的需求是尖峰型，slew × 6 小時反轉保持把短尖峰拉成長高峰 | 已知限制（18.7） | B1-續工3／4 的 gate.json；18.7 診斷 (a)～(d) | TECH-027 |
| L2 | 3× 超載的日平均占比差（最差日 4.5～9.0 席）與逐時占比差（18.6～26.5 席）。女王餐一次 16 件讓保母 need 在 3～5 小時內由約 20 跳到 53，granted 追不上。整段平均 0.61～0.83 席，計入且通過 | 已知限制，資訊項（19.2 R9-2） | B1-續工4／5 的 gate.json | TECH-027 |
| L3 | 3× 超載 S1：保母非緊急反轉有一天 5 次，全矩陣唯一一例 | 已知例外（18.8） | B1-續工4 的 `s1rev.out` | TECH-027 |
| L4 | 保母緊急 S2024：A 的死區沒有緊急例外，緊急時差 1 席會被留住（少 1 席、1 小時） | 失敗，Owner 接受（類 1） | B1-續工5 的 `trace-nurse-emergency-S2024.txt` | TECH-028 |
| L5 | ripen-x4 S7、外勤脈衝 S99：第 5 天 granted 與 need 差 1.38、1.09，帶寬 1，原因是保持與 slew 的追蹤落後 | 失敗，Owner 接受（類 2） | B1-續工5 的 `trace-ripen-x4-S7.txt`、`trace-forage-pulse-S99.txt` | TECH-027 |
| L6 | 保母爆量 F1、F2、S2024：首次增援判準「granted ≥ B + 1」在 need 只比 B 高不到 1 席時達不到；控制器已給到 need | 失敗，Owner 接受（類 3，量法限制） | B1-續工5 的 `trace-nurse-burst-*.txt` | — |
| L7 | 保母緊急在 B-1 的真實規則下不會自然出現：`holdHungry` 每 tick 把等待吸收進 `paused`，同時最多 2 隻幼蟲。緊急路徑由 A 的單元測試與人工注入（評估前一個 tick）保證 | 已知事實（19.2 R9-1） | b1-design 10.5 | TECH-028（C 重驗） |
| L8 | 每次評估成本 p95 109～114 µs、最大 252～519 µs。計入的中位數是 57.5～61 µs，通過 | 資訊項（19.2 R9-6） | `docs/game-039/perf-natural.json` | — |

**C 的重驗義務**：C 若引入飢餓等會讓保母緊急自然出現的規則，必須重驗 L4 與 L7。

## GAME-039-B-2（抽象花蜜採集）

- 來源：`rounds/GAME-039/09 GAME-039-B-2 正式任務單.md` 第十一節、3.3、第十五～十七節，以及 `B-2 工作回報.md`。

| # | 限制 | 分類 | 證據 | 工程待辦 |
|---|---|---|---|---|
| L9 | natural 的花朵視覺固定在轉換時的原值：`upgradeToNatural` 不處置花朵，natural 不讀、不採、不回補 `state.flowers`，3D／2D 仍把外勤畫成飛向花朵，花朵飽滿度停在轉換當下。玩家到不了 natural，所以目前看不到。正確做法是 039-0 T10 契約的「採集區」顯示，Owner 已裁決放到 D 切換之前（09 第十一節） | 已知限制（顯示層，屬 D） | `tests/game-039-b2.test.cjs`（花朵逐位元不變） | — |
| L10 | `forage.nectar` 的 natural 需求是**過渡定義**：儲備比例目標 `⌈max(0, min(⌊capacity × X ÷ 1000⌋ − stock, capacity − stock)) ÷ yield⌉`，`X = forage.reserveTargetPermille`（B-2 工作值 200‰，`calibrated:false`，Owner 2026-12-21 選定）。它**不是**最終的蜂蜜安全儲備規則（與蜂口、育幼、季節、冬季準備有關，尚未建立），也不是黃金值；C／D 之前要被正式規則取代。分母 `storage.summary(state).capacity` 以 `usableSlots` 扣掉育幼用格；B-3 讓花粉與蜂糧占格時，`usableSlots` 必須重新定義（扣掉花粉／蜂糧格），否則比例失真，B-3 必須重驗 X。另：X 讓蜂蜜累積後，佔位的 `expandHive`（蜂蜜夠付費就擴建，屬 D）會比 `ba5a107` 更常觸發 | 已知限制（過渡規則） | `B-2 B0 報告.md` 補充一；`B-2 工作回報.md` | — |
| L11 | Gate 的 `forage-pulse` 注入（把 6 朵花補滿）自 B-2 起**不適用、不判定**：花朵已退出模擬，注入沒有作用。這是第四版凍結判準唯一的調整，原因是機制被移除，不是為了通過；`gate-b1` 的判定輸出在 `notApplicable` 明列，該組運行的其他判準照判。B-1 的 L5 中「外勤脈衝 S99」一項因此不再判定 | 不適用（09 15.1 #2） | `B-2 工作回報.md` 的 gate.json | — |

**B-3 的重驗義務**：B-3 讓花粉與蜂糧占格時，必須重新定義 `usableSlots` 並重驗 L10 的 X 與 E4／E14。
