import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import type CameraControlsImpl from "camera-controls";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { quality } from "@/lib/device";
import { createDiffractionMaterial, diffractionUniforms } from "./diffraction-material";
import { createLogoDecal } from "./logo-decal";
import { SLEEVE_SIZE, Sleeve } from "./sleeve";
import { createSurfaceTextures } from "./textures";
import { VIEW_DIRECTION } from "./view";

// Units: 1 = 60mm, so the disc is a true-to-scale 120mm CD with a 15mm hole.
const R_OUT = 1;
const R_HOLE = 0.125;
const THICKNESS = 0.024;
const DATA_INNER = 0.375;
const DATA_OUTER = 0.985;
/** The narrow metallised "mirror band" between the clear hub and the data area. */
const MIRROR_BAND_INNER = 0.364;
const STACK_RING = [0.27, 0.3] as const;
const STACK_HEIGHT = 0.003;
const SEGMENTS = 256;
/** Widest motion-blur arc, in radians. */
const MAX_BLUR = 1.2;

/** Cross-section of the clear polycarbonate body, with the moulded stacking ring on both faces. */
function bodyGeometry() {
  const half = THICKNESS / 2;
  const [s0, s1] = STACK_RING;
  const edgeCentre = R_OUT - half;
  const rim: [number, number][] = [];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    rim.push([edgeCentre + Math.cos(a) * half, Math.sin(a) * half]);
  }
  const points: [number, number][] = [
    [R_HOLE, -half],
    [s0, -half],
    [s0 + 0.006, -half - STACK_HEIGHT],
    [s1 - 0.006, -half - STACK_HEIGHT],
    [s1, -half],
    ...rim,
    [s1, half],
    [s1 - 0.006, half + STACK_HEIGHT],
    [s0 + 0.006, half + STACK_HEIGHT],
    [s0, half],
    [R_HOLE, half],
    [R_HOLE, -half],
  ];
  return new THREE.LatheGeometry(
    points.map(([x, y]) => new THREE.Vector2(x, y)),
    SEGMENTS,
  );
}

/** A flat ring lying in the XZ plane, facing +Y (or -Y when `facingDown`). */
function flatRing(inner: number, outer: number, facingDown = false) {
  const geometry = new THREE.RingGeometry(inner, outer, SEGMENTS, 4);
  geometry.rotateX(facingDown ? Math.PI / 2 : -Math.PI / 2);
  return geometry;
}

/**
 * The clear polycarbonate body. Face-on it is nearly invisible; towards grazing angles it
 * turns reflective (Fresnel), so seen side-on the disc shows its thickness and a glossy edge.
 * A faint glow face-on keeps it from greying what shows through; it fades as the
 * reflection takes over.
 */
function plasticMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    color: "#dde3ec",
    emissive: "#f2f6ff",
    emissiveIntensity: 0.8,
    metalness: 0,
    roughness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    ior: 1.58,
    transparent: true,
    opacity: 0.07,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float bodyFresnel = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 5.0);
        totalEmissiveRadiance *= 1.0 - bodyFresnel;`,
      )
      .replace(
        "#include <opaque_fragment>",
        `diffuseColor.a = clamp(diffuseColor.a + bodyFresnel * 0.4, 0.0, 1.0);
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => "cd-plastic";
  return material;
}

/** Thin outlines in the clear hub: the hole's edge and both sides of the stacking ring. */
function hubLineRings(facingDown = false) {
  const rings = [
    [R_HOLE, R_HOLE + 0.008],
    [STACK_RING[0], STACK_RING[0] + 0.006],
    [STACK_RING[1] - 0.006, STACK_RING[1]],
  ].map(([inner, outer]) => flatRing(inner, outer, facingDown));
  const merged = mergeGeometries(rings);
  for (const ring of rings) ring.dispose();
  return merged;
}

/**
 * Alpha-mapped sheen for the clear hub: a faint frost overall, a soft highlight across the
 * upper left and a fainter one lower right, as on moulded clear plastic.
 */
function createHubSheen() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "rgba(247, 250, 255, 0.12)";
    ctx.fillRect(0, 0, size, size);
    const glint = ctx.createLinearGradient(0, 0, size, size);
    glint.addColorStop(0, "rgba(255, 255, 255, 0.55)");
    glint.addColorStop(0.32, "rgba(255, 255, 255, 0.14)");
    glint.addColorStop(0.5, "rgba(255, 255, 255, 0)");
    glint.addColorStop(0.78, "rgba(255, 255, 255, 0.1)");
    glint.addColorStop(1, "rgba(255, 255, 255, 0.3)");
    ctx.fillStyle = glint;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export type CompactDiscProps = {
  spinning: boolean;
  rpm: number;
  /** Put away: the disc slides into its sleeve, which carries it off the top of the screen. */
  inserted: boolean;
  /** Called once the disc has finished going in (true) or coming back out (false). */
  onTravelEnd?: (inserted: boolean) => void;
  /** Asks to insert the disc: a tap on it, or a swipe up on a touch screen. */
  onInsert?: () => void;
  /** A touch swipe has taken hold of the disc (so the camera should stop orbiting). */
  onSwipeStart?: () => void;
  /** The swipe was let go without inserting; the disc springs back. */
  onSwipeCancel?: () => void;
  /** Counts flip requests: each new value turns the disc over to its other side. */
  flips?: number;
  /**
   * Counts reset requests: each new value brings the disc to rest with the printed side
   * towards the usual view and the Compact Disc logo upright at the bottom.
   */
  orients?: number;
};

/** A drag shorter than this many pixels still counts as a tap. */
const TAP_SLOP = 6;
/** Pixels a touch must travel before it counts as a swipe one way or the other. */
const SWIPE_SLOP = 10;
/** A released swipe inserts once it is this far up the screen, or moving this fast. */
const SWIPE_DISTANCE = 0.12;
const SWIPE_SPEED = 350;
/** Past this lift a held disc meets resistance, so it never reaches the sleeve early. */
const HELD_FREE_LIFT = 0.3;

/** Where the sleeve waits for the disc: its open bottom edge just above the disc's reach. */
const DOCK_BOTTOM = 1.45;
const DOCK_Y = DOCK_BOTTOM + SLEEVE_SIZE / 2;
/** High enough that the sleeve is out of the wide view. */
const SLEEVE_AWAY_Y = DOCK_Y + 3.4;

/** Insert: the sleeve comes down, the disc slides in, then both leave. Eject runs it backwards. */
const ARRIVE = 0.75;
const SLIDE = 0.75;
const LEAVE = 0.65;
const SETTLE = 0.45;
/** Slowest spin while the disc travels into or out of the sleeve. */
const TRAVEL_RPM = 120;
/** Share of the spin blur the printed logo gets. */
const LOGO_BLUR = 0.25;

const easeOut = (s: number) => 1 - (1 - s) ** 3;
const easeIn = (s: number) => s ** 3;
const easeInOut = (s: number) => (s < 0.5 ? 4 * s ** 3 : 1 - (-2 * s + 2) ** 3 / 2);
/** How long turning the disc over takes, in seconds. */
const FLIP_TIME = 0.8;
/** How long a reset takes to settle the disc to the logo-at-the-bottom angle, in seconds. */
const ALIGN_TIME = 1.1;
/** Bounds on that time when the disc is spinning as the reset is pressed. */
const ALIGN_MIN = 0.7;
const ALIGN_MAX = 1.8;
/** The camera's angle round the disc in the usual view. */
const HOME_AZIMUTH = Math.atan2(VIEW_DIRECTION.x, VIEW_DIRECTION.z);
const clamp01 = (s: number) => Math.min(1, Math.max(0, s));

/**
 * Cubic Hermite curve from (y0, v0) to (y1, v1) over T seconds, at s in [0, 1]. It picks up
 * the speed a swipe let go at, so a flicked disc keeps moving instead of jerking.
 */
function hermite(y0: number, v0: number, y1: number, v1: number, T: number, s: number) {
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * y0 +
    (s3 - 2 * s2 + s) * T * v0 +
    (-2 * s3 + 3 * s2) * y1 +
    (s3 - s2) * T * v1
  );
}

type Travel = {
  /**
   * rest: on the table. held: following a finger. settle: springing back after a swipe.
   * insert / eject: the sleeve sequence. away: in the sleeve, off screen.
   */
  mode: "rest" | "held" | "settle" | "insert" | "eject" | "away";
  /** Height of the disc above its resting place, in world units, and its upward speed. */
  y: number;
  v: number;
  sleeveY: number;
  /** Where the current move started from, and when. */
  from: number;
  fromV: number;
  /** Where a swiped disc coasts to while the sleeve arrives. */
  coast: number;
  start: number;
  /** The camera has been sent back to the normal view for this move. */
  cameraBack: boolean;
  /** Which side of the scene the viewer was on at insert: 1 the usual front, -1 behind. */
  side: 1 | -1;
};

type Swipe = {
  id: number;
  x: number;
  /** Where the touch began, and where the disc was taken hold of (so it does not jump). */
  startY: number;
  y: number;
  claimed: boolean;
  samples: [number, number][];
};

const lookTarget = new THREE.Vector3();
const lookEye = new THREE.Vector3();

/**
 * Pulls the camera back and up so the disc and the docked sleeve are both in view, from the
 * side the viewer is already on (side -1 is the usual view turned half way round the disc).
 */
function frameSleeve(controls: CameraControlsImpl, camera: THREE.PerspectiveCamera, side: 1 | -1) {
  const bottom = -R_OUT - 0.1;
  const top = DOCK_Y + SLEEVE_SIZE / 2 + 0.1;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const tanH = tanV * camera.aspect;
  const distance = Math.max((top - bottom) / 2 / tanV, (SLEEVE_SIZE / 2 + 0.15) / tanH) * 1.05;
  lookTarget.set(0, (top + bottom) / 2, 0);
  lookEye.copy(VIEW_DIRECTION).multiplyScalar(distance);
  lookEye.x *= side;
  lookEye.z *= side;
  lookEye.add(lookTarget);
  void controls.setLookAt(
    lookEye.x,
    lookEye.y,
    lookEye.z,
    lookTarget.x,
    lookTarget.y,
    lookTarget.z,
    true,
  );
}

export function CompactDisc({
  spinning,
  rpm,
  inserted,
  onTravelEnd,
  onInsert,
  onSwipeStart,
  onSwipeCancel,
  flips = 0,
  orients = 0,
}: CompactDiscProps) {
  const travelRef = useRef<THREE.Group>(null);
  const sleeveRef = useRef<THREE.Group>(null);
  const travel = useRef<Travel>({
    mode: "rest",
    y: 0,
    v: 0,
    sleeveY: SLEEVE_AWAY_Y,
    from: 0,
    fromV: 0,
    coast: 0,
    start: 0,
    cameraBack: true,
    side: 1,
  });
  /** Turns the disc around, so it can face the viewer with either side without the camera moving. */
  const turnRef = useRef<THREE.Group>(null);
  /** The turn in progress: from one angle to the other, starting at `start` (seconds). */
  const turn = useRef({ from: Math.PI, to: Math.PI, start: -Infinity, duration: FLIP_TIME });
  const seenFlips = useRef(flips);
  useEffect(() => {
    if (flips === seenFlips.current) return;
    seenFlips.current = flips;
    const tr = turn.current;
    tr.from = turnRef.current?.rotation.y ?? tr.to;
    tr.to += Math.PI;
    tr.start = performance.now() / 1000;
    tr.duration = FLIP_TIME;
  }, [flips]);

  /** Settling the spin back to the logo-at-the-bottom angle, after a reset. */
  const align = useRef({
    from: 0,
    to: 0,
    fromV: 0,
    start: -Infinity,
    duration: ALIGN_TIME,
    requested: false,
  });
  const seenOrients = useRef(orients);
  useEffect(() => {
    if (orients === seenOrients.current) return;
    seenOrients.current = orients;
    // The frame loop picks this up and works out where to settle the spin and side.
    align.current.requested = true;
  }, [orients]);
  const swipe = useRef<Swipe | null>(null);
  /** Finger position mapped into the scene, while a swipe holds the disc. */
  const held = useRef(0);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const controls = useThree((s) => s.controls) as CameraControlsImpl | null;
  const viewHeight = useThree((s) => s.size.height);
  const latest = useRef({ onInsert, onSwipeStart, onSwipeCancel, controls });
  useLayoutEffect(() => {
    latest.current = { onInsert, onSwipeStart, onSwipeCancel, controls };
  });
  const spinRef = useRef<THREE.Group>(null);
  const frontRef = useRef<THREE.Mesh>(null);
  const backRef = useRef<THREE.Mesh>(null);
  const logoRef = useRef<THREE.Mesh>(null);
  const velocity = useRef(0);
  /** Frame time smoothed over a few frames, so one slow frame does not flash the spin blur. */
  const blurDt = useRef(1 / 60);

  // The sleeve is hidden until the first insert, and WebGL compiles a material's shaders the
  // first time it is drawn: done then, that stalls the start of the insert. Compile them now.
  useEffect(() => {
    const sleeve = sleeveRef.current;
    if (!sleeve) return;
    sleeve.visible = true;
    gl.compile(sleeve, camera, scene);
    sleeve.visible = false;
  }, [gl, camera, scene]);

  const parts = useMemo(() => {
    const ratio = DATA_INNER / DATA_OUTER;
    // The playing side carries one faint fingerprint; the label side is spotless.
    const marked = createSurfaceTextures(ratio, true);
    const clean = createSurfaceTextures(ratio);
    const dataMaterial = (textures: ReturnType<typeof createSurfaceTextures>) => {
      const material = createDiffractionMaterial(
        {
          // A mid-dark base mirror: the rainbow dominates, but the dark bands stay soft.
          color: "#4e5a56",
          map: textures.map,
          roughnessMap: textures.roughnessMap,
          emissive: "#ffffff",
          emissiveMap: textures.emissiveMap,
          emissiveIntensity: 0.05,
          metalness: 1,
          roughness: 1,
          // The lacquer carries the print too, so it shares the roughness map, scaled down
          // so the lacquer is glossier than the metal under it.
          clearcoat: 1,
          clearcoatRoughness: 0.3,
          clearcoatRoughnessMap: textures.roughnessMap,
        },
        quality,
      );
      const rainbow = diffractionUniforms(material);
      rainbow.uDiffIntensity.value = 0.15;
      rainbow.uKeyIntensity.value = 1.6;
      rainbow.uDiffSaturation.value = 1.6;
      rainbow.uDiffViolet.value = 0.7;
      rainbow.uDiffPitch.value = 1430;
      // Soft pastel bands with a little pink and lavender, like a bright product photo.
      rainbow.uKeyPastel.value = 0.12;
      return material;
    };
    const hubSheen = createHubSheen();
    return {
      // Clear polycarbonate: nearly invisible, plus glossy reflections. Only the face towards
      // the camera is drawn, and a faint glow keeps it from greying what shows through.
      body: plasticMaterial(),
      bodyGeometry: bodyGeometry(),
      dataFront: dataMaterial(marked),
      dataBack: dataMaterial(clean),
      front: flatRing(DATA_INNER, DATA_OUTER),
      back: flatRing(DATA_INNER, DATA_OUTER, true),
      // No grooves here, so it is a plain mirror with no rainbow; it reads dark face-on.
      band: new THREE.MeshPhysicalMaterial({
        color: "#8a8e96",
        metalness: 0.55,
        roughness: 0.2,
      }),
      // Thin edge where the metal layer meets the rim.
      rim: new THREE.MeshPhysicalMaterial({
        color: "#9a9ea6",
        metalness: 1,
        roughness: 0.25,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
      }),
      rimFront: flatRing(DATA_OUTER, DATA_OUTER + 0.006),
      // The metal layer's own edge: a thin silver line seen through the plastic side-on.
      rimEdge: new THREE.CylinderGeometry(
        DATA_OUTER + 0.006,
        DATA_OUTER + 0.006,
        0.004,
        SEGMENTS,
        1,
        true,
      ),
      rimBack: flatRing(DATA_OUTER, DATA_OUTER + 0.006, true),
      // Moulded details in the clear hub: the hole's edge and the stacking ring.
      hubLines: new THREE.MeshBasicMaterial({
        color: "#aeb4be",
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      }),
      hubLinesFront: hubLineRings(),
      hubLinesBack: hubLineRings(true),
      // The clamping area is bare polycarbonate: see-through, with a glossy sheen.
      // Unlit, because the dark studio would otherwise grey it.
      hubTint: new THREE.MeshBasicMaterial({
        map: hubSheen,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      hubGeometry: flatRing(R_HOLE, MIRROR_BAND_INNER),
      bandFront: flatRing(MIRROR_BAND_INNER, DATA_INNER),
      bandBack: flatRing(MIRROR_BAND_INNER, DATA_INNER, true),
      logo: createLogoDecal(quality.blurSamples),
      textures: [
        marked.map,
        marked.roughnessMap,
        marked.emissiveMap,
        clean.map,
        clean.roughnessMap,
        clean.emissiveMap,
        hubSheen,
      ],
    };
  }, []);

  /** Starts the sleeve sequence, carrying on from wherever (and however fast) the disc is. */
  const beginTravel = (mode: "insert" | "eject", now: number) => {
    const t = travel.current;
    t.mode = mode;
    t.start = now;
    t.from = t.y;
    t.fromV = Math.max(0, t.v);
    // A flicked disc drifts on a little while the sleeve arrives, but stays clear of it.
    t.coast = Math.min(Math.max(t.y, t.y + t.fromV * 0.15), HELD_FREE_LIFT + 0.15);
    t.cameraBack = false;
    // Insert with whichever side faces the viewer: never swing round to the other face.
    // Eject comes back out to the usual view, so the disc is turned while it is out of sight.
    if (mode === "insert") {
      const ctl = latest.current.controls;
      ctl?.getTarget(lookTarget);
      t.side = camera.position.z - lookTarget.z < 0 ? -1 : 1;
    } else {
      t.side = 1;
    }
    if (sleeveRef.current) sleeveRef.current.rotation.y = t.side === -1 ? Math.PI : 0;
    const ctl = latest.current.controls;
    if (ctl) frameSleeve(ctl, camera, t.side);
  };

  // A touch swipe up on the disc pushes it into the sleeve.
  useEffect(() => {
    const worldPerPixel = () =>
      (2 * camera.position.length() * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
      Math.max(viewHeight, 1);

    const end = (e: PointerEvent, cancelled: boolean) => {
      const sw = swipe.current;
      if (!sw || e.pointerId !== sw.id) return;
      swipe.current = null;
      if (!sw.claimed) return;
      const up = sw.startY - e.clientY;
      // Speed over the last ~100ms of the gesture.
      const now = performance.now();
      const recent = sw.samples.filter(([t]) => now - t < 100);
      const [t0, y0] = recent[0] ?? [now, e.clientY];
      const speed = now > t0 ? ((y0 - e.clientY) / (now - t0)) * 1000 : 0;
      const t = travel.current;
      t.v = Math.max(0, speed) * worldPerPixel();
      const inserting =
        !cancelled && (up > SWIPE_DISTANCE * viewHeight || (speed > SWIPE_SPEED && up > 24));
      if (inserting) {
        beginTravel("insert", now / 1000);
        latest.current.onInsert?.();
      } else {
        t.mode = "settle";
        t.from = t.y;
        t.fromV = t.v;
        t.start = now / 1000;
        latest.current.onSwipeCancel?.();
      }
    };
    const onMove = (e: PointerEvent) => {
      const sw = swipe.current;
      if (!sw || e.pointerId !== sw.id) return;
      const up = sw.y - e.clientY;
      const across = Math.abs(e.clientX - sw.x);
      if (!sw.claimed) {
        if (up > SWIPE_SLOP && up > across * 1.2) {
          sw.claimed = true;
          sw.y = e.clientY;
          travel.current.mode = "held";
          held.current = travel.current.y;
          latest.current.onSwipeStart?.();
        } else if (across > SWIPE_SLOP || -up > SWIPE_SLOP) {
          swipe.current = null; // an orbit or a pinch; leave it to the camera
        }
        return;
      }
      sw.samples.push([performance.now(), e.clientY]);
      if (sw.samples.length > 12) sw.samples.shift();
      // Follows the finger upwards, with resistance below the start and near the top.
      const lift = up * worldPerPixel();
      held.current =
        lift < 0
          ? lift * 0.25
          : lift <= HELD_FREE_LIFT
            ? lift
            : HELD_FREE_LIFT + (lift - HELD_FREE_LIFT) * 0.3;
    };
    const onUp = (e: PointerEvent) => end(e, false);
    const onCancel = (e: PointerEvent) => end(e, true);
    const onDown = (e: PointerEvent) => {
      // A second finger means a pinch, not a swipe.
      const sw = swipe.current;
      if (sw && e.pointerId !== sw.id) end(new PointerEvent("pointercancel", e), true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("pointerdown", onDown, true);
    };
    // beginTravel only reads refs and the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, viewHeight]);

  const beginSwipe = (e: ThreeEvent<PointerEvent>) => {
    // Fires once per mesh under the finger; the first is enough.
    e.stopPropagation();
    if (inserted || !onInsert || e.pointerType === "mouse") return;
    if (travel.current.mode !== "rest") return;
    swipe.current = {
      id: e.pointerId,
      x: e.nativeEvent.clientX,
      startY: e.nativeEvent.clientY,
      y: e.nativeEvent.clientY,
      claimed: false,
      samples: [[performance.now(), e.nativeEvent.clientY]],
    };
  };

  useEffect(
    () => () => {
      for (const material of [
        parts.body,
        parts.dataFront,
        parts.dataBack,
        parts.band,
        parts.rim,
        parts.hubLines,
        parts.hubTint,
        parts.logo.material,
      ]) {
        material.dispose();
      }
      for (const geometry of [
        parts.bodyGeometry,
        parts.front,
        parts.back,
        parts.rimFront,
        parts.rimBack,
        parts.rimEdge,
        parts.hubLinesFront,
        parts.hubLinesBack,
        parts.hubGeometry,
        parts.bandFront,
        parts.bandBack,
        parts.logo.geometry,
      ]) {
        geometry.dispose();
      }
      parts.logo.texture.dispose();
      for (const texture of parts.textures) texture.dispose();
    },
    [parts],
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    const now = performance.now() / 1000;
    const t = travel.current;
    const ctl = latest.current.controls;

    // Turning the disc over (the flip button), eased in and out.
    if (turnRef.current) {
      const tr = turn.current;
      const s = clamp01((now - tr.start) / tr.duration);
      turnRef.current.rotation.y = tr.from + (tr.to - tr.from) * easeInOut(s);
    }

    // Follow the prop: a button press inserts; eject brings it back.
    if (inserted && (t.mode === "rest" || t.mode === "held" || t.mode === "settle")) {
      beginTravel("insert", now);
    } else if (!inserted && (t.mode === "away" || t.mode === "insert")) {
      beginTravel("eject", now);
    }

    const elapsed = now - t.start;
    let y = t.y;
    let sleeveY = SLEEVE_AWAY_Y;
    switch (t.mode) {
      case "held":
        y = THREE.MathUtils.damp(t.y, held.current, 30, dt);
        break;
      case "settle": {
        const s = clamp01(elapsed / SETTLE);
        y = hermite(t.from, t.fromV, 0, 0, SETTLE, s);
        if (s >= 1) t.mode = "rest";
        break;
      }
      case "insert": {
        if (elapsed < ARRIVE) {
          // The sleeve comes down to meet the disc.
          const s = elapsed / ARRIVE;
          sleeveY = SLEEVE_AWAY_Y + (DOCK_Y - SLEEVE_AWAY_Y) * easeOut(s);
          y = hermite(t.from, t.fromV, t.coast, 0, ARRIVE, s);
        } else if (elapsed < ARRIVE + SLIDE) {
          // The disc slides up into it.
          const s = (elapsed - ARRIVE) / SLIDE;
          sleeveY = DOCK_Y;
          y = hermite(t.coast, 0, DOCK_Y, 0, SLIDE, s);
        } else {
          // The sleeve carries it away.
          const s = clamp01((elapsed - ARRIVE - SLIDE) / LEAVE);
          sleeveY = DOCK_Y + (SLEEVE_AWAY_Y - DOCK_Y) * easeIn(s);
          y = sleeveY;
          if (s >= 1) {
            t.mode = "away";
            // Out of sight now: turn the disc so the face that went in is the one that comes
            // back out towards the usual view.
            if (t.side === -1) {
              turn.current.from += Math.PI;
              turn.current.to += Math.PI;
            }
            void ctl?.reset(true);
            onTravelEnd?.(true);
          }
        }
        break;
      }
      case "eject": {
        if (elapsed < LEAVE) {
          // The sleeve brings the disc back down.
          const s = elapsed / LEAVE;
          sleeveY = SLEEVE_AWAY_Y + (DOCK_Y - SLEEVE_AWAY_Y) * easeOut(s);
          y = sleeveY;
        } else if (elapsed < LEAVE + SLIDE) {
          // The disc slides out of it.
          const s = (elapsed - LEAVE) / SLIDE;
          sleeveY = DOCK_Y;
          y = hermite(DOCK_Y, 0, 0, 0, SLIDE, s);
        } else {
          // The sleeve goes, and the camera returns to the disc.
          const s = clamp01((elapsed - LEAVE - SLIDE) / ARRIVE);
          sleeveY = DOCK_Y + (SLEEVE_AWAY_Y - DOCK_Y) * easeIn(s);
          y = 0;
          if (!t.cameraBack) {
            t.cameraBack = true;
            void ctl?.reset(true);
          }
          if (s >= 1) {
            t.mode = "rest";
            onTravelEnd?.(false);
          }
        }
        break;
      }
      case "away":
        y = SLEEVE_AWAY_Y;
        break;
      case "rest":
        y = 0;
        break;
    }
    t.v = dt > 0 ? (y - t.y) / dt : 0;
    t.y = y;
    t.sleeveY = sleeveY;

    if (travelRef.current) {
      travelRef.current.position.y = y;
      travelRef.current.visible = t.mode !== "away";
    }
    if (sleeveRef.current) {
      sleeveRef.current.position.y = sleeveY;
      sleeveRef.current.visible = t.mode === "insert" || t.mode === "eject";
    }

    // Ease towards the target speed, like a drive motor spinning up and coasting down.
    // On its way into (and out of) the sleeve the disc always turns, at least at
    // TRAVEL_RPM, even if the spin was paused on the table.
    const moving = t.mode === "insert" || t.mode === "eject" || t.mode === "away";
    const targetRpm = moving ? Math.max(spinning ? rpm : 0, TRAVEL_RPM) : spinning ? rpm : 0;
    const target = (targetRpm / 60) * Math.PI * 2;
    const rate = moving ? 3 : spinning ? 1.6 : 0.9;
    const al = align.current;
    if (al.requested && spinRef.current) {
      // Glide on round the way the disc spins (rotation decreases), from its current speed,
      // to a whole turn where the logo is at the bottom. Choose the turn a steady slowdown
      // would reach (about half the speed for the settle time), never so near that it has
      // to brake hard and overshoot, nor so far that it has to speed up first. A still disc
      // takes the nearest way round.
      const r = spinRef.current.rotation.y;
      const full = Math.PI * 2;
      const v0 = Math.max(0, velocity.current);
      const ideal = (v0 * ALIGN_TIME) / 2;
      let to = v0 === 0 ? Math.round(r / full) * full : Math.round((r - ideal) / full) * full;
      if (v0 > 0 && r - to < (v0 * ALIGN_TIME) / 3) to -= full;
      al.requested = false;
      al.from = r;
      al.fromV = -v0;
      al.to = to;
      al.start = now;
      // Time it so the disc only ever slows down: a steady slowdown from v0 to rest covers
      // v0 x time / 2, so allow 2 x distance / v0, within comfortable limits.
      al.duration =
        v0 > 0 ? THREE.MathUtils.clamp((2 * (r - to)) / v0, ALIGN_MIN, ALIGN_MAX) : ALIGN_TIME;
      // Turn round too if the plain side is the one facing the usual view, over the same
      // time as the spin settles. Turn the same way the camera swings home, so the two
      // motions read as one, rather than the disc whirling round against the camera.
      const tr = turn.current;
      const facingPrint = Math.abs(Math.cos(tr.to) + 1) < 1e-3;
      if (!facingPrint) {
        // Where the camera actually is now (the controls already report where it is heading).
        ctl?.getTarget(lookTarget);
        const azimuth = ctl
          ? Math.atan2(camera.position.x - lookTarget.x, camera.position.z - lookTarget.z)
          : HOME_AZIMUTH;
        const swing = Math.atan2(
          Math.sin(HOME_AZIMUTH - azimuth),
          Math.cos(HOME_AZIMUTH - azimuth),
        );
        tr.from = turnRef.current?.rotation.y ?? tr.to;
        tr.to += Math.abs(swing) > 0.05 && swing < 0 ? -Math.PI : Math.PI;
        tr.start = now;
        tr.duration = Math.max(al.duration, FLIP_TIME);
      }
    }
    const settling = !spinning && t.mode === "rest" && now - al.start < al.duration;
    if (settling) {
      // A reset eases the disc round to the logo-at-the-bottom angle, then holds still.
      const s = clamp01((now - al.start) / al.duration);
      const prev = spinRef.current?.rotation.y ?? al.to;
      const next = hermite(al.from, al.fromV, al.to, 0, al.duration, s);
      if (spinRef.current) spinRef.current.rotation.y = next;
      velocity.current = dt > 0 ? (prev - next) / dt : 0;
    } else {
      if (al.start > -Infinity && now - al.start >= al.duration && !spinning && t.mode === "rest") {
        velocity.current = 0;
        if (spinRef.current) spinRef.current.rotation.y = al.to;
        al.start = -Infinity;
      }
      velocity.current = THREE.MathUtils.damp(velocity.current, target, rate, dt);
      if (spinRef.current) spinRef.current.rotation.y -= velocity.current * dt;
    }
    // Blur across the angle turned during one frame, so fast spins smear like a real disc
    // instead of strobing (the wagon-wheel effect).
    blurDt.current += (dt - blurDt.current) * 0.15;
    const blur = Math.min(Math.abs(velocity.current) * blurDt.current, MAX_BLUR);
    if (frontRef.current) {
      diffractionUniforms(frontRef.current.material as THREE.Material).uSpinBlur.value = blur;
    }
    if (backRef.current) {
      diffractionUniforms(backRef.current.material as THREE.Material).uSpinBlur.value = blur;
    }
    // The print smears less, so the logo still reads as a logo going round rather than a smudge.
    if (logoRef.current) {
      diffractionUniforms(logoRef.current.material as THREE.Material).uSpinBlur.value =
        blur * LOGO_BLUR;
    }
  });

  return (
    <>
      <group
        ref={travelRef}
        onPointerDown={beginSwipe}
        onClick={(e) => {
          if (e.delta > TAP_SLOP || inserted) return;
          e.stopPropagation();
          onInsert?.();
        }}
        onPointerOver={() => {
          if (!inserted && onInsert) document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        {/* Starts turned round, so the printed Compact Disc side faces the viewer on load. */}
        <group ref={turnRef} rotation-y={Math.PI}>
          <group rotation={[Math.PI / 2, 0, 0]}>
            <group ref={spinRef}>
              <mesh
                ref={frontRef}
                geometry={parts.front}
                material={parts.dataFront}
                position-y={0.002}
              />
              <mesh
                ref={backRef}
                geometry={parts.back}
                material={parts.dataBack}
                position-y={-0.002}
              />
              <mesh geometry={parts.bandFront} material={parts.band} position-y={0.002} />
              <mesh geometry={parts.bandBack} material={parts.band} position-y={-0.002} />
              <mesh geometry={parts.rimFront} material={parts.rim} position-y={0.002} />
              <mesh geometry={parts.rimBack} material={parts.rim} position-y={-0.002} />
              <mesh geometry={parts.rimEdge} material={parts.rim} />
              <mesh geometry={parts.hubLinesFront} material={parts.hubLines} position-y={0.0015} />
              <mesh geometry={parts.hubLinesBack} material={parts.hubLines} position-y={-0.0015} />
              {/* Printed on the label side only. */}
              <mesh
                ref={logoRef}
                geometry={parts.logo.geometry}
                material={parts.logo.material}
                position-y={-0.0026}
              />
              <mesh geometry={parts.bodyGeometry} material={parts.body} renderOrder={1} />
            </group>
            {/* Outside the spin, so the sheen stays with the light while the disc turns. */}
            <mesh geometry={parts.hubGeometry} material={parts.hubTint} />
          </group>
        </group>
      </group>
      <Sleeve ref={sleeveRef} />
    </>
  );
}
