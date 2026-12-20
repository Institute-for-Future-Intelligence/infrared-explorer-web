import { ReactNode, useDeferredValue, useMemo } from 'react';
import {
  CartesianGrid,
  Customized,
  Label,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import useCommonStore from '../../../stores/common';
import { LineplotData } from '../../../types';
import { seriesColor } from '../../../utils/constants';
import { CurveFit } from '../../../utils/curveFit';
import { formatTransportTime } from '../../../utils/frameTime';
import {
  SENSOR_SPECS,
  SensorChannel,
  VirtualSensor,
  formatSensorValue,
  loggedChannels,
  sensorChannels,
  sensorDecimals,
  shownValue,
  withLogged,
} from '../../../measure/core/virtualSensors';
import { chartChrome, renderYAxisTitle, TOOLTIP_BG } from '../charts/chartLabels';
import FitCurves from '../charts/fitCurves';
import {
  STRIP_Y_AXIS_WIDTH,
  calibrationOf,
  frameOf,
  isFahrenheit,
  liveReading,
  readingDash,
  sensorLog,
  shownSeries,
  stripAxis,
  stripCurveId,
  waitsFor,
} from './sensorReadings';
import { isToggleClick } from '../frameItemSelection';
import {
  TEMPERATURE,
  hoverChartSensor,
  isThermometerSensor,
  onOwnChart,
  placeInStore,
  selectChartSensor,
  updateChartSensor,
  useChartEmphasis,
  useChartSensors,
} from '../instruments/thermometerReadings';
import { onDark, sensorLabel } from './sensorStore';
import { stripAxisTitle, stripTick, stripTickScale, stripValueAxis } from './stripValueAxis';
import { useBoxHeight } from './useBoxHeight';

/** One line of a strip: one reading of one sensor. */
interface Curve {
  id: string;
  sensor: VirtualSensor;
  place: number;
  channel: SensorChannel;
  /** "S1 ΔT". */
  name: string;
  color: string;
  dash?: string;
  unit: string;
  /** Which of its sensor's strips it is drawn in: a temperature and a difference do not share an axis. */
  axis: string;
}

/** One sensor's row: its heading, and under it a strip for each unit its drawn readings are in. */
interface Row {
  sensor: VirtualSensor;
  place: number;
  strips: { axis: string; curves: Curve[] }[];
}

// A time tick of the rows' own axis: to four figures.
const tidy = (v: number) => String(Number(v.toPrecision(4)));

// The band over a strip's plot where its value axis says what it is of ("ΔT (°C)"), as every chart's does.
const STRIP_TITLE_BAND = 22;
// Under a strip: room for the half of a tick's label that hangs below the lowest tick.
const STRIP_FOOT = 7;
// What the time axis's ticks take under the last strip, where the strips write them themselves.
const TIME_TICKS_HEIGHT = 34;

/** The least and the greatest of what a strip draws, over the whole run (±Infinity: nothing read). */
const stripRange = (table: Record<string, number | null>[], curves: Curve[]): [number, number] => {
  let min = Infinity;
  let max = -Infinity;
  for (const line of table)
    for (const curve of curves) {
      const v = line[curve.id];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  return [min, max];
};

/**
 * A strip's box, measured: its value axis is made for the height it has (stripValueAxis.ts) — a strip is
 * a few dozen pixels tall among many, and the whole chart when it is the only thing T(t) has to draw.
 */
const StripBox = ({ children }: { children: (height: number) => ReactNode }) => {
  const { ref, height } = useBoxHeight();
  return (
    <div className="vsensor-log-plot" ref={ref}>
      {children(height)}
    </div>
  );
};

const StripTooltip = ({
  active,
  payload,
  label,
  curves,
  timeLabel,
}: {
  active?: boolean;
  payload?: { dataKey?: string | number; value?: number }[];
  label?: number;
  curves: Curve[];
  timeLabel: (t: number) => string;
}) => {
  if (!active || !payload?.length || label == null) return null;
  return (
    // One row: the strips are synced, so every sensor's strip shows its own at once, and each is short.
    // (Whose reading it is, the row's heading says.)
    <div className="vsensor-log-tip" style={{ background: TOOLTIP_BG }}>
      <span className="vsensor-log-tip-time">{timeLabel(label)}</span>
      {payload.map((entry) => {
        const curve = curves.find((c) => c.id === entry.dataKey);
        if (!curve || typeof entry.value !== 'number') return null;
        const text = entry.value.toFixed(sensorDecimals(curve.channel.quantity, entry.value));
        return (
          <span key={curve.id} className="vsensor-log-tip-entry" style={{ color: curve.color }}>
            {curve.channel.label} <b>{`${curve.channel.signed && entry.value > 0 ? '+' : ''}${text}`}</b> {curve.unit}
          </span>
        );
      })}
    </div>
  );
};

/** The time axis the strips are drawn on, when the chart they stand under has one of its own to keep to. */
export interface StripTimeAxis {
  /** The last instant, in the recording's seconds: the axis runs from 0 to it. */
  max: number;
  /** The sampled frames' instants as that chart writes them, so a strip's points stand on its columns. */
  times?: number[];
  ticks?: number[];
  tickFormatter?: (t: number) => string;
  /** An instant written out, for the hover readout. */
  label: (t: number) => string;
}

/**
 * The curve fit of the chart the rows stand under, as far as the strips go: the window it is over, each
 * strip reading's fit, and the drag that picks the window — the same drag as on the plot above.
 */
export interface StripFits {
  /** The window, on the time axis. */
  lo: number;
  hi: number;
  /** A window narrower than the whole run is picked: it is marked in every strip. */
  windowed: boolean;
  /** Each strip reading's fit by its curve's id (stripCurveId); null where the window gave none. */
  byCurve: ReadonlyMap<string, CurveFit | null>;
  /** A press, a move and a release on a strip, each with the instant under the pointer; and leaving it. */
  press: (instant: unknown, e?: { preventDefault?: () => void }) => void;
  move: (instant: unknown) => void;
  release: (instant: unknown) => void;
  leave: () => void;
}

interface Props {
  expId: string;
  /** The sampled frames every chart shares. */
  thermalData: LineplotData;
  /** The frame on screen: what each reading is now, beside its symbol. */
  buffer?: ArrayBuffer;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  /** Drawn over the picture (the chart is on the player): light words on no ground. */
  onPlayer?: boolean;
  /**
   * Readings that are drawn somewhere else than in their sensor's own strip — the time chart's common
   * temperature axis takes the temperatures. They are still switched on and off here.
   */
  elsewhere?: (channel: SensorChannel) => boolean;
  /** The time axis of the chart the rows stand under; without one they make their own. */
  timeAxis?: StripTimeAxis;
  /** Whether the last strip writes the time axis's ticks under itself. */
  showTimeTicks?: boolean;
  /** Room at the first heading's right end for a chart's corner buttons. */
  cornerRoom?: boolean;
  /** Put at the end of the first heading (the key that adds a sensor). */
  firstHeadEnd?: ReactNode;
  /** The id the strips' hover is synced by (recharts syncId), where another chart shares it. */
  syncId?: string;
  /** Where the orange line stands, in seconds, when the chart above has its own way of placing it. */
  playheadAt?: number;
  /** The sampled frame the pointer is over in a strip (null: none), for the chart above to follow. */
  onHover?: (index: number | null) => void;
  /** While the chart above has its curve fit on: the strips' share of it. A drag then picks the window. */
  fits?: StripFits | null;
}

/**
 * The sensors' rows of a time chart: for each virtual sensor on the frame — and each thermometer that shows
 * more than its temperature (instruments/thermometerReadings.ts: it is read as a sensor here) — a heading — its name in its
 * colour, the instrument it is, and EVERY reading it takes as a key with what it reads on the frame on
 * screen — and under it its own strip, with the readings switched on as curves (readings of another unit
 * in a second strip). A press on a key switches that reading on or off on the chart: any number of them,
 * none included — the sensor is still read, and its heading stays to switch one on again. Which reading
 * the sensor's LABEL shows is another matter (its menu's Reading): the two are picked apart (user,
 * 2026-12-17; docs/instruments-architecture-plan.md §4.5). Two sensors never share an axis: "ΔT" is a
 * different thing on a differential thermometer, a ring and an edge (user, 2026-12-15: one strip per
 * sensor). The strips stand one over another on one time axis; the orange line is the frame on screen,
 * and a press on a strip goes there. While the chart above fits its curves (`fits`), each strip's readings
 * are fitted with them — a front's position against √t — and drawn dashed over the reading. Null while no
 * sensor that reads anything is on the frame.
 */
const SensorRows = ({
  expId,
  thermalData,
  buffer,
  currFrameIndex,
  updateFrame,
  onPlayer = false,
  elsewhere,
  timeAxis,
  showTimeTicks = true,
  cornerRoom = false,
  firstHeadEnd,
  syncId,
  playheadAt,
  onHover,
  fits,
}: Props) => {
  const liveSensors = useChartSensors(expId);
  // A drag changes a sensor at every move; the curves follow a beat behind so the drag itself stays smooth.
  const sensors = useDeferredValue(liveSensors);
  const unit = useCommonStore((s) => s.temperatureUnit);
  const fahrenheit = isFahrenheit(unit);
  const emphasis = useChartEmphasis();
  const chrome = chartChrome(onPlayer);
  const cal = useMemo(() => calibrationOf(sensors), [sensors]);

  // The rows, and the table recharts draws their curves from: one line of it per sampled frame.
  const built = useMemo(() => {
    const rows: Row[] = [];
    const table: Record<string, number | null>[] = [];
    sensors.forEach((sensor, index) => {
      if (!SENSOR_SPECS[sensor.kind].channels.length) return;
      const place = placeInStore(sensors, index);
      const row: Row = { sensor, place, strips: [] };
      rows.push(row);
      const channels = loggedChannels(sensor).filter((c) => !elsewhere?.(c));
      if (!channels.length) return;
      const log = sensorLog(sensor, thermalData, cal);
      if (!table.length) log.times.forEach((t, i) => table.push({ t: timeAxis?.times?.[i] ?? Number(t.toFixed(2)) }));
      channels.forEach((channel) => {
        const id = stripCurveId(sensor, channel);
        const shownUnit = shownValue(channel.quantity, 0, cal, fahrenheit).unit;
        const axis = stripAxis(channel, shownUnit);
        let strip = row.strips.find((s) => s.axis === axis);
        if (!strip) {
          strip = { axis, curves: [] };
          row.strips.push(strip);
        }
        strip.curves.push({
          id,
          sensor,
          place,
          channel,
          name: `${sensorLabel(sensor, place)} ${channel.label}`,
          color: seriesColor(sensor, place),
          dash: readingDash(strip.curves.length),
          unit: shownUnit,
          axis,
        });
        const series = shownSeries(sensor, channel, thermalData, cal, fahrenheit);
        table.forEach((line, i) => {
          line[id] = series[i] ?? null;
        });
      });
    });
    return { rows, table };
    // (`elsewhere` is a rule, not data: the chart that gives it gives the same one every time.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensors, thermalData, cal, fahrenheit, timeAxis?.times]);

  const { rows, table } = built;
  if (rows.length === 0) return null;

  const frame = frameOf(buffer);
  const live = new Map(
    rows.map((r) => [r.sensor.id, liveReading(r.sensor, frame, cal, thermalData, currFrameIndex)] as const),
  );
  // (A sensor with nothing to draw has no row: pointing at it dims none of the others.)
  const emphasized = emphasis && rows.some((r) => emphasis.has(r.sensor.id)) ? emphasis : null;

  const ownMax = table.length ? (table[table.length - 1].t as number) : 0;
  const maxTime = timeAxis?.max ?? ownMax;
  const long = maxTime >= 600;
  const timeTick = timeAxis?.tickFormatter ?? ((t: number) => (long ? formatTransportTime(t) : tidy(t)));
  const timeLabel = timeAxis?.label ?? ((t: number) => (long ? formatTransportTime(t) : `${t.toFixed(1)} s`));
  const playhead =
    playheadAt ??
    (thermalData.timeOf ? thermalData.timeOf(currFrameIndex) : currFrameIndex * thermalData.secondPerFrame);
  const seek = (s: { activeLabel?: string | number } | null) => {
    const t = Number(s?.activeLabel);
    if (!Number.isFinite(t)) return;
    updateFrame(thermalData.indexAt ? thermalData.indexAt(t) : Math.floor(t / thermalData.secondPerFrame));
  };
  // Switch one reading of a sensor on or off on the chart. (The sensor as it is now, not the deferred copy
  // the curves are drawn from.)
  const toggle = (id: string, key: string, on: boolean) => {
    const sensor = liveSensors.find((s) => s.id === id);
    if (sensor) updateChartSensor(expId, withLogged(sensor, key, on));
  };
  const lastStrip = [...rows].reverse().find((r) => r.strips.length > 0);

  return (
    <div className="vsensor-log-strips">
      {rows.map((row, n) => {
        const { sensor, place } = row;
        const dim = emphasized != null && !emphasized.has(sensor.id);
        const spec = SENSOR_SPECS[sensor.kind];
        const values = live.get(sensor.id)?.values;
        const drawn = new Set(loggedChannels(sensor).map((c) => c.key));
        const curveOf = (key: string) => row.strips.flatMap((s) => s.curves).find((c) => c.channel.key === key);
        return (
          <div
            key={sensor.id}
            className={`vsensor-log-sensor${row.strips.length ? '' : ' is-bare'}`}
            // (A row that is its heading alone takes the heading's height and no more.)
            style={{ flexGrow: row.strips.length }}
          >
            {/* Whose row this is: the sensor's name in its colour, the instrument it is, and each of its
                readings with what it reads on the frame on screen — lit while the chart draws it. Pointing
                at the heading points at the sensor on the picture; a click selects it. */}
            <div
              className={`vsensor-hit vsensor-log-head${n === 0 && cornerRoom ? ' is-first' : ''}${dim ? ' is-dim' : ''}`}
              onPointerEnter={() => hoverChartSensor(sensor, true)}
              onPointerLeave={() => hoverChartSensor(sensor, false)}
              onClick={(e) => selectChartSensor(sensor, isToggleClick(e))}
            >
              <span
                className="vsensor-log-name"
                style={{
                  // (Over the picture a dark series colour is lightened, as it is on the sensor's own label.)
                  color: onPlayer ? onDark(seriesColor(sensor, place)) : seriesColor(sensor, place),
                }}
              >
                {sensorLabel(sensor, place)}
              </span>
              <span className="vsensor-log-kind">{spec.name}</span>
              {sensorChannels(sensor).map((channel) => {
                // (A thermometer's dT/dt is the dT/dt chart's, with every other thermometer's: no key here.)
                if (onOwnChart(sensor, channel)) return null;
                const on = drawn.has(channel.key);
                const value = values?.[channel.key] ?? NaN;
                const waits = waitsFor(sensor, channel, cal);
                const curve = curveOf(channel.key);
                const above = !!elsewhere?.(channel);
                const where = above ? ' with the temperatures above' : '';
                // A thermometer's temperature is the curve it always has: there is nothing to switch.
                const always = isThermometerSensor(sensor) && channel.key === TEMPERATURE;
                // (A reading drawn on the chart above is told from its sensor's others there by its dash too.)
                const dash = above
                  ? readingDash(
                      loggedChannels(sensor)
                        .filter((c) => elsewhere?.(c))
                        .findIndex((c) => c.key === channel.key),
                    )
                  : curve?.dash;
                return (
                  <button
                    key={channel.key}
                    type="button"
                    className={`vsensor-log-entry vsensor-log-pick${on ? ' is-on' : ''}${always ? ' is-always' : ''}`}
                    // (Not `disabled`: a press on it still selects the sensor, as anywhere on the heading.)
                    aria-disabled={!!waits && !on}
                    aria-pressed={on}
                    title={
                      always
                        ? `${channel.name} — the thermometer’s own curve${where}`
                        : waits && !on
                          ? waits
                          : on
                            ? `${channel.name} — drawn${where}; click to take it off the chart`
                            : `${channel.name} — click to draw it${where}`
                    }
                    onClick={(e) => {
                      // (Either way the press still selects whose row it is, as anywhere on the heading.)
                      if (always || (waits && !on)) return;
                      e.stopPropagation();
                      toggle(sensor.id, channel.key, !on);
                    }}
                  >
                    {/* The line it is drawn as: its sensor's colour, and — where its strip holds several —
                        its own dash. */}
                    {on ? (
                      <svg width={14} height={8} aria-hidden>
                        <path
                          d="M1 4H13"
                          stroke={seriesColor(sensor, place)}
                          strokeWidth={2.5}
                          strokeDasharray={dash}
                          fill="none"
                        />
                      </svg>
                    ) : null}
                    <span className="vsensor-log-symbol">{channel.label}</span>
                    <span className="vsensor-log-now">
                      {Number.isFinite(value) ? formatSensorValue(channel, value, cal, fahrenheit) : '—'}
                    </span>
                  </button>
                );
              })}
              {n === 0 ? firstHeadEnd : null}
            </div>
            {row.strips.map((strip, k) => {
              const last = showTimeTicks && lastStrip === row && strip === row.strips[row.strips.length - 1];
              const range = stripRange(table, strip.curves);
              const title = stripAxisTitle(strip.curves.map((c) => ({ label: c.channel.label, unit: c.unit })));
              return (
                <StripBox key={strip.axis}>
                  {(height) => {
                    // Evenly spaced ticks, as many as this strip's height has room for, every one written.
                    const valueAxis = stripValueAxis(
                      range[0],
                      range[1],
                      height - STRIP_TITLE_BAND - (last ? TIME_TICKS_HEIGHT : STRIP_FOOT),
                    );
                    return (
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart
                          data={table}
                          syncId={syncId ?? `vsensor-${expId}`}
                          margin={{ top: STRIP_TITLE_BAND, right: 20, bottom: last ? 4 : STRIP_FOOT, left: 0 }}
                          // (A crosshair while the fit is on: a drag picks its window, as on the plot above.)
                          style={{ cursor: fits ? 'crosshair' : 'pointer' }}
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          onMouseDown={(s: any, e?: { preventDefault?: () => void }) =>
                            fits ? fits.press(s?.activeLabel, e) : seek(s)
                          }
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          onMouseMove={(s: any) => {
                            const i = s?.activeTooltipIndex;
                            onHover?.(typeof i === 'number' && i >= 0 ? i : null);
                            fits?.move(s?.activeLabel);
                          }}
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          onMouseUp={(s: any) => fits?.release(s?.activeLabel)}
                          onMouseLeave={() => {
                            onHover?.(null);
                            fits?.leave();
                          }}
                        >
                          <CartesianGrid {...chrome.grid} />
                          {/* The fit's window, where one is picked: the same band as on the plot above. */}
                          {fits?.windowed && (
                            <ReferenceArea
                              x1={fits.lo}
                              x2={fits.hi}
                              fill="rgba(19,124,124,0.12)"
                              stroke="rgba(19,124,124,0.55)"
                              strokeDasharray="3 3"
                              ifOverflow="hidden"
                            />
                          )}
                          <XAxis
                            dataKey="t"
                            type="number"
                            domain={[0, maxTime]}
                            ticks={timeAxis?.ticks}
                            hide={!last}
                            tickFormatter={timeTick}
                            {...chrome.axis}
                          />
                          <YAxis
                            type="number"
                            domain={valueAxis ? valueAxis.domain : ['auto', 'auto']}
                            ticks={valueAxis?.ticks}
                            // (Every tick written: they were chosen to have room.)
                            interval={valueAxis ? 0 : undefined}
                            width={STRIP_Y_AXIS_WIDTH}
                            tickFormatter={stripTick(valueAxis)}
                            {...chrome.axis}
                            // (Smaller where the longest label would not stand whole in the axis's width.)
                            tick={{
                              ...(chrome.axis.tick ?? {}),
                              fontSize: `${stripTickScale(valueAxis, STRIP_Y_AXIS_WIDTH - 8)}em`,
                            }}
                          >
                            {/* What the axis is of and in what unit, at its head — as on the plot above. */}
                            <Label content={renderYAxisTitle(title, chrome.text)} />
                          </YAxis>
                          <Tooltip
                            content={<StripTooltip curves={strip.curves} timeLabel={timeLabel} />}
                            isAnimationActive={false}
                            cursor={{ stroke: chrome.neutral ?? '#8c8c8c', strokeWidth: 1 }}
                          />
                          {strip.curves.map((curve) => {
                            const strong = !!emphasized?.has(curve.sensor.id);
                            const faint = emphasized != null && !strong;
                            return (
                              <Line
                                key={curve.id}
                                type="linear"
                                dataKey={curve.id}
                                name={curve.name}
                                stroke={curve.color}
                                strokeWidth={strong ? 3 : 2}
                                strokeOpacity={faint ? 0.3 : 1}
                                strokeDasharray={curve.dash}
                                // A dot at each sample of a short run — and, on any run, at a reading that stands
                                // alone (a front that crossed its temperature in one sampled frame only), which a
                                // line by itself would not draw at all.
                                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                dot={(d: any) => {
                                  const alone =
                                    table[d.index - 1]?.[curve.id] == null && table[d.index + 1]?.[curve.id] == null;
                                  const shown = d.cy != null && d.value != null && (alone || table.length <= 60);
                                  return shown ? (
                                    <circle
                                      key={d.key}
                                      cx={d.cx}
                                      cy={d.cy}
                                      r={alone ? 2.5 : 1.75}
                                      fill={curve.color}
                                      fillOpacity={faint ? 0.3 : 1}
                                    />
                                  ) : (
                                    <g key={d.key} />
                                  );
                                }}
                                activeDot={{ r: 3.5 }}
                                connectNulls={false}
                                isAnimationActive={false}
                              />
                            );
                          })}
                          {/* Each reading's fit over the window, dashed, above its curve. */}
                          {fits && (
                            <Customized
                              // eslint-disable-next-line @typescript-eslint/no-explicit-any
                              component={(rc: any) => (
                                <FitCurves
                                  {...rc}
                                  clipId={`strip-fit-${expId}-${sensor.id}-${k}`.replace(/[^\w-]/g, '_')}
                                  lo={fits.lo}
                                  hi={fits.hi}
                                  curves={strip.curves.map((curve) => ({
                                    id: curve.id,
                                    fit: fits.byCurve.get(curve.id) ?? null,
                                    color: curve.color,
                                    strong: !!emphasized?.has(curve.sensor.id),
                                    faded: emphasized != null && !emphasized.has(curve.sensor.id),
                                  }))}
                                />
                              )}
                            />
                          )}
                          <ReferenceLine x={playhead} stroke="orange" strokeWidth={2} ifOverflow="hidden" />
                        </LineChart>
                      </ResponsiveContainer>
                    );
                  }}
                </StripBox>
              );
            })}
          </div>
        );
      })}
    </div>
  );
};

export default SensorRows;
