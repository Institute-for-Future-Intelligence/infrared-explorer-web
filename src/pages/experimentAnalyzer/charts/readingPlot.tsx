// A reading's own chart: one reading — its symbol and its unit — against time, with a curve for every
// instrument on the frame that takes it (utils/readingCharts.ts says which charts there are and what each
// draws). It stands in the Charts grid with the rest, on T(t)'s time axis and playhead, drawn as T(t) is
// (the line's width and the grid are T(t)'s own: chartSettings.line). Which of these charts are on, and
// which kinds of instrument one draws, is kept on the experiment (ChartSettings.readings, .readingsHidden).
// It is not one of the charts that can be laid over the player, and it has no curve-fit tool.

import { useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Customized,
  Label,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from 'recharts';
import { Checkbox } from 'antd';
import useCommonStore, { DEFAULT_LINE_CHART_SETTINGS } from '../../../stores/common';
import { LineChartSettings, LineplotData } from '../../../types';
import { CHART_MARGIN, Y_AXIS_WIDTH } from '../../../utils/constants';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { lineValues } from '../../../utils/lineReadings';
import { ReadingChart, ReadingMember, kindsOn, shownMembers } from '../../../utils/readingCharts';
import { INSTRUMENT_SPECS } from '../../../measure/core/instruments';
import { sensorDecimals, shownValue } from '../../../measure/core/virtualSensors';
import type { SensorCalibration } from '../../../measure/core/virtualSensors';
import { isPerTime, shownPer, useRatePer } from '../instruments/rateUnit';
import { hoverChartSensor } from '../instruments/thermometerReadings';
import { calibrationOf, frameOf, isFahrenheit, readingDash, shownSeries } from '../sensors/sensorReadings';
import { useBoxHeight } from '../sensors/useBoxHeight';
import { useSensors } from '../sensors/sensorStore';
import { stripTick, stripTickScale, stripValueAxis } from '../sensors/stripValueAxis';
import ChartEmptyHint from './chartEmptyHint';
import { chartChrome, renderYAxisTitle } from './chartLabels';
import ChartMenu from './chartMenu';
import { rowAtTime, useChartHoverTime } from './chartHover';
import { ReadoutLabels, SeriesPoint } from './linePlot';
import { sampleInstants, useTimeAxis } from './timeAxis';

// A chart's heading: "ΔT (°C)", "θ, heat flow (°)".
const readingTitle = (chart: Pick<ReadingChart, 'label' | 'sub'>, unit: string) => {
  const symbol = chart.sub ? `${chart.label}, ${chart.sub}` : chart.label;
  return unit ? `${symbol} (${unit})` : symbol;
};

// One curve's readings at the sampled frames, in the unit the core shows them in (a speed per second: the
// chart multiplies by its time unit); null where there is none.
const seriesOf = (
  member: ReadingMember,
  data: LineplotData,
  cal: SensorCalibration,
  fahrenheit: boolean,
): (number | null)[] => {
  const source = member.source;
  if (source.of === 'sensor') return shownSeries(source.sensor, source.channel, data, cal, fahrenheit);
  const { key, quantity } = source.channel;
  return data.arrayBuffer.map((buffer) => {
    const v = lineValues(source.line, frameOf(buffer), cal)[key];
    return Number.isFinite(v) ? shownValue(quantity, v, cal, fahrenheit).value : null;
  });
};

// Point at a curve's instrument on the picture (and in every chart), or stop.
const hover = (member: ReadingMember, on: boolean) => {
  if (member.source.of === 'sensor') hoverChartSensor(member.source.sensor, on);
  else useCommonStore.getState().hoverProfileLine(on ? member.owner : null);
};

type Row = { time: number } & Record<string, number | null>;
const X_AXIS_HEIGHT = 30;
const TICK_LABEL_ROOM = Y_AXIS_WIDTH - 8;

interface Props {
  expId: string;
  chart: ReadingChart;
  thermalData: LineplotData;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  /** The only chart in the grid: it fills the panel already, and has no maximize button. */
  alone?: boolean;
}

const ReadingPlot = ({ expId, chart, thermalData, currFrameIndex, updateFrame, alone = false }: Props) => {
  const maximized = useCommonStore((state) => state.maximizedReading === chart.key);
  const setMaximized = useCommonStore((state) => state.setMaximizedReading);
  const toggle = useCommonStore((state) => state.toggleReadingChart);
  const toggleKind = useCommonStore((state) => state.toggleReadingChartKind);
  // The instant pointed at — on this chart or on another against time (chartHover.ts).
  const [hoverTime, setHoverTime] = useChartHoverTime();
  const containerRef = useRef<HTMLDivElement>(null);
  const { ref: plotRef, height: plotBoxHeight } = useBoxHeight();
  const fahrenheit = isFahrenheit(useCommonStore((state) => state.temperatureUnit));
  const { lineWidth, horizontalGrid, verticalGrid } = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.line ?? DEFAULT_LINE_CHART_SETTINGS,
  );
  const setLine = useCommonStore((state) => state.setLineChartSetting);
  const patch = (p: Partial<LineChartSettings>) => setLine(expId, p);
  const sensors = useSensors(expId);
  const cal = useMemo(() => calibrationOf(sensors), [sensors]);
  const chrome = chartChrome(false);
  // Which kinds of instrument it draws: all of them, until one is unticked in its Show menu.
  const hidden = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.readingsHidden);
  const kinds = kindsOn(chart);
  const members = useMemo(() => shownMembers(chart, hidden), [chart, hidden]);
  // (Two readings of one instrument under one symbol — a differential thermometer's probes — are told apart.)
  const several = members.some((m) => m.nth > 0);
  const curveName = (m: ReadingMember) => (several ? `${m.name} ${m.symbol}` : m.name);
  // Its unit: by the picture's length scale and the page's temperature unit — and, a speed's, by the
  // recording's time unit (instruments/rateUnit.ts), which its ☰ menu sets.
  const per = useRatePer(expId);
  const setRatePer = useCommonStore((state) => state.setRatePer);
  const { unit, factor } = shownPer(chart.quantity, cal, fahrenheit, per);
  const title = readingTitle(chart, unit);

  const { rows, min, max } = useMemo(() => {
    const rows: Row[] = sampleInstants(thermalData).map((time) => ({ time }) as Row);
    let min = Infinity;
    let max = -Infinity;
    for (const member of members) {
      seriesOf(member, thermalData, cal, fahrenheit).forEach((shown, i) => {
        if (!rows[i]) return;
        const v = shown == null ? shown : shown * factor;
        rows[i][member.id] = v;
        if (v == null) return;
        if (v < min) min = v;
        if (v > max) max = v;
      });
    }
    return { rows, min, max };
  }, [members, thermalData, cal, fahrenheit, factor]);

  const maxTime = rows.length ? rows[rows.length - 1].time : 0;
  const timeAxis = useTimeAxis(expId, thermalData, maxTime);
  // The playhead: on the sampled frame the player's frame falls in, as T(t)'s is.
  let playheadIndex = 0;
  if (rows.length) {
    const now = thermalData.timeOf ? thermalData.timeOf(currFrameIndex) : currFrameIndex * thermalData.secondPerFrame;
    const after = rows.findIndex((row) => now < row.time);
    playheadIndex = after === -1 ? rows.length - 1 : Math.max(0, after - 1);
  }
  const playheadAt = rows.length ? rows[playheadIndex].time : 0;

  const valueAxis = stripValueAxis(min, max, plotBoxHeight - CHART_MARGIN.top - CHART_MARGIN.bottom - X_AXIS_HEIGHT);
  const tickScale = stripTickScale(valueAxis, TICK_LABEL_ROOM);
  const crossesZero = !!valueAxis && valueAxis.domain[0] < 0 && valueAxis.domain[1] > 0;
  const written = (v: number) => v.toFixed(sensorDecimals(chart.quantity, v));
  const hoverRow = rowAtTime(rows, hoverTime);
  const hoverPoints: SeriesPoint[] = hoverRow
    ? members.flatMap((m) => {
        const v = hoverRow[m.id];
        return typeof v === 'number' && Number.isFinite(v)
          ? [{ name: curveName(m), color: m.color, value: v, text: written(v) }]
          : [];
      })
    : [];
  const hoverInstant = hoverRow ? timeAxis.instant(hoverRow.time) : null;
  const drawn = rows.length >= 2 && members.length > 0;

  return (
    <div
      className="chart-container"
      style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}
      ref={containerRef}
    >
      <ChartMenu
        onSavePNG={
          drawn
            ? () =>
                containerRef.current && exportElementToPNG(containerRef.current, timestampedName('reading-time', 'png'))
            : undefined
        }
        onExportCSV={
          drawn
            ? () =>
                downloadCSV(
                  timestampedName('reading-time', 'csv'),
                  rows.map((row) => ({
                    time: row.time,
                    ...Object.fromEntries(
                      members.map((m) => [`${curveName(m)} ${title}`, row[m.id] == null ? '' : row[m.id]]),
                    ),
                  })),
                )
            : undefined
        }
        maximized={maximized}
        onToggleMaximize={alone && !maximized ? undefined : () => setMaximized(maximized ? null : chart.key)}
        onClose={() => toggle(expId, chart.key)}
        show={
          kinds.length > 1 && (
            <>
              <span className="chart-menu-label">Show:</span>
              {kinds.map((kind) => (
                <Checkbox
                  key={kind}
                  checked={!hidden?.some((h) => h.chart === chart.key && h.kind === kind)}
                  onChange={() => toggleKind(expId, chart.key, kind)}
                >
                  {INSTRUMENT_SPECS[kind].name}
                </Checkbox>
              ))}
            </>
          )
        }
        controls={{
          ...(isPerTime(chart.quantity) ? { timeUnit: per, onTimeUnit: (v) => setRatePer(expId, v) } : {}),
          horizontalGrid,
          onHorizontalGrid: (v: boolean) => patch({ horizontalGrid: v }),
          verticalGrid,
          onVerticalGrid: (v: boolean) => patch({ verticalGrid: v }),
        }}
      />
      <div ref={plotRef} style={{ flex: '1 1 auto', minHeight: 0, position: 'relative' }}>
        {rows.length < 2 ? (
          <ChartEmptyHint>This reading needs a recording to be drawn over time.</ChartEmptyHint>
        ) : (
          members.length === 0 && (
            <ChartEmptyHint>Tick a kind of instrument in the Show menu to draw it.</ChartEmptyHint>
          )
        )}
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={rows}
            margin={CHART_MARGIN}
            style={{ cursor: 'pointer' }}
            onMouseDown={(s: any) => {
              const t = Number(s?.activeLabel);
              if (s?.activeLabel == null || !Number.isFinite(t)) return;
              updateFrame(thermalData.indexAt ? thermalData.indexAt(t) : Math.floor(t / thermalData.secondPerFrame));
            }}
            onMouseMove={(s: any) => {
              const i = s?.activeTooltipIndex;
              setHoverTime(typeof i === 'number' && i >= 0 ? (rows[i]?.time ?? null) : null);
            }}
            onMouseLeave={() => setHoverTime(null)}
          >
            <CartesianGrid horizontal={horizontalGrid} vertical={verticalGrid} {...chrome.grid} />
            <XAxis
              dataKey="time"
              type="number"
              domain={[0, maxTime]}
              ticks={timeAxis.ticks}
              allowDecimals={false}
              tickFormatter={timeAxis.tickFormatter}
            >
              <Label value={timeAxis.title} offset={-5} position="bottom" />
            </XAxis>
            <YAxis
              type="number"
              domain={valueAxis ? valueAxis.domain : ['auto', 'auto']}
              ticks={valueAxis?.ticks}
              interval={valueAxis ? 0 : undefined}
              width={Y_AXIS_WIDTH}
              tickFormatter={stripTick(valueAxis)}
              tick={{ fontSize: `${tickScale}em` }}
            >
              <Label content={renderYAxisTitle(title, chrome.text)} />
            </YAxis>
            {crossesZero && <ReferenceLine y={0} stroke="#8c8c8c" strokeWidth={1} strokeDasharray="5 4" />}
            {hoverRow && <ReferenceLine x={hoverRow.time} stroke="#8c8c8c" strokeWidth={1} />}
            <ReferenceLine x={playheadAt} stroke="orange" strokeWidth={2} />
            {members.map((m) => (
              <Line
                key={m.id}
                type="monotone"
                dataKey={m.id}
                name={curveName(m)}
                stroke={m.color}
                strokeDasharray={readingDash(m.nth)}
                strokeWidth={lineWidth}
                dot={false}
                legendType="none"
                isAnimationActive={false}
                connectNulls
                onMouseEnter={() => hover(m, true)}
                onMouseLeave={() => hover(m, false)}
              />
            ))}
            {hoverRow && (
              <Customized
                component={(rc: any) => (
                  <ReadoutLabels
                    {...rc}
                    playhead={null}
                    hover={hoverPoints.length > 0 ? { atX: hoverRow.time, points: hoverPoints } : null}
                    hoverAxis={hoverInstant != null ? { atX: hoverRow.time, label: hoverInstant } : null}
                    onPlayer={false}
                    unitText={unit}
                  />
                )}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default ReadingPlot;
