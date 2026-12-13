import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';
import { NUM_SET_WAVES } from './waveField.js';

const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_z_fade_out;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform vec2 u_swell_amps;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;
varying float v_barrel_shadow;

float breakwater_exposure(float world_x, float world_z) {
  float bx = world_x * u_break_dir;
  float behind_tip = smoothstep(-16.0, 4.0, world_z);
  float inside_wall = smoothstep(19.0, 31.0, bx);
  return 1.0 - 0.84 * behind_tip * inside_wall;
}

// Returns vec4(height, foam, face_energy, barrel_shadow)
vec4 evaluate_ocean(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  float exposure = breakwater_exposure(world_x, world_z);

  float ph1 = world_z * 0.145 + bx * 0.025 - t * 1.15;
  float ph2 = world_z * 0.24 - bx * 0.095 - t * 1.62;
  float h = (sin(ph1) * u_swell_amps.x + sin(ph2) * u_swell_amps.y) * (0.35 + 0.65 * exposure);

  float foam = 0.0;
  float face_energy = 0.0;
  float barrel_shadow = 0.0;

  for (int i = 0; i < 4; i++) {
    float age = mod(t - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float wrap_offset = clamp((bx - u_reef_origin.x) * 0.08, -2.5, 4.0);
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    if (u < -34.0 || u > 22.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 4.0, u_z_spawn + 22.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 24.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float bx_peel = u_reef_origin.x - (z_crest - u_reef_origin.y) / u_reef_slope;
    float shoal = smoothstep(-26.0, 2.0, z_crest - u_reef_origin.y);

    float p = bx - bx_peel;
    float broken = smoothstep(-2.0, 5.5, p) * shoal;
    float pocket = exp(-pow((p + 3.5) / 10.5, 2.0)) * shoal;
    float shoulder_env = smoothstep(-72.0, -14.0, p);

    float line_amp = mix(0.42, 1.0, shoulder_env);
    line_amp += 0.16 * pocket;
    line_amp = mix(line_amp, 0.56, broken);
    float wave_amp = u_base_height * mix(0.50, 1.0, shoal) * line_amp * life_env * exposure;

    float w_front = mix(7.6, 5.0, shoal);
    w_front = mix(w_front, 4.4, pocket * 0.75);
    w_front = mix(w_front, 6.4, broken);
    float w_back = 12.2;
    float width = mix(w_back, w_front, smoothstep(-3.0, 3.0, u));

    float crest_bell = exp(-pow(u / width, 2.0));
    float trough = -0.22 * shoal * (1.0 - 0.55 * broken) * exp(-pow((u - 1.48 * w_front) / (0.95 * w_front), 2.0));
    float sharp_boost = 0.14 * pocket * exp(-pow((u - 0.35) / 2.2, 2.0));

    h += wave_amp * (crest_bell + trough + sharp_boost);

    float lip_band = exp(-pow((u - 0.45) / 2.4, 2.0));
    float bore_band = exp(-pow((u - 1.6) / 4.8, 2.0));
    float lip_foam = smoothstep(-4.8, 0.8, p) * (1.0 - smoothstep(4.5, 16.0, p)) * lip_band * shoal;
    float bore_foam = broken * bore_band * 0.92;
    foam = max(foam, (lip_foam * 1.15 + bore_foam) * life_env * exposure);

    float on_front_face = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
    float clean_face = (1.0 - broken * 0.65) * on_front_face * shoal * life_env * exposure * line_amp;
    face_energy = max(face_energy, clean_face);

    // Shadow cast onto the concave bowl floor underneath the overarching barrel lip
    float in_tube_x = smoothstep(-15.0, -5.0, p) * (1.0 - smoothstep(1.0, 5.0, p));
    float in_tube_z = smoothstep(0.0, 1.5, u) * (1.0 - smoothstep(3.5, 6.2, u));
    barrel_shadow = max(barrel_shadow, in_tube_x * in_tube_z * shoal * life_env * exposure);
  }

  float rock_surge = 0.0;
  for (int j = 0; j < 4; j++) {
    float age_r = mod(t - float(j) * u_wave_spacing, u_set_period);
    float zc_r = u_z_spawn + age_r * u_wave_speed;
    rock_surge = max(rock_surge, exp(-pow((world_z - zc_r) / 6.8, 2.0)));
  }
  float rock_edge = exp(-pow((bx - 24.5) / 3.8, 2.0)) * smoothstep(-18.0, -5.0, world_z);
  float dynamic_rock_foam = rock_edge * (0.28 + 0.72 * rock_surge) * (0.78 + 0.22 * sin(t * 2.4 + world_z * 0.25));
  foam = clamp(max(foam, dynamic_rock_foam), 0.0, 1.0);

  return vec4(h, foam, clamp(face_energy, 0.0, 1.0), clamp(barrel_shadow, 0.0, 1.0));
}

void main() {
  vec4 world_pos = modelMatrix * vec4(position, 1.0);
  vec4 eval = evaluate_ocean(world_pos.x, world_pos.z, u_time);

  const float eps = 0.26;
  float hxp = evaluate_ocean(world_pos.x + eps, world_pos.z, u_time).x;
  float hxm = evaluate_ocean(world_pos.x - eps, world_pos.z, u_time).x;
  float hzp = evaluate_ocean(world_pos.x, world_pos.z + eps, u_time).x;
  float hzm = evaluate_ocean(world_pos.x, world_pos.z - eps, u_time).x;

  v_world_normal = normalize(vec3(-(hxp - hxm) / (2.0 * eps), 1.0, -(hzp - hzm) / (2.0 * eps)));

  // Subtle horizontal Gerstner-style crest pitch so the front wave face scoops realistically concave
  float crest_lean = clamp(eval.x / max(u_base_height, 0.5), 0.0, 1.2) * eval.z * 0.85;
  world_pos.z += crest_lean;
  world_pos.y = eval.x;

  v_world_pos = world_pos.xyz;
  v_foam = eval.y;
  v_face_energy = eval.z;
  v_wave_height = eval.x;
  v_barrel_shadow = eval.w;

  gl_Position = projectionMatrix * viewMatrix * world_pos;
}
`;

// Realistic Watery Gouache Ocean Shader (Daylight Breakwater + Wellington Sunset Lyall Bay)
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform float u_break_dir;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_deep_color;
uniform vec3 u_mid_color;
uniform vec3 u_jade_color;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_haze_color;
uniform float u_sunset_mix;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;
varying float v_barrel_shadow;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float value_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  vec3 N = normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  // Realistic multi-directional ocean surface ripples + vertical face-draw lines
  vec2 uv1 = v_world_pos.xz * 0.25 + vec2(0.0, -u_time * 0.58);
  vec2 uv2 = v_world_pos.xz * 0.78 + vec2(u_time * 0.30 * u_break_dir, -u_time * 0.45);
  vec2 uv3 = v_world_pos.xz * 2.15 + vec2(-u_time * 0.24, -u_time * 0.96);
  // Drawn-up face striations (water sucking upward into the pitching lip!)
  vec2 uv_draw = vec2(v_world_pos.x * 0.85, v_world_pos.z * 0.22 - u_time * 1.15);

  float n1 = value_noise(uv1);
  float n2 = value_noise(uv2);
  float n3 = value_noise(uv3);
  float n_draw = value_noise(uv_draw);
  float ripple = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;

  // Perturbed normal for shimmering water highlights & organic wave texture
  vec3 N_rip = normalize(N + vec3((n2 - 0.5) * 0.22 + (n_draw - 0.5) * 0.10, 0.0, (n3 - 0.5) * 0.22));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(dot(N_rip, V), 0.0, 1.0), 3.4);
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 22.0);
  float spec_sharp = pow(clamp(dot(N_rip, H), 0.0, 1.0), 110.0);
  float height_grad = clamp((v_wave_height + 0.55) / 2.5, 0.0, 1.0);

  // Base ocean color gradient: deep trough -> rich coastal mid -> luminous backlit upper face
  vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.72, height_grad));

  // Subsurface scattering translucency when sun shines through thin upper wave wall
  float sss = clamp(v_face_energy * smoothstep(0.16, 0.95, height_grad) * (0.85 + 0.45 * pow(clamp(dot(-V, L), 0.0, 1.0), 2.0)), 0.0, 1.0);
  water_col = mix(water_col, u_jade_color, sss * 0.82);

  // Shading + barrel overhang shadow in the concave pocket
  water_col *= (0.76 + 0.40 * ndotl + (ripple - 0.5) * 0.16);
  water_col *= (1.0 - v_barrel_shadow * 0.34);

  // Sky reflection (especially rich warm golden-rose reflections at Lyall Bay sunset!)
  water_col = mix(water_col, u_sky_reflect_color, fresnel * (0.42 + 0.22 * u_sunset_mix));

  // Subtle drawn-up wave face striations + topographic contour lines
  float draw_lines = smoothstep(0.60, 0.78, n_draw) * v_face_energy * 0.20;
  float contour_phase = v_wave_height * 5.2 + (n1 - 0.5) * 0.45;
  float contour_f = abs(fract(contour_phase) - 0.5);
  float slope_mag = length(N.xz);
  float contour_line = (1.0 - smoothstep(0.02, 0.06, contour_f)) * smoothstep(0.08, 0.28, slope_mag) * 0.36;

  vec3 deep_ink = u_deep_color * 0.32;
  vec3 col = mix(water_col, deep_ink, clamp(max(contour_line, draw_lines), 0.0, 0.65));

  // Shimmering sun glitter path across the ocean surface
  col += u_sun_color * (spec_broad * (0.18 + 0.32 * u_sunset_mix) + spec_sharp * 0.95);

  // --- Realistic Layered Whitewater Foam & Aerated Seafoam ---
  float foam_pat = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;
  float foam_val = v_foam + (foam_pat - 0.5) * 0.42;

  // Aerated glowing turquoise-white under-foam
  float aerated = smoothstep(0.18, 0.42, foam_val);
  vec3 aerated_col = mix(vec3(0.64, 0.90, 0.88), vec3(0.92, 0.78, 0.70), u_sunset_mix * 0.55);
  col = mix(col, aerated_col, aerated * 0.62);

  // Crisp subtle ink edge separating glassy face from foam
  float foam_edge = smoothstep(0.32, 0.40, foam_val) * (1.0 - smoothstep(0.40, 0.48, foam_val)) * 0.50;
  col = mix(col, deep_ink, foam_edge);

  // Thick creamy whitewater crest & trailing lacy web
  float foam_fill = smoothstep(0.40, 0.56, foam_val);
  float lace = smoothstep(0.68, 0.84, foam_pat) * smoothstep(0.14, 0.42, v_foam) * 0.75;
  float total_foam = clamp(max(foam_fill, lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.90, 0.96, 0.95), u_sun_color * 0.35 + vec3(0.68, 0.70, 0.68), 0.45 + 0.55 * ndotl);
  foam_lit = mix(foam_lit, vec3(0.99, 0.94, 0.88), u_sunset_mix * 0.45);
  col = mix(col, foam_lit, total_foam);

  // Atmospheric coastal horizon haze
  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float haze = smoothstep(115.0, 245.0, dist);
  col = mix(col, u_haze_color, haze * 0.82);

  gl_FragColor = vec4(clamp(col, 0.02, 1.0), 1.0);
}
`;

// Dedicated Double-Sided Translucent 3D Curling Barrel Lip Shader (look UP inside the tube!)
const BARREL_LIP_VERT = /* glsl */ `
varying vec2 v_uv;
varying vec3 v_world_pos;
varying vec3 v_world_normal;

void main() {
  v_uv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_world_pos = wp.xyz;
  v_world_normal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BARREL_LIP_FRAG = /* glsl */ `
precision highp float;

uniform float u_time;
uniform vec3 u_sun_color;
uniform vec3 u_jade_color;
uniform vec3 u_deep_color;
uniform float u_sunset_mix;

varying vec2 v_uv; // u = along peel length (0=deep inside pocket -> 1=open barrel mouth), v = around curl (0=crest -> 1=pitching lip tip)
varying vec3 v_world_pos;
varying vec3 v_world_normal;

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
  // Fast rushing longitudinal water ribs streaming overhead inside the barrel!
  float rib_n = vnoise(vec2(v_uv.x * 16.0 - u_time * 2.2, v_uv.y * 5.0 - u_time * 3.8));
  float foam_n = vnoise(vec2(v_uv.x * 24.0, v_uv.y * 12.0 - u_time * 4.5));

  // Translucent backlit emerald/golden barrel ceiling transitioning to white foaming crashing lip
  vec3 base_tube = mix(u_deep_color, u_jade_color, smoothstep(0.05, 0.72, v_uv.y));
  // Glowing sun backlighting through the thin arching water sheet
  vec3 backlight = mix(vec3(0.32, 0.88, 0.78), vec3(1.0, 0.74, 0.42), u_sunset_mix);
  vec3 col = mix(base_tube, backlight, smoothstep(0.25, 0.85, v_uv.y) * (0.45 + 0.35 * rib_n));

  // Rushing barrel rib highlights
  col += backlight * smoothstep(0.62, 0.85, rib_n) * 0.26;

  // Thick foaming white crashing lip at v > 0.72 and deep broken curtain at u < 0.20
  float lip_foam = smoothstep(0.68, 0.94, v_uv.y + (foam_n - 0.5) * 0.22);
  float back_curtain = (1.0 - smoothstep(0.05, 0.28, v_uv.x)) * (0.65 + 0.35 * foam_n);
  float total_foam = clamp(max(lip_foam, back_curtain), 0.0, 1.0);

  vec3 foam_col = mix(vec3(0.96, 0.99, 0.98), vec3(1.0, 0.92, 0.84), u_sunset_mix * 0.55);
  col = mix(col, foam_col, total_foam);

  // Smooth alpha fade at the open barrel exit mouth (u -> 1) and crest seam (v -> 0)
  float edge_u = smoothstep(0.0, 0.12, v_uv.x) * (1.0 - smoothstep(0.76, 1.0, v_uv.x));
  float edge_v = smoothstep(0.0, 0.14, v_uv.y) * (1.0 - smoothstep(0.92, 1.0, v_uv.y));
  float alpha = clamp(edge_u * edge_v * (0.86 + 0.14 * total_foam), 0.0, 0.96);

  gl_FragColor = vec4(col, alpha);
}
`;

export class OceanMesh {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.gridSegments = 128;
    this.halfExtent = 240.0;
    this.snapStep = 2.0;

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 2.25 },
      u_wave_speed: { value: 5.4 },
      u_set_period: { value: 42.0 },
      u_wave_spacing: { value: 8.5 },
      u_z_spawn: { value: -78.0 },
      u_z_fade_out: { value: 95.0 },
      u_reef_origin: { value: new THREE.Vector2(18.0, -10.0) },
      u_reef_slope: { value: 0.90 },
      u_swell_amps: { value: new THREE.Vector2(0.20, 0.11) },
      u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
      u_sun_color: { value: new THREE.Color(0xfff8e6) },
      u_deep_color: { value: new THREE.Color(0x0d4568) },
      u_mid_color: { value: new THREE.Color(0x167a80) },
      u_jade_color: { value: new THREE.Color(0x36c2ae) },
      u_sky_reflect_color: { value: new THREE.Color(0xc2e4ed) },
      u_haze_color: { value: new THREE.Color(0xe0eff2) },
      u_sunset_mix: { value: 0.0 },
    };

    this._buildMesh();
    this._buildBarrelCanopies();
    this._buildLipSpray();
    this.waveField.bindUniforms(this.uniforms);
    this.applyLocationTheme();

    if (this.settings) {
      this.settings.onChange(() => this.applyLocationTheme());
    }
  }

  applyLocationTheme() {
    const isSunset = this.settings && this.settings.getLocation().id === 'lyall_bay';
    if (isSunset) {
      // Lyall Bay, Wellington Golden Sunset palette
      this.uniforms.u_sun_dir.value.set(-0.62, 0.17, 0.76).normalize();
      this.uniforms.u_sun_color.value.set(0xffb45c);
      this.uniforms.u_deep_color.value.set(0x122645);
      this.uniforms.u_mid_color.value.set(0x1b4f62);
      this.uniforms.u_jade_color.value.set(0xd98c4a);
      this.uniforms.u_sky_reflect_color.value.set(0xf5a676);
      this.uniforms.u_haze_color.value.set(0xe8a782);
      this.uniforms.u_sunset_mix.value = 1.0;
    } else {
      // Breakwater Point Daylight Aotearoa palette
      this.uniforms.u_sun_dir.value.set(0.45, 0.72, 0.52).normalize();
      this.uniforms.u_sun_color.value.set(0xfff8e6);
      this.uniforms.u_deep_color.value.set(0x0d4568);
      this.uniforms.u_mid_color.value.set(0x167a80);
      this.uniforms.u_jade_color.value.set(0x36c2ae);
      this.uniforms.u_sky_reflect_color.value.set(0xc2e4ed);
      this.uniforms.u_haze_color.value.set(0xe0eff2);
      this.uniforms.u_sunset_mix.value = 0.0;
    }
  }

  _buildMesh() {
    const n = this.gridSegments;
    const count = (n + 1) * (n + 1);
    const positions = new Float32Array(count * 3);
    const indices = [];

    let ptr = 0;
    for (let iz = 0; iz <= n; iz++) {
      const tz = (iz / n) * 2.0 - 1.0;
      const z = Math.sign(tz) * Math.pow(Math.abs(tz), 1.85) * this.halfExtent;
      for (let ix = 0; ix <= n; ix++) {
        const tx = (ix / n) * 2.0 - 1.0;
        const x = Math.sign(tx) * Math.pow(Math.abs(tx), 1.85) * this.halfExtent;
        positions[ptr++] = x;
        positions[ptr++] = 0.0;
        positions[ptr++] = z;
      }
    }

    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const i00 = iz * (n + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (n + 1);
        const i11 = i01 + 1;
        indices.push(i00, i01, i11);
        indices.push(i00, i11, i10);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), this.halfExtent * 1.5);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  /**
   * Builds 4 reusable 3D overhanging curling barrel-lip canopy ribbons that arch cleanly
   * over the rider's head in the peeling pocket so you can genuinely get tubed!
   */
  _buildBarrelCanopies() {
    this._barrelMat = new THREE.ShaderMaterial({
      uniforms: {
        u_time: this.uniforms.u_time,
        u_sun_color: this.uniforms.u_sun_color,
        u_jade_color: this.uniforms.u_jade_color,
        u_deep_color: this.uniforms.u_deep_color,
        u_sunset_mix: this.uniforms.u_sunset_mix,
      },
      vertexShader: BARREL_LIP_VERT,
      fragmentShader: BARREL_LIP_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Parametric overhanging barrel arch geometry (unit normalized; scaled per wave):
    // X goes from +3.5m (behind peel) to -17.5m (open barrel mouth, mirrored by breakDir)
    // Cross-section curls UP from crest -> OVERHEAD arch -> DOWN into crashing curtain!
    const segU = 28;
    const segV = 12;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0 = deep pocket, 1 = open barrel exit mouth
      const localX = 3.5 - u * 21.0;
      // Arch opens wide in the pocket (u ~ 0.2..0.7) and tapers smoothly into the open wall at u -> 1
      const archEnv = Math.sin(Math.min(u * 1.15, 1.0) * Math.PI * 0.85) * (1.0 - 0.38 * u);
      const wrapZ = -localX * 0.08;

      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV; // 0 = wave crest top, 1 = pitching crashing lip edge
        // Smooth circular-parabolic overhanging tube curve
        const theta = v * Math.PI * 0.98;
        const reachZ = (1.0 - Math.cos(theta)) * 2.45 * (0.45 + 0.55 * archEnv);
        // Crest rises cleanly to ~1.45x height overhead so standing VR surfer fits inside!
        const liftY = (Math.sin(theta) * 1.18 - v * v * 0.72) * (0.55 + 0.65 * archEnv);

        positions.push(localX, liftY, reachZ + wrapZ);
        uvs.push(u, v);
      }
    }

    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = iu * (segV + 1) + iv;
        const b = (iu + 1) * (segV + 1) + iv;
        const c = (iu + 1) * (segV + 1) + (iv + 1);
        const d = iu * (segV + 1) + (iv + 1);
        indices.push(a, b, c);
        indices.push(a, c, d);
      }
    }

    const barrelGeo = new THREE.BufferGeometry();
    barrelGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    barrelGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    barrelGeo.setIndex(indices);
    barrelGeo.computeVertexNormals();

    this._barrelMeshes = [];
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const m = new THREE.Mesh(barrelGeo, this._barrelMat);
      m.visible = false;
      m.frustumCulled = false;
      this.group.add(m);
      this._barrelMeshes.push(m);
    }
  }

  _buildLipSpray() {
    this._sprayCount = 96;
    const geo = new THREE.IcosahedronGeometry(0.22, 0);
    const mat = createInkMaterial({
      washColor: 0xe6f8f5,
      lightColor: 0xffffff,
      inkColor: 0x0d545e,
      washOpacity: 0.72,
      tone: 0.96,
      outline: 0.50,
      hatch: 0.0,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: Math.random(),
      });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    // Update 3D overhanging curling barrel canopies
    const barrels = this.waveField.getActiveBarrels();
    for (let i = 0; i < this._barrelMeshes.length; i++) {
      this._barrelMeshes[i].visible = false;
    }
    for (const b of barrels) {
      const m = this._barrelMeshes[b.index];
      if (!m) continue;
      m.visible = true;
      // Anchor canopy right at the peeling crest; scale vertically with wave height & barrel strength
      const wrapOffset = Math.max(-2.5, Math.min(4.0, (b.bxPeel - this.waveField.reefOriginX) * 0.08));
      m.position.set(b.wxPeel, b.crestY - 0.15, b.zCrest - wrapOffset + 0.25);
      const yScale = (0.85 + b.effHeight * 0.42) * Math.min(b.strength, 1.25);
      const zScale = 0.85 + b.strength * 0.45;
      m.scale.set(b.breakDir, yScale, zScale);
    }

    // Update flying lip & barrel spit spray
    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.3;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        const spitOut = i % 3 === 0 ? -this.waveField.breakDirection * (3.5 + Math.random() * 3.0) : 0.0;
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 3.6 + spitOut * 0.4,
          pt.y + 0.35 + Math.random() * 0.5,
          pt.z + 1.2 + (Math.random() - 0.5) * 1.6
        );
        s.vel.set(spitOut + (Math.random() - 0.5) * 2.2, 1.8 + Math.random() * 2.6, 2.2 + Math.random() * 2.4);
        s.life = 0.0;
      } else {
        s.vel.y -= 7.8 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.35 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
