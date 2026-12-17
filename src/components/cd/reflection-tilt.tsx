import { useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";

const DEG = Math.PI / 180;
/** How far the reflected surroundings turn for the pointer at the window edge (radians). */
const POINTER_RANGE = { x: 0.35, y: 0.55 };
/** Moving the browser window across the whole screen turns the surroundings this much. */
const WINDOW_RANGE = 0.5;
/** Gyro tilt is followed 1:1 but clamped so wild motion does not flip the room. */
const GYRO_LIMIT = 70 * DEG;

type OrientationPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

/** Converts the device's beta/gamma into screen-space tilt, whichever way the screen is rotated. */
function screenTilt(beta: number, gamma: number) {
  const angle = screen.orientation?.angle ?? 0;
  switch (angle) {
    case 90:
      return { x: -gamma, y: beta };
    case 180:
      return { x: -beta, y: -gamma };
    case 270:
    case -90:
      return { x: gamma, y: -beta };
    default:
      return { x: beta, y: gamma };
  }
}

/**
 * Turns the scene's environment (what the disc reflects) as the device moves:
 * - Phones and tablets: the gyroscope. Tilting the screen turns the room in the
 *   reflection, as it would with a real disc held in your hand.
 * - Laptops and desktops: the pointer position, plus where the browser window
 *   sits on the screen.
 * `recalibrate` changes (e.g. on "reset view") take the current pose as neutral.
 */
export function ReflectionTilt({ recalibrate }: { recalibrate: number }) {
  const target = useRef({ x: 0, y: 0 });
  const pointer = useRef({ x: 0, y: 0 });
  const gyroBase = useRef<{ x: number; y: number } | null>(null);
  const hasGyro = useRef(false);

  useEffect(() => {
    gyroBase.current = null;
  }, [recalibrate]);

  useEffect(() => {
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null) return;
      hasGyro.current = true;
      const t = screenTilt(e.beta, e.gamma);
      if (!gyroBase.current) gyroBase.current = { ...t };
      const base = gyroBase.current;
      // Let the neutral pose drift slowly towards how the device is being held.
      base.x += (t.x - base.x) * 0.002;
      base.y += (t.y - base.y) * 0.002;
      target.current.x = THREE.MathUtils.clamp((t.x - base.x) * DEG, -GYRO_LIMIT, GYRO_LIMIT);
      target.current.y = THREE.MathUtils.clamp((t.y - base.y) * DEG, -GYRO_LIMIT, GYRO_LIMIT);
    };

    const onPointer = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pointer.current.x = (e.clientY / window.innerHeight - 0.5) * 2;
      pointer.current.y = (e.clientX / window.innerWidth - 0.5) * 2;
    };

    // iOS only delivers orientation events after permission is granted from a user gesture.
    const requestPermission = () => {
      const api = (window.DeviceOrientationEvent as unknown as OrientationPermission) ?? {};
      if (typeof api.requestPermission === "function") {
        api.requestPermission().catch(() => {});
      }
    };

    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("pointermove", onPointer);
    window.addEventListener("touchend", requestPermission, { once: true });
    window.addEventListener("click", requestPermission, { once: true });
    return () => {
      window.removeEventListener("deviceorientation", onOrientation);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("touchend", requestPermission);
      window.removeEventListener("click", requestPermission);
    };
  }, []);

  useFrame((state, delta) => {
    if (!hasGyro.current) {
      const sw = window.screen.availWidth || window.innerWidth;
      const sh = window.screen.availHeight || window.innerHeight;
      const winX = (window.screenX + window.outerWidth / 2) / sw - 0.5;
      const winY = (window.screenY + window.outerHeight / 2) / sh - 0.5;
      target.current.x = pointer.current.x * POINTER_RANGE.x + winY * WINDOW_RANGE;
      target.current.y = pointer.current.y * POINTER_RANGE.y + winX * WINDOW_RANGE;
    }
    const rot = state.scene.environmentRotation;
    const dt = Math.min(delta, 0.1);
    rot.x = THREE.MathUtils.damp(rot.x, target.current.x, 5, dt);
    rot.y = THREE.MathUtils.damp(rot.y, target.current.y, 5, dt);
  });

  return null;
}
