import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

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
uniform float u_barrel_intensity;
uniform float u_reef_mode;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;
varying float v_barrel_shadow;
varying float v_curl_amount;

float breakwater_exposure(float world_x, float world_z) {
  if (u_reef_mode > 0.5) return 1.0;
  float bx = world_x * u_break_dir;
  float behind_tip = smoothstep(-16.0, 4.0, world_z);
  float inside_wall = smoothstep(19.0, 31.0, bx);
  return 1.0 - 0.84 * behind_tip * inside_wall;
}

// Evaluates full 3D displaced ocean point
struct OceanEval {
  vec3 pos;
  float foam;
  float face_energy;
  float barrel_shadow;
  float curl_amount;
};

OceanEval evaluate_ocean_3d(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  bool reef_mode = u_reef_mode > 0.5;
  float exposure = breakwater_exposure(world_x, world_z);

  float ph1 = world_z * (reef_mode ? 0.105 : 0.145) + bx * 0.025 - t * (reef_mode ? 0.92 : 1.15);
  float ph2 = world_z * (reef_mode ? 0.185 : 0.24) - bx * 0.085 - t * (reef_mode ? 1.32 : 1.62);
  float s1 = u_swell_amps.x * (reef_mode ? 1.65 : 1.0);
  float s2 = u_swell_amps.y * (reef_mode ? 1.45 : 1.0);
  float h = (sin(ph1) * s1 + sin(ph2) * s2) * (0.35 + 0.65 * exposure);

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;
  float barrel_shadow = 0.0;
  float curl_amount = 0.0;

  for (int i = 0; i < 4; i++) {
    float age = mod(t - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float wrap_offset = reef_mode
      ? clamp((bx - (u_reef_origin.x - 10.0)) * 0.045, -3.2, 3.2)
      : clamp((bx - u_reef_origin.x) * 0.08, -2.5, 4.0);
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    if (u < -38.0 || u > 28.0) {
      continue;
    }

    float entry_env = smoothstep(u_z_spawn + 4.0, u_z_spawn + 24.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 24.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    if (reef_mode) {
      float bx_peel = (u_reef_origin.x - 6.0) - (z_crest - u_reef_origin.y) / 0.72;
      float shoal = smoothstep(-38.0, 14.0, z_crest - u_reef_origin.y);

      float p = bx - bx_peel;
      float crest_spill = smoothstep(-3.0, 8.0, p) * shoal;
      float pocket = exp(-pow((p + 4.5) / 15.0, 2.0)) * shoal;
      float shoulder_env = smoothstep(-95.0, -18.0, p);

      float line_amp = mix(0.55, 1.0, shoulder_env);
      line_amp += 0.14 * pocket;
      line_amp = mix(line_amp, 0.84, crest_spill * 0.65);
      float wave_amp = u_base_height * mix(0.58, 1.0, shoal) * line_amp * life_env;

      float w_front = mix(10.2, 7.2, shoal);
      w_front = mix(w_front, 6.8, pocket * 0.55);
      float w_back = 15.5;
      float width = mix(w_back, w_front, smoothstep(-3.5, 3.5, u));

      float crest_bell = exp(-pow(u / width, 2.0));
      float trough = -0.18 * shoal * exp(-pow((u - 1.55 * w_front) / (1.0 * w_front), 2.0));
      float peak_lift = 0.08 * pocket * exp(-pow((u - 0.25) / 2.8, 2.0));

      h += wave_amp * (crest_bell + trough + peak_lift);
      // Gentle open-ocean rolling swell forward pitch (no tubing/barrelling)
      dz_total += crest_bell * shoal * life_env * 0.55 * (wave_amp / 2.8);

      float top_third_band = exp(-pow((u - 0.45) / 1.55, 2.0));
      float spill_foam = smoothstep(-5.5, 2.5, p) * (1.0 - smoothstep(12.0, 34.0, p)) * top_third_band * shoal * 0.82;
      float trail_lace = crest_spill * exp(-pow((u - 1.1) / 2.0, 2.0)) * 0.46;
      foam = max(foam, max(spill_foam, trail_lace) * life_env);

      float on_front_face = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
      float clean_face = (1.0 - crest_spill * 0.14) * on_front_face * shoal * life_env * line_amp;
      face_energy = max(face_energy, clean_face);
    } else {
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

      float local_h = wave_amp * (crest_bell + trough + sharp_boost);
      h += local_h;

      // Natural slight forward Gerstner pitch on all waves
      dz_total += crest_bell * shoal * life_env * exposure * 0.72 * (wave_amp / 2.2);

      // --- CLEAN CONCAVE BOWL SCOOP (Parametric 3D Green-Room tube handles the overhead arch!) ---
      if (u_barrel_intensity > 0.05) {
        float tube_lat = smoothstep(-22.0, -4.0, p) * (1.0 - smoothstep(2.5, 10.0, p));
        float tube_env = tube_lat * shoal * life_env * exposure * clamp(u_barrel_intensity, 0.0, 1.35);

        if (tube_env > 0.01) {
          float amp_ratio = clamp(wave_amp / 2.6, 0.4, 1.55);
          // Subtle crest forward lean where the parametric barrel ribbon emerges seamlessly
          float crest_lean = exp(-pow((u + 0.4) / 2.6, 2.0)) * 0.95 * tube_env * amp_ratio;
          // Concave scoop on the lower front face widens the hollow Green Room chamber
          float bowl_scoop = -0.90 * exp(-pow((u - 3.0) / 2.3, 2.0)) * tube_env * amp_ratio;

          dz_total += crest_lean + bowl_scoop;
          curl_amount = max(curl_amount, exp(-pow((u + 0.2) / 2.5, 2.0)) * tube_env * 0.55);

          // Soft ambient shadow cast onto the concave bowl beneath the glowing green tube
          float in_tube_z = smoothstep(0.2, 1.8, u) * (1.0 - smoothstep(4.5, 7.8, u));
          barrel_shadow = max(barrel_shadow, tube_env * in_tube_z * 0.65);
        }
      }

      float lip_band = exp(-pow((u - 0.45) / 2.4, 2.0));
      float bore_band = exp(-pow((u - 1.6) / 4.8, 2.0));
      float lip_foam = smoothstep(-4.8, 0.8, p) * (1.0 - smoothstep(4.5, 16.0, p)) * lip_band * shoal;
      float bore_foam = broken * bore_band * 0.92;
      foam = max(foam, (lip_foam * 1.15 + bore_foam) * life_env * exposure);

      float on_front_face = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
      float clean_face = (1.0 - broken * 0.65) * on_front_face * shoal * life_env * exposure * line_amp;
      face_energy = max(face_energy, clean_face);
    }
  }

  if (!reef_mode) {
    float rock_surge = 0.0;
    for (int j = 0; j < 4; j++) {
      float age_r = mod(t - float(j) * u_wave_spacing, u_set_period);
      float zc_r = u_z_spawn + age_r * u_wave_speed;
      rock_surge = max(rock_surge, exp(-pow((world_z - zc_r) / 6.8, 2.0)));
    }
    float rock_edge = exp(-pow((bx - 24.5) / 3.8, 2.0)) * smoothstep(-18.0, -5.0, world_z);
    float dynamic_rock_foam = rock_edge * (0.28 + 0.72 * rock_surge) * (0.78 + 0.22 * sin(t * 2.4 + world_z * 0.25));
    foam = clamp(max(foam, dynamic_rock_foam), 0.0, 1.0);
  } else {
    foam = clamp(foam, 0.0, 1.0);
  }

  OceanEval out_eval;
  out_eval.pos = vec3(world_x, h, world_z + dz_total);
  out_eval.foam = foam;
  out_eval.face_energy = clamp(face_energy, 0.0, 1.0);
  out_eval.barrel_shadow = clamp(barrel_shadow, 0.0, 1.0);
  out_eval.curl_amount = clamp(curl_amount, 0.0, 1.0);
  return out_eval;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  OceanEval center = evaluate_ocean_3d(wp.x, wp.z, u_time);

  // Exact 3D tangent-space normal from displaced curling surface so overhangs shade seamlessly!
  const float eps = 0.28;
  vec3 p_xp = evaluate_ocean_3d(wp.x + eps, wp.z, u_time).pos;
  vec3 p_xm = evaluate_ocean_3d(wp.x - eps, wp.z, u_time).pos;
  vec3 p_zp = evaluate_ocean_3d(wp.x, wp.z + eps, u_time).pos;
  vec3 p_zm = evaluate_ocean_3d(wp.x, wp.z - eps, u_time).pos;

  vec3 dPdx = p_xp - p_xm;
  vec3 dPdz = p_zp - p_zm;
  v_world_normal = normalize(cross(dPdz, dPdx));

  v_world_pos = center.pos;
  v_foam = center.foam;
  v_face_energy = center.face_energy;
  v_wave_height = center.pos.y;
  v_barrel_shadow = center.barrel_shadow;
  v_curl_amount = center.curl_amount;

  gl_Position = projectionMatrix * viewMatrix * vec4(center.pos, 1.0);
}
`;

// Realistic Watery Gouache Ocean Shader (Daylight + Soft Malibu Orange-to-Pink Sunset + Backlit Green Room)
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
varying float v_curl_amount;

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
  // Flip normal when viewing the overhanging underside of the curling barrel roof from inside!
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  vec2 uv1 = v_world_pos.xz * 0.25 + vec2(0.0, -u_time * 0.58);
  vec2 uv2 = v_world_pos.xz * 0.78 + vec2(u_time * 0.30 * u_break_dir, -u_time * 0.45);
  vec2 uv3 = v_world_pos.xz * 2.15 + vec2(-u_time * 0.24, -u_time * 0.96);
  vec2 uv_draw = vec2(v_world_pos.x * 0.85, v_world_pos.z * 0.22 - u_time * 1.15);

  float n1 = value_noise(uv1);
  float n2 = value_noise(uv2);
  float n3 = value_noise(uv3);
  float n_draw = value_noise(uv_draw);
  float ripple = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;

  vec3 N_rip = normalize(N + vec3((n2 - 0.5) * 0.20 + (n_draw - 0.5) * 0.10, 0.0, (n3 - 0.5) * 0.20));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(dot(N_rip, V), 0.0, 1.0), 3.4);
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 24.0);
  float spec_sharp = pow(clamp(dot(N_rip, H), 0.0, 1.0), 110.0);
  float height_grad = clamp((v_wave_height + 0.55) / 2.6, 0.0, 1.0);

  vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.72, height_grad));

  // Subsurface sunlit translucency on thin upper wave face & curling barrel ceiling ("Green Room" glow!)
  float sss = clamp(max(v_face_energy, v_curl_amount * 1.15) * smoothstep(0.16, 0.95, height_grad), 0.0, 1.0);
  vec3 green_room_glow = mix(u_jade_color, vec3(0.95, 0.72, 0.58), u_sunset_mix * 0.38);
  water_col = mix(water_col, green_room_glow, sss * 0.80);

  // Extra luminous backlit ceiling effect when looking up at the underside of the curled lip
  if (!gl_FrontFacing) {
    water_col = mix(water_col, green_room_glow * 1.18, 0.55 + 0.25 * n_draw);
  }

  water_col *= (0.78 + 0.38 * ndotl + (ripple - 0.5) * 0.16);
  water_col *= (1.0 - v_barrel_shadow * 0.28);

  // Soft sky reflection (dreamy rose-peach Malibu sheen at sunset)
  water_col = mix(water_col, u_sky_reflect_color, fresnel * (0.40 + 0.18 * u_sunset_mix));

  // Subtle drawn-up face lines & topographic contours
  float draw_lines = smoothstep(0.58, 0.78, n_draw) * max(v_face_energy, v_curl_amount) * 0.22;
  float contour_phase = v_wave_height * 5.2 + (n1 - 0.5) * 0.45;
  float contour_f = abs(fract(contour_phase) - 0.5);
  float slope_mag = length(N.xz);
  float contour_line = (1.0 - smoothstep(0.02, 0.06, contour_f)) * smoothstep(0.08, 0.28, slope_mag) * 0.32;

  vec3 deep_ink = u_deep_color * 0.34;
  vec3 col = mix(water_col, deep_ink, clamp(max(contour_line, draw_lines), 0.0, 0.58));

  // Sun glitter reflection path
  col += u_sun_color * (spec_broad * (0.16 + 0.22 * u_sunset_mix) + spec_sharp * 0.88);

  // --- Layered Whitewater Foam & Curling Lip Spray ---
  float foam_pat = n1 * 0.42 + n2 * 0.34 + n3 * 0.24;
  // Slightly accentuate whitewater along the pitching lip tip of the integrated curl
  float curl_lip_foam = smoothstep(0.55, 0.95, v_curl_amount) * 0.42;
  float foam_val = max(v_foam, curl_lip_foam) + (foam_pat - 0.5) * 0.42;

  float aerated = smoothstep(0.18, 0.42, foam_val);
  vec3 aerated_col = mix(vec3(0.66, 0.92, 0.90), vec3(0.95, 0.83, 0.80), u_sunset_mix * 0.50);
  col = mix(col, aerated_col, aerated * 0.60);

  float foam_edge = smoothstep(0.32, 0.40, foam_val) * (1.0 - smoothstep(0.40, 0.48, foam_val)) * 0.46;
  col = mix(col, deep_ink, foam_edge);

  float foam_fill = smoothstep(0.40, 0.56, foam_val);
  float lace = smoothstep(0.68, 0.84, foam_pat) * smoothstep(0.14, 0.42, v_foam) * 0.74;
  float total_foam = clamp(max(foam_fill, lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.91, 0.96, 0.96), vec3(0.99, 0.98, 0.96), 0.45 + 0.55 * ndotl);
  foam_lit = mix(foam_lit, vec3(0.99, 0.92, 0.90), u_sunset_mix * 0.38);
  col = mix(col, foam_lit, total_foam);

  // Soft atmospheric coastal horizon haze
  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float haze = smoothstep(115.0, 245.0, dist);
  col = mix(col, u_haze_color, haze * 0.80);

  gl_FragColor = vec4(clamp(col, 0.02, 1.0), 1.0);
}
`;

// Dedicated Parametric 3D Green-Room Barrel Tube Shader (glowing backlit emerald-jade ceiling!)
const BARREL_TUBE_VERTEX_SHADER = /* glsl */ `
varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec2 v_uv;

void main() {
  v_uv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_world_pos = wp.xyz;
  v_world_normal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BARREL_TUBE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float u_time;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_mid_color;
uniform vec3 u_jade_color;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_haze_color;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying vec2 v_uv;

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
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  // Upward-drawn glassy water streaks racing up the face and over the barrel ceiling
  vec2 streak_uv = vec2(v_uv.x * 16.0, v_uv.y * 5.2 - u_time * 1.45);
  vec2 ripple_uv = vec2(v_uv.x * 32.0 + u_time * 0.35, v_uv.y * 10.5 - u_time * 1.95);
  float n_streak = value_noise(streak_uv);
  float n_rip = value_noise(ripple_uv);
  float water_pat = n_streak * 0.62 + n_rip * 0.38;

  vec3 N_rip = normalize(N + vec3((n_rip - 0.5) * 0.16, 0.0, (n_streak - 0.5) * 0.16));
  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(dot(N_rip, V), 0.0, 1.0), 3.0);
  float spec = pow(clamp(dot(N_rip, H), 0.0, 1.0), 64.0);

  // Detect looking up at the overhead ceiling from inside the Green Room (works for both Left & Right breaks!)
  float inside_view = smoothstep(-0.08, 0.32, -V.y);

  // Rich emerald-jade base transitioning to glowing sunlit turquoise overhead
  vec3 outer_col = mix(u_mid_color, u_jade_color, smoothstep(0.08, 0.72, v_uv.y));
  vec3 inner_glow = mix(u_jade_color * 1.15, vec3(0.42, 0.96, 0.86), 0.45 + 0.45 * water_pat);
  vec3 col = mix(outer_col, inner_glow, inside_view * 0.82);

  // Luminous sunlit caustics streaming through the thin upper arch
  float thin_arch = smoothstep(0.18, 0.62, v_uv.y) * (1.0 - smoothstep(0.85, 1.0, v_uv.y));
  float caustic = smoothstep(0.56, 0.84, water_pat) * thin_arch;
  col += vec3(0.28, 0.62, 0.52) * caustic * (0.45 + 0.55 * inside_view);

  col *= (0.82 + 0.30 * ndotl);
  col = mix(col, u_sky_reflect_color, fresnel * (0.36 - 0.16 * inside_view));
  col += u_sun_color * spec * 0.65;

  // Delicate frothy lace right along the thin pitching outer lip edge (v_uv.y -> 1.0)
  float lip_edge = smoothstep(0.76, 0.97, v_uv.y);
  float lip_lace = smoothstep(0.28, 0.72, lip_edge + (n_rip - 0.5) * 0.35);
  vec3 foam_col = vec3(0.95, 0.99, 0.99);
  col = mix(col, foam_col, lip_lace * 0.88);

  // Seamless feathering at crest root (v_uv.y -> 0), open mouth (v_uv.x -> 1), and thin outer lip tip
  float root_fade = smoothstep(0.0, 0.10, v_uv.y);
  float tip_fade = 1.0 - smoothstep(0.92, 1.0, v_uv.y) * (1.0 - lip_lace * 0.45);
  float mouth_fade = 1.0 - smoothstep(0.84, 1.0, v_uv.x);
  float deep_fade = smoothstep(0.0, 0.08, v_uv.x);
  float alpha = root_fade * tip_fade * mouth_fade * deep_fade * mix(0.88, 0.76, inside_view);

  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float haze = smoothstep(115.0, 245.0, dist);
  col = mix(col, u_haze_color, haze * 0.80);

  if (alpha < 0.02) discard;
  gl_FragColor = vec4(clamp(col, 0.02, 1.0), alpha);
}
`;

export class OceanMesh {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.gridSegments = 144;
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
      u_barrel_intensity: { value: 0.0 },
      u_reef_mode: { value: 0.0 },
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
    this._buildBarrelRibbons();
    this._buildLipSpray();
    this._buildBarrelCurtain();
    this.waveField.bindUniforms(this.uniforms);
    this.syncPalette();

    if (this.settings) {
      this.settings.onChange(() => this.syncPalette());
    }
  }

  syncPalette() {
    const isReef = Boolean(this.settings && this.settings.isOuterReef && this.settings.isOuterReef());
    if (isReef) {
      // Moody Northern California Pacific swell + warm golden-smog horizon haze matching sf-matte.jpg
      this.uniforms.u_sun_dir.value.set(0.55, 0.36, 0.75).normalize();
      this.uniforms.u_sun_color.value.set(0xffebd0);
      this.uniforms.u_deep_color.value.set(0x0d2e42);
      this.uniforms.u_mid_color.value.set(0x1c5966);
      this.uniforms.u_jade_color.value.set(0x35968e);
      this.uniforms.u_sky_reflect_color.value.set(0xdcc9b4);
      this.uniforms.u_haze_color.value.set(0xd9ccb8);
      this.uniforms.u_sunset_mix.value = 0.28;
    } else {
      // Crisp Aotearoa daylight Breakwater Bay palette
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
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildBarrelRibbons() {
    this._ribbonSegAlong = 38;
    this._ribbonSegArc = 22;
    this._maxRibbons = 4;
    this._barrelRibbons = [];
    this._activeLipTips = []; // Stores outer lip edge points for the separated fine spray curtain

    const tubeMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: BARREL_TUBE_VERTEX_SHADER,
      fragmentShader: BARREL_TUBE_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });

    const cols = this._ribbonSegAlong + 1;
    const rows = this._ribbonSegArc + 1;
    const vertCount = cols * rows;

    const uvs = new Float32Array(vertCount * 2);
    const indices = [];
    for (let ia = 0; ia < cols; ia++) {
      const u = ia / this._ribbonSegAlong;
      for (let ir = 0; ir < rows; ir++) {
        const v = ir / this._ribbonSegArc;
        const idx = ia * rows + ir;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
      }
    }
    for (let ia = 0; ia < this._ribbonSegAlong; ia++) {
      for (let ir = 0; ir < this._ribbonSegArc; ir++) {
        const a = ia * rows + ir;
        const b = (ia + 1) * rows + ir;
        const c = (ia + 1) * rows + (ir + 1);
        const d = ia * rows + (ir + 1);
        indices.push(a, b, c);
        indices.push(a, c, d);
      }
    }

    for (let r = 0; r < this._maxRibbons; r++) {
      const geom = new THREE.BufferGeometry();
      const posArr = new Float32Array(vertCount * 3);
      geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geom.setIndex(indices);
      geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 300.0);

      const mesh = new THREE.Mesh(geom, tubeMat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.group.add(mesh);
      this._barrelRibbons.push({ mesh, posArr, geom });
    }
  }

  _updateBarrelRibbons(barrels) {
    this._activeLipTips.length = 0;
    const cols = this._ribbonSegAlong + 1;
    const rows = this._ribbonSegArc + 1;
    const reefOriginX = this.waveField.reefOriginX;

    const smoothstep = (e0, e1, x) => {
      const u = Math.max(0.0, Math.min(1.0, (x - e0) / (e1 - e0)));
      return u * u * (3.0 - 2.0 * u);
    };

    for (let r = 0; r < this._maxRibbons; r++) {
      const slot = this._barrelRibbons[r];
      if (!barrels || r >= barrels.length) {
        slot.mesh.visible = false;
        continue;
      }
      const b = barrels[r];
      slot.mesh.visible = true;

      const sizeScale = Math.max(0.9, Math.min(1.38, b.effHeight / 3.0));
      const spanLen = 19.5 * sizeScale;
      const pStart = 3.2;
      const strength = Math.min(1.25, b.strength);

      const lipTipsForBarrel = [];

      for (let ia = 0; ia < cols; ia++) {
        const uAlong = ia / this._ribbonSegAlong;
        // p from +3.2m (deep pocket) -> -16.3m * sizeScale (wide sunlit exit mouth)
        const p = pStart - uAlong * spanLen;
        const bx = b.bxPeel + p;
        const wx = bx * b.breakDir;

        const wrapOffset = Math.max(-2.5, Math.min(4.0, (bx - reefOriginX) * 0.08));
        const localZCrest = b.zCrest - wrapOffset;
        const crestY = this.waveField.sampleHeight(wx, localZCrest);

        // Smooth tube envelope: wide & high in the hollow chamber, tapering open toward the exit mouth
        const mouthEnv = smoothstep(-spanLen + 1.5, -5.5 * sizeScale, p);
        const deepEnv = 1.0 - smoothstep(1.8, 5.0, p);
        const tubeEnv = mouthEnv * deepEnv * Math.min(1.0, strength);

        // Generous elliptical arch so a standing VR surfer has cathedral-like green-room headroom!
        const rx = (2.85 * sizeScale) * (0.42 + 0.58 * tubeEnv);
        const ry = (1.28 * sizeScale) * (0.35 + 0.65 * tubeEnv);
        const thetaMax = 1.05 + 1.48 * tubeEnv; // up to ~145° clean wrap overhead & down outer wall
        const outerDrop = (2.25 * sizeScale) * tubeEnv;

        for (let ir = 0; ir < rows; ir++) {
          const s = ir / this._ribbonSegArc;
          const phi = s * thetaMax;

          // Root (s=0) tucks cleanly into the wave crest; arch rises high overhead & pitches far out in front
          const zOff = rx * (1.0 - Math.cos(phi));
          const yOff = ry * Math.sin(phi) - outerDrop * (s * s * s) - 0.14 * (1.0 - s);

          const vx = wx;
          const vy = Math.max(-0.15, crestY + yOff);
          const vz = localZCrest + zOff;

          const idx = (ia * rows + ir) * 3;
          slot.posArr[idx] = vx;
          slot.posArr[idx + 1] = vy;
          slot.posArr[idx + 2] = vz;

          if (ir === rows - 1) {
            lipTipsForBarrel.push({ x: vx, y: vy, z: vz, env: tubeEnv, p });
          }
        }
      }

      slot.geom.attributes.position.needsUpdate = true;
      slot.geom.computeVertexNormals();
      this._activeLipTips.push({ tips: lipTipsForBarrel, breakDir: b.breakDir, sizeScale });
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
      outline: 0.45,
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

  _buildBarrelCurtain() {
    // Fine, airy separated spray particle curtain detaching cleanly from the outer pitching tip
    // of the parametric barrel lip — well out in front of the surfer's headroom!
    this._curtainFallCount = 340;
    this._curtainBoilCount = 90;
    this._curtainCount = this._curtainFallCount + this._curtainBoilCount;

    const geo = new THREE.IcosahedronGeometry(0.11, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf4fcfb,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this._curtainMesh = new THREE.InstancedMesh(geo, mat, this._curtainCount);
    this._curtainMesh.frustumCulled = false;
    this._curtainMesh.renderOrder = 3;

    this._curtainData = [];
    for (let i = 0; i < this._curtainCount; i++) {
      const isBoil = i >= this._curtainFallCount;
      const idx = isBoil ? (i - this._curtainFallCount) : i;
      const total = isBoil ? this._curtainBoilCount : this._curtainFallCount;
      const baseSpan = (idx + 0.5) / total;
      this._curtainData.push({
        isBoil,
        uNorm: Math.min(0.95, Math.max(0.03, baseSpan * 0.88 + 0.04 + (Math.random() - 0.5) * 0.03)),
        phase: Math.random(),
        fallSpeed: isBoil ? (1.45 + Math.random() * 0.75) : (1.35 + Math.random() * 0.65),
        xJitter: (Math.random() - 0.5) * 0.65,
        zJitter: (Math.random() - 0.5) * 0.55,
        yJitter: Math.random(),
        scale: isBoil ? (0.85 + Math.random() * 1.15) : (0.55 + Math.random() * 0.95),
        streakY: isBoil ? 0.9 : (1.25 + Math.random() * 0.75),
      });
    }
    this._curtainDummy = new THREE.Object3D();
    this.group.add(this._curtainMesh);
  }

  _updateBarrelCurtain() {
    if (!this._activeLipTips || this._activeLipTips.length === 0) {
      this._curtainMesh.visible = false;
      return;
    }
    this._curtainMesh.visible = true;

    const tSim = this.waveField.simTime;
    const numBarrels = this._activeLipTips.length;

    const smoothstep = (e0, e1, x) => {
      const u = Math.max(0.0, Math.min(1.0, (x - e0) / (e1 - e0)));
      return u * u * (3.0 - 2.0 * u);
    };

    for (let i = 0; i < this._curtainCount; i++) {
      const d = this._curtainData[i];
      const bTips = this._activeLipTips[i % numBarrels];
      const tips = bTips.tips;
      const tipIdx = Math.min(tips.length - 1, Math.floor(d.uNorm * tips.length));
      const tip = tips[tipIdx];

      if (!tip || tip.env < 0.14) {
        this._curtainDummy.position.set(0, -50, 0);
        this._curtainDummy.scale.setScalar(0.001);
        this._curtainDummy.updateMatrix();
        this._curtainMesh.setMatrixAt(i, this._curtainDummy.matrix);
        continue;
      }

      const flatY = -0.22;
      const t = (d.phase + tSim * d.fallSpeed) % 1.0;

      if (!d.isBoil) {
        // Fine spray detaches cleanly forward & down from the outer pitching tip of the parametric lip
        const detachForward = 0.25 + (1.35 + d.zJitter * 0.55) * t;
        const px = tip.x + d.xJitter;
        const pz = tip.z + detachForward;
        const dropH = Math.max(0.35, tip.y - flatY);
        const py = tip.y - dropH * (0.25 * t + 0.75 * t * t);

        const lifeEnv = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.86, 1.0, t));
        const sc = d.scale * lifeEnv * (0.55 + 0.45 * tip.env);

        this._curtainDummy.position.set(px, py, pz);
        this._curtainDummy.rotation.set(0, 0, 0);
        this._curtainDummy.scale.set(
          Math.max(0.001, sc),
          Math.max(0.001, sc * d.streakY),
          Math.max(0.001, sc)
        );
      } else {
        // Airy frothy mist rising where the separated spray curtain lands on the flats
        const px = tip.x + d.xJitter * 1.4;
        const pz = tip.z + 1.55 + d.zJitter * 0.95 + t * 0.85;
        const bounce = Math.sin(t * Math.PI);
        const py = flatY + bounce * (0.45 + d.yJitter * 0.55);
        const sc = d.scale * (0.35 + 0.85 * bounce) * tip.env;

        this._curtainDummy.position.set(px, py, pz);
        this._curtainDummy.rotation.set(0, 0, 0);
        this._curtainDummy.scale.setScalar(Math.max(0.001, sc));
      }

      this._curtainDummy.updateMatrix();
      this._curtainMesh.setMatrixAt(i, this._curtainDummy.matrix);
    }
    this._curtainMesh.instanceMatrix.needsUpdate = true;
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    const barrels = this.waveField.getActiveBarrels();
    this._updateBarrelRibbons(barrels);

    const barrelOn = this.settings && this.settings.getBarrelIntensity() > 0.5;
    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.3;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        const spitOut = barrelOn && i % 3 === 0 ? -this.waveField.breakDirection * (4.0 + Math.random() * 3.5) : 0.0;
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 3.2 + spitOut * 0.45,
          pt.y + 0.25 + Math.random() * 0.5,
          pt.z + (barrelOn ? 3.8 : 0.9) + (Math.random() - 0.5) * 1.4
        );
        s.vel.set(spitOut + (Math.random() - 0.5) * 2.0, 1.5 + Math.random() * 2.2, 2.2 + Math.random() * 2.2);
        s.life = 0.0;
      } else {
        s.vel.y -= 7.8 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.15 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;

    this._updateBarrelCurtain();
  }
}
