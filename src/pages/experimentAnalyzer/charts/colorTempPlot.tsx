import {
  CartesianGrid,
  Customized,
  Label,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { SVGProps, useRef } from 'react';
import useCommonStore, { DEFAULT_SCATTER_CHART_SETTINGS } from '../../../stores/common';
import { ExperimentGraphOption, MeasuringAreaType, ScatterChartSettings, Thermometer } from '../../../types';
import { CHART_MARGIN, Y_AXIS_WIDTH } from '../../../utils/constants';
import { displayTemp, displayTempDelta, niceTemperatureAxis, temperatureSymbol } from '../../../utils/helpers';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import {
  COLOR_AXIS_DOMAIN,
  ColorAxis,
  ColorTempProbe,
  GREY_SLOT,
  SPECTRAL_POSITIONS,
  colorAxisPlace,
  colorAxisValue,
  colorTempPoints,
  fitColorTemp,
  greyOfLightness,
  hueAtPosition,
  hueOf,
} from '../../../measure/core/colorTemp';
import type { MeasureArea } from '../../../measure/core/regionSample';
import ChartMenu from './chartMenu';
import { useEmphasizedThermometers, useSeriesHover } from './chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';
import { chartChrome, renderYAxisTitle, TOOLTIP_BG, yTickFormatter } from './chartLabels';
import ChartEmptyHint from './chartEmptyHint';
import { VisibleFrameFetcher, useVisibleGrid } from './useVisibleGrid';

interface Props {
  expId: string;
  thermometersId: string[];
  // The player's frame on screen, and how to get a frame's visible-light picture (absent on a capture
  // that kept none — the chart then says so).
  currFrameIndex: number;
  visibleFrame?: VisibleFrameFetcher;
  // This is the only chart in the Charts grid: it already fills the panel, so no maximize button.
  alone?: boolean;
  // What the dots are set against: 'lightness' is the colour chart (ExperimentGraphOption.colorTemp),
  // 'hue' the hue chart (hueTemp) — two charts in the panel, this one component.
  axis?: ColorAxis;
  // Which frame the chart is drawn from, as the player names it (`t = 00:12.4`, `Photo 3 of 12`); shown
  // under the right end of the axis ramp's labels (AxisRamp). Absent: no label.
  frameLabel?: string;
}

// The hue axis's span (the wavelength strip, 0 … 1, and to its left the slot the surfaces with no hue
// stand in) is the app's, with the rest of the chart's arithmetic: COLOR_AXIS_DOMAIN, GREY_SLOT,
// colorAxisPlace.
const HUE_DOMAIN = COLOR_AXIS_DOMAIN.hue;

// One dot: a thermometer's reading against the colour of the surface under it.
interface Dot {
  id: string; // the thermometer it is a reading of
  x: number; // where it stands on the axis in use: lightness 0 … 100, or the hue axis's -0.18 … 1
  lightness: number; // CIE lightness, 0 black … 100 white
  hue: number | null; // 0 … 360, null for a surface with none
  y: number; // temperature, display unit
  name: string;
  fill: string; // the surface's own colour
  dimmed: boolean;
}

// A thermometer's measuring area as the app's region (a point reads a small disc — see colorTemp.ts).
const areaOf = (t: Thermometer): MeasureArea | undefined =>
  t.measuringAreaType === MeasuringAreaType.Rectangle || t.measuringAreaType === MeasuringAreaType.Ellipse
    ? {
        kind: t.measuringAreaType === MeasuringAreaType.Rectangle ? 'rect' : 'ellipse',
        w: t.measuringAreaWidth ?? 0.15,
        h: t.measuringAreaHeight ?? 0.15,
      }
    : undefined;

// The dot: filled with the colour it was read from, ringed white then dark so it shows on any background
// (a white card's dot on the white panel, a black one's over the frame).
const renderDot = (props: { cx?: number; cy?: number; payload?: Dot }) => {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return <g />;
  return (
    <g opacity={payload.dimmed ? 0.25 : 1}>
      <circle cx={cx} cy={cy} r={8.5} fill="rgba(0,0,0,0.55)" />
      <circle cx={cx} cy={cy} r={7.5} fill="#fff" />
      <circle cx={cx} cy={cy} r={6} fill={payload.fill} />
    </g>
  );
};

const DotTooltip = ({
  active,
  payload,
  unit,
  axis,
}: {
  active?: boolean;
  payload?: { payload: Dot }[];
  unit: string;
  axis: ColorAxis;
}) => {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div style={{ background: TOOLTIP_BG, border: '1px solid #ccc', padding: '8px 10px', whiteSpace: 'nowrap' }}>
      <div style={{ fontWeight: 600, marginBottom: 2 }}>
        <span
          style={{
            display: 'inline-block',
            width: 10,
            height: 10,
            borderRadius: '50%',
            background: p.fill,
            border: '1px solid rgba(0,0,0,0.4)',
            marginRight: 6,
          }}
        />
        {p.name}
      </div>
      <div>{`T: ${p.y.toFixed(1)}${unit}`}</div>
      <div>{`Lightness: ${p.lightness.toFixed(0)} / 100`}</div>
      {axis === 'hue' && <div>{p.hue == null ? 'No hue (black, grey or white)' : `Hue: ${p.hue.toFixed(0)}°`}</div>}
    </div>
  );
};

// The grey a lightness (CIE L*, 0 … 100) is on screen.
const greyAt = (lightness: number): string => {
  const v = greyOfLightness(lightness);
  return `rgb(${v},${v},${v})`;
};

const RAMP_GAP = 5; // under the axis line
const RAMP_HEIGHT = 9;
// From the ramp labels' baseline down to the frame time's, on the row under them: the last that fits in
// the room under the plot (the X axis band's 30px and CHART_MARGIN.bottom).
const FRAME_TIME_ROW = 14;
// Under this width the hue strip has no room for a label at each end and one in the middle.
const HUE_LABELS_MIN_WIDTH = 250;

// A strip of colour under the plot, from x0 to x1: `slices` rects, each the colour `fill` gives its middle
// (0 … 1 along the strip). Slices, not an SVG gradient: a gradient is looked up by id, and the same chart
// can be on the page twice (the panel and the player). `height` can vary along it.
const Strip = ({
  x0,
  x1,
  top,
  slices,
  fill,
  height = () => RAMP_HEIGHT,
}: {
  x0: number;
  x1: number;
  top: number;
  slices: number;
  fill: (t: number) => string;
  height?: (t: number) => number;
}) => {
  const slice = (x1 - x0) / slices;
  return (
    <g shapeRendering="crispEdges">
      {Array.from({ length: slices }, (_, i) => {
        const t = (i + 0.5) / slices;
        return (
          <rect
            key={i}
            x={x0 + i * slice}
            y={top}
            // A pixel under the next slice, so no seam shows between two.
            width={i === slices - 1 ? slice : slice + 1}
            height={height(t)}
            fill={fill(t)}
          />
        );
      })}
    </g>
  );
};

/**
 * The x axis, as a picture instead of numbers. By lightness: a black-to-white ramp under the plot, "Darker"
 * at its left end and "Lighter" at its right; each slice is the grey of the lightness above it, so a grey
 * card's dot stands over its own grey. By hue: the spectrum from violet to red, each hue where its dot
 * stands, with the purples — which no single wavelength makes — as a thinner tail at each end, and to its
 * left a small black-to-white ramp under the slot the hueless surfaces stand in. `offset` (the plot's box)
 * is injected by recharts' <Customized>; the rest is threaded by the caller.
 *
 * Which frame the chart is drawn from (`frameLabel`) is at the right end of the axis as on every per-frame
 * chart (chartLabels renderXAxisTitle) — here on a row of its own under the ramp's labels, whose right end
 * is taken ("Lighter →", "Longer →").
 */
const AxisRamp = ({
  axis,
  offset,
  textProps,
  edge,
  frameLabel,
}: {
  axis: ColorAxis;
  offset?: { left: number; top: number; width: number; height: number };
  textProps: SVGProps<SVGTextElement>;
  edge: string;
  frameLabel?: string;
}) => {
  if (!offset || !(offset.width > 0)) return null;
  const top = offset.top + offset.height + RAMP_GAP;
  const [d0, d1] = COLOR_AXIS_DOMAIN[axis];
  const px = (v: number) => offset.left + ((v - d0) / (d1 - d0)) * offset.width;
  const label = (x: number, anchor: 'start' | 'middle' | 'end', text: string) => (
    <text
      x={x}
      y={top + RAMP_HEIGHT + 14}
      textAnchor={anchor}
      className="recharts-text recharts-label"
      fill="#666"
      fontSize={12}
      {...textProps}
    >
      {text}
    </text>
  );
  const frame = (x0: number, x1: number) => (
    <rect x={x0} y={top} width={x1 - x0} height={RAMP_HEIGHT} fill="none" stroke={edge} strokeWidth={1} />
  );
  const frameTime = frameLabel ? (
    <text
      x={offset.left + offset.width}
      y={top + RAMP_HEIGHT + 14 + FRAME_TIME_ROW}
      textAnchor="end"
      className="recharts-text chart-frame-time"
      fill="#666"
      fontSize={12}
      style={{ fontVariantNumeric: 'tabular-nums' }}
      {...textProps}
    >
      {frameLabel}
    </text>
  ) : null;
  if (axis === 'lightness') {
    return (
      <g style={{ pointerEvents: 'none' }}>
        <Strip x0={px(0)} x1={px(100)} top={top} slices={50} fill={(t) => greyAt(t * 100)} />
        {frame(px(0), px(100))}
        {label(px(0), 'start', '← Darker')}
        {label(px(50), 'middle', 'Surface')}
        {label(px(100), 'end', 'Lighter →')}
        {frameTime}
      </g>
    );
  }
  const [violet, red] = SPECTRAL_POSITIONS;
  const roomy = px(1) - px(0) >= HUE_LABELS_MIN_WIDTH;
  return (
    <g style={{ pointerEvents: 'none' }}>
      <Strip x0={px(GREY_SLOT[0])} x1={px(GREY_SLOT[1])} top={top} slices={12} fill={(t) => greyAt(t * 100)} />
      {frame(px(GREY_SLOT[0]), px(GREY_SLOT[1]))}
      <Strip
        x0={px(0)}
        x1={px(1)}
        top={top}
        slices={90}
        fill={(t) => `hsl(${hueAtPosition(t).toFixed(0)},100%,50%)`}
        height={(t) => (t < violet || t > red ? RAMP_HEIGHT / 2 : RAMP_HEIGHT)}
      />
      {frame(px(violet), px(red))}
      {label((px(GREY_SLOT[0]) + px(GREY_SLOT[1])) / 2, 'middle', 'Grey')}
      {roomy && label(px(violet), 'start', '← Shorter')}
      {label(px(0.5), 'middle', roomy ? 'Wavelength' : 'Wavelength →')}
      {roomy && label(px(red), 'end', 'Longer →')}
      {frameTime}
    </g>
  );
};

/**
 * Colour against temperature: one dot per thermometer — the temperature it reads against the lightness
 * (CIE L*, 0 black … 100 white) of the frame's visible-light picture under it, the dot filled with that
 * colour. The x axis is drawn as a black-to-white ramp (AxisRamp), not as numbers: the lightness is
 * the camera picture's, which exposure and shade move, so "darker / lighter" is what it can honestly say.
 * Under the sun a dark surface runs hotter than a light one, and this is the chart that shows it:
 * with three or more dots it draws the least-squares line through them and says how well they keep to it
 * (r) and how far it rises or falls from the black end to the white. The colour is read over the
 * thermometer's measuring area — a small disc when it is a point — never a single pixel: the camera's two
 * lenses sit side by side, so the two pictures only line up to within a few percent of the frame. The
 * app's chart (its ColorTempOverlay), on the app's own arithmetic (measure/core/colorTemp.ts).
 *
 * With `axis="hue"` it is the hue chart: the same dots against hue instead, laid out by wavelength (violet
 * to red; black, grey and white in a slot of their own, the spectrum having no place for them). That chart
 * is there to be compared with the first: the dots that kept to a line by lightness are, as a rule,
 * scattered by hue — what a surface's temperature under the sun follows is how dark it is, not which
 * colour. So it is a chart of its own (its own chip, its own place in the grid or on the player) and not a
 * view to switch this one to: the two are meant to be up together. The app has the same two, T(c) and T(h).
 */
const ColorTempPlot = ({
  expId,
  thermometersId,
  currFrameIndex,
  visibleFrame,
  alone = false,
  axis = 'lightness',
  frameLabel,
}: Props) => {
  const thermometerMap = useCommonStore((state) => state.thermometerMap);
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const emphasis = useEmphasizedThermometers();
  // The other way round: the pointer on a dot hovers its thermometer, on the frame and on every chart.
  const seriesHover = useSeriesHover('thermometer');
  // The grid toggles are the scatter charts' (one preference for the panel's dot plots).
  const { horizontalGrid, verticalGrid } = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS,
  );
  const setScatter = useCommonStore((state) => state.setScatterChartSetting);
  const patch = (p: Partial<ScatterChartSettings>) => setScatter(expId, p);
  const byHue = axis === 'hue';
  const option = byHue ? ExperimentGraphOption.hueTemp : ExperimentGraphOption.colorTemp;
  // What a saved picture or table of it is called.
  const fileStem = byHue ? 'hue-temperature' : 'colour-temperature';
  const overlay = useChartOverlay(expId, option);
  const { maximized, toggle: toggleMaximize } = useChartMaximize(option, overlay.active, alone);
  const close = useChartClose(expId, option);
  const chrome = chartChrome(overlay.active);
  const containerRef = useRef<HTMLDivElement>(null);
  const { grid, state } = useVisibleGrid(expId, visibleFrame, currFrameIndex);

  // The app's chart works on numbered probes: a thermometer's place in the list is its number here.
  const probes: ColorTempProbe[] = [];
  const spots = new Map<number, number>();
  thermometersId.forEach((id, i) => {
    const t = thermometerMap.get(id);
    if (!t) return;
    probes.push({ id: i, symbol: i, name: t.name, x: t.x, y: t.y, area: areaOf(t) });
    if (typeof t.value === 'number' && Number.isFinite(t.value)) spots.set(i, t.value);
  });
  const points = colorTempPoints(probes, spots, grid);
  const fit = fitColorTemp(points, axis);

  const unit = temperatureSymbol(temperatureUnit);
  const data: Dot[] = points.map((p) => ({
    id: thermometersId[p.id],
    // A surface with no hue has no place on the spectrum: it stands in the grey slot, by its lightness.
    x: colorAxisPlace(p.color, axis),
    lightness: p.color.lightness,
    hue: hueOf(p.color),
    y: displayTemp(p.temperature, temperatureUnit),
    name: p.label,
    fill: `rgb(${p.color.r},${p.color.g},${p.color.b})`,
    dimmed: emphasis != null && !emphasis.has(thermometersId[p.id]),
  }));

  // The fitted line, drawn across the dots and a little beyond them.
  const fitSegment = (() => {
    if (!fit) return null;
    // The dots the line was fitted to: by hue, the coloured ones alone.
    const xs = points.map((p) => colorAxisValue(p.color, axis)).filter((x): x is number => x != null);
    if (xs.length === 0) return null;
    const [end, beyond] = byHue ? [1, 0.05] : [100, 5];
    const lo = Math.max(0, Math.min(...xs) - beyond);
    const hi = Math.min(end, Math.max(...xs) + beyond);
    const at = (x: number) => displayTemp(fit.intercept + fit.slope * x, temperatureUnit);
    return [
      { x: lo, y: at(lo) },
      { x: hi, y: at(hi) },
    ];
  })();
  const yValues = [...data.map((d) => d.y), ...(fitSegment ?? []).map((s) => s.y)];
  // At least two degrees of axis, so a handful of near-equal readings do not fill the panel with noise.
  const yAxis = (() => {
    if (yValues.length === 0) return undefined;
    let min = Math.min(...yValues);
    let max = Math.max(...yValues);
    if (max - min < 2) {
      const mid = (min + max) / 2;
      min = mid - 1;
      max = mid + 1;
    }
    return niceTemperatureAxis(min, max);
  })();

  const hint =
    state === 'none'
      ? 'This recording kept no visible-light pictures to read colours from.'
      : thermometersId.length === 0
        ? 'Add thermometers on surfaces of different colours to compare them.'
        : state === 'missing'
          ? 'This frame has no visible-light picture.'
          : state === 'loading' && data.length === 0
            ? 'Reading the visible-light picture…'
            : null;
  // What the line says, in a line: how well the dots keep to it, and how far it rises or falls across the
  // whole ramp — the axis has no numbers to state a slope "per 10" of. Kept short: it sits inside the plot.
  // By hue it is r alone: how loosely the dots keep to any line is what that view is there to show.
  const acrossRamp = fit ? displayTempDelta(fit.slope * 100, temperatureUnit) : 0;
  const coloured = data.filter((d) => d.hue != null).length;
  const note = fit
    ? byHue
      ? `r = ${fit.r.toFixed(2)}`
      : `r = ${fit.r.toFixed(2)} · ${acrossRamp > 0 ? '+' : ''}${acrossRamp.toFixed(1)}${unit} black → white`
    : byHue
      ? data.length > 0 && coloured < 3
        ? 'Three coloured surfaces or more draw a line'
        : null
      : data.length > 0 && data.length < 3
        ? 'Three thermometers or more draw a line'
        : null;

  const exportCSV = () =>
    downloadCSV(
      timestampedName(fileStem, 'csv'),
      points.map((p) => ({
        thermometer: p.label,
        lightness: Number(p.color.lightness.toFixed(1)),
        hue: hueOf(p.color)?.toFixed(0) ?? '',
        [`T (${unit})`]: Number(displayTemp(p.temperature, temperatureUnit).toFixed(2)),
        red: p.color.r,
        green: p.color.g,
        blue: p.color.b,
      })),
    );

  return (
    <div className="chart-container" style={{ position: 'relative' }} ref={containerRef}>
      <ChartMenu
        onSavePNG={
          data.length > 0
            ? () => containerRef.current && exportElementToPNG(containerRef.current, timestampedName(fileStem, 'png'))
            : undefined
        }
        onExportCSV={data.length > 0 ? exportCSV : undefined}
        maximized={maximized}
        onToggleMaximize={toggleMaximize}
        overlay={overlay}
        onClose={close}
        controls={{
          horizontalGrid,
          onHorizontalGrid: (v: boolean) => patch({ horizontalGrid: v }),
          verticalGrid,
          onVerticalGrid: (v: boolean) => patch({ verticalGrid: v }),
        }}
      />
      {hint && <ChartEmptyHint>{hint}</ChartEmptyHint>}
      {note && !hint && (
        <div
          style={{
            position: 'absolute',
            // By hue it starts where the spectrum does: the corner under the grey slot is where a white
            // card's dot stands (the coolest, in the leftmost column).
            left: byHue
              ? `calc(${Y_AXIS_WIDTH + 8}px + (100% - ${Y_AXIS_WIDTH + CHART_MARGIN.right}px) * ${(
                  -HUE_DOMAIN[0] /
                  (HUE_DOMAIN[1] - HUE_DOMAIN[0])
                ).toFixed(4)})`
              : Y_AXIS_WIDTH + 8,
            bottom: CHART_MARGIN.bottom + 36,
            fontSize: 11,
            color: chrome.neutral ?? '#64748b',
            pointerEvents: 'none',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {note}
        </div>
      )}
      <ResponsiveContainer width="100%" height={'100%'}>
        <ScatterChart margin={CHART_MARGIN}>
          {/* The hue axis has no ticks to rule the plot by: no vertical grid there. */}
          <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid && !byHue} {...chrome.grid} />
          <XAxis
            dataKey="x"
            name={byHue ? 'Hue' : 'Lightness'}
            type="number"
            domain={[...COLOR_AXIS_DOMAIN[axis]]}
            ticks={byHue ? [0] : [0, 20, 40, 60, 80, 100]}
            // No allowDataOverflow: every dot is inside the domain as it is, and with it recharts clips
            // the dots to the plot — half of a white card's, at the right edge.
            {...chrome.axis}
            // No numbers: the ramp under the plot is the axis (the ticks still place the vertical grid).
            tick={false}
            tickLine={false}
          />
          <YAxis
            dataKey="y"
            name="T"
            type="number"
            domain={yAxis ? yAxis.domain : ['auto', 'auto']}
            ticks={yAxis?.ticks}
            width={Y_AXIS_WIDTH}
            // (No pixel padding: the room above and below the data is in the domain, niceTemperatureAxis.)
            tickFormatter={yTickFormatter(yAxis?.ticks)}
            {...chrome.axis}
          >
            <Label content={renderYAxisTitle(`T (${unit})`, chrome.text)} />
          </YAxis>
          <Tooltip content={<DotTooltip unit={unit} axis={axis} />} />
          <Customized
            component={(rc: { offset?: { left: number; top: number; width: number; height: number } }) => (
              <AxisRamp
                axis={axis}
                offset={rc.offset}
                textProps={chrome.text}
                edge={chrome.neutral ?? '#999'}
                frameLabel={hint ? undefined : frameLabel}
              />
            )}
          />
          {/* Where the grey slot ends and the spectrum begins. */}
          {byHue && (
            <ReferenceLine
              x={GREY_SLOT[1] / 2}
              stroke={chrome.neutral ?? '#94a3b8'}
              strokeOpacity={0.6}
              strokeDasharray="2 3"
            />
          )}
          {fitSegment && (
            <ReferenceLine
              segment={fitSegment}
              stroke={chrome.neutral ?? '#64748b'}
              strokeWidth={1.5}
              strokeDasharray="6 4"
              ifOverflow="extendDomain"
            />
          )}
          <Scatter
            isAnimationActive={false}
            data={data}
            shape={renderDot}
            onMouseEnter={(point: { payload?: Dot }, _index: number, e: unknown) =>
              seriesHover.enter(point?.payload?.id, e)
            }
            onMouseLeave={seriesHover.leave}
          />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
};

export default ColorTempPlot;
