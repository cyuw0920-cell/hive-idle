# GAME-039 fixtures (Owner's real saves, saveVersion 14)

These are copies of two exports the Owner put in the Drive folder `rounds/GAME-039/`. The originals were not changed. Every GAME-039 "fixture" test runs once on F1 and once on F2.

| | F1 (stress fixture) | F2 (normal fixture) |
|---|---|---|
| File | `f1-y10m11d6-88cells-lowstock-v14.json` | `f2-y11m7d4-36cells-v14.json` |
| Drive original | `GAME-039_fixture｜10年11月16日｜秋季低存糧存檔.json` | `GAME-039_fixture｜11年7月3日｜夏季正常存檔.json` |
| SHA-256 (identical to the original) | `68a81f81461a6f68c90734077b5851227f257c54863bf6cd2dbb255829f1f611` | `22be2cc969d0221f61f6225ccb8f513b49191774680fa9587617c81679bd6d9f` |
| savedAt | 1797697568811 | 1797699011778 |
| tick | 4,724,113 | 5,009,629 |
| WorldTime date (counts from 0) | 10年11月6日 18時 | 11年7月4日 16時 |
| Total game days | 3,936 | 4,174 |
| Bee calendar (src/bee-calendar.js) | 2061年2月7日, winter day 67 | 2061年10月5日, autumn day 35 |
| Cells (038-C habitat) | 88 (Large) | 36 (Medium) |
| Workers | 54 | 53 |
| Brood | 3 | 2 |
| Honey + fresh nectar | 39 + 67 (only 4 cells hold any): very low stock | 144 + 51 |

- **Dates in the Drive file names do not match the contents.** F1 is named 11月16日, but its tick is 11月6日. The tick is what counts, and the file names here are built from the tick.
- The seasons in the Drive names (秋／夏) were written before the bee calendar existed. Under the bee calendar F1 is winter and F2 is autumn.
- **Synthetic starts:** 20 new games, `initialState(seed)` plus 6,000 ticks. The seeds are listed in `tools/sim/lib.js` (`syntheticSeeds`). Do not change them: the T9 golden hashes depend on them.

- **`b3-s42-natural-tick283400.json`** (GAME-039-B-3 B1): a natural state object (not a save envelope). S42 grade A, switched to the natural rules and run with the test consumer 1/4 to tick 283400 (rules of `6b8b9ec`). In the next ticks one pollen bee unloads and another is sent for pollen in the same tick: `tests/game-039-b3.test.cjs` checks the reservation there.
