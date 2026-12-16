import { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  ProbeArea,
  REFERENCE_PROBE,
  SENSOR_SPECS,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  probeLetter,
  ringRadii,
  sensorParam,
  sensorProbes,
} from '../../../measure/core/virtualSensors';
import { flowArrowDrawing } from '../../../measure/core/probeShapes';
import { turnedCursor } from '../../../measure/framePointer';
import { sampleHeatFlowArrows } from '../../../utils/lineProfile';
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import { END_HANDLE_R, FONT_FAMILY, HOVERED, LABEL_BG, SELECTED, f, textWidth } from '../profileLine/rulerStyle';
import type { LiveReading } from './sensorReadings';
import { REFERENCE_COLOR, onDark } from './sensorStore';

// One virtual sensor drawn on the frame. Each kind is drawn as the instrument it is — two probes and a
// lead for a differential thermometer, a compass needle for the heat flux (across the disc, or the
// rectangle, it reads, over the small arrows of the flow at each place in it), a bracket across a spot for
// its width — so the picture says what is being measured before the label is read. All of it is SVG in
// the layer's own px (the frame as stored, whichever way up it is shown), white with a dark edge so it
// holds on any palette, the sensor's own series colour on what it FOUND: the front, the hottest point,
// the pixels it counted — but the two finds of a ring or of an area, its hottest point and its coldest, in
// a red and a blue of their own, to be told apart. Colours are inline, not CSS: a screenshot's html2canvas
// reads no stylesheet.

interface Pt {
  x: number;
  y: number;
}

/**
 * Which part of a sensor a drag has hold of: all of it, one of its two points, a box's other corners — or,
 * on a sensor of several probes, one probe (by its place among them), or a handle on that probe's measuring
 * area: `sx` and `sy` say which side of the probe the handle is on each way (0 = not that way). Or, on a
 * ring, a corner of the box about it (`frame`) — or, on one that is a rectangle, a side of it too: `sx`
 * and `sy` say which side of the centre it is on.
 */
export type SensorGrip =
  | 'body'
  | 'p1'
  | 'p2'
  | 'c12'
  | 'c21'
  | { probe: number; sx?: number; sy?: number }
  | { frame: true; sx: number; sy: number };

interface Props {
  sensor: VirtualSensor;
  /** Its name and series colour, as the log draws it. */
  name: string;
  color: string;
  /** What the label says after the name ("ΔT +3.2 °C"). */
  readout: string;
  /**
   * What is written beside its points. A sensor of probes: what each reads (the reference its temperature,
   * the others their difference). A ring: the temperature of its hottest point, then of its coldest.
   */
  pointNotes?: string[] | null;
  reading: LiveReading;
  /** The layer's size in px, and the thermal frame's in pixels (what `runs` count in). */
  w: number;
  h: number;
  frameW: number;
  frameH: number;
  /** The frame on screen itself: what a heat flux sensor's small arrows are read from. */
  frame?: SensorFrame | null;
  /** The clockwise turn the frame is shown with: the label is stood back upright against it. */
  turn: PictureRotation;
  selected: boolean;
  hovered: boolean;
  onGrip: (e: ReactPointerEvent, grip: SensorGrip, handle?: Pt) => void;
  onHover: (over: boolean) => void;
  /** A double-click: its settings. */
  onSettings: () => void;
  /** A right-click: its menu, where the pointer is — on which of its probes, if on one. */
  onMenu: (e: React.MouseEvent, probe?: number) => void;
}

const HALO = 'rgba(0,0,0,0.55)';
// The hottest point of a ring or of an area, and its coldest: the same two on every one, whatever its
// series colour.
const HOT_COLOR = '#ff4d4f';
const COLD_COLOR = '#3b9eff';
const FONT_PX = 12;
const NAME_FONT = `600 ${FONT_PX}px ${FONT_FAMILY}`;
const TEXT_FONT = `${FONT_PX}px ${FONT_FAMILY}`;
const PILL_H = 20;
const PILL_PAD = 7;
const textStyle: CSSProperties = { userSelect: 'none', pointerEvents: 'none', fontFamily: FONT_FAMILY };
const hitStyle = (events: 'stroke' | 'all', cursor = 'move'): CSSProperties => ({
  pointerEvents: events,
  cursor,
  touchAction: 'none',
});

const p = (pt: Pt) => `${f(pt.x)} ${f(pt.y)}`;
const seg = (a: Pt, b: Pt) => `M${p(a)}L${p(b)}`;
const ringPath = (c: Pt, r: number) =>
  `M${f(c.x - r)} ${f(c.y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
const ellipsePath = (c: Pt, rx: number, ry: number) =>
  `M${f(c.x - rx)} ${f(c.y)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0Z`;
const rectPath = (x: number, y: number, bw: number, bh: number) => `M${f(x)} ${f(y)}h${f(bw)}v${f(bh)}h${f(-bw)}Z`;
const add = (a: Pt, ux: number, uy: number, d: number): Pt => ({ x: a.x + ux * d, y: a.y + uy * d });

/** A line in the marker's ink: a dark edge under it, so it reads on a pale palette as on a dark one. */
const Ink = ({
  d,
  color = '#fff',
  width = 1.75,
  dash,
  fill = 'none',
  fillOpacity,
}: {
  d: string;
  color?: string;
  width?: number;
  dash?: string;
  fill?: string;
  fillOpacity?: number;
}) => (
  <>
    <path
      d={d}
      fill="none"
      stroke={HALO}
      strokeWidth={width + 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={dash}
    />
    <path
      d={d}
      fill={fill}
      fillOpacity={fillOpacity}
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={dash}
    />
  </>
);

/**
 * A letter beside a point (A, B): white — or the colour it is given — with a dark halo. `strong`: a
 * heavier halo, for a reading that may stand on the palette's white.
 */
const Letter = ({
  at,
  children,
  color = '#fff',
  strong = false,
}: {
  at: Pt;
  children: string;
  color?: string;
  strong?: boolean;
}) => (
  <text
    x={f(at.x)}
    y={f(at.y + 3.5)}
    textAnchor="middle"
    fontSize={10}
    fontWeight={700}
    fill={color}
    stroke={strong ? 'rgba(0,0,0,0.85)' : HALO}
    strokeWidth={strong ? 3.5 : 2.5}
    style={{ ...textStyle, paintOrder: 'stroke' }}
  >
    {children}
  </text>
);

/** A probe: the ring a reading is taken under, filled with the sensor's colour. */
const Probe = ({
  at,
  ink,
  color,
  square = false,
  solid = false,
}: {
  at: Pt;
  ink: string;
  color: string;
  square?: boolean;
  solid?: boolean;
}) => (
  <>
    <Ink
      d={square ? rectPath(at.x - 6, at.y - 6, 12, 12) : ringPath(at, 6.5)}
      color={ink}
      fill={color}
      fillOpacity={solid ? 0.95 : 0.55}
    />
    <circle cx={f(at.x)} cy={f(at.y)} r={1.6} fill="#fff" />
  </>
);

/** A probe's measuring area about its point, in px of a layer `w` × `h`. */
const areaPath = (at: Pt, area: ProbeArea, w: number, h: number) =>
  area.shape === 'ellipse'
    ? ellipsePath(at, (area.w * w) / 2, (area.h * h) / 2)
    : rectPath(at.x - (area.w * w) / 2, at.y - (area.h * h) / 2, area.w * w, area.h * h);

/** How far a probe's area reaches from its point in the direction (dx, dy), in px (0 for a point). */
const areaReach = (area: ProbeArea | undefined, w: number, h: number, dx: number, dy: number) => {
  if (!area) return 0;
  const hw = (area.w * w) / 2;
  const hh = (area.h * h) / 2;
  return area.shape === 'ellipse'
    ? 1 / Math.hypot(dx / hw, dy / hh)
    : Math.min(hw / Math.abs(dx || 1e-6), hh / Math.abs(dy || 1e-6));
};

const LETTER_FONT = `700 10px ${FONT_FAMILY}`;

const arrowHead = (tip: Pt, ux: number, uy: number, size = 7) => {
  const back = add(tip, ux, uy, -size);
  const l = add(back, uy, -ux, size * 0.5);
  const r = add(back, -uy, ux, size * 0.5);
  return `M${p(l)}L${p(tip)}L${p(r)}`;
};

// The small arrows of a heat flux sensor are set this far apart, in px of the frame on screen — the heat
// flow arrow's own spacing (40 of the 1080 its picture is across), but no closer than the first: closer,
// and they are a smudge under the needle. A region that does not hold three of them each way has none:
// two rows are two rows along its edges.
const FIELD_STEP = 40 / 1080;
const FIELD_STEP_MIN = 16;
const FIELD_SIDE_MAX = 14;

/**
 * The flow at each place inside a heat flux sensor, as the heat flow arrow draws it (the app's
 * heatFlowArrows over a lattice of single readings): a small arrow from hot to cold on each point, as long
 * as the flow there is strong. Two paths in the layer's px — the arrows worth their ink, and the faint
 * ones, barely over the camera's noise. Nothing where the region is too small for them, or switched off.
 */
function fluxField(
  sensor: VirtualSensor,
  frame: SensorFrame | null | undefined,
  centre: Pt,
  rx: number,
  ry: number,
  w: number,
  h: number,
): { clear: string; faint: string } | null {
  if (!frame || sensor.field === false || w <= 0 || h <= 0) return null;
  const step = Math.max(FIELD_STEP_MIN, FIELD_STEP * w);
  if (2 * rx < 3 * step || 2 * ry < 3 * step) return null;
  const count = (span: number) => Math.min(FIELD_SIDE_MAX, Math.max(2, Math.round(span / step)));
  const temps = frame.temps instanceof Float32Array ? frame.temps : Float32Array.from(frame.temps);
  let arrows;
  try {
    arrows = sampleHeatFlowArrows(
      temps,
      frame.width,
      frame.height,
      {
        cx: sensor.x1,
        cy: sensor.y1,
        rx: rx / w,
        ry: ry / h,
        kind: sensor.rect ? 'rect' : 'ellipse',
        cols: count(2 * rx),
        rows: count(2 * ry),
      },
      w,
      h,
    );
  } catch {
    return null;
  }
  const out = { clear: '', faint: '' };
  for (const arrow of arrows) {
    let d = '';
    for (const line of flowArrowDrawing(arrow, 'line').strokes)
      d += line.map(([x, y], i) => `${i ? 'L' : 'M'}${f(centre.x + x)} ${f(centre.y + y)}`).join('');
    if (arrow.faint) out.faint += d;
    else out.clear += d;
  }
  return out.clear || out.faint ? out : null;
}

/** A bar across the line at a point: where a front or an edge stands, the two sides of a width. */
const crossBar = (at: Pt, nx: number, ny: number, half: number) => seg(add(at, nx, ny, half), add(at, nx, ny, -half));

// What each kind draws between and about its two points. `a` and `b` are those points in px; (ux, uy) runs
// from A to B and (nx, ny) to its left as seen on screen.
function drawKind(
  kind: SensorKind,
  sensor: VirtualSensor,
  reading: LiveReading,
  g: { a: Pt; b: Pt; len: number; ux: number; uy: number; nx: number; ny: number },
  // (`turn`: the frame is shown turned, and a text stood upright against it lies across the layer's own
  // px; `avoid`: the label's box, which a text beside a point keeps clear of.)
  size: {
    w: number;
    h: number;
    frameW: number;
    frameH: number;
    frame?: SensorFrame | null;
    turn?: PictureRotation;
    avoid?: { x: number; y: number; w: number; h: number };
  },
  ink: string,
  color: string,
  pointNotes?: string[] | null,
): ReactNode {
  const { a, b, len, ux, uy, nx, ny } = g;
  const mark = reading.marks.point ? { x: reading.marks.point.x * size.w, y: reading.marks.point.y * size.h } : null;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const bw = Math.abs(b.x - a.x);
  const bh = Math.abs(b.y - a.y);
  const centre = { x: x + bw / 2, y: y + bh / 2 };
  const outline = sensor.ellipse ? ellipsePath(centre, bw / 2, bh / 2) : rectPath(x, y, bw, bh);

  switch (kind) {
    case 'delta': {
      // Probes, each on a lead to the reference they are read against. A probe is a ring on its point, or
      // the area it averages, outlined in dashes as a thermometer's is. The reference is the one in a colour
      // of its own (and, for who cannot tell the colours apart, with a second ring).
      const probes = sensorProbes(sensor);
      const at = probes.map((q) => ({ x: q.x * size.w, y: q.y * size.h }));
      const refIndex = REFERENCE_PROBE;
      const ref = at[refIndex];
      // (It keeps that colour while the sensor is selected or pointed at, when the rest is in that one ink.)
      const refInk = REFERENCE_COLOR;
      // Each letter stands past its probe, away from the reference; the reference's, away from the rest.
      const away = at.map((q, i) => {
        let dx = 0;
        let dy = 0;
        const from = (o: Pt, sign: number) => {
          const d = Math.hypot(q.x - o.x, q.y - o.y);
          if (d > 1e-6) {
            dx += (sign * (q.x - o.x)) / d;
            dy += (sign * (q.y - o.y)) / d;
          }
        };
        if (i === refIndex) at.forEach((o, j) => j !== i && from(o, 1));
        else from(ref, 1);
        const d = Math.hypot(dx, dy);
        return d > 1e-6 ? { dx: dx / d, dy: dy / d } : { dx: 0, dy: -1 };
      });
      return (
        <>
          {at.map((q, i) =>
            i === refIndex ? null : <Ink key={i} d={seg(q, ref)} color={ink} dash="5 4" width={1.5} />,
          )}
          {/* The areas, cut at the picture's edge as they are read. */}
          <svg x={0} y={0} width={f(size.w)} height={f(size.h)} style={{ overflow: 'hidden' }}>
            {probes.map((q, i) =>
              q.area ? (
                <Ink
                  key={i}
                  d={areaPath(at[i], q.area, size.w, size.h)}
                  color={i === refIndex ? refInk : ink}
                  width={1.5}
                  dash="4 3"
                  fill={i === refIndex ? REFERENCE_COLOR : color}
                  fillOpacity={0.22}
                />
              ) : null,
            )}
          </svg>
          {probes.map((q, i) => {
            const isRef = i === refIndex;
            return (
              <g key={i}>
                {q.area ? (
                  <Ink
                    d={ringPath(at[i], isRef ? 2.6 : 2.2)}
                    color={isRef ? refInk : ink}
                    fill={isRef ? REFERENCE_COLOR : '#fff'}
                    fillOpacity={1}
                    width={1}
                  />
                ) : (
                  <Probe at={at[i]} ink={isRef ? refInk : ink} color={isRef ? REFERENCE_COLOR : color} solid={isRef} />
                )}
                {isRef && <Ink d={ringPath(at[i], q.area ? 6 : 10)} color={refInk} width={1.25} />}
              </g>
            );
          })}
          {probes.map((q, i) => {
            // The reference says its own temperature. The others say their difference from it — but where
            // there is only one other, the label has it.
            const note = i === refIndex || probes.length > 2 ? pointNotes?.[i] : undefined;
            const text = note ? `${probeLetter(i)} ${note}` : probeLetter(i);
            const { dx, dy } = away[i];
            const tw = textWidth(text, LETTER_FONT);
            const off =
              (i === refIndex && !q.area ? 15 : 11) +
              areaReach(q.area, size.w, size.h, dx, dy) +
              Math.abs(dx) * (tw / 2) +
              Math.abs(dy) * 5;
            const spot = add(at[i], dx, dy, off);
            return (
              <Letter
                key={`l${i}`}
                color={i === refIndex ? onDark(REFERENCE_COLOR) : undefined}
                at={{
                  x: Math.min(Math.max(spot.x, tw / 2 + 2), Math.max(tw / 2 + 2, size.w - tw / 2 - 2)),
                  y: Math.min(Math.max(spot.y, 8), Math.max(8, size.h - 8)),
                }}
              >
                {text}
              </Letter>
            );
          })}
        </>
      );
    }
    case 'emissivity':
      return (
        <>
          <Ink d={seg(a, b)} color={ink} dash="2 4" width={1.5} />
          {/* A is the patch of tape whose emissivity is known; B the bare surface. */}
          <Probe at={a} ink={ink} color={color} square />
          <Probe at={b} ink={ink} color={color} />
          <Letter at={add(a, -ux, -uy, 15)}>A</Letter>
          <Letter at={add(b, ux, uy, 15)}>B</Letter>
        </>
      );
    case 'rate': {
      // A probe with a turning arrow about it: a reading over time.
      const r = 12;
      const arc = `M${f(a.x + r)} ${f(a.y)}A${r} ${r} 0 1 0 ${f(a.x)} ${f(a.y + r)}`;
      return (
        <>
          <Ink d={arc} color={ink} width={1.5} />
          <Ink d={arrowHead({ x: a.x + r, y: a.y }, 0, 1, 6)} color={ink} width={1.5} />
          <Probe at={a} ink={ink} color={color} />
        </>
      );
    }
    case 'gradient': {
      // A wedge along the line — the sign of a slope — and an arrow from A to B.
      const rise = Math.min(10, len * 0.25);
      const wedge = `M${p(a)}L${p(b)}L${p(add(b, nx, ny, rise))}Z`;
      return (
        <>
          <Ink d={wedge} color={ink} fill={color} fillOpacity={0.5} width={1.5} />
          <Ink d={arrowHead(b, ux, uy)} color={ink} />
          <Letter at={add(a, -ux, -uy, 12)}>A</Letter>
          <Letter at={add(b, ux, uy, 12)}>B</Letter>
        </>
      );
    }
    case 'front':
      return (
        <>
          <Ink d={seg(a, b)} color={ink} width={1.5} />
          <Ink d={crossBar(a, nx, ny, 5)} color={ink} />
          {mark && (
            <>
              {/* From A to where the front stands: the length that is read. */}
              <Ink d={seg(a, mark)} color={color} width={3} />
              <Ink d={crossBar(mark, nx, ny, 10)} color={color} width={2.5} />
              <Ink d={arrowHead(add(mark, nx, ny, 10), -nx, -ny, 6)} color={color} fill={color} width={1.5} />
            </>
          )}
          <Letter at={add(a, -ux, -uy, 12)}>A</Letter>
        </>
      );
    case 'edge':
      return (
        <>
          <Ink d={seg(a, b)} color={ink} width={1.5} />
          <Ink d={crossBar(a, nx, ny, 5)} color={ink} />
          {mark && (
            <>
              {/* A step: one side of the edge stands above the other. */}
              <Ink
                d={`M${p(add(add(mark, ux, uy, -9), nx, ny, -6))}L${p(add(mark, nx, ny, -6))}L${p(add(mark, nx, ny, 6))}L${p(add(add(mark, ux, uy, 9), nx, ny, 6))}`}
                color={color}
                width={2.5}
              />
            </>
          )}
          <Letter at={add(a, -ux, -uy, 12)}>A</Letter>
        </>
      );
    case 'width': {
      const span = reading.marks.span?.map((s) => ({ x: s.x * size.w, y: s.y * size.h }));
      return (
        <>
          <Ink d={seg(a, b)} color={ink} width={1.5} dash="5 4" />
          {span && (
            <>
              <Ink d={seg(span[0], span[1])} color={color} width={3} />
              <Ink d={crossBar(span[0], nx, ny, 9)} color={color} width={2.5} />
              <Ink d={crossBar(span[1], nx, ny, 9)} color={color} width={2.5} />
            </>
          )}
        </>
      );
    }
    case 'scale': {
      // A ruled bar: a cap at each end and nine ticks between.
      let ticks = '';
      for (let i = 1; i < 10; i++) {
        const at = add(a, ux, uy, (len * i) / 10);
        ticks += seg(at, add(at, nx, ny, i === 5 ? 6 : 3.5));
      }
      return (
        <>
          <Ink d={seg(a, b)} color={ink} width={2.5} />
          <Ink d={crossBar(a, nx, ny, 7) + crossBar(b, nx, ny, 7)} color={ink} width={2.5} />
          {len >= 50 && <Ink d={ticks} color={ink} width={1.25} />}
        </>
      );
    }
    case 'ring': {
      // A dial: ticks round the rim, and on it a dot where it is hottest and one where it is coldest, each
      // with its temperature beside it. A circle, or an ellipse along the picture's axes.
      const { rx, ry } = ringRadii(sensor, size.w, size.h);
      const cold = reading.marks.cold ? { x: reading.marks.cold.x * size.w, y: reading.marks.cold.y * size.h } : null;
      let ticks = '';
      for (let i = 0; i < 12; i++) {
        const cos = Math.cos((Math.PI * i) / 6);
        const sin = Math.sin((Math.PI * i) / 6);
        const out = { x: a.x + rx * cos, y: a.y - ry * sin };
        // Inward, square to the rim there.
        const n = Math.hypot(ry * cos, rx * sin) || 1;
        ticks += seg(out, add(out, (-ry * cos) / n, (rx * sin) / n, i % 3 === 0 ? 6 : 3.5));
      }
      // A temperature stands past its dot, out from the centre — or inside the ring, where the label is in
      // the way out there.
      const sideways = size.turn === 90 || size.turn === 270;
      const noteAt = (dot: Pt, text: string): Pt => {
        const d = Math.hypot(dot.x - a.x, dot.y - a.y);
        const dx = d > 1e-6 ? (dot.x - a.x) / d : 0;
        const dy = d > 1e-6 ? (dot.y - a.y) / d : -1;
        const tw = textWidth(text, LETTER_FONT);
        const hx = sideways ? 6 : tw / 2;
        const hy = sideways ? tw / 2 : 6;
        const spot = (way: number) => {
          const at = add(dot, dx * way, dy * way, 10 + Math.abs(dx) * hx + Math.abs(dy) * hy);
          return {
            x: Math.min(Math.max(at.x, hx + 2), Math.max(hx + 2, size.w - hx - 2)),
            y: Math.min(Math.max(at.y, hy + 2), Math.max(hy + 2, size.h - hy - 2)),
          };
        };
        const out = spot(1);
        const box = size.avoid;
        const hidden =
          box &&
          out.x + hx > box.x - 2 &&
          out.x - hx < box.x + box.w + 2 &&
          out.y + hy > box.y - 2 &&
          out.y - hy < box.y + box.h + 2;
        return hidden ? spot(-1) : out;
      };
      const hotNote = mark && pointNotes?.[0];
      const coldNote = cold && pointNotes?.[1];
      return (
        <>
          <Ink d={ellipsePath(a, rx, ry)} color={ink} />
          {Math.min(rx, ry) >= 26 && <Ink d={ticks} color={ink} width={1.25} />}
          {cold && <Ink d={ringPath(cold, 5)} color="#fff" fill={COLD_COLOR} fillOpacity={1} width={1.5} />}
          {mark && <Ink d={ringPath(mark, 5)} color="#fff" fill={HOT_COLOR} fillOpacity={1} width={1.5} />}
          <Ink d={ringPath(a, 2.5)} color={ink} fill="#fff" fillOpacity={1} width={1} />
          {cold && coldNote && (
            <Letter at={noteAt(cold, coldNote)} strong>
              {coldNote}
            </Letter>
          )}
          {mark && hotNote && (
            <Letter at={noteAt(mark, hotNote)} strong>
              {hotNote}
            </Letter>
          )}
        </>
      );
    }
    case 'flux': {
      // A compass for heat: the needle runs from the hot side to the cold, across what is read — a disc,
      // or a rectangle along the picture's axes. Under it, thin and white, the flow at each place inside:
      // the needle is the one reading, across the whole; they say whether the whole runs one way. Either
      // can be left off (its menu), and the label reads the same — but not both: where the small ones are
      // not drawn (a region too small for them), the needle is, whatever it says.
      const { rx, ry } = ringRadii(sensor, size.w, size.h);
      const field = fluxField(sensor, size.frame, a, rx, ry, size.w, size.h);
      const angle = reading.marks.angle;
      const dx = angle != null ? Math.cos((angle * Math.PI) / 180) : 0;
      const dy = angle != null ? -Math.sin((angle * Math.PI) / 180) : 0;
      // The needle stays inside it: most of the way to its edge, the way the needle points.
      const edge = sensor.rect ? Math.min(rx / Math.abs(dx || 1e-6), ry / Math.abs(dy || 1e-6)) : rx;
      const reachOut = Math.max(10, edge * 0.82);
      const tail = add(a, dx, dy, -reachOut);
      const tip = add(a, dx, dy, reachOut);
      const read = sensor.rect ? rectPath(a.x - rx, a.y - ry, 2 * rx, 2 * ry) : ringPath(a, rx);
      return (
        <>
          <path d={read} fill="#000" fillOpacity={0.18} />
          <Ink d={read} color={ink} />
          {field?.faint && (
            <g opacity={0.35}>
              <Ink d={field.faint} width={1.25} />
            </g>
          )}
          {field?.clear && (
            <g opacity={0.75}>
              <Ink d={field.clear} width={1.25} />
            </g>
          )}
          {angle != null && (sensor.needle !== false || !field) && (
            <>
              <Ink d={seg(tail, tip)} color={color} width={3} />
              <Ink d={arrowHead(tip, dx, dy, 9)} color={color} width={3} />
            </>
          )}
          <Ink d={ringPath(a, 2.5)} color={ink} fill="#fff" fillOpacity={1} width={1} />
        </>
      );
    }
    case 'area': {
      // A viewfinder: the corners drawn heavy. In it, a dot where it is hottest and one where it is coldest
      // (Tmax and Tmin in its label are theirs) — smaller than a ring's, with the surface they are on all
      // round them, and left out of a region too small to hold the two.
      const cold = reading.marks.cold ? { x: reading.marks.cold.x * size.w, y: reading.marks.cold.y * size.h } : null;
      const room = Math.min(bw, bh) >= 18;
      const c = Math.min(10, bw / 3, bh / 3);
      const corners = sensor.ellipse
        ? ''
        : `M${f(x)} ${f(y + c)}v${f(-c)}h${f(c)}M${f(x + bw - c)} ${f(y)}h${f(c)}v${f(c)}` +
          `M${f(x + bw)} ${f(y + bh - c)}v${f(c)}h${f(-c)}M${f(x + c)} ${f(y + bh)}h${f(-c)}v${f(-c)}`;
      return (
        <>
          <Ink d={outline} color={ink} width={1.25} />
          {corners && <Ink d={corners} color={color} width={3} />}
          {room && cold && <Ink d={ringPath(cold, 3.5)} color="#fff" fill={COLD_COLOR} fillOpacity={1} width={1.25} />}
          {room && mark && <Ink d={ringPath(mark, 3.5)} color="#fff" fill={HOT_COLOR} fillOpacity={1} width={1.25} />}
        </>
      );
    }
    case 'loss': {
      // A surface giving heat off: rays standing out from its edge.
      let rays = '';
      const n = 12;
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * (i + 0.5)) / n;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        // Out to the outline along this direction: the ellipse's own radius, or the rectangle's nearer side.
        const r = sensor.ellipse
          ? 1 / Math.hypot(cos / (bw / 2 || 1), sin / (bh / 2 || 1))
          : Math.min(bw / 2 / Math.abs(cos || 1e-6), bh / 2 / Math.abs(sin || 1e-6));
        const from = add(centre, cos, sin, r + 4);
        rays += seg(from, add(from, cos, sin, 7));
      }
      return (
        <>
          <Ink d={outline} color={ink} />
          <Ink d={rays} color={color} width={2} />
        </>
      );
    }
    case 'isoArea': {
      // The pixels it counts, shaded: what is measured is what is seen.
      const sx = size.w / size.frameW;
      const sy = size.h / size.frameH;
      const runs = reading.marks.runs ?? [];
      let shade = '';
      for (let i = 0; i + 2 < runs.length; i += 3) {
        shade += rectPath(runs[i + 1] * sx, runs[i] * sy, runs[i + 2] * sx, sy);
      }
      return (
        <>
          {shade && (
            <path d={shade} fill={color} fillOpacity={0.6} stroke="#fff" strokeOpacity={0.35} strokeWidth={0.5} />
          )}
          <Ink d={outline} color={ink} dash="6 3" />
        </>
      );
    }
    case 'hotSpot':
      return (
        <>
          <Ink d={outline} color={ink} dash="2 4" width={1.5} />
          {mark && (
            <>
              <Ink
                d={
                  ringPath(mark, 6) +
                  seg(add(mark, 1, 0, 6), add(mark, 1, 0, 12)) +
                  seg(add(mark, -1, 0, 6), add(mark, -1, 0, 12)) +
                  seg(add(mark, 0, 1, 6), add(mark, 0, 1, 12)) +
                  seg(add(mark, 0, -1, 6), add(mark, 0, -1, 12))
                }
                color={color}
                width={2.25}
              />
            </>
          )}
        </>
      );
    case 'calorimeter': {
      // A vessel with a wall: the region, and a second line inside it.
      const inset = 4;
      const inner =
        bw > 4 * inset && bh > 4 * inset
          ? sensor.ellipse
            ? ellipsePath(centre, bw / 2 - inset, bh / 2 - inset)
            : rectPath(x + inset, y + inset, bw - 2 * inset, bh - 2 * inset)
          : '';
      return (
        <>
          <Ink d={outline} color={ink} width={2.25} />
          {inner && <Ink d={inner} color={color} width={1.5} />}
        </>
      );
    }
    case 'spread': {
      // The region's own histogram, standing on its lower edge.
      const bars = reading.marks.bars ?? [];
      const tall = Math.min(bh * 0.55, 44);
      const inset = sensor.ellipse ? bw * 0.15 : 3;
      const bar = (bw - 2 * inset) / (bars.length || 1);
      const foot = sensor.ellipse ? centre.y + tall / 2 : y + bh - 3;
      let d = '';
      bars.forEach((v, i) => {
        if (v > 0) d += rectPath(x + inset + i * bar + 0.5, foot - v * tall, Math.max(1, bar - 1), v * tall);
      });
      return (
        <>
          {d && bw >= 30 && <path d={d} fill={color} fillOpacity={0.9} stroke="#fff" strokeWidth={0.6} />}
          <Ink d={outline} color={ink} />
        </>
      );
    }
    default:
      return null;
  }
}

// The handles on a probe's measuring area: which side of the probe each is on, and the cursor it shows.
const AREA_HANDLES: [number, number, string][] = [
  [-1, -1, 'nwse-resize'],
  [0, -1, 'ns-resize'],
  [1, -1, 'nesw-resize'],
  [1, 0, 'ew-resize'],
  [1, 1, 'nwse-resize'],
  [0, 1, 'ns-resize'],
  [-1, 1, 'nesw-resize'],
  [-1, 0, 'ew-resize'],
];
// The handles of a ring: the corners of the box about it — clear of the rim, where what it found is. (One
// that is a rectangle is that box: it has all eight.)
const FRAME_HANDLES = AREA_HANDLES.filter(([sx, sy]) => sx && sy);

const SensorMarker = ({
  sensor,
  name,
  color,
  readout,
  reading,
  w,
  h,
  frameW,
  frameH,
  frame,
  turn,
  selected,
  hovered,
  onGrip,
  onHover,
  onSettings,
  onMenu,
  pointNotes,
}: Props) => {
  const spec = SENSOR_SPECS[sensor.kind];
  const geometry = spec.geometry;
  // A sensor of several probes is taken hold of by its probes and their leads, not by its two points.
  const probes = sensorProbes(sensor);
  const probeAt = probes.map((q) => ({ x: q.x * w, y: q.y * h }));
  const refIndex = REFERENCE_PROBE;
  const a = { x: sensor.x1 * w, y: sensor.y1 * h };
  const b = { x: sensor.x2 * w, y: sensor.y2 * h };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = len > 1e-6 ? (b.x - a.x) / len : 1;
  const uy = len > 1e-6 ? (b.y - a.y) / len : 0;
  // To the left of A→B as seen on screen (y runs down) — the side the core calls the left one.
  const nx = uy;
  const ny = -ux;
  const ink = selected ? SELECTED : hovered ? HOVERED : '#fff';
  // A ring's two radii: one for a circle, two for an ellipse — or for a rectangle (a heat flux sensor may
  // be one, VirtualSensor.rect), its two half-sides.
  const { rx, ry } = geometry === 'ring' ? ringRadii(sensor, w, h) : { rx: len, ry: len };
  const rect = geometry === 'ring' && !!sensor.rect;

  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bw = Math.abs(b.x - a.x);
  const bh = Math.abs(b.y - a.y);

  // ---- The label: the sensor's name in its colour, then what it reads ----
  const nameW = textWidth(name, NAME_FONT);
  const readW = readout ? textWidth(readout, TEXT_FONT) : 0;
  const pillW = PILL_PAD * 2 + nameW + (readout ? 6 + readW : 0);
  // Clear of what the sensor draws: over a ring or a region, beside a line (on its upper side).
  let anchor: Pt;
  if (geometry === 'ring') anchor = { x: a.x, y: a.y - ry - 18 };
  else if (geometry === 'box') anchor = { x: left + bw / 2, y: top - 15 < PILL_H / 2 + 2 ? top + bh + 15 : top - 15 };
  else if (geometry === 'point') anchor = { x: a.x, y: a.y - 26 };
  else {
    const up = ny < -1e-6 || (Math.abs(ny) <= 1e-6 && nx > 0) ? 1 : -1;
    const off = 13 + Math.abs(nx) * (pillW / 2) + Math.abs(ny) * (PILL_H / 2);
    anchor = add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, nx * up, ny * up, off);
  }
  const lx = Math.min(Math.max(anchor.x, pillW / 2 + 2), Math.max(pillW / 2 + 2, w - pillW / 2 - 2));
  const ly = Math.min(Math.max(anchor.y, PILL_H / 2 + 2), Math.max(PILL_H / 2 + 2, h - PILL_H / 2 - 2));
  const px = lx - pillW / 2;
  const py = ly - PILL_H / 2;
  // The label's box in the layer's own px: turned about its middle where the frame is shown on its side.
  const sideways = turn === 90 || turn === 270;
  const pillBox = sideways
    ? { x: lx - PILL_H / 2, y: ly - pillW / 2, w: PILL_H, h: pillW }
    : { x: px, y: py, w: pillW, h: PILL_H };

  // ---- Where it is taken hold of ----
  const grip = (g: SensorGrip, handle?: Pt) => (e: ReactPointerEvent) => onGrip(e, g, handle);
  const menu = (probe?: number) => (e: React.MouseEvent) => {
    // Its own menu, in place of the player's.
    e.preventDefault();
    e.stopPropagation();
    onMenu(e, probe);
  };
  const outline = sensor.ellipse
    ? ellipsePath({ x: left + bw / 2, y: top + bh / 2 }, bw / 2, bh / 2)
    : rectPath(left, top, bw, bh);
  const bodyPath = probes.length
    ? probeAt.map((q, i) => (i === refIndex ? '' : seg(q, probeAt[refIndex]))).join('')
    : geometry === 'ring'
      ? rect
        ? rectPath(a.x - rx, a.y - ry, 2 * rx, 2 * ry)
        : ellipsePath(a, rx, ry)
      : geometry === 'box'
        ? outline
        : geometry === 'point'
          ? ''
          : seg(a, b);
  interface Handle {
    key: string;
    at: Pt;
    grip: SensorGrip;
    cursor: string;
    r?: number;
    fill?: string;
  }
  let handles: Handle[] = [];
  if (selected && probes.length) {
    probes.forEach((q, i) => {
      handles.push({
        key: `q${i}`,
        at: probeAt[i],
        grip: { probe: i },
        cursor: 'crosshair',
        // The reference's handle is in the reference's colour: it is told from the others while selected too.
        fill: i === refIndex ? REFERENCE_COLOR : undefined,
      });
      if (!q.area) return;
      // Eight on the area's box, as a thermometer's: the corners size it both ways, the sides one way.
      for (const [sx, sy, cursor] of AREA_HANDLES) {
        handles.push({
          key: `q${i}:${sx},${sy}`,
          // (On the part of the box that is on the picture.)
          at: {
            x: Math.min(w, Math.max(0, probeAt[i].x + (sx * q.area.w * w) / 2)),
            y: Math.min(h, Math.max(0, probeAt[i].y + (sy * q.area.h * h) / 2)),
          },
          grip: { probe: i, sx, sy },
          cursor: turnedCursor(cursor, turn),
          r: 4,
        });
      }
    });
  } else if (selected) {
    handles =
      geometry === 'box'
        ? [
            { key: 'p1', at: a, grip: 'p1', cursor: 'crosshair' },
            { key: 'p2', at: b, grip: 'p2', cursor: 'crosshair' },
            { key: 'c12', at: { x: a.x, y: b.y }, grip: 'c12', cursor: 'crosshair' },
            { key: 'c21', at: { x: b.x, y: a.y }, grip: 'c21', cursor: 'crosshair' },
          ]
        : geometry === 'point'
          ? []
          : geometry === 'ring'
            ? (rect ? AREA_HANDLES : FRAME_HANDLES).map(([sx, sy, cursor]) => ({
                key: `f${sx},${sy}`,
                at: { x: a.x + sx * rx, y: a.y + sy * ry },
                grip: { frame: true, sx, sy },
                cursor: turnedCursor(cursor, turn),
                r: 4,
              }))
            : [
                { key: 'p1', at: a, grip: 'p1', cursor: 'crosshair' },
                { key: 'p2', at: b, grip: 'p2', cursor: 'crosshair' },
              ];
  }

  return (
    <g onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)}>
      {drawKind(
        sensor.kind,
        sensor,
        reading,
        { a, b, len, ux, uy, nx, ny },
        { w, h, frameW, frameH, frame, turn, avoid: pillBox },
        ink,
        color,
        pointNotes,
      )}

      {/* The body: a wide unseen line (or a region's outline — what is inside stays pressable). */}
      {bodyPath && (
        <path
          className="vsensor-hit"
          d={bodyPath}
          fill="none"
          stroke="transparent"
          strokeWidth={16}
          style={hitStyle('stroke')}
          onPointerDown={grip('body')}
          onDoubleClick={onSettings}
          onContextMenu={menu()}
        />
      )}
      {/* Each probe: its point, and — where it reads an area — the area's outline. */}
      {probes.map((q, i) => (
        <g key={i}>
          {q.area && (
            <path
              className="vsensor-hit"
              d={areaPath(probeAt[i], q.area, w, h)}
              fill="none"
              stroke="transparent"
              strokeWidth={14}
              style={hitStyle('stroke')}
              onPointerDown={grip('body')}
              onDoubleClick={onSettings}
              onContextMenu={menu(i)}
            />
          )}
          <circle
            className="vsensor-hit"
            cx={f(probeAt[i].x)}
            cy={f(probeAt[i].y)}
            r={q.area ? 11 : 13}
            fill="transparent"
            style={hitStyle('all')}
            onPointerDown={grip('body')}
            onDoubleClick={onSettings}
            onContextMenu={menu(i)}
          />
        </g>
      ))}
      {!probes.length && (geometry === 'point' || geometry === 'pair' || sensor.kind === 'flux') && (
        <>
          {rect ? (
            // All of a rectangle that is read is taken hold of, as all of a disc is.
            <rect
              className="vsensor-hit"
              x={f(a.x - Math.max(12, rx))}
              y={f(a.y - Math.max(12, ry))}
              width={f(2 * Math.max(12, rx))}
              height={f(2 * Math.max(12, ry))}
              fill="transparent"
              style={hitStyle('all')}
              onPointerDown={grip('body')}
              onDoubleClick={onSettings}
              onContextMenu={menu()}
            />
          ) : (
            <circle
              className="vsensor-hit"
              cx={f(a.x)}
              cy={f(a.y)}
              r={sensor.kind === 'flux' ? Math.max(12, len) : 13}
              fill="transparent"
              style={hitStyle('all')}
              onPointerDown={grip('body')}
              onDoubleClick={onSettings}
              onContextMenu={menu()}
            />
          )}
          {geometry === 'pair' && (
            <circle
              className="vsensor-hit"
              cx={f(b.x)}
              cy={f(b.y)}
              r={13}
              fill="transparent"
              style={hitStyle('all')}
              onPointerDown={grip('body')}
              onDoubleClick={onSettings}
              onContextMenu={menu()}
            />
          )}
        </>
      )}

      {/* The label — stood upright where the frame is shown turned. */}
      <g transform={turn ? `rotate(${-turn} ${f(lx)} ${f(ly)})` : undefined}>
        <rect
          className="vsensor-hit"
          x={f(px)}
          y={f(py)}
          width={f(pillW)}
          height={PILL_H}
          rx={5}
          fill={LABEL_BG}
          stroke={selected ? SELECTED : hovered ? HOVERED : 'none'}
          strokeWidth={1.25}
          style={hitStyle('all')}
          onPointerDown={grip('body')}
          onDoubleClick={onSettings}
          onContextMenu={menu()}
        />
        <text
          className="frame-turn-own"
          x={f(px + PILL_PAD)}
          y={f(ly + FONT_PX * 0.36)}
          fontSize={FONT_PX}
          fontWeight={600}
          fill={onDark(color)}
          style={textStyle}
        >
          {name}
        </text>
        {readout && (
          <text
            className="frame-turn-own"
            x={f(px + PILL_PAD + nameW + 6)}
            y={f(ly + FONT_PX * 0.36)}
            fontSize={FONT_PX}
            fill="#fff"
            style={{ ...textStyle, fontVariantNumeric: 'tabular-nums' }}
          >
            {readout}
          </text>
        )}
      </g>

      {/* A ring is sized by the box about it: its outline, under the handles on its corners. (A rectangle
          is its own.) */}
      {selected && geometry === 'ring' && !rect && (
        <g data-html2canvas-ignore style={{ pointerEvents: 'none' }}>
          <Ink d={rectPath(a.x - rx, a.y - ry, 2 * rx, 2 * ry)} color={SELECTED} width={1} dash="4 3" />
        </g>
      )}

      {/* Its points, to drag — there, and live, only while it is selected (the thermometer's rule). */}
      {handles.map((hd) => (
        <circle
          key={hd.key}
          className="vsensor-hit"
          data-html2canvas-ignore
          cx={f(hd.at.x)}
          cy={f(hd.at.y)}
          r={hd.r ?? END_HANDLE_R}
          fill={hd.fill ?? '#fff'}
          stroke={SELECTED}
          strokeWidth={2}
          style={hitStyle('all', hd.cursor)}
          onPointerDown={grip(hd.grip, hd.at)}
          onContextMenu={menu(typeof hd.grip === 'object' && 'probe' in hd.grip ? hd.grip.probe : undefined)}
        />
      ))}
    </g>
  );
};

// ---- A kind's picture, for the library ----------------------------------------------------------------

const GLYPH_W = 72;
const GLYPH_H = 52;
// Each kind laid out in the small picture, with a reading made up so it shows what it finds.
const GLYPH_BARS = [0.15, 0.4, 0.85, 1, 0.6, 0.3, 0.15, 0.1, 0.25, 0.55, 0.75, 0.5, 0.2, 0.08];
const glyphRuns = () => {
  // A warm blob in the upper right of the region: rows of a disc.
  const runs: number[] = [];
  for (let y = 12; y <= 36; y++) {
    const half = Math.sqrt(Math.max(0, 13 * 13 - (y - 24) * (y - 24)));
    const from = Math.max(15, Math.round(42 - half));
    const to = Math.min(57, Math.round(42 + half));
    if (to > from) runs.push(y, from, to - from);
  }
  return runs;
};
const GLYPH_PLACE: Record<
  'point' | 'pair' | 'line' | 'ring' | 'box',
  { x1: number; y1: number; x2: number; y2: number }
> = {
  point: { x1: 36, y1: 28, x2: 36, y2: 28 },
  pair: { x1: 17, y1: 35, x2: 55, y2: 17 },
  line: { x1: 11, y1: 36, x2: 61, y2: 16 },
  ring: { x1: 36, y1: 26, x2: 54, y2: 26 },
  box: { x1: 14, y1: 8, x2: 58, y2: 44 },
};

/**
 * The picture of a sensor kind in the library: the marker itself, drawn small over a patch of warm and
 * cold, finding what it would find.
 */
export const SensorGlyph = ({ kind, color = '#ffb454' }: { kind: SensorKind; color?: string }) => {
  const geometry = SENSOR_SPECS[kind].geometry;
  let place = GLYPH_PLACE[geometry];
  if (kind === 'scale') place = { x1: 10, y1: 30, x2: 62, y2: 30 };
  const sensor: VirtualSensor = {
    id: kind,
    kind,
    x1: place.x1 / GLYPH_W,
    y1: place.y1 / GLYPH_H,
    x2: place.x2 / GLYPH_W,
    y2: place.y2 / GLYPH_H,
  };
  // A differential thermometer takes more probes than two, and a probe an area.
  if (kind === 'delta') {
    sensor.x1 = 14 / GLYPH_W;
    sensor.y1 = 40 / GLYPH_H;
    sensor.more = [{ x: 22 / GLYPH_W, y: 14 / GLYPH_H, area: { shape: 'rect', w: 18 / GLYPH_W, h: 14 / GLYPH_H } }];
  }
  const a = { x: place.x1, y: place.y1 };
  const b = { x: place.x2, y: place.y2 };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = len > 1e-6 ? (b.x - a.x) / len : 1;
  const uy = len > 1e-6 ? (b.y - a.y) / len : 0;
  const on = (u: number) => ({
    x: sensor.x1 + (sensor.x2 - sensor.x1) * u,
    y: sensor.y1 + (sensor.y2 - sensor.y1) * u,
  });
  const marks: LiveReading['marks'] = {};
  if (kind === 'front' || kind === 'edge') marks.point = on(0.58);
  if (kind === 'width') marks.span = [on(0.32), on(0.7)];
  if (kind === 'ring') {
    // An ellipse — a rim seen from the side — so the picture says it can be one.
    sensor.ellipse = true;
    sensor.x2 = (36 + 25) / GLYPH_W;
    sensor.y2 = (26 + 16) / GLYPH_H;
    marks.point = { x: (36 + 25 * Math.cos(0.9)) / GLYPH_W, y: (26 - 16 * Math.sin(0.9)) / GLYPH_H };
    marks.cold = { x: (36 - 25 * Math.cos(0.9)) / GLYPH_W, y: (26 + 16 * Math.sin(0.9)) / GLYPH_H };
  }
  if (kind === 'area') {
    marks.point = { x: 44 / GLYPH_W, y: 21 / GLYPH_H };
    marks.cold = { x: 20 / GLYPH_W, y: 38 / GLYPH_H };
  }
  if (kind === 'flux') marks.angle = 325;
  if (kind === 'hotSpot') marks.point = { x: 42 / GLYPH_W, y: 22 / GLYPH_H };
  if (kind === 'spread') marks.bars = GLYPH_BARS;
  if (kind === 'isoArea') marks.runs = glyphRuns();
  const gradient = `vsensor-glyph-${kind}`;
  return (
    <svg className="vsensor-glyph" viewBox={`0 0 ${GLYPH_W} ${GLYPH_H}`} width={GLYPH_W} height={GLYPH_H} aria-hidden>
      <defs>
        <radialGradient id={gradient} cx="0.62" cy="0.42" r="0.75">
          <stop offset="0" stopColor="#f6c544" />
          <stop offset="0.3" stopColor="#e0552f" />
          <stop offset="0.65" stopColor="#7a1f6b" />
          <stop offset="1" stopColor="#1b1040" />
        </radialGradient>
      </defs>
      <rect width={GLYPH_W} height={GLYPH_H} rx={6} fill={`url(#${gradient})`} />
      {drawKind(
        kind,
        sensor,
        { values: {}, marks },
        { a, b, len, ux, uy, nx: uy, ny: -ux },
        { w: GLYPH_W, h: GLYPH_H, frameW: GLYPH_W, frameH: GLYPH_H },
        '#fff',
        color,
      )}
    </svg>
  );
};

export default SensorMarker;
