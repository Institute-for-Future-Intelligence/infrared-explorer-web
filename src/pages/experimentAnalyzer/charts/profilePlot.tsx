import {
  CartesianGrid,
  Label,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useDeferredValue, useEffect, useMemo, useRef } from 'react';
import { InputNumber } from 'antd';
import useCommonStore, { DEFAULT_PROFILE_CHART_SETTINGS } from '../../../stores/common';
import { ExperimentGraphOption, LineplotData, ProfileChartSettings, ProfileLine } from '../../../types';
import { CHART_MARGIN, Y_AXIS_WIDTH } from '../../../utils/constants';
import { displayTemp, niceTemperatureAxis, temperatureSymbol } from '../../../utils/helpers';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import {
  arcOf,
  isRuler,
  lineKind,
  lineLabel,
  pathOf,
  sampleLineProfile,
  lineColor,
  linearFit,
  linePixelLength,
  LinearFit,
  RING_DASH,
  radialMeanC,
  ringLabel,
} from '../../../utils/lineProfile';
import {
  ArcShape,
  arcAxisMaxDeg,
  arcPoint,
  arcRing,
  arcRingScale,
  arcRings,
  shapeKey,
} from '../../../measure/core/probeShapes';
import ChartLegend from './chartLegend';
import ChartMenu, { ChartPlaceholder } from './chartMenu';
import {
  curveEmphasized,
  hitCurveProps,
  useEmphasizedProfileLines,
  useHoveredRing,
  useSeriesHover,
} from './chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';
import { chartChrome, renderXAxisTitle, renderYAxisTitle, TOOLTIP_BG, yTickFormatter } from './chartLabels';
import ChartEmptyHint from './chartEmptyHint';
import { sensorProfile } from '../../../measure/core/virtualSensors';
import { calibrationOf, readingKey } from '../sensors/sensorReadings';
import { profileAt, profileMarks, profiledSensors } from '../sensors/sensorProfiles';
import { useEmphasizedSensors, useSensorUi, useSensors } from '../sensors/sensorStore';

// Minimum selected span (in position units, 0→1) for the gradient tool to fit — a shorter drag reads as a
// click and clears the current selection instead.
const MIN_GRADIENT_SPAN = 0.02;

// Adaptive slope formatting. Large values read best as fixed decimals; small ones (a typical °/px slope
// can be ~0.002) need significant figures instead, so two nearby slopes don't both collapse to "0.002".
const fmtSlope = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return Number(v.toPrecision(3)).toString(); // 3 sig figs → 0.00184 vs 0.00211, not both "0.002"
};

// Signed temperature change across the selection (ΔT), e.g. "+0.13" / "-1.4". Always meaningful without
// any length calibration, and with better dynamic range than a tiny °/px slope.
const fmtDelta = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(Math.abs(v) < 10 ? 2 : 1)}`;

// A calibrated real length only counts when it's a positive finite number (a Firestore-read null, an
// undefined, or a stray 0/negative all mean "uncalibrated" → fall back to °/pixel).
const calibratedCm = (line: ProfileLine): number | null =>
  typeof line.lengthCm === 'number' && line.lengthCm > 0 ? line.lengthCm : null;

// Clamp a recharts activeLabel (the X value under the cursor) into the position axis — [0,1], or T(θ)'s
// degrees up to `max` — or null when it isn't a finite number (pointer off the plot area).
const clampPos = (raw: unknown, max = 1): number | null => {
  const p = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(p) ? Math.min(max, Math.max(0, p)) : null;
};

// T(θ)'s X ticks: every 30° of the axis, every 45° once it runs past a half turn.
const angleTicks = (max: number): number[] => {
  const step = max > 180 ? 45 : 30;
  return Array.from({ length: Math.floor(max / step + 1e-6) + 1 }, (_, i) => i * step);
};

// Every transect is sampled at this many evenly-spaced positions so all series share one X-row set
// (position 0→1), regardless of each line's on-image length.
const SAMPLES = 120;
// T(ρ)'s radii, from a protractor's centre (0) out to its arc (1): about two a frame pixel on a protractor
// of the usual size, each a mean over the whole arc at that radius.
const RADIAL_SAMPLES = 61;

// Which lines the chart plots, and against what: 'ruler' is T(r), the thermorulers — straight and folded —
// against the position along them; 'arc' is T(θ), the thermoprotractors against the angle along their arc
// from end A, one curve for each ring; 'radial' is T(ρ), the thermoprotractors again, each one's mean
// round its centre against the radius, from the centre out to its arc.
type PlotKind = 'ruler' | 'arc' | 'radial';

interface Props {
  expId: string;
  // 'ruler' unless given (see PlotKind). The same chart whichever — colours, emphasis, Traces, the menu —
  // except the gradient tool, which is a slope along a length and stays with T(r).
  kind?: PlotKind;
  // The displayed frame's decoded-thermal buffer (the players pass the current frame; undefined until it
  // lands for a recording). The profiles are resampled from this each render, so the curves track playback.
  buffer: ArrayBuffer | undefined;
  // The ≤25-frame downsample (same set the T(t) plot uses). When present, the temperature axis is fixed to
  // the profiles' whole-clip range so it doesn't rescale frame-to-frame; absent → the current frame's range.
  thermalData: LineplotData | null;
  // This is the only chart in the Charts grid, so it has the panel to itself — room for the gradient
  // tool's readout strip, as on the maximized chart — and no maximize button.
  alone?: boolean;
  // Which frame the chart is drawn from, as the player names it (`t = 00:12.4`, `Photo 3 of 12`); shown
  // at the right end of the X axis title row (renderXAxisTitle). Absent: no label.
  frameLabel?: string;
}

const seriesKey = (line: ProfileLine) => `t_${line.id}`;
// Column of one sampled frame's curve (the Traces), beside the current frame's own column (its key).
const traceKey = (frame: number, curveKey: string) => `tr_${frame}_${curveKey}`;

// One curve of the chart: a line — or, for a thermoprotractor with rings on T(θ), one ring of it.
interface Curve {
  line: ProfileLine;
  // Which of a thermoprotractor's rings on T(θ) (0 = its own arc, the outermost); 0 for everything else.
  ring: number;
  // The ring a hover on the curve names, and a hover on which picks the curve out of its protractor's
  // (chartEmphasis curveEmphasized): its own on T(θ) when the protractor has several, else null.
  hoverRing: number | null;
  // Its column in the rows, and its name in the legend, the tooltip and the CSV.
  key: string;
  name: string;
  // Every ring of a protractor has the line's colour; the inner ones a dash of their own (RING_DASH).
  dash?: string;
}

type Frame = { temps: Float32Array; width: number; height: number };

// A radius as T(ρ) places it, as a part of its protractor's own: a few decimals, so a ring at one of the
// chart's own radii (a third, two thirds) shares its row.
const roundRadius = (radius: number) => Math.round(radius * 1e6) / 1e6;
const ringRadius = (arc: ArcShape, ring: number) => roundRadius(arcRingScale(arc, ring));
// The radii of a protractor's inner rings, when it has any: where its T(ρ) curve wears a dot.
const innerRingRadii = (arc: ArcShape | null): number[] =>
  arc ? Array.from({ length: arcRings(arc) - 1 }, (_, i) => ringRadius(arc, i + 1)) : [];

/**
 * The chart's shared X positions. T(r): SAMPLES fractions of each ruler's length, A to B. T(θ): SAMPLES
 * angles from end A up to `xMax` degrees (the widest arc drawn, rounded up). T(ρ): RADIAL_SAMPLES radii
 * from the centre (0 — user, 2026-12-10: "这里的0点也应该有数据") out to the arc (1), and with them the
 * radius of every inner ring a protractor has, so the dot that marks the ring sits on a reading of its own.
 */
const positionsOf = (kind: PlotKind, lines: ProfileLine[], xMax: number): number[] => {
  if (kind !== 'radial') return Array.from({ length: SAMPLES }, (_, i) => (xMax * i) / (SAMPLES - 1));
  const radii = new Set<number>(
    Array.from({ length: RADIAL_SAMPLES }, (_, i) => roundRadius(i / (RADIAL_SAMPLES - 1))),
  );
  lines.forEach((line) => innerRingRadii(arcOf(line)).forEach((radius) => radii.add(radius)));
  return [...radii].sort((a, b) => a - b);
};

/**
 * One curve's readings for a decoded frame at the chart's positions, in the display unit. A thermoruler's
 * are evenly spaced from A to B (along every segment of a folded one). A ring's are at the angles from
 * its end A: a narrower arc than the axis has readings up to its own sweep and NaN beyond, so its curve
 * simply ends there. On T(ρ) a protractor has, at every radius, the mean round its centre at that radius —
 * along the arc of that radius, over the angle it spans (lineProfile radialMeanC): the pixel at its centre
 * at radius 0, as a point thermometer reads, and at 1 the mean along its own arc, which is the number T(t)
 * plots for it over time.
 */
const sampleCurve = (
  frame: Frame,
  curve: Curve,
  unit: Parameters<typeof displayTemp>[1],
  kind: PlotKind,
  positions: number[],
): number[] => {
  const arc = arcOf(curve.line);
  if (kind === 'radial') {
    return positions.map((radius) =>
      arc ? displayTemp(radialMeanC(frame.temps, frame.width, frame.height, arc, radius), unit) : NaN,
    );
  }
  if (!arc) {
    return sampleLineProfile(frame.temps, frame.width, frame.height, curve.line, positions.length).map((s) =>
      displayTemp(s.tempC, unit),
    );
  }
  const ring = arcRing(arc, curve.ring);
  return positions.map((angle) => {
    if (angle > ring.sweep + 1e-6) return NaN;
    const p = arcPoint(ring, ring.start + angle);
    const px = Math.min(frame.width - 1, Math.max(0, Math.floor(p.fx * frame.width)));
    const py = Math.min(frame.height - 1, Math.max(0, Math.floor(p.fy * frame.height)));
    return displayTemp(frame.temps[py * frame.width + px], unit);
  });
};

// Sample every curve at the shared positions and zip into rows { pos, <curve key>: temp, ... }. A reading
// that isn't there (past a protractor's own sweep) is left out of its row, which breaks the curve rather
// than dropping it to nothing.
const buildRows = (
  buffer: ArrayBuffer,
  curves: Curve[],
  unit: Parameters<typeof displayTemp>[1],
  kind: PlotKind,
  positions: number[],
): Record<string, number>[] => {
  const frame = getDecodedFrame(buffer);
  const perCurve = curves.map((curve) => sampleCurve(frame, curve, unit, kind, positions));
  return positions.map((pos, i) => {
    const row: Record<string, number> = { pos };
    curves.forEach((curve, j) => {
      if (Number.isFinite(perCurve[j][i])) row[curve.key] = perCurve[j][i];
    });
    return row;
  });
};

const ProfileTooltip = ({
  active,
  payload,
  label,
  unit,
  kind,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string; type?: string }[];
  label?: number;
  unit: string;
  // What the X axis is: a position 0→1 (T(r)), an angle in degrees (T(θ)) or a radius 0→1 (T(ρ)).
  kind: PlotKind;
}) => {
  // The Traces' curves are marked tooltipType="none", but recharts hands a custom tooltip every series
  // regardless (only its default tooltip drops them) — so they're dropped here, else each sampled frame of
  // each line would list as "tr_<frame>_<line id>".
  const shown = payload?.filter((p) => p.type !== 'none');
  if (!active || !shown?.length) return null;
  return (
    <div
      style={{
        background: TOOLTIP_BG,
        border: '1px solid #ccc',
        padding: '8px 10px',
        whiteSpace: 'nowrap',
        lineHeight: 1.5,
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: 2 }}>
        {kind === 'arc'
          ? `Angle: ${(label ?? 0).toFixed(1)}°`
          : kind === 'radial'
            ? label === 0
              ? 'Center'
              : `Radius: ${(label ?? 0).toFixed(2)} of the arc's`
            : `Position: ${(label ?? 0).toFixed(3)}`}
      </div>
      {shown.map((p) => (
        <div key={p.name} style={{ color: p.color }}>{`${p.name}: ${p.value?.toFixed(2)}${unit}`}</div>
      ))}
    </div>
  );
};

/**
 * T(r): temperature sampled along each user-drawn transect (see ProfileLineOverlay) for the current frame —
 * one coloured series per line, X = position 0(A)→1(B), Y = temperature. Live-coupled to the player: the
 * buffer prop swaps each frame so the curves animate during playback. Add/delete lines from the manager row
 * above the charts (ProfileLineManager). CSV / PNG export via the shared ChartMenu.
 *
 * With kind 'arc' it is T(θ): the thermoprotractors instead, X = the angle along the arc from end A in
 * degrees, a curve for each of its rings; with kind 'radial', T(ρ): the thermoprotractors again, X = the
 * radius from the centre (0) out to the arc (1), Y = the mean round the centre at that radius — a curve for
 * any protractor, with a dot where each inner ring it has stands (see PlotKind).
 */
const ProfilePlot = ({ expId, kind = 'ruler', buffer, thermalData, alone = false, frameLabel }: Props) => {
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const allLines = useCommonStore((state) => state.experimentMap.get(expId)?.profileLines) ?? [];
  const angle = kind === 'arc';
  const radial = kind === 'radial';
  const option = angle
    ? ExperimentGraphOption.angleProfile
    : radial
      ? ExperimentGraphOption.radialProfile
      : ExperimentGraphOption.lineProfile;
  // This chart's lines: the thermorulers (straight and folded), or the thermoprotractors — on T(ρ) too,
  // whether or not they have rings (user, 2026-12-15: a curve without adding any ring). A heat flow arrow's
  // lattice is not a profile and is on none. A line keeps the colour and the number of its place among ALL
  // the lines, as on the frame.
  const lines = allLines.filter((l) => (kind === 'ruler' ? isRuler(l) : lineKind(l) === 'arc'));
  const colorOf = (line: ProfileLine) => lineColor(line, allLines.indexOf(line));
  // …and the virtual sensors that read a curve of their own (docs/instruments-architecture-plan.md §4.4):
  // on T(r) the gradient ruler, the front, the edge and the width sensor, each the curve under its line
  // with what it found marked on it; on T(θ) the ring, the temperature round it with its hottest and its
  // coldest. (A drag changes a sensor at every move; the curves follow a beat behind.)
  const liveSensors = useSensors(expId);
  const allSensors = useDeferredValue(liveSensors);
  const profiled = radial ? [] : profiledSensors(allSensors, angle ? 'arc' : 'ruler');
  const sensorEmphasis = useEmphasizedSensors();
  const hoverSensor = useSensorUi((s) => s.hover);
  const sensorHover = (id: string) => ({
    onMouseEnter: () => hoverSensor(id),
    onMouseLeave: () => hoverSensor(null),
  });
  // The far end of the X axis: a position runs 0→1; an angle to the widest sweep drawn, rounded up to a
  // quarter turn (the app's axis) — the whole turn where a ring is read round.
  const xMax = angle
    ? profiled.length > 0
      ? 360
      : arcAxisMaxDeg(lines.map((l) => ({ arc: arcOf(l) ?? undefined })))
    : 1;
  // The transects selected on the frame (and the one hovered on the image) stand out and the rest dim,
  // like the T(t) chart; the selection keeps the highlight until it's cleared.
  const emphasis = useEmphasizedProfileLines();
  // …and so do the sensors with a curve here: with one of them picked out, every other curve fades.
  const sensorsEmphasized =
    sensorEmphasis != null && profiled.some((p) => sensorEmphasis.has(p.sensor.id)) ? sensorEmphasis : null;
  const fading = emphasis != null || sensorsEmphasized != null;
  // On T(θ), where a protractor with several rings has a curve for each: the one ring under the pointer
  // (on the frame, or on its curve here or on T(t)), whose curve alone then stands out of the protractor's.
  const hoveredRing = useHoveredRing();
  // The other way round: the pointer on a line's curve — or its entry in the legend — hovers that line, on
  // the frame and on the chart.
  const seriesHover = useSeriesHover('profileLine');
  const {
    lineWidth,
    horizontalGrid,
    verticalGrid,
    traces = false,
    wholeRecordingY = false,
  } = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.profile ?? DEFAULT_PROFILE_CHART_SETTINGS,
  );
  // Where on the frame the pointer on this chart is, each chart through its own channel (user,
  // 2026-12-07: "鼠标在图表上移动的时候，应该标注在尺上标明位置"): T(r) a position along every thermoruler
  // (a dot), T(θ) an angle from end A on every thermoprotractor (a dot on each of its rings), T(ρ) a radius
  // (the arc at that radius, which is what the reading there is the mean along).
  const setHoveredProfilePos = useCommonStore((state) =>
    kind === 'arc'
      ? state.setHoveredArcAngle
      : kind === 'radial'
        ? state.setHoveredArcRadius
        : state.setHoveredProfilePos,
  );
  // Drop the probe marker if this chart unmounts (e.g. a tab switch) while the pointer is still over it,
  // so it doesn't linger on the image.
  useEffect(() => () => setHoveredProfilePos(null), [setHoveredProfilePos]);
  const setProfile = useCommonStore((state) => state.setProfileChartSetting);
  const patch = (p: Partial<ProfileChartSettings>) => setProfile(expId, p);
  const overlay = useChartOverlay(expId, option);
  const { maximized, toggle: toggleMaximize } = useChartMaximize(option, overlay.active, alone);
  const close = useChartClose(expId, option);
  const chrome = chartChrome(overlay.active);
  const containerRef = useRef<HTMLDivElement>(null);

  // Gradient tool (dT/dx): drag-select a position interval and fit a slope per transect. Mode + selection
  // are transient store state (cleared on leave); the calibrated length lives on the line. Arming it just
  // draws the fitted lines, wherever the chart is; the readout strip needs room, so it shows only on the
  // maximized chart or the grid's only chart — never in a shared grid cell or on the player.
  const gradientMode = useCommonStore((state) => state.profileGradientMode) && kind === 'ruler';
  const showGradientDetails = !overlay.active && (maximized || alone);
  const setGradientMode = useCommonStore((state) => state.setProfileGradientMode);
  const storeGradientRange = useCommonStore((state) => state.profileGradientRange);
  const gradientRange = kind !== 'ruler' ? null : storeGradientRange;
  const setGradientRange = useCommonStore((state) => state.setProfileGradientRange);
  const updateProfileLine = useCommonStore((state) => state.updateProfileLine);
  // Position where the current drag-select started (null when not dragging); a ref so a drag doesn't re-render.
  const dragStartRef = useRef<number | null>(null);

  const unit = temperatureSymbol(temperatureUnit);
  // Keyed on geometry + id + order so the memos recompute on a drag / add / delete but not on playback alone.
  // (The app's shapeKey: an arc's six numbers and its rings, every point of a folded ruler.)
  const linesKey = lines
    .map((l) => {
      const shape = shapeKey({
        x1: l.x1,
        y1: l.y1,
        x2: l.x2,
        y2: l.y2,
        arc: arcOf(l) ?? undefined,
        path: pathOf(l) ?? undefined,
      });
      return `${l.id}:${allLines.indexOf(l)}:${l.x1},${l.y1},${l.x2},${l.y2},${shape.join(',')}`;
    })
    .join('|');
  // Series label: the user-given name, else the positional default "R1" / "P2", … (matches the overlay).
  const nameFor = (line: ProfileLine) => lineLabel(line, allLines.indexOf(line));
  // The curves: one a line — but on T(θ) one for each ring of a protractor that has several, named by the
  // ring's radius as a part of the protractor's own ("P1 67%").
  const curves: Curve[] = lines.flatMap((line) => {
    const arc = angle ? arcOf(line) : null;
    const rings = arc ? arcRings(arc) : 1;
    return Array.from({ length: rings }, (_, ring) => ({
      line,
      ring,
      hoverRing: arc && rings > 1 ? ring : null,
      key: ring === 0 ? seriesKey(line) : `${seriesKey(line)}_r${ring}`,
      name: arc && rings > 1 ? ringLabel(nameFor(line), arc, ring) : nameFor(line),
      dash: RING_DASH[ring],
    }));
  });
  const positions = positionsOf(kind, lines, xMax);

  // What each sensor with a curve here reads on the frame on screen: the curve as the sensor samples it,
  // and what it found on it (the core's sensorProfile — the samples its readings are made of). Keyed on
  // what a sensor reads from, so a drag or a new threshold recomputes it and playback alone only swaps the
  // frame.
  const sensorCal = useMemo(() => calibrationOf(allSensors), [allSensors]);
  const sensorsKey = profiled.map((p) => `${p.key}:${p.name}:${p.color}:${readingKey(p.sensor, sensorCal)}`).join('|');
  const sensorProfiles = useMemo(() => {
    if (!buffer || profiled.length === 0) return [];
    try {
      const frame = getDecodedFrame(buffer);
      return profiled.map((p) => sensorProfile(p.sensor, frame));
    } catch (e) {
      console.error('failed to sample the sensors’ profiles', e);
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer, sensorsKey]);
  // Where a place on a sensor's own axis is on the chart's: a line's pixels from A as a part of its length
  // (T(r)'s 0→1), a ring's degrees as they are.
  const sensorX = (n: number, x: number) => (angle ? x : x / (sensorProfiles[n]?.span || 1));
  const found = (n: number) => sensorProfiles[n]?.found.kind;

  // Current-frame curves (one row set, one column per line, and one per sensor).
  const data = useMemo(() => {
    if (!buffer || (lines.length === 0 && profiled.length === 0)) return [];
    try {
      const rows = buildRows(buffer, curves, temperatureUnit, kind, positions);
      profiled.forEach((p, n) => {
        const profile = sensorProfiles[n];
        if (!profile) return;
        const values = profileAt(
          profile,
          positions.map((pos) => (angle ? pos : pos * profile.span)),
        );
        rows.forEach((row, i) => {
          if (Number.isFinite(values[i])) row[p.key] = displayTemp(values[i], temperatureUnit);
        });
      });
      return rows;
    } catch (e) {
      console.error('failed to sample line profiles', e);
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer, temperatureUnit, linesKey, sensorProfiles]);
  // What the sensors found, as strokes and points in the chart's own x and the display unit.
  const sensorMarks = profiled.map((p, n) => {
    const profile = sensorProfiles[n];
    if (!profile) return { segments: [], dots: [] };
    const marks = profileMarks(profile);
    const y = (t: number) => displayTemp(t, temperatureUnit);
    return {
      segments: marks.segments.map((s) => ({
        ...s,
        x1: sensorX(n, s.x1),
        x2: sensorX(n, s.x2),
        y1: y(s.y1),
        y2: y(s.y2),
      })),
      dots: marks.dots.map((d) => ({ ...d, x: sensorX(n, d.x), y: y(d.y) })),
    };
  });

  // Frame pixel dimensions (LRU-cached decode, shared with buildRows) — the °/pixel denominator for an
  // uncalibrated gradient. null before the current frame's thermal data lands.
  const frameDims = useMemo(() => {
    if (!buffer) return null;
    try {
      const f = getDecodedFrame(buffer);
      return { width: f.width, height: f.height };
    } catch {
      return null;
    }
  }, [buffer]);

  // Per-line least-squares fit over the selected interval (the gradient tool). Recomputed on the current
  // frame's `data`, so scrubbing playback updates each slope live. `slope` is d(temp)/d(position 0→1); the
  // °/cm or °/px conversion happens at render from each line's calibrated length. null when nothing selected.
  const fits = useMemo(() => {
    if (!gradientRange || data.length === 0 || lines.length === 0) return null;
    const lo = Math.min(gradientRange[0], gradientRange[1]);
    const hi = Math.max(gradientRange[0], gradientRange[1]);
    const inRange = data.filter((r) => r.pos >= lo - 1e-9 && r.pos <= hi + 1e-9);
    const perLine = new Map<string, LinearFit | null>();
    lines.forEach((line) => {
      const key = seriesKey(line);
      perLine.set(line.id, linearFit(inRange.map((r) => ({ x: r.pos, y: r[key] }))));
    });
    return { lo, hi, perLine };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, gradientRange, linesKey]);

  // Every sampled frame's profiles (the ≤25-frame downsample, [frame][line][sample]) and the temperature
  // range over them: the axis when it is set to the whole recording (fixed through playback), or when the
  // Traces are on (they need the room). The frames are also the Traces, drawn faint behind the current
  // frame's curves when that option is on.
  const sampled = useMemo(() => {
    if (!thermalData || lines.length === 0) return null;
    let min = Infinity;
    let max = -Infinity;
    const frames: number[][][] = [];
    for (const buf of thermalData.arrayBuffer) {
      try {
        const frame = getDecodedFrame(buf);
        frames.push(
          curves.map((curve) =>
            sampleCurve(frame, curve, temperatureUnit, kind, positions).map((t) => {
              if (t < min) min = t;
              if (t > max) max = t;
              return t;
            }),
          ),
        );
      } catch {
        // skip an undecodable sampled frame
      }
    }
    return { frames, range: Number.isFinite(min) ? ([min, max] as [number, number]) : null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermalData, temperatureUnit, linesKey]);
  const clipRange = sampled?.range ?? null;

  // The chart's rows: the current frame's curves plus, with Traces on, one column per sampled frame and
  // line (traceKey) for the faint curves behind them. All share the SAMPLES positions by construction.
  const rows = useMemo(() => {
    if (!traces || !sampled || data.length === 0) return data;
    return data.map((r, i) => {
      const row: Record<string, number> = { ...r };
      sampled.frames.forEach((perCurve, k) => {
        curves.forEach((curve, j) => {
          if (Number.isFinite(perCurve[j][i])) row[traceKey(k, curve.key)] = perCurve[j][i];
        });
      });
      return row;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, traces, sampled, linesKey]);

  // No line yet: the chart still draws its frame — the same empty axes and grid as T(x) / T(y) before a
  // thermometer plots — with the hint inside it. Every data-bound piece below is skipped in this state.
  // (Nothing to plot: no line of this chart's, and no sensor with a curve on it.)
  const noLines = lines.length === 0 && profiled.length === 0;
  // The tools that are the lines' own — the gradient, the Traces, the whole recording's range — need one.
  const noRulers = lines.length === 0;
  // Lines exist but the current frame's thermal data hasn't landed yet (recording still fetching the .dat).
  if (!noLines && data.length === 0) {
    return (
      <ChartPlaceholder expId={expId} option={option} kind="loading">
        loading plot…
      </ChartPlaceholder>
    );
  }

  // Y range: the current frame's curves by default (user, 2026-12-10), so a moment elsewhere in the recording
  // that ran far hotter doesn't flatten this frame's; the whole recording's when that's chosen in the menu or
  // the Traces are on (or the current frame's while the downsample isn't ready), and never less than the
  // current frame's.
  // (A sensor's marks count: the temperature a front follows is on the axis even where the curve is not.)
  const frameValues = [
    ...data.flatMap((r) =>
      [...curves.map((c) => r[c.key]), ...profiled.map((p) => r[p.key])].filter((v) => Number.isFinite(v)),
    ),
    ...sensorMarks.flatMap((m) => [...m.segments.flatMap((s) => [s.y1, s.y2]), ...m.dots.map((d) => d.y)]),
  ];
  const frameMin = Math.min(...frameValues);
  const frameMax = Math.max(...frameValues);
  const recordingRange = (wholeRecordingY || traces) && clipRange;
  const [yMin, yMax] = recordingRange
    ? [Math.min(recordingRange[0], frameMin), Math.max(recordingRange[1], frameMax)]
    : [frameMin, frameMax];
  // (niceTemperatureAxis leaves a tenth of the axis empty above and below the curves.)
  const yAxis = noLines ? undefined : niceTemperatureAxis(yMin, yMax);

  const exportCSV = () =>
    downloadCSV(
      timestampedName(
        angle
          ? 'temperature-thermoprotractor'
          : radial
            ? 'temperature-thermoprotractor-radius'
            : 'temperature-thermoruler',
        'csv',
      ),
      data.map((r) => {
        const row: Record<string, number> = angle
          ? { 'angle (deg)': r.pos }
          : radial
            ? { 'radius (of the arc)': r.pos }
            : { position: r.pos };
        curves.forEach((curve) => {
          row[`${curve.name} (${unit})`] = r[curve.key];
        });
        profiled.forEach((p) => {
          row[`${p.name} (${unit})`] = r[p.key];
        });
        return row;
      }),
    );

  // Displayed gradient for a line: °/cm when its real length is calibrated, else °/pixel from the frame
  // dimensions. null when there's no fit, or no way to scale (frame not decoded and length uncalibrated).
  const gradientReadout = (line: ProfileLine, fit: LinearFit | null): { value: number; unit: string } | null => {
    if (!fit) return null;
    const cm = calibratedCm(line);
    if (cm) return { value: fit.slope / cm, unit: `${unit}/cm` };
    if (frameDims) {
      const px = linePixelLength(line, frameDims.width, frameDims.height);
      if (px > 1e-6) return { value: fit.slope / px, unit: `${unit}/px` };
    }
    return null;
  };

  // Gradient readout — rendered as a strip BELOW the plot (not an overlay), so it never covers the curves;
  // the plot shrinks to make room. One entry per transect: slope (°/cm calibrated, else °/px), ΔT across
  // the selection, R², and an inline real-length input. Entries flow-wrap, so on a chart with the panel to
  // itself (showGradientDetails) several usually share one row and the strip stays a couple of lines tall.
  // Part of the chart-container, so it's in the PNG export.
  const gradientPanel =
    gradientMode && showGradientDetails ? (
      <div
        className="profile-gradient-readout"
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          flex: '0 0 auto',
          maxHeight: '46%',
          overflow: 'auto',
          borderTop: '1px solid #e6e6e6',
          padding: '5px 8px 6px',
          fontSize: 12,
          lineHeight: 1.45,
          color: '#222',
        }}
      >
        <div style={{ marginBottom: 3 }}>
          <span style={{ fontWeight: 700 }}>Gradient (dT/dx)</span>
          <span style={{ color: '#999', marginLeft: 8, fontSize: 11 }}>
            drag to narrow the interval (click to reset) · enter a line’s real length for °/cm
          </span>
        </div>
        {fits && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 24, rowGap: 3 }}>
            {lines.map((line) => {
              const fit = fits.perLine.get(line.id) ?? null;
              const g = gradientReadout(line, fit);
              // ΔT = temperature change across the selection (slope × span) — needs no calibration.
              const dT = fit ? fit.slope * (fits.hi - fits.lo) : null;
              return (
                <span
                  key={line.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    whiteSpace: 'nowrap',
                    // Fade the other transects' readouts when some are emphasized, matching their fits.
                    opacity: fading && !emphasis?.has(line.id) ? 0.35 : 1,
                  }}
                >
                  <span
                    style={{ width: 9, height: 9, borderRadius: '50%', background: colorOf(line), flex: '0 0 auto' }}
                  />
                  <span style={{ fontWeight: 600 }}>{nameFor(line)}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                    {g ? `${fmtSlope(g.value)} ${g.unit}` : '—'}
                  </span>
                  {dT != null && (
                    <span
                      style={{ color: '#555', fontVariantNumeric: 'tabular-nums' }}
                    >{`ΔT ${fmtDelta(dT)}${unit}`}</span>
                  )}
                  {fit && <span style={{ color: '#999' }}>{`R²${fit.r2.toFixed(2)}`}</span>}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <InputNumber
                      size="small"
                      min={0}
                      step={0.5}
                      value={calibratedCm(line)}
                      placeholder="length"
                      controls={false}
                      title="This thermoruler's real length — switches its slope from °/px to °/cm"
                      style={{ width: 70 }}
                      onChange={(v) =>
                        updateProfileLine(expId, { ...line, lengthCm: typeof v === 'number' && v > 0 ? v : undefined })
                      }
                    />
                    <span style={{ color: '#888' }}>cm</span>
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    ) : null;

  return (
    <div
      className="chart-container"
      // userSelect none while the gradient tool is armed: a drag that begins on the axis tick text (just
      // outside the plot area, where the mousedown handler can't preventDefault) must not text-select the
      // labels / readout strip as it sweeps.
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        userSelect: gradientMode ? 'none' : undefined,
      }}
      ref={containerRef}
    >
      {/* Without a line there's nothing to save or fit: the row keeps move / maximize / close. */}
      <ChartMenu
        onSavePNG={
          noLines
            ? undefined
            : () =>
                containerRef.current &&
                exportElementToPNG(
                  containerRef.current,
                  timestampedName(angle ? 'angleprofile' : radial ? 'radialprofile' : 'lineprofile', 'png'),
                )
        }
        onExportCSV={noLines ? undefined : exportCSV}
        maximized={maximized}
        onToggleMaximize={toggleMaximize}
        gradientActive={gradientMode}
        onToggleGradient={noRulers || kind !== 'ruler' ? undefined : () => setGradientMode(!gradientMode)}
        tracesActive={traces}
        onToggleTraces={noRulers ? undefined : () => patch({ traces: !traces })}
        overlay={overlay}
        onClose={close}
        controls={{
          lineWidth,
          onLineWidth: (v: number) => patch({ lineWidth: v }),
          horizontalGrid,
          onHorizontalGrid: (v: boolean) => patch({ horizontalGrid: v }),
          verticalGrid,
          onVerticalGrid: (v: boolean) => patch({ verticalGrid: v }),
          wholeRecordingY,
          onWholeRecordingY: noRulers ? undefined : (v: boolean) => patch({ wholeRecordingY: v }),
        }}
      />
      {noLines && (
        <ChartEmptyHint>
          {angle
            ? 'Add a thermoprotractor from the toolbar to plot temperature along its arc.'
            : radial
              ? 'Add a thermoprotractor from the toolbar to plot temperature against the distance from its center.'
              : 'Add a thermoruler from the toolbar to plot temperature along it.'}
        </ChartEmptyHint>
      )}

      <div style={{ flex: '1 1 auto', minHeight: 0, position: 'relative' }}>
        <ResponsiveContainer width="100%" height={'100%'}>
          <LineChart
            data={rows}
            margin={CHART_MARGIN}
            // Crosshair while the gradient tool is armed — the cue that the chart is drag-selectable (same
            // affordance as the image overlay's draw mode). Must go through recharts' style prop: its
            // wrapper div carries an inline `cursor: default` that overrides any cursor set on an ancestor.
            style={{ cursor: gradientMode ? 'crosshair' : undefined }}
            // In gradient mode a press-drag defines the fit interval; otherwise a plain move mirrors the hovered
            // position onto the image overlay as a probe dot. activeLabel is the X value (position 0→1) under
            // the cursor.
            onMouseDown={(s, e: { preventDefault?: () => void } | undefined) => {
              if (!gradientMode) return;
              const pos = clampPos(s?.activeLabel);
              if (pos == null) return;
              // Stop the browser starting a native text selection from this press — without it the drag
              // highlights the axis tick labels / readout strip as it sweeps (mousedown's default action).
              e?.preventDefault?.();
              dragStartRef.current = pos;
              setHoveredProfilePos(pos); // probe dot marks the press point on the image right away
            }}
            onMouseMove={(s) => {
              const pos = clampPos(s?.activeLabel, xMax);
              // Mirror the pointer onto the image overlay (probe dot on each transect) — during a gradient
              // drag too, so the moving selection edge is visible on the physical line as it sweeps.
              setHoveredProfilePos(pos);
              if (dragStartRef.current != null && pos != null) setGradientRange([dragStartRef.current, pos]);
            }}
            onMouseUp={(s) => {
              if (dragStartRef.current == null) return;
              const start = dragStartRef.current;
              dragStartRef.current = null;
              const end = clampPos(s?.activeLabel) ?? start;
              // Too short a drag reads as a click → reset to the full-span default; otherwise commit the
              // ordered interval.
              if (Math.abs(end - start) < MIN_GRADIENT_SPAN) setGradientRange([0, 1]);
              else setGradientRange([Math.min(start, end), Math.max(start, end)]);
            }}
            onMouseLeave={() => {
              setHoveredProfilePos(null);
              dragStartRef.current = null; // end any in-progress drag; the last committed range stays
            }}
          >
            <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid} {...chrome.grid} />
            {/* Selection band for the gradient tool, drawn behind the curves. Skipped at the full-span
                default — a wash over the entire plot marks nothing; the band appears once a drag narrows
                the interval. */}
            {fits && !(fits.lo <= 0 && fits.hi >= 1) && (
              <ReferenceArea
                x1={fits.lo}
                x2={fits.hi}
                fill="rgba(19,124,124,0.12)"
                stroke="rgba(19,124,124,0.55)"
                strokeDasharray="3 3"
                ifOverflow="extendDomain"
              />
            )}
            <XAxis
              dataKey="pos"
              type="number"
              domain={[0, xMax]}
              allowDataOverflow
              // An angle is read in whole steps of 30° (45° once the axis passes a half turn), as on the app.
              ticks={angle ? angleTicks(xMax) : undefined}
              tickFormatter={(v: number) => (angle ? `${Math.round(v)}°` : radial ? v.toFixed(2) : v.toFixed(1))}
              {...chrome.axis}
            >
              <Label
                content={renderXAxisTitle(
                  angle
                    ? profiled.length === 0
                      ? 'Angle along thermoprotractor (A→B)'
                      : lines.length === 0
                        ? 'Angle round the ring (from its right, counter-clockwise)'
                        : 'Angle: along thermoprotractor (A→B), round a ring (from its right)'
                    : radial
                      ? 'Radius in thermoprotractor (center→arc)'
                      : profiled.length === 0
                        ? 'Position along thermoruler (A→B)'
                        : 'Position along the line (A→B)',
                  noLines ? undefined : frameLabel,
                  chrome.text,
                )}
              />
            </XAxis>
            <YAxis
              type="number"
              domain={yAxis ? yAxis.domain : ['auto', 'auto']}
              ticks={yAxis?.ticks}
              width={Y_AXIS_WIDTH}
              // (No pixel padding: the room above and below the curves is in the domain, niceTemperatureAxis.)
              tickFormatter={yTickFormatter(yAxis?.ticks)}
              {...chrome.axis}
            >
              <Label content={renderYAxisTitle(`T (${unit})`, chrome.text)} />
            </YAxis>
            <Tooltip content={<ProfileTooltip unit={unit} kind={kind} />} />
            {/* In the Charts panel the curves are named in the key above the grid (chartColorKey), with every
                other chart's. On the player there is no key, so the chart names them itself — when it has
                more than one: an entry stands out and fades with its curve, and hovers it (ChartLegend). */}
            {overlay.active && curves.length > 1 && (
              <Legend
                verticalAlign="top"
                height={24}
                content={(legend) => (
                  <ChartLegend
                    payload={legend.payload}
                    emphasized={
                      emphasis == null
                        ? null
                        : (key) => {
                            const curve = curves.find((c) => c.key === key);
                            return !!curve && curveEmphasized(emphasis, hoveredRing, curve.line.id, curve.hoverRing);
                          }
                    }
                    onEnter={(key, ev) => {
                      const curve = curves.find((c) => c.key === key);
                      seriesHover.enterRing(curve?.line.id, curve?.hoverRing ?? null, ev);
                    }}
                    onLeave={seriesHover.leave}
                  />
                )}
              />
            )}
            {/* Traces: every sampled frame's curve, faint, behind the current frame's (the app's playback
                Traces). Inert for the legend, the tooltip and hover; they fade with their line's emphasis. */}
            {traces &&
              sampled &&
              Array.from(sampled.frames.keys(), (k) =>
                curves.map((curve) => (
                  <Line
                    key={traceKey(k, curve.key)}
                    type="monotone"
                    dataKey={traceKey(k, curve.key)}
                    stroke={colorOf(curve.line)}
                    strokeWidth={1}
                    strokeDasharray={curve.dash}
                    strokeOpacity={
                      fading && !curveEmphasized(emphasis, hoveredRing, curve.line.id, curve.hoverRing) ? 0.06 : 0.3
                    }
                    dot={false}
                    activeDot={false}
                    legendType="none"
                    tooltipType="none"
                    isAnimationActive={false}
                  />
                )),
              )}
            {/* Each curve's hit band (chartEmphasis hitCurveProps): pointing at a curve, or within a few
                pixels of it, hovers its line. Under the visible curves. */}
            {curves.map((curve) => (
              <Line
                key={`hit_${curve.key}`}
                type="monotone"
                dataKey={curve.key}
                {...hitCurveProps(lineWidth)}
                {...seriesHover.on(curve.line.id, curve.hoverRing)}
              />
            ))}
            {curves.map((curve) => {
              const emphasized = curveEmphasized(emphasis, hoveredRing, curve.line.id, curve.hoverRing);
              const opacity = fading && !emphasized ? 0.2 : 1;
              // On T(ρ) a protractor's inner rings are marked on its curve, each at its radius: the reading
              // there is that ring's mean — its curve's on T(t), its curve's mean on T(θ).
              const ringDots = radial ? innerRingRadii(arcOf(curve.line)) : [];
              return (
                <Line
                  key={curve.key}
                  type="monotone"
                  dataKey={curve.key}
                  name={curve.name}
                  stroke={colorOf(curve.line)}
                  strokeWidth={emphasized ? lineWidth + 1 : lineWidth}
                  strokeDasharray={curve.dash}
                  strokeOpacity={opacity}
                  dot={
                    ringDots.length > 0
                      ? (dot: { cx?: number; cy?: number; index?: number; payload?: { pos?: number } }) =>
                          dot.cx != null && dot.cy != null && ringDots.includes(dot.payload?.pos ?? -1) ? (
                            <circle
                              key={`ring_${dot.index}`}
                              cx={dot.cx}
                              cy={dot.cy}
                              r={3.5}
                              fill="#fff"
                              stroke={colorOf(curve.line)}
                              strokeWidth={1.75}
                              opacity={opacity}
                            />
                          ) : (
                            <g key={`ring_${dot.index}`} />
                          )
                      : false
                  }
                  isAnimationActive={false}
                  {...seriesHover.on(curve.line.id, curve.hoverRing)}
                />
              );
            })}
            {/* The sensors' curves: each the temperature under its line (round its ring) as the sensor reads
                it, in the sensor's colour — the hit bands, then the curves. Named on the frame and in the key
                above the grid, not in a legend here. */}
            {profiled.map((p) => (
              <Line
                key={`hit_${p.key}`}
                type="monotone"
                dataKey={p.key}
                {...hitCurveProps(lineWidth)}
                {...sensorHover(p.sensor.id)}
              />
            ))}
            {profiled.map((p) => {
              const emphasized = !!sensorsEmphasized?.has(p.sensor.id);
              return (
                <Line
                  key={p.key}
                  type="monotone"
                  dataKey={p.key}
                  name={p.name}
                  stroke={p.color}
                  strokeWidth={emphasized ? lineWidth + 1 : lineWidth}
                  strokeOpacity={fading && !emphasized ? 0.2 : 1}
                  dot={false}
                  legendType="none"
                  isAnimationActive={false}
                  {...sensorHover(p.sensor.id)}
                />
              );
            })}
            {/* …and what each found on its curve (sensorProfiles.ts profileMarks): the levels it reads
                against thin and dashed, the find itself strong — a fitted line, the bar across a spot at
                half its height — and a point where it found one (hollow: the lesser of two). */}
            {profiled.flatMap((p, n) => {
              const emphasized = !!sensorsEmphasized?.has(p.sensor.id);
              const opacity = fading && !emphasized ? 0.2 : 1;
              return [
                ...sensorMarks[n].segments.map((s, i) => (
                  <ReferenceLine
                    key={`mark_${p.key}_s${i}`}
                    stroke={p.color}
                    strokeWidth={s.level ? 1.25 : 2.5}
                    strokeOpacity={opacity * (s.level ? 0.75 : 1)}
                    strokeDasharray={s.level ? '4 3' : found(n) === 'gradient' ? '7 4' : undefined}
                    ifOverflow="visible"
                    segment={[
                      { x: s.x1, y: s.y1 },
                      { x: s.x2, y: s.y2 },
                    ]}
                  />
                )),
                ...sensorMarks[n].dots.map((d, i) => (
                  <ReferenceDot
                    key={`mark_${p.key}_d${i}`}
                    x={d.x}
                    y={d.y}
                    r={4}
                    fill={d.hollow ? '#fff' : p.color}
                    stroke={d.hollow ? p.color : '#fff'}
                    strokeWidth={1.75}
                    fillOpacity={opacity}
                    strokeOpacity={opacity}
                    ifOverflow="visible"
                  />
                )),
              ];
            })}
            {/* Fitted regression line per transect over the selected interval, drawn on top of the curves. */}
            {fits &&
              lines.map((line) => {
                const fit = fits.perLine.get(line.id);
                if (!fit) return null;
                // Track the data curves: emphasize the selected / hovered transects' fits, fade the rest.
                const emphasized = emphasis?.has(line.id) ?? false;
                const faded = fading && !emphasized;
                return (
                  <ReferenceLine
                    key={`fit-${line.id}`}
                    stroke={colorOf(line)}
                    strokeWidth={emphasized ? 3.25 : 2.5}
                    strokeOpacity={faded ? 0.15 : 1}
                    strokeDasharray="7 4"
                    ifOverflow="extendDomain"
                    segment={[
                      { x: fits.lo, y: fit.slope * fits.lo + fit.intercept },
                      { x: fits.hi, y: fit.slope * fits.hi + fit.intercept },
                    ]}
                  />
                );
              })}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {gradientPanel}
    </div>
  );
};

export default ProfilePlot;
