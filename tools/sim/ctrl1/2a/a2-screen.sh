# GAME-039-CTRL-1 step 2a (ctrl1-design 5.5): the B-4 screening (B1-B s2-screen.sh, unchanged tools) for one side, from that
# side's G runs: baseline + legacy runs and gate.json (a2-gate.cjs), lowstore measure, legacy + equal honey (b3h, SIM_DRAIN_FROM),
# lsdrain, b4judge judge (E4a / E4b / E7b / E8b / E9 vs ba5a107 / E10).        sh a2-screen.sh <side a|pre>
export PATH="/c/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad/node22/node-v22.23.5-win-x64:$PATH"
SP=/c/Users/User/AppData/Local/Temp/claude/s/610799905622/scratchpad; H=$SP/c2a; S4=$SP/b4; B1B=$SP/b1b
unset SIM_CONSUMER SIM_NOISE SIM_SATIETY SIM_DRAIN SIM_DRAIN_FROM SIM_DIAG B4_CREW SIM_REVERSAL_DAYS
case $1 in a) R=/c/Users/User/hive-idle-GAME-039-CTRL-1-2a;; pre) R=$H/pre;; *) exit 2;; esac
d=$H/out/screen/$1; mkdir -p $d/runs
cp $H/out/G/$1/runs/baseline-*.json $H/out/G/$1/runs/legacy-*.json $d/runs/
cp $H/out/G/$1/gate.json $d/gate.json
(cd $R && node tools/sim/lowstore.js $d/ls --jobs 9 > $d/ls.out 2>&1)
(cd $R && node tools/sim/lowstore.js $d/ls --judge "G:/我的雲端硬碟/Codex/Game/蜂巢放置/rounds/GAME-039/039-B-3施工證據/B2-reference/lowstore-ba5a107" > $d/e14-vs-ba5a107.json 2>&1)
mkdir -p $d-drain/runs; (cd $S4/b3h && SIM_DRAIN_FROM=$d node tools/sim/gate-b1.js $d-drain --jobs 22 --only legacy > $d-drain/gate.out 2> $d-drain/gate.err)
for i in 0 1 2 3 4 5 6 7 8; do echo $i; done | xargs -P 9 -I{} sh -c "node $B1B/lsdrain.cjs $d $d/ls-drain {} 2>>$d/ls-drain.err; LSD_ZERO=1 node $B1B/lsdrain.cjs $d $d/ls-legacy {} 2>>$d/ls-legacy.err"
node $S4/b4judge.cjs judge $d --rows > $d/judge.json
echo "SCREEN_DONE $1 $(date +%T)"
