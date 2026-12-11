import { forwardRef, useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import * as THREE from 'three';
import { temp01ToRgb } from '../../../utils/colormap';
import { computeIsothermsAt } from '../../../utils/isotherms';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../../../utils/constants';
import { displayTemp, temperatureSymbol } from '../../../utils/helpers';
import { TemperatureUnit } from '../../../types';

const ISO_LEVELS = 6;

// A decoded frame's Celsius plane (utils/thermalFrame.ts) or a plain array.
type Grid = readonly number[] | Float32Array;

// Where a temperature stands in the range the surface is drawn over, 0..1. The range is the frame's own
// unless the player's colour scale is locked (thermalSurface3D), and then a pixel outside it saturates —
// pinned to the floor or the lid in height, and to the ramp's end in colour — as it does on the player.
const unitOf = (v: number, min: number, span: number) => {
  const t = (v - min) / span;
  return t < 0 ? 0 : t > 1 ? 1 : t;
};

// This module imports three.js and is code-split (loaded lazily on first modal open).

// Plane footprint (keeps the grid's aspect ratio: 1.2 × 1.6 for the sensor's own 120 × 160, the other
// way about for a capture shown on its side) and how tall the relief stands.
const PLANE_LONG = 1.6;
const RELIEF = 0.6;

/**
 * The world-space box the surface stands in, for a grid of `nx` × `ny` cells (the mesh is a
 * PlaneGeometry rotated flat): X = image width, Y = temperature (height), Z = image height. The grid's
 * longer side is PLANE_LONG, so the sensor's 120 × 160 is the 1.2 × 1.6 it always was, and a capture
 * stood upright from its side (160 × 120, see thermalSurface3D) is 1.6 × 1.2.
 */
interface Box {
  w: number; // plane width (X)
  h: number; // plane height (Z)
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const boxOf = (nx: number, ny: number): Box => {
  const long = Math.max(nx, ny, 1);
  const w = (PLANE_LONG * nx) / long;
  const h = (PLANE_LONG * ny) / long;
  return { w, h, x0: -w / 2, x1: w / 2, z0: -h / 2, z1: h / 2 };
};

interface SurfaceMeshProps {
  grid: Grid;
  nx: number;
  ny: number;
  min: number;
  max: number;
}

/** A displaced, vertex-colored plane: height = temperature, color = blue→red ramp. */
const SurfaceMesh = forwardRef<THREE.Mesh, SurfaceMeshProps>(({ grid, nx, ny, min, max }, ref) => {
  const geometry = useMemo(() => {
    const box = boxOf(nx, ny);
    const geo = new THREE.PlaneGeometry(box.w, box.h, nx - 1, ny - 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const span = max - min || 1;
    for (let i = 0; i < pos.count; i++) {
      const t = unitOf(grid[i], min, span); // 0..1 within the range drawn
      pos.setZ(i, t * RELIEF); // displace before rotation → becomes "up"
      const [r, g, b] = temp01ToRgb(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  }, [grid, nx, ny, min, max]);

  // Dispose the previous geometry when it changes or the mesh unmounts.
  useEffect(() => () => geometry.dispose(), [geometry]);

  // Lay the plane flat (height along world +Y) so OrbitControls reads it as a landscape.
  return (
    <mesh ref={ref} geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
      <meshStandardMaterial vertexColors roughness={0.85} metalness={0.05} side={THREE.DoubleSide} />
    </mesh>
  );
});
SurfaceMesh.displayName = 'SurfaceMesh';

// The surface volume's vertical extent (its footprint is the grid's: boxOf).
const Y0 = 0;
const Y1 = RELIEF;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Floor + two far walls of gridlines forming a 3-axis coordinate box around the surface. */
const GridLines = ({ box }: { box: Box }) => {
  const geometry = useMemo(() => {
    const { x0: X0, x1: X1, z0: Z0, z1: Z1 } = box;
    // One gridline every 0.2 world units along each side: 6 × 8 under the sensor's 1.2 × 1.6.
    const nx = Math.round(box.w / 0.2);
    const ny = 5;
    const nz = Math.round(box.h / 0.2);
    const p: number[] = [];
    // floor (Y = Y0)
    for (let i = 0; i <= nx; i++) {
      const x = lerp(X0, X1, i / nx);
      p.push(x, Y0, Z0, x, Y0, Z1);
    }
    for (let k = 0; k <= nz; k++) {
      const z = lerp(Z0, Z1, k / nz);
      p.push(X0, Y0, z, X1, Y0, z);
    }
    // far wall (Z = Z0)
    for (let i = 0; i <= nx; i++) {
      const x = lerp(X0, X1, i / nx);
      p.push(x, Y0, Z0, x, Y1, Z0);
    }
    for (let j = 0; j <= ny; j++) {
      const y = lerp(Y0, Y1, j / ny);
      p.push(X0, y, Z0, X1, y, Z0);
    }
    // left wall (X = X0)
    for (let k = 0; k <= nz; k++) {
      const z = lerp(Z0, Z1, k / nz);
      p.push(X0, Y0, z, X0, Y1, z);
    }
    for (let j = 0; j <= ny; j++) {
      const y = lerp(Y0, Y1, j / ny);
      p.push(X0, y, Z0, X0, y, Z1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    return g;
  }, [box]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color="#7d9bbd" transparent opacity={0.9} />
    </lineSegments>
  );
};

const labelStyle: React.CSSProperties = {
  color: '#cfe3ff',
  fontSize: 11,
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  userSelect: 'none',
  textShadow: '0 1px 2px rgba(0,0,0,0.85)',
};
const titleStyle: React.CSSProperties = { ...labelStyle, fontSize: 12, fontWeight: 600, color: '#9fb6d0' };

interface LabelProps {
  min: number;
  max: number;
  unit: TemperatureUnit;
  // The surface mesh to depth-test labels against, so a tick hides when the relief is in front of it.
  occludeRef: RefObject<THREE.Mesh>;
  box: Box;
}

const TICKS = [0, 0.5, 1];

/** Numeric tick values on all three axes (temperature + image pixel coordinates) and axis titles. */
const AxesLabels = ({ min, max, unit, occludeRef, box }: LabelProps) => {
  const { x0: X0, x1: X1, z0: Z0, z1: Z1 } = box;
  const sym = temperatureSymbol(unit);
  // drei raycasts toward each <Html> and hides it whenever this mesh sits between it and the camera.
  const occlude = useMemo(() => [occludeRef], [occludeRef]);
  return (
    <>
      {/* temperature scale (vertical / Y) */}
      {TICKS.map((f) => (
        <Html key={`t${f}`} position={[X0 - 0.06, lerp(Y0, Y1, f), Z1]} center style={labelStyle} occlude={occlude}>
          {displayTemp(min + (max - min) * f, unit).toFixed(1)} {sym}
        </Html>
      ))}
      {/* image-x ticks (width / X), normalized 0–1 to match the T(x) chart */}
      {TICKS.map((f) => (
        <Html
          key={`w${f}`}
          position={[lerp(X0, X1, f), Y0 - 0.04, Z1 + 0.05]}
          center
          style={labelStyle}
          occlude={occlude}
        >
          {f}
        </Html>
      ))}
      {/* image-y ticks (height / Z), normalized 0–1 to match the T(y) chart */}
      {TICKS.map((f) => (
        <Html
          key={`h${f}`}
          position={[X0 - 0.09, Y0 - 0.04, lerp(Z0, Z1, f)]}
          center
          style={labelStyle}
          occlude={occlude}
        >
          {f}
        </Html>
      ))}
      <Html position={[X0 - 0.06, Y1 + 0.1, Z1]} center style={titleStyle} occlude={occlude}>
        Temp
      </Html>
      <Html position={[0, Y0 - 0.12, Z1 + 0.1]} center style={titleStyle} occlude={occlude}>
        Width
      </Html>
      <Html position={[X0 - 0.2, Y0 - 0.12, 0]} center style={titleStyle} occlude={occlude}>
        Height
      </Html>
    </>
  );
};

/**
 * Isotherm contour lines traced on the surface. Because height encodes temperature, an isotherm at
 * temperature T is a horizontal slice at constant world-Y — classic topographic contours.
 */
const Isotherms3D = ({ grid, nx, ny, min, max }: { grid: Grid; nx: number; ny: number; min: number; max: number }) => {
  const geometry = useMemo(() => {
    const { x0: X0, x1: X1, z0: Z0, z1: Z1 } = boxOf(nx, ny);
    // Evenly spaced through the range drawn: the frame's own (as before), or the locked one — so under a
    // lock a contour stands at the same temperature on every frame.
    const span = max - min || 1;
    const levels = Array.from({ length: ISO_LEVELS }, (_, l) => min + (span * (l + 1)) / (ISO_LEVELS + 1));
    const lines = computeIsothermsAt(grid, nx, ny, levels);
    const p: number[] = [];
    const c: number[] = [];
    for (const line of lines) {
      const t = (line.value - min) / span; // 0..1 → blue→red, matching the surface ramp
      const y = t * RELIEF + 0.006; // lifted slightly to avoid z-fighting with the surface
      const [r, g, b] = temp01ToRgb(t);
      for (const s of line.segments) {
        p.push(lerp(X0, X1, s[0]), y, lerp(Z0, Z1, s[1]), lerp(X0, X1, s[2]), y, lerp(Z0, Z1, s[3]));
        c.push(r, g, b, r, g, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    return g;
  }, [grid, nx, ny, min, max]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  // Unlit (lineBasicMaterial) so the contours stay bright against the shaded surface.
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial vertexColors transparent opacity={0.95} />
    </lineSegments>
  );
};

interface Props {
  grid: Grid;
  // The grid's size, when it is not the sensor's own 120 × 160: a capture filed on its side is handed
  // over stood upright, 160 × 120 (thermalSurface3D), and the surface is that much wider than deep.
  nx?: number;
  ny?: number;
  min: number;
  max: number;
  unit: TemperatureUnit;
  showGrid: boolean;
  showIsotherms: boolean;
  // Captures the WebGL renderer so the parent can read its canvas for PNG export.
  glRef: MutableRefObject<{ domElement: HTMLCanvasElement } | null>;
}

// The opening camera: this direction from the orbit target, at this distance in a landscape viewport.
const CAMERA_POSITION = new THREE.Vector3(1.5, 1.25, 1.5);
const ORBIT_TARGET = new THREE.Vector3(0, 0.2, 0);

/**
 * Backs the opening camera off in a narrow viewport. The surface and its labels need about 1.1 world
 * units of half-width at the opening distance; a landscape box has that to spare (the vertical fov sets
 * the height, the aspect multiplies it into width), but the player box is usually portrait (3:4), where
 * the camera placed for a wide window cuts the corners off. Runs once per mount — the opening view only;
 * after that the orbit is the user's, even through a resize or full screen.
 */
const FitCamera = () => {
  const { camera, size } = useThree();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !size.width || !size.height) return;
    fitted.current = true;
    const aspect = size.width / size.height;
    const k = Math.max(1, 1.12 / aspect);
    camera.position.copy(CAMERA_POSITION).multiplyScalar(k);
    camera.lookAt(ORBIT_TARGET);
  }, [camera, size]);
  return null;
};

const Surface3DScene = ({
  grid,
  nx = IR_ARRAY_WIDTH,
  ny = IR_ARRAY_HEIGHT,
  min,
  max,
  unit,
  showGrid,
  showIsotherms,
  glRef,
}: Props) => {
  const meshRef = useRef<THREE.Mesh>(null);
  const box = useMemo(() => boxOf(nx, ny), [nx, ny]);
  return (
    <Canvas
      style={{ display: 'block' }}
      camera={{ position: CAMERA_POSITION.toArray(), fov: 45 }}
      dpr={[1, 2]}
      gl={{ preserveDrawingBuffer: true }} // required so toDataURL() can read the frame for export
      onCreated={({ gl }) => {
        glRef.current = gl;
      }}
    >
      <ambientLight intensity={0.7} />
      <directionalLight position={[3, 5, 2]} intensity={1.1} />
      <directionalLight position={[-3, 2, -2]} intensity={0.35} />
      <SurfaceMesh ref={meshRef} grid={grid} nx={nx} ny={ny} min={min} max={max} />
      {showGrid && <GridLines box={box} />}
      {showGrid && <AxesLabels min={min} max={max} unit={unit} occludeRef={meshRef} box={box} />}
      {showIsotherms && <Isotherms3D grid={grid} nx={nx} ny={ny} min={min} max={max} />}
      <FitCamera />
      {/* Left-drag turns, the wheel zooms, right-drag (or Shift / Ctrl / ⌘ + left-drag, or two fingers) pans
          in the screen's plane. */}
      <OrbitControls minDistance={1.2} maxDistance={6} target={ORBIT_TARGET.toArray()} />
    </Canvas>
  );
};

export default Surface3DScene;
