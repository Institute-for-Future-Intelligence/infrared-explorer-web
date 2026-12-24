// dT/dt: how fast every thermometer's temperature changes, against time.
//
// T(t)'s companion (ExperimentGraphOption.rate; user, 2026-12-20): each thermometer a curve in its own
// color, all on one axis and one time axis — the same quantity in the same unit is read by comparing the
// curves, which a strip for each thermometer under T(t) did not let one do. Every thermometer on the frame
// is drawn, as T(t) draws every thermometer's temperature; which of them shows its rate on its LABEL is
// another matter (a thermometer's menu, Reading).
//
// The numbers are the thermometer's own `rate` reading (measure/core/virtualSensors.ts: the slope of a
// line through the samples about each instant, of the temperature the thermometer reads), off the log
// every chart and the label share (sensors/sensorReadings.ts sensorLog) — so the chart, the label and the
// AI's overview say the same number in the same unit.

import { useDeferredValue, useMemo, useRef, useState } from 'react';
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
import useCommonStore, { DEFAULT_LINE_CHART_SETTINGS } from '../../../stores/common';
import { ExperimentGraphOption, LineChartSettings, LineplotData } from '../../../types';
import { CHART_MARGIN, Y_AXIS_WIDTH, seriesColor } from '../../../utils/constants';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { sensorChannels, sensorDecimals, shownValue } from '../../../measure/core/virtualSensors';
import { rateFactor, rateUnitText, useRatePer } from '../instruments/rateUnit';
import { RATE, useThermometerSensors } from '../instruments/thermometerReadings';
import { calibrationOf, isFahrenheit, shownSeries } from '../sensors/sensorReadings';
import { useBoxHeight } from '../sensors/useBoxHeight';
import { useSensors } from '../sensors/sensorStore';
import { stripTick, stripTickScale, stripValueAxis } from '../sensors/stripValueAxis';
import ChartEmptyHint from './chartEmptyHint';
import { hitCurveProps, useEmphasizedThermometers, useSeriesHover } from './chartEmphasis';
import { chartChrome, renderYAxisTitle } from './chartLabels';
import ChartMenu from './chartMenu';
import { rowAtTime, useChartHoverTime } from './chartHover';
import { ReadoutLabels, SeriesPoint } from './linePlot';
import { sampleInstants, useTimeAxis } from './timeAxis';
import { useChartClose, useChartMaximize, useChartOverlay } from './useChartOverlay';

interface Props {
  expId: string;
  /** The sampled frames every time chart shares. */
  thermalData: LineplotData;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  /** The only chart in the Charts grid: it has the panel to itself, and no maximize button. */
  alone?: boolean;
}

/** One thermometer's dT/dt. */
interface Curve {
  /** The thermometer's id: its column in the rows, and what a hover on the curve names. */
  id: string;
  name: string;
  color: string;
}

type Row = { time: number } & Record<string, number | null>;

// What recharts' X axis takes under the plot (its default height).
const X_AXIS_HEIGHT = 30;
// What the value axis has for a tick's label: its width less the tick's own mark and the gap after it.
const TICK_LABEL_ROOM = Y_AXIS_WIDTH - 8;
// A slope is of three samples at the least (the core's rule).
const FEWEST_SAMPLES = 3;

const RatePlot = ({ expId, thermalData, currFrameIndex, updateFrame, alone = false }: Props) => {
  // The time unit the rates are written per: a second, a minute or an hour (instruments/rateUnit.ts).
  const per = useRatePer(expId);
  // The instant pointed at — on this chart or on another against time (chartHover.ts): the grey column
  // and its readings.
  const [hoverTime, setHoverTime] = useChartHoverTime();
  const containerRef = useRef<HTMLDivElement>(null);
  const { ref: plotRef, height: plotBoxHeight } = useBoxHeight();
  const unit = useCommonStore((state) => state.temperatureUnit);
  const fahrenheit = isFahrenheit(unit);
  // Drawn as T(t) is: the two charts share the line's width and the grid (chartSettings.line).
  const { lineWidth, horizontalGrid, verticalGrid } = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.line ?? DEFAULT_LINE_CHART_SETTINGS,
  );
  const setLine = useCommonStore((state) => state.setLineChartSetting);
  const patch = (p: Partial<LineChartSettings>) => setLine(expId, p);
  const setRatePer = useCommonStore((state) => state.setRatePer);
  // Every thermometer, read as the sensor the arithmetic takes it for. (A drag moves one at every pointer
  // move; the curves follow a beat behind so the drag itself stays smooth.)
  const liveThermometers = useThermometerSensors(expId);
  const thermometers = useDeferredValue(liveThermometers);
  // (The picture's own scale, though a rate is no length: the log the label reads is kept by it.)
  const sensors = useSensors(expId);
  const cal = useMemo(() => calibrationOf(sensors), [sensors]);
  const emphasized = useEmphasizedThermometers();
  const seriesHover = useSeriesHover('thermometer');
  const overlay = useChartOverlay(expId, ExperimentGraphOption.rate);
  const { maximized, toggle: toggleMaximize } = useChartMaximize(ExperimentGraphOption.rate, overlay.active, alone);
  const close = useChartClose(expId, ExperimentGraphOption.rate);
  const chrome = chartChrome(overlay.active);

  // The rows recharts draws: one per sampled frame, a column per thermometer — in the unit a rate is shown
  // in. Rebuilt when a thermometer is moved, added or renamed, not on a playback frame.
  const { curves, rows, unitText, min, max } = useMemo(() => {
    const times = sampleInstants(thermalData);
    const rows: Row[] = times.map((time) => ({ time }) as Row);
    const curves: Curve[] = [];
    let min = Infinity;
    let max = -Infinity;
    thermometers.forEach((sensor, place) => {
      const channel = sensorChannels(sensor).find((c) => c.key === RATE);
      if (!channel) return;
      curves.push({ id: sensor.id, name: sensor.name ?? `T${place + 1}`, color: seriesColor(sensor, place) });
      shownSeries(sensor, channel, thermalData, cal, fahrenheit).forEach((perSecond, i) => {
        const v = perSecond == null ? perSecond : perSecond * rateFactor(per);
        if (!rows[i]) return;
        rows[i][sensor.id] = v;
        if (v == null) return;
        if (v < min) min = v;
        if (v > max) max = v;
      });
    });
    return { curves, rows, unitText: rateUnitText(shownValue('rate', 0, cal, fahrenheit).unit, per), min, max };
  }, [thermometers, thermalData, cal, fahrenheit, per]);

  const maxTime = rows.length ? rows[rows.length - 1].time : 0;
  const timeAxis = useTimeAxis(expId, thermalData, maxTime);

  // The sampled row at (or just before) the frame on screen: where the orange line stands, as on T(t).
  let playheadIndex = 0;
  if (rows.length) {
    const now = thermalData.timeOf ? thermalData.timeOf(currFrameIndex) : currFrameIndex * thermalData.secondPerFrame;
    const after = rows.findIndex((row) => now < row.time);
    playheadIndex = after === -1 ? rows.length - 1 : Math.max(0, after - 1);
  }
  const playheadAt = rows.length ? rows[playheadIndex].time : 0;

  // Evenly spaced round ticks for the height the plot has (sensors/stripValueAxis.ts), every one written —
  // smaller where the longest ("-0.004") would not stand whole in the axis's width.
  const valueAxis = stripValueAxis(min, max, plotBoxHeight - CHART_MARGIN.top - CHART_MARGIN.bottom - X_AXIS_HEIGHT);
  const tickScale = stripTickScale(valueAxis, TICK_LABEL_ROOM);
  const crossesZero = !!valueAxis && valueAxis.domain[0] < 0 && valueAxis.domain[1] > 0;

  // A rate as its readout writes it: signed, to the figures the label on the frame writes it to.
  const written = (v: number) => {
    const text = v.toFixed(sensorDecimals('rate', v));
    return `${v > 0 && Number(text) !== 0 ? '+' : ''}${text}`;
  };
  const hoverRow = rowAtTime(rows, hoverTime);
  const hoverPoints: SeriesPoint[] = hoverRow
    ? curves.flatMap((curve) => {
        const v = hoverRow[curve.id];
        return typeof v === 'number' && Number.isFinite(v)
          ? [{ name: curve.name, color: curve.color, value: v, text: written(v) }]
          : [];
      })
    : [];
  const hoverInstant = hoverRow ? timeAxis.instant(hoverRow.time) : null;

  // The thermometers pointed at or selected stand out and the rest fade — while one of them is drawn here.
  const emphasis = emphasized && curves.some((c) => emphasized.has(c.id)) ? emphasized : null;

  const drawable = rows.length >= FEWEST_SAMPLES;
  const exportCSV = () =>
    downloadCSV(
      timestampedName('rate-time', 'csv'),
      rows.map((row) => ({
        time: row.time,
        ...Object.fromEntries(
          curves.map((curve) => {
            const v = row[curve.id];
            return [`${curve.name} dT/dt (${unitText})`, v == null ? '' : Number(v.toFixed(5))];
          }),
        ),
      })),
    );

  return (
    <div
      className="chart-container"
      style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}
      ref={containerRef}
    >
      <ChartMenu
        onSavePNG={() =>
          containerRef.current && exportElementToPNG(containerRef.current, timestampedName('rateplot', 'png'))
        }
        onExportCSV={curves.length > 0 && drawable ? exportCSV : undefined}
        maximized={maximized}
        onToggleMaximize={toggleMaximize}
        overlay={overlay}
        onClose={close}
        controls={{
          lineWidth,
          onLineWidth: (v: number) => patch({ lineWidth: v }),
          timeUnit: per,
          onTimeUnit: (v) => setRatePer(expId, v),
          horizontalGrid,
          onHorizontalGrid: (v: boolean) => patch({ horizontalGrid: v }),
          verticalGrid,
          onVerticalGrid: (v: boolean) => patch({ verticalGrid: v }),
        }}
      />
      <div ref={plotRef} style={{ flex: '1 1 auto', minHeight: 0, position: 'relative' }}>
        {/* Nothing to draw: the axes and the grid stay, with the hint inside them (as on T(t)). */}
        {(curves.length === 0 || !drawable) && (
          <ChartEmptyHint>
            {curves.length === 0
              ? 'Add a thermometer to the image to plot how fast its temperature changes.'
              : 'A rate of change needs a recording of three frames or more.'}
          </ChartEmptyHint>
        )}
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={rows}
            margin={CHART_MARGIN}
            style={{ cursor: 'pointer' }}
            // A press goes to that instant of the recording, as on T(t).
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
              {...chrome.axis}
            >
              <Label value={timeAxis.title} offset={-5} position="bottom" {...chrome.text} />
            </XAxis>
            <YAxis
              type="number"
              domain={valueAxis ? valueAxis.domain : ['auto', 'auto']}
              ticks={valueAxis?.ticks}
              // (Every tick written: they were chosen to have room.)
              interval={valueAxis ? 0 : undefined}
              width={Y_AXIS_WIDTH}
              tickFormatter={stripTick(valueAxis)}
              {...chrome.axis}
              tick={{ ...(chrome.axis.tick ?? {}), fontSize: `${tickScale}em` }}
            >
              <Label content={renderYAxisTitle(`dT/dt (${unitText})`, chrome.text)} />
            </YAxis>

            {/* Neither warming nor cooling: the line the sign of a rate is read against. */}
            {crossesZero && (
              <ReferenceLine y={0} stroke={chrome.neutral ?? '#8c8c8c'} strokeWidth={1} strokeDasharray="5 4" />
            )}
            {/* The grey line the pointer follows, under the orange one of the frame on screen. */}
            {hoverRow && <ReferenceLine x={hoverRow.time} stroke={chrome.neutral ?? '#8c8c8c'} strokeWidth={1} />}
            <ReferenceLine x={playheadAt} stroke="orange" strokeWidth={2} />

            {/* Each thermometer's hit band (chartEmphasis hitCurveProps): pointing at its curve, or within
                a few pixels of it, hovers the thermometer. Under the visible curves. */}
            {curves.map((curve) => (
              <Line
                key={`hit-${curve.id}`}
                type="monotone"
                dataKey={curve.id}
                {...hitCurveProps(lineWidth)}
                {...seriesHover.on(curve.id)}
              />
            ))}
            {curves.map((curve) => {
              const strong = emphasis?.has(curve.id) ?? false;
              return (
                <Line
                  key={curve.id}
                  type="monotone"
                  dataKey={curve.id}
                  name={curve.name}
                  stroke={curve.color}
                  strokeWidth={strong ? lineWidth + 1 : lineWidth}
                  strokeOpacity={emphasis != null && !strong ? 0.2 : 1}
                  dot={false}
                  legendType="none"
                  isAnimationActive={false}
                  {...seriesHover.on(curve.id)}
                />
              );
            })}

            {/* The readings at the instant under the pointer, beside the curves, and that instant in a chip
                on the axis — T(t)'s own readout (linePlot.tsx ReadoutLabels), in a rate's unit. */}
            {hoverRow && (
              <Customized
                component={(rc: any) => (
                  <ReadoutLabels
                    {...rc}
                    playhead={null}
                    hover={hoverPoints.length > 0 ? { atX: hoverRow.time, points: hoverPoints } : null}
                    hoverAxis={hoverInstant != null ? { atX: hoverRow.time, label: hoverInstant } : null}
                    onPlayer={overlay.active}
                    unitText={unitText}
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

export default RatePlot;
