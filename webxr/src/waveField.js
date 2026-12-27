import * as THREE from 'three';

export const NUM_SET_WAVES = 4;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0.0 : 1.0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function posMod(a, m) {
  return ((a % m) + m) % m;
}

/**
 * Analytical right-hander peeling point-break ocean simulation.
 * Mirrors oceanMesh.js GLSL vertex shader bit-for-bit for exact CPU/GPU parity.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.25;
    this.waveSpeed = 5.4;
    this.setPeriod = 42.0;
    this.waveSpacing = 8.5;
    this.zSpawn = -78.0;
    this.zFadeOut = 95.0;

    this.reefOriginX = 18.0;
    this.reefOriginZ = -10.0;
    this.reefSlope = 0.90;

    this.swellAmp1 = 0.20;
    this.swellAmp2 = 0.11;

    // First set wave arrives at lineup ~5s after launch
    this.simTime = 7.2;
    this._uniforms = null;

    if (this.settings) {
      this.settings.onChange(() => this.pushUniforms());
    }
  }

  get breakDirection() {
    return this.settings ? this.settings.breakDirection : 1.0;
  }

  get isOuterReef() {
    return Boolean(this.settings && this.settings.isOuterReef && this.settings.isOuterReef());
  }

  get heightScale() {
    const base = this.settings ? this.settings.getWaveHeightScale() : 1.0;
    return this.isOuterReef ? base * 1.28 : base;
  }

  bindUniforms(uniforms) {
    this._uniforms = uniforms;
    this.pushUniforms();
  }

  pushUniforms() {
    if (!this._uniforms) return;
    this._uniforms.u_time.value = this.simTime;
    this._uniforms.u_break_dir.value = this.breakDirection;
    this._uniforms.u_base_height.value = this.baseWaveHeight * this.heightScale;
    this._uniforms.u_wave_speed.value = this.waveSpeed;
    this._uniforms.u_set_period.value = this.setPeriod;
    this._uniforms.u_wave_spacing.value = this.waveSpacing;
    this._uniforms.u_z_spawn.value = this.zSpawn;
    this._uniforms.u_z_fade_out.value = this.zFadeOut;
    this._uniforms.u_reef_origin.value.set(this.reefOriginX, this.reefOriginZ);
    this._uniforms.u_reef_slope.value = this.reefSlope;
    this._uniforms.u_swell_amps.value.set(this.swellAmp1, this.swellAmp2);
    if (this._uniforms.u_barrel_intensity) {
      this._uniforms.u_barrel_intensity.value = this.settings ? this.settings.getBarrelIntensity() : 0.0;
    }
    if (this._uniforms.u_reef_mode) {
      this._uniforms.u_reef_mode.value = this.isOuterReef ? 1.0 : 0.0;
    }
  }

  step(delta) {
    this.simTime += delta;
    if (this._uniforms) {
      this._uniforms.u_time.value = this.simTime;
    }
    if (this.settings) {
      this.settings.nextWaveEta = this.getNextWaveEtaAtLineup();
    }
  }

  breakwaterExposure(worldX, worldZ) {
    if (this.isOuterReef) return 1.0;
    const bx = worldX * this.breakDirection;
    const behindTip = smoothstep(-16.0, 4.0, worldZ);
    const insideWall = smoothstep(19.0, 31.0, bx);
    return 1.0 - 0.84 * behindTip * insideWall;
  }

  /**
   * Returns { height, foam, faceEnergy } matching evaluate_ocean_3d() in GLSL.
   */
  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const reefMode = this.isOuterReef;
    const exposure = this.breakwaterExposure(worldX, worldZ);
    const effHeight = this.baseWaveHeight * this.heightScale;

    const ph1 = worldZ * (reefMode ? 0.105 : 0.145) + bx * 0.025 - t * (reefMode ? 0.92 : 1.15);
    const ph2 = worldZ * (reefMode ? 0.185 : 0.24) - bx * 0.085 - t * (reefMode ? 1.32 : 1.62);
    const s1 = this.swellAmp1 * (reefMode ? 1.65 : 1.0);
    const s2 = this.swellAmp2 * (reefMode ? 1.45 : 1.0);
    let h = (Math.sin(ph1) * s1 + Math.sin(ph2) * s2) * (0.35 + 0.65 * exposure);

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const wrapOffset = reefMode
        ? clamp((bx - (this.reefOriginX - 10.0)) * 0.045, -3.2, 3.2)
        : clamp((bx - this.reefOriginX) * 0.08, -2.5, 4.0);
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      if (u < -38.0 || u > 28.0) continue;

      const entryEnv = smoothstep(this.zSpawn + 4.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 24.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      if (reefMode) {
        // SF Outer Reef: broad Pacific groundswell slowly forming over an outer reef/sandbar
        // Peels light spilling foam along the top ~1/3 while >= 2/3 of the open face stays glassy & rideable!
        const bxPeel = (this.reefOriginX - 6.0) - (zCrest - this.reefOriginZ) / 0.72;
        const shoal = smoothstep(-38.0, 14.0, zCrest - this.reefOriginZ);

        const p = bx - bxPeel;
        const crestSpill = smoothstep(-3.0, 8.0, p) * shoal;
        const pocket = Math.exp(-Math.pow((p + 4.5) / 15.0, 2.0)) * shoal;
        const shoulderEnv = smoothstep(-95.0, -18.0, p);

        let lineAmp = lerp(0.55, 1.0, shoulderEnv);
        lineAmp += 0.14 * pocket;
        // Retain tall, sweeping open wall even behind the peeling peak
        lineAmp = lerp(lineAmp, 0.84, crestSpill * 0.65);
        const waveAmp = effHeight * lerp(0.58, 1.0, shoal) * lineAmp * lifeEnv;

        // Broad, sweeping open-ocean front face (7.0-10.2m) so >= 2/3 is always clean & rideable
        let wFront = lerp(10.2, 7.2, shoal);
        wFront = lerp(wFront, 6.8, pocket * 0.55);
        const wBack = 15.5;
        const width = lerp(wBack, wFront, smoothstep(-3.5, 3.5, u));

        const crestBell = Math.exp(-Math.pow(u / width, 2.0));
        const trough = -0.18 * shoal * Math.exp(-Math.pow((u - 1.55 * wFront) / (1.0 * wFront), 2.0));
        const peakLift = 0.08 * pocket * Math.exp(-Math.pow((u - 0.25) / 2.8, 2.0));

        h += waveAmp * (crestBell + trough + peakLift);

        // Light spilling foam strictly along the upper ~1/3 of the crest (u in [-1.2 .. +2.1]);
        // lower 2/3 of the face (u from +2.2 to +10.0) stays completely clean green Pacific wall!
        const topThirdBand = Math.exp(-Math.pow((u - 0.45) / 1.55, 2.0));
        const spillFoam = smoothstep(-5.5, 2.5, p) * (1.0 - smoothstep(12.0, 34.0, p)) * topThirdBand * shoal * 0.82;
        const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.1) / 2.0, 2.0)) * 0.46;
        foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

        const onFrontFace = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(wFront * 1.15, wFront * 1.95, u));
        const cleanFace = (1.0 - crestSpill * 0.14) * onFrontFace * shoal * lifeEnv * lineAmp;
        faceEnergy = Math.max(faceEnergy, cleanFace);
      } else {
        const bxPeel = this.reefOriginX - (zCrest - this.reefOriginZ) / this.reefSlope;
        const shoal = smoothstep(-26.0, 2.0, zCrest - this.reefOriginZ);

        const p = bx - bxPeel;
        const broken = smoothstep(-2.0, 5.5, p) * shoal;
        const pocket = Math.exp(-Math.pow((p + 3.5) / 10.5, 2.0)) * shoal;
        const shoulderEnv = smoothstep(-72.0, -14.0, p);

        let lineAmp = lerp(0.42, 1.0, shoulderEnv);
        lineAmp += 0.16 * pocket;
        lineAmp = lerp(lineAmp, 0.56, broken);
        const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv * exposure;

        let wFront = lerp(7.6, 5.0, shoal);
        wFront = lerp(wFront, 4.4, pocket * 0.75);
        wFront = lerp(wFront, 6.4, broken);
        const wBack = 12.2;
        const width = lerp(wBack, wFront, smoothstep(-3.0, 3.0, u));

        const crestBell = Math.exp(-Math.pow(u / width, 2.0));
        const trough = -0.22 * shoal * (1.0 - 0.55 * broken) *
          Math.exp(-Math.pow((u - 1.48 * wFront) / (0.95 * wFront), 2.0));
        const sharpBoost = 0.14 * pocket * Math.exp(-Math.pow((u - 0.35) / 2.2, 2.0));

        h += waveAmp * (crestBell + trough + sharpBoost);

        const lipBand = Math.exp(-Math.pow((u - 0.45) / 2.4, 2.0));
        const boreBand = Math.exp(-Math.pow((u - 1.6) / 4.8, 2.0));
        const lipFoam = smoothstep(-4.8, 0.8, p) * (1.0 - smoothstep(4.5, 16.0, p)) * lipBand * shoal;
        const boreFoam = broken * boreBand * 0.92;
        foam = Math.max(foam, (lipFoam * 1.15 + boreFoam) * lifeEnv * exposure);

        const onFrontFace = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(wFront * 1.15, wFront * 1.95, u));
        const cleanFace = (1.0 - broken * 0.65) * onFrontFace * shoal * lifeEnv * exposure * lineAmp;
        faceEnergy = Math.max(faceEnergy, cleanFace);
      }
    }

    if (!reefMode) {
      let rockSurge = 0.0;
      for (let j = 0; j < NUM_SET_WAVES; j++) {
        const age = posMod(t - j * this.waveSpacing, this.setPeriod);
        const zCrest = this.zSpawn + age * this.waveSpeed;
        rockSurge = Math.max(rockSurge, Math.exp(-Math.pow((worldZ - zCrest) / 6.8, 2.0)));
      }
      const rockEdge = Math.exp(-Math.pow((bx - 24.5) / 3.8, 2.0)) * smoothstep(-18.0, -5.0, worldZ);
      const dynamicRockFoam = rockEdge * (0.28 + 0.72 * rockSurge) * (0.78 + 0.22 * Math.sin(t * 2.4 + worldZ * 0.25));
      foam = clamp(Math.max(foam, dynamicRockFoam), 0.0, 1.0);
    } else {
      foam = clamp(foam, 0.0, 1.0);
    }

    return { height: h, foam, faceEnergy: clamp(faceEnergy, 0.0, 1.0) };
  }

  sampleHeight(worldX, worldZ, t = this.simTime) {
    return this.evaluateRaw(worldX, worldZ, t).height;
  }

  sampleFull(worldX, worldZ, t = this.simTime) {
    const center = this.evaluateRaw(worldX, worldZ, t);
    const eps = 0.28;
    const hxp = this.evaluateRaw(worldX + eps, worldZ, t).height;
    const hxm = this.evaluateRaw(worldX - eps, worldZ, t).height;
    const hzp = this.evaluateRaw(worldX, worldZ + eps, t).height;
    const hzm = this.evaluateRaw(worldX, worldZ - eps, t).height;

    const dhDx = (hxp - hxm) / (2.0 * eps);
    const dhDz = (hzp - hzm) / (2.0 * eps);
    const normal = new THREE.Vector3(-dhDx, 1.0, -dhDz).normalize();

    const shorePush = center.foam * 3.2 + center.faceEnergy * 1.8 + Math.max(center.height, 0.0) * 0.55;
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * 0.85;
    const waterVelocity = new THREE.Vector3(lateralPeelFlow, 0.0, shorePush);

    return {
      height: center.height,
      normal,
      waterVelocity,
      foam: center.foam,
      faceEnergy: center.faceEnergy,
    };
  }

  getActivePeelPoints(t = this.simTime) {
    const pts = [];
    const reefMode = this.isOuterReef;
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;
      if (zCrest < this.reefOriginZ - 6.0 || zCrest > this.zFadeOut - 10.0) continue;
      const bxPeel = reefMode
        ? (this.reefOriginX - 6.0) - (zCrest - this.reefOriginZ) / 0.72
        : this.reefOriginX - (zCrest - this.reefOriginZ) / this.reefSlope;
      const wx = bxPeel * this.breakDirection;
      const wy = this.sampleHeight(wx, zCrest, t);
      pts.push(new THREE.Vector3(wx, wy, zCrest));
    }
    return pts;
  }

  /**
   * Returns active hollow barrel descriptors for rendering 3D overhanging curling lips
   * and testing whether the surfer is riding inside the tube.
   */
  getActiveBarrels(t = this.simTime) {
    const barrels = [];
    const barrelIntensity = this.settings ? this.settings.getBarrelIntensity() : 0.85;
    if (barrelIntensity < 0.25) return barrels;

    const effHeight = this.baseWaveHeight * this.heightScale;
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;
      if (zCrest < this.reefOriginZ - 4.0 || zCrest > this.zFadeOut - 16.0) continue;

      const entryEnv = smoothstep(this.zSpawn + 4.0, this.zSpawn + 22.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 24.0, this.zFadeOut, zCrest);
      const shoal = smoothstep(-14.0, 4.0, zCrest - this.reefOriginZ);
      const strength = entryEnv * exitEnv * shoal * barrelIntensity;
      if (strength < 0.22) continue;

      const bxPeel = this.reefOriginX - (zCrest - this.reefOriginZ) / this.reefSlope;
      const wxPeel = bxPeel * this.breakDirection;
      const exposure = this.breakwaterExposure(wxPeel, zCrest);
      if (exposure < 0.45) continue;

      const crestY = this.sampleHeight(wxPeel, zCrest, t);
      barrels.push({
        index: i,
        bxPeel,
        wxPeel,
        zCrest,
        crestY,
        effHeight,
        strength: clamp(strength, 0.0, 1.3),
        breakDir: this.breakDirection,
      });
    }
    return barrels;
  }

  /**
   * Checks if a world XZ position is tucked inside an active hollow barrel tube
   * or surfing through its separated outer spray curtain.
   */
  sampleBarrelState(worldX, worldZ, t = this.simTime) {
    const barrels = this.getActiveBarrels(t);
    const bx = worldX * this.breakDirection;
    for (const b of barrels) {
      // p < 0 is ahead of the peel point (open tube mouth), p > 0 is deep inside the pocket
      const p = bx - b.bxPeel;
      const wrapOffset = clamp((bx - this.reefOriginX) * 0.08, -2.5, 4.0);
      const u = worldZ - (b.zCrest - wrapOffset);
      const sizeScale = clamp(b.effHeight / 3.0, 0.9, 1.35);
      if (b.strength > 0.30 && p >= -14.5 * sizeScale && p <= 2.8) {
        const curtainStart = 4.6 * sizeScale;
        const curtainEnd = 7.4 * sizeScale;
        const inCurtain = u >= curtainStart && u <= curtainEnd;
        // Roomy sweet-spot chamber under the parametric glassy ceiling
        if (u >= -0.2 && u <= 5.8 * sizeScale) {
          const depth = clamp(1.0 - Math.abs(p + 4.0) / (9.5 * sizeScale), 0.2, 1.0) * clamp(b.strength, 0.0, 1.0);
          return { inBarrel: true, barrelDepth: depth, zCrest: b.zCrest, inCurtain };
        }
        if (inCurtain) {
          return { inBarrel: false, barrelDepth: 0.0, zCrest: b.zCrest, inCurtain: true };
        }
      }
    }
    return { inBarrel: false, barrelDepth: 0.0, zCrest: 0.0, inCurtain: false };
  }

  getNextWaveEtaAtLineup() {
    let bestEta = this.setPeriod;
    const targetAge = (this.reefOriginZ - this.zSpawn) / this.waveSpeed;
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(this.simTime - i * this.waveSpacing, this.setPeriod);
      const deltaAge = posMod(targetAge - age, this.setPeriod);
      if (deltaAge < bestEta) bestEta = deltaAge;
    }
    return bestEta;
  }

  getLineupSpawnPosition() {
    if (this.isOuterReef) {
      const wx = (this.reefOriginX - 10.0) * this.breakDirection;
      const wz = this.reefOriginZ - 4.0;
      const wy = this.sampleHeight(wx, wz, this.simTime);
      return new THREE.Vector3(wx, wy, wz);
    }
    const wx = (this.reefOriginX - 5.0) * this.breakDirection;
    const wz = this.reefOriginZ + 0.5;
    const wy = this.sampleHeight(wx, wz, this.simTime);
    return new THREE.Vector3(wx, wy, wz);
  }
}
