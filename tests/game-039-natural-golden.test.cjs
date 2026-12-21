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
const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const { start, startIds } = require("../tools/sim/lib.js");
const { naturalHash, naturalProjectedHash, compare } = require("../tools/sim/golden-natural.js");

const EXPECTED = {
 "F1": {
  "1000": "6ec439a2531e0533b2ff8411126ab1cb940deebe7c99ec1a152788d61435323d",
  "12000": "849dd4006bd56438444fb33b0fd854d0ab980a578626f490e8bafffd35e44094",
  "48000": "efa75eb9a91eed352b7125962fc633a1fabca82f0a833a5f593357f5d740cdfd"
 },
 "F2": {
  "1000": "bc1ca92e3b3efdc8f753a1a9c53f6bcc4922170a0dcba3bee60dddcde92c9153",
  "12000": "4a0dc59b4d5afbb119a3440eedadad70f16601a2c351417071a252527b38e222",
  "48000": "f31d44ec22944608fdc1a4de9995b72d79f748c32b585cece9bea34e60b96a52"
 },
 "S1": {
  "1000": "7c5cc66fc1a9d63ace0ed94768a568693f43676c538dbbf79cf46cc4cfb3c058",
  "12000": "344cff78fed812bdfeb51b08d075134f7c70ab082553f08171630860c437a177",
  "48000": "732a7490b86731ec98ca54dfa1c13e50b426018f8de3f4bf49a97012684a200d"
 },
 "S7": {
  "1000": "1453439a8b7b192f5d1848df8ad2ef35928e6406ffa744e313bbb152fa7d4ed2",
  "12000": "022cb88177e3e79a6a6a8d14f5ad834d83dc3f4068c3953a2a3e433947cb3ceb",
  "48000": "737a979bf9a28b900c10d28808a022f40e8cbfcef8e014249213fda58b13909d"
 },
 "S42": {
  "1000": "9c0fb1cfafe17066709d09a2aab11095bd63c41d4cc694afecb0bf36bf5a6834",
  "12000": "1827b298b6d888612acfba268b4903cdde08dd3ddf474a1c7fb5f62e7ed0c3b3",
  "48000": "cc341956d031d5f8a2f74359a0948acd9d0083eeb416cd12359ff7cbf0bac791"
 },
 "S99": {
  "1000": "9825fdbec244bd2f4b059cec171abddc7350a85b30b46495abb50483d4c36795",
  "12000": "f7a6b97bfea3229d6bd0bcdd90fe3ff40311c9c13d1b66fd6654ec9565944d0f",
  "48000": "903ad441c2d676d6188285b8bc53263aa80adfdc6f44f584febc6c932c2248c3"
 },
 "S123": {
  "1000": "cf86d1470a0e69abb194539d0d32ae6521c0dfac0fbccc44f833710a8d6d8677",
  "12000": "a6ed2751a723609bfa7d43b0b5adae9382ee5d70404dbe79e1f599f89ee3ad31",
  "48000": "a4dc877fd9e9db61d8f2557ffa4b7b6ee49c63ac8cab6ddf0c1e90ecb0572553"
 },
 "S425": {
  "1000": "29e328040686bca6343805ecc753655dd6b6bc0fed65c0271eda677396d92494",
  "12000": "d757317f63a92af2c2cdf8b3a4876458a54851d2cac8eb97f0a9180ff90a0963",
  "48000": "07a6e81453376c7845e2a2b8f69979a55185518c98f331f7de692b2883827dbf"
 },
 "S777": {
  "1000": "74a88da422753c73e36cb1376c24d79df991da6aa91fd2356d3b8f5affffe592",
  "12000": "6640c25a98ffb62de61469d32e2a398a4967f2e49e8d38a4897357765b8ba408",
  "48000": "14d312a84b79f8b80f258a172dbcb22e99a403789337b246e569326aee8dba6c"
 },
 "S1000": {
  "1000": "6171c85eb33dcf2fbd30b0ffabc8e549a775c469b2bf447b7d15dda126e3a1e3",
  "12000": "3a8ea27c79fb0f08bc2ccb0b792b458e19d28465b418ecf117b135738e94f72e",
  "48000": "60d1397d73f9177f281a3c6412433a67d7eba5aaf57ace24a1e31a9658027f87"
 },
 "S2024": {
  "1000": "d92d16e379f04172b4464d22e01cbc07a566c6888aa38adcc3e60e0f0b3e331e",
  "12000": "2f3e26073c065c07a5a947e89b38449641bcc2baf7bfe6265bb20fe908e27204",
  "48000": "69e211ad198cde11af5f09eee5a960d40eeb9ad548214bf6913ddcb690b59826"
 },
 "S4096": {
  "1000": "41d1df6bc2b0dfe7e2bb61462a5dbc15ad9e02427cbeb6b0c59174e74d4cce2d",
  "12000": "066274195276eb2107749b8ca9779ec455e8a1b6f0c4b1b6119ccef17b18fdb7",
  "48000": "29dd4d461ae0698b766690428ded14e8e584cdb6ee884cf3f2ae66f8549b2e99"
 },
 "S9001": {
  "1000": "91cb75a5456e592f2f1c6c8d6caf01612906816815b2a334484ed9d71dda514f",
  "12000": "cf941fe825e00dc90ba23e20298c4e962b7b22be908411acd9d64eac749e1870",
  "48000": "4afaedabb1c4f1b6c552cbb2601da78855746038595d2d39e6628081d30253d4"
 },
 "S12345": {
  "1000": "a9be361713061b9d7bde05c8504f2839ecf97053a9d682475f01c89fc835fc49",
  "12000": "6f3ab881f177711b43127354ad5cc6b8e5e679eeabcba9ff9839a84b8a5e8e9b",
  "48000": "dd50c7bde08435f9047fff295009a5b55af1884b4d7523f58badb97a4a7abf93"
 },
 "S31337": {
  "1000": "71813a4f55a4dcb924ce7d46530b1ba80086142cc50ba93eec3cc60bbdfd35d9",
  "12000": "36515acef332af8bf001428b990e2895f293d07e5e88cbb24ddc81ec239601cc",
  "48000": "14dc021e004317345cae58d1f0b48bab2e564976882bc9cbfb97b5217d230d60"
 },
 "S65535": {
  "1000": "875e35ad5baa8958abd1f505750f935d52eed0e8b3d45c5b2e7469ed626cca16",
  "12000": "70f2fa4e6b5f6e4305b2dc050e849909ed3c939353b10d59946a72b05cec8128",
  "48000": "6cd5c49380a65a3d1fa605b2c7422977728a202142f508becdaecc0aa0e7575c"
 },
 "S100000": {
  "1000": "3a22e01222745aa6bafc67b0fd52e81d47ad877584f3126855675c946db8bc8b",
  "12000": "416db8d5c81ec551a7d1dfbb14275ea0636d0154089cbd367129805133cdee67",
  "48000": "7cfb958638dd9692ae083622fea421b2d61ff06bb4b58ba15ba1815bc9c8c318"
 },
 "S123456": {
  "1000": "9e63eb95b13a51bca119b0b4cfa1bf75b5e965a52f1044f0e1116c4a1863f706",
  "12000": "ba57a5458d09f388d5e7d63bf555b3a3684a6cb09d82815c920b86254a4dc779",
  "48000": "e3c307d7782ec68d57400b12a756962f7c97d3f4d72336ba2d9441b1acb5bdc5"
 },
 "S424242": {
  "1000": "fd4293195882266099ad7281bb25eeca38ba01c4fee67ee469568004337831c7",
  "12000": "90a50b346968c9c7f57b1189af8816c0d4a29b50c9ccc64b9735b9260e6718a5",
  "48000": "96793fa73c414fabadb7f4e86599ffd09b6598ca2c8b5078a75a664e88222efc"
 },
 "S999999": {
  "1000": "bff260227225e2747d37e696cdbba5c15e2304d6dcd1fc95ccd922733a85cd44",
  "12000": "e7458215e33747337cbe44e23334353e16c45f2b7c424365658640fb12aa492a",
  "48000": "91fcb1e8db0a09c3001d63e0d40a6fc81aeb37ef6135f5835d727ff01de09db7"
 },
 "S2160289453": {
  "1000": "7d892630d1a1176360f0c000c6020c1aa4dfabeb938c809449684c7dc74ff00b",
  "12000": "86aaa29d3bd7193e97076a1b79eb76a3d875b14c3826c76963f5d46f48268151",
  "48000": "f768974194f5c7e0ef55c7c6e442f684458dac3f93597145f48c1e15aa48af00"
 },
 "S4294967295": {
  "1000": "fee5c4b7bc3b5f4a30fcfddbb974db35ff8c9d976d0ff5a28c6aecc266d50d98",
  "12000": "95fc3119ea77b1b17c6e2eb6f6919a0e215a163bff2778947e7fbc54eaef6ca4",
  "48000": "fd3f74f29c8f4342a46f9efa14dfe5721e1ba0bfe5e744530b0a18b8e774f311"
 }
};

const EXPECTED_PROJECTED = {
 "F1": {
  "1000": "f0699360e09faf5365a90ae68fd2c07074dfe0dc8498747a3e9517a3c8f6f615",
  "12000": "ec8072f0fd32553f0f513da5653d66b2db808f8ddff9f4c49e8a0aa2e8d31542",
  "48000": "a45d3a117065d14c985bd5ff77b6393091612b4606195b692e20fe8e6ef6d05a"
 },
 "F2": {
  "1000": "d361f130627aa437543ce66490c2483e95dfd6c865a0615bc3639a71b3ac869d",
  "12000": "5e972826ae624d139e2e27dbf530f5717f114deb5cffa2e843cbc1baf5302650",
  "48000": "2045a0ea329933a6c5910a016ec821394acc33c2fbb54154f0cd5fa344c28a3e"
 },
 "S1": {
  "1000": "7c5cc66fc1a9d63ace0ed94768a568693f43676c538dbbf79cf46cc4cfb3c058",
  "12000": "344cff78fed812bdfeb51b08d075134f7c70ab082553f08171630860c437a177",
  "48000": "732a7490b86731ec98ca54dfa1c13e50b426018f8de3f4bf49a97012684a200d"
 },
 "S7": {
  "1000": "1453439a8b7b192f5d1848df8ad2ef35928e6406ffa744e313bbb152fa7d4ed2",
  "12000": "022cb88177e3e79a6a6a8d14f5ad834d83dc3f4068c3953a2a3e433947cb3ceb",
  "48000": "737a979bf9a28b900c10d28808a022f40e8cbfcef8e014249213fda58b13909d"
 },
 "S42": {
  "1000": "9c0fb1cfafe17066709d09a2aab11095bd63c41d4cc694afecb0bf36bf5a6834",
  "12000": "1827b298b6d888612acfba268b4903cdde08dd3ddf474a1c7fb5f62e7ed0c3b3",
  "48000": "cc341956d031d5f8a2f74359a0948acd9d0083eeb416cd12359ff7cbf0bac791"
 },
 "S99": {
  "1000": "9825fdbec244bd2f4b059cec171abddc7350a85b30b46495abb50483d4c36795",
  "12000": "f7a6b97bfea3229d6bd0bcdd90fe3ff40311c9c13d1b66fd6654ec9565944d0f",
  "48000": "903ad441c2d676d6188285b8bc53263aa80adfdc6f44f584febc6c932c2248c3"
 },
 "S123": {
  "1000": "cf86d1470a0e69abb194539d0d32ae6521c0dfac0fbccc44f833710a8d6d8677",
  "12000": "a6ed2751a723609bfa7d43b0b5adae9382ee5d70404dbe79e1f599f89ee3ad31",
  "48000": "a4dc877fd9e9db61d8f2557ffa4b7b6ee49c63ac8cab6ddf0c1e90ecb0572553"
 },
 "S425": {
  "1000": "29e328040686bca6343805ecc753655dd6b6bc0fed65c0271eda677396d92494",
  "12000": "d757317f63a92af2c2cdf8b3a4876458a54851d2cac8eb97f0a9180ff90a0963",
  "48000": "07a6e81453376c7845e2a2b8f69979a55185518c98f331f7de692b2883827dbf"
 },
 "S777": {
  "1000": "74a88da422753c73e36cb1376c24d79df991da6aa91fd2356d3b8f5affffe592",
  "12000": "6640c25a98ffb62de61469d32e2a398a4967f2e49e8d38a4897357765b8ba408",
  "48000": "14d312a84b79f8b80f258a172dbcb22e99a403789337b246e569326aee8dba6c"
 },
 "S1000": {
  "1000": "6171c85eb33dcf2fbd30b0ffabc8e549a775c469b2bf447b7d15dda126e3a1e3",
  "12000": "3a8ea27c79fb0f08bc2ccb0b792b458e19d28465b418ecf117b135738e94f72e",
  "48000": "60d1397d73f9177f281a3c6412433a67d7eba5aaf57ace24a1e31a9658027f87"
 },
 "S2024": {
  "1000": "d92d16e379f04172b4464d22e01cbc07a566c6888aa38adcc3e60e0f0b3e331e",
  "12000": "2f3e26073c065c07a5a947e89b38449641bcc2baf7bfe6265bb20fe908e27204",
  "48000": "69e211ad198cde11af5f09eee5a960d40eeb9ad548214bf6913ddcb690b59826"
 },
 "S4096": {
  "1000": "41d1df6bc2b0dfe7e2bb61462a5dbc15ad9e02427cbeb6b0c59174e74d4cce2d",
  "12000": "066274195276eb2107749b8ca9779ec455e8a1b6f0c4b1b6119ccef17b18fdb7",
  "48000": "29dd4d461ae0698b766690428ded14e8e584cdb6ee884cf3f2ae66f8549b2e99"
 },
 "S9001": {
  "1000": "91cb75a5456e592f2f1c6c8d6caf01612906816815b2a334484ed9d71dda514f",
  "12000": "cf941fe825e00dc90ba23e20298c4e962b7b22be908411acd9d64eac749e1870",
  "48000": "4afaedabb1c4f1b6c552cbb2601da78855746038595d2d39e6628081d30253d4"
 },
 "S12345": {
  "1000": "a9be361713061b9d7bde05c8504f2839ecf97053a9d682475f01c89fc835fc49",
  "12000": "6f3ab881f177711b43127354ad5cc6b8e5e679eeabcba9ff9839a84b8a5e8e9b",
  "48000": "dd50c7bde08435f9047fff295009a5b55af1884b4d7523f58badb97a4a7abf93"
 },
 "S31337": {
  "1000": "71813a4f55a4dcb924ce7d46530b1ba80086142cc50ba93eec3cc60bbdfd35d9",
  "12000": "36515acef332af8bf001428b990e2895f293d07e5e88cbb24ddc81ec239601cc",
  "48000": "14dc021e004317345cae58d1f0b48bab2e564976882bc9cbfb97b5217d230d60"
 },
 "S65535": {
  "1000": "875e35ad5baa8958abd1f505750f935d52eed0e8b3d45c5b2e7469ed626cca16",
  "12000": "70f2fa4e6b5f6e4305b2dc050e849909ed3c939353b10d59946a72b05cec8128",
  "48000": "6cd5c49380a65a3d1fa605b2c7422977728a202142f508becdaecc0aa0e7575c"
 },
 "S100000": {
  "1000": "3a22e01222745aa6bafc67b0fd52e81d47ad877584f3126855675c946db8bc8b",
  "12000": "416db8d5c81ec551a7d1dfbb14275ea0636d0154089cbd367129805133cdee67",
  "48000": "7cfb958638dd9692ae083622fea421b2d61ff06bb4b58ba15ba1815bc9c8c318"
 },
 "S123456": {
  "1000": "9e63eb95b13a51bca119b0b4cfa1bf75b5e965a52f1044f0e1116c4a1863f706",
  "12000": "ba57a5458d09f388d5e7d63bf555b3a3684a6cb09d82815c920b86254a4dc779",
  "48000": "e3c307d7782ec68d57400b12a756962f7c97d3f4d72336ba2d9441b1acb5bdc5"
 },
 "S424242": {
  "1000": "fd4293195882266099ad7281bb25eeca38ba01c4fee67ee469568004337831c7",
  "12000": "90a50b346968c9c7f57b1189af8816c0d4a29b50c9ccc64b9735b9260e6718a5",
  "48000": "96793fa73c414fabadb7f4e86599ffd09b6598ca2c8b5078a75a664e88222efc"
 },
 "S999999": {
  "1000": "bff260227225e2747d37e696cdbba5c15e2304d6dcd1fc95ccd922733a85cd44",
  "12000": "e7458215e33747337cbe44e23334353e16c45f2b7c424365658640fb12aa492a",
  "48000": "91fcb1e8db0a09c3001d63e0d40a6fc81aeb37ef6135f5835d727ff01de09db7"
 },
 "S2160289453": {
  "1000": "7d892630d1a1176360f0c000c6020c1aa4dfabeb938c809449684c7dc74ff00b",
  "12000": "86aaa29d3bd7193e97076a1b79eb76a3d875b14c3826c76963f5d46f48268151",
  "48000": "f768974194f5c7e0ef55c7c6e442f684458dac3f93597145f48c1e15aa48af00"
 },
 "S4294967295": {
  "1000": "fee5c4b7bc3b5f4a30fcfddbb974db35ff8c9d976d0ff5a28c6aecc266d50d98",
  "12000": "95fc3119ea77b1b17c6e2eb6f6919a0e215a163bff2778947e7fbc54eaef6ca4",
  "48000": "fd3f74f29c8f4342a46f9efa14dfe5721e1ba0bfe5e744530b0a18b8e774f311"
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
