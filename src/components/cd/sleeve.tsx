import { type Ref, useEffect, useMemo } from "react";
import * as THREE from "three";

/** A 125mm paper sleeve for the 120mm disc (1 unit = 60mm), lying in the XY plane. */
export const SLEEVE_SIZE = 2.1;
/** Half the gap between the sleeve's two panels; the disc slides in between them. */
const GAP = 0.03;
const WINDOW_RADIUS = 0.84;
const NOTCH_RADIUS = 0.2;

/** The front panel: a square with a round window and a thumb notch at the open (bottom) edge. */
function frontPanelGeometry() {
  const h = SLEEVE_SIZE / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-h, -h);
  shape.lineTo(-NOTCH_RADIUS, -h);
  shape.absarc(0, -h, NOTCH_RADIUS, Math.PI, 0, true);
  shape.lineTo(h, -h);
  shape.lineTo(h, h);
  shape.lineTo(-h, h);
  shape.lineTo(-h, -h);
  const window = new THREE.Path();
  window.absarc(0, 0, WINDOW_RADIUS, 0, Math.PI * 2, true);
  shape.holes.push(window);
  return new THREE.ShapeGeometry(shape, 64);
}

/** The closed sides and top, so the sleeve has some depth when seen at an angle. */
function edgesGeometry() {
  const h = SLEEVE_SIZE / 2;
  const t = 0.008;
  const depth = GAP * 2;
  const parts = [
    new THREE.BoxGeometry(t, SLEEVE_SIZE, depth).translate(-h, 0, 0),
    new THREE.BoxGeometry(t, SLEEVE_SIZE, depth).translate(h, 0, 0),
    new THREE.BoxGeometry(SLEEVE_SIZE, t, depth).translate(0, h, 0),
  ];
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  for (const part of parts) {
    const p = part.toNonIndexed();
    positions.push(...p.getAttribute("position").array);
    normals.push(...p.getAttribute("normal").array);
    p.dispose();
    part.dispose();
  }
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

/**
 * A white paper CD sleeve with a glassine window. Its open edge faces down, so the disc
 * slides up into it. The parent moves it; it is hidden until needed.
 */
export function Sleeve({ ref }: { ref: Ref<THREE.Group> }) {
  const parts = useMemo(() => {
    // Lit a little for shape, but mostly self-lit so it stays paper-white in the dark studio.
    const paper = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      roughness: 0.85,
      emissive: "#f4f6f9",
      emissiveIntensity: 0.92,
      side: THREE.DoubleSide,
    });
    return {
      paper,
      // Frosted glassine: the disc shows through, softened.
      glassine: new THREE.MeshPhysicalMaterial({
        color: "#ffffff",
        roughness: 0.4,
        emissive: "#ffffff",
        emissiveIntensity: 0.7,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
      border: new THREE.MeshBasicMaterial({ color: "#dfe3e9" }),
      front: frontPanelGeometry(),
      back: new THREE.PlaneGeometry(SLEEVE_SIZE, SLEEVE_SIZE),
      window: new THREE.CircleGeometry(WINDOW_RADIUS, 96),
      windowEdge: new THREE.RingGeometry(WINDOW_RADIUS, WINDOW_RADIUS + 0.012, 96),
      edges: edgesGeometry(),
    };
  }, []);

  useEffect(
    () => () => {
      for (const resource of Object.values(parts)) resource.dispose();
    },
    [parts],
  );

  return (
    <group ref={ref} visible={false}>
      <mesh geometry={parts.back} material={parts.paper} position-z={-GAP} />
      <mesh geometry={parts.front} material={parts.paper} position-z={GAP} />
      <mesh geometry={parts.windowEdge} material={parts.border} position-z={GAP + 0.001} />
      <mesh geometry={parts.window} material={parts.glassine} position-z={GAP - 0.002} />
      <mesh geometry={parts.edges} material={parts.paper} />
    </group>
  );
}
