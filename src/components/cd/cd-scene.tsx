import { CameraControls, Environment, Lightformer } from "@react-three/drei";
import { Canvas, useThree } from "@react-three/fiber";
import { type ComponentRef, type RefObject, useEffect, useRef } from "react";
import * as THREE from "three";
import { quality } from "@/lib/device";
import { CompactDisc, type CompactDiscProps } from "./compact-disc";
import { ReflectionTilt } from "./reflection-tilt";
import { VIEW_DIRECTION } from "./view";

export type CameraControlsHandle = ComponentRef<typeof CameraControls>;

type CdSceneProps = CompactDiscProps & {
  controlsRef: RefObject<CameraControlsHandle | null>;
  recalibrate: number;
};

// A flat mirror facing the camera reflects the direction opposite the camera's offset,
// so the key light sits there to run straight through the middle of the disc.
const KEY_LIGHT = new THREE.Vector3(-VIEW_DIRECTION.x, -VIEW_DIRECTION.y, VIEW_DIRECTION.z)
  .multiplyScalar(9)
  .toArray();

/**
 * Nested strips of falling brightness: a tall light with soft sides, so its reflection has
 * no hard edge. Narrower strips sit slightly closer, so each one shows in front of the next.
 */
const KEY_STRIPS = [
  { width: 0.5, intensity: 2 },
  { width: 1, intensity: 1 },
  { width: 1.7, intensity: 0.45 },
];

function KeyLight({ position }: { position: [number, number, number] }) {
  const [x, y, z] = position;
  return KEY_STRIPS.map(({ width, intensity }, i) => (
    <Lightformer
      key={width}
      form="rect"
      intensity={intensity}
      position={[x * (0.97 + i * 0.01), y * (0.97 + i * 0.01), z * (0.97 + i * 0.01)]}
      scale={[width, 40, 1]}
      target={[0, 0, 0]}
    />
  ));
}

/**
 * Studio built from emissive panels (no HDR download), laid out for the classic
 * look of a disc photographed face-on:
 * - one tall, narrow light behind the camera. Seen in the mirror it lights the top
 *   and bottom of the disc, and the grating fans it into colour sectors that change
 *   with the angle around the disc, going dark at the sides;
 * - a dim room, so the mirror reads dark where no light lands;
 * - small hot spots that show up as crisp glints on the glossy lacquer.
 */
function Studio() {
  return (
    <Environment resolution={quality.envResolution} frames={1}>
      <color attach="background" args={["#26272c"]} />

      <KeyLight position={KEY_LIGHT} />
      {/*
        Soft top light, floor bounce and side walls, all square to the disc's face. Face-on
        the mirror never shows them, but tilted or edge-on it does, so the disc keeps its
        shine and shape from the side instead of going dull grey.
      */}
      <Lightformer
        form="rect"
        intensity={0.7}
        position={[0, 9, 0]}
        scale={[12, 12, 1]}
        target={[0, 0, 0]}
      />
      <Lightformer
        form="rect"
        color="#b8bcc4"
        intensity={0.6}
        position={[0, -9, 1]}
        scale={[14, 10, 1]}
        target={[0, 0, 0]}
      />
      <Lightformer
        form="rect"
        color="#eef2f8"
        intensity={0.8}
        position={[-8, 1, -4]}
        scale={[6, 12, 1]}
        target={[0, 0, 0]}
      />
      <Lightformer
        form="rect"
        color="#eef2f8"
        intensity={0.55}
        position={[8, -1, -4]}
        scale={[4, 12, 1]}
        target={[0, 0, 0]}
      />

      {/* Gloss: small, hot highlights placed where the mirror shows them on the disc face. */}
      <Lightformer
        form="circle"
        intensity={30}
        position={[-1.5, 0.6, 9]}
        scale={0.22}
        target={[0, 0, 0]}
      />
      <Lightformer
        form="rect"
        intensity={18}
        position={[1.2, -1.6, 9]}
        scale={[0.5, 0.1, 1]}
        target={[0, 0, 0]}
      />

      {/* The same key light behind the disc, so the other face looks alike when you orbit round. */}
      <KeyLight position={[0, 1, -9]} />
    </Environment>
  );
}

const FOV = 35;
/** Breathing room around the disc (disc radius = 1). */
const FIT_MARGIN = 1.15;
/** CSS pixels kept clear at the top and bottom for the toolbar. */
const TOOLBAR_RESERVE = 116;
const SIDE_RESERVE = 12;

/**
 * Frames the disc for the current viewport, so it fills a portrait phone as well as a
 * landscape laptop, and makes that framing what "reset view" returns to.
 */
function FitToViewport({ controlsRef }: { controlsRef: RefObject<CameraControlsHandle | null> }) {
  const { width, height } = useThree((s) => s.size);
  const fitted = useRef(0);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls || width === 0 || height === 0) return;
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tanH = tanV * (width / height);
    // Fraction of each half-extent the disc may use once the toolbar and edges are kept clear.
    const usableV = Math.max(0.3, 1 - TOOLBAR_RESERVE / (height / 2));
    const usableH = Math.max(0.3, 1 - SIDE_RESERVE / (width / 2));
    const distance = FIT_MARGIN / Math.min(tanV * usableV, tanH * usableH);
    // Ignore tiny resizes (e.g. mobile browser bars sliding) so the user's zoom is kept.
    if (fitted.current && Math.abs(distance - fitted.current) / fitted.current < 0.08) return;
    fitted.current = distance;
    controls.maxDistance = distance * 2.2;
    const eye = VIEW_DIRECTION.clone().multiplyScalar(distance);
    void controls.setLookAt(eye.x, eye.y, eye.z, 0, 0, 0, false);
    controls.saveState();
  }, [controlsRef, width, height]);

  return null;
}

export function CdScene({ controlsRef, recalibrate, ...disc }: CdSceneProps) {
  return (
    <Canvas
      dpr={[1, quality.maxDpr]}
      camera={{ position: [0.5, 0.75, 4.6], fov: FOV, near: 0.01, far: 100 }}
      gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
      role="img"
      aria-label="A shiny compact disc. Drag to rotate, scroll or pinch to zoom."
    >
      <Studio />
      <ReflectionTilt recalibrate={recalibrate} />
      <CompactDisc {...disc} />
      <CameraControls
        ref={controlsRef}
        makeDefault
        minDistance={1.1}
        dollyToCursor
        smoothTime={0.2}
      />
      <FitToViewport controlsRef={controlsRef} />
    </Canvas>
  );
}
