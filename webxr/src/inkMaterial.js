import * as THREE from 'three';

/**
 * Surfing NZ VR — High-Detail Watery Gouache + Ultra-Fine 1.6px Stipple Shader.
 *
 * Procedural surface detail modes (u_detail_mode):
 *  0 = standard   : smooth gouache wash + 1.6px stipple + subtle edge pooling
 *  1 = cliff_strata: tilted sedimentary strata, crack ink lines, wet tidal base & slope-blended grass ledges
 *  2 = coastal_rock: breakwater boulders with dynamic wave-synced wet tidal sheen, moss tops & fractures
 *  3 = masonry    : weathered stone-block & mortar lines (lighthouse plinth, chimney)
 *  4 = corrugated : vertical corrugated-iron rib shading (Keeper's Cottage & surf bach roofs)
 *  5 = foliage    : dappled leaf clusters & crimson Pōhutukawa blossom flecks
 */

export const inkSharedUniforms = {
  u_time: { value: 0.0 },
  u_sun_dir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
  u_wave_speed: { value: 5.4 },
  u_set_period: { value: 42.0 },
  u_wave_spacing: { value: 8.5 },
  u_z_spawn: { value: -78.0 },
  u_base_height: { value: 2.25 },
  u_sunset_mix: { value: 0.0 },
  u_haze_color: { value: new THREE.Color(0xe6f2f5) },
};

const DETAIL_MODE_MAP = {
  standard: 0,
  cliff_strata: 1,
  coastal_rock: 2,
  masonry: 3,
  corrugated: 4,
  foliage: 5,
};

const GOUACHE_VERT = /* glsl */ `
varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec3 v_local_pos;

void main() {
  v_local_pos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_world_pos = wp.xyz;
  v_world_normal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GOUACHE_FRAG = /* glsl */ `
precision highp float;

uniform float u_time;
uniform vec3 u_sun_dir;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_base_height;
uniform float u_sunset_mix;
uniform vec3 u_haze_color;

uniform vec3 u_wash_color;
uniform vec3 u_light_color;
uniform vec3 u_ink_color;
uniform float u_wash_opacity;
uniform float u_base_tone;
uniform float u_contrast;
uniform float u_dot_scale;
uniform float u_stipple_str;
uniform float u_outline_str;
uniform float u_hatch_str;
uniform float u_grain_str;
uniform int u_detail_mode;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec3 v_local_pos;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float value_noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

// Compute dynamic wave crest height near world_z so rock wetness pulses with passing swells
float sample_rock_surge(float world_z) {
  float surge = 0.0;
  for (int i = 0; i < 4; i++) {
    float age = mod(u_time - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;
    float d = abs(world_z - z_crest);
    surge = max(surge, exp(-pow(d / 6.5, 2.0)) * u_base_height * 0.52);
  }
  return surge + 0.14 * sin(u_time * 1.9 + world_z * 0.18);
}

void main() {
  vec3 N = normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  float ndotl = dot(N, L) * 0.5 + 0.5;
  float rim = 1.0 - clamp(dot(N, V), 0.0, 1.0);

  // Multi-scale 3D noise for painterly gouache wash & geological variation
  float wash_n1 = value_noise3(v_world_pos * 0.48);
  float wash_n2 = value_noise3(v_world_pos * 1.85 + vec3(3.1, 1.7, 5.4));
  float micro_n = value_noise3(v_world_pos * 5.2 + vec3(7.3, 2.1, 1.9));
  float gouache_var = (wash_n1 * 0.58 + wash_n2 * 0.28 + micro_n * 0.14) - 0.5;

  float lum = u_base_tone * (0.28 + 0.90 * pow(ndotl, 0.85)) + gouache_var * 0.14;
  lum = clamp((lum - 0.11) * u_contrast + 0.13, 0.0, 1.0);

  vec3 wash_col = u_wash_color;
  vec3 light_col = u_light_color;
  vec3 ink_col = u_ink_color;
  float detail_ink = 0.0;
  float wet_spec = 0.0;

  // --- Procedural Surface Detail Modes ---
  if (u_detail_mode == 1) {
    // 1. CLIFF STRATA (very faint on clay) + SLOPE GRASS BLENDING + WET TIDAL ZONE
    float tilt = v_world_pos.x * 0.055 + v_world_pos.z * 0.035;
    float strata_coord = v_world_pos.y * 1.45 + tilt + wash_n1 * 2.0;
    float strata_wave = sin(strata_coord * 3.14159);
    float strata_band = smoothstep(-0.45, 0.55, strata_wave);

    // Very subtle warm/cool clay variation (not busy)
    vec3 strata_warm = wash_col * vec3(1.03, 1.01, 0.96);
    vec3 strata_cool = wash_col * vec3(0.95, 0.96, 0.98);
    wash_col = mix(strata_cool, strata_warm, strata_band);
    light_col = mix(light_col * 0.97, light_col * 1.02, strata_band);

    // Very faint sedimentary lines & hairline cracks on clay
    float bed_line = 1.0 - smoothstep(0.0, 0.10, abs(fract(strata_coord * 0.5) - 0.5));
    float crack_val = abs(wash_n2 - 0.5) + abs(micro_n - 0.5) * 0.35;
    float crack_line = 1.0 - smoothstep(0.014, 0.048, crack_val);
    detail_ink = max(bed_line * 0.11, crack_line * 0.13);

    // Slope-based coastal grass / tussock on flatter upper ledges (kept rich as-is)
    float grass_mask = smoothstep(0.62, 0.78, N.y) * smoothstep(2.0, 5.2, v_world_pos.y);
    vec3 grass_wash = mix(vec3(0.28, 0.48, 0.25), vec3(0.46, 0.66, 0.34), wash_n2);
    vec3 grass_light = vec3(0.64, 0.80, 0.48);
    wash_col = mix(wash_col, grass_wash, grass_mask);
    light_col = mix(light_col, grass_light, grass_mask);
    detail_ink *= (1.0 - grass_mask * 0.85);

    // Wet tidal zone near waterline (0..1.25m + dynamic surge)
    float tide_top = 1.20 + sample_rock_surge(v_world_pos.z) * 0.55;
    float wet_mask = 1.0 - smoothstep(0.15, tide_top, v_world_pos.y + (wash_n2 - 0.5) * 0.35);
    wash_col = mix(wash_col, wash_col * 0.46, wet_mask);
    light_col = mix(light_col, light_col * 0.58, wet_mask);
    wet_spec = wet_mask * pow(clamp(dot(N, H), 0.0, 1.0), 28.0) * 0.65;
  } else if (u_detail_mode == 2) {
    // 2. BREAKWATER COASTAL ROCK: Dynamic Wave-Synced Wet Zone + Moss Tops + Cracks
    float crack_val = abs(wash_n2 - 0.5) + abs(micro_n - 0.5) * 0.35;
    float crack_line = 1.0 - smoothstep(0.015, 0.050, crack_val);
    detail_ink = crack_line * 0.42;

    // Mossy coastal lichen on drier upper flat surfaces (N.y > 0.68)
    float moss_mask = smoothstep(0.65, 0.82, N.y) * smoothstep(1.3, 2.4, v_world_pos.y) * smoothstep(0.38, 0.72, wash_n1);
    wash_col = mix(wash_col, vec3(0.26, 0.46, 0.28), moss_mask * 0.75);
    light_col = mix(light_col, vec3(0.50, 0.70, 0.44), moss_mask * 0.75);

    // Dynamic tidal wet line pulsing with each passing wave crest!
    float dynamic_tide = 0.95 + sample_rock_surge(v_world_pos.z);
    float wet_mask = 1.0 - smoothstep(0.10, dynamic_tide, v_world_pos.y + (wash_n2 - 0.5) * 0.30);
    wash_col = mix(wash_col, wash_col * 0.42, wet_mask);
    light_col = mix(light_col, light_col * 0.52, wet_mask);
    wet_spec = wet_mask * pow(clamp(dot(N, H), 0.0, 1.0), 32.0) * 0.78;
  } else if (u_detail_mode == 3) {
    // 3. WEATHERED STONE MASONRY & MORTAR LINES (Lighthouse Plinth & Chimney)
    float row_y = v_world_pos.y * 2.8;
    float row_idx = floor(row_y);
    float brick_x = (v_world_pos.x + v_world_pos.z) * 1.4 + mod(row_idx, 2.0) * 0.5;
    float h_mortar = 1.0 - smoothstep(0.0, 0.075, abs(fract(row_y) - 0.5));
    float v_mortar = 1.0 - smoothstep(0.0, 0.065, abs(fract(brick_x) - 0.5));
    detail_ink = max(h_mortar, v_mortar) * 0.52;
    // Slight per-stone tonal variation
    float block_tint = (hash12(vec2(row_idx, floor(brick_x))) - 0.5) * 0.14;
    wash_col *= (1.0 + block_tint);
  } else if (u_detail_mode == 4) {
    // 4. CORRUGATED IRON ROOF RIBS (Keeper's Cottage & Surf Bach)
    float rib_coord = (v_local_pos.x + v_local_pos.z) * 14.0;
    float rib = sin(rib_coord * 3.14159);
    lum = clamp(lum + rib * 0.09, 0.0, 1.0);
    detail_ink = smoothstep(0.70, 0.96, -rib) * 0.32;
  } else if (u_detail_mode == 5) {
    // 5. PŌHUTUKAWA FOLIAGE: Dappled Leaf Clusters & Crimson Blossom Flecks
    float cluster = value_noise3(v_world_pos * 3.2);
    float blossom = smoothstep(0.73, 0.84, micro_n) * smoothstep(0.35, 0.85, ndotl);
    wash_col = mix(wash_col * 0.82, wash_col * 1.15, cluster);
    wash_col = mix(wash_col, vec3(0.86, 0.16, 0.16), blossom * 0.85);
    light_col = mix(light_col, vec3(1.0, 0.38, 0.34), blossom * 0.85);
    detail_ink = (1.0 - smoothstep(0.02, 0.08, abs(cluster - 0.5))) * 0.30;
  }

  // Gouache watercolor edge pooling (pigment collects slightly darker along shadow transitions)
  float edge_pool = exp(-pow((lum - 0.42) / 0.14, 2.0)) * 0.10;
  wash_col *= (1.0 - edge_pool);

  // Translucent Watery Gouache Paint Base
  vec3 paper_white = vec3(0.975, 0.972, 0.945);
  vec3 pigment = mix(wash_col * 0.72, light_col, smoothstep(0.16, 0.88, lum));
  float dilution = clamp(u_wash_opacity + gouache_var * 0.20 - smoothstep(0.76, 0.98, lum) * 0.25, 0.24, 0.95);
  vec3 gouache_base = mix(paper_white, pigment, dilution);

  // Ultra-Fine 1.6px 45-degree Stipple Dots (dialed down to ~0.34 so procedural detail shines)
  vec2 sc = gl_FragCoord.xy / u_dot_scale;
  float c45 = 0.7071;
  vec2 rot_sc = vec2(sc.x * c45 - sc.y * c45, sc.x * c45 + sc.y * c45);
  vec2 cell = fract(rot_sc) - 0.5;
  float dist_dot = length(cell);

  float dot_radius = (1.0 - lum) * 0.58;
  float dot_ink = 1.0 - smoothstep(dot_radius - 0.18, dot_radius + 0.18, dist_dot);

  // Fine pencil hatching in deepest crevices
  float hatch_coord = (gl_FragCoord.x * 0.78 + gl_FragCoord.y * 0.56) * 0.58;
  float hatch_line = smoothstep(0.60, 0.92, sin(hatch_coord + wash_n1 * 2.5));
  float hatch_mask = (1.0 - smoothstep(0.06, 0.38, lum)) * hatch_line * u_hatch_str;

  // Crisp Fresnel contour outline
  float outline = smoothstep(0.60, 0.80, rim) * u_outline_str;

  float stipple_alpha = clamp(max(max(dot_ink * u_stipple_str, hatch_mask * 0.52), detail_ink), 0.0, 1.0);
  vec3 col = mix(gouache_base, ink_col, stipple_alpha);

  // Wet rock specular gleam + crisp contour ink
  col = mix(col, mix(vec3(0.98, 0.99, 0.98), vec3(1.0, 0.88, 0.72), u_sunset_mix), clamp(wet_spec, 0.0, 0.88));
  // Soft Malibu peach-rose sunset wash on sunlit faces when u_sunset_mix > 0
  vec3 sunset_tint = mix(vec3(0.88, 0.80, 0.88), vec3(1.04, 0.91, 0.82), ndotl);
  col = mix(col, col * sunset_tint, u_sunset_mix * 0.42);
  col = mix(col, ink_col * 0.40, outline);

  // Atmospheric coastal haze
  float dist = length(v_world_pos - cameraPosition);
  float haze = smoothstep(120.0, 285.0, dist);
  col = mix(col, u_haze_color, haze * 0.72);

  // Subtle 18fps 16mm celluloid film grain (0.0 by default)
  float film_frame = floor(u_time * 18.0);
  float grain = (hash12(floor(gl_FragCoord.xy * 0.5) + film_frame * 17.3) - 0.5) * u_grain_str;
  col = clamp(col + vec3(grain), 0.03, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createInkMaterial({
  washColor = null,
  lightColor = 0xf7f6f0,
  inkColor = 0x16181c,
  washOpacity = 0.80,
  tone = 0.72,
  contrast = 1.24,
  dotScale = 1.65,
  stipple = 0.0,
  outline = 0.78,
  hatch = 0.30,
  grain = 0.0,
  detailMode = 'standard',
  side = THREE.FrontSide,
} = {}) {
  const effectiveWash = washColor !== null ? washColor : lightColor;
  const modeInt = DETAIL_MODE_MAP[detailMode] ?? 0;
  return new THREE.ShaderMaterial({
    side,
    uniforms: {
      u_time: inkSharedUniforms.u_time,
      u_sun_dir: inkSharedUniforms.u_sun_dir,
      u_wave_speed: inkSharedUniforms.u_wave_speed,
      u_set_period: inkSharedUniforms.u_set_period,
      u_wave_spacing: inkSharedUniforms.u_wave_spacing,
      u_z_spawn: inkSharedUniforms.u_z_spawn,
      u_base_height: inkSharedUniforms.u_base_height,
      u_sunset_mix: inkSharedUniforms.u_sunset_mix,
      u_haze_color: inkSharedUniforms.u_haze_color,
      u_wash_color: { value: new THREE.Color(effectiveWash) },
      u_light_color: { value: new THREE.Color(lightColor) },
      u_ink_color: { value: new THREE.Color(inkColor) },
      u_wash_opacity: { value: washOpacity },
      u_base_tone: { value: tone },
      u_contrast: { value: contrast },
      u_dot_scale: { value: dotScale },
      u_stipple_str: { value: stipple },
      u_outline_str: { value: outline },
      u_hatch_str: { value: hatch },
      u_grain_str: { value: grain },
      u_detail_mode: { value: modeInt },
    },
    vertexShader: GOUACHE_VERT,
    fragmentShader: GOUACHE_FRAG,
  });
}
