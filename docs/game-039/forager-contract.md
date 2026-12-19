# GAME-039 3D/2D forager data contract (design only)

GAME-039-0 T10. **No code changes in 039-0.** This decides what 039-B must build for the 3D and 2D views once ordinary foraging is abstract (it no longer targets the 6 fixed flowers).

## 1. Number of foragers shown in 3D: always real bees

- The 3D view shows the simulated bees that are out in the field. It never draws a separate visual-only crowd.
  - **Legacy rules (v1):** this is what happens today: `bee.phase ∈ {outbound, gather, inbound}` (plus `shelter`, and `sleep` with `sleep.outside`). The source is `Colony.flightProgress` / `HiveWorld.flightAt` (hive-world.js).
  - **Natural rules (v2):** a bee whose `job.category === "forager"` and whose trip is in its outbound, gather or inbound part.
- **Why:** the 2D view, the 3D view and the HUD count the same bees, so they can never disagree and nothing has to be synced. Clicking or tracking a bee in either view selects the same `bee.id`.
- **Cost:** the number of flying bees is bounded by the population (at most `nursery.maxWorkers`), the same scale as today. The 3D renderer already caps what it draws, and always draws the selected or tracked bee.

## 2. Flight targets decoupled from the flowers: a "forage zone"

- **New derived data (not saved):** `forageZone(seed)`, a stable set of world points derived from `state.hive3d.seed` (HiveWorld, like the scenery). It does not depend on `state.flowers`.
  - Suggested: 12–16 points in a band 4–11 units from the hive, avoiding the river (`riverSection`), the tree's trunk zone, the cliffs, and the 038-C habitat obstacles.
- **Ordinary forager:** flies to the zone point `hash(bee.id, trip number) mod zone size`.
  - The trip number lives in the bee's trip record (B decides the field), so the target is deterministic and replays the same online and offline.
  - Trip timing comes from the natural rules (`ColonyParams.forage.tripTicks`), not from the flight distance.
  - The flight path shape is still `HiveFlight.plan`, from the entrance to the point, with the same obstacles and the same 038-C habitat boxes.
- **Kept, with uses narrowed:**
  - `Colony.flowerSites`, `state.flowers`, `HiveWorld.flowers`: for future player-directed special foraging only. Ordinary foraging under v2 never reads them. They stay in the save, so v1 saves and the legacy rules are unchanged.
  - Water sites (`Colony.waterSites`, `HiveWorld.waterSites`) and the river: **not changed.** Water trips still fly to them (water stays a short-term buffer, 03 decision 2).
- **Pollen trips:** also use the forage zone. A colour cue on the bee (yellow loads) is a B art choice; it is not part of this contract.

## 3. 2D click and tracking

- A click selects the real bee (`selection = { kind: "bee", id }`), as today.
- The detail panel says what the trip carries: 「採集：花蜜」／「採集：花粉」／「採集：水」, plus the load and how far along the trip is.
  - It does **not** name a flower (no "第 3 朵花").
  - Under v1 the panel stays as it is (hud-summary.js `doing` / `carrying`).
- 2D meadow drawing (meadow.js `beePosition`): an abstract forager is drawn moving between the hive and its zone point, projected onto the 2D meadow. The 2D zone points are the same hash on the 2D meadow bounds. The 6 flowers stay drawn as scenery.

## 4. Not changed by this contract

- TECH-016 (bees pass through decorative flowers) stays open. Ordinary foragers leaving the flowers removes most of the cases, but this contract does not claim to fix it.
- Legacy flight route hashes (hive-flight tests, `HiveWorld.create`) are not changed. v2 routes get their own tests in B; the 038-C geometry tests show the method: every point above the ground, outside the nest and the trunk.

## 5. Files expected to change in 039-B

| File | Change |
|---|---|
| `src/hive-world.js` | `forageZone(seed, habitat)`; `flightAt` picks the zone point for a v2 forager |
| `src/hive-flight.js` | none expected (`plan` already takes any target); only if the zone needs new obstacle handling |
| `src/hive-view.js` | draw v2 foragers by job, not by `bee.target` |
| `src/meadow.js` | 2D position of a v2 forager (zone point) |
| `src/hud-summary.js` | 「採集：花蜜／花粉／水」 detail text under v2 |
| `src/colony.js` (natural rules only) | trip number and resource on the bee's trip record |

## 6. New tests needed in 039-B

1. The zone is deterministic: the same seed gives the same points, and the points do not depend on `state.flowers`.
2. Every zone point is outside the river, the trunk zone, the cliffs and the habitat obstacles, for Small, Medium and Large.
3. Every v2 forager route has every sampled point above the ground and outside the nest, the trunk and the crowns (the method from c-habitat.test.cjs).
4. The flying bees drawn in 3D are exactly the v2 foragers in a field phase, in 2D and 3D, for F1 and F2 after the switch.
5. The same bee is selected from 2D and from 3D; the detail text names the resource, not a flower.
6. v1 unchanged: the legacy flight hashes and the T9 golden test stay green.
