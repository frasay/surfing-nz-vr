import assert from 'node:assert/strict';
import { GameSettings } from '../src/gameSettings.js';
import { WaveField } from '../src/waveField.js';
import { SupBoard } from '../src/supBoard.js';

const settings = new GameSettings();
const wf = new WaveField(settings);
const board = new SupBoard(wf, null, settings);

const DT = 1.0 / 72.0;

// 1. Verify right-hander peel geometry & breakwater lee shelter
const pts0 = wf.getActivePeelPoints(14.0);
const pts1 = wf.getActivePeelPoints(16.0);
assert.ok(pts0.length > 0 && pts1.length > 0, 'Expected active peel points');
const dxPeel = pts1[0].x - pts0[0].x;
const dzPeel = pts1[0].z - pts0[0].z;
assert.ok(dxPeel < -5.0, `Right-hander peel must advance toward -X (got ${dxPeel.toFixed(2)})`);
assert.ok(dzPeel > 5.0, `Wave crest must advance shoreward toward +Z (got ${dzPeel.toFixed(2)})`);

const expOpen = wf.breakwaterExposure(-10.0, 20.0);
const expLee = wf.breakwaterExposure(35.0, 20.0);
assert.ok(expOpen > 0.95 && expLee < 0.25, `Breakwater lee should shelter +X channel`);
console.log(`[PASS] Right-hander peel geometry: dx=${dxPeel.toFixed(2)}m, dz=${dzPeel.toFixed(2)}m, lee=${expLee.toFixed(2)}`);

// 2. Verify automatic wave drop-in from waiting out the back (zero paddling!)
wf.simTime = 11.2;
board.resetToLineup();
assert.equal(board.isWaitingOutBack, true, 'Board should start waiting out the back');
const startPos = board.position.clone();
let maxSpeed = 0.0;
let caught = false;

for (let step = 0; step < 300; step++) {
  wf.step(DT);
  // Spread arms & gently tilt right hand lower to carve down the right-hander wall
  board.armSpreadFactor = 0.9;
  board.armCarveInput = board.isRidingWave ? 0.42 : 0.0;
  board.step(DT);
  maxSpeed = Math.max(maxSpeed, board.velocity.length());
  if (board.isRidingWave) caught = true;
}

const travel = board.position.distanceTo(startPos);
assert.ok(maxSpeed > 6.0, `Expected automatic drop-in acceleration > 6.0 m/s (got ${maxSpeed.toFixed(2)})`);
assert.ok(travel > 14.0, `Expected travel > 14m down wave face (got ${travel.toFixed(2)})`);
assert.ok(caught, 'Expected board to auto-drop-in and enter RIDING state');
console.log(`[PASS] Auto drop-in & ride physics: maxSpeed=${maxSpeed.toFixed(2)} m/s, travel=${travel.toFixed(2)}m, riding=${caught}`);

// 3. Verify arms-vs-horizon right tilt carves right (negative yaw delta)
board.resetToLineup();
board.isWaitingOutBack = false;
board.velocity.copy(board.getForwardXZ().multiplyScalar(6.5));
const yawBefore = board.yaw;
for (let i = 0; i < 25; i++) {
  board.armCarveInput = 0.85; // Right hand lower than left hand
  board.step(DT);
}
const dyawCarve = Math.atan2(Math.sin(board.yaw - yawBefore), Math.cos(board.yaw - yawBefore));
assert.ok(dyawCarve < -0.12, `Lowering right hand must carve right (got dyaw=${dyawCarve.toFixed(3)})`);
console.log(`[PASS] Arms-vs-horizon right carve verified (dyaw=${dyawCarve.toFixed(3)} rad)`);

// 4. Verify wipeout automatically returns surfer out the back waiting for the next ride
board.position.set(-28.0, 0.0, 42.0);
board.isWaitingOutBack = false;
board.triggerWipeout();
assert.equal(board.isWipedOut, true, 'Board should be in wipeout state');
for (let i = 0; i < 140; i++) {
  wf.step(DT);
  board.step(DT);
}
assert.equal(board.isWipedOut, false, 'Wipeout recovery should complete');
assert.equal(board.isWaitingOutBack, true, 'Wipeout must return surfer out the back waiting for next ride');
console.log('[PASS] Wipeout -> automatic reset out the back verified');

// 5. Verify barrels ONLY form on 2.9m+ waves (Green Room 3.0m), NOT on Clean Point (2.2m)
const cleanBarrels = wf.getActiveBarrels(16.0);
assert.equal(cleanBarrels.length, 0, 'Clean Point (2.2m) must not produce barreling tubes');

settings.cycleWavePreset(); // Switch from Clean Point (2.2m) to Green Room (3.0m)
const barrels = wf.getActiveBarrels(16.0);
assert.ok(barrels.length > 0, 'Expected active hollow barrel tubes on Green Room (3.0m)');
const b0 = barrels[0];
const insideTube = wf.sampleBarrelState(b0.wxPeel - 4.0 * b0.breakDir, b0.zCrest + 2.2, 16.0);
assert.equal(insideTube.inBarrel, true, 'Expected surfer positioned in pocket to register inside barrel');
const outsideTube = wf.sampleBarrelState(b0.wxPeel - 35.0 * b0.breakDir, b0.zCrest + 2.2, 16.0);
assert.equal(outsideTube.inBarrel, false, 'Expected surfer far out on shoulder to be outside barrel');
console.log(`[PASS] 3.0m-only barrel geometry & pocket detection verified (strength=${b0.strength.toFixed(2)})`);

// 6. Verify big sea stack rock collision triggers wipeout('rock') & returns out the back
let wipeoutReason = null;
board.coastalEnv = { rockColliders: [{ x: -96, z: 76, r: 6.4 * 1.15, isSeaStack: true }] };
board.onWipedOut = (reason) => { wipeoutReason = reason; };
board.resetToLineup();
board.isWaitingOutBack = false;
board.position.set(-96 + 5.0, 0.0, 76.0);
board.velocity.set(-5.0, 0.0, 0.0);
board.step(DT);
assert.equal(board.isWipedOut, true, 'Contacting big sea stack rock must trigger wipeout');
assert.equal(wipeoutReason, 'rock', 'Rock collision must report reason === "rock" for haptic knock');
for (let i = 0; i < 140; i++) {
  wf.step(DT);
  board.step(DT);
}
assert.equal(board.isWaitingOutBack, true, 'Rock wipeout must return surfer out the back');
console.log('[PASS] Big rock collision -> haptic knock wipeout -> out the back verified');

// 7. Verify Left Trigger tail stall slows the board & Right Trigger trim accelerates it, plus foam curtain detection
const runSpeedProbe = (stallVal, trimVal) => {
  wf.simTime = 16.0;
  board.coastalEnv = null;
  board.resetToLineup();
  board.isWaitingOutBack = false;
  board.isRidingWave = true;
  // Position on the clean front face of active barrel b0
  board.position.set(b0.wxPeel - 4.0 * b0.breakDir, 0.0, b0.zCrest + 2.2);
  board.velocity.copy(board.getForwardXZ().multiplyScalar(8.5));
  for (let i = 0; i < 45; i++) {
    board.stallInput = stallVal;
    board.trimInput = trimVal;
    board.step(DT);
  }
  return board.velocity.length();
};

const neutralSpeed = runSpeedProbe(0.0, 0.0);
const stalledSpeed = runSpeedProbe(1.0, 0.0);
const trimmedSpeed = runSpeedProbe(0.0, 1.0);
assert.ok(stalledSpeed < neutralSpeed - 2.0, `Full tail stall must shed >2 m/s vs neutral (stall=${stalledSpeed.toFixed(2)}, neutral=${neutralSpeed.toFixed(2)})`);
assert.ok(trimmedSpeed > neutralSpeed + 1.2, `Front-foot trim must add >1.2 m/s vs neutral (trim=${trimmedSpeed.toFixed(2)}, neutral=${neutralSpeed.toFixed(2)})`);

const curtainBx = b0.bxPeel - 4.0;
const curtainWrap = Math.max(-2.5, Math.min(4.0, (curtainBx - wf.reefOriginX) * 0.08));
const curtainProbe = wf.sampleBarrelState(curtainBx * b0.breakDir, (b0.zCrest - curtainWrap) + 5.5, 16.0);
assert.equal(curtainProbe.inCurtain, true, 'Expected foam curtain band ahead of lip to register inCurtain');
console.log(`[PASS] Trigger stall (${stalledSpeed.toFixed(2)} m/s) / neutral (${neutralSpeed.toFixed(2)} m/s) / trim (${trimmedSpeed.toFixed(2)} m/s) & foam curtain verified`);

// 8. Verify Pipeline (3.8m) preset produces larger, deeper barrels alongside Green Room (3.0m)
settings.cycleWavePreset(); // Green Room (3.0m) -> Pipeline (3.8m)
assert.equal(settings.getWavePresetName(), 'Pipeline (3.8m)');
const pipeBarrels = wf.getActiveBarrels(16.0);
assert.ok(pipeBarrels.length > 0 && pipeBarrels[0].effHeight > 3.6, `Expected Pipeline effHeight > 3.6m (got ${pipeBarrels[0]?.effHeight.toFixed(2)})`);
console.log(`[PASS] Pipeline (3.8m) barrel preset verified (effHeight=${pipeBarrels[0].effHeight.toFixed(2)}m, strength=${pipeBarrels[0].strength.toFixed(2)})`);

// 9. Verify SF Outer Reef (CA): big open Pacific swell, no barrels, >=2/3 clean face, out-the-back drop-in
settings.setLocationById('sf_reef');
assert.equal(settings.isOuterReef(), true, 'Expected SF Outer Reef location active');
assert.equal(wf.getActiveBarrels(16.0).length, 0, 'SF Outer Reef must not tube/barrel even on largest wave preset');
assert.equal(wf.breakwaterExposure(35.0, 20.0), 1.0, 'SF Outer Reef must have open-ocean exposure everywhere');

const sfSpawn = wf.getLineupSpawnPosition();
assert.ok(sfSpawn.z < -12.0, `SF Outer Reef must reset out the back of the reef section (got z=${sfSpawn.z.toFixed(2)})`);

const sfPeelPts = wf.getActivePeelPoints(16.0);
assert.ok(sfPeelPts.length > 0, 'Expected active SF Outer Reef peel points');
const sfPt = sfPeelPts[0];
// Sample lower 2/3 of the front face (u ~ 4.5m ahead of crest): must be clean (<0.18 foam) & high faceEnergy!
const lowerFace = wf.evaluateRaw(sfPt.x - 4.0 * settings.breakDirection, sfPt.z + 4.5, 16.0);
assert.ok(lowerFace.foam < 0.18, `SF Outer Reef lower 2/3 face must remain clean (got foam=${lowerFace.foam.toFixed(2)})`);
assert.ok(lowerFace.faceEnergy > 0.35, `SF Outer Reef lower 2/3 face must be strongly rideable (got energy=${lowerFace.faceEnergy.toFixed(2)})`);

wf.simTime = 10.6;
board.resetToLineup();
let sfCaught = false;
let sfMaxSpd = 0.0;
for (let step = 0; step < 340; step++) {
  wf.step(DT);
  board.armSpreadFactor = 0.9;
  board.armCarveInput = board.isRidingWave ? 0.35 : 0.0;
  board.step(DT);
  sfMaxSpd = Math.max(sfMaxSpd, board.velocity.length());
  if (board.isRidingWave) sfCaught = true;
}
assert.ok(sfCaught && sfMaxSpd > 6.5, `Expected clean auto drop-in on SF Outer Reef (caught=${sfCaught}, maxSpd=${sfMaxSpd.toFixed(2)})`);
console.log(`[PASS] SF Outer Reef verified: clean lower-face foam=${lowerFace.foam.toFixed(2)}, energy=${lowerFace.faceEnergy.toFixed(2)}, maxSpd=${sfMaxSpd.toFixed(2)} m/s`);

console.log('=== ALL WEBXR PURE SURF PHYSICS TESTS PASSED ===');
