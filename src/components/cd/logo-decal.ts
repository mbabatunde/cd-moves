import * as THREE from "three";
import logoUrl from "@/assets/compact-disc-logo.png";
import { SPIN_BLUR_GLSL } from "./diffraction-material";

/** Width of the logo on the disc (disc radius = 1) and how far its centre sits from the hub. */
export const LOGO_WIDTH = 0.38;
export const LOGO_RADIUS = 0.62;
const UPSCALE_WIDTH = 1600;

const HALO_RADIUS = 5;

/**
 * Turns the black-on-white logo into white ink on transparent paper, with a soft dark
 * edge so the white still reads over the bright parts of the mirror. It is upscaled
 * first and the edge re-sharpened, so the print stays crisp when zoomed in.
 */
function inkTexture(image: HTMLImageElement, canvas: HTMLCanvasElement) {
  const mask = document.createElement("canvas");
  inkMask(image, mask);
  const pad = HALO_RADIUS * 2;
  canvas.width = mask.width + pad * 2;
  canvas.height = mask.height + pad * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Halo: the mask in black, stamped in a ring of offsets (canvas blur filters are not
  // available in every browser).
  const dark = document.createElement("canvas");
  dark.width = mask.width;
  dark.height = mask.height;
  const dctx = dark.getContext("2d");
  if (!dctx) return;
  dctx.drawImage(mask, 0, 0);
  dctx.globalCompositeOperation = "source-in";
  dctx.fillStyle = "#000";
  dctx.fillRect(0, 0, dark.width, dark.height);
  ctx.globalAlpha = 0.09;
  for (const r of [HALO_RADIUS * 0.5, HALO_RADIUS]) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.drawImage(dark, pad + Math.cos(a) * r, pad + Math.sin(a) * r);
    }
  }
  ctx.globalAlpha = 1;
  ctx.drawImage(mask, pad, pad);
}

/** The logo's lines as a white mask with transparent paper. */
function inkMask(image: HTMLImageElement, canvas: HTMLCanvasElement) {
  const height = Math.round((UPSCALE_WIDTH * image.height) / image.width);
  canvas.width = UPSCALE_WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, UPSCALE_WIDTH, height);
  const pixels = ctx.getImageData(0, 0, UPSCALE_WIDTH, height);
  const d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const luminance = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    const ink = (d[i + 3] / 255) * (1 - luminance);
    const t = Math.min(1, Math.max(0, (ink - 0.3) / 0.4));
    d[i] = d[i + 1] = d[i + 2] = 255;
    d[i + 3] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  ctx.putImageData(pixels, 0, 0);
}

/**
 * Printed logo, in white ink, for the back (label) side of the disc. Returns a plane in the disc's
 * local space, already facing -Y and placed below the hub, plus its ink material.
 * The material shares `uSpinBlur` with the data layer, so the print smears with the spin.
 */
export function createLogoDecal(spinSamples: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  // The texture is padded for the halo, so the plane is padded to match.
  const aspect = 435 / 213;
  const halo = (HALO_RADIUS * 2) / UPSCALE_WIDTH;
  const width = LOGO_WIDTH * (1 + 2 * halo);
  const height = LOGO_WIDTH / aspect + LOGO_WIDTH * 2 * halo;
  const geometry = new THREE.PlaneGeometry(width, height);
  // Text "up" points at the hub; then lie flat facing -Y, and turn so it reads
  // upright below the hub when the disc is seen from behind.
  geometry.translate(0, -LOGO_RADIUS, 0);
  geometry.rotateX(Math.PI / 2);
  geometry.rotateY(Math.PI);

  const uniforms = {
    uSpinBlur: { value: 0 },
    // Disc centre in the decal's UV space, and UV → disc units.
    uDecalCentre: { value: new THREE.Vector2(0.5, 0.5 + LOGO_RADIUS / height) },
    uDecalScale: { value: new THREE.Vector2(width, height) },
  };

  const material = new THREE.MeshStandardMaterial({
    // White ink (the colour lives in the texture). A little self-light, limited to the
    // white lines by the emissive map, keeps it reading white over dark parts of the mirror.
    color: "#ffffff",
    emissive: "#ffffff",
    emissiveIntensity: 0.6,
    emissiveMap: texture,
    map: texture,
    transparent: true,
    roughness: 0.4,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  material.userData.uniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n#define SPIN_SAMPLES ${spinSamples}\nuniform vec2 uDecalCentre;\nuniform vec2 uDecalScale;\n${SPIN_BLUR_GLSL}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        THREE.ShaderChunk.emissivemap_fragment.replace(
          "texture2D( emissiveMap, vEmissiveMapUv )",
          "spinSampleAround( emissiveMap, vEmissiveMapUv, uDecalCentre, uDecalScale )",
        ),
      )
      .replace(
        "#include <map_fragment>",
        THREE.ShaderChunk.map_fragment.replace(
          "texture2D( map, vMapUv )",
          "spinSampleAround( map, vMapUv, uDecalCentre, uDecalScale )",
        ),
      );
  };
  material.customProgramCacheKey = () => `cd-logo-${spinSamples}`;

  const image = new Image();
  image.onload = () => {
    inkTexture(image, canvas);
    // The canvas changed size, so drop the GPU copy and let it be re-allocated.
    texture.dispose();
    texture.needsUpdate = true;
  };
  image.src = logoUrl;

  return { geometry, material, texture };
}
