import {
  CartesianGrid,
  Label,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRef } from 'react';
import useCommonStore, { DEFAULT_SCATTER_CHART_SETTINGS } from '../../../stores/common';
import { ExperimentGraphOption, MeasuringAreaType, ScatterChartSettings, Thermometer } from '../../../types';
import { CHART_MARGIN, Y_AXIS_WIDTH } from '../../../utils/constants';
import { displayTemp, displayTempDelta, niceTemperatureAxis, temperatureSymbol } from '../../../utils/helpers';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { ColorTempProbe, colorTempPoints, fitColorTemp } from '../../../measure/core/colorTemp';
import type { MeasureArea } from '../../../measure/core/regionSample';
import ChartMenu from './chartMenu';
import { useEmphasizedThermometers, useSeriesHover } from './chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';
import { chartChrome, renderYAxisTitle, yTickFormatter } from './chartLabels';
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
}

// One dot: a thermometer's reading against the lightness of the surface under it.
interface Dot {
  id: string; // the thermometer it is a reading of
  x: number; // CIE lightness, 0 black … 100 white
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

const DotTooltip = ({ active, payload, unit }: { active?: boolean; payload?: { payload: Dot }[]; unit: string }) => {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div style={{ background: '#fff', border: '1px solid #ccc', padding: '8px 10px', whiteSpace: 'nowrap' }}>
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
      <div>{`Lightness: ${p.x.toFixed(0)}`}</div>
    </div>
  );
};

/**
 * Colour against temperature: one dot per thermometer — the temperature it reads against the lightness
 * (CIE L*, 0 black … 100 white) of the frame's visible-light picture under it, the dot filled with that
 * colour. Under the sun a dark surface runs hotter than a light one, and this is the chart that shows it:
 * with three or more dots it draws the least-squares line through them and says how well they keep to it
 * (r) and how steep it is. The colour is read over the thermometer's measuring area — a small disc when it
 * is a point — never a single pixel: the camera's two lenses sit side by side, so the two pictures only
 * line up to within a few percent of the frame. The app's chart (its ColorTempOverlay), on the app's own
 * arithmetic (measure/core/colorTemp.ts).
 */
const ColorTempPlot = ({ expId, thermometersId, currFrameIndex, visibleFrame, alone = false }: Props) => {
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
  const option = ExperimentGraphOption.colorTemp;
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
  const fit = fitColorTemp(points);

  const unit = temperatureSymbol(temperatureUnit);
  const data: Dot[] = points.map((p) => ({
    id: thermometersId[p.id],
    x: p.color.lightness,
    y: displayTemp(p.temperature, temperatureUnit),
    name: p.label,
    fill: `rgb(${p.color.r},${p.color.g},${p.color.b})`,
    dimmed: emphasis != null && !emphasis.has(thermometersId[p.id]),
  }));

  // The fitted line, drawn across the dots and a little beyond them.
  const fitSegment = (() => {
    if (!fit || points.length === 0) return null;
    const xs = points.map((p) => p.color.lightness);
    const lo = Math.max(0, Math.min(...xs) - 5);
    const hi = Math.min(100, Math.max(...xs) + 5);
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
  // What the line says, in a line: how well the dots keep to it, and how steep it is.
  const note = fit
    ? `r = ${fit.r.toFixed(2)} · ${displayTempDelta(fit.slope * 10, temperatureUnit).toFixed(1)}${unit} per 10 lightness`
    : data.length > 0 && data.length < 3
      ? 'Three thermometers or more draw a line'
      : null;

  const exportCSV = () =>
    downloadCSV(
      timestampedName('colour-temperature', 'csv'),
      points.map((p) => ({
        thermometer: p.label,
        lightness: Number(p.color.lightness.toFixed(1)),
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
            ? () =>
                containerRef.current &&
                exportElementToPNG(containerRef.current, timestampedName('colour-temperature', 'png'))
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
            left: Y_AXIS_WIDTH + 8,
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
          <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid} {...chrome.grid} />
          <XAxis
            dataKey="x"
            name="Lightness"
            type="number"
            domain={[0, 100]}
            ticks={[0, 20, 40, 60, 80, 100]}
            allowDataOverflow
            {...chrome.axis}
          >
            <Label
              value="Lightness of the surface (0 black → 100 white)"
              offset={-5}
              position="bottom"
              {...chrome.text}
            />
          </XAxis>
          <YAxis
            dataKey="y"
            name="T"
            type="number"
            domain={yAxis ? yAxis.domain : ['auto', 'auto']}
            ticks={yAxis?.ticks}
            width={Y_AXIS_WIDTH}
            padding={{ top: 12, bottom: 12 }}
            tickFormatter={yTickFormatter(yAxis?.ticks)}
            {...chrome.axis}
          >
            <Label content={renderYAxisTitle(`T (${unit})`, chrome.text)} />
          </YAxis>
          <Tooltip content={<DotTooltip unit={unit} />} />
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
