import * as THREE from "three";

const SIZE = 1024;
const C = SIZE / 2;

/** Roughness of the clean mirror, written into the roughness map (material roughness is 1). */
export const BASE_ROUGHNESS = 0.07;

function makeCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  return { canvas, ctx };
}

function toTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Deterministic PRNG so the disc looks the same on every load. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function ring(
  ctx: CanvasRenderingContext2D,
  r0: number,
  r1: number,
  style: string | CanvasGradient,
) {
  ctx.beginPath();
  ctx.arc(C, C, r1 * C, 0, Math.PI * 2);
  ctx.arc(C, C, r0 * C, 0, Math.PI * 2, true);
  ctx.fillStyle = style;
  ctx.fill();
}

const grey = (v: number, a = 1) => {
  const c = Math.round(v * 255);
  return `rgba(${c},${c},${c},${a})`;
};

type Print = { r: number; a: number; w: number; h: number; tilt: number; strength: number };

/** The one faint fingerprint on the playing side. Polar position, as fractions of the ring. */
const FINGERPRINT: Print = { r: 0.7, a: -0.55, w: 0.11, h: 0.075, tilt: 0.9, strength: 0.35 };

/** A fingerprint: whorled ridges inside a soft oval. */
function drawPrint(ctx: CanvasRenderingContext2D, p: Print, ridge: string, haze: string) {
  ctx.save();
  ctx.translate(C + Math.cos(p.a) * p.r * C, C + Math.sin(p.a) * p.r * C);
  ctx.rotate(p.tilt);
  ctx.scale(1, p.h / p.w);
  const R = p.w * C;
  const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  fade.addColorStop(0, haze);
  fade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = fade;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ridge;
  ctx.lineWidth = 2.2;
  for (let k = 1; k < 16; k++) {
    ctx.globalAlpha = p.strength * (1 - k / 16);
    ctx.beginPath();
    ctx.ellipse(k * 0.6, -k * 0.3, k * R * 0.062, k * R * 0.055, 0.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Colour and roughness maps for the reflective data layer. Radius 1 on the canvas is the
 * ring's outer radius. The disc is clean; with `fingerprint`, one faint print breaks its
 * symmetry so the spin still shows, and in the roughness map it scatters light as haze.
 */
export function createSurfaceTextures(innerFraction: number, fingerprint = false) {
  const prints = fingerprint ? [FINGERPRINT] : [];

  const color = makeCanvas();
  const ctx = color.ctx;
  ctx.fillStyle = "#f4f5f8";
  ctx.fillRect(0, 0, SIZE, SIZE);
  // Written area: slightly darker with a cool tint, and a soft edge where it ends.
  const written = 0.8;
  ring(ctx, innerFraction, written, "#dcdbe6");
  const edge = ctx.createRadialGradient(C, C, (written - 0.012) * C, C, C, (written + 0.01) * C);
  edge.addColorStop(0, "rgba(160,150,190,0.35)");
  edge.addColorStop(1, "rgba(160,150,190,0)");
  ring(ctx, written - 0.012, written + 0.01, edge);
  const rand = rng(7);
  for (let i = 0; i < 14; i++) {
    const r = innerFraction + 0.02 + rand() * (written - innerFraction - 0.03);
    ctx.beginPath();
    ctx.arc(C, C, r * C, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(120,115,150,${0.05 + rand() * 0.08})`;
    ctx.lineWidth = 1 + rand() * 1.5;
    ctx.stroke();
  }
  for (const p of prints) drawPrint(ctx, p, "rgba(130,128,140,0.5)", "rgba(165,163,176,0.3)");

  const rough = makeCanvas();
  rough.ctx.fillStyle = grey(BASE_ROUGHNESS);
  rough.ctx.fillRect(0, 0, SIZE, SIZE);
  for (const p of prints) drawPrint(rough.ctx, p, grey(0.2, 0.6), grey(0.14, 0.6));

  // The print's oils catch a little light, even on the dark parts of the mirror.
  const glint = makeCanvas();
  glint.ctx.fillStyle = "#000";
  glint.ctx.fillRect(0, 0, SIZE, SIZE);
  for (const p of prints) {
    drawPrint(glint.ctx, p, "rgba(255,255,255,0.08)", "rgba(255,255,255,0.05)");
  }

  return {
    map: toTexture(color.canvas, THREE.SRGBColorSpace),
    roughnessMap: toTexture(rough.canvas, THREE.NoColorSpace),
    emissiveMap: toTexture(glint.canvas, THREE.SRGBColorSpace),
  };
}
