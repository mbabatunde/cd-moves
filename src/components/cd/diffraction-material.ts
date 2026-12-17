import * as THREE from "three";

/**
 * Mirror-finish metal plus diffraction from the scene's environment map.
 *
 * A CD's data layer is a spiral track with a ~1.6µm pitch: a reflective grating
 * whose grooves run tangentially. For every wavelength the grating reflects
 * light towards the viewer from a direction shifted away from the mirror
 * direction across the grooves (radially) by n·λ/d. Sampling the environment
 * in those directions, weighted by the colour of each wavelength, gives the
 * rainbow streaks and fringes of a real disc, driven by whatever surrounds it.
 */

const VERTEX_HEADER = /* glsl */ `
varying vec3 vDiffWorldPos;
varying vec3 vDiffWorldNormal;
varying vec3 vDiffRadial;
varying vec3 vDiffCentreView;
`;

const VERTEX_BODY = /* glsl */ `
vDiffWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vDiffWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
vec2 diffP = position.xz;
vDiffRadial = mat3(modelMatrix) * (vec3(diffP.x, 0.0, diffP.y) / max(length(diffP), 1e-4));
vDiffCentreView = normalize(cameraPosition - (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
`;

/**
 * Rotational motion blur: average a texture over the arc the disc turns through
 * while the frame is exposed, like a camera shutter. `centre` is the disc centre
 * in UV space and `scale` converts UV offsets to disc units, so it also works for
 * a decal whose UVs are not centred on the disc. Needs SPIN_SAMPLES defined.
 */
export const SPIN_BLUR_GLSL = /* glsl */ `
uniform float uSpinBlur;
vec4 spinSampleAround(sampler2D tex, vec2 uv, vec2 centre, vec2 scale) {
  if (uSpinBlur < 0.002) return texture2D(tex, uv);
  vec2 p = (uv - centre) * scale;
  vec4 acc = vec4(0.0);
  // Per-pixel jitter turns sample ghosting into fine noise that reads as a smooth smear.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < SPIN_SAMPLES; i++) {
    float a = uSpinBlur * ((float(i) + jitter) / float(SPIN_SAMPLES) - 0.5);
    float c = cos(a);
    float s = sin(a);
    acc += texture2D(tex, centre + vec2(c * p.x - s * p.y, s * p.x + c * p.y) / scale);
  }
  return acc / float(SPIN_SAMPLES);
}
`;

const FRAGMENT_HEADER = /* glsl */ `
uniform float uDiffPitch;
uniform float uDiffIntensity;
uniform float uDiffRoughness;
uniform float uDiffSaturation;
uniform float uDiffViolet;
uniform vec3 uKeyDir;
uniform float uKeyIntensity;
uniform float uKeySpread;
uniform float uKeyGlare;
uniform float uKeyPastel;
varying vec3 vDiffWorldPos;
varying vec3 vDiffWorldNormal;
varying vec3 vDiffRadial;
varying vec3 vDiffCentreView;
${SPIN_BLUR_GLSL}
vec4 spinSample(sampler2D tex, vec2 uv) {
  return spinSampleAround(tex, uv, vec2(0.5), vec2(1.0));
}

vec3 diffBump(vec3 x, vec3 yOffset) {
  vec3 y = 1.0 - x * x;
  return clamp(y - yOffset, 0.0, 1.0);
}

// Zucconi's six-bump fit of the visible spectrum (400–700nm) to linear RGB.
vec3 diffSpectrum(float w) {
  float x = (w - 400.0) / 300.0;
  const vec3 c1 = vec3(3.54585104, 2.93225262, 2.41593945);
  const vec3 x1 = vec3(0.69549072, 0.49228336, 0.27699880);
  const vec3 y1 = vec3(0.02312639, 0.15225084, 0.52607955);
  const vec3 c2 = vec3(3.90307140, 3.21182957, 3.96587128);
  const vec3 x2 = vec3(0.11748627, 0.86755042, 0.66077860);
  const vec3 y2 = vec3(0.84897130, 0.88445281, 0.73949448);
  return diffBump(c1 * (x - x1), y1) + diffBump(c2 * (x - x2), y2);
}
`;

const FRAGMENT_FUNCTION = /* glsl */ `
// The classic look of a disc under one broad light: for each point the grating sends
// wavelength d·|R·H|/n towards the viewer, so the colour depends on the angle around the
// disc. Where the grooves face the light (R·H ≈ 0) it glares white; where no visible
// wavelength fits, it goes dark. The light is fixed in the room, so it turns with the
// environment (device tilt) and shifts as you orbit.
vec3 keyLightColor(vec3 V, vec3 N, vec3 R, vec3 T, float surfaceRoughness) {
  vec3 L = normalize(transpose(envMapRotation) * uKeyDir);
  // Light the face you are looking at, so both sides of the disc share the look.
  if (dot(L, N) < 0.0) L = reflect(L, N);
  // Viewed as if through a long lens (one view direction for the whole disc), the pattern
  // is symmetric through the centre, like a product photograph.
  vec3 H = L + normalize(vDiffCentreView);
  float u = abs(dot(R, H));
  float t = dot(T, H);
  float lobe = exp(-(t * t) / (uKeySpread * uKeySpread));
  vec3 c = vec3(0.0);
  // The light has a size, so average over a small spread of angles: soft, blended bands.
  for (int k = -2; k <= 2; k++) {
    float uk = u + float(k) * 0.012;
    for (int n = 1; n <= 2; n++) {
      float lambda = uDiffPitch * uk / float(n);
      vec3 s = diffSpectrum(clamp(lambda, 400.0, 700.0)) * step(400.0, lambda) * step(lambda, 700.0);
      // Trim both ends of the spectrum: less purple, and less deep red, so the
      // cyan-green-yellow middle dominates as in a photographed disc.
      float tint = mix(uDiffViolet, 1.0, smoothstep(400.0, 480.0, lambda));
      tint *= mix(0.0, 1.0, 1.0 - smoothstep(530.0, 595.0, lambda));
      c += s * tint / sqrt(float(n));
    }
  }
  c /= 5.0;
  // Wash the bands towards white of the same brightness: soft pastels, as in a bright photo.
  c = mix(c, vec3(max(c.r, max(c.g, c.b))), uKeyPastel);
  c += vec3(uKeyGlare * exp(-(u * u) / 0.05));
  // Grime scatters the light, so it softens the pattern rather than sharpening it.
  return c * lobe * uKeyIntensity * (1.0 - 0.6 * smoothstep(0.1, 0.5, surfaceRoughness));
}

vec3 diffractionColor(float surfaceRoughness) {
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  vec3 V = normalize(cameraPosition - vDiffWorldPos);
  vec3 N = normalize(vDiffWorldNormal);
  vec3 R = vDiffRadial - dot(vDiffRadial, N) * N;
  R = normalize(R);
  vec3 T = cross(N, R);
  vec3 M = reflect(-V, N);
  float mR = dot(M, R);
  float mT = dot(M, T);

  // Fingerprints and dust scatter light, smearing the rainbow with them.
  float diffMip = roughnessToMip(max(uDiffRoughness, surfaceRoughness));
  vec3 sum = vec3(0.0);
  vec3 weight = vec3(0.0);
  for (int i = 0; i < DIFF_STEPS; i++) {
    float lambda = 400.0 + 300.0 * (float(i) + 0.5) / float(DIFF_STEPS);
    vec3 s = diffSpectrum(lambda);
    weight += s;
    // Fade out the deep-violet end, which otherwise tints the disc purple.
    s *= mix(uDiffViolet, 1.0, smoothstep(400.0, 470.0, lambda));
    for (int n = 1; n <= 2; n++) {
      float shift = float(n) * lambda / uDiffPitch;
      float orderGain = n == 1 ? 1.0 : 0.5;
      for (int side = -1; side <= 1; side += 2) {
        float r = mR + float(side) * shift;
        float nn = 1.0 - r * r - mT * mT;
        if (nn <= 0.0) continue;
        vec3 L = r * R + mT * T + sqrt(nn) * N;
        sum += s * orderGain * textureLod(envMap, envMapRotation * L, diffMip).rgb;
      }
    }
  }
  vec3 c = sum / max(weight, vec3(1e-4));
  // Push the colours apart: a photographed disc's rainbow reads far more saturated than
  // a strict spectral average, because the camera clips the hot orders.
  float l = luminance(c);
  c = max(vec3(0.0), l + (c - l) * uDiffSaturation);
  return c * envMapIntensity * uDiffIntensity + keyLightColor(V, N, R, T, surfaceRoughness);
#else
  return vec3(0.0);
#endif
}
`;

export type DiffractionQuality = {
  /** Wavelengths sampled per pixel for the rainbow. */
  spectrumSteps: number;
  /** Texture taps for the spin motion blur. */
  blurSamples: number;
};

export type DiffractionUniforms = {
  uSpinBlur: { value: number };
  uDiffPitch: { value: number };
  uDiffIntensity: { value: number };
  uDiffSaturation: { value: number };
  uDiffViolet: { value: number };
  uKeyIntensity: { value: number };
  uKeySpread: { value: number };
  uKeyGlare: { value: number };
  uKeyPastel: { value: number };
};

/** The live uniforms of a material made by `createDiffractionMaterial`. */
export function diffractionUniforms(material: THREE.Material) {
  return material.userData.uniforms as DiffractionUniforms;
}

export function createDiffractionMaterial(
  params: THREE.MeshPhysicalMaterialParameters,
  quality: DiffractionQuality,
) {
  const material = new THREE.MeshPhysicalMaterial(params);
  const uniforms = {
    uDiffPitch: { value: 1600 },
    uDiffIntensity: { value: 0.55 },
    uDiffSaturation: { value: 1 },
    uDiffViolet: { value: 1 },
    // Direction (environment space) and strength of the broad key light.
    // Chosen so that, face-on, the sides of the disc sit between the 1st and 2nd orders
    // (|R·H| ≈ 0.47, where no visible wavelength fits) and go dark, as in a photograph.
    uKeyDir: { value: new THREE.Vector3(0.38, -0.16, 0.91).normalize() },
    uKeyIntensity: { value: 0 },
    uKeySpread: { value: 1.2 },
    uKeyGlare: { value: 1 },
    uKeyPastel: { value: 0 },
    uDiffRoughness: { value: 0.06 },
    uSpinBlur: { value: 0 },
  };
  const defines = `#define DIFF_STEPS ${quality.spectrumSteps}\n#define SPIN_SAMPLES ${quality.blurSamples}\n`;

  // Grime (the dark marks in the colour map) dims the rainbow; the clean mirror leaves it untouched.
  if (!params.map) throw new Error("The diffraction material needs a colour map");

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_HEADER}`)
      .replace("#include <project_vertex>", `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${defines}${FRAGMENT_HEADER}`)
      .replace(
        "#include <map_fragment>",
        THREE.ShaderChunk.map_fragment.replace("texture2D( map,", "spinSample( map,"),
      )
      .replace(
        "#include <roughnessmap_fragment>",
        THREE.ShaderChunk.roughnessmap_fragment.replace(
          "texture2D( roughnessMap,",
          "spinSample( roughnessMap,",
        ),
      )
      .replace(
        "#include <emissivemap_fragment>",
        THREE.ShaderChunk.emissivemap_fragment.replace(
          "texture2D( emissiveMap,",
          "spinSample( emissiveMap,",
        ),
      )
      .replace(
        "#include <lights_physical_fragment>",
        THREE.ShaderChunk.lights_physical_fragment.replace(
          "texture2D( clearcoatRoughnessMap,",
          "spinSample( clearcoatRoughnessMap,",
        ),
      )
      .replace(
        "#include <envmap_physical_pars_fragment>",
        `#include <envmap_physical_pars_fragment>\n${FRAGMENT_FUNCTION}`,
      )
      .replace(
        "#include <opaque_fragment>",
        "outgoingLight += diffractionColor(roughnessFactor) * mix(0.35, 1.0, smoothstep(0.25, 0.7, luminance(sampledDiffuseColor.rgb)));\n#include <opaque_fragment>",
      );
  };
  material.userData.uniforms = uniforms;
  material.customProgramCacheKey = () =>
    `cd-diffraction-${quality.spectrumSteps}-${quality.blurSamples}`;

  return material;
}
