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
const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const { start, startIds } = require("../tools/sim/lib.js");
const { naturalHash, naturalProjectedHash, compare } = require("../tools/sim/golden-natural.js");

const EXPECTED = {
 "F1": {
  "1000": "e71970a3cb3911e7e1d91fc76ad99c5cde39778ef60711bd3fa03aabf6f92158",
  "12000": "b4b3526c50d81c2b3b116d70a32e90ab23c9930b5277f0864138f53397565f19",
  "48000": "31c48807ca886f7b1038e6ac8277e8227e010557ef9fa5fd69bb576984c2bb02"
 },
 "F2": {
  "1000": "dd68b33fecd6487ad9b72c6f6cd1bc8ecebf8c62b69ad6829d88d643201bbd87",
  "12000": "a0b2e4d32a1d8e2448dc87a3ba99942d9604f14d74a6b289d49d0c440641b7f9",
  "48000": "d252575bad0832e2da3eb52165bbc414e3c4472727381b2b07a19f99c8a17996"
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
  "1000": "4a1bc8374dd57b400f86da769dd509efe40ac902ed660b6ba5004ddb2e7ed21b",
  "12000": "6640c25a98ffb62de61469d32e2a398a4967f2e49e8d38a4897357765b8ba408",
  "48000": "14d312a84b79f8b80f258a172dbcb22e99a403789337b246e569326aee8dba6c"
 },
 "S1000": {
  "1000": "d481976036c44b6ec2f6775c3d2f3a18a7770a4f978689db029a23b21489b475",
  "12000": "3a8ea27c79fb0f08bc2ccb0b792b458e19d28465b418ecf117b135738e94f72e",
  "48000": "60d1397d73f9177f281a3c6412433a67d7eba5aaf57ace24a1e31a9658027f87"
 },
 "S2024": {
  "1000": "d92d16e379f04172b4464d22e01cbc07a566c6888aa38adcc3e60e0f0b3e331e",
  "12000": "2f3e26073c065c07a5a947e89b38449641bcc2baf7bfe6265bb20fe908e27204",
  "48000": "69e211ad198cde11af5f09eee5a960d40eeb9ad548214bf6913ddcb690b59826"
 },
 "S4096": {
  "1000": "49b920e1a292ce8da308bda4fc6ed6c6d007964c4af512dcfa5ac8b622ad130e",
  "12000": "066274195276eb2107749b8ca9779ec455e8a1b6f0c4b1b6119ccef17b18fdb7",
  "48000": "29dd4d461ae0698b766690428ded14e8e584cdb6ee884cf3f2ae66f8549b2e99"
 },
 "S9001": {
  "1000": "68e12875719aff9d7aa9e53950706ef1e31da26475c519d1c0caed33785291d6",
  "12000": "aeba5f88a387e64bd99f9600acd9595fb7a2d34b7eaf54130362d92b05544b93",
  "48000": "bd61ca352d1c4ebf8b6e7b05ee6a95c22d14e57efaa62f20135400ed9600fa77"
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
  "1000": "c8d9507d2468557bd16adcbea131b7dfc70303b3d5c03aa01b4957257e185fb7",
  "12000": "398d8ebfac4473644bdfd99e2f65b26d34e0b5dabb7c41395e07858acb6b5dc9",
  "48000": "fed3011574a407a38ec16308f6613d846f3530b5732362df61664621d5e97477"
 },
 "S100000": {
  "1000": "84347e47c034cb4387b71c691d2be0e1f3965298762e6b19f0ce8b06037ad654",
  "12000": "416db8d5c81ec551a7d1dfbb14275ea0636d0154089cbd367129805133cdee67",
  "48000": "7cfb958638dd9692ae083622fea421b2d61ff06bb4b58ba15ba1815bc9c8c318"
 },
 "S123456": {
  "1000": "9e63eb95b13a51bca119b0b4cfa1bf75b5e965a52f1044f0e1116c4a1863f706",
  "12000": "ba57a5458d09f388d5e7d63bf555b3a3684a6cb09d82815c920b86254a4dc779",
  "48000": "e3c307d7782ec68d57400b12a756962f7c97d3f4d72336ba2d9441b1acb5bdc5"
 },
 "S424242": {
  "1000": "eee57f3bb925eaf46d6c9a413b6c7e13c6c098ce65e4ade2a801fc44dcfd8b0b",
  "12000": "7a9deb9da48e0941792b58d7ab42a464ea7ad1d6d6611a9d0894d5052260c8f7",
  "48000": "4e4fb9482d017af7ff43ce327247f1f4987de4da77828a6fa1269d04e1b221bb"
 },
 "S999999": {
  "1000": "89cd46719b7f0e2bf030da6bef7f0d650df6bdb09e28a195f1c541765473d586",
  "12000": "e7458215e33747337cbe44e23334353e16c45f2b7c424365658640fb12aa492a",
  "48000": "91fcb1e8db0a09c3001d63e0d40a6fc81aeb37ef6135f5835d727ff01de09db7"
 },
 "S2160289453": {
  "1000": "fc028e319c73500c7de8f1d08f82c257e2ea995b68879504f1677ed712c12131",
  "12000": "64599790a2637bfb39fa3ef8fe37ced21229760767838c112cf16519463b9872",
  "48000": "8244e7a205430ce18f5d6920f2f5c4b1d67c27bae16fb3597973dfa0a9769b5a"
 },
 "S4294967295": {
  "1000": "fee5c4b7bc3b5f4a30fcfddbb974db35ff8c9d976d0ff5a28c6aecc266d50d98",
  "12000": "95fc3119ea77b1b17c6e2eb6f6919a0e215a163bff2778947e7fbc54eaef6ca4",
  "48000": "fd3f74f29c8f4342a46f9efa14dfe5721e1ba0bfe5e744530b0a18b8e774f311"
 }
};

const EXPECTED_PROJECTED = {
 "F1": {
  "1000": "6dfe1db5b86f3127710ccb1868151ebc9322ae02c0e1356aa0c18a85c8b9460c",
  "12000": "bbd7aa6f59d1283263f56a76243996a43b3bb706233e327ef9f54e8d50066168",
  "48000": "a2569468f5a02d7a710b8a7195becfb96bc1d890437dec89a80ac189ae8ad91b"
 },
 "F2": {
  "1000": "13440f0eb07de4f4186799d92272eaae4a212b6ccf2d27fc6a203c2f7426ef54",
  "12000": "089d71e4e9989006aba5f3d2b3bd1761d736d6858be23e824c52f2420b05acf9",
  "48000": "8ab4fd3852f84c92437c337a216d638eea88e77bdfffb8e7b44a8835b99ad7aa"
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
  "1000": "4a1bc8374dd57b400f86da769dd509efe40ac902ed660b6ba5004ddb2e7ed21b",
  "12000": "6640c25a98ffb62de61469d32e2a398a4967f2e49e8d38a4897357765b8ba408",
  "48000": "14d312a84b79f8b80f258a172dbcb22e99a403789337b246e569326aee8dba6c"
 },
 "S1000": {
  "1000": "d481976036c44b6ec2f6775c3d2f3a18a7770a4f978689db029a23b21489b475",
  "12000": "3a8ea27c79fb0f08bc2ccb0b792b458e19d28465b418ecf117b135738e94f72e",
  "48000": "60d1397d73f9177f281a3c6412433a67d7eba5aaf57ace24a1e31a9658027f87"
 },
 "S2024": {
  "1000": "d92d16e379f04172b4464d22e01cbc07a566c6888aa38adcc3e60e0f0b3e331e",
  "12000": "2f3e26073c065c07a5a947e89b38449641bcc2baf7bfe6265bb20fe908e27204",
  "48000": "69e211ad198cde11af5f09eee5a960d40eeb9ad548214bf6913ddcb690b59826"
 },
 "S4096": {
  "1000": "49b920e1a292ce8da308bda4fc6ed6c6d007964c4af512dcfa5ac8b622ad130e",
  "12000": "066274195276eb2107749b8ca9779ec455e8a1b6f0c4b1b6119ccef17b18fdb7",
  "48000": "29dd4d461ae0698b766690428ded14e8e584cdb6ee884cf3f2ae66f8549b2e99"
 },
 "S9001": {
  "1000": "68e12875719aff9d7aa9e53950706ef1e31da26475c519d1c0caed33785291d6",
  "12000": "aeba5f88a387e64bd99f9600acd9595fb7a2d34b7eaf54130362d92b05544b93",
  "48000": "bd61ca352d1c4ebf8b6e7b05ee6a95c22d14e57efaa62f20135400ed9600fa77"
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
  "1000": "c8d9507d2468557bd16adcbea131b7dfc70303b3d5c03aa01b4957257e185fb7",
  "12000": "398d8ebfac4473644bdfd99e2f65b26d34e0b5dabb7c41395e07858acb6b5dc9",
  "48000": "fed3011574a407a38ec16308f6613d846f3530b5732362df61664621d5e97477"
 },
 "S100000": {
  "1000": "84347e47c034cb4387b71c691d2be0e1f3965298762e6b19f0ce8b06037ad654",
  "12000": "416db8d5c81ec551a7d1dfbb14275ea0636d0154089cbd367129805133cdee67",
  "48000": "7cfb958638dd9692ae083622fea421b2d61ff06bb4b58ba15ba1815bc9c8c318"
 },
 "S123456": {
  "1000": "9e63eb95b13a51bca119b0b4cfa1bf75b5e965a52f1044f0e1116c4a1863f706",
  "12000": "ba57a5458d09f388d5e7d63bf555b3a3684a6cb09d82815c920b86254a4dc779",
  "48000": "e3c307d7782ec68d57400b12a756962f7c97d3f4d72336ba2d9441b1acb5bdc5"
 },
 "S424242": {
  "1000": "eee57f3bb925eaf46d6c9a413b6c7e13c6c098ce65e4ade2a801fc44dcfd8b0b",
  "12000": "7a9deb9da48e0941792b58d7ab42a464ea7ad1d6d6611a9d0894d5052260c8f7",
  "48000": "4e4fb9482d017af7ff43ce327247f1f4987de4da77828a6fa1269d04e1b221bb"
 },
 "S999999": {
  "1000": "89cd46719b7f0e2bf030da6bef7f0d650df6bdb09e28a195f1c541765473d586",
  "12000": "e7458215e33747337cbe44e23334353e16c45f2b7c424365658640fb12aa492a",
  "48000": "91fcb1e8db0a09c3001d63e0d40a6fc81aeb37ef6135f5835d727ff01de09db7"
 },
 "S2160289453": {
  "1000": "fc028e319c73500c7de8f1d08f82c257e2ea995b68879504f1677ed712c12131",
  "12000": "64599790a2637bfb39fa3ef8fe37ced21229760767838c112cf16519463b9872",
  "48000": "8244e7a205430ce18f5d6920f2f5c4b1d67c27bae16fb3597973dfa0a9769b5a"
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
