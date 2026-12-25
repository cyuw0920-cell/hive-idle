"use strict";
// GAME-039-B-1 (07 任務單第七節 4): the natural golden. A new file: the legacy golden (game-039-golden.test.cjs)
// is never touched. Made with tools/sim/golden-natural.js on game-039-b-1-wip after (a) and (b) below held.
//
// (a) natural against legacy from the same start, tick by tick (tools/sim/golden-natural.js compare): the fields the
//     job allocation cannot touch are bit-identical at every tick (tick, weatherStart and the weather phase, day and
//     night, speed, pendingMs; also legacyReserve, zones, temperature, paramsVersion, ended); every other field that
//     differs is a direct consequence of the allocation (b1-design 10.6). The second test below checks this on three
//     starts for 12,000 ticks; the B1 report has all 22 starts over 48,000 ticks.
// (b) conservation and the invariants: tests/game-039-natural.test.cjs.
// (c) EXPECTED: natural = upgradeToNatural at the start, then 1,000 / 12,000 / 48,000 ticks; the hash of the whole
//     canonical state (every v15 and natural field). EXPECTED_PROJECTED: the same without the walk start headings
//     (fromCell, fromK of walk.from and crawl.from), the projection of the legacy table (TECH-013).
// GAME-039-B-2 (09 任務單第七節): rebuilt on game-039-b-2-wip after the abstract nectar source (forageYield, the
// reserve-ratio demand, forage.nectar 399). Before writing: (1) B-2 natural against B-1 natural (ba5a107), all 22
// starts × 48,000 ticks (tools/sim/golden-natural.js previous): the unaffected fields bit-identical at every tick;
// (2) natural against legacy as in (a); (3) two independent runs gave the same tables. The B-1 hashes stay in git.
// GAME-039-B-3 (10 任務單 16.3-4): rebuilt on game-039-b-3-wip after the pollen chain (the counted store Q, R2(6)) and the
// work rates of the time; rebuilt again after 10 任務單 17.4 put them back to the B0 values (forage.pollen 399,
// indoor.bread 2000): the tables are the ones of 3cec5ea again (same procedure, two runs identical).
// Before writing: (1) B-3 natural against B-2 natural (0992132), 22 starts × 48,000 ticks (previous): the unaffected
// fields bit-identical at every tick; 20 synthetic starts (2 cells, no room for pollen) differ only by the new empty
// state.pollenStore; F1 and F2 from the first pollen trip on (B-3 B1 report); (2) against legacy as in (a), with
// no unaffected field differing; (3) two independent runs gave the same tables (cmp). The B-2 hashes stay in git.
// GAME-039-B-4 (11 任務單第四版 E14; b4-design 9.9, 9.10; 小6 D-B1B-1): rebuilt on game-039-b-4 (src = 9df5d5d) after worker satiety,
// meals and starvation (R025). Before writing: (1) B-4 natural against B-3 natural (c39871e), 22 starts × 48,000 ticks, tick by
// tick: the first divergence of every start falls on an authorized B-4 rule (9.10 definition): the satiety start
// (initSpread), the decay (sleep ×1/3), a meal, the grace and zeroSince, a starvation death. F1 and F2 diverge at their
// first meal; 17 one-bee synthetic starts with no ripe honey at all starve at tick 39,600 (grace end 36,000 + 3,600; not
// normal starts, D-B1B-2); S2024, S424242 and S999999 differ only in satiety (their bee dies of age first). The unaffected
// fields are bit-identical at every tick; (2) against legacy as in (a); (3) two independent runs gave the same tables (cmp).
// The B-3 hashes stay in git.

const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const { start, startIds } = require("../tools/sim/lib.js");
const { naturalHash, naturalProjectedHash, compare } = require("../tools/sim/golden-natural.js");

const EXPECTED = {
 "F1": {
  "1000": "779112603f37585aee9ce43d96e43f782f0510cfb3dcc19454f5f67c924a55e0",
  "12000": "4540620605097ba70fba93a0deaf194a011563733ff6a276595dde3b8e45e24b",
  "48000": "5e4ad8269dabed068d1015961b3428dcb3a44ef4e130fa5903315c0f1eab0e52"
 },
 "F2": {
  "1000": "036b1b48585e828cacd99884af2ba9051a1beccc7e13b07035d83cf2da8db923",
  "12000": "db3ee9e766a12827e37c54d211e9df978a42b4cc1a850bb36834c01d980d669a",
  "48000": "1056e43e13159f83bb486f604307cd63872e82a44e7dd65fd20a62953f162878"
 },
 "S1": {
  "1000": "31ec67bbea37f2c6f7efd5bfd06d86a8a9fa24a211dca379bb6b176b09395f29",
  "12000": "f984e0c79e634444436c18bd34f30aaa0b3822e4c7f28b0a3b96d7a63484f05a",
  "48000": "e37b615bb38584f3f86e3f473da3fb0186e90f6d11058dba1807b93379977e39"
 },
 "S7": {
  "1000": "d85c4f3d9417d1e2831f670f3b860ae00f918752f13e15f34ecb2607903a6d54",
  "12000": "344dc955e6b0581f83d082038c81ec12a2ad574d87ff16ebd18f612a797e15b4",
  "48000": "2e3990922a6253bfac1e2e49cbd72948821f50d36a9a28c608950e655612fa1c"
 },
 "S42": {
  "1000": "40e7e0ae0c5a3be5446d0660a740762473b08ac871b9f5358e29f9232a15e329",
  "12000": "3c2071d93a5beca11fa800f54ad38bbea27c781859e1825e0a580c9f675432ee",
  "48000": "8bfa767fd6f327972c44305eca67797c5aca59bf64b809e5f3b46cc6d3995d82"
 },
 "S99": {
  "1000": "799de2578a73ad75ec768303a5c668b81eb62b244235bf2d09bcf61790f9808b",
  "12000": "7986c9724530b2f48e3f9566815cf64cd9c6cd1f2fd086bc7be09b05443fb2d9",
  "48000": "1c60c64866bb0b26e281d7c874992ee1b8f57585e68e02f25fbbde2011814eec"
 },
 "S123": {
  "1000": "00092a6dd6e857509645a67a45f3730c6623e9b47e7a860ffdc0a0eba7a5c902",
  "12000": "2e112ecb3d2fc98984e4b4750816544849e258a60d130dac41e3e9929186059e",
  "48000": "8f5956218436c6ef152ff86fdf1f87d106af612e6cb6aa098cf394ce81021d8b"
 },
 "S425": {
  "1000": "fcdb08cb212c3deac85d53da3b174f723e5481567cbf6dbd24e326bcf0c138c8",
  "12000": "328cae8ed876f46f1e47326c58a1a83a531536000d1cfffdf8c5619f14916ad6",
  "48000": "6135afc876eb8b518200e305e192df6126a57c6bd19f000e06cf4ea876b51ba9"
 },
 "S777": {
  "1000": "a62936ab6a18f4f71fdac219bbccb7a02a63e02f4d9bd7da18dc5a9c980c332c",
  "12000": "e49aa074b04e5e75bc9f2d08b30ba97b1b797f8c26fdb7c6927ccdad364ccf9e",
  "48000": "74bb61e18bc8863f4d49e7de37294d0eb489d46ef6a08f92c3b7181230e55052"
 },
 "S1000": {
  "1000": "efdd88719d104bb0591ac1cbc7a372075468e99044ff4a1f977d7fa935427403",
  "12000": "b7ace5d042bd77a999c3b8628a32e0b1a4bae57e9a19c6730f4a65556d453a35",
  "48000": "2124b82a92a21a881ac38ace55cdd96b89722eb3eab4bbd42b9825ce633c077e"
 },
 "S2024": {
  "1000": "242193703420e78b938d03f6f2ec24d2c67ff5e96e417d170341d1f5dc3e179c",
  "12000": "66664bba72e3ef0996d10b4f42248c4e13c37ce193de6fc0c844796960132408",
  "48000": "1ce78ad8e631c5525800742cbf56e654b3d8548f83f6e6ff4557a8fa7fe5e9e3"
 },
 "S4096": {
  "1000": "c5b559285cafc29adb5c56cc01f9e5793b8b11a79abeae9512bb1960ba5f9516",
  "12000": "a518797347232495fdab86bed1e2fdb586134c949d165464cadad984bb3f50f6",
  "48000": "239888c9047325e70d95b23aa51e7061efac5955f3054d09d2407477865d37ca"
 },
 "S9001": {
  "1000": "0b2c8ee5152719451b179cc634f1f1c159d0dd57ba856ffcd2e3aebe97438175",
  "12000": "e6048a2fdc30ebd7b0355699f36fb81b5ca5e157435bacb3edf540f93332d169",
  "48000": "49f3a3aa2316ab66eb70541af31c11fad762c37849acdeb03efdbe89bcde55e5"
 },
 "S12345": {
  "1000": "da23a440828abc80d6abdb5c962f3b68088f2f4f7c96cce4da2e0d088e81209c",
  "12000": "e64c39e4276bd4a618ce7a8e20a47bc12a8c580bdd9a65470fbdbc635a351af9",
  "48000": "0f606ad321a7e883c3635b2422a8d7a91dc497865b96aac935635bcc5ebf0ae7"
 },
 "S31337": {
  "1000": "bb0780e29c9af7fac40d445acf3c35fdfc66f8ad974697765a8df93ad66cc40b",
  "12000": "da9bbfc72826a1dcd2d5df8ab8cd9e54da30fdc8bab29901b4f937f51f57cd9c",
  "48000": "6b0d15246e5aee77b5fd8b3381a8687914eb726140f17414e97957f4a5437ffd"
 },
 "S65535": {
  "1000": "ae6d4f92fa2ceeaffc8c5c1fa9b02001a4122e3e20d28d878bb5f3422201758e",
  "12000": "c68931a5b4a9f6aad2dd2eeafa39c84a1d0a4a3661cfb76c6bc351116febffc6",
  "48000": "c3e20f96eb0dbaf23158ba75b48ef2dd32fa92c7eb689c07c2239e0b3b31146b"
 },
 "S100000": {
  "1000": "b3d819d017291476a39fc09a1142ab7578ed0004df9e29992596a78f63aaa756",
  "12000": "2ed6992b2691c16011ceb1f77f747e9663b7d023f06d23dd2f1aa588a6a8e533",
  "48000": "f8d99d02ad4ae0e5e8beef61aeb984381f42f2fd24a60478f2e3fdb5d82a3c4d"
 },
 "S123456": {
  "1000": "c3ff3a06ca8c774c182c9a0a5b48b6c4ea57e1cabd9e37324bb2d3369cc657e7",
  "12000": "601eb09932144ccba858a1f951aa1a926e2e63d1ff60f1b3232f7f5fdcd282ba",
  "48000": "b2daf915c76205ffb0edd4617d043772608b7eab68c82a9a24c6a5e33c629486"
 },
 "S424242": {
  "1000": "bd684f4338ab0f5cde29fd99d6e70c028f6c0748bfec2450ae377c2c97c0d547",
  "12000": "f3c032110f0a844f4fe618da748c19653cb36ab5dfa4199b9528577bad78e36e",
  "48000": "3fb9cac0765491fc8d2eadac82c629dd14cfff59293f8199a30c1ba74740618d"
 },
 "S999999": {
  "1000": "d71e895e22ec0cb43da0c027f5c91c5bc26e7d55d080af81ce666e588bd1b54d",
  "12000": "731f29b41b3ce2393389e11d1dd38009e0fcbcca478fdacfd367c3fe5e8cfa14",
  "48000": "4bb13d2a33e779ea2ab873d6b151118a24570e5f84f56ce6bb3253d94cb4da5f"
 },
 "S2160289453": {
  "1000": "63b1fc244a0c7674f4510753c3c49a6963209a4df8886d079c67acdf81db2492",
  "12000": "2214e9e0be96046ac2baf8531392e5c6503735da42cff6dccb312b7a3ff504a1",
  "48000": "987ed86e0d2178d6911a4b45e510b5ef528e85d30235ebaa985a5bfd67d99b3d"
 },
 "S4294967295": {
  "1000": "a83763475bbfbc24318788d3af8c20fb6b8119a2f1163843d3436521f6a6d457",
  "12000": "3e6e969b1ce20574e3a91d959c33eb134ecd1baf8f259e5d142b77c5f540fe32",
  "48000": "9747eb69c0d67a42c10bc69032dae18253cdf07914c45ea2e1a70add071ebb59"
 }
};

const EXPECTED_PROJECTED = {
 "F1": {
  "1000": "508a9d6300c9cc7477b16a5146332ecbe41abdf4e43cf461aa3a83ccebfcdef6",
  "12000": "2d3cbb2f8b9dbe3fe44d3fbd43f10331e6520b2cc8e48361765b7dcd90de41d2",
  "48000": "d1b4e2489ea0ea183862a85e4bd0ab65f825090a84474ce505977474326db571"
 },
 "F2": {
  "1000": "44ed2da7d25f3017500199fbde06b10565ff84d2fc9a2da3f2a377433ded1831",
  "12000": "0cb50302298006f3adafed3cfcff8dcc665d59f62d0dd8d0dc6d7d885f2f3ace",
  "48000": "f849957a3adf1b8a5195a6c5bd587536f41e3c973180ca6daf6696bd8f82957d"
 },
 "S1": {
  "1000": "31ec67bbea37f2c6f7efd5bfd06d86a8a9fa24a211dca379bb6b176b09395f29",
  "12000": "f984e0c79e634444436c18bd34f30aaa0b3822e4c7f28b0a3b96d7a63484f05a",
  "48000": "e37b615bb38584f3f86e3f473da3fb0186e90f6d11058dba1807b93379977e39"
 },
 "S7": {
  "1000": "d85c4f3d9417d1e2831f670f3b860ae00f918752f13e15f34ecb2607903a6d54",
  "12000": "344dc955e6b0581f83d082038c81ec12a2ad574d87ff16ebd18f612a797e15b4",
  "48000": "2e3990922a6253bfac1e2e49cbd72948821f50d36a9a28c608950e655612fa1c"
 },
 "S42": {
  "1000": "40e7e0ae0c5a3be5446d0660a740762473b08ac871b9f5358e29f9232a15e329",
  "12000": "3c2071d93a5beca11fa800f54ad38bbea27c781859e1825e0a580c9f675432ee",
  "48000": "8bfa767fd6f327972c44305eca67797c5aca59bf64b809e5f3b46cc6d3995d82"
 },
 "S99": {
  "1000": "799de2578a73ad75ec768303a5c668b81eb62b244235bf2d09bcf61790f9808b",
  "12000": "7986c9724530b2f48e3f9566815cf64cd9c6cd1f2fd086bc7be09b05443fb2d9",
  "48000": "1c60c64866bb0b26e281d7c874992ee1b8f57585e68e02f25fbbde2011814eec"
 },
 "S123": {
  "1000": "00092a6dd6e857509645a67a45f3730c6623e9b47e7a860ffdc0a0eba7a5c902",
  "12000": "2e112ecb3d2fc98984e4b4750816544849e258a60d130dac41e3e9929186059e",
  "48000": "8f5956218436c6ef152ff86fdf1f87d106af612e6cb6aa098cf394ce81021d8b"
 },
 "S425": {
  "1000": "fcdb08cb212c3deac85d53da3b174f723e5481567cbf6dbd24e326bcf0c138c8",
  "12000": "328cae8ed876f46f1e47326c58a1a83a531536000d1cfffdf8c5619f14916ad6",
  "48000": "6135afc876eb8b518200e305e192df6126a57c6bd19f000e06cf4ea876b51ba9"
 },
 "S777": {
  "1000": "a62936ab6a18f4f71fdac219bbccb7a02a63e02f4d9bd7da18dc5a9c980c332c",
  "12000": "e49aa074b04e5e75bc9f2d08b30ba97b1b797f8c26fdb7c6927ccdad364ccf9e",
  "48000": "74bb61e18bc8863f4d49e7de37294d0eb489d46ef6a08f92c3b7181230e55052"
 },
 "S1000": {
  "1000": "efdd88719d104bb0591ac1cbc7a372075468e99044ff4a1f977d7fa935427403",
  "12000": "b7ace5d042bd77a999c3b8628a32e0b1a4bae57e9a19c6730f4a65556d453a35",
  "48000": "2124b82a92a21a881ac38ace55cdd96b89722eb3eab4bbd42b9825ce633c077e"
 },
 "S2024": {
  "1000": "242193703420e78b938d03f6f2ec24d2c67ff5e96e417d170341d1f5dc3e179c",
  "12000": "66664bba72e3ef0996d10b4f42248c4e13c37ce193de6fc0c844796960132408",
  "48000": "1ce78ad8e631c5525800742cbf56e654b3d8548f83f6e6ff4557a8fa7fe5e9e3"
 },
 "S4096": {
  "1000": "c5b559285cafc29adb5c56cc01f9e5793b8b11a79abeae9512bb1960ba5f9516",
  "12000": "a518797347232495fdab86bed1e2fdb586134c949d165464cadad984bb3f50f6",
  "48000": "239888c9047325e70d95b23aa51e7061efac5955f3054d09d2407477865d37ca"
 },
 "S9001": {
  "1000": "0b2c8ee5152719451b179cc634f1f1c159d0dd57ba856ffcd2e3aebe97438175",
  "12000": "e6048a2fdc30ebd7b0355699f36fb81b5ca5e157435bacb3edf540f93332d169",
  "48000": "49f3a3aa2316ab66eb70541af31c11fad762c37849acdeb03efdbe89bcde55e5"
 },
 "S12345": {
  "1000": "da23a440828abc80d6abdb5c962f3b68088f2f4f7c96cce4da2e0d088e81209c",
  "12000": "e64c39e4276bd4a618ce7a8e20a47bc12a8c580bdd9a65470fbdbc635a351af9",
  "48000": "0f606ad321a7e883c3635b2422a8d7a91dc497865b96aac935635bcc5ebf0ae7"
 },
 "S31337": {
  "1000": "bb0780e29c9af7fac40d445acf3c35fdfc66f8ad974697765a8df93ad66cc40b",
  "12000": "da9bbfc72826a1dcd2d5df8ab8cd9e54da30fdc8bab29901b4f937f51f57cd9c",
  "48000": "6b0d15246e5aee77b5fd8b3381a8687914eb726140f17414e97957f4a5437ffd"
 },
 "S65535": {
  "1000": "ae6d4f92fa2ceeaffc8c5c1fa9b02001a4122e3e20d28d878bb5f3422201758e",
  "12000": "c68931a5b4a9f6aad2dd2eeafa39c84a1d0a4a3661cfb76c6bc351116febffc6",
  "48000": "c3e20f96eb0dbaf23158ba75b48ef2dd32fa92c7eb689c07c2239e0b3b31146b"
 },
 "S100000": {
  "1000": "b3d819d017291476a39fc09a1142ab7578ed0004df9e29992596a78f63aaa756",
  "12000": "2ed6992b2691c16011ceb1f77f747e9663b7d023f06d23dd2f1aa588a6a8e533",
  "48000": "f8d99d02ad4ae0e5e8beef61aeb984381f42f2fd24a60478f2e3fdb5d82a3c4d"
 },
 "S123456": {
  "1000": "c3ff3a06ca8c774c182c9a0a5b48b6c4ea57e1cabd9e37324bb2d3369cc657e7",
  "12000": "601eb09932144ccba858a1f951aa1a926e2e63d1ff60f1b3232f7f5fdcd282ba",
  "48000": "b2daf915c76205ffb0edd4617d043772608b7eab68c82a9a24c6a5e33c629486"
 },
 "S424242": {
  "1000": "bd684f4338ab0f5cde29fd99d6e70c028f6c0748bfec2450ae377c2c97c0d547",
  "12000": "f3c032110f0a844f4fe618da748c19653cb36ab5dfa4199b9528577bad78e36e",
  "48000": "3fb9cac0765491fc8d2eadac82c629dd14cfff59293f8199a30c1ba74740618d"
 },
 "S999999": {
  "1000": "d71e895e22ec0cb43da0c027f5c91c5bc26e7d55d080af81ce666e588bd1b54d",
  "12000": "731f29b41b3ce2393389e11d1dd38009e0fcbcca478fdacfd367c3fe5e8cfa14",
  "48000": "4bb13d2a33e779ea2ab873d6b151118a24570e5f84f56ce6bb3253d94cb4da5f"
 },
 "S2160289453": {
  "1000": "63b1fc244a0c7674f4510753c3c49a6963209a4df8886d079c67acdf81db2492",
  "12000": "2214e9e0be96046ac2baf8531392e5c6503735da42cff6dccb312b7a3ff504a1",
  "48000": "987ed86e0d2178d6911a4b45e510b5ef528e85d30235ebaa985a5bfd67d99b3d"
 },
 "S4294967295": {
  "1000": "a83763475bbfbc24318788d3af8c20fb6b8119a2f1163843d3436521f6a6d457",
  "12000": "3e6e969b1ce20574e3a91d959c33eb134ecd1baf8f259e5d142b77c5f540fe32",
  "48000": "9747eb69c0d67a42c10bc69032dae18253cdf07914c45ea2e1a70add071ebb59"
 }
};

// Fields that may differ between natural and legacy (the allocation and its direct consequences, b1-design 10.6).
const ALLOCATION = new Set(["bees", "queen", "brood", "rulesVersion", "naturalSince", "transitionGraceUntil", "resources",
  "cellStates", "nextFlower", "stores", "events", "flowers", "delivered", "emergence", "nextWorkerId", "stats", "cells", "hive3d",
  "buildAt"]);

test("B-1 natural golden: the tables cover F1, F2 and 20 synthetic starts", () => {
  assert.deepEqual(Object.keys(EXPECTED), startIds);
  assert.deepEqual(Object.keys(EXPECTED_PROJECTED), startIds);
});

test("B-1 natural golden (a): natural against legacy, the fields the allocation cannot touch stay bit-identical", () => {
  for (const id of ["F1", "F2", "S7"]) {
    const result = compare(id, 12000);
    assert.equal(result.unaffectedDiffAt, null, id);
    for (const key of Object.keys(result.firstDiff)) assert.ok(ALLOCATION.has(key), id + ": " + key + " differs");
    for (const key of ["tick", "weatherStart", "speed", "pendingMs", "legacyReserve", "zones", "temperature", "paramsVersion", "ended"]) {
      assert.ok(!(key in result.firstDiff), id + ": " + key);
    }
  }
});

for (const id of startIds) {
  test("B-1 natural golden: " + id + " under the natural rules (full and projected)", () => {
    const state = colony.upgradeToNatural(start(id));
    let done = 0;
    for (const mark of [1000, 12000, 48000]) {
      colony.advance(state, mark - done);
      done = mark;
      assert.equal(naturalHash(state), EXPECTED[id][mark], id + " after " + mark + " ticks (full)");
      assert.equal(naturalProjectedHash(state), EXPECTED_PROJECTED[id][mark], id + " after " + mark + " ticks (projected)");
    }
  });
}
