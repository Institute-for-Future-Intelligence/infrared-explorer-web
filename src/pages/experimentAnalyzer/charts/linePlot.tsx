import {
  CartesianGrid,
  Customized,
  Label,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CHART_MARGIN, FPS, Y_AXIS_WIDTH, seriesColor } from '../../../utils/constants';
import useCommonStore, { DEFAULT_LINE_CHART_SETTINGS } from '../../../stores/common';
import {
  ExperimentGraphOption,
  LineChartSettings,
  LineplotData,
  ProfileLine,
  TemperatureUnit,
  Thermometer,
} from '../../../types';
import React, { useDeferredValue, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import { displayTemp, niceTemperatureAxis, temperatureSymbol } from '../../../utils/helpers';
import {
  clockAxisLabel,
  clockTickStepSec,
  clockTicksMs,
  elapsedAxisLabel,
  elapsedTicksSec,
  formatClockTick,
  formatTransportTime,
  isTimelapse,
  playerTimeAtCaptureMs,
  TransportClock,
} from '../../../utils/frameTime';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import {
  CurveFit,
  FIT_CHOICES,
  FitChoice,
  FitModel,
  fitCurve,
  fitMeanRate,
  fitNetChange,
  minFitPoints,
} from '../../../utils/curveFit';
import { formatDelta, referenceCsvRows, relativeToReference, steadyReference } from '../../../utils/referenceSeries';
import { arcOf, lineMeanC, lineMeanCount, pathOf } from '../../../utils/lineProfile';
import { shapeKey } from '../../../measure/core/probeShapes';
import ChartMenu from './chartMenu';
import ChartLegend from './chartLegend';
import { plottedOnTime, timeLineCurves } from './timeLineCurves';
import {
  curveEmphasized,
  hitCurveProps,
  useEmphasizedProfileLines,
  useEmphasizedThermometers,
  useHoveredRing,
  useSeriesHover,
} from './chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';
import { chartChrome, renderYAxisTitle, TOOLTIP_BG, yTickFormatter } from './chartLabels';
import ChartEmptyHint from './chartEmptyHint';
import FitCurves from './fitCurves';
import {
  SENSOR_SPECS,
  SensorChannel,
  VirtualSensor,
  loggedChannels,
  sensorChannels,
  sensorDecimals,
  shownValue,
} from '../../../measure/core/virtualSensors';
import {
  STRIP_Y_AXIS_WIDTH,
  calibrationOf,
  isFahrenheit,
  readingDash,
  readingKey,
  sensorLog,
  shownSeries,
  stripAxis,
  stripCurveId,
} from '../sensors/sensorReadings';
import SensorRows, { StripFits, StripTimeAxis } from '../sensors/sensorRows';
import { sensorLabel, useEmphasizedSensors, useSensorUi, useSensors } from '../sensors/sensorStore';

interface WrapperProps {
  expId: string;
  thermometersId: string[];
  thermalData: LineplotData;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  // This is the only chart in the Charts grid, so it has the panel to itself — room for the fit tool's
  // readout strip, as on the maximized chart — and no maximize button.
  alone?: boolean;
  // The frame on screen: what each reading of a virtual sensor is now, beside its key under the plot.
  buffer?: ArrayBuffer;
}

interface Props {
  expId: string;
  thermometers: Thermometer[];
  thermalData: LineplotData;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  unit: TemperatureUnit;
  alone: boolean;
  buffer?: ArrayBuffer;
}

// A reading of a virtual sensor that is a temperature: drawn with the thermometers, on the chart's own
// axis. Every other reading of a sensor is drawn in the sensor's own strip under the plot (SensorRows).
const onCommonAxis = (channel: SensorChannel) => channel.quantity === 'temp';

/** One temperature a virtual sensor reads, as a curve among the thermometers'. */
interface SensorCurve {
  sensor: VirtualSensor;
  channel: SensorChannel;
  // Its column in the rows.
  key: string;
  // "S2 T̄".
  name: string;
  color: string;
  dash?: string;
}

// The time axis that stands under the sensors' strips when there are any: the plot's own, moved to the
// foot of the chart, where it stays while the strips above it scroll.
const TIME_AXIS_HEIGHT = 52;
// …and the plot's margins then: no room under it for an axis title that is not there.
const FOOTLESS_MARGIN = { ...CHART_MARGIN, bottom: 4 };

// The whole-frame envelope, overlaid (dashed) on the per-thermometer lines when the menu toggle is on —
// so the merged T(t) plot can show each probe against the frame's hottest / mean / coldest pixel.
const FRAME_SERIES = [
  { key: 'frameMax', name: 'Max', color: '#d64545' },
  { key: 'frameMean', name: 'Mean', color: '#888888' },
  { key: 'frameMin', name: 'Min', color: '#3b6fd4' },
] as const;

// Stable empties, for the experiment with no line and the chart with its thermometers off.
const NO_LINES: ProfileLine[] = [];
const NO_THERMOMETERS: Thermometer[] = [];

interface SeriesPoint {
  name: string;
  color: string;
  value: number;
  // The value as its label writes it, when that isn't the plain one-decimal reading — a signed difference
  // from the reference thermometer ("-0.77").
  text?: string;
}

// Geometry for the readout labels.
const DOT_R = 3;
const LABEL_GAP = 7; // px between the dot and the text
const LABEL_MIN_GAP = 15; // min vertical gap between two labels before they get spread out
const CHAR_PX = 6.6; // rough width of one 12px label char, for the side-flip room check

interface ReadoutGeo {
  yScale: (v: number) => number;
  bandTop: number;
  bandBottom: number;
  plotLeft: number;
  plotRight: number;
}

/**
 * Lay out one vertical readout at pixel x `px`: a dot where each series crosses the vertical, plus a
 * decluttered "<name> <value> °C" label beside it. Labels flip to whichever side has room (or the side
 * forced by the caller, used to keep the hover column clear of the playhead), and never spill outside
 * the plot band — when they can't all fit at the min gap they're distributed evenly instead.
 */
const layoutReadout = (
  px: number,
  points: SeriesPoint[],
  unit: TemperatureUnit,
  geo: ReadoutGeo,
  forcedSide?: 'left' | 'right',
) => {
  const items = points
    .map((p) => ({
      color: p.color,
      label: `${p.name} ${p.text ?? p.value.toFixed(1)} ${temperatureSymbol(unit)}`,
      y0: geo.yScale(p.value),
    }))
    .filter((p) => p.y0 != null && !Number.isNaN(p.y0))
    .sort((a, b) => a.y0 - b.y0);
  if (!items.length) return null;

  const estWidth = Math.max(...items.map((p) => p.label.length)) * CHAR_PX + DOT_R + LABEL_GAP + 6;
  let placeLeft: boolean;
  if (forcedSide) {
    placeLeft = forcedSide === 'left';
  } else {
    const roomRight = geo.plotRight - px;
    placeLeft = roomRight < estWidth && px - geo.plotLeft > roomRight;
  }
  const dir = placeLeft ? -1 : 1;
  const textAnchor = placeLeft ? 'end' : 'start';
  const textX = px + dir * (DOT_R + LABEL_GAP);

  // Declutter vertically: pack down to the min gap, then keep the whole stack inside the band —
  // falling back to even distribution when the packed stack is genuinely taller than the band.
  const placed = items.map((p) => ({ ...p, y: p.y0 }));
  const usable = geo.bandBottom - geo.bandTop;
  for (let i = 1; i < placed.length; i++) {
    if (placed[i].y < placed[i - 1].y + LABEL_MIN_GAP) placed[i].y = placed[i - 1].y + LABEL_MIN_GAP;
  }
  const packedSpan = placed[placed.length - 1].y - placed[0].y;
  if (packedSpan > usable) {
    const eff = placed.length > 1 && usable > 0 ? usable / (placed.length - 1) : 0;
    placed.forEach((p, i) => (p.y = geo.bandTop + i * eff));
  } else {
    const overflow = placed[placed.length - 1].y - geo.bandBottom;
    if (overflow > 0) for (const p of placed) p.y -= overflow;
    const highest = Math.min(...placed.map((p) => p.y));
    if (highest < geo.bandTop) for (const p of placed) p.y += geo.bandTop - highest;
  }

  return { px, estWidth, placeLeft, dir, textAnchor, textX, placed };
};

type Readout = NonNullable<ReturnType<typeof layoutReadout>>;

const renderReadout = (r: Readout, keyPrefix: string) => (
  <g>
    {r.placed.map((p, i) => (
      <g key={`${keyPrefix}-${i}`}>
        <circle cx={r.px} cy={p.y0} r={DOT_R} fill={p.color} stroke="#fff" strokeWidth={1} />
        {Math.abs(p.y - p.y0) > 3 && (
          <line
            x1={r.px + r.dir * DOT_R}
            y1={p.y0}
            x2={r.textX - r.dir * 2}
            y2={p.y}
            stroke={p.color}
            strokeWidth={1}
            strokeOpacity={0.5}
          />
        )}
        <text
          x={r.textX}
          y={p.y}
          textAnchor={r.textAnchor}
          dominantBaseline="central"
          fontSize={12}
          fontWeight={600}
          fill={p.color}
          stroke="#fff"
          strokeWidth={3}
          paintOrder="stroke"
        >
          {p.label}
        </text>
      </g>
    ))}
  </g>
);

// The chip naming the hover column's time where it meets the axis: its height and side padding.
const AXIS_CHIP_H = 17;
const AXIS_CHIP_PAD = 5;

/**
 * The in-place readouts (replacing the tooltip box): an optional orange playback column, and the grey
 * mouse-hover column when present — its temperatures beside the dots, and its time in a chip on the axis
 * line where the column meets it (`hoverAxis`), over the tick labels, so the x of a readout is as plain
 * as its y. Rendered as one recharts `<Customized>` layer so both share the chart's x/y scales and can be
 * laid out jointly — when the hover column is close enough to collide with the playhead column it is
 * pushed to the opposite side (or dropped if there's no room). The `playhead`/`hover`/`hoverAxis`/
 * `onPlayer`/`unit` props are threaded in by the caller; the rest are injected by recharts.
 */
const ReadoutLabels = ({ xAxisMap, yAxisMap, offset, playhead, hover, hoverAxis, onPlayer, unit }: any) => {
  if (!xAxisMap || !yAxisMap || !offset) return null;
  const xScale = xAxisMap[Object.keys(xAxisMap)[0]]?.scale;
  const yScale = yAxisMap[Object.keys(yAxisMap)[0]]?.scale;
  if (!xScale || !yScale) return null;

  const geo: ReadoutGeo = {
    yScale,
    bandTop: offset.top + 8,
    bandBottom: offset.top + offset.height - 4,
    plotLeft: offset.left,
    plotRight: offset.left + offset.width,
  };

  const boxOf = (r: Readout): [number, number] => (r.placeLeft ? [r.px - r.estWidth, r.px] : [r.px, r.px + r.estWidth]);

  const pxP = playhead?.points?.length ? xScale(playhead.atX) : null;
  const pxH = hover?.points?.length ? xScale(hover.atX) : null;

  // The mouse-hover readout is primary: always drawn on its natural side, never hidden by the playhead.
  const H: Readout | null = pxH != null && !Number.isNaN(pxH) ? layoutReadout(pxH, hover.points, unit, geo) : null;

  // The playhead readout yields to the hover one. It keeps its natural side unless their label boxes
  // would overlap, in which case it moves to a side that clears the hover box (preferring the side
  // pointing away from it) — or drops, keeping just the orange line, when neither side is clear.
  let P: Readout | null = pxP != null && !Number.isNaN(pxP) ? layoutReadout(pxP, playhead.points, unit, geo) : null;
  if (P && H) {
    const pNat = P;
    const [pl, pr] = boxOf(pNat);
    const [hL, hR] = boxOf(H);
    if (pl < hR && hL < pr) {
      const eP = pNat.estWidth;
      const rightClear = pNat.px + eP <= geo.plotRight && (pNat.px + eP <= hL || pNat.px >= hR);
      const leftClear = pNat.px - eP >= geo.plotLeft && (pNat.px <= hL || pNat.px - eP >= hR);
      const order: ('left' | 'right')[] = pNat.px >= H.px ? ['right', 'left'] : ['left', 'right'];
      const side = order.find((s) => (s === 'right' ? rightClear : leftClear));
      P = side
        ? side === (pNat.placeLeft ? 'left' : 'right')
          ? pNat
          : layoutReadout(pNat.px, playhead.points, unit, geo, side)
        : null;
    }
  }

  // The hover column's time, centred on the column just under the axis line (where its tick label would
  // be) and kept inside the plot's width. White on the panel; on the player, white text on a dark chip.
  let axisChip: { x: number; y: number; w: number; label: string } | null = null;
  if (hoverAxis?.label) {
    const px = xScale(hoverAxis.atX);
    if (px != null && !Number.isNaN(px)) {
      const w = hoverAxis.label.length * CHAR_PX + 2 * AXIS_CHIP_PAD;
      const x = Math.min(Math.max(px, geo.plotLeft + w / 2), geo.plotRight - w / 2);
      axisChip = { x, y: offset.top + offset.height + 2, w, label: hoverAxis.label };
    }
  }

  if (!P && !H && !axisChip) return null;
  // Playhead underneath, hover on top — the mouse readout is the primary one.
  return (
    <g style={{ pointerEvents: 'none' }}>
      {P && renderReadout(P, 'ph')}
      {H && renderReadout(H, 'hv')}
      {axisChip && (
        <g>
          <rect
            x={axisChip.x - axisChip.w / 2}
            y={axisChip.y}
            width={axisChip.w}
            height={AXIS_CHIP_H}
            rx={3}
            fill={onPlayer ? 'rgba(0, 0, 0, 0.6)' : TOOLTIP_BG}
            stroke={onPlayer ? '#fff' : '#8c8c8c'}
            strokeWidth={1}
          />
          <text
            x={axisChip.x}
            y={axisChip.y + AXIS_CHIP_H / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={12}
            fontWeight={600}
            fill={onPlayer ? '#fff' : '#444'}
          >
            {axisChip.label}
          </text>
        </g>
      )}
    </g>
  );
};

// One series' fit over the selected window: its label/colour, the fit (null when it couldn't be fit), and how
// many finite points fell in the window (to explain a null as "too few points" vs "nothing to fit").
interface FitSeries {
  id: string;
  // The thermometer or line the series is read from — what a selection / hover on the frame names. (A
  // thermoprotractor's rings are several series of one line.)
  sensorId: string;
  // …and which of those rings, for a protractor with several (LineCurve.hoverRing); null otherwise.
  ring: number | null;
  name: string;
  color: string;
  fit: CurveFit | null;
  points: number;
}
// How a fitted quantity's numbers are written. A temperature's are in the chart's unit ("T∞ 23.4°C"); a
// sensor's other reading's in that reading's own ("x∞ 41.2 px", "+3.1 px/√min").
interface FitWriting {
  /** The unit a rate is written per time in ("°C", "px"; "" for a plain number). */
  unit: string;
  /** What the value it settles to is called. */
  asymptote: string;
  /** A value of the quantity, with its unit. */
  amount: (v: number) => string;
  /** A change of it, signed, with its unit. */
  change: (v: number) => string;
  /** Which way a single exponential goes, in a word. */
  toward: (direction: 'cooling' | 'heating') => string;
}
// A reading a sensor's own strip draws, fitted with the temperatures above it.
interface StripFit extends FitSeries {
  writing: FitWriting;
}
interface FitResult {
  lo: number; // window start (seconds) the curves + band span
  hi: number; // window end (seconds)
  perTherm: FitSeries[];
  // The sensors' readings that are not temperatures, each in its strip under the plot.
  perStrip: StripFit[];
}

// Adaptive time-constant formatting: τ can be sub-second or many minutes. Keep the primary read in seconds
// (the chart's x-unit), adding a minutes hint once seconds get hard to eyeball. With its standard error
// when the fit has one worth writing (a thousandth of τ or more): "62.0 ± 4.8 s".
const fmtSeconds = (s: number): string =>
  s < 1 ? `${Number(s.toPrecision(2))}` : s < 100 ? s.toFixed(1) : s.toFixed(0);
const fmtTau = (s: number, err?: number | null): string => {
  if (!Number.isFinite(s) || s <= 0) return '—';
  const pm = err != null && Number.isFinite(err) && err >= s * 1e-3 ? ` ± ${fmtSeconds(err)}` : '';
  return `${fmtSeconds(s)}${pm} s${s >= 600 ? ` (${(s / 60).toFixed(1)} min)` : ''}`;
};

// The time unit a window's rates are written in — per second on a short window, per minute on one of
// minutes to hours, per hour on a long time-lapse — so every row of the readout reads in one unit and
// none of them as "0.003 °C/s".
interface RateUnit {
  per: string;
  seconds: number;
}
const rateUnitFor = (windowSeconds: number): RateUnit =>
  windowSeconds < 180
    ? { per: 's', seconds: 1 }
    : windowSeconds < 3 * 3600
      ? { per: 'min', seconds: 60 }
      : { per: 'h', seconds: 3600 };
// A signed number to about three figures: "+0.19", "-12.4", "+0.004".
const fmtSigned = (v: number): string => formatDelta(v, Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 0.1 ? 2 : 3);
// (A reading with no unit — an emissivity — is written "per min".)
const fmtRate = (perSecond: number, ru: RateUnit, unitSym: string): string =>
  `${fmtSigned(perSecond * ru.seconds)} ${unitSym ? `${unitSym}/` : 'per '}${ru.per}`;

// What Auto writes beside a curve: the law it kept for it.
const MODEL_TAG: Record<FitModel, string> = {
  linear: 'linear',
  exp: 'exp',
  exp2: '2 exp',
  sqrt: '√t',
  smooth: 'trend',
};

// The model's law as the readout's heading writes it, in T or — with a reference — ΔT.
const fitFormula = (choice: FitChoice, y: string): string => {
  switch (choice) {
    case 'auto':
      return 'the simplest law each curve supports';
    case 'linear':
      return `${y} = ${y}₀ + r·t`;
    case 'exp':
      return `${y} = ${y}∞ + (${y}₀−${y}∞)·e^(−t/τ)`;
    case 'exp2':
      return `${y} = ${y}∞ + A₁·e^(−t/τ₁) + A₂·e^(−t/τ₂)`;
    case 'sqrt':
      return `${y} = ${y}₀ + c·√t, t counted from the window’s start`;
    case 'smooth':
      return 'no law assumed';
  }
};

// The id of the plot's clip for its fitted curves (charts/fitCurves; each strip under it has its own).
const FIT_CLIP_ID = 'tt-fit-clip';

const Wrapper = ({
  expId,
  thermometersId,
  thermalData,
  currFrameIndex,
  updateFrame,
  alone = false,
  buffer,
}: WrapperProps) => {
  const thermometerMap = useCommonStore((state) => state.thermometerMap);
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const thermometers = thermometersId.map((id) => thermometerMap.get(id)).filter((v) => v !== undefined);
  return (
    <LinePlot
      expId={expId}
      thermometers={thermometers}
      thermalData={thermalData}
      currFrameIndex={currFrameIndex}
      updateFrame={updateFrame}
      unit={temperatureUnit}
      alone={alone}
      buffer={buffer}
    />
  );
};

const LinePlot = React.memo(
  ({ expId, thermometers: allThermometers, thermalData, currFrameIndex, updateFrame, unit, alone, buffer }: Props) => {
    // Data index the mouse is currently over — drives the grey hover line + its live value labels.
    const [hoverIndex, setHoverIndex] = useState<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    // The thermometers selected on the frame (and the one hovered on the image or the colour key) stand
    // out; every other line dims. The selection keeps the highlight until it's cleared. Likewise the
    // thermorulers and thermoprotractors, while the chart plots them (`emphasis`, below).
    const thermometerEmphasis = useEmphasizedThermometers();
    const lineEmphasis = useEmphasizedProfileLines();
    // …and of a thermoprotractor with several rings, the one ring under the pointer: its curve alone.
    const hoveredRing = useHoveredRing();
    // The other way round: the pointer on a thermometer's curve hovers that thermometer, on the frame and
    // on every chart — and on a line's curve, that line.
    const seriesHover = useSeriesHover('thermometer');
    const lineHover = useSeriesHover('profileLine');

    // telelab-style chart display options, controlled from the chart menu. Stored on the experiment
    // (per-experiment, like graphsOptions), falling back to the defaults until first edited; the owner's
    // edits auto-save. Reading them here also survives the workspace unmounting the chart on a mode switch.
    const {
      lineWidth,
      symbolCount,
      symbolSize,
      horizontalGrid,
      verticalGrid,
      frameStats,
      referenceId = null,
      referenceZero: savedReferenceZero = false,
      referenceSteady = false,
      thermometers: showThermometers = true,
      rulers: showRulers = false,
      protractors: showProtractors = false,
    } = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.line ?? DEFAULT_LINE_CHART_SETTINGS);
    // Which sensors the chart plots — its Show menu's three ticks (user, 2026-12-07): the thermometers, as
    // it always has, the thermorulers and the thermoprotractors, each line sensor as its mean (LineCurve).
    // With the thermometers off nothing below knows of them: no curve, no fit, and no reference to subtract
    // (the saved one is back with them).
    const thermometers = showThermometers ? allThermometers : NO_THERMOMETERS;
    const allLines = useCommonStore((state) => state.experimentMap.get(expId)?.profileLines) ?? NO_LINES;
    const showLines = showRulers || showProtractors;
    // The lines of a kind that is ticked, each as its curve or curves (timeLineCurves).
    const plotted = (line: ProfileLine) => plottedOnTime(line, showRulers, showProtractors);
    const lineCurves = timeLineCurves(allLines, showRulers, showProtractors);
    // What those curves are read from and drawn as: where each line is, its shape (an arc's numbers and
    // rings, a folded ruler's points), its name and colour. The memos below recompute on a drag / add /
    // delete / rename, not on playback.
    const linesKey = showLines
      ? allLines
          .map((l, i) => {
            if (!plotted(l)) return null;
            const shape = shapeKey({
              x1: l.x1,
              y1: l.y1,
              x2: l.x2,
              y2: l.y2,
              arc: arcOf(l) ?? undefined,
              path: pathOf(l) ?? undefined,
            });
            return `${l.id}:${i}:${lineMeanCount(l)}:${l.name ?? ''}:${l.colorIndex ?? ''}:${l.x1},${l.y1},${l.x2},${l.y2},${shape.join(',')}`;
          })
          .filter((key) => key != null)
          .join('|')
      : '';
    // The virtual sensors on the frame (docs/instruments-architecture-plan.md §4.4): each has a row under
    // the plot — its name and a key for every reading it takes (SensorRows) — and, of the readings switched
    // on there, the temperatures are drawn here among the thermometers' (onCommonAxis), in the sensor's
    // colour, the rest in the sensor's own strip under its row. (A drag changes a sensor at every move; the
    // curves follow a beat behind, so the drag itself stays smooth.)
    const liveSensors = useSensors(expId);
    const sensors = useDeferredValue(liveSensors);
    const sensorCal = useMemo(() => calibrationOf(sensors), [sensors]);
    const sensorCurves: SensorCurve[] = sensors.flatMap((sensor, place) =>
      loggedChannels(sensor)
        .filter(onCommonAxis)
        .map((channel, n) => ({
          sensor,
          channel,
          key: `sensor_${sensor.id}_${channel.key}`,
          name: `${sensorLabel(sensor, place)} ${channel.label}`,
          color: seriesColor(sensor, place),
          dash: readingDash(n),
        })),
    );
    // What those curves are read from and drawn as (the rows are rebuilt when it changes, not on playback).
    const sensorsKey = sensorCurves
      .map((c) => `${c.key}:${c.name}:${c.color}:${readingKey(c.sensor, sensorCal)}`)
      .join('|');
    // The sensors that have a row under the plot, and how many strips those rows hold between them: one
    // for each unit a sensor's other readings are in.
    const sensorRowCount = sensors.filter((s) => SENSOR_SPECS[s.kind].channels.length > 0).length;
    const fahrenheit = isFahrenheit(unit);
    // The readings drawn in the sensors' own strips — every one switched on that is not a temperature —
    // as the fit tool needs them: named and coloured as SensorRows draws them, in the unit they are shown in.
    const stripCurves = sensors.flatMap((sensor, place) =>
      loggedChannels(sensor)
        .filter((c) => !onCommonAxis(c))
        .map((channel) => ({
          id: stripCurveId(sensor, channel),
          sensor,
          channel,
          name: `${sensorLabel(sensor, place)} ${channel.label}`,
          color: seriesColor(sensor, place),
          unit: shownValue(channel.quantity, 0, sensorCal, fahrenheit).unit,
        })),
    );
    const stripsKey = stripCurves
      .map((c) => `${c.id}:${c.name}:${c.color}:${c.unit}:${readingKey(c.sensor, sensorCal)}`)
      .join('|');
    const stripCount = new Set(stripCurves.map((c) => `${c.sensor.id}|${stripAxis(c.channel, c.unit)}`)).size;
    const sensorEmphasis = useEmphasizedSensors();
    const hoverSensor = useSensorUi((s) => s.hover);
    const sensorHover = (id: string) => ({
      onMouseEnter: () => hoverSensor(id),
      onMouseLeave: () => hoverSensor(null),
    });
    // The sensors to draw emphasized, of those the chart plots: a line hovered on the frame must not fade a
    // chart it has no curve on — one with no line on it, or with only the other kind of line.
    const emphasis = useMemo(() => {
      const ids = [
        ...(showThermometers && thermometerEmphasis ? thermometerEmphasis : []),
        ...(lineEmphasis ? lineCurves.filter((c) => lineEmphasis.has(c.line.id)).map((c) => c.line.id) : []),
        ...(sensorEmphasis ? sensorCurves.filter((c) => sensorEmphasis.has(c.sensor.id)).map((c) => c.sensor.id) : []),
      ];
      return ids.length ? new Set(ids) : null;
      // (lineCurves and sensorCurves are rebuilt every render; their keys say when they have changed.)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showThermometers, thermometerEmphasis, lineEmphasis, linesKey, sensorEmphasis, sensorsKey]);
    const setLine = useCommonStore((state) => state.setLineChartSetting);
    const patch = (p: Partial<LineChartSettings>) => setLine(expId, p);
    // The control bar's clock — a time-lapse's axis counts in it (below).
    const transportClock = useCommonStore((state) => state.transportClock);
    const lapse = useCommonStore((state) => {
      const exp = state.experimentMap.get(expId);
      return exp != null && isTimelapse(exp);
    });
    const overlay = useChartOverlay(expId, ExperimentGraphOption.time);
    // Maximize / restore this chart to fill the Charts panel, or the frame on the player (session-only).
    const { maximized, toggle: toggleMaximize } = useChartMaximize(ExperimentGraphOption.time, overlay.active, alone);
    const close = useChartClose(expId, ExperimentGraphOption.time);
    const chrome = chartChrome(overlay.active);
    const setLineWidth = (v: number) => patch({ lineWidth: v });
    const setSymbolCount = (v: number) => patch({ symbolCount: v });
    const setSymbolSize = (v: number) => patch({ symbolSize: v });
    const setHorizontalGrid = (v: boolean) => patch({ horizontalGrid: v });
    const setVerticalGrid = (v: boolean) => patch({ verticalGrid: v });
    const setFrameStats = (v: boolean) => patch({ frameStats: v });

    // The reference (control) thermometer: while one is chosen the chart plots every series as its
    // difference from that probe at the same instant, which takes out what all the probes share — the
    // camera's calibration drift above all (utils/referenceSeries). Resolved against the thermometers
    // actually here, so a saved id whose thermometer is gone simply reads as no reference. `relative` is
    // the mode switch everything below reads: the rows, the axis, the readouts, the fit and the CSV.
    // With the reference held steady (`steady`) the same drift is taken out but the chart stays in
    // temperatures — the reference a flat line at its mean, the rest as they'd read had it not moved; what
    // is written as a difference (a sign, a ΔT) is so only while the chart plots differences (`delta`).
    const referenceIndex = referenceId ? thermometers.findIndex((t) => t.id === referenceId) : -1;
    const relative = referenceIndex >= 0;
    const steady = relative && referenceSteady;
    const delta = relative && !steady;
    // Zeroing at the start is of the differences: there is nothing to zero while the chart has none.
    const referenceZero = savedReferenceZero && !steady;
    const referenceKey = `T${referenceIndex + 1}`;
    const referenceName = relative ? thermometers[referenceIndex].name?.trim() || referenceKey : '';
    // Every series the rows carry, by its row key: the thermometers, the line sensors' means, then the
    // frame envelope when it's on.
    const seriesKeys = [
      ...thermometers.map((_, i) => `T${i + 1}`),
      ...lineCurves.map((c) => c.key),
      ...sensorCurves.map((c) => c.key),
      ...(frameStats ? FRAME_SERIES.map((s) => s.key as string) : []),
    ];
    // A reading in the readouts and the fit strip: a signed two-decimal difference while a reference is on
    // (the effects it exists to show are tenths of a degree), else the plain value.
    const fmtValue = (v: number, digits = 1) => (delta ? formatDelta(v) : v.toFixed(digits));

    // Curve-fit tool: drag-select a time window and fit each series over it with the model chosen in the
    // fit menu (utils/curveFit — Auto, a line, one or two exponentials, √t, a smooth trend). Mode + window
    // are transient store state (cleared on leave), mirroring the T(r) gradient tool; the model is kept.
    // Arming it just draws the fitted curves, wherever the chart is; the numbers need room, so their strip
    // shows only on the maximized chart or the grid's only chart — never in a shared grid cell or on the
    // player.
    const fitMode = useCommonStore((state) => state.timeFitMode);
    const setFitMode = useCommonStore((state) => state.setTimeFitMode);
    const fitModel = useCommonStore((state) => state.timeFitModel);
    const setFitModel = useCommonStore((state) => state.setTimeFitModel);
    const fitRange = useCommonStore((state) => state.timeFitRange);
    const setFitRange = useCommonStore((state) => state.setTimeFitRange);
    const showFitDetails = !overlay.active && (maximized || alone);
    // Time (seconds) where the current drag-select started; a ref so a drag doesn't re-render. Null = not dragging.
    const fitDragStartRef = useRef<number | null>(null);

    // The sampled rows as measured ({ time, T1…Tn, frame envelope }, display unit) — what `data`, the rows
    // the chart draws, is built from (below): the same rows, or their differences from the reference.
    // Built during render, keyed on what a series is read from — where each probe sits and what it averages
    // over — not in an effect after it: the chart is redrawn once per change, in the same paint as the probe,
    // which is what lets it follow a thermometer being dragged. (A playback frame changes none of these, so
    // it no longer rebuilds the rows.)
    const positionsKey = thermometers
      .map((t) => `${t.id}:${t.x},${t.y},${t.measuringAreaType},${t.measuringAreaWidth},${t.measuringAreaHeight}`)
      .join('|');
    const rawData = useMemo(() => {
      const data: any = [];
      const sensorSeries = sensorCurves.map(
        (curve) => sensorLog(curve.sensor, thermalData, sensorCal).series[curve.channel.key],
      );
      thermalData.arrayBuffer.forEach((arrayBuffer, index) => {
        // A camera-timed recording's samples are unevenly spaced: its clock places each one (to the
        // hundredth — its frames are ~0.12 s apart, and two must not round onto one instant).
        const frameData = {
          time: thermalData.timeOf
            ? Number(thermalData.timeOf(index * thermalData.step).toFixed(2))
            : Number((index * thermalData.step * thermalData.secondPerFrame).toFixed(1)),
        } as any;
        thermometers.forEach((thermometer, index) => {
          frameData[`T${index + 1}`] = displayTemp(getThermometerValue(arrayBuffer, thermometer), unit);
        });
        // The line sensors' means for this frame. A mean with no reading under it (a line off a truncated
        // frame) is a gap (null), like the envelope's below; the decode is cached.
        if (lineCurves.length > 0) {
          try {
            const frame = getDecodedFrame(arrayBuffer);
            for (const curve of lineCurves) {
              const mean = lineMeanC(frame.temps, frame.width, frame.height, curve.line, curve.ring);
              frameData[curve.key] = Number.isFinite(mean) ? displayTemp(mean, unit) : null;
            }
          } catch {
            for (const curve of lineCurves) frameData[curve.key] = null;
          }
        }
        // The virtual sensors' temperatures at this frame, off each sensor's log (worked out once for
        // every chart that reads it, sensorReadings sensorLog); no reading is a gap.
        sensorCurves.forEach((curve, n) => {
          const v = sensorSeries[n]?.[index];
          frameData[curve.key] = Number.isFinite(v) ? displayTemp(v as number, unit) : null;
        });
        // Whole-frame envelope (max/mean/min), built only when the toggle is on so the frame keys — and
        // thus the Y-axis domain — carry only what's actually drawn. A truncated frame drops to a gap
        // (null) so the -273.15 sentinel never plots. The decode is cached, so this is cheap.
        if (frameStats) {
          try {
            const { min, max, mean, complete } = getDecodedFrame(arrayBuffer);
            frameData.frameMax = complete ? displayTemp(max, unit) : null;
            frameData.frameMean = complete ? displayTemp(mean, unit) : null;
            frameData.frameMin = complete ? displayTemp(min, unit) : null;
          } catch {
            frameData.frameMax = frameData.frameMean = frameData.frameMin = null;
          }
        }
        data.push(frameData);
      });
      return data;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [positionsKey, linesKey, sensorsKey, thermalData, unit, frameStats]);

    // The rows the chart draws: the measured ones, or — with a reference thermometer — each series as its
    // difference from the reference at the same row (the reference itself a flat 0), zeroed at the first
    // sample when that option is on; or, with the reference held steady, each series less the reference's
    // departure from its own mean (the reference a flat line at that mean). The frame envelope goes through
    // the same subtraction, so it stays comparable with the probes. Everything downstream (the axis range,
    // the readouts, the fit) reads these.
    const seriesSig = seriesKeys.join('|');
    const data = useMemo(
      () =>
        !rawData || !relative
          ? rawData
          : steady
            ? steadyReference(rawData, seriesKeys, referenceKey)
            : relativeToReference(rawData, seriesKeys, referenceKey, referenceZero),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [rawData, relative, steady, referenceKey, referenceZero, seriesSig],
    );

    // The data row at (or just before) the current frame time — positions the orange playhead line.
    let refIndex = 0;
    if (data?.length) {
      const playheadTime = thermalData.timeOf
        ? thermalData.timeOf(currFrameIndex)
        : currFrameIndex * thermalData.secondPerFrame;
      const idx = data.findIndex((d: any) => playheadTime < d.time);
      refIndex = idx === -1 ? data.length - 1 : Math.max(0, idx - 1);
    }
    const refRow = data?.length ? data[refIndex] : null;
    const refX = refRow ? refRow.time : 0;

    // One label per drawn series (thermometer lines then the frame envelope), carrying its name +
    // colour + value in a given row — the per-series points for the hover readout.
    const pointsForRow = (row: any): SeriesPoint[] => {
      const out: SeriesPoint[] = [];
      if (!row) return out;
      // A difference is written signed, to two decimals (fmtValue); a reading keeps the plain label.
      const text = (v: number) => (delta ? fmtValue(v) : undefined);
      thermometers.forEach((t, i) => {
        // The reference is 0 by construction: its dashed zero line says so, a "0.00" label would only crowd.
        // (Held steady it is a temperature — the level it is held at — and is labelled like the rest.)
        if (delta && i === referenceIndex) return;
        const v = row[`T${i + 1}`];
        if (typeof v === 'number' && Number.isFinite(v)) {
          out.push({
            name: t.name?.trim() || `T${i + 1}`,
            color: seriesColor(t, i),
            value: v,
            text: text(v),
          });
        }
      });
      lineCurves.forEach((curve) => {
        const v = row[curve.key];
        if (typeof v === 'number' && Number.isFinite(v)) {
          out.push({ name: curve.name, color: curve.color, value: v, text: text(v) });
        }
      });
      sensorCurves.forEach((curve) => {
        const v = row[curve.key];
        if (typeof v === 'number' && Number.isFinite(v)) {
          out.push({ name: curve.name, color: curve.color, value: v, text: text(v) });
        }
      });
      if (frameStats) {
        FRAME_SERIES.forEach((s) => {
          const v = row[s.key];
          if (typeof v === 'number' && Number.isFinite(v)) {
            out.push({ name: s.name, color: s.color, value: v, text: text(v) });
          }
        });
      }
      return out;
    };
    // The row the mouse is over — its own grey vertical line + live value labels.
    const hoverRow = hoverIndex != null && data?.length ? data[hoverIndex] : null;
    const hoverX = hoverRow ? hoverRow.time : null;
    const hoverPoints = pointsForRow(hoverRow);

    // The rows' `time` stays in recording seconds (the playhead, click-to-seek, the fit window and the CSV
    // all read it); only the ticks and the axis title are written in the clock the axis counts in.
    const maxTime = data?.length ? data[data.length - 1].time : 0;
    const spf = thermalData.secondPerFrame;

    // An ordinary recording's axis: evenly-spaced, round-numbered ticks in seconds (~9 intervals), exactly
    // as it always was — its one clock counts the same. (A time-lapse's axis is built below.)
    const niceStep = (() => {
      const raw = maxTime / 9 || 1;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const norm = raw / mag;
      const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
      return step * mag;
    })();
    const xTicks: number[] = [];
    for (let t = 0; t <= maxTime + 1e-9; t += niceStep) xTicks.push(Number(t.toFixed(2)));

    // A time-lapse's axis counts in the control bar's clock (the store's transportClock; real time until
    // the viewer turns it), resolved as the bar resolves it — a time of day reads as real time on a take
    // whose start is unknown — and writes its ticks as the bar's readout writes them, so a tick and the readout
    // agree to the letter (docs/time-lapse-experiments.md):
    //  · recording — the take's real elapsed time: round steps (15 min, 30 min, 1 h …), `mm:ss` / `h:mm:ss`;
    //  · film — the film's own time (frames at FPS, the take sped up): round film-second steps, `mm:ss`;
    //  · capture — the time of day: ticks at round wall-clock times (14:00, 14:15, …) in the viewer's time
    //    zone, titled with the date, each placed where its instant falls between the two frames around it
    //    (utils/frameTime playerTimeAtCaptureMs): proportionally inside a pause's or a clip cut's gap,
    //    where the drawn line crosses it.
    // Every tick is a recording second carrying its label; `chip` writes the hover column's instant on the
    // same clock. Keyed on the sampled range, so a playback frame doesn't rebuild it. Null on an ordinary
    // recording.
    const clock: TransportClock = !lapse
      ? 'film'
      : transportClock === 'capture' && !thermalData.captureTimeOf
        ? 'recording'
        : transportClock;
    const captureTimeOf = clock === 'capture' ? thermalData.captureTimeOf : undefined;
    const lapseAxis = useMemo(() => {
      if (!lapse || !(maxTime > 0)) return null;
      const ticks: number[] = [];
      const labels = new Map<number, string>();
      const add = (sec: number, label: string) => {
        const x = Number(sec.toFixed(2));
        if (labels.has(x)) return;
        ticks.push(x);
        labels.set(x, label);
      };
      if (captureTimeOf) {
        const lastIndex = Math.round(maxTime / spf);
        const startMs = captureTimeOf(0);
        const endMs = captureTimeOf(lastIndex);
        if (startMs != null && endMs != null && endMs > startMs) {
          const stepSec = clockTickStepSec((endMs - startMs) / 1000);
          for (const ms of clockTicksMs(startMs, endMs, stepSec)) {
            const t = playerTimeAtCaptureMs(captureTimeOf, lastIndex, spf, ms);
            if (t != null) add(t, formatClockTick(ms, stepSec));
          }
          const chip = (sec: number) => {
            const ms = captureTimeOf(Math.round(sec / spf));
            return ms != null ? dayjs(ms).format('HH:mm:ss') : null;
          };
          return { ticks, labels, label: clockAxisLabel(startMs, endMs), chip };
        }
      }
      // Seconds of the axis's clock per recording second: the film runs interval × FPS times as fast.
      const elapsed = clock === 'film' ? 'film' : 'recording';
      const perSec = elapsed === 'film' ? 1 / (spf * FPS) : 1;
      const span = maxTime * perSec;
      for (const t of elapsedTicksSec(span, clockTickStepSec(span))) add(t / perSec, formatTransportTime(t));
      const chip = (sec: number) => formatTransportTime(sec * perSec);
      return { ticks, labels, label: elapsedAxisLabel(elapsed, span), chip };
    }, [lapse, clock, captureTimeOf, maxTime, spf]);
    const xAxisTicks = lapseAxis ? lapseAxis.ticks : xTicks;
    const xAxisLabel = lapseAxis ? lapseAxis.label : 'Time (Second)';
    // An ordinary recording's seconds print as they always did; a time-lapse's ticks carry their labels.
    const xTickFormatter = lapseAxis ? (v: number) => lapseAxis.labels.get(v) ?? '' : undefined;
    // What the hover column's chip on the axis says: the hovered instant on the axis's clock ("45:10",
    // "14:15:30"), or an ordinary recording's seconds ("12.4 s").
    const hoverAxisLabel =
      hoverX == null ? null : lapseAxis ? lapseAxis.chip(hoverX) : `${Number(hoverX.toFixed(2))} s`;
    // The sensors' strips stand on the same axis: its range, its ticks and its clock, a point of theirs at
    // every sampled frame's instant as the rows here write it. While there is a strip the axis itself is
    // drawn once, at the foot of the chart under the last of them (timeAxisFoot), not under the plot.
    const sampleInstants = useMemo(() => (rawData as { time: number }[]).map((row) => row.time), [rawData]);
    const xTicksKey = xAxisTicks.join(',');
    const stripTimeAxis: StripTimeAxis = useMemo(
      () => ({
        max: maxTime,
        times: sampleInstants,
        ticks: xAxisTicks,
        tickFormatter: lapseAxis ? (v: number) => lapseAxis.labels.get(v) ?? '' : undefined,
        label: (t: number) => (lapseAxis ? (lapseAxis.chip(t) ?? '') : `${Number(t.toFixed(2))} s`),
      }),
      // (xAxisTicks is rebuilt every render; its key says when it has changed.)
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [maxTime, sampleInstants, lapseAxis, xTicksKey],
    );
    const axisAtFoot = stripCount > 0;
    // The hover is one over the plot and the strips: recharts carries it between charts of one syncId.
    const syncId = sensorRowCount > 0 ? `time-${expId}` : undefined;

    // Round, evenly-spaced temperature ticks around the actual readings, which fill the middle 80% of the
    // plot instead of floating in a fixed band. Scan every drawn series (T1…Tn, plus the frame envelope when
    // it's on); null gaps from truncated frames are skipped. Matches the T(x)/T(y)/T(r) charts.
    let yMin = Infinity;
    let yMax = -Infinity;
    if (data) {
      for (const row of data) {
        for (const key in row) {
          if (key === 'time') continue;
          const v = row[key];
          if (typeof v === 'number' && Number.isFinite(v)) {
            if (v < yMin) yMin = v;
            if (v > yMax) yMax = v;
          }
        }
      }
    }
    const yAxis = niceTemperatureAxis(yMin, yMax);
    // The axis says what it measures: a reading, or — with a reference — a difference and from which
    // probe, so a saved image of the chart can't be mistaken for absolute temperatures. (A long name is
    // cut short: the title shares its row with the corner buttons.)
    const shortReferenceName = referenceName.length > 16 ? `${referenceName.slice(0, 15)}…` : referenceName;
    const yAxisTitle = steady
      ? `T, ${shortReferenceName} held steady (${temperatureSymbol(unit)})`
      : relative
        ? `ΔT vs ${shortReferenceName}${referenceZero ? ', zeroed at start' : ''} (${temperatureSymbol(unit)})`
        : `T (${temperatureSymbol(unit)})`;

    // Show roughly `symbolCount` evenly-spaced symbols along each line (0 = no symbols).
    const dotInterval = symbolCount > 0 && data?.length ? Math.max(1, Math.round(data.length / symbolCount)) : 0;
    const renderDot = (color: string, opacity: number) => (props: any) => {
      const { cx, cy, index } = props;
      if (!dotInterval || index % dotInterval !== 0 || cx == null || cy == null) return <g key={`dot-${index}`} />;
      return <circle key={`dot-${index}`} cx={cx} cy={cy} r={symbolSize} fill={color} opacity={opacity} />;
    };

    // Clamp a recharts activeLabel (the time under the cursor) into [0, maxTime], or null off the plot area.
    const clampTime = (raw: unknown): number | null => {
      const t = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(t) ? Math.min(maxTime, Math.max(0, t)) : null;
    };

    // Each series' fit over the selected window (whole clip when nothing is dragged), with the chosen model.
    // Keyed on the sampled series + window + model + thermometer set, so it recomputes on a drag / add /
    // delete — not on every playback frame (the fit is over the window, not the current frame). Reads the
    // already-built `data` rows, whose temperatures are in the display unit, so a τ comes out in seconds, a
    // rate in shown degrees per second and an asymptote in the shown unit.
    const thermoKey = thermometers.map((t, i) => `${t.id}:${t.name ?? ''}:${i}`).join('|');
    const fits: FitResult | null = useMemo(() => {
      if (!fitMode || !data?.length) return null;
      if (thermometers.length + lineCurves.length + sensorCurves.length + stripCurves.length === 0) return null;
      const fullHi = data[data.length - 1].time;
      const lo = fitRange ? Math.min(fitRange[0], fitRange[1]) : 0;
      const hi = fitRange ? Math.max(fitRange[0], fitRange[1]) : fullHi;
      const inRange = data.filter((r: any) => r.time >= lo - 1e-9 && r.time <= hi + 1e-9);
      // With a reference thermometer the rows are differences from it, so each fit is of a probe's ΔT — the
      // curve the drift used to bury — and its asymptote is the ΔT it settles to. The reference itself is a
      // flat 0 with nothing to fit, so it's left out (as it is held steady: a flat line at its mean).
      const pointsOf = (key: string) =>
        inRange
          .map((r: any) => ({ t: r.time as number, T: r[key] as number }))
          .filter((p: { t: number; T: number }) => typeof p.T === 'number' && Number.isFinite(p.T));
      const perTherm: FitSeries[] = thermometers.flatMap((t, i) => {
        if (i === referenceIndex) return [];
        const pts = pointsOf(`T${i + 1}`);
        return [
          {
            id: t.id,
            sensorId: t.id,
            ring: null,
            name: t.name?.trim() || `T${i + 1}`,
            color: seriesColor(t, i),
            fit: fitCurve(pts, fitModel),
            points: pts.length,
          },
        ];
      });
      // A line sensor's mean changes like a reading: each of its curves is fitted the same way.
      const perLine: FitSeries[] = lineCurves.map((curve) => {
        const pts = pointsOf(curve.key);
        return {
          id: curve.key,
          sensorId: curve.line.id,
          ring: curve.hoverRing,
          name: curve.name,
          color: curve.color,
          fit: fitCurve(pts, fitModel),
          points: pts.length,
        };
      });
      // …and so is a temperature a virtual sensor reads.
      const perSensor: FitSeries[] = sensorCurves.map((curve) => {
        const pts = pointsOf(curve.key);
        return {
          id: curve.key,
          sensorId: curve.sensor.id,
          ring: null,
          name: curve.name,
          color: curve.color,
          fit: fitCurve(pts, fitModel),
          points: pts.length,
        };
      });
      // …and every other reading of one, in its own strip and its own unit, over the same window with the
      // same law: where a front stands against √t, an area against time. (Never a difference from the
      // reference thermometer: a strip's reading is not a temperature.)
      const perStrip: StripFit[] = stripCurves.map((curve) => {
        const series = shownSeries(curve.sensor, curve.channel, thermalData, sensorCal, fahrenheit);
        const pts = (data as { time: number }[]).flatMap((r, i) => {
          const v = series[i];
          return v != null && r.time >= lo - 1e-9 && r.time <= hi + 1e-9 ? [{ t: r.time, T: v }] : [];
        });
        const { quantity, label } = curve.channel;
        const withUnit = (text: string) => (curve.unit ? `${text} ${curve.unit}` : text);
        return {
          id: curve.id,
          sensorId: curve.sensor.id,
          ring: null,
          name: curve.name,
          color: curve.color,
          fit: fitCurve(pts, fitModel),
          points: pts.length,
          writing: {
            unit: curve.unit,
            asymptote: `${label}∞`,
            amount: (v) => withUnit(v.toFixed(sensorDecimals(quantity, v))),
            change: (v) => withUnit(fmtSigned(v)),
            toward: (direction) => (direction === 'heating' ? 'rising' : 'falling'),
          },
        };
      });
      return { lo, hi, perTherm: [...perTherm, ...perLine, ...perSensor], perStrip };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, fitMode, fitModel, fitRange, thermoKey, linesKey, sensorsKey, stripsKey, referenceIndex]);

    // The CSV's rows. A line sensor's column is headed by its name ("R1", "P2 67%"), not by its row key —
    // its difference column too ("P2 67% - T1"); a name two columns would share is numbered.
    const csvRows = (): Record<string, unknown>[] => {
      const rows: Record<string, unknown>[] = relative
        ? referenceCsvRows(rawData, data, seriesKeys, referenceKey, referenceZero, steady)
        : data;
      const measuring = sensors.filter((s) => SENSOR_SPECS[s.kind].channels.length > 0);
      if (lineCurves.length === 0 && measuring.length === 0) return rows;
      const named = [...lineCurves, ...sensorCurves];
      const taken = new Set<string>(['time', ...seriesKeys.filter((k) => !named.some((c) => c.key === k))]);
      const headers = new Map<string, string>();
      for (const curve of named) {
        let header = curve.name;
        for (let n = 2; taken.has(header); n++) header = `${curve.name} (${n})`;
        taken.add(header);
        headers.set(curve.key, header);
      }
      // A sensor's temperature as measured has its column among the sensor's own (below): of a curve of
      // one, only what the chart made of it (its difference from the reference) is kept here.
      const sensorKeys = new Set(sensorCurves.map((c) => c.key));
      const headerOf = (column: string) => {
        for (const [key, header] of headers) {
          if (column === key) return header;
          if (column.startsWith(`${key} - `)) return header + column.slice(key.length);
        }
        return column;
      };
      // Every reading of every virtual sensor at every sampled frame, drawn or not: the table is the whole
      // log ("S1 Area sensor: T̄ (°C)").
      const columns = measuring.flatMap((sensor) => {
        const log = sensorLog(sensor, thermalData, sensorCal);
        const label = sensorLabel(sensor, sensors.indexOf(sensor));
        return sensorChannels(sensor).map((channel) => {
          const shownUnit = shownValue(channel.quantity, 0, sensorCal, fahrenheit).unit;
          return {
            head: `${label} ${SENSOR_SPECS[sensor.kind].name}: ${channel.label}${shownUnit ? ` (${shownUnit})` : ''}`,
            at: (i: number) => {
              const v = log.series[channel.key]?.[i];
              return Number.isFinite(v)
                ? Number(shownValue(channel.quantity, v, sensorCal, fahrenheit).value.toFixed(4))
                : '';
            },
          };
        });
      });
      return rows.map((row, i) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) if (!sensorKeys.has(k)) out[headerOf(k)] = v;
        for (const column of columns) out[column.head] = column.at(i);
        return out;
      });
    };

    const unitSym = temperatureSymbol(unit);
    // One fit's numbers, as the readout strip writes them. What a law's numbers are differs by law — a rate,
    // a time constant and an asymptote, two of each, a √t coefficient, a trend's net change — and a number
    // the window does not pin down is not written at all: an exponential whose τ is undetermined (`weak`)
    // reads as the mean rate it does show, and the slow half of two exponentials that is only a drift
    // (`slowUnresolved`) as that drift's rate. R² closes every row.
    // (A temperature's, as the plot's own axis writes them; a strip's reading brings its own, StripFit.)
    const temperatureWriting: FitWriting = {
      unit: unitSym,
      asymptote: delta ? 'ΔT∞' : 'T∞',
      amount: (v) => `${fmtValue(v)}${unitSym}`,
      change: (v) => `${fmtSigned(v)}${unitSym}`,
      toward: (direction) => (direction === 'heating' ? 'heat' : 'cool'),
    };
    const fitNumbers = (fit: CurveFit, ru: RateUnit, w: FitWriting = temperatureWriting): React.ReactNode => {
      const primary: React.CSSProperties = { fontVariantNumeric: 'tabular-nums', fontWeight: 600 };
      const secondary: React.CSSProperties = { color: '#555', fontVariantNumeric: 'tabular-nums' };
      const muted: React.CSSProperties = { color: '#888', fontSize: 11 };
      const asymptote = (v: number) => <span style={secondary}>{`${w.asymptote} ${w.amount(v)}`}</span>;
      const approxRate = (note: string) => (
        <>
          <span style={primary}>{`≈ ${fmtRate(fitMeanRate(fit), ru, w.unit)}`}</span>
          <span style={muted}>{note}</span>
        </>
      );
      switch (fit.model) {
        case 'linear':
          return <span style={primary}>{fmtRate(fit.rate, ru, w.unit)}</span>;
        case 'exp':
          return fit.weak ? (
            approxRate('time constant not determined in this window')
          ) : (
            <>
              <span style={primary}>{`τ ${fmtTau(fit.tau, fit.tauErr)}`}</span>
              {asymptote(fit.tInf)}
              <span style={muted}>{w.toward(fit.direction)}</span>
            </>
          );
        case 'exp2':
          if (fit.weak) return approxRate('two time constants not determined in this window');
          return fit.slowUnresolved ? (
            <>
              <span style={primary}>{`τ ${fmtTau(fit.fast.tau, fit.fast.tauErr)}`}</span>
              <span style={secondary}>{`then ${fmtRate(fit.slowRate, ru, w.unit)}`}</span>
            </>
          ) : (
            <>
              <span style={primary}>{`τ₁ ${fmtTau(fit.fast.tau, fit.fast.tauErr)}`}</span>
              <span style={primary}>{`τ₂ ${fmtTau(fit.slow.tau, fit.slow.tauErr)}`}</span>
              {asymptote(fit.tInf)}
            </>
          );
        case 'sqrt':
          return (
            <span
              style={primary}
            >{`${fmtSigned(fit.coef * Math.sqrt(ru.seconds))} ${w.unit ? `${w.unit}/` : 'per '}√${ru.per}`}</span>
          );
        case 'smooth':
          return (
            <>
              <span style={primary}>{`net ${w.change(fitNetChange(fit))}`}</span>
              <span style={secondary}>{`mean ${fmtRate(fitMeanRate(fit), ru, w.unit)}`}</span>
            </>
          );
      }
    };
    // Fit readout — a strip BELOW the plot (like the T(r) gradient panel), so it never covers the curves; the
    // plot shrinks to make room. One entry per series: its numbers (fitNumbers) and R², and under Auto the
    // law that was kept for it. Part of the chart-container, so it's included in the PNG export. Only while
    // the tool is armed and the chart has the room (showFitDetails); elsewhere the fit shows as its curves
    // alone.
    const fitPanel =
      fitMode && showFitDetails ? (
        <div
          className="time-fit-readout"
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
            <span style={{ fontWeight: 700 }}>
              {`Curve fit · ${FIT_CHOICES.find((c) => c.value === fitModel)?.label ?? ''}`}
            </span>
            <span style={{ color: '#999', marginLeft: 8, fontSize: 11 }}>
              {/* (In T, or ΔT with a reference; in y where only the sensors' other readings are fitted.) */}
              {fitFormula(fitModel, fits && fits.perTherm.length === 0 ? 'y' : delta ? 'ΔT' : 'T')} · drag to select a
              time window (click to reset)
            </span>
          </div>
          {fits && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 24, rowGap: 3 }}>
              {([...fits.perTherm, ...fits.perStrip] as (FitSeries & { writing?: FitWriting })[]).map((p) => (
                <span
                  key={p.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    whiteSpace: 'nowrap',
                    // Fade the other probes' readouts when some are emphasized, matching their curves.
                    opacity: emphasis != null && !curveEmphasized(emphasis, hoveredRing, p.sensorId, p.ring) ? 0.35 : 1,
                  }}
                >
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: p.color, flex: '0 0 auto' }} />
                  <span style={{ fontWeight: 600 }}>{p.name}</span>
                  {p.fit ? (
                    <>
                      {fitModel === 'auto' && (
                        <span
                          style={{
                            color: '#137c7c',
                            fontSize: 11,
                            lineHeight: '15px',
                            padding: '0 5px',
                            border: '1px solid rgba(19,124,124,0.4)',
                            borderRadius: 3,
                          }}
                        >
                          {MODEL_TAG[p.fit.model]}
                        </span>
                      )}
                      {fitNumbers(p.fit, rateUnitFor(fits.hi - fits.lo), p.writing)}
                      <span style={{ color: '#999' }}>{`R² ${p.fit.r2.toFixed(2)}`}</span>
                    </>
                  ) : (
                    <span style={{ color: '#c0392b' }}>
                      {p.points < minFitPoints(fitModel) ? 'too few points in window' : 'nothing to fit in this window'}
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : null;

    // The drag that picks the fit's window: a press, the moves and a release, each with the instant under
    // the pointer (a recharts activeLabel). The plot's own, and every strip's under it.
    const fitPress = (instant: unknown, e?: { preventDefault?: () => void }) => {
      const t = clampTime(instant);
      if (t == null) return;
      // Stop the browser starting a native text selection from this press as the drag sweeps.
      e?.preventDefault?.();
      fitDragStartRef.current = t;
      setFitRange([t, t]);
    };
    const fitMove = (instant: unknown) => {
      if (fitDragStartRef.current == null) return;
      const t = clampTime(instant);
      if (t != null) setFitRange([fitDragStartRef.current, t]);
    };
    const fitRelease = (instant: unknown) => {
      if (fitDragStartRef.current == null) return;
      const start = fitDragStartRef.current;
      fitDragStartRef.current = null;
      const end = clampTime(instant) ?? start;
      // Too short a drag reads as a click → reset to the whole-clip fit; otherwise commit the window.
      if (Math.abs(end - start) < maxTime * 0.02) setFitRange(null);
      else setFitRange([Math.min(start, end), Math.max(start, end)]);
    };
    // (Leaving ends any in-progress drag; the last committed window stays.)
    const fitLeave = () => {
      fitDragStartRef.current = null;
    };
    // The strips' share of the fit: their readings' fits, the window, and the same drag.
    const stripFits: StripFits | null =
      fitMode && fits
        ? {
            lo: fits.lo,
            hi: fits.hi,
            windowed: fitRange != null,
            byCurve: new Map(fits.perStrip.map((p) => [p.id, p.fit] as const)),
            press: fitPress,
            move: fitMove,
            release: fitRelease,
            leave: fitLeave,
          }
        : null;

    return (
      <div
        className="chart-container"
        // Flex column so the fit readout strip can sit below the plot (and the plot shrink to make room), like
        // the T(r) profile chart. userSelect none while the fit tool is armed keeps a drag from text-selecting
        // the axis labels / readout strip as it sweeps.
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          userSelect: fitMode ? 'none' : undefined,
        }}
        ref={containerRef}
      >
        {data && (
          <ChartMenu
            onSavePNG={() =>
              containerRef.current && exportElementToPNG(containerRef.current, timestampedName('lineplot', 'png'))
            }
            // The CSV always holds the readings as measured; with a reference, the plotted differences
            // follow in their own columns ("T2 - T1") — or, with it held steady, the plotted temperatures
            // ("T2 - T1 drift").
            onExportCSV={() => downloadCSV(timestampedName('temperature-time', 'csv'), csvRows())}
            maximized={maximized}
            onToggleMaximize={toggleMaximize}
            // The fit menu: a model arms the tool (and is kept for the next arming), Off disarms it.
            fit={fitMode ? fitModel : null}
            onFit={(model) => {
              if (model !== null) setFitModel(model);
              setFitMode(model !== null);
            }}
            // The ΔT menu lists the thermometers here; a saved id that names none of them shows as None.
            reference={{
              id: relative ? referenceId : null,
              zero: savedReferenceZero,
              steady: referenceSteady,
              options: thermometers.map((t, i) => ({
                id: t.id,
                label: t.name?.trim() || `T${i + 1}`,
                color: seriesColor(t, i),
              })),
              otherSeries: seriesKeys.length - thermometers.length,
            }}
            onReference={(id) => patch({ referenceId: id })}
            onReferenceZero={(v) => patch({ referenceZero: v })}
            onReferenceSteady={(v) => patch({ referenceSteady: v })}
            sensors={{ thermometers: showThermometers, rulers: showRulers, protractors: showProtractors }}
            onSensors={patch}
            overlay={overlay}
            onClose={close}
            controls={{
              lineWidth,
              onLineWidth: setLineWidth,
              symbolCount,
              symbolCountMax: Math.min(50, data.length),
              onSymbolCount: setSymbolCount,
              symbolSize,
              onSymbolSize: setSymbolSize,
              horizontalGrid,
              onHorizontalGrid: setHorizontalGrid,
              verticalGrid,
              onVerticalGrid: setVerticalGrid,
              frameStats,
              onFrameStats: setFrameStats,
            }}
          />
        )}
        {/* With sensors' rows under it the plot keeps the larger share of the chart's height, and a floor. */}
        <div
          style={
            sensorRowCount > 0
              ? { flex: '3 1 140px', minHeight: 120, position: 'relative' }
              : { flex: '1 1 auto', minHeight: 0, position: 'relative' }
          }
        >
          {/* Nothing plotted — no thermometer, and the frame min / max / mean off: the time axis and grid
              stay, with the hint inside them (the same empty state as T(x) / T(y) / T(r)). */}
          {thermometers.length === 0 && lineCurves.length === 0 && sensorCurves.length === 0 && !frameStats && (
            <ChartEmptyHint>
              {showThermometers
                ? 'Add a thermometer to the image to plot its temperature over time.'
                : showRulers && showProtractors
                  ? 'Add a thermoruler or a thermoprotractor from the toolbar to plot its mean temperature over time.'
                  : showRulers
                    ? 'Add a thermoruler from the toolbar to plot its mean temperature over time.'
                    : showProtractors
                      ? 'Add a thermoprotractor from the toolbar to plot the mean temperature of each of its rings over time.'
                      : 'Nothing is set to show: tick a kind of sensor in this chart’s Show menu (the eye button).'}
            </ChartEmptyHint>
          )}
          <ResponsiveContainer width="100%" height={'100%'}>
            <LineChart
              width={500}
              height={300}
              data={data}
              syncId={syncId}
              margin={axisAtFoot ? FOOTLESS_MARGIN : CHART_MARGIN}
              // Crosshair while the fit tool is armed — the cue that the chart is drag-selectable (same
              // affordance as the T(r) gradient tool). Goes through recharts' style prop, which its wrapper
              // honours over the default cursor.
              style={{ cursor: fitMode ? 'crosshair' : undefined }}
              onMouseDown={(s: any, e?: { preventDefault?: () => void }) => {
                // In fit mode a press-drag defines the fit window; otherwise a plain press seeks the playhead.
                if (fitMode) {
                  fitPress(s?.activeLabel, e);
                  return;
                }
                if (s?.activeLabel) {
                  updateFrame(
                    thermalData.indexAt
                      ? thermalData.indexAt(Number(s.activeLabel))
                      : Math.floor(Number(s.activeLabel) / thermalData.secondPerFrame),
                  );
                }
              }}
              onMouseMove={(s: any) => {
                const i = s?.activeTooltipIndex;
                setHoverIndex(typeof i === 'number' && i >= 0 ? i : null);
                if (fitMode) fitMove(s?.activeLabel);
              }}
              onMouseUp={(s: any) => fitRelease(s?.activeLabel)}
              onMouseLeave={() => {
                setHoverIndex(null);
                fitLeave();
              }}
            >
              <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid} {...chrome.grid} />

              {/* Selection band for the fit window, behind the curves. Skipped at the whole-clip default
                  (fitRange null) — a wash over the whole plot marks nothing; it appears once a drag narrows it. */}
              {fitMode && fitRange && fits && (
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
                dataKey="time"
                type="number"
                domain={[0, maxTime]}
                ticks={xAxisTicks}
                allowDecimals={false}
                tickFormatter={xTickFormatter}
                // (Its ticks still rule the grid while the axis itself is drawn at the chart's foot.)
                hide={axisAtFoot}
                {...chrome.axis}
              >
                <Label value={xAxisLabel} offset={-5} position="bottom" {...chrome.text} />
              </XAxis>

              {/* Domain: the data range with a tenth of the axis empty above and below (niceTemperatureAxis). */}
              <YAxis
                type="number"
                domain={yAxis ? yAxis.domain : ['auto', 'auto']}
                ticks={yAxis?.ticks}
                // (Over strips, as wide as theirs: one instant is at one place across the plot and the strips.)
                width={axisAtFoot ? STRIP_Y_AXIS_WIDTH : Y_AXIS_WIDTH}
                // (No pixel padding: the room above and below the data is in the domain, niceTemperatureAxis.)
                tickFormatter={yTickFormatter(yAxis?.ticks)}
                {...chrome.axis}
              >
                <Label content={renderYAxisTitle(yAxisTitle, chrome.text)} />
              </YAxis>

              {/* No in-plot legend in the Charts panel: every sensor the chart plots — the thermometers, and
                  the line sensors' curves beside them (user, 2026-12-07: one place for the labels) — is
                  named once in the key above the grid (chartColorKey), so a wrapped legend can't eat this
                  short plot's height. */}

              {/* On the player there is no key: the thermometers carry their names on the frame, but a
                  thermoprotractor's rings share a colour and are told apart by their dash alone, so the
                  line sensors' curves are named here. Every other series is kept out of it (legendType
                  none). An entry stands out and fades with its curve, and hovers it (ChartLegend). */}
              {overlay.active && lineCurves.length > 0 && (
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
                              const curve = lineCurves.find((c) => c.key === key);
                              return !!curve && curveEmphasized(emphasis, hoveredRing, curve.line.id, curve.hoverRing);
                            }
                      }
                      onEnter={(key, ev) => {
                        const curve = lineCurves.find((c) => c.key === key);
                        lineHover.enterRing(curve?.line.id, curve?.hoverRing ?? null, ev);
                      }}
                      onLeave={lineHover.leave}
                    />
                  )}
                />
              )}

              {/* Nothing of its own to show: it is what has recharts pass the hover on to the sensors'
                  strips, which answer with their readings at that instant. */}
              {syncId && <Tooltip content={() => null} cursor={false} wrapperStyle={{ display: 'none' }} />}

              {/* Grey line the mouse follows, with live per-line values; drawn under the orange playhead. */}
              {hoverX != null && <ReferenceLine x={hoverX} stroke={chrome.neutral ?? '#8c8c8c'} strokeWidth={1} />}
              <ReferenceLine x={refX} stroke="orange" strokeWidth={2} />

              {/* Each thermometer's hit band (chartEmphasis hitCurveProps): pointing at its curve, or
                  within a few pixels of it, hovers the thermometer. Under the visible curves. */}
              {data &&
                thermometers.map((value, i) => (
                  <Line
                    key={`hit-${value.id}`}
                    type="monotone"
                    dataKey={`T${i + 1}`}
                    {...hitCurveProps(lineWidth)}
                    {...seriesHover.on(value.id)}
                  />
                ))}

              {data &&
                thermometers.map((value, i) => {
                  const color = seriesColor(value, i);
                  const emphasized = emphasis?.has(value.id) ?? false;
                  const opacity = emphasis != null && !emphasized ? 0.2 : 1;
                  // The reference thermometer is the zero every other line is measured from — or, held
                  // steady, the level its own readings are held at: a flat dashed line in its own colour,
                  // without symbols.
                  const isReference = relative && i === referenceIndex;
                  return (
                    <Line
                      key={i}
                      type="monotone"
                      // dataKey stays the stable positional key (matches the frame data built above);
                      // `name` is the display label (user-given name or the "T1"… default) the tooltip shows.
                      dataKey={`T${i + 1}`}
                      name={value.name?.trim() || `T${i + 1}`}
                      stroke={color}
                      strokeWidth={emphasized ? lineWidth + 1 : lineWidth}
                      strokeOpacity={opacity}
                      strokeDasharray={isReference ? '7 5' : undefined}
                      dot={dotInterval && !isReference ? renderDot(color, opacity) : false}
                      legendType="none"
                      isAnimationActive={false}
                      {...seriesHover.on(value.id)}
                    />
                  );
                })}

              {/* The line sensors' means (LineCurve): the hit bands, then the curves — a ring inward of a
                  thermoprotractor's arc in its dash. */}
              {data &&
                lineCurves.map((curve) => (
                  <Line
                    key={`hit-${curve.key}`}
                    type="monotone"
                    dataKey={curve.key}
                    connectNulls
                    {...hitCurveProps(lineWidth)}
                    {...lineHover.on(curve.line.id, curve.hoverRing)}
                  />
                ))}
              {data &&
                lineCurves.map((curve) => {
                  const emphasized = curveEmphasized(emphasis, hoveredRing, curve.line.id, curve.hoverRing);
                  const opacity = emphasis != null && !emphasized ? 0.2 : 1;
                  return (
                    <Line
                      key={curve.key}
                      type="monotone"
                      dataKey={curve.key}
                      name={curve.name}
                      stroke={curve.color}
                      strokeWidth={emphasized ? lineWidth + 1 : lineWidth}
                      strokeOpacity={opacity}
                      strokeDasharray={curve.dash}
                      dot={dotInterval ? renderDot(curve.color, opacity) : false}
                      isAnimationActive={false}
                      connectNulls
                      {...lineHover.on(curve.line.id, curve.hoverRing)}
                    />
                  );
                })}

              {/* The temperatures the virtual sensors read: the hit bands, then the curves — a sensor's
                  in its colour, its second and third in a dash each (as on its keys under the plot). */}
              {data &&
                sensorCurves.map((curve) => (
                  <Line
                    key={`hit-${curve.key}`}
                    type="monotone"
                    dataKey={curve.key}
                    connectNulls
                    {...hitCurveProps(lineWidth)}
                    {...sensorHover(curve.sensor.id)}
                  />
                ))}
              {data &&
                sensorCurves.map((curve) => {
                  const emphasized = emphasis?.has(curve.sensor.id) ?? false;
                  const opacity = emphasis != null && !emphasized ? 0.2 : 1;
                  return (
                    <Line
                      key={curve.key}
                      type="monotone"
                      dataKey={curve.key}
                      name={curve.name}
                      stroke={curve.color}
                      strokeWidth={emphasized ? lineWidth + 1 : lineWidth}
                      strokeOpacity={opacity}
                      strokeDasharray={curve.dash}
                      dot={dotInterval ? renderDot(curve.color, opacity) : false}
                      legendType="none"
                      isAnimationActive={false}
                      connectNulls
                      {...sensorHover(curve.sensor.id)}
                    />
                  );
                })}

              {data &&
                frameStats &&
                FRAME_SERIES.map((s) => (
                  <Line
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    // The frame envelope isn't a thermometer, so it's absent from the shared colour key; its
                    // dashed lines are identified by their in-place value labels.
                    stroke={s.color}
                    strokeWidth={lineWidth}
                    strokeDasharray="5 4"
                    strokeOpacity={emphasis != null ? 0.2 : 1}
                    dot={false}
                    legendType="none"
                    isAnimationActive={false}
                    connectNulls
                  />
                ))}

              {/* Fitted curves over the selected window, dashed, above the data lines and below the hover
                readouts. Drawn via a Customized SVG layer so a smooth curve (not a polyline through data
                points) can be sampled and clipped to the plot. */}
              {data && fits && (
                <Customized
                  component={(rc: any) => (
                    <FitCurves
                      {...rc}
                      clipId={FIT_CLIP_ID}
                      lo={fits.lo}
                      hi={fits.hi}
                      curves={fits.perTherm.map((p) => {
                        const strong = curveEmphasized(emphasis, hoveredRing, p.sensorId, p.ring);
                        return { id: p.id, fit: p.fit, color: p.color, strong, faded: emphasis != null && !strong };
                      })}
                    />
                  )}
                />
              )}

              {/* In-place readout for the mouse-hover column (replaces the tooltip box): its temperatures
                beside the lines and its time in a chip where it meets the axis. The orange playhead
                intentionally carries no readout — only its line is drawn — so the chart stays uncluttered
                at rest. Rendered last so it sits above every line; pointer-events are off so
                click-to-seek still reaches the chart. */}
              {data && hoverX != null && (
                <Customized
                  component={(rc: any) => (
                    <ReadoutLabels
                      {...rc}
                      playhead={null}
                      hover={hoverPoints.length > 0 ? { atX: hoverX, points: hoverPoints } : null}
                      // (No chip where the axis is not under the plot: the strips say the instant.)
                      hoverAxis={hoverAxisLabel != null && !axisAtFoot ? { atX: hoverX, label: hoverAxisLabel } : null}
                      onPlayer={overlay.active}
                      unit={unit}
                    />
                  )}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
        {/* The virtual sensors' rows: each one's name and a key for every reading it takes, and under it
            its strip with the readings switched on that are not temperatures (those are in the plot). */}
        {sensorRowCount > 0 && (
          <div className="time-chart-sensors" style={{ flexGrow: stripCount }}>
            <SensorRows
              expId={expId}
              thermalData={thermalData}
              buffer={buffer}
              currFrameIndex={currFrameIndex}
              updateFrame={updateFrame}
              onPlayer={overlay.active}
              elsewhere={onCommonAxis}
              timeAxis={stripTimeAxis}
              showTimeTicks={false}
              syncId={syncId}
              playheadAt={refX}
              onHover={setHoverIndex}
              fits={stripFits}
            />
          </div>
        )}
        {/* The time axis, once for the plot and every strip, where it does not scroll away with them. */}
        {axisAtFoot && (
          <div className="time-chart-axis" style={{ flex: 'none', height: TIME_AXIS_HEIGHT }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={data}
                margin={{ top: 0, right: CHART_MARGIN.right, bottom: CHART_MARGIN.bottom, left: 0 }}
              >
                <XAxis
                  dataKey="time"
                  type="number"
                  domain={[0, maxTime]}
                  ticks={xAxisTicks}
                  allowDecimals={false}
                  tickFormatter={xTickFormatter}
                  {...chrome.axis}
                >
                  <Label value={xAxisLabel} offset={-5} position="bottom" {...chrome.text} />
                </XAxis>
                <YAxis type="number" width={STRIP_Y_AXIS_WIDTH} tick={false} axisLine={false} tickLine={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        {fitPanel}
      </div>
    );
  },
  (prev, next) => {
    if (prev.unit !== next.unit) return false;
    if (prev.alone !== next.alone) return false;
    if (prev.buffer !== next.buffer) return false;
    if (prev.currFrameIndex !== next.currFrameIndex) return false;
    if (prev.thermalData !== next.thermalData) return false;
    if (prev.thermometers.length !== next.thermometers.length) return false;
    for (let i = 0; i < prev.thermometers.length; i++) {
      const pt = prev.thermometers[i];
      const nt = next.thermometers[i];
      // `name` drives the series label, so a rename must re-render to refresh the tooltip.
      if (pt.x !== nt.x || pt.y !== nt.y || pt.name !== nt.name) return false;
      // The measuring area is what a probe averages over: its shape or size changing changes the series.
      if (
        pt.measuringAreaType !== nt.measuringAreaType ||
        pt.measuringAreaWidth !== nt.measuringAreaWidth ||
        pt.measuringAreaHeight !== nt.measuringAreaHeight
      )
        return false;
    }
    return true;
  },
);

export default Wrapper;
