import * as THREE from 'three';
import { createInkMaterial, inkSharedUniforms } from './inkMaterial.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Surf Aotearoa — High-Detail Watery Gouache & Ultra-Fine Stipple Coastal World:
 * - Soft cerulean-to-cream watery gouache sky with sketched drifting clouds & fine grain
 * - Detailed red-and-white coastal lighthouse + Keeper's Cottage with red corrugated roof & chimney
 * - Volcanic basalt & ochre coastal breakwater with mossy shelves, concrete cap & timber pilings
 * - Aotearoa flora: gnarled Pōhutukawa trees with crimson blossoms, NZ flax (Harakeke) & Tī Kōuka
 * - Distant misty coastal volcano/mountain range (Mount Karioi silhouette) & golden-sand surf bay
 * - 14 ultra-detailed articulated Karoro (NZ Southern Black-Backed Gulls) with 3-segment wings,
 *   dark slate mantle, fanned tail feathers, dark eyes, and yellow beak with red tip spot
 */
export class CoastalEnvironment {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.worldRoot = new THREE.Group();
    this.group.add(this.worldRoot);

    this.rockColliders = [];
    this.lineupBuoy = null;
    this._birds = [];
    this._beaconBeam = null;
    this._skySmogUniform = { value: 0.0 };
    this._sfMatteTex = null;

    this._buildSkyAndLights();
    this.rebuildGeometry();

    if (this.settings) {
      this.settings.onChange(() => this.rebuildGeometry());
    }
  }

  _buildSkyAndLights() {
    const skyGeo = new THREE.SphereGeometry(380, 28, 18);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        u_time: inkSharedUniforms.u_time,
        u_sun_dir: inkSharedUniforms.u_sun_dir,
        u_sunset_mix: inkSharedUniforms.u_sunset_mix,
        u_smog_mix: this._skySmogUniform,
      },
      vertexShader: /* glsl */ `
        varying vec3 v_dir;
        void main() {
          v_dir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float u_time;
        uniform vec3 u_sun_dir;
        uniform float u_sunset_mix;
        uniform float u_smog_mix;
        varying vec3 v_dir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec3 d = normalize(v_dir);
          float up = clamp(d.y, 0.0, 1.0);

          // Daylight Aotearoa sky
          vec3 day_zenith = vec3(0.42, 0.72, 0.86);
          vec3 day_mid = vec3(0.72, 0.88, 0.94);
          vec3 day_horiz = vec3(0.95, 0.965, 0.935);
          vec3 day_col = mix(day_horiz, day_mid, smoothstep(0.0, 0.28, up));
          day_col = mix(day_col, day_zenith, smoothstep(0.22, 0.88, up));

          // Soft Malibu Sunset sky
          vec3 sun_zenith = vec3(0.42, 0.48, 0.68);
          vec3 sun_mid = vec3(0.94, 0.62, 0.68);
          vec3 sun_horiz = vec3(0.98, 0.72, 0.50);
          vec3 sunset_col = mix(sun_horiz, sun_mid, smoothstep(0.0, 0.34, up));
          sunset_col = mix(sunset_col, sun_zenith, smoothstep(0.28, 0.88, up));

          // Hazy golden-smog San Francisco Pacific marine sky (matches sf-matte.jpg!)
          vec3 sf_zenith = vec3(0.56, 0.65, 0.73);
          vec3 sf_mid = vec3(0.84, 0.82, 0.77);
          vec3 sf_horiz = vec3(0.87, 0.80, 0.71);
          vec3 sf_col = mix(sf_horiz, sf_mid, smoothstep(0.0, 0.26, up));
          sf_col = mix(sf_col, sf_zenith, smoothstep(0.24, 0.82, up));

          vec3 col = mix(day_col, sunset_col, u_sunset_mix);
          col = mix(col, sf_col, u_smog_mix);

          // Painterly drifting coastal clouds (softer & hazier in SF marine layer)
          vec2 cloud_uv = d.xz / (max(d.y, 0.07) + 0.16) * 1.35 + vec2(u_time * 0.011, 0.0);
          float c1 = vnoise(cloud_uv);
          float c2 = vnoise(cloud_uv * 2.5 + vec2(4.1, 1.7));
          float c_val = c1 * 0.65 + c2 * 0.35;
          float cloud_body = smoothstep(0.48, 0.74, c_val) * smoothstep(0.03, 0.22, d.y);
          float cloud_under = smoothstep(0.43, 0.50, c_val) * (1.0 - smoothstep(0.50, 0.58, c_val)) * smoothstep(0.04, 0.22, d.y);

          vec3 cloud_lit = mix(vec3(0.985, 0.985, 0.965), vec3(1.0, 0.86, 0.74), max(u_sunset_mix, u_smog_mix * 0.55));
          vec3 cloud_shd = mix(vec3(0.54, 0.68, 0.76), vec3(0.70, 0.50, 0.62), u_sunset_mix);
          col = mix(col, cloud_lit, cloud_body * (0.86 - 0.42 * u_smog_mix));
          col = mix(col, cloud_shd, cloud_under * (0.38 - 0.22 * u_smog_mix));

          // Gentle glowing sun disc & warm atmospheric bloom
          float sun_dot = max(dot(d, normalize(u_sun_dir)), 0.0);
          float sun_bloom = pow(sun_dot, 10.0) * (0.26 + 0.22 * u_sunset_mix + 0.18 * u_smog_mix) + pow(sun_dot, 120.0) * 0.85;
          vec3 bloom_col = mix(vec3(1.0, 0.985, 0.92), vec3(1.0, 0.90, 0.74), max(u_sunset_mix, u_smog_mix * 0.8));
          col = mix(col, bloom_col, clamp(sun_bloom, 0.0, 1.0));

          gl_FragColor = vec4(clamp(col, 0.04, 1.0), 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    this.group.add(new THREE.HemisphereLight(0xf0f9ff, 0x1e3a42, 1.0));
    const sun = new THREE.DirectionalLight(0xfff7e6, 1.4);
    sun.position.set(45, 72, 52);
    this.group.add(sun);
  }

  rebuildGeometry() {
    while (this.worldRoot.children.length > 0) {
      this.worldRoot.remove(this.worldRoot.children[0]);
    }
    this.rockColliders = [];
    this.lineupBuoy = null;
    this._birds = [];
    this._beaconBeam = null;

    const bdir = this.settings ? this.settings.breakDirection : 1.0;

    if (this.settings && this.settings.isOuterReef && this.settings.isOuterReef()) {
      this._buildSFOuterReef(bdir);
      return;
    }

    const rng = mulberry32(4207);

    // Crisp Aotearoa daylight lighting uniforms
    this._skySmogUniform.value = 0.0;
    inkSharedUniforms.u_sun_dir.value.set(0.45, 0.72, 0.52).normalize();
    inkSharedUniforms.u_sunset_mix.value = 0.0;
    inkSharedUniforms.u_haze_color.value.set(0xe6f2f5);

    // Rich watery gouache + ultra-fine 1.65px stipple + procedural surface detail modes
    const rockVolcanic = createInkMaterial({ washColor: 0x3b4852, lightColor: 0x6b7c87, inkColor: 0x111a20, washOpacity: 0.84, tone: 0.48, detailMode: 'coastal_rock' });
    const rockMossy = createInkMaterial({ washColor: 0x4b7853, lightColor: 0x8db582, inkColor: 0x16331e, washOpacity: 0.82, tone: 0.58, detailMode: 'coastal_rock' });
    const rockGranite = createInkMaterial({ washColor: 0x918c82, lightColor: 0xd1cabe, inkColor: 0x2c3034, washOpacity: 0.80, tone: 0.68, detailMode: 'coastal_rock' });
    const rockOchre = createInkMaterial({ washColor: 0xb5956b, lightColor: 0xe6cda6, inkColor: 0x45321e, washOpacity: 0.82, tone: 0.72, detailMode: 'coastal_rock' });
    const concreteMat = createInkMaterial({ washColor: 0xc9c5b8, lightColor: 0xf0ede2, inkColor: 0x3b4042, washOpacity: 0.76, tone: 0.82, detailMode: 'masonry' });
    const timberMat = createInkMaterial({ washColor: 0x7d5d3e, lightColor: 0xb8926a, inkColor: 0x2e1e10, washOpacity: 0.84, tone: 0.58 });

    // Lighthouse & Keeper's Cottage gouache materials with masonry & corrugated iron detail
    const lhStone = createInkMaterial({ washColor: 0xb8af9c, lightColor: 0xe6dfd0, inkColor: 0x342f28, washOpacity: 0.80, tone: 0.74, detailMode: 'masonry' });
    const lhRed = createInkMaterial({ washColor: 0xc4362d, lightColor: 0xef6c60, inkColor: 0x5c110d, washOpacity: 0.86, tone: 0.68 });
    const lhRoofRed = createInkMaterial({ washColor: 0xc4362d, lightColor: 0xef6c60, inkColor: 0x5c110d, washOpacity: 0.86, tone: 0.68, detailMode: 'corrugated' });
    const lhWhite = createInkMaterial({ washColor: 0xebeae0, lightColor: 0xfcfcf7, inkColor: 0x2a333b, washOpacity: 0.70, tone: 0.92 });
    const lhIron = createInkMaterial({ washColor: 0x343d45, lightColor: 0x62707d, inkColor: 0x0e1216, washOpacity: 0.88, tone: 0.36 });
    const lhCopper = createInkMaterial({ washColor: 0x478c79, lightColor: 0x86c7b4, inkColor: 0x153b31, washOpacity: 0.84, tone: 0.68 });

    // Aotearoa Headlands (stratified cliff_strata + slope grass), Pōhutukawa foliage, Flax & Distant Mountains
    const cliffSandstone = createInkMaterial({ washColor: 0xb89364, lightColor: 0xe5ca9e, inkColor: 0x4a341e, washOpacity: 0.84, tone: 0.72, detailMode: 'cliff_strata' });
    const grassCoastal = createInkMaterial({ washColor: 0x598f4d, lightColor: 0x9bc47c, inkColor: 0x1a3d20, washOpacity: 0.82, tone: 0.74, detailMode: 'cliff_strata' });
    const pohutukawaLeaf = createInkMaterial({ washColor: 0x2f633e, lightColor: 0x629668, inkColor: 0x102b19, washOpacity: 0.86, tone: 0.58, detailMode: 'foliage' });
    const pohutukawaBloom = createInkMaterial({ washColor: 0xd42c2c, lightColor: 0xff6b5c, inkColor: 0x690d11, washOpacity: 0.90, tone: 0.74 });
    const flaxMat = createInkMaterial({ washColor: 0x4b8047, lightColor: 0x89ba73, inkColor: 0x193818, washOpacity: 0.84, tone: 0.66 });
    const mountainMist = createInkMaterial({ washColor: 0x5a7f8c, lightColor: 0x99b8c2, inkColor: 0x233d4a, washOpacity: 0.72, tone: 0.72, detailMode: 'cliff_strata' });
    const sandMat = createInkMaterial({ washColor: 0xd9c296, lightColor: 0xf5e8c8, inkColor: 0x6e5735, washOpacity: 0.76, tone: 0.88 });

    const rockGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const cragGeo = new THREE.DodecahedronGeometry(1.0, 0);

    // --- 1. Multi-Layered Volcanic Basalt & Ochre Rocky Breakwater ---
    const numSpine = 30;
    for (let i = 0; i < numSpine; i++) {
      const t = i / (numSpine - 1);
      const wz = -14.5 + (112.0 + 14.5) * t;
      const wxCenter = (26.5 + Math.sin(t * 2.5) * 1.4 + t * 4.0) * bdir;

      const baseR = 4.6 + (6.4 - 4.6) * t;
      const baseRock = new THREE.Mesh(rockGeo, rockVolcanic);
      baseRock.scale.set(baseR * 1.18, 2.2 + 1.4 * t, baseR * 1.28);
      baseRock.position.set(wxCenter, -0.45, wz);
      baseRock.rotation.set((rng() - 0.5) * 0.35, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
      this.worldRoot.add(baseRock);

      this.rockColliders.push({ x: wxCenter, z: wz, r: baseR * 1.15 });

      const mossRock = new THREE.Mesh(cragGeo, rockMossy);
      mossRock.scale.set(2.4 + rng() * 1.5, 1.3 + rng() * 0.7, 2.6 + rng() * 1.5);
      mossRock.position.set(wxCenter - (3.2 + rng() * 1.6) * bdir, 0.35, wz + (rng() - 0.5) * 2.2);
      mossRock.rotation.set((rng() - 0.5) * 0.4, rng() * 6.28, (rng() - 0.5) * 0.4);
      this.worldRoot.add(mossRock);

      for (let j = 0; j < 3; j++) {
        const boulder = new THREE.Mesh(cragGeo, (i + j) % 2 === 0 ? rockGranite : rockOchre);
        const sx = 1.8 + rng() * 2.1;
        const sy = 1.4 + rng() * 1.8;
        const sz = 1.9 + rng() * 2.1;
        boulder.scale.set(sx, sy, sz);
        const ox = (rng() * 5.6 - 2.8) * bdir;
        const oz = rng() * 4.6 - 2.3;
        boulder.position.set(wxCenter + ox, sy * 0.42 + 0.55 + rng() * 1.0, wz + oz);
        boulder.rotation.set((rng() - 0.5) * 0.65, rng() * Math.PI * 2, (rng() - 0.5) * 0.65);
        this.worldRoot.add(boulder);
      }

      if (i >= 1 && i % 2 === 0) {
        const capBlock = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.85, 5.1), concreteMat);
        capBlock.position.set(wxCenter, 2.75 + t * 0.75, wz);
        capBlock.rotation.y = (rng() - 0.5) * 0.08;
        this.worldRoot.add(capBlock);

        if (i % 4 === 0) {
          const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.65, 8), lhIron);
          bollard.position.set(wxCenter - 1.05 * bdir, 3.45 + t * 0.75, wz);
          this.worldRoot.add(bollard);
        }
      }

      // Clinging flax tufts along upper dry breakwater crevices
      if (i > 6 && i % 5 === 0) {
        this._addFlaxTuft(wxCenter + 1.8 * bdir, 3.1 + t * 0.6, wz, 0.85, flaxMat);
      }

      if (i > 3 && i % 3 === 0) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 5.4, 8), timberMat);
        piling.position.set(wxCenter + 6.5 * bdir, 1.4, wz);
        piling.rotation.z = (rng() - 0.5) * 0.06;
        this.worldRoot.add(piling);
      }
    }

    // --- 2. Detailed Red-and-White Coastal Lighthouse + Keeper's Cottage ---
    this._buildDetailedLighthouseAndCottage(bdir, lhStone, lhRed, lhRoofRed, lhWhite, lhIron, lhCopper, timberMat);

    // --- 3. Offshore Volcanic Sea Stacks ---
    const seaStacks = [
      { x: 43 * bdir, z: -26, sx: 4.8, sy: 7.4, sz: 4.4 },
      { x: 50 * bdir, z: -18, sx: 3.4, sy: 4.4, sz: 3.5 },
      { x: -96 * bdir, z: 76, sx: 6.4, sy: 10.2, sz: 5.6 },
    ];
    for (const st of seaStacks) {
      const m = new THREE.Mesh(cragGeo, rockGranite);
      m.position.set(st.x, st.sy * 0.26, st.z);
      m.scale.set(st.sx, st.sy, st.sz);
      m.rotation.set(0.1, rng() * 6.0, -0.1);
      this.worldRoot.add(m);

      const base = new THREE.Mesh(rockGeo, rockVolcanic);
      base.position.set(st.x, -0.2, st.z);
      base.scale.set(st.sx * 1.22, 1.6, st.sz * 1.22);
      this.worldRoot.add(base);

      this.rockColliders.push({
        x: st.x,
        z: st.z,
        r: Math.max(st.sx, st.sz) * 1.15,
        isSeaStack: true,
      });
    }

    // --- 4. Aotearoa Headlands with Pōhutukawa Trees (Crimson Blossoms!), Flax & Distant Mount Karioi ---
    const headlands = [
      { p: [66 * bdir, 10.5, 126], s: [44, 23, 28] },
      { p: [24 * bdir, 7.2, 144], s: [38, 15, 24] },
      { p: [-26 * bdir, 6.8, 150], s: [48, 13, 26] },
      { p: [-84 * bdir, 12.5, 138], s: [48, 21, 30] },
      { p: [-142 * bdir, 17.0, 114], s: [46, 29, 36] },
    ];
    for (const h of headlands) {
      const cliff = new THREE.Mesh(cragGeo, cliffSandstone);
      cliff.position.set(h.p[0], h.p[1], h.p[2]);
      cliff.scale.set(h.s[0], h.s[1], h.s[2]);
      this.worldRoot.add(cliff);

      const cap = new THREE.Mesh(rockGeo, grassCoastal);
      cap.position.set(h.p[0], h.p[1] + h.s[1] * 0.42, h.p[2] + 2.0);
      cap.scale.set(h.s[0] * 0.90, h.s[1] * 0.48, h.s[2] * 0.86);
      this.worldRoot.add(cap);

      // Gnarled Pōhutukawa trees bursting with crimson coastal blossoms
      for (let tIdx = 0; tIdx < 4; tIdx++) {
        const tx = h.p[0] + (rng() - 0.5) * h.s[0] * 0.82;
        const tz = h.p[2] + (rng() - 0.5) * h.s[2] * 0.44;
        const ty = h.p[1] + h.s[1] * 0.72;
        this._addPohutukawaTree(tx, ty, tz, 1.1 + rng() * 0.75, timberMat, pohutukawaLeaf, pohutukawaBloom, rng);
      }

      // Flax tufts along cliff edges
      for (let f = 0; f < 3; f++) {
        const fx = h.p[0] + (rng() - 0.5) * h.s[0] * 0.75;
        const fz = h.p[2] - h.s[2] * 0.35;
        const fy = h.p[1] + h.s[1] * 0.55;
        this._addFlaxTuft(fx, fy, fz, 1.4, flaxMat);
      }
    }

    // Distant Misty Aotearoa Coastal Volcano / Mountain Range (Mount Karioi silhouette)
    const peaks = [
      { x: -105 * bdir, y: 24, z: 225, r: 72, h: 68 },
      { x: -35 * bdir, y: 18, z: 240, r: 64, h: 52 },
      { x: 48 * bdir, y: 22, z: 230, r: 78, h: 62 },
    ];
    for (const pk of peaks) {
      const mtn = new THREE.Mesh(new THREE.ConeGeometry(pk.r, pk.h, 7), mountainMist);
      mtn.position.set(pk.x, pk.y, pk.z);
      mtn.rotation.y = rng() * 3.14;
      this.worldRoot.add(mtn);
    }

    const beach = new THREE.Mesh(new THREE.BoxGeometry(270, 2.2, 28), sandMat);
    beach.position.set(-25 * bdir, -0.3, 122);
    this.worldRoot.add(beach);

    // --- 5. Lineup Channel Buoy ---
    this.lineupBuoy = new THREE.Group();
    this.lineupBuoy.position.set(16.5 * bdir, 0, -15.0);
    this.worldRoot.add(this.lineupBuoy);

    const buoyBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.48, 0.85, 10), lhRed);
    buoyBase.position.y = 0.25;
    this.lineupBuoy.add(buoyBase);
    const buoyBand = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.45, 10), lhWhite);
    buoyBand.position.y = 0.85;
    this.lineupBuoy.add(buoyBand);
    const buoyCage = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.42, 6), lhIron);
    buoyCage.position.y = 1.25;
    this.lineupBuoy.add(buoyCage);

    // --- 6. 14 Ultra-Detailed Articulated NZ Karoro (Southern Black-Backed Gulls) ---
    this._buildDetailedKaroroGulls(bdir, lhWhite, lhIron);
  }

  _addPohutukawaTree(x, y, z, scale, trunkMat, leafMat, bloomMat, rng) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.scale.setScalar(scale);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 2.8, 6), trunkMat);
    trunk.position.y = 1.2;
    trunk.rotation.z = (rng() - 0.5) * 0.35;
    g.add(trunk);

    // Spreading coastal canopy domes + crimson Pōhutukawa blossom clusters
    const canopyGeo = new THREE.DodecahedronGeometry(1.0, 1);
    const bloomGeo = new THREE.DodecahedronGeometry(0.46, 0);
    const offsets = [
      [0, 3.0, 0, 2.3, 1.35, 2.1],
      [-1.4, 2.6, 0.5, 1.7, 1.1, 1.6],
      [1.3, 2.7, -0.4, 1.8, 1.15, 1.7],
    ];
    for (const o of offsets) {
      const c = new THREE.Mesh(canopyGeo, leafMat);
      c.position.set(o[0], o[1], o[2]);
      c.scale.set(o[3], o[4], o[5]);
      g.add(c);

      // Crimson flower tuft perched on sunlit canopy crown
      const bl = new THREE.Mesh(bloomGeo, bloomMat);
      bl.position.set(o[0] + (rng() - 0.5) * 1.1, o[1] + o[4] * 0.65, o[2] + (rng() - 0.5) * 0.9);
      bl.scale.set(1.2, 0.75, 1.2);
      g.add(bl);
    }
    this.worldRoot.add(g);
  }

  _addFlaxTuft(x, y, z, scale, flaxMat) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.scale.setScalar(scale);
    const bladeGeo = new THREE.BoxGeometry(0.14, 1.55, 0.04);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const b = new THREE.Mesh(bladeGeo, flaxMat);
      b.position.set(Math.cos(a) * 0.25, 0.65, Math.sin(a) * 0.25);
      b.rotation.y = -a;
      b.rotation.z = -0.38;
      g.add(b);
    }
    this.worldRoot.add(g);
  }

  _buildDetailedLighthouseAndCottage(bdir, lhStone, lhRed, lhRoofRed, lhWhite, lhIron, lhCopper, timberMat) {
    const lh = new THREE.Group();
    lh.position.set(26.5 * bdir, 2.4, -13.8);
    this.worldRoot.add(lh);

    // Stepped stone foundation plinth
    const plinth1 = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.8, 1.5, 10), lhStone);
    plinth1.position.y = 0.75;
    lh.add(plinth1);
    const plinth2 = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.2, 1.0, 10), lhStone);
    plinth2.position.y = 1.95;
    lh.add(plinth2);

    // Arched timber entrance door
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.65, 0.35), lhStone);
    doorFrame.position.set(-1.68 * bdir, 2.15, 0.4);
    doorFrame.rotation.y = 0.3 * bdir;
    lh.add(doorFrame);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.70, 1.42, 0.42), timberMat);
    door.position.set(-1.68 * bdir, 2.10, 0.4);
    door.rotation.y = 0.3 * bdir;
    lh.add(door);

    // Red-and-white banded tower
    const bands = [
      { y: 3.55, h: 2.2, rTop: 1.48, rBot: 1.68, mat: lhWhite },
      { y: 5.55, h: 1.85, rTop: 1.32, rBot: 1.48, mat: lhRed },
      { y: 7.40, h: 1.90, rTop: 1.18, rBot: 1.32, mat: lhWhite },
      { y: 9.05, h: 1.45, rTop: 1.08, rBot: 1.18, mat: lhRed },
    ];
    for (const b of bands) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(b.rTop, b.rBot, b.h, 14), b.mat);
      m.position.y = b.y;
      lh.add(m);
    }

    // Porthole windows climbing the tower
    const windowHeights = [4.0, 6.2, 8.1];
    for (let w = 0; w < windowHeights.length; w++) {
      const ang = (w * 1.1 + 0.6) * bdir;
      const rad = 1.48 - w * 0.14;
      const win = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 10), lhIron);
      win.position.set(Math.cos(ang) * rad, windowHeights[w], Math.sin(ang) * rad);
      win.rotation.z = Math.PI * 0.5;
      win.rotation.y = -ang;
      lh.add(win);
    }

    // Black-iron gallery deck + railing posts + handrail
    const galleryDeck = new THREE.Mesh(new THREE.CylinderGeometry(1.64, 1.25, 0.34, 14), lhIron);
    galleryDeck.position.y = 9.95;
    lh.add(galleryDeck);

    const railRing = new THREE.Mesh(new THREE.TorusGeometry(1.54, 0.055, 6, 18), lhIron);
    railRing.rotation.x = Math.PI * 0.5;
    railRing.position.y = 10.75;
    lh.add(railRing);

    const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.78, 6);
    for (let p = 0; p < 10; p++) {
      const a = (p / 10) * Math.PI * 2;
      const post = new THREE.Mesh(postGeo, lhIron);
      post.position.set(Math.cos(a) * 1.54, 10.36, Math.sin(a) * 1.54);
      lh.add(post);
    }

    // Warm golden Fresnel lantern room + mullions
    const lanternGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.86, 1.35, 12),
      new THREE.MeshBasicMaterial({ color: 0xffeba8 })
    );
    lanternGlass.position.y = 10.78;
    lh.add(lanternGlass);

    for (let m = 0; m < 6; m++) {
      const a = (m / 6) * Math.PI * 2;
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.38, 0.07), lhIron);
      mullion.position.set(Math.cos(a) * 0.88, 10.78, Math.sin(a) * 0.88);
      lh.add(mullion);
    }

    // Rotating warm golden light beam
    const beamGroup = new THREE.Group();
    beamGroup.position.y = 10.8;
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamCone = new THREE.Mesh(new THREE.ConeGeometry(2.8, 22, 12, 1, true), beamMat);
    beamCone.rotation.z = Math.PI * 0.5;
    beamCone.position.x = 11.0;
    beamGroup.add(beamCone);
    lh.add(beamGroup);
    this._beaconBeam = beamGroup;

    // Verdigris-copper conical dome & finial
    const dome = new THREE.Mesh(new THREE.ConeGeometry(1.12, 1.25, 12), lhCopper);
    dome.position.y = 12.05;
    lh.add(dome);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.95, 6), lhIron);
    spire.position.y = 13.0;
    lh.add(spire);

    // Classic NZ Lighthouse Keeper's Cottage nestled on the breakwater behind the tower
    const cottage = new THREE.Group();
    cottage.position.set(27.0 * bdir, 3.6, -5.2);
    this.worldRoot.add(cottage);

    const cBody = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.5, 4.6), lhWhite);
    cBody.position.y = 1.25;
    cottage.add(cBody);

    const cRoof = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.7, 4), lhRoofRed);
    cRoof.position.y = 3.3;
    cRoof.rotation.y = Math.PI * 0.25;
    cottage.add(cRoof);

    const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.5, 0.55), lhStone);
    chimney.position.set(0.8 * bdir, 3.6, -0.6);
    cottage.add(chimney);

    const cWin = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.85, 1.1), lhIron);
    cWin.position.set(-1.92 * bdir, 1.45, 0.0);
    cottage.add(cWin);
  }

  _createAirfoilWingGeo(span, rootChord, tipChord, sweepBack, thickness, camber, sign) {
    // Lofted 3D cambered airfoil wing segment with rounded leading edge and thin feathered trailing edge
    const uSegs = 7;  // spanwise segments
    const vSegs = 12; // cross-section loop segments
    const positions = [];
    const indices = [];

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const x = sign * u * span;
      const chord = rootChord + (tipChord - rootChord) * u;
      const leadZ = -chord * 0.34 + sweepBack * u;
      const thick = thickness * (1.0 - 0.55 * u);
      const archY = Math.sin(u * Math.PI) * camber;

      for (let iv = 0; iv <= vSegs; iv++) {
        // Parametric airfoil loop: 0 = trailing edge, 0.5 = leading edge, 1 = trailing edge
        const t = iv / vSegs;
        const theta = t * Math.PI * 2.0;
        const cPos = 0.5 * (1.0 + Math.cos(theta)); // 1 at TE -> 0 at LE -> 1 at TE
        // Classic NACA-like thickness envelope (thick near 30% chord, razor thin at TE)
        const halfT = Math.sin(theta) * Math.pow(Math.max(1.0 - cPos * 0.72, 0.04), 0.75) * thick;
        const camberOffset = Math.sin(cPos * Math.PI) * chord * 0.055;
        const z = leadZ + cPos * chord;
        const y = archY + camberOffset + halfT;
        positions.push(x, y, z);
      }
    }

    const ring = vSegs + 1;
    for (let iu = 0; iu < uSegs; iu++) {
      for (let iv = 0; iv < vSegs; iv++) {
        const a = iu * ring + iv;
        const b = a + 1;
        const c = (iu + 1) * ring + iv;
        const d = c + 1;
        if (sign > 0) {
          indices.push(a, c, b, b, c, d);
        } else {
          indices.push(a, b, c, b, d, c);
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildDetailedKaroroGulls(bdir, whiteMat, darkMat) {
    // Soft, clean gouache gull materials with subtle outlines so slim wings never look blocky
    const gullWhite = createInkMaterial({ washColor: 0xf4f4ee, lightColor: 0xffffff, inkColor: 0x3b4a54, washOpacity: 0.72, tone: 0.94, outline: 0.44, hatch: 0.08 });
    const gullDark = createInkMaterial({ washColor: 0x222a32, lightColor: 0x455461, inkColor: 0x0b1014, washOpacity: 0.90, tone: 0.36, outline: 0.46, hatch: 0.14 });
    const mantleSlate = createInkMaterial({ washColor: 0x2f3b45, lightColor: 0x556878, inkColor: 0x10171c, washOpacity: 0.88, tone: 0.44, outline: 0.48, hatch: 0.16 });
    const beakYellow = createInkMaterial({ washColor: 0xf2c138, lightColor: 0xffe885, inkColor: 0x6e4206, washOpacity: 0.92, tone: 0.88, outline: 0.45, hatch: 0.08 });
    const beakSpotRed = createInkMaterial({ washColor: 0xd92b2b, lightColor: 0xff6254, inkColor: 0x610b0b, washOpacity: 0.94, tone: 0.76, outline: 0.35, hatch: 0.05 });

    // Shared high-resolution sculpted geometries across all 14 gulls
    const bodyGeo = new THREE.SphereGeometry(0.22, 20, 14);
    const saddleGeo = new THREE.SphereGeometry(0.195, 16, 12);
    const neckGeo = new THREE.CylinderGeometry(0.082, 0.125, 0.25, 14);
    const headGeo = new THREE.SphereGeometry(0.122, 16, 12);
    const eyeGeo = new THREE.SphereGeometry(0.021, 10, 8);
    const beakGeo = new THREE.ConeGeometry(0.040, 0.26, 12);
    const spotGeo = new THREE.SphereGeometry(0.022, 10, 8);

    // Tapered feather blade geometry for fanned tail & splayed wingtip primaries
    const featherGeo = new THREE.SphereGeometry(0.5, 12, 8);
    featherGeo.scale(0.13, 0.022, 0.46);

    // Pre-built smooth cambered airfoil wing segments for left (-1) and right (+1)
    const wingGeos = {};
    for (const sign of [-1, 1]) {
      wingGeos[sign] = {
        inner: this._createAirfoilWingGeo(0.56, 0.34, 0.29, 0.04, 0.036, 0.022, sign),
        mid: this._createAirfoilWingGeo(0.48, 0.29, 0.21, 0.09, 0.028, 0.018, sign),
        outer: this._createAirfoilWingGeo(0.42, 0.21, 0.055, 0.14, 0.020, 0.012, sign),
        mirror: new THREE.SphereGeometry(0.052, 10, 8),
      };
    }

    for (let b = 0; b < 14; b++) {
      const bird = new THREE.Group();

      // Streamlined sculpted gull body + smooth Karoro slate back mantle
      const body = new THREE.Mesh(bodyGeo, gullWhite);
      body.scale.set(0.74, 0.62, 2.55);
      bird.add(body);

      const saddle = new THREE.Mesh(saddleGeo, mantleSlate);
      saddle.scale.set(0.73, 0.34, 1.80);
      saddle.position.set(0, 0.088, 0.05);
      bird.add(saddle);

      // Smooth curved neck + rounded head + dark eyes + yellow beak with crimson Karoro spot
      const neck = new THREE.Mesh(neckGeo, gullWhite);
      neck.rotation.x = Math.PI * 0.36;
      neck.position.set(0, 0.06, -0.45);
      bird.add(neck);

      const head = new THREE.Mesh(headGeo, gullWhite);
      head.scale.set(0.95, 0.92, 1.12);
      head.position.set(0, 0.11, -0.59);
      bird.add(head);

      const eyeL = new THREE.Mesh(eyeGeo, gullDark);
      eyeL.position.set(-0.094, 0.13, -0.63);
      const eyeR = new THREE.Mesh(eyeGeo, gullDark);
      eyeR.position.set(0.094, 0.13, -0.63);
      bird.add(eyeL, eyeR);

      const beak = new THREE.Mesh(beakGeo, beakYellow);
      beak.rotation.x = -Math.PI * 0.5;
      beak.position.set(0, 0.09, -0.78);
      bird.add(beak);

      const redSpot = new THREE.Mesh(spotGeo, beakSpotRed);
      redSpot.position.set(0, 0.068, -0.82);
      bird.add(redSpot);

      // Graceful 5-feather tapered fanned white tail
      for (let tf = -2; tf <= 2; tf++) {
        const feather = new THREE.Mesh(featherGeo, gullWhite);
        feather.position.set(tf * 0.055, 0.02, 0.62 - Math.abs(tf) * 0.03);
        feather.rotation.y = -tf * 0.14;
        feather.scale.set(0.92, 1.0, 1.0 - Math.abs(tf) * 0.08);
        bird.add(feather);
      }

      // 3-segment sculpted cambered-airfoil Karoro wings + splayed primary wingtip feathers
      const buildWing = (sign) => {
        const g = wingGeos[sign];
        const innerPivot = new THREE.Group();
        innerPivot.position.set(sign * 0.12, 0.055, -0.04);
        const innerMesh = new THREE.Mesh(g.inner, mantleSlate);
        innerPivot.add(innerMesh);

        const midPivot = new THREE.Group();
        midPivot.position.set(sign * 0.54, 0.005, 0.035);
        const midMesh = new THREE.Mesh(g.mid, mantleSlate);
        midPivot.add(midMesh);

        const outerPivot = new THREE.Group();
        outerPivot.position.set(sign * 0.46, 0.0, 0.085);
        const outerMesh = new THREE.Mesh(g.outer, gullDark);
        outerPivot.add(outerMesh);

        // 3 delicate splayed primary wingtip feathers for an authentic soaring silhouette
        for (let pf = 0; pf < 3; pf++) {
          const tipFeather = new THREE.Mesh(featherGeo, gullDark);
          tipFeather.scale.set(0.50, 0.70, 0.56 - pf * 0.08);
          tipFeather.position.set(sign * (0.37 - pf * 0.055), 0.004, 0.13 + pf * 0.038);
          tipFeather.rotation.y = sign * (Math.PI * 0.42 - pf * 0.18);
          outerPivot.add(tipFeather);
        }

        // Authentic Karoro white primary mirror spot near wingtip
        const mirror = new THREE.Mesh(g.mirror, gullWhite);
        mirror.scale.set(1.3, 0.32, 0.85);
        mirror.position.set(sign * 0.25, 0.012, 0.085);
        outerPivot.add(mirror);

        midPivot.add(outerPivot);
        innerPivot.add(midPivot);
        return { innerPivot, midPivot, outerPivot };
      };

      const leftW = buildWing(-1);
      const rightW = buildWing(1);
      bird.add(leftW.innerPivot, rightW.innerPivot);

      const scale = 0.88 + (b % 3) * 0.18;
      bird.scale.setScalar(scale);
      this.worldRoot.add(bird);

      // Put 3 gulls swooping lower & closer over the peeling wave face, rest circling lighthouse/cliffs
      const closeWaveGull = b < 3;
      this._birds.push({
        group: bird,
        leftW,
        rightW,
        centerX: closeWaveGull ? (-6 + b * 10) * bdir : (14 + (b - 6) * 6.0) * bdir,
        centerZ: closeWaveGull ? (6 + b * 14) : (-14 + b * 9.5),
        radius: closeWaveGull ? (11 + b * 3.5) : (14 + (b % 4) * 5.5),
        altitude: closeWaveGull ? (5.8 + b * 1.6) : (11.5 + (b % 4) * 3.8),
        speed: closeWaveGull ? (0.36 + b * 0.05) : (0.24 + (b % 3) * 0.08),
        phase: b * 0.92,
        clockwise: b % 2 === 0 ? 1 : -1,
      });
    }
  }

  _buildSFOuterReef(bdir) {
    // Warm golden-smog San Francisco Pacific marine atmosphere
    this._skySmogUniform.value = 1.0;
    inkSharedUniforms.u_sun_dir.value.set(0.55, 0.36, 0.75).normalize();
    inkSharedUniforms.u_sunset_mix.value = 0.25;
    inkSharedUniforms.u_haze_color.value.set(0xd9ccb8);

    // Classic Hollywood matte-painting horizon cyclorama (distant smoggy San Francisco, Golden Gate & Ocean Beach)
    if (!this._sfMatteTex) {
      const loader = new THREE.TextureLoader();
      this._sfMatteTex = loader.load('./sf-matte.jpg');
      this._sfMatteTex.colorSpace = THREE.SRGBColorSpace;
      this._sfMatteTex.wrapS = THREE.ClampToEdgeWrapping;
      this._sfMatteTex.wrapT = THREE.ClampToEdgeWrapping;
      this._sfMatteTex.minFilter = THREE.LinearFilter;
      this._sfMatteTex.magFilter = THREE.LinearFilter;
    }

    const thetaLength = Math.PI * 0.96; // ~173° sweeping eastern horizon backdrop
    const thetaStart = -thetaLength * 0.5;
    const matteGeo = new THREE.CylinderGeometry(315, 315, 146, 64, 1, true, thetaStart, thetaLength);
    const matteMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_map: { value: this._sfMatteTex },
        u_time: inkSharedUniforms.u_time,
        u_haze_color: { value: new THREE.Color(0xd9ccb8) },
      },
      vertexShader: /* glsl */ `
        varying vec2 v_uv;
        void main() {
          v_uv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D u_map;
        uniform float u_time;
        uniform vec3 u_haze_color;
        varying vec2 v_uv;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          // Flip U horizontally when viewing inside of CylinderGeometry so Marin/Golden Gate sits North (left)
          // and Ocean Beach bluffs sit South (right) when looking East (+Z) toward San Francisco!
          vec2 uv = vec2(1.0 - v_uv.x, v_uv.y);
          vec3 tex = texture2D(u_map, uv).rgb;

          // Subtle living coastal marine-layer fog drifting slowly across the Golden Gate & shoreline
          float fog_band = smoothstep(0.16, 0.27, uv.y) * (1.0 - smoothstep(0.30, 0.44, uv.y));
          float wisp = vnoise(vec2(uv.x * 7.5 + u_time * 0.012, uv.y * 10.0)) * 0.65
                     + vnoise(vec2(uv.x * 16.0 - u_time * 0.008, uv.y * 22.0)) * 0.35;
          float fog_amt = smoothstep(0.42, 0.78, wisp) * fog_band * 0.34;
          vec3 col = mix(tex, u_haze_color * 1.04, fog_amt);

          // Seamless 4-edge atmospheric feathering into the Pacific horizon & smoggy sky dome
          float edge_x = smoothstep(0.0, 0.13, v_uv.x) * (1.0 - smoothstep(0.87, 1.0, v_uv.x));
          float edge_bot = smoothstep(0.04, 0.21, v_uv.y);
          float edge_top = 1.0 - smoothstep(0.68, 0.96, v_uv.y);
          float alpha = edge_x * edge_bot * edge_top;

          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const matteMesh = new THREE.Mesh(matteGeo, matteMat);
    matteMesh.position.set(0, 33, 0);
    matteMesh.frustumCulled = false;
    this.worldRoot.add(matteMesh);

    // Weathered offshore Pacific outer-reef channel buoy bobbing on the big swell for 3D scale
    const buoyRed = createInkMaterial({ washColor: 0xb8382e, lightColor: 0xe66a5c, inkColor: 0x4a120d, washOpacity: 0.88, tone: 0.65 });
    const buoyIron = createInkMaterial({ washColor: 0x3a434a, lightColor: 0x677580, inkColor: 0x101417, washOpacity: 0.88, tone: 0.40 });
    const buoyYellow = createInkMaterial({ washColor: 0xd9a838, lightColor: 0xf7d572, inkColor: 0x5c420e, washOpacity: 0.88, tone: 0.82 });

    const buoy = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.95, 1.25, 12), buoyRed);
    hull.position.y = 0.25;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.58, 2.35, 8), buoyIron);
    tower.position.y = 1.85;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), buoyYellow);
    beacon.position.y = 3.15;
    buoy.add(hull, tower, beacon);
    buoy.position.set(24.0 * bdir, 0.0, -14.0);
    this.worldRoot.add(buoy);
    this.lineupBuoy = buoy;

    // Soaring Pacific coastal gulls gliding wide over the big outer-reef swell
    this._buildSeabirds(bdir);
    for (const b of this._birds) {
      b.radius *= 1.45;
      b.altitude += 2.5;
    }
  }

  update(timeSec = 0) {
    if (this.lineupBuoy && this.waveField) {
      const sample = this.waveField.sampleFull(this.lineupBuoy.position.x, this.lineupBuoy.position.z);
      this.lineupBuoy.position.y = sample.height;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sample.normal);
      this.lineupBuoy.quaternion.copy(q);
    }

    if (this._beaconBeam) {
      this._beaconBeam.rotation.y = timeSec * 0.55;
    }

    for (const b of this._birds) {
      const ang = timeSec * b.speed * b.clockwise + b.phase;
      const x = b.centerX + Math.cos(ang) * b.radius;
      const z = b.centerZ + Math.sin(ang) * b.radius;
      const y = b.altitude + Math.sin(timeSec * 1.15 + b.phase) * 1.15;
      b.group.position.set(x, y, z);

      const dx = -Math.sin(ang) * b.clockwise;
      const dz = Math.cos(ang) * b.clockwise;
      b.group.rotation.order = 'YXZ';
      b.group.rotation.y = Math.atan2(-dx, -dz);
      b.group.rotation.z = -0.24 * b.clockwise;

      const glideCycle = Math.sin(timeSec * 0.52 + b.phase);
      const flapAmp = glideCycle > -0.10 ? 0.38 : 0.05;
      const innerF = Math.sin(timeSec * 4.6 + b.phase * 2.0) * flapAmp;
      const midF = Math.sin(timeSec * 4.6 + b.phase * 2.0 - 0.65) * flapAmp * 1.1 - 0.08;
      const outerF = Math.sin(timeSec * 4.6 + b.phase * 2.0 - 1.25) * flapAmp * 1.25 - 0.12;

      b.leftW.innerPivot.rotation.z = innerF;
      b.rightW.innerPivot.rotation.z = -innerF;
      b.leftW.midPivot.rotation.z = midF;
      b.rightW.midPivot.rotation.z = -midF;
      b.leftW.outerPivot.rotation.z = outerF;
      b.rightW.outerPivot.rotation.z = -outerF;
    }
  }
}
