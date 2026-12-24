import { conductedFlux, flowGradient, lineReadingText, readArc, readFlow } from '../../../utils/lineReadings';
import type { SensorCalibration } from '../../../measure/core/virtualSensors';
import { PointerEvent as ReactPointerEvent } from 'react';
import {
  BAND_FILL,
  BLOCK_CLEARANCE,
  EDGE_STROKE,
  END_HANDLE_R,
  HALF_WIDTH,
  HOLE_FILL,
  HOLE_R,
  HOLE_STROKE,
  HOVERED,
  LABEL_BG,
  LABEL_FONT,
  LABEL_FONT_CSS,
  LINE_H,
  MAJOR_TICK,
  MEASURE_SPACING,
  MINOR_TICK,
  PILL_H,
  PILL_PAD_X,
  PILL_R,
  REF,
  SELECTED,
  STATS_GAP,
  STATS_PAD,
  endLetterStyle,
  f,
  statsTextStyle,
  textWidth,
} from './rulerStyle';
import {
  ArcShape,
  FlowArrow,
  FlowArrowStyle,
  FlowShape,
  PathShape,
  arcRing,
  arcRingHandles,
  arcRingScale,
  arcRings,
  pathBandOutline,
  pathHandles,
  pathLabelSpot,
  pathMarks,
  flowArrowDrawing,
  flowArrowSize,
  flowArrowStyle,
  flowHandles,
  flowKind,
  flowPoints,
} from '../../../measure/core/probeShapes';
import { sampleArcProfile, sampleHeatFlow, sampleHeatFlowArrows } from '../../../utils/lineProfile';
import { DecodedFrame } from '../../../utils/thermalFrame';
import { displayTemp, temperatureSymbol } from '../../../utils/helpers';
import { TemperatureUnit } from '../../../types';
import { turnedCursor } from '../../../measure/framePointer';
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import { useFrameRotation } from '../../../measure/frameRotation';
import HungLabel from './hungLabel';

// The line probes whose measure points are not on one segment — the thermoprotractor, the heat flow arrow
// and a thermoruler that has been folded — drawn over the frame in the thermoruler's
// visual language (the translucent band with a white edge, ticks on both edges, a dark hole at every
// measure point; see rulerStyle.ts) — the app's shapedRulers.tsx, as SVG. ProfileLineOverlay owns the
// layer, the drags and the selection; these draw one marker each and say what was grabbed.

/**
 * What of a marker a press landed on: an arc's end A or B, one of a region's eight resize handles ('h0'…
 * 'h7', in the app's FLOW_HANDLES order: the corners — upper left, upper right, lower right, lower left —
 * then the sides — top, right, bottom, left), one of a folded thermoruler's points ('v0'…, from A to B),
 * one of a thermoprotractor's inner rings ('r1'…), or its body.
 */
export type GrabMode =
  | 'A'
  | 'B'
  | 'line'
  | 'h0'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'h7'
  | `v${number}`
  | `r${number}`;

interface MarkerProps {
  // The label: the user's name, or P{n} / H{n}.
  name: string;
  // The series colour (the line's place among all the lines), as the thermoruler's label takes it.
  color: string;
  selected: boolean;
  hovered: boolean;
  // The layer's size in CSS px. The shape is stored as fractions of it.
  w: number;
  h: number;
  // The displayed frame, decoded — for the readout. Null until a recording's frame lands.
  frame: DecodedFrame | null;
  unit: TemperatureUnit;
  onGrab: (e: ReactPointerEvent, mode: GrabMode) => void;
  onMenu: () => void;
  onEnter: () => void;
  onLeave: () => void;
}

const RAD = Math.PI / 180;
// No length scale: what a reading that is no length is written by.
const NO_SCALE: SensorCalibration = { cmPerPx: null };
// ---- The thermoprotractor's face: a real protractor's -------------------------------------------------
// Its scale is graduated in degrees from end A, on the outer edge of the band: as fine as the radius leaves
// room for (the finest of these steps whose ticks stand at least ARC_TICK_MIN_GAP px apart), a tick at
// every 5° a little longer and at every 10° longer still, stopping short of the measure points' holes.
const ARC_TICK_STEPS = [1, 2, 5, 10];
const ARC_TICK_MIN_GAP = 3.2;
const ARC_TICK_MINOR = 2.6;
const ARC_TICK_MID = 4.4;
const ARC_TICK_MAJOR = 6.4;
// The degrees are written inside the band, every 10° where they fit and else every 30° or 90°
// (ARC_NUMBER_MIN_GAP px of arc from one to the next), and not at all on a protractor too small to hold
// them. The first and the last stand a little in from the plate's straight edges.
const ARC_NUMBER_STEPS = [10, 30, 90];
const ARC_NUMBER_MIN_GAP = 20;
const ARC_NUMBER_INSET = 8;
const ARC_NUMBER_NUDGE = 8;
const ARC_NUMBER_MIN_RADIUS = 60;
const ARC_NUMBER_FONT = 9;
// The plate inside the band: a wash, so the picture under it reads as it did. And the dark casing under a
// white line, which is what keeps the plate's edge and its scale visible on the hottest part of a picture.
const PLATE_FILL = 'rgba(255,255,255,0.1)';
const CASING = 'rgba(0,0,0,0.38)';
const CASING_EXTRA = 1.6;
// The centre mark: a ring about the pixel the angles are measured from, which shows through it.
const CENTRE_R = 4.5;
const HIT_R = 13; // transparent grab radius of a handle, as the thermoruler's ends
// How far under the marker's centre / lower edge its label sits.
const LABEL_GAP = 6;
// A region's resize handles, sized as a thermometer's measuring-area handles are (8px dots); the grab
// circle is a little larger than the dot. And the cursor of each, in FLOW_HANDLES order.
const AREA_HANDLE_R = 4;
const AREA_HANDLE_HIT = 8;
// The handle of a thermoprotractor's inner ring, and its grab circle — smaller than an end's, so on a
// small ring the centre is still reached.
const RING_HANDLE_R = 4;
const RING_HANDLE_HIT = 9;
// How wide an inner ring answers the pointer (its line is a hair): a few px either side, and narrower than
// the arc's own band so two rings close together are still told apart.
const RING_HIT_WIDTH = 14;
const AREA_HANDLE_CURSOR = [
  'nwse-resize',
  'nesw-resize',
  'nwse-resize',
  'nesw-resize',
  'ns-resize',
  'ew-resize',
  'ns-resize',
  'ew-resize',
];
// How thick each arrow style's strokes are, in the app's reference px at the usual arrow size (a wedge is
// all fill).
const FLOW_STROKE: Record<FlowArrowStyle, number> = { arrow: 5, line: 4, wedge: 0 };

const polyline = (points: [number, number][], move = true) =>
  points.map(([x, y], i) => `${i === 0 && move ? 'M' : 'L'}${f(x)},${f(y)}`).join(' ');
const segment = (a: [number, number], b: [number, number]) => `M${f(a[0])},${f(a[1])} L${f(b[0])},${f(b[1])} `;

const hole = (x: number, y: number) =>
  `M${f(x - HOLE_R)},${f(y)} a${HOLE_R},${HOLE_R} 0 1 0 ${2 * HOLE_R},0 a${HOLE_R},${HOLE_R} 0 1 0 ${-2 * HOLE_R},0 `;

// The label pill, and under it (when there is one) the readout line — centred on x, the pill's top at y.
// The pill is part of the marker to the pointer, as a thermometer's is: it moves the marker, and a
// right-click on it opens the marker's menu (the name is what one reaches for to act on a thing).
// `turn`: the frame is shown turned (measure/core/pictureRotation.ts) and the block hangs off a shape at
// (x, y), on the side that is DOWN in the frame as stored — it is stood upright as one, plate and text
// together, and hung off the same point on that same side of the shape as it is seen (to its left a
// quarter turn clockwise, above it upside down, to its right the other quarter). A block that reads
// along its line (a folded thermoruler's) is given none: it turns with the line.
const LabelBlock = ({
  x,
  y,
  label,
  stats,
  color,
  selected,
  onGrab,
  onMenu,
  turn = 0,
  of,
}: {
  x: number;
  y: number;
  /** What it is the label of, in the coordinates it is drawn in (HungLabel): absent, the point it hangs off. */
  of?: { x: number; y: number };
  label: string;
  stats: string | null;
  color: string;
  selected: boolean;
  onGrab: (e: ReactPointerEvent, mode: GrabMode) => void;
  onMenu: () => void;
  turn?: PictureRotation;
}) => {
  const labelW = textWidth(label, LABEL_FONT_CSS);
  const statsW = stats ? textWidth(stats, LABEL_FONT_CSS) : 0;
  const labelCy = y + PILL_H / 2;
  const statsH = LINE_H + 2 * STATS_PAD;
  const statsCy = labelCy + LINE_H + STATS_GAP;
  // The block's own box: as wide as its wider line, from the pill's top to the foot of its last line.
  const blockW = Math.max(labelW + 2 * PILL_PAD_X, stats ? statsW + 2 * STATS_PAD : 0);
  const blockH = stats ? statsCy + statsH / 2 - y : PILL_H;
  const stood =
    turn === 90
      ? `rotate(-90 ${f(x)} ${f(y)}) translate(${f(-blockW / 2)} ${f(-blockH / 2)})`
      : turn === 180
        ? `rotate(180 ${f(x)} ${f(y)}) translate(0 ${f(-blockH)})`
        : turn === 270
          ? `rotate(90 ${f(x)} ${f(y)}) translate(${f(blockW / 2)} ${f(-blockH / 2)})`
          : undefined;
  return (
    <HungLabel ax={of?.x ?? x} ay={of?.y ?? y}>
      <g style={{ pointerEvents: 'none' }} transform={stood}>
        <rect
          className="profile-line-hit"
          x={x - labelW / 2 - PILL_PAD_X}
          y={y}
          width={labelW + 2 * PILL_PAD_X}
          height={PILL_H}
          rx={PILL_R}
          fill={selected ? SELECTED : LABEL_BG}
          style={{ pointerEvents: 'all', cursor: 'move' }}
          onPointerDown={(e) => onGrab(e, 'line')}
          onContextMenu={onMenu}
        />
        <text
          // (Its turn is its block's — App.css `.frame-turn svg text`.)
          className="frame-turn-own"
          x={x}
          y={labelCy}
          dominantBaseline="central"
          textAnchor="middle"
          fontSize={LABEL_FONT}
          fill={selected ? '#1f1600' : color}
          style={statsTextStyle}
        >
          {label}
        </text>
        {stats && (
          <>
            <rect
              x={x - statsW / 2 - STATS_PAD}
              y={statsCy - statsH / 2}
              width={statsW + 2 * STATS_PAD}
              height={statsH}
              fill={LABEL_BG}
            />
            <text
              className="frame-turn-own"
              x={x}
              y={statsCy}
              dominantBaseline="central"
              textAnchor="middle"
              fontSize={LABEL_FONT}
              fill={color}
              style={statsTextStyle}
            >
              {stats}
            </text>
          </>
        )}
      </g>
    </HungLabel>
  );
};

// A handle's dot, as the thermoruler's end handles.
const HandleDot = ({ x, y }: { x: number; y: number }) => (
  <circle
    cx={x}
    cy={y}
    r={END_HANDLE_R}
    fill="#fff"
    stroke="rgba(0,0,0,0.35)"
    strokeWidth={1}
    style={{ pointerEvents: 'none' }}
  />
);

// The dot that tracks a chart's hover on a marker: where on it the pointer on the chart is. Inert.
const ProbeDot = ({ x, y, color }: { x: number; y: number; color: string }) => (
  <g style={{ pointerEvents: 'none' }}>
    <circle cx={x} cy={y} r={4.5} fill="#fff" stroke="rgba(0,0,0,0.7)" strokeWidth={3.5} />
    <circle cx={x} cy={y} r={4.5} fill="#fff" stroke={color} strokeWidth={2} />
    <circle cx={x} cy={y} r={2} fill={color} />
  </g>
);

// The min-max and ø mean of the temperatures along the arc for the displayed frame (the thermoruler's
// readout), in the display unit; null without a frame or a finite reading.
const arcStats = (frame: DecodedFrame | null, arc: ArcShape, unit: TemperatureUnit) => {
  if (!frame) return null;
  // One reading per frame pixel of arc, within the thermoruler's bounds.
  const radiusPx = (arc.rx * frame.width + arc.ry * frame.height) / 2;
  const n = Math.min(240, Math.max(16, Math.ceil(arc.sweep * RAD * radiusPx)));
  let mn = Infinity;
  let mx = -Infinity;
  let sum = 0;
  let cnt = 0;
  // Every ring it has: the same number of readings on each, as its measure points are.
  for (let ring = 0; ring < arcRings(arc); ring++) {
    for (const s of sampleArcProfile(frame.temps, frame.width, frame.height, arcRing(arc, ring), n)) {
      const v = s.tempC;
      if (!Number.isFinite(v) || v <= -273) continue;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
      sum += v;
      cnt++;
    }
  }
  if (!cnt) return null;
  return `${displayTemp(mn, unit).toFixed(1)}-${displayTemp(mx, unit).toFixed(1)} ø${displayTemp(
    sum / cnt,
    unit,
  ).toFixed(1)}${temperatureSymbol(unit)}`;
};

/**
 * A thermoprotractor, drawn as the instrument it is named for (Charles, 2026-12-15: "just make a
 * representation that looks like a real protractor. no one can recognize it now" — it was the thermoruler's
 * band bent into an arc, with dashed arms): a translucent plate over the fan from the centre out to the
 * arc, from end A (at `start`) counter-clockwise through `sweep` degrees to end B — a half disc when new, a
 * full disc at 360° — with a scale on its rim graduated in degrees from A and numbered, the 90° lines, a
 * ring at the centre, a hole at every measure point (they are on the arc, down the middle of the scale's
 * band), and under the centre the label with the angle it spans and the live min-max ø mean along it. The
 * app's marker is drawn the same (its shapedRulers.tsx; the app repo's docs/DECISIONS.md, "A
 * thermoprotractor looks like a protractor"). Grabbed anywhere in its fan — the band, the centre, what lies between (moves it) — or, while it is SELECTED, the thermometer's rule: its
 * handles show and are live only then — by an end (that end's angle, and the radius).
 *
 * With several rings, each ring is a thing to point at: the pointer on the arc's band (ring 0) or on an
 * inner ring's line says so (`onRing`; null again when it moves off onto the rest of the marker), and the
 * ring that is hovered — from here, or from its curve on a chart — is the one drawn in the hover accent
 * (`hoveredRing`; null = the marker as a whole, which lights the band's edge as before).
 *
 * The pointer on the protractor's charts is shown on it: on T(θ) at an angle from end A (`probeAngle`,
 * degrees) — a dot there on every ring, as T(r)'s hover puts one on a thermoruler, and none where the arc
 * does not reach that far; on T(ρ) at a radius (`probeRadius`, a part of the arc's own) — the arc at that
 * radius, which is what the chart's reading there is the mean along, and at radius 0 a dot on the centre.
 */
export const ArcMarker = ({
  arc,
  name,
  color,
  selected,
  hovered,
  hoveredRing,
  w,
  h,
  frame,
  unit,
  onGrab,
  onMenu,
  onEnter,
  onLeave,
  onRing,
  probeAngle,
  probeRadius,
  reading,
}: MarkerProps & {
  /** The reading its label shows (utils/lineReadings.ts lineReading); absent or `mean` = its min-max and mean. */
  reading?: string | null;
  arc: ArcShape;
  hoveredRing: number | null;
  onRing: (ring: number | null) => void;
  probeAngle: number | null;
  probeRadius: number | null;
}) => {
  // Which way up the frame is shown, for where its label stands.
  const frameTurn = useFrameRotation((s) => s.rotation);
  const cx = arc.cx * w;
  const cy = arc.cy * h;
  const rx = arc.rx * w;
  const ry = arc.ry * h;
  if (rx < 1e-6 || ry < 1e-6) return null;
  // A point of the arc at `deg`, pushed `d` px outward (inward when negative). Angles as a protractor
  // reads them on screen: 0 to the right, counter-clockwise positive, y running down.
  const at = (deg: number, d = 0): [number, number] => [
    cx + (rx + d) * Math.cos(deg * RAD),
    cy - (ry + d) * Math.sin(deg * RAD),
  ];
  const full = arc.sweep >= 360 - 1e-6;
  const steps = Math.max(8, Math.ceil(arc.sweep / 3));
  const along = (d: number): [number, number][] =>
    Array.from({ length: steps + 1 }, (_, i) => at(arc.start + (arc.sweep * i) / steps, d));
  const outer = along(HALF_WIDTH);
  const inner = along(-HALF_WIDTH);
  // The band: between the two edges, closed across the ends — or, for a full ring, between two loops.
  const band = full
    ? `${polyline(outer)} Z ${polyline(inner)} Z`
    : `${polyline(outer)} ${polyline([...inner].reverse(), false)} Z`;
  const centreline = `${polyline(along(0))}${full ? ' Z' : ''}`;
  // The fan: from the centre out to the band's outer edge, across the angle the arc spans (the whole disc
  // of a full ring) — the protractor's body, which a press selects and moves it by like its band.
  const fan = full ? `${polyline(outer)} Z` : `M${f(cx)},${f(cy)} ${polyline(outer, false)} Z`;

  // The plate's edge: the fan's outline — the curved edge and the two straight ones, from the centre out
  // to each end. A full ring has no straight edge, so the line from the centre to where its scale starts
  // is drawn for it. And the band's inner edge, which sets the scale off from the rest of the plate.
  const outline = full ? `${fan} ${segment([cx, cy], at(arc.start, HALF_WIDTH))}` : fan;
  const innerEdge = `${polyline(inner)}${full ? ' Z' : ''}`;
  // The scale, in degrees from end A (which is what T(θ) plots against).
  const rMean = (rx + ry) / 2;
  const tickGap = (rMean + HALF_WIDTH) * RAD;
  const tickStep = ARC_TICK_STEPS.find((step) => step * tickGap >= ARC_TICK_MIN_GAP) ?? 30;
  let minorTicks = '';
  let majorTicks = '';
  for (let d = tickStep; d < arc.sweep - 1e-6; d += tickStep) {
    const a = arc.start + d;
    if (d % 10 === 0) majorTicks += segment(at(a, HALF_WIDTH), at(a, HALF_WIDTH - ARC_TICK_MAJOR));
    else minorTicks += segment(at(a, HALF_WIDTH), at(a, HALF_WIDTH - (d % 5 === 0 ? ARC_TICK_MID : ARC_TICK_MINOR)));
  }
  // The quarter lines: from the centre to the scale at 90°, 180° and 270° — a protractor's 90° line, and
  // with the line to the scale's start a full ring's cross.
  let quarters = '';
  for (let d = 90; d < arc.sweep - 1e-6; d += 90) quarters += segment([cx, cy], at(arc.start + d, -HALF_WIDTH));
  // Measure points: one every MEASURE_SPACING of arc, as on the thermoruler.
  const points = Math.max(1, Math.round((arc.sweep * RAD * (rx + ry)) / 2 / MEASURE_SPACING));
  let holes = '';
  for (let i = full ? 0 : 1; i < points; i++) {
    const [x, y] = at(arc.start + (arc.sweep * i) / points);
    holes += hole(x, y);
  }
  // Its further rings, inside the band: a thin line each, with a hole at each of its measure points — as
  // many as the band has, at the same angles (the app's arcRingRuns).
  // (A path each: one of them can be the hovered ring, and each answers the pointer for itself.)
  const ringCount = arcRings(arc);
  const rings: string[] = [];
  for (let ring = 1; ring < ringCount; ring++) {
    const k = arcRingScale(arc, ring);
    const ringAt = (deg: number): [number, number] => [
      cx + rx * k * Math.cos(deg * RAD),
      cy - ry * k * Math.sin(deg * RAD),
    ];
    rings.push(
      `${polyline(Array.from({ length: steps + 1 }, (_, i) => ringAt(arc.start + (arc.sweep * i) / steps)))}${
        full ? ' Z' : ''
      }`,
    );
    for (let i = 0; i < points; i++) {
      const [x, y] = ringAt(arc.start + (arc.sweep * i) / points);
      holes += hole(x, y);
    }
  }

  const endA = at(arc.start);
  const endB = at(arc.start + arc.sweep);
  // The direction the arc runs at `deg` on screen (unit), for the A / B letters beyond its ends.
  const tangent = (deg: number): [number, number] => {
    const tx = -rx * Math.sin(deg * RAD);
    const ty = -ry * Math.cos(deg * RAD);
    const len = Math.hypot(tx, ty) || 1;
    return [tx / len, ty / len];
  };
  // On a full ring, how far round from the seam the A and B letters stand: about 9 px of arc each way.
  const seamOffset = Math.min(
    30,
    9 / (Math.hypot(rx * Math.sin(arc.start * RAD), ry * Math.cos(arc.start * RAD)) || 1) / RAD,
  );
  // The hover accent is on the ring that is hovered: the band's edge for the arc itself (and for the marker
  // as a whole), an inner ring's own line for that ring.
  const accentRing = hovered ? hoveredRing : null;
  const innerHovered = accentRing != null && accentRing > 0 ? accentRing : null;
  const edge = selected ? SELECTED : (hovered && innerHovered == null) || accentRing === 0 ? HOVERED : '#fff';
  // T(θ)'s pointer: the point at that angle from end A on each ring, while the arc reaches it.
  const probes: [number, number][] = [];
  // …and T(ρ)'s at radius 0: the centre, whose reading the chart has there.
  if (probeRadius != null && Math.abs(probeRadius) < 1e-5) probes.push([cx, cy]);
  if (probeAngle != null && probeAngle <= arc.sweep + 1e-6) {
    const a = (arc.start + probeAngle) * RAD;
    for (let ring = 0; ring < ringCount; ring++) {
      const k = arcRingScale(arc, ring);
      probes.push([cx + rx * k * Math.cos(a), cy - ry * k * Math.sin(a)]);
    }
  }
  // Where along the arc it is hottest and coldest (utils/lineReadings.ts readArc): the reading picked in
  // its menu takes the place of the min-max and mean under its label, with a red and a blue dot at the two.
  const picked = reading && reading !== 'mean' ? reading : null;
  const arcRead = picked ? readArc(frame, arc) : null;
  const stats =
    picked && arcRead
      ? lineReadingText(
          { arc },
          picked,
          { range: arcRead.range, hot: arcRead.hot, cold: arcRead.cold, max: arcRead.max, min: arcRead.min },
          NO_SCALE,
          unit,
        )
      : arcStats(frame, arc, unit);
  const label = `${name} ${Math.round(arc.sweep)}°`;
  const labelTop = cy + CENTRE_R + LABEL_GAP;
  // The degrees written inside the scale. None where the label block stands (it hangs under the centre;
  // on a frame shown turned it stands elsewhere, and is left to overlap), nor one so close to end B that
  // it would sit on the plate's edge.
  const numbers: { x: number; y: number; text: string }[] = [];
  const numberGap = (rMean - HALF_WIDTH - ARC_NUMBER_INSET) * RAD;
  const numberStep =
    Math.min(rx, ry) >= ARC_NUMBER_MIN_RADIUS
      ? ARC_NUMBER_STEPS.find((step) => step * numberGap >= ARC_NUMBER_MIN_GAP)
      : undefined;
  if (numberStep) {
    const nudge = ARC_NUMBER_NUDGE / numberGap;
    const blockHalfW =
      Math.max(textWidth(label, LABEL_FONT_CSS) + 2 * PILL_PAD_X, stats ? textWidth(stats, LABEL_FONT_CSS) : 0) / 2 +
      ARC_NUMBER_FONT;
    const blockBottom = labelTop + PILL_H + (stats ? LINE_H + STATS_GAP : 0) + ARC_NUMBER_FONT;
    for (let d = 0; d <= arc.sweep + 1e-6; d += numberStep) {
      if (full && d >= 360 - 1e-6) break;
      const last = !full && d >= arc.sweep - 1e-6;
      if (!last && !full && (arc.sweep - d) * numberGap < 2 * ARC_NUMBER_NUDGE) continue;
      const [x, y] = at(arc.start + (d === 0 ? nudge : last ? d - nudge : d), -HALF_WIDTH - ARC_NUMBER_INSET);
      if (!frameTurn && Math.abs(x - cx) < blockHalfW && y > labelTop - ARC_NUMBER_FONT && y < blockBottom) continue;
      numbers.push({ x, y, text: String(d) });
    }
  }
  // T(θ)'s pointer as a protractor shows an angle: a line from the centre out to the scale.
  const needle =
    probeAngle != null && probeAngle <= arc.sweep + 1e-6
      ? segment([cx, cy], at(arc.start + probeAngle, HALF_WIDTH))
      : null;
  // T(ρ)'s pointer anywhere else: the arc at that radius, over the angle the protractor spans — the chart's
  // reading there is the mean along it (the chart plots every protractor, with rings or without).
  const sweepArc =
    probeRadius != null && probeRadius >= 1e-5 && probeRadius <= 1 + 1e-6
      ? `${polyline(
          Array.from({ length: steps + 1 }, (_, i): [number, number] => {
            const a = (arc.start + (arc.sweep * i) / steps) * RAD;
            return [cx + rx * probeRadius * Math.cos(a), cy - ry * probeRadius * Math.sin(a)];
          }),
        )}${full ? ' Z' : ''}`
      : null;
  // A ring says it is under the pointer only where there are several to tell apart.
  const ringHover = (ring: number) =>
    ringCount > 1 ? { onPointerEnter: () => onRing(ring), onPointerLeave: () => onRing(null) } : {};

  return (
    <g onPointerEnter={onEnter} onPointerLeave={onLeave}>
      {/* The plate: a wash over the whole fan, the scale's band on its rim. */}
      <path d={fan} fill={PLATE_FILL} />
      <path d={band} fill={BAND_FILL} fillRule="evenodd" />
      <path d={quarters} fill="none" stroke={CASING} strokeWidth={0.8 + CASING_EXTRA} />
      <path d={quarters} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={0.8} />
      <path d={innerEdge} fill="none" stroke={CASING} strokeWidth={0.8 + CASING_EXTRA} />
      <path d={innerEdge} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth={0.8} />
      <path d={outline} fill="none" stroke={CASING} strokeWidth={EDGE_STROKE + CASING_EXTRA} strokeLinejoin="round" />
      <path d={outline} fill="none" stroke={edge} strokeWidth={EDGE_STROKE} strokeLinejoin="round" />
      <path d={minorTicks} fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth={HOLE_STROKE + 1.1} />
      <path d={majorTicks} fill="none" stroke={CASING} strokeWidth={1 + CASING_EXTRA} />
      <path d={minorTicks} fill="none" stroke="#fff" strokeWidth={HOLE_STROKE} />
      <path d={majorTicks} fill="none" stroke="#fff" strokeWidth={1} />
      {rings.map((d, i) => (
        <path
          key={`ring${i + 1}`}
          d={d}
          fill="none"
          stroke={innerHovered === i + 1 ? HOVERED : 'rgba(255,255,255,0.85)'}
          strokeWidth={innerHovered === i + 1 ? EDGE_STROKE + 1 : HOLE_STROKE}
        />
      ))}
      <path d={holes} fill={HOLE_FILL} stroke="#fff" strokeWidth={HOLE_STROKE} />
      {numbers.map((n) => (
        <text
          key={n.text}
          x={n.x}
          y={n.y}
          dominantBaseline="central"
          textAnchor="middle"
          fontSize={ARC_NUMBER_FONT}
          fontWeight={600}
          fill="#fff"
          stroke="rgba(0,0,0,0.7)"
          strokeWidth={2.2}
          style={endLetterStyle}
        >
          {n.text}
        </text>
      ))}

      {/* The fan grabs the body (move) + right-click to select, as a heat flow arrow's region does: under
          the band's own hit stroke below, which widens the band's part of it. */}
      <path
        className="profile-line-hit"
        d={fan}
        fill="transparent"
        style={{ pointerEvents: 'all', cursor: 'move' }}
        onPointerDown={(e) => onGrab(e, 'line')}
        onContextMenu={onMenu}
      />
      {/* Wide transparent hit stroke along the arc for grabbing the body (move) + right-click to select. */}
      <path
        className="profile-line-hit"
        d={centreline}
        fill="none"
        stroke="transparent"
        strokeWidth={Math.max(24, 2 * HALF_WIDTH)}
        style={{ pointerEvents: 'stroke', cursor: 'move' }}
        onPointerDown={(e) => onGrab(e, 'line')}
        onContextMenu={onMenu}
        {...ringHover(0)}
      />
      {/* Each inner ring's own hit stroke, over the fan: the same grab and menu as the body it lies in, and
          the pointer on it is on that ring. */}
      {rings.map((d, i) => (
        <path
          key={`ringhit${i + 1}`}
          className="profile-line-hit"
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth={RING_HIT_WIDTH}
          style={{ pointerEvents: 'stroke', cursor: 'move' }}
          onPointerDown={(e) => onGrab(e, 'line')}
          onContextMenu={onMenu}
          {...ringHover(i + 1)}
        />
      ))}

      {/* The hottest and the coldest point along the arc, while the label shows one of its readings.
          (Colors inline: html2canvas draws what it is given.) */}
      {picked && arcRead && (
        <g style={{ pointerEvents: 'none' }}>
          <circle
            cx={arcRead.hotAt.x * w}
            cy={arcRead.hotAt.y * h}
            r={4.5}
            fill="#e53935"
            stroke="#fff"
            strokeWidth={1.5}
          />
          <circle
            cx={arcRead.coldAt.x * w}
            cy={arcRead.coldAt.y * h}
            r={4.5}
            fill="#1e88e5"
            stroke="#fff"
            strokeWidth={1.5}
          />
        </g>
      )}
      <LabelBlock
        x={cx}
        y={labelTop}
        of={{ x: cx, y: cy }}
        label={label}
        stats={stats}
        color={color}
        selected={selected}
        onGrab={onGrab}
        onMenu={onMenu}
        turn={frameTurn}
      />

      {/* The centre: always marked (it is what the angles are measured about) — a ring, so the pixel it
          stands on shows through, as through the hole at a protractor's centre — and a grab of its own. */}
      <g style={{ pointerEvents: 'none' }}>
        <circle cx={cx} cy={cy} r={CENTRE_R} fill="none" stroke="rgba(0,0,0,0.5)" strokeWidth={3.2} />
        <circle cx={cx} cy={cy} r={CENTRE_R} fill="none" stroke={selected ? SELECTED : '#fff'} strokeWidth={1.6} />
      </g>
      <circle
        className="profile-line-hit"
        cx={cx}
        cy={cy}
        r={HIT_R}
        fill="transparent"
        style={{ pointerEvents: 'all', cursor: 'move' }}
        onPointerDown={(e) => onGrab(e, 'line')}
        onContextMenu={onMenu}
      />

      {/* Each inner ring's own handle, half way along it, while selected: drag it to set that ring's radius
          (between its neighbours). Over the centre's grab circle, which a small ring's handle is inside. */}
      {selected &&
        arcRingHandles(arc).map((handle, i) => (
          <g key={`r${i + 1}`}>
            <circle
              cx={handle.fx * w}
              cy={handle.fy * h}
              r={RING_HANDLE_R}
              fill="#fff"
              stroke="rgba(0,0,0,0.45)"
              strokeWidth={1}
              style={{ pointerEvents: 'none' }}
            />
            <circle
              className="profile-line-hit"
              cx={handle.fx * w}
              cy={handle.fy * h}
              r={RING_HANDLE_HIT}
              fill="transparent"
              style={{ pointerEvents: 'all', cursor: 'grab' }}
              onPointerDown={(e) => onGrab(e, `r${i + 1}`)}
              onContextMenu={onMenu}
            />
          </g>
        ))}

      {(['A', 'B'] as const).map((end) => {
        const [x, y] = end === 'A' ? endA : endB;
        const [tx, ty] = tangent(end === 'A' ? arc.start : arc.start + arc.sweep);
        const dir = end === 'A' ? -1 : 1;
        // Past the ends along the arc — except on a full ring, where A and B meet: there "past A" is the
        // arc's last stretch and "past B" its first, so the letters would sit on each other's side of the
        // seam and read as running the wrong way round. Each goes instead just outside the ring on its own
        // side: A beside where the arc sets off, B beside where it comes back.
        const [lx, ly] = full
          ? at(end === 'A' ? arc.start + seamOffset : arc.start + arc.sweep - seamOffset, HALF_WIDTH + END_HANDLE_R + 4)
          : [x + tx * dir * (END_HANDLE_R + 8), y + ty * dir * (END_HANDLE_R + 8)];
        return (
          <g key={end}>
            {selected && <HandleDot x={x} y={y} />}
            <text
              x={lx}
              y={ly}
              dominantBaseline="central"
              textAnchor="middle"
              fontSize={10}
              fontWeight={700}
              fill="#fff"
              stroke="rgba(0,0,0,0.75)"
              strokeWidth={2.4}
              style={endLetterStyle}
            >
              {end}
            </text>
            {/* Live only while selected, as a thermometer's handles are: unselected, a press on an end is a
                press on the band under it, and moves the protractor. */}
            {selected && (
              <circle
                className="profile-line-hit"
                cx={x}
                cy={y}
                r={HIT_R}
                fill="transparent"
                style={{ pointerEvents: 'all', cursor: 'grab' }}
                onPointerDown={(e) => onGrab(e, end)}
                onContextMenu={onMenu}
              />
            )}
          </g>
        );
      })}

      {/* T(θ)'s hover: the line at that angle, and on it a dot a ring (the thermoruler's probe dot). */}
      {needle && (
        <g style={{ pointerEvents: 'none' }}>
          <path d={needle} fill="none" stroke="rgba(0,0,0,0.6)" strokeWidth={3.2} strokeLinecap="round" />
          <path d={needle} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
        </g>
      )}
      {/* T(ρ)'s hover: the arc at that radius (at radius 0 it is the dot on the centre, below). */}
      {sweepArc && (
        <g style={{ pointerEvents: 'none' }}>
          <path d={sweepArc} fill="none" stroke="rgba(0,0,0,0.6)" strokeWidth={3.6} strokeLinecap="round" />
          <path d={sweepArc} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </g>
      )}
      {probes.map(([x, y], i) => (
        <ProbeDot key={`probe${i}`} x={x} y={y} color={color} />
      ))}
    </g>
  );
};

/**
 * A heat flow arrow: the region it reads (an ellipse or a rectangle) with its lattice of measure points,
 * a small arrow on every one of them — each pointing the way the heat runs there, from hot to cold, and
 * as long as the flow there is strong, so a hot spot inside the region shows arrows running out of it on
 * every side — and under the region the label with how far the temperature falls across the whole of it.
 * Which points have an arrow, where it points and how long it is are the app's (heatFlowArrows). Selected
 * and resized by a thermometer's measuring area's rules: a click selects it (solid amber border), and only
 * then does it show its eight handles — the corners and sides of its box. Grabbed inside the region, it
 * moves.
 */
export const FlowMarker = ({
  flow,
  name,
  color,
  selected,
  hovered,
  w,
  h,
  frame,
  unit,
  onGrab,
  onMenu,
  onEnter,
  onLeave,
  reading,
  cal,
  k,
}: MarkerProps & {
  flow: FlowShape;
  /** The reading its label shows (utils/lineReadings.ts lineReading; absent = its drop), and the scale it is written by. */
  reading?: string | null;
  cal?: SensorCalibration;
  /** The conductivity of what it lies on, W/(m·K): what its q is worked out with. */
  k?: number | null;
}) => {
  // Which way up the frame is shown, for its handles' cursors and where its label stands.
  const frameTurn = useFrameRotation((s) => s.rotation);
  const cx = flow.cx * w;
  const cy = flow.cy * h;
  const rx = flow.rx * w;
  const ry = flow.ry * h;
  if (rx < 1e-6 || ry < 1e-6) return null;
  const kind = flowKind(flow);
  const edge = selected ? SELECTED : hovered ? HOVERED : '#fff';
  // The region's outline, once per layer it is painted in.
  const outline = (props: Record<string, unknown>) =>
    kind === 'rect' ? (
      <rect x={cx - rx} y={cy - ry} width={2 * rx} height={2 * ry} {...props} />
    ) : (
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} {...props} />
    );
  let dots = '';
  for (const p of flowPoints(flow)) dots += hole(cx + p.u * rx, cy + p.v * ry);

  let hf = null;
  let arrows: FlowArrow[] = [];
  if (frame) {
    try {
      hf = sampleHeatFlow(frame.temps, frame.width, frame.height, flow, w, h);
      arrows = sampleHeatFlowArrows(frame.temps, frame.width, frame.height, flow, w, h);
    } catch {
      hf = null;
      arrows = [];
    }
  }
  // Its label: the drop across the region, as it always was — or the reading picked in its menu. (The
  // size of the gradient and the heat conducted are read in the frame's own pixels, as the charts read them.)
  const picked = reading ?? 'drop';
  const scale = cal ?? NO_SCALE;
  const gradient = picked === 'grad' || picked === 'q' ? flowGradient(readFlow(flow, frame)) : NaN;
  const label = hf
    ? `${name} ${lineReadingText(
        { flow },
        picked,
        { drop: hf.drop, dir: hf.angleDeg, mean: hf.mean, grad: gradient, q: conductedFlux(gradient, k, scale) },
        scale,
        unit,
      )}`
    : name;
  // The large arrow across the whole region, the way the heat runs, most of the way to its edge — drawn
  // only while the label shows the direction (user, 2026-12-20: "大箭头只有在显示方向的时候再显示").
  let needle: { shaft: string; head: string } | null = null;
  if (picked === 'dir' && hf) {
    const dx = hf.dirX;
    const dy = hf.dirY;
    const toEdge =
      kind === 'rect'
        ? Math.min(rx / Math.abs(dx || 1e-6), ry / Math.abs(dy || 1e-6))
        : 1 / Math.hypot(dx / rx, dy / ry);
    const reachOut = Math.max(10, toEdge * 0.82);
    const tip: [number, number] = [cx + dx * reachOut, cy + dy * reachOut];
    const tail: [number, number] = [cx - dx * reachOut, cy - dy * reachOut];
    const size = 11;
    const back: [number, number] = [tip[0] - dx * size, tip[1] - dy * size];
    needle = {
      shaft: polyline([tail, tip]),
      head: polyline([
        [back[0] + dy * size * 0.55, back[1] - dx * size * 0.55],
        tip,
        [back[0] - dy * size * 0.55, back[1] + dx * size * 0.55],
      ]),
    };
  }

  // The arrows: one on every measure point, each pointing the way the heat runs THERE and as long as the
  // flow there is strong. What an arrow is made of in the region's style — its strokes and its filled
  // shapes — is the app's (flowArrowDrawing); here every stroke goes into one path and every fill into
  // another (the faint arrows apart: a group has one opacity), dark under and the line's colour over.
  const style = flowArrowStyle(flow);
  // Thicker with the arrows, but slower than they grow: a large arrow is not a fat one.
  const weight = FLOW_STROKE[style] * REF * Math.sqrt(flowArrowSize(flow));
  const arrowLayer = (list: FlowArrow[], opacity: number) => {
    let strokes = '';
    let fills = '';
    for (const arrow of list) {
      const drawing = flowArrowDrawing(arrow, style);
      for (const line of drawing.strokes) strokes += `${polyline(line.map(([x, y]) => [cx + x, cy + y]))} `;
      for (const shape of drawing.fills) fills += `${polyline(shape.map(([x, y]) => [cx + x, cy + y]))} Z `;
    }
    if (!strokes && !fills) return null;
    const dark = 'rgba(0,0,0,0.6)';
    return (
      <g opacity={opacity} style={{ pointerEvents: 'none' }}>
        {strokes && (
          <path
            d={strokes}
            fill="none"
            stroke={dark}
            strokeWidth={weight + 5 * REF}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {fills && <path d={fills} fill="none" stroke={dark} strokeWidth={6 * REF} strokeLinejoin="round" />}
        {strokes && (
          <path
            d={strokes}
            fill="none"
            stroke={color}
            strokeWidth={weight}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {fills && <path d={fills} fill={color} />}
      </g>
    );
  };

  return (
    <g onPointerEnter={onEnter} onPointerLeave={onLeave}>
      {/* The region wears a thermometer's measuring area (thermometer.tsx): a faint fill and a 1.5px dashed
          border over a dark rim, white or the hover's teal; SELECTED, an amber tint and a solid 2px amber
          border instead of the dashes. */}
      {outline({ fill: selected ? 'rgba(255, 197, 61, 0.14)' : 'rgba(255, 255, 255, 0.1)' })}
      {outline({ fill: 'none', stroke: 'rgba(0,0,0,0.28)', strokeWidth: (selected ? 2 : 1.5) + 2 })}
      {outline(
        selected
          ? { fill: 'none', stroke: edge, strokeWidth: 2 }
          : { fill: 'none', stroke: edge, strokeWidth: 1.5, strokeDasharray: '5 4' },
      )}
      <path d={dots} fill={HOLE_FILL} stroke="#fff" strokeWidth={HOLE_STROKE} />

      {/* The whole region grabs the body (move) + right-click to select. */}
      {outline({
        className: 'profile-line-hit',
        fill: 'transparent',
        style: { pointerEvents: 'all', cursor: 'move' },
        onPointerDown: (e: ReactPointerEvent) => onGrab(e, 'line'),
        onContextMenu: onMenu,
      })}

      {arrowLayer(
        arrows.filter((a) => !a.faint),
        1,
      )}
      {arrowLayer(
        arrows.filter((a) => a.faint),
        0.4,
      )}
      {needle && (
        <g style={{ pointerEvents: 'none' }} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={`${needle.shaft} ${needle.head}`} stroke="rgba(0,0,0,0.6)" strokeWidth={8} />
          <path d={`${needle.shaft} ${needle.head}`} stroke={color} strokeWidth={4} />
        </g>
      )}
      <LabelBlock
        x={cx}
        // (clear of the handle in the middle of the bottom side, while there is one)
        y={cy + ry + LABEL_GAP + (selected ? AREA_HANDLE_R + 2 : 0)}
        of={{ x: cx, y: cy }}
        label={label}
        stats={null}
        color={color}
        selected={selected}
        onGrab={onGrab}
        onMenu={onMenu}
        turn={frameTurn}
      />

      {/* The resize handles, a thermometer's measuring area's: eight of them on the region's box — the
          corners and the middle of each side, an ellipse's too — small white dots, there only while the
          region is SELECTED (click it), each with the cursor of the way it pulls. A corner stretches the
          region from the opposite corner, a side's moves that side alone. */}
      {selected &&
        flowHandles(flow).map((handle, i) => {
          const hx = handle.fx * w;
          const hy = handle.fy * h;
          return (
            <g key={i}>
              <circle
                cx={hx}
                cy={hy}
                r={AREA_HANDLE_R}
                fill="#fff"
                stroke="rgba(0,0,0,0.35)"
                strokeWidth={1}
                style={{ pointerEvents: 'none', filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))' }}
              />
              <circle
                className="profile-line-hit"
                cx={hx}
                cy={hy}
                r={AREA_HANDLE_HIT}
                fill="transparent"
                style={{
                  pointerEvents: 'all',
                  // (The way it pulls ON SCREEN: the frame may be shown turned.)
                  cursor: turnedCursor(AREA_HANDLE_CURSOR[i], frameTurn),
                  touchAction: 'none',
                }}
                onPointerDown={(e) => onGrab(e, `h${i}` as GrabMode)}
                onContextMenu={onMenu}
              />
            </g>
          );
        })}
    </g>
  );
};

/**
 * A thermoruler that has been folded: the ruler's band, edge, ticks and holes along every one of its
 * segments, mitred at the joints, with the label and the live min-max ø mean beside the middle of its longest
 * segment — turned to lie along it, the right way up, outside the fold (the app's pathLabelSpot), as a
 * straight ruler's label sits by the ruler. Grabbed by its
 * band (moves it), or — while it is SELECTED, the thermometer's rule — by the dot on one of its points
 * (moves that point). Points are added and taken out from its right-click menu (Add Point / Delete
 * Point), never by a drag.
 */
export const PathMarker = ({
  path,
  name,
  color,
  selected,
  hovered,
  w,
  h,
  stats,
  probe,
  onGrab,
  onMenu,
  onEnter,
  onLeave,
}: Omit<MarkerProps, 'frame' | 'unit'> & {
  path: PathShape;
  // The live readout (the overlay's own, as for a straight thermoruler).
  stats: string | null;
  // Where the T(r) chart's hover is along it, in px — the probe dot; null when nothing is hovered.
  probe: { x: number; y: number } | null;
}) => {
  const line = path.points.map((p) => [p.x * w, p.y * h] as [number, number]);
  const outline = pathBandOutline(line, HALF_WIDTH);
  if (outline.length < 4) return null;
  const band = `${polyline(outline)} Z`;
  let length = 0;
  for (let i = 1; i < line.length; i++) length += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  // Measure points: one every MEASURE_SPACING of length, as on the straight thermoruler.
  let ticks = '';
  let holes = '';
  pathMarks(line, Math.round(length / MEASURE_SPACING)).forEach((m, i) => {
    const tick = (i + 1) % 5 === 0 ? MAJOR_TICK : MINOR_TICK;
    for (const side of [-1, 1]) {
      const ex = m.x + side * m.nx * HALF_WIDTH;
      const ey = m.y + side * m.ny * HALF_WIDTH;
      ticks += `M${f(ex)},${f(ey)} L${f(ex - side * m.nx * tick)},${f(ey - side * m.ny * tick)} `;
    }
    holes += hole(m.x, m.y);
  });
  // The label block in the turned frame, about that segment's middle: its near edge — the pill's top when
  // it is below the band, the readout's bottom (the pill's, without one) when it is above — just clear of
  // the band's edge, as the straight ruler's is.
  const spot = pathLabelSpot(line);
  const clear = HALF_WIDTH + EDGE_STROKE / 2 + BLOCK_CLEARANCE;
  const blockH = stats ? PILL_H / 2 + LINE_H + STATS_GAP + LINE_H / 2 + STATS_PAD : PILL_H;
  const labelTop = spot && spot.side > 0 ? clear : -clear - blockH;
  const edge = selected ? SELECTED : hovered ? HOVERED : '#fff';
  // A before the first point and B past the last, each on its own segment's line.
  const ends: ['A' | 'B', [number, number], [number, number]][] = [
    ['A', line[0], line[1]],
    ['B', line[line.length - 1], line[line.length - 2]],
  ];
  const handles = selected ? pathHandles(path) : [];

  return (
    <g onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <path d={band} fill={BAND_FILL} />
      <path d={band} fill="none" stroke={edge} strokeWidth={EDGE_STROKE} strokeLinejoin="miter" />
      <path d={ticks} fill="none" stroke="#fff" strokeWidth={HOLE_STROKE} />
      <path d={holes} fill={HOLE_FILL} stroke="#fff" strokeWidth={HOLE_STROKE} />

      {/* Wide transparent hit stroke along every segment for grabbing the body (move) + right-click. */}
      <path
        className="profile-line-hit"
        d={polyline(line)}
        fill="none"
        stroke="transparent"
        strokeWidth={Math.max(24, 2 * HALF_WIDTH)}
        strokeLinejoin="round"
        style={{ pointerEvents: 'stroke', cursor: 'move' }}
        onPointerDown={(e) => onGrab(e, 'line')}
        onContextMenu={onMenu}
      />

      {spot && (
        <g transform={`translate(${f(spot.x)},${f(spot.y)}) rotate(${f(spot.angleDeg)})`}>
          <LabelBlock
            x={0}
            y={labelTop}
            of={{ x: 0, y: 0 }}
            label={name}
            stats={stats}
            color={color}
            selected={selected}
            onGrab={onGrab}
            onMenu={onMenu}
          />
        </g>
      )}

      {ends.map(([end, at, inner]) => {
        const dx = at[0] - inner[0];
        const dy = at[1] - inner[1];
        const len = Math.hypot(dx, dy) || 1;
        return (
          <text
            key={end}
            x={at[0] + (dx / len) * (END_HANDLE_R + 8)}
            y={at[1] + (dy / len) * (END_HANDLE_R + 8)}
            dominantBaseline="central"
            textAnchor="middle"
            fontSize={10}
            fontWeight={700}
            fill="#fff"
            stroke="rgba(0,0,0,0.75)"
            strokeWidth={2.4}
            style={endLetterStyle}
          >
            {end}
          </text>
        );
      })}

      {/* A handle on each of its points, live only while selected. */}
      {handles.map((handle, i) => (
        <g key={`v${i}`}>
          <HandleDot x={handle.fx * w} y={handle.fy * h} />
          <circle
            className="profile-line-hit"
            cx={handle.fx * w}
            cy={handle.fy * h}
            r={HIT_R}
            fill="transparent"
            style={{ pointerEvents: 'all', cursor: 'grab' }}
            onPointerDown={(e) => onGrab(e, `v${i}`)}
            onContextMenu={onMenu}
          />
        </g>
      ))}

      {/* Probe dot tracking the T(r) chart hover, as on the straight thermoruler. */}
      {probe && <ProbeDot x={probe.x} y={probe.y} color={color} />}
    </g>
  );
};
