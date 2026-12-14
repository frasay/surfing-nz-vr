import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Pure Drop-In Surfboard (7'4" stylized coastal thruster):
 * - Waits smoothly out the back beside the breakwater tip until a clean set wave arrives.
 * - Automatically drops into the wave face (no paddling needed).
 * - Steers & carves purely via arms-vs-horizon hand tilt (lower right hand to carve right,
 *   lower left hand to carve left).
 * - Wiping out returns the surfer smoothly out the back waiting for the next ride.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 2.35;
    this.boardWidth = 0.64;

    this.gravitySlopeGain = 21.5;
    this.planingBoostGain = 14.5;
    this.forwardDragCoeff = 0.20;
    this.finLateralGrip = 6.8;
    this.carveTurnGain = 0.48;
    this.yawDamping = 3.1;
    this.maxSurfSpeed = 14.2;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.28;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    // Pure arms-vs-horizon steering input (-1 = carve left, +1 = carve right)
    this.armCarveInput = 0.0;
    // Arm spread factor (0 = tucked in, 1 = wide surfer balance stance)
    this.armSpreadFactor = 0.8;
    this.assistYawInput = 0.0;
    // Analog trigger speed control: stallInput (0..1 tail brake), trimInput (0..1 front-foot drive)
    this.stallInput = 0.0;
    this.trimInput = 0.0;

    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isInBarrel = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onBarrelEntered = null;
    this.onBarrelExited = null;
    this.onFoamCurtainHit = null;
    this.onWipedOut = null;
    this.onReset = null;

    this._buildVisual();
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(13.0 * bdir, 0.0, -9.5);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.28 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;
    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'OUT BACK';
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  triggerWipeout(reason = 'wave') {
    if (this.isWipedOut) return;
    this.isWipedOut = true;
    this._wipeoutTimer = 1.65;
    this.isRidingWave = false;
    this.isWaitingOutBack = false;
    this.velocity.multiplyScalar(reason === 'rock' ? -0.18 : 0.28);
    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'WIPEOUT';
    }
    if (this.onWipedOut) this.onWipedOut(reason);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    // 1. Wipeout -> short splash pause -> automatically return Out the Back waiting for next ride!
    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.25), clamp(delta * 4.0, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      if (this._wipeoutTimer <= 0.0) {
        this.resetToLineup();
      }
      return;
    }

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    // 2. Waiting Out the Back: hold clean lineup station until a set wave lifts our tail for auto drop-in!
    if (this.isWaitingOutBack) {
      const lineupPos = this.waveField.getLineupSpawnPosition();
      const bdir = this.settings ? this.settings.breakDirection : 1.0;
      const targetYaw = Math.PI - 0.28 * bdir;

      if ((faceEnergy > 0.14 && pitchSlope > 0.03) || (waveH > 0.72 && pitchSlope > 0.06)) {
        // Automatic clean drop-in onto the wave face!
        this.isWaitingOutBack = false;
        this.velocity.copy(fwd.clone().multiplyScalar(5.2));
      } else {
        // Gently bob in the takeoff pocket waiting for the incoming set
        pos.x = lerp(pos.x, lineupPos.x, clamp(delta * 1.8, 0, 1));
        pos.z = lerp(pos.z, lineupPos.z, clamp(delta * 1.8, 0, 1));
        this.yaw = lerp(this.yaw, targetYaw, clamp(delta * 2.5, 0, 1));
        this.velocity.multiplyScalar(Math.exp(-3.0 * delta));
        this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
        return;
      }
    }

    // 3. Active Surf Physics: Wave Drop-In + Arms-vs-Horizon Rail Carving + Trigger Stall/Trim
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const trim = clamp(this.trimInput, 0.0, 1.0);

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const accel = new THREE.Vector3();
    // Stepping back onto the tail (stall) softens gravity/planing pull so you can match barrel speed
    const stallDriveScale = 1.0 - stall * 0.42;
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain * stallDriveScale);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.36);

    if (faceEnergy > 0.14 && pitchSlope > 0.02) {
      const catchBoost = faceEnergy * clamp(pitchSlope * 2.9, 0.22, 1.4) * this.planingBoostGain * stallDriveScale;
      accel.addScaledVector(fwd, catchBoost);
      // Down-the-line pocket energy keeps the surfboard flying smoothly along the clean wall
      accel.z += faceEnergy * 3.1 * stallDriveScale;
    }

    // Front-foot trim / tuck (Right Trigger): clean down-the-line drive to shoot out a closing barrel
    if (trim > 0.02 && (faceEnergy > 0.08 || this.isRidingWave)) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, trim * 4.6 * waveSupport);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.4;
    }

    // Hydrodynamic drag & thruster fin directional grip
    // Tail stall sinks the tail into the wave face (higher forward drag + extra fin bite)
    // Front-foot trim flattens rocker slightly for lower drag
    const effForwardDrag = this.forwardDragCoeff * (1.0 - trim * 0.26) + stall * 1.45;
    const effQuadDrag = 0.020 * (1.0 - trim * 0.20) + stall * 0.072;
    const effFinGrip = this.finLateralGrip * (1.0 + stall * 0.35);
    accel.addScaledVector(fwd, -(vFwd * effForwardDrag + vFwd * Math.abs(vFwd) * effQuadDrag));
    accel.addScaledVector(right, -(vLat * effFinGrip));

    // Pure Arms-vs-Horizon Carving (NO head lean!)
    const carveSens = this.settings ? this.settings.carveSensitivity : 1.0;
    const effCarve = clamp(this.armCarveInput * carveSens, -1.4, 1.4);

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 12.0);
    // Positive effCarve (right hand lowered) -> negative yawRate -> carves RIGHT down the line!
    const carveYawAccel = -effCarve * (0.72 + speedForCarve * this.carveTurnGain);
    const assistYawAccel = -this.assistYawInput * 1.45;

    this.yawRate += (carveYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.6, 2.6);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    const effMaxSpeed = this.maxSurfSpeed + trim * 1.6;
    if (horizSpeed > effMaxSpeed) {
      this.velocity.multiplyScalar(effMaxSpeed / horizSpeed);
    }

    // Breakwater & sea stack rock collision -> physical knock, haptic wipeout & return out the back
    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.55;
        const dist = Math.hypot(dx, dz);
        if (dist < rad) {
          const nx = dist > 0.001 ? dx / dist : 0.0;
          const nz = dist > 0.001 ? dz / dist : -1.0;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          this.triggerWipeout('rock');
          break;
        }
      }
    }

    // Surfer balance & wipeout detection:
    // Spreading arms wide keeps you balanced; over-tilting inside heavy whitewater drains balance
    let drain = 0.0;
    const spreadBonus = 1.0 - clamp(this.armSpreadFactor, 0.0, 1.0) * 0.45;
    if (foam > 0.80 && Math.abs(effCarve) > 0.85) {
      drain += 0.72 * spreadBonus;
    }
    if (foam > 0.92 && speedFwd < 2.2) {
      drain += 0.55; // Caught in heavy whitewater lip
    }

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.45 * delta);

    if (this._balance <= 0.02) {
      this.triggerWipeout();
    }

    // Ride & Barrel Tube tracking
    const ridingNow =
      (faceEnergy > 0.20 && speedFwd > 3.8) ||
      (this.isRidingWave && speedFwd > 2.8 && (faceEnergy > 0.10 || foam > 0.25));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      this.isInBarrel = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    // Check if surfer is tucked cleanly inside the hollow 3D curling barrel (or punching through its foam curtain)!
    const barrelInfo = this.isRidingWave && this.waveField.sampleBarrelState
      ? this.waveField.sampleBarrelState(pos.x, pos.z)
      : { inBarrel: false, barrelDepth: 0.0, inCurtain: false };

    if (barrelInfo.inBarrel && !this.isInBarrel) {
      this.isInBarrel = true;
      if (this.settings) this.settings.isInBarrel = true;
      if (this.onBarrelEntered) this.onBarrelEntered();
    } else if (!barrelInfo.inBarrel && this.isInBarrel) {
      this.isInBarrel = false;
      const tubeDur = this.settings ? this.settings.currentTubeTime : 0.0;
      if (this.settings) this.settings.recordTubeFinished();
      if (tubeDur > 0.35 && this.onBarrelExited) this.onBarrelExited(tubeDur);
    }

    this._curtainCooldown = Math.max(0.0, this._curtainCooldown - delta);
    if (barrelInfo.inCurtain && this._curtainCooldown <= 0.0) {
      this._curtainCooldown = 0.45;
      if (this.onFoamCurtainHit) this.onFoamCurtainHit();
    }

    if (this.isInBarrel && this.settings) {
      this.settings.currentTubeTime += delta;
    }

    // After finishing a ride and slowing down in the calm bay, smoothly cycle back out the back
    if (!this.isRidingWave && !this.isWaitingOutBack && (pos.z > 55.0 || speedFwd < 1.6)) {
      this._bayIdleTimer += delta;
      if (this._bayIdleTimer > 2.6) {
        this.resetToLineup();
        return;
      }
    } else {
      this._bayIdleTimer = 0.0;
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    pos.x = clamp(pos.x + this.velocity.x * delta, -165.0, 165.0);
    pos.z = clamp(pos.z + this.velocity.z * delta, -70.0, 108.0);
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.05, clamp(delta * 14.0, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const speedFactor = clamp(this.velocity.length() / 7.5, 0.15, 1.0);
    // Tail stall lifts the nose cleanly; front-foot trim flattens it down onto the face
    const weightShiftPitch = (this.stallInput * 0.16 - this.trimInput * 0.07) * speedFactor;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) + weightShiftPitch, -0.58, 0.62);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.armCarveInput * speedFactor * 0.36;
    const targetRoll = clamp(targetRollWave + carveBank, -0.62, 0.62);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 10.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 10.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isInBarrel) {
        this.settings.rideState = 'BARREL!!';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isRidingWave) {
        this.settings.rideState = 'RIDING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isWaitingOutBack) {
        this.settings.rideState = 'OUT BACK';
      } else if (faceEnergy > 0.14 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'DROP-IN';
      } else {
        this.settings.rideState = 'GLIDING';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  _buildVisual() {
    // Sleek 7'4" Surf Aotearoa Thruster in watery gouache cream & pounamu-jade
    const hullGeo = this._createSurfboardGeometry();
    const hullMat = createInkMaterial({
      washColor: 0xebe4cc,
      lightColor: 0xfcfaf0,
      inkColor: 0x0e3e45,
      washOpacity: 0.72,
      tone: 0.92,
      dotScale: 2.2,
      outline: 0.95,
      hatch: 0.25,
    });
    this.visualRoot.add(new THREE.Mesh(hullGeo, hullMat));

    // Pounamu-jade center stringer stripe
    const stringerMat = createInkMaterial({
      washColor: 0x167a6f,
      lightColor: 0x45b5a4,
      inkColor: 0x062928,
      washOpacity: 0.88,
      tone: 0.56,
      dotScale: 2.1,
      outline: 0.96,
      hatch: 0.62,
    });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.012, 2.05), stringerMat);
    stripe.position.set(0, 0.052, -0.02);
    this.visualRoot.add(stripe);

    // Tail traction stomp pad
    const padMat = createInkMaterial({
      washColor: 0x2c3840,
      lightColor: 0x4e5f6b,
      inkColor: 0x0b1217,
      washOpacity: 0.88,
      tone: 0.34,
      dotScale: 2.1,
      outline: 0.94,
      hatch: 0.72,
    });
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.014, 0.78), padMat);
    pad.position.set(0, 0.054, 0.56);
    this.visualRoot.add(pad);

    // Pōhutukawa-crimson nose chevron accent
    const redAccent = createInkMaterial({
      washColor: 0xc9342c,
      lightColor: 0xf26d61,
      inkColor: 0x5c110d,
      washOpacity: 0.88,
      tone: 0.70,
      dotScale: 2.1,
      outline: 0.95,
      hatch: 0.45,
    });
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.014, 0.24), redAccent);
    barL.position.set(-0.07, 0.060, -0.82);
    barL.rotation.y = -0.56;
    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.014, 0.24), redAccent);
    barR.position.set(0.07, 0.060, -0.82);
    barR.rotation.y = 0.56;
    this.visualRoot.add(barL, barR);

    // Triple thruster fins underneath tail
    const centerFin = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.19, 0.21), padMat);
    centerFin.position.set(0, -0.11, 0.90);
    const sideFinL = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.16, 0.17), padMat);
    sideFinL.position.set(-0.18, -0.09, 0.74);
    const sideFinR = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.16, 0.17), padMat);
    sideFinR.position.set(0.18, -0.09, 0.74);
    this.visualRoot.add(centerFin, sideFinL, sideFinR);
  }

  _createSurfboardGeometry() {
    const zVals = [-1.18, -1.00, -0.72, -0.30, 0.15, 0.58, 0.90, 1.08, 1.18];
    const wVals = [0.04, 0.18, 0.28, 0.32, 0.32, 0.28, 0.21, 0.13, 0.07];
    const rocker = [0.10, 0.048, 0.012, 0.0, 0.0, 0.005, 0.018, 0.040, 0.058];
    const thick = [0.025, 0.055, 0.080, 0.095, 0.095, 0.082, 0.065, 0.045, 0.028];
    const ringPts = 12;

    const verts = [];
    const indices = [];

    for (let i = 0; i < zVals.length; i++) {
      const z = zVals[i];
      const hw = wVals[i];
      const rk = rocker[i];
      const ht = thick[i] * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const x = Math.cos(ang) * hw;
        let y = Math.sin(ang) * ht + rk;
        if (y > rk) y = lerp(y, rk + ht * 0.85, 0.35);
        verts.push(x, y, z);
      }
    }

    for (let i = 0; i < zVals.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, rocker[0], zVals[0] - 0.03);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = zVals.length - 1;
    verts.push(0, rocker[last], zVals[last] + 0.02);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    this._wakeCount = 34;
    const geo = new THREE.IcosahedronGeometry(0.10, 0);
    const mat = createInkMaterial({
      washColor: 0xe6f8f5,
      lightColor: 0xffffff,
      inkColor: 0x0d545e,
      washOpacity: 0.72,
      tone: 0.96,
      dotScale: 2.2,
      outline: 0.62,
      hatch: 0.0,
    });
    this._wakeMesh = new THREE.InstancedMesh(geo, mat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const active = speed > 2.4 && !this.isWipedOut;
    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * (2.2 + stall * 0.9);
      if (w.life >= 1.0 && active) {
        w.pos.set((Math.random() - 0.5) * (0.50 + stall * 0.35), 0.02, 0.95 + Math.random() * 0.25);
        w.vel.set(
          (Math.random() - 0.5) * (1.6 + stall * 1.4),
          0.75 + Math.random() * 1.25 + stall * 1.35,
          1.3 + speed * 0.30 + stall * 0.9
        );
        w.life = 0.0;
      } else {
        w.vel.y -= 6.5 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * (1.25 + stall * 0.85) : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
