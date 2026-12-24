import {
  CartesianGrid,
  ErrorBar,
  Label,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useMemo, useRef } from 'react';
import useCommonStore, { DEFAULT_SCATTER_CHART_SETTINGS } from '../../../stores/common';
import { ExperimentGraphOption, LineplotData, ScatterChartSettings } from '../../../types';
import { CHART_MARGIN, PRESET_COLORS, SERIES_SHAPES, Y_AXIS_WIDTH, seriesIndex } from '../../../utils/constants';
import { displayTemp, niceTemperatureAxis, temperatureSymbol } from '../../../utils/helpers';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { rotatePoint } from '../../../measure/core/pictureRotation';
import { useFrameRotation } from '../../../measure/frameRotation';
import ChartMenu from './chartMenu';
import { useEmphasizedThermometers, useSeriesHover } from './chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';
import { chartChrome, renderXAxisTitle, renderYAxisTitle, TOOLTIP_BG, yTickFormatter } from './chartLabels';
import ChartEmptyHint from './chartEmptyHint';

interface Props {
  expId: string;
  type: 'X' | 'Y';
  thermometersId: string[];
  thermalData: LineplotData | null;
  // This is the only chart in the Charts grid: it already fills the panel, so no maximize button.
  alone?: boolean;
  // Which frame the chart is drawn from, as the player names it (`t = 00:12.4`, `Photo 3 of 12`); shown
  // at the right end of the X axis title row (renderXAxisTitle). Absent: no label.
  frameLabel?: string;
}

/** Population standard deviation, matching telelab's error-bar metric. */
const stdDev = (values: number[]) => {
  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
};

// Distinct symbol per thermometer (cycles), coloured by PRESET_COLORS — telelab's per-series shapes.
// SERIES_SHAPES is shared with the chart colour key so a thermometer's symbol matches there too.
const SHAPES = SERIES_SHAPES;

// A trace dot: one sampled frame's reading of a thermometer, at the thermometer's position. `c` is which
// of the series colours and shapes the thermometer draws in (utils/constants seriesIndex) — its own, kept
// when another is deleted, not its place in the list.
interface TracePoint {
  x: number;
  y: number;
  c: number;
  dimmed: boolean;
}

// Trace dots: small and faint, in the thermometer's colour; fainter still when it is not among the emphasized.
const renderTraceSymbol = (props: { cx?: number; cy?: number; payload?: TracePoint }) => {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null) return <g />;
  const color = PRESET_COLORS[(payload?.c ?? 0) % PRESET_COLORS.length];
  return <circle cx={cx} cy={cy} r={2.5} fill={color} opacity={payload?.dimmed ? 0.06 : 0.3} />;
};

// How near a symbol the pointer counts as on it (px from its centre) — for its tooltip, and for hovering
// its thermometer.
const SYMBOL_HIT_R = 9;

const renderSymbol = (props: { cx?: number; cy?: number; payload?: { c?: number; dimmed?: boolean } }) => {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null) return <g />;
  const c = payload?.c ?? 0;
  const color = PRESET_COLORS[c % PRESET_COLORS.length];
  const s = 5;
  // Dimmed when other thermometers are selected or hovered, so their symbols stand out.
  const opacity = payload?.dimmed ? 0.2 : 1;
  let shape: JSX.Element;
  switch (SHAPES[c % SHAPES.length]) {
    case 'square':
      shape = <rect x={cx - s} y={cy - s} width={2 * s} height={2 * s} fill={color} />;
      break;
    case 'triangle':
      shape = <polygon points={`${cx},${cy - s} ${cx - s},${cy + s} ${cx + s},${cy + s}`} fill={color} />;
      break;
    case 'diamond':
      shape = <polygon points={`${cx},${cy - s} ${cx + s},${cy} ${cx},${cy + s} ${cx - s},${cy}`} fill={color} />;
      break;
    case 'cross':
      shape = (
        <g stroke={color} strokeWidth={2}>
          <line x1={cx - s} y1={cy} x2={cx + s} y2={cy} />
          <line x1={cx} y1={cy - s} x2={cx} y2={cy + s} />
        </g>
      );
      break;
    default:
      shape = <circle cx={cx} cy={cy} r={s} fill={color} />;
  }
  // The unseen disc is what the pointer hits: a symbol is small, and a cross is two thin strokes.
  return (
    <g opacity={opacity}>
      <circle cx={cx} cy={cy} r={SYMBOL_HIT_R} fill="transparent" />
      {shape}
    </g>
  );
};

/**
 * Evenly-spaced "nice" tick values for the temperature axis: the step is rounded to a
 * 1/2/5×10ⁿ value with a 0.1 floor, so the 1-decimal tick labels stay distinct. (Letting
 * recharts evenly divide a tiny data range gives non-round ticks that collapse to duplicate
 * labels once rounded — e.g. 21.755 and 21.85 both show as 21.8.)
 */
interface ScatterPoint {
  id: string; // the thermometer it is a reading of
  x: number;
  y: number;
  c: number; // its series colour and shape (see TracePoint)
  dimmed: boolean;
  error: number;
  name: string; // thermometer label shown in the tooltip
}

// Custom tooltip so each hovered point names its thermometer (recharts' default scatter tooltip
// only lists the x/y values). Styled to match recharts' default tooltip box.
const ScatterTooltip = ({
  active,
  payload,
  unit,
  type,
}: {
  active?: boolean;
  payload?: { payload: ScatterPoint; type?: string }[];
  unit: string;
  type: 'X' | 'Y';
}) => {
  // A Traces point (tooltipType="none") still reaches a custom tooltip — recharts only drops it from its
  // default one — and has no name of its own; the tooltip is for the current frame's points only.
  if (!active || !payload?.length || payload[0].type === 'none') return null;
  const p = payload[0].payload;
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
      <div style={{ fontWeight: 600, marginBottom: 2 }}>{p.name}</div>
      <div>{`${type}: ${p.x.toFixed(3)}`}</div>
      <div>{`T: ${p.y.toFixed(2)}${unit}`}</div>
    </div>
  );
};

const ScatterPlot = ({ expId, thermometersId, type, thermalData, alone = false, frameLabel }: Props) => {
  // Which way up the frame on the player is: T(x) / T(y) plot the thermometers where they stand on it.
  const frameRotation = useFrameRotation((s) => s.rotation);
  const thermometerMap = useCommonStore((state) => state.thermometerMap);
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  // When thermometers are selected on the frame or one is hovered, dim the connecting line and the other
  // symbols so theirs stand out.
  const emphasis = useEmphasizedThermometers();
  // The other way round: the pointer on a thermometer's symbol hovers that thermometer, on the frame and
  // on every chart.
  const seriesHover = useSeriesHover('thermometer');
  const containerRef = useRef<HTMLDivElement>(null);

  // telelab-style chart display options, controlled from the chart menu. Stored on the experiment
  // (per-experiment, like graphsOptions), falling back to the defaults until first edited; the owner's
  // edits auto-save. X and Y scatters share the one scatter plane — a display preference reads the same
  // for both. Reading them here also survives the workspace unmounting the chart on a mode switch.
  const {
    lineWidth,
    errorBars,
    traces = false,
    horizontalGrid,
    verticalGrid,
  } = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.scatter ?? DEFAULT_SCATTER_CHART_SETTINGS,
  );
  const setScatter = useCommonStore((state) => state.setScatterChartSetting);
  const patch = (p: Partial<ScatterChartSettings>) => setScatter(expId, p);
  const chartKey = type === 'X' ? ExperimentGraphOption.spaceX : ExperimentGraphOption.spaceY;
  const overlay = useChartOverlay(expId, chartKey);
  // Maximize / restore this chart to fill the Charts panel, or the frame on the player (session-only).
  const { maximized, toggle: toggleMaximize } = useChartMaximize(chartKey, overlay.active, alone);
  const close = useChartClose(expId, chartKey);
  const chrome = chartChrome(overlay.active);
  const setLineWidth = (v: number) => patch({ lineWidth: v });
  const setErrorBars = (v: boolean) => patch({ errorBars: v });
  const setTraces = (v: boolean) => patch({ traces: v });
  const setHorizontalGrid = (v: boolean) => patch({ horizontalGrid: v });
  const setVerticalGrid = (v: boolean) => patch({ verticalGrid: v });

  // Error bar = std dev of each thermometer's temperature across all frames (telelab parity).
  // Keyed on positions/unit (not the per-frame `value`) so playback doesn't trigger a recompute.
  const positionsKey = thermometersId
    .map((id) => {
      const t = thermometerMap.get(id);
      return t
        ? `${id}:${t.x},${t.y},${t.measuringAreaType},${t.measuringAreaWidth},${t.measuringAreaHeight},${t.measuringAreaInner}`
        : id;
    })
    .join('|');
  // Per-thermometer std dev plus the global temperature range across ALL frames. Computing the
  // Y-axis domain from the full playback (not the current frame's values) keeps the temperature
  // axis fixed during playback instead of rescaling frame-to-frame.
  const { stdDevById, tempsById, tempRange } = useMemo(() => {
    const map = new Map<string, number>();
    // Each thermometer's reading in every sampled frame — the Traces, when that option is on.
    const temps = new Map<string, number[]>();
    let min = Infinity;
    let max = -Infinity;
    if (!thermalData) return { stdDevById: map, tempsById: temps, tempRange: null as [number, number] | null };
    thermometersId.forEach((id) => {
      const thermometer = thermometerMap.get(id);
      if (!thermometer) return;
      const values = thermalData.arrayBuffer.map((buf) =>
        displayTemp(getThermometerValue(buf, thermometer), temperatureUnit),
      );
      map.set(id, stdDev(values));
      temps.set(id, values);
      values.forEach((t) => {
        if (t < min) min = t;
        if (t > max) max = t;
      });
    });
    const tempRange: [number, number] | null = Number.isFinite(min) ? [min, max] : null;
    return { stdDevById: map, tempsById: temps, tempRange };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermalData, temperatureUnit, positionsKey]);

  const data: ScatterPoint[] = thermometersId
    .map((id, i) => {
      const thermometer = thermometerMap.get(id);
      const dimmed = emphasis != null && !emphasis.has(id);
      // Per-point label for the tooltip: user-given name, or the positional default ("T1", "T2", …).
      const name = thermometer?.name?.trim() || `T${i + 1}`;
      if (!thermometer) return { id, x: -1, y: 0, c: i, dimmed, error: 0, name };
      const y = displayTemp(thermometer.value ?? 0, temperatureUnit); // showcase thermometer may lack an initial value
      const error = stdDevById.get(id) ?? 0;
      const c = seriesIndex(thermometer, i);
      // Where it stands on the frame as shown (a capture filed turned is shown upright).
      const at = rotatePoint(thermometer.x, thermometer.y, frameRotation);
      if (type === 'X') {
        return { id, x: at.x, y, c, dimmed, error, name };
      } else {
        return { id, x: 1 - at.y, y, c, dimmed, error, name };
      }
    })
    .filter((d) => d.x !== -1);

  // Traces: every sampled frame's reading of each thermometer, a faint dot at the thermometer's position —
  // the app's playback Traces (a column showing the spread the error bar summarizes).
  const tracePoints: TracePoint[] = traces
    ? thermometersId.flatMap((id, i) => {
        const thermometer = thermometerMap.get(id);
        const values = tempsById.get(id);
        if (!thermometer || !values) return [];
        const at = rotatePoint(thermometer.x, thermometer.y, frameRotation);
        const x = type === 'X' ? at.x : 1 - at.y;
        const dimmed = emphasis != null && !emphasis.has(id);
        const c = seriesIndex(thermometer, i);
        return values.map((y) => ({ x, y, c, dimmed }));
      })
    : [];

  const unit = temperatureSymbol(temperatureUnit);
  const labelText = type === 'X' ? 'Width' : 'Height';

  // Round, evenly-spaced ticks so the 1-decimal labels read cleanly (no duplicates).
  // Use the temperature range across all frames so the axis stays fixed during playback;
  // fall back to the current-frame values if the full range isn't available.
  const yValues = data.map((d) => d.y);
  const [yMin, yMax] = tempRange ?? [Math.min(...yValues), Math.max(...yValues)];
  const yAxis = niceTemperatureAxis(yMin, yMax);

  const exportCSV = () =>
    downloadCSV(
      timestampedName(`temperature-${type === 'X' ? 'x' : 'y'}`, 'csv'),
      data.map((d) => ({ position: d.x, [`T (${unit})`]: d.y })),
    );

  return (
    <div className="chart-container" style={{ position: 'relative' }} ref={containerRef}>
      {/* The corner row is there from the start (move / maximize / close); the ☰ — saves and display
          options — joins it once a thermometer plots. */}
      <ChartMenu
        onSavePNG={
          data.length > 0
            ? () =>
                containerRef.current &&
                exportElementToPNG(containerRef.current, timestampedName(`scatter-${type}`, 'png'))
            : undefined
        }
        onExportCSV={data.length > 0 ? exportCSV : undefined}
        maximized={maximized}
        onToggleMaximize={toggleMaximize}
        tracesActive={traces}
        onToggleTraces={data.length > 0 ? () => setTraces(!traces) : undefined}
        overlay={overlay}
        onClose={close}
        controls={{
          lineWidth,
          onLineWidth: setLineWidth,
          errorBars,
          onErrorBars: setErrorBars,
          horizontalGrid,
          onHorizontalGrid: setHorizontalGrid,
          verticalGrid,
          onVerticalGrid: setVerticalGrid,
        }}
      />
      {/* No thermometer yet: the empty axes and grid stay, with the hint inside them. */}
      {data.length === 0 && (
        <ChartEmptyHint>{`Add a thermometer to the image to plot temperature across its ${labelText.toLowerCase()}.`}</ChartEmptyHint>
      )}
      <ResponsiveContainer width="100%" height={'100%'}>
        <ScatterChart margin={CHART_MARGIN}>
          <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid} {...chrome.grid} />

          <XAxis dataKey="x" name="X" type="number" domain={[0, 1]} allowDataOverflow={true} {...chrome.axis}>
            <Label
              content={renderXAxisTitle(
                `${type} (Image ${labelText})`,
                data.length > 0 ? frameLabel : undefined,
                chrome.text,
              )}
            />
          </XAxis>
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

          <Tooltip content={<ScatterTooltip unit={unit} type={type} />} />

          {/* Traces, drawn first so the current frame's symbols sit on top. Inert for the tooltip. */}
          {traces && tracePoints.length > 0 && (
            <Scatter
              isAnimationActive={false}
              data={tracePoints}
              shape={renderTraceSymbol}
              legendType="none"
              tooltipType="none"
            />
          )}

          <Scatter
            isAnimationActive={false}
            data={data}
            line={{
              stroke: chrome.neutral ?? '#888',
              strokeWidth: lineWidth,
              strokeOpacity: emphasis != null ? 0.2 : 1,
            }}
            shape={renderSymbol}
            onMouseEnter={(point: { payload?: ScatterPoint }, _index: number, e: unknown) =>
              seriesHover.enter(point?.payload?.id, e)
            }
            onMouseLeave={seriesHover.leave}
          >
            {errorBars && (
              <ErrorBar dataKey="error" direction="y" width={4} strokeWidth={1} stroke={chrome.neutral ?? '#888'} />
            )}
          </Scatter>
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
};

export default ScatterPlot;
