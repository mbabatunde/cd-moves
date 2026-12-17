import type { DiffractionQuality } from "@/components/cd/diffraction-material";

/** Phones and tablets: a touch-first pointer, or a small screen. Read once at startup. */
export const isMobile =
  typeof window !== "undefined" &&
  (window.matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 600);

/** Mobile GPUs get fewer shader samples, a smaller environment map and a lower pixel-ratio cap. */
export const quality: DiffractionQuality & { envResolution: number; maxDpr: number } = isMobile
  ? { spectrumSteps: 8, blurSamples: 6, envResolution: 256, maxDpr: 2 }
  : { spectrumSteps: 10, blurSamples: 10, envResolution: 512, maxDpr: 2 };
