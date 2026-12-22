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
const { test } = require("node:test");
const assert = require("node:assert/strict");
const colony = require("../src/colony.js");
const { start, startIds } = require("../tools/sim/lib.js");
const { naturalHash, naturalProjectedHash, compare } = require("../tools/sim/golden-natural.js");

const EXPECTED = {
 "F1": {
  "1000": "acdc0a9b8c7b66640c0660b033443049363ca61d28b9ba0c7435cd4777d734ea",
  "12000": "e7c5269e32b28b02533407959d01562f8179ec56f6d6961bb91d7ceb58799532",
  "48000": "c720cb04c397a3873762a950926347aa3e7ec4e1928c93649ab316eb4477bd8b"
 },
 "F2": {
  "1000": "9b3e18cc798eb01093e779a254f94f8caf6c053d8ae31ea8111c77141d31ed07",
  "12000": "38f7bfec5f15773731bca2950c63a173812122404983113a53384c61ca8f3e23",
  "48000": "8c0720866f84b091ae211bf702ec8a518f43ba279f11b75964635c9999939f0f"
 },
 "S1": {
  "1000": "76c0ea47b085ceb2af10fe16c4eac3e2e7d5301384590511b3b31989c03bb69a",
  "12000": "f5ba0ae4817a518d25606ce20ca57e8b3a442e8bff58b8e84de80cff054c0883",
  "48000": "59a54787f2a90a8941309fdeb37adda2283933371a92013b8fa2b611846c8d7f"
 },
 "S7": {
  "1000": "0d68c02656697e9a0295f179e527e67e01e8067605f23293989d5ef1a578f393",
  "12000": "404374ee1e930537d19a310800682701a2473c30f941046a11977fbd59ce4b70",
  "48000": "2e2b2a9953a93e6afa569b8bdcdef31848740b9fc35e69e3133fb8de833869c8"
 },
 "S42": {
  "1000": "cb938e9796b8fa6925210ef1e5a72a3b1b44ee715cb0539b91fc843ed0543a9b",
  "12000": "b14d20d6c94506cf87fcf6e3a2d170d292bb18d0b07bc33a2a49cc016672f31f",
  "48000": "ff590b82be3530050b26d0281d9c0e73cc2a990ffb718a1b2de163d8981603e4"
 },
 "S99": {
  "1000": "0d0b9c0c51010255e9a2b351d39e47a9877674dabd0fbb974ead94311608bc81",
  "12000": "750a0a0d8c8be9e762cfb34666d2f3ace196846a2cc1d21b6513d716130c1acb",
  "48000": "8d85c63f8faa5fee4f71982a9df11d24fd6afd035ae1aaac225a0d4b8d19171b"
 },
 "S123": {
  "1000": "feb1c0c3abbf35e3ea0006621c1dbbff54f302aed50a06aa3aea53c80903b280",
  "12000": "e55d3ce0d7fff3f1f308f2803f6e3bdc7e37b6a4dd86e8a03dedd772320a5903",
  "48000": "456b241b22ad51bc470bfcb3308d17629572e2be0d35d451fe1c1281edb0ee5f"
 },
 "S425": {
  "1000": "84f888dff37ce94d505488cc4e426099de7d8583613fb329fe5553ea282e00a5",
  "12000": "bd680fc22c64bd6bc38fc2cae42bab4e9cde827763302a04ce4afe55ce46abe7",
  "48000": "dc6ceac7de1c9db6cfe961fbc06b35b07dc7ce5d6c21915aa6a7815b5dde5254"
 },
 "S777": {
  "1000": "edc5fa1d9ff52034404d389dfa1b0a99ad1563f77e61b938bd748660afe191ac",
  "12000": "a8029855808a0df895af519078ed194d63bf35954bde2ab14d3faded7a9b7011",
  "48000": "a5378f4179d84c506d511eafacfa74f058c6f57aedeca2a47c12e79660d23d66"
 },
 "S1000": {
  "1000": "613be9f2e696771be81ba9bcf494e7d8c77032220924085f06f1a795fe136b56",
  "12000": "c03d21cf4e377a59053d327b332df6682dab1b2e757c63e8da1ab1e22830757c",
  "48000": "1947aa4c82d76ebaa6879cd6e1175381fda2308f5cf21bb93f447853cc976f23"
 },
 "S2024": {
  "1000": "3e0393bc9ccc1b3d82b45facef90ebf41feff3659cccdf2866396b2136f371e9",
  "12000": "0d375f8f0b35485633a04d01c863277f5f9c0e65df97899990e2ed291b62fc29",
  "48000": "1ce78ad8e631c5525800742cbf56e654b3d8548f83f6e6ff4557a8fa7fe5e9e3"
 },
 "S4096": {
  "1000": "9a49b332e58e0863c59f0741a91d823d2fa8cb7512224c9a337df5d60204df28",
  "12000": "1f8754347b41bf5a8a45c85933f7902f5e1c0a8613f88301e5bf2188b85cda1d",
  "48000": "e9739053eb92809902c9eaba6afd13ca2606a4b269088c45ae3a50063ad7660b"
 },
 "S9001": {
  "1000": "04eeeb12f613d994b8f773ffa2d495da0198512fef734ac5119c68832aa99c14",
  "12000": "1a778fedfd0c9cdeacc93796519fdf39d038419866a78ffca7b97442095c6c44",
  "48000": "6b9460febd83195cfde99259c90245a1d93f19db70812ea98250297249d418d9"
 },
 "S12345": {
  "1000": "a2cfbf912e8d1131284108bb2365817ce81491d24ea0ee6f21d99c6fd8ac2ab6",
  "12000": "bd45a17a2e3a5ff5980d28a07798c4e5a3391dbdadc724d85f8366946461999f",
  "48000": "1674a9d739ff6fb6e222e6f0737508d640757454f3bd82ca1588351c07b51095"
 },
 "S31337": {
  "1000": "2b31dcfb1b4058e92ca194db61654bafbab544ef1804dc9b068378a2607f4f54",
  "12000": "a76158b0d0a19fd05661bfe9749cb957a55af73fcc2ddaec3c4cb76c9a502658",
  "48000": "a0a2165f40c052dda5f17c8378e0b3efe917962749d4129ce495934d520307eb"
 },
 "S65535": {
  "1000": "5f23b56a32d5d0c1c78694cc88cc63795d33ae7ba873c1a4cb76fd35a8bf1740",
  "12000": "1a239f171636f71f200f30dbaf64163bdaf24db519a8f6d4aee588e828115fcb",
  "48000": "e79f945094adb74af1a5441ddfbd5fdff4c2cef2193c402223114fcd1c8611dd"
 },
 "S100000": {
  "1000": "5461f73f7965fa21559c5b23ce3657cca802304d344e388a2df8560391a2ea15",
  "12000": "b113afa3fe4a7cf34d38b19f4f3c2d393538024c79ac628dbcdd848a9ea24cbb",
  "48000": "1be445f2d90508f25469473c542368d84e13d0a0232fee2060a3afe183409039"
 },
 "S123456": {
  "1000": "e8df350df76c89598989b0e7c6aff2a36a3c8a7d3e487dd228bcbc10453ea8c0",
  "12000": "cf1a1a6f2d3f6283f5f86d3a532d6d68d40d7aac8925316832fe9cb21556523e",
  "48000": "a6e76063302b038896dcc9cee94c7651a982c902cb574e2846743d0eb8796c05"
 },
 "S424242": {
  "1000": "e5cdfc61c94691bd98ecd33f0546cdc444cb6aa943ba58ee5d009b42e9e87624",
  "12000": "facdf7633b7abff83e6b92d0738e6ab1db3a27b29a4eff5867f57c2802b66861",
  "48000": "3fb9cac0765491fc8d2eadac82c629dd14cfff59293f8199a30c1ba74740618d"
 },
 "S999999": {
  "1000": "0dac937f77f98b773b26c70a52fae8999aa1c6805323027f4b65334f28391204",
  "12000": "f1dca63c42f5c359aae1441552f409429a48d2cf8ff6c1563963675dba6df8e5",
  "48000": "4bb13d2a33e779ea2ab873d6b151118a24570e5f84f56ce6bb3253d94cb4da5f"
 },
 "S2160289453": {
  "1000": "fae842578cd073a11d9e2be7081cb77f8990a034a209cfc6e36b7178dd58233d",
  "12000": "22f084c14856289f2d606215181ff8eac6fd48a1576a2d9db46af3a9ce8f752a",
  "48000": "4dc4e22e07ec3dd908dac05e2a2f4b89581840205601f91bace6ceebbe0f5d6b"
 },
 "S4294967295": {
  "1000": "b329656f1d310615b98c2332f5079c1c1161f8443fb0a6bf4bcd92074b35f6f0",
  "12000": "ec8b4d88384a7ed0d0f8d00122b43e0852a4b10655a0e42adada97a69c5ed37c",
  "48000": "f1b09c07373769b6d4e5e64b5078106940da4996808a8bd707631d8a536921f7"
 }
};

const EXPECTED_PROJECTED = {
 "F1": {
  "1000": "aefa7b5fb09cb7fefe7487dbef40c3f8870f5ce1d3339cf79c696431b51f4ee3",
  "12000": "5fdf68acf02b59cb6492e51fe0b41762d9d602aba068701c087ea97cd3ba434d",
  "48000": "796983f268d7f544cb68d56d41d50480c459fd937b040e41836b63508eab810a"
 },
 "F2": {
  "1000": "bfb2ea5c86cd9e14dda0d8f148b077a71a41a3b650b7c9079a6e436c9b99d32b",
  "12000": "17857ab783eaa19e96bb9c028bd41d3aa1256d7a6e9c5cde51537fe2f8003e5f",
  "48000": "42ecb66713b2f590fc6e1bcd7ca17fb095f06eb714e71396b473b492f6e85713"
 },
 "S1": {
  "1000": "76c0ea47b085ceb2af10fe16c4eac3e2e7d5301384590511b3b31989c03bb69a",
  "12000": "f5ba0ae4817a518d25606ce20ca57e8b3a442e8bff58b8e84de80cff054c0883",
  "48000": "59a54787f2a90a8941309fdeb37adda2283933371a92013b8fa2b611846c8d7f"
 },
 "S7": {
  "1000": "0d68c02656697e9a0295f179e527e67e01e8067605f23293989d5ef1a578f393",
  "12000": "404374ee1e930537d19a310800682701a2473c30f941046a11977fbd59ce4b70",
  "48000": "2e2b2a9953a93e6afa569b8bdcdef31848740b9fc35e69e3133fb8de833869c8"
 },
 "S42": {
  "1000": "cb938e9796b8fa6925210ef1e5a72a3b1b44ee715cb0539b91fc843ed0543a9b",
  "12000": "b14d20d6c94506cf87fcf6e3a2d170d292bb18d0b07bc33a2a49cc016672f31f",
  "48000": "ff590b82be3530050b26d0281d9c0e73cc2a990ffb718a1b2de163d8981603e4"
 },
 "S99": {
  "1000": "0d0b9c0c51010255e9a2b351d39e47a9877674dabd0fbb974ead94311608bc81",
  "12000": "750a0a0d8c8be9e762cfb34666d2f3ace196846a2cc1d21b6513d716130c1acb",
  "48000": "8d85c63f8faa5fee4f71982a9df11d24fd6afd035ae1aaac225a0d4b8d19171b"
 },
 "S123": {
  "1000": "feb1c0c3abbf35e3ea0006621c1dbbff54f302aed50a06aa3aea53c80903b280",
  "12000": "e55d3ce0d7fff3f1f308f2803f6e3bdc7e37b6a4dd86e8a03dedd772320a5903",
  "48000": "456b241b22ad51bc470bfcb3308d17629572e2be0d35d451fe1c1281edb0ee5f"
 },
 "S425": {
  "1000": "84f888dff37ce94d505488cc4e426099de7d8583613fb329fe5553ea282e00a5",
  "12000": "bd680fc22c64bd6bc38fc2cae42bab4e9cde827763302a04ce4afe55ce46abe7",
  "48000": "dc6ceac7de1c9db6cfe961fbc06b35b07dc7ce5d6c21915aa6a7815b5dde5254"
 },
 "S777": {
  "1000": "edc5fa1d9ff52034404d389dfa1b0a99ad1563f77e61b938bd748660afe191ac",
  "12000": "a8029855808a0df895af519078ed194d63bf35954bde2ab14d3faded7a9b7011",
  "48000": "a5378f4179d84c506d511eafacfa74f058c6f57aedeca2a47c12e79660d23d66"
 },
 "S1000": {
  "1000": "613be9f2e696771be81ba9bcf494e7d8c77032220924085f06f1a795fe136b56",
  "12000": "c03d21cf4e377a59053d327b332df6682dab1b2e757c63e8da1ab1e22830757c",
  "48000": "1947aa4c82d76ebaa6879cd6e1175381fda2308f5cf21bb93f447853cc976f23"
 },
 "S2024": {
  "1000": "3e0393bc9ccc1b3d82b45facef90ebf41feff3659cccdf2866396b2136f371e9",
  "12000": "0d375f8f0b35485633a04d01c863277f5f9c0e65df97899990e2ed291b62fc29",
  "48000": "1ce78ad8e631c5525800742cbf56e654b3d8548f83f6e6ff4557a8fa7fe5e9e3"
 },
 "S4096": {
  "1000": "9a49b332e58e0863c59f0741a91d823d2fa8cb7512224c9a337df5d60204df28",
  "12000": "1f8754347b41bf5a8a45c85933f7902f5e1c0a8613f88301e5bf2188b85cda1d",
  "48000": "e9739053eb92809902c9eaba6afd13ca2606a4b269088c45ae3a50063ad7660b"
 },
 "S9001": {
  "1000": "04eeeb12f613d994b8f773ffa2d495da0198512fef734ac5119c68832aa99c14",
  "12000": "1a778fedfd0c9cdeacc93796519fdf39d038419866a78ffca7b97442095c6c44",
  "48000": "6b9460febd83195cfde99259c90245a1d93f19db70812ea98250297249d418d9"
 },
 "S12345": {
  "1000": "a2cfbf912e8d1131284108bb2365817ce81491d24ea0ee6f21d99c6fd8ac2ab6",
  "12000": "bd45a17a2e3a5ff5980d28a07798c4e5a3391dbdadc724d85f8366946461999f",
  "48000": "1674a9d739ff6fb6e222e6f0737508d640757454f3bd82ca1588351c07b51095"
 },
 "S31337": {
  "1000": "2b31dcfb1b4058e92ca194db61654bafbab544ef1804dc9b068378a2607f4f54",
  "12000": "a76158b0d0a19fd05661bfe9749cb957a55af73fcc2ddaec3c4cb76c9a502658",
  "48000": "a0a2165f40c052dda5f17c8378e0b3efe917962749d4129ce495934d520307eb"
 },
 "S65535": {
  "1000": "5f23b56a32d5d0c1c78694cc88cc63795d33ae7ba873c1a4cb76fd35a8bf1740",
  "12000": "1a239f171636f71f200f30dbaf64163bdaf24db519a8f6d4aee588e828115fcb",
  "48000": "e79f945094adb74af1a5441ddfbd5fdff4c2cef2193c402223114fcd1c8611dd"
 },
 "S100000": {
  "1000": "5461f73f7965fa21559c5b23ce3657cca802304d344e388a2df8560391a2ea15",
  "12000": "b113afa3fe4a7cf34d38b19f4f3c2d393538024c79ac628dbcdd848a9ea24cbb",
  "48000": "1be445f2d90508f25469473c542368d84e13d0a0232fee2060a3afe183409039"
 },
 "S123456": {
  "1000": "e8df350df76c89598989b0e7c6aff2a36a3c8a7d3e487dd228bcbc10453ea8c0",
  "12000": "cf1a1a6f2d3f6283f5f86d3a532d6d68d40d7aac8925316832fe9cb21556523e",
  "48000": "a6e76063302b038896dcc9cee94c7651a982c902cb574e2846743d0eb8796c05"
 },
 "S424242": {
  "1000": "e5cdfc61c94691bd98ecd33f0546cdc444cb6aa943ba58ee5d009b42e9e87624",
  "12000": "facdf7633b7abff83e6b92d0738e6ab1db3a27b29a4eff5867f57c2802b66861",
  "48000": "3fb9cac0765491fc8d2eadac82c629dd14cfff59293f8199a30c1ba74740618d"
 },
 "S999999": {
  "1000": "0dac937f77f98b773b26c70a52fae8999aa1c6805323027f4b65334f28391204",
  "12000": "f1dca63c42f5c359aae1441552f409429a48d2cf8ff6c1563963675dba6df8e5",
  "48000": "4bb13d2a33e779ea2ab873d6b151118a24570e5f84f56ce6bb3253d94cb4da5f"
 },
 "S2160289453": {
  "1000": "fae842578cd073a11d9e2be7081cb77f8990a034a209cfc6e36b7178dd58233d",
  "12000": "22f084c14856289f2d606215181ff8eac6fd48a1576a2d9db46af3a9ce8f752a",
  "48000": "4dc4e22e07ec3dd908dac05e2a2f4b89581840205601f91bace6ceebbe0f5d6b"
 },
 "S4294967295": {
  "1000": "b329656f1d310615b98c2332f5079c1c1161f8443fb0a6bf4bcd92074b35f6f0",
  "12000": "ec8b4d88384a7ed0d0f8d00122b43e0852a4b10655a0e42adada97a69c5ed37c",
  "48000": "f1b09c07373769b6d4e5e64b5078106940da4996808a8bd707631d8a536921f7"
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
