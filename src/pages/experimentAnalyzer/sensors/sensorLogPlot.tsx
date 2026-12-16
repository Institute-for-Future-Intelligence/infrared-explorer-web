import { useDeferredValue, useMemo, useRef } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { ExperimentGraphOption, LineplotData } from '../../../types';
import { Y_AXIS_WIDTH, seriesColor } from '../../../utils/constants';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { formatTransportTime } from '../../../utils/frameTime';
import {
  SENSOR_SPECS,
  SensorChannel,
  VirtualSensor,
  formatSensorValue,
  loggedChannels,
  sensorChannels,
  sensorDecimals,
  sensorParam,
  shownValue,
} from '../../../measure/core/virtualSensors';
import ChartMenu, { ChartPlaceholder } from '../charts/chartMenu';
import { useChartClose, useChartMaximize, useChartOverlay } from '../charts/useChartOverlay';
import { chartChrome, TOOLTIP_BG } from '../charts/chartLabels';
import { calibrationOf, frameOf, isFahrenheit, liveReading, sensorLog } from './sensorReadings';
import { onDark, sensorLabel, updateSensor, useSensorUi, useSensors } from './sensorStore';

interface Props {
  expId: string;
  /** The sampled frames every chart shares; null while they load. */
  thermalData: LineplotData | null;
  /** The frame on screen: the readings beside each curve's name, and the table where there is no clock. */
  buffer?: ArrayBuffer;
  currFrameIndex: number;
  updateFrame: (index: number) => void;
  alone?: boolean;
  /** A set of photos: no clock, so no curves — the photo on screen's readings as a table. */
  hideTime?: boolean;
  /** Which frame the table is read from, as the player names it. */
  frameLabel?: string;
}

/** One line of the log: one channel of one sensor. */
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

/** One chart of the log: one sensor's readings of one unit, under that sensor's name. */
interface Strip {
  sensor: VirtualSensor;
  place: number;
  axis: string;
  curves: Curve[];
}

// A sensor's readings share its colour; those in one strip are told apart by their dash.
const DASHES = [undefined, '6 3', '2 3', '8 3 2 3', '12 4', '2 2 6 2'];

// An axis tick: to four figures, so two ticks a twentieth of a degree apart are not written alike.
const tidy = (v: number) => String(Number(v.toPrecision(4)));

const LogTooltip = ({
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
    // (Whose reading it is, the strip's heading says.)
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

/**
 * The Sensor log: what the virtual sensors read, against time — the data logger behind the instruments on
 * the frame. Each sensor has a chart of its own — a strip under its name and what kind of instrument it
 * is, with its ticked readings as curves in its colour (readings of another unit in a second strip under
 * the same name). The strips stand one over another on one time axis, and the orange line is the frame on
 * screen (a press on a chart goes there). Beside each reading's symbol is what it reads now — and, fainter,
 * the sensor's other readings with what THEY read now: a press on one draws it instead (a gradient's heat
 * flux is its slope times a constant, the same curve again, so it is a switch and not a second chart; to
 * draw several at once, tick them in the sensor's settings — and then a press on one draws it alone). Two
 * sensors
 * never share an axis: "ΔT" is a different thing on a differential thermometer, a ring and an edge (user,
 * 2026-12-15: one chart per sensor). Save as CSV takes
 * every reading of every sensor at every sampled frame. Where there is no clock — a single picture, a
 * set of photos — it is the table of what the sensors read on the frame on screen.
 */
const SensorLogPlot = ({
  expId,
  thermalData,
  buffer,
  currFrameIndex,
  updateFrame,
  alone = false,
  hideTime = false,
  frameLabel,
}: Props) => {
  const liveSensors = useSensors(expId);
  // A drag changes a sensor at every move; the curves follow a beat behind so the drag itself stays smooth.
  const sensors = useDeferredValue(liveSensors);
  const unit = useCommonStore((s) => s.temperatureUnit);
  const fahrenheit = isFahrenheit(unit);
  const hoveredId = useSensorUi((s) => s.hoveredId);
  const selectedId = useSensorUi((s) => s.selectedId);
  const hover = useSensorUi((s) => s.hover);
  const select = useSensorUi((s) => s.select);
  const openLibrary = useSensorUi((s) => s.openLibrary);
  const overlay = useChartOverlay(expId, ExperimentGraphOption.sensorLog);
  const { maximized, toggle: toggleMaximize } = useChartMaximize(
    ExperimentGraphOption.sensorLog,
    overlay.active,
    alone,
  );
  const close = useChartClose(expId, ExperimentGraphOption.sensorLog);
  const chrome = chartChrome(overlay.active);
  const containerRef = useRef<HTMLDivElement>(null);

  const cal = useMemo(() => calibrationOf(sensors), [sensors]);
  const timed = !hideTime && !!thermalData && thermalData.arrayBuffer.length >= 2;

  // The curves, and the rows recharts draws them from: one row per sampled frame.
  const built = useMemo(() => {
    const curves: Curve[] = [];
    const rows: Record<string, number | null>[] = [];
    if (!timed || !thermalData) return { curves, rows };
    sensors.forEach((sensor, place) => {
      const channels = loggedChannels(sensor);
      if (!channels.length) return;
      const log = sensorLog(sensor, thermalData, cal);
      if (!rows.length) log.times.forEach((t) => rows.push({ t: Number(t.toFixed(2)) }));
      channels.forEach((channel) => {
        const id = `${sensor.id}:${channel.key}`;
        const unit = shownValue(channel.quantity, 0, cal, fahrenheit).unit;
        const axis = channel.quantity === 'temp' ? 'T' : channel.quantity === 'dtemp' ? 'ΔT' : unit;
        const mates = curves.filter((c) => c.sensor.id === sensor.id && c.axis === axis).length;
        curves.push({
          id,
          sensor,
          place,
          channel,
          name: `${sensorLabel(sensor, place)} ${channel.label}`,
          color: seriesColor(sensor, place),
          dash: DASHES[mates % DASHES.length],
          unit,
          axis,
        });
        const series = log.series[channel.key] ?? [];
        rows.forEach((row, i) => {
          const v = series[i];
          row[id] = Number.isFinite(v) ? shownValue(channel.quantity, v, cal, fahrenheit).value : null;
        });
      });
    });
    return { curves, rows };
  }, [sensors, thermalData, cal, fahrenheit, timed]);

  const measuring = sensors.filter((s) => SENSOR_SPECS[s.kind].channels.length > 0);
  if (measuring.length === 0) {
    return (
      <ChartPlaceholder expId={expId} option={ExperimentGraphOption.sensorLog} kind="hint">
        <div className="vsensor-log-empty">
          <div>The Sensor log plots what the virtual sensors on the picture read.</div>
          <button type="button" className="vsensor-log-add" onClick={() => openLibrary(true)}>
            <PlusOutlined /> Add a sensor
          </button>
        </div>
      </ChartPlaceholder>
    );
  }
  if (!hideTime && !thermalData) {
    return (
      <ChartPlaceholder expId={expId} option={ExperimentGraphOption.sensorLog} kind="loading">
        loading plot…
      </ChartPlaceholder>
    );
  }

  const frame = frameOf(buffer);
  const live = new Map(
    measuring.map((s) => [s.id, liveReading(s, frame, cal, timed ? thermalData : null, currFrameIndex)] as const),
  );
  const emphasis = hoveredId ?? selectedId;
  const emphasized = emphasis != null && measuring.some((s) => s.id === emphasis) ? emphasis : null;
  const menu = (onExportCSV: () => void) => (
    <ChartMenu
      onSavePNG={() =>
        containerRef.current && exportElementToPNG(containerRef.current, timestampedName('sensor-log', 'png'))
      }
      onExportCSV={onExportCSV}
      maximized={maximized}
      onToggleMaximize={toggleMaximize}
      overlay={overlay}
      onClose={close}
    />
  );
  // Draw this reading of a sensor in place of what its chart draws now. It is the sensor's `log`, as its
  // settings tick it — so the label on the picture, which shows the first reading logged, follows.
  const plotOnly = (id: string, key: string) => {
    // (The sensor as it is now, not the deferred copy the curves are drawn from.)
    const sensor = liveSensors.find((s) => s.id === id);
    if (sensor) updateSensor(expId, { ...sensor, log: [key] });
  };
  // What a reading waits for before it has a value at all, in words — null when it waits for nothing.
  const waitsFor = (sensor: VirtualSensor, channel: SensorChannel): string | null => {
    if (!channel.scale) return null;
    const needs: string[] = [];
    if (!cal.cmPerPx) needs.push('a length scale on the picture');
    if (channel.quantity === 'flux' && sensorParam(sensor, 'k') == null)
      needs.push('a thermal conductivity in the sensor’s settings');
    return needs.length ? `${channel.name}: needs ${needs.join(' and ')}` : null;
  };
  const addKey = (
    <button
      type="button"
      className="vsensor-log-add vsensor-log-add-small"
      data-html2canvas-ignore
      title="Add a sensor"
      onClick={(e) => {
        // (It sits in the first sensor's heading, where a click selects that sensor.)
        e.stopPropagation();
        openLibrary(true);
      }}
    >
      <PlusOutlined />
    </button>
  );

  // ---- No clock: the table of what the sensors read on this frame ----
  if (!timed || !thermalData) {
    const lines = measuring.flatMap((sensor) => {
      const place = sensors.indexOf(sensor);
      return sensorChannels(sensor)
        .filter((c) => !c.time)
        .map((channel) => ({ sensor, place, channel, value: live.get(sensor.id)?.values[channel.key] ?? NaN }));
    });
    const exportCSV = () =>
      downloadCSV(
        timestampedName('sensor-readings', 'csv'),
        lines.map((l) => {
          const shown = shownValue(l.channel.quantity, l.value, cal, fahrenheit);
          return {
            sensor: sensorLabel(l.sensor, l.place),
            kind: SENSOR_SPECS[l.sensor.kind].name,
            reading: l.channel.name,
            value: Number.isFinite(shown.value) ? Number(shown.value.toFixed(4)) : '',
            unit: shown.unit,
          };
        }),
      );
    return (
      <div className="chart-container vsensor-log" style={{ position: 'relative' }} ref={containerRef}>
        {menu(exportCSV)}
        <div className="vsensor-log-table-wrap">
          <table className="vsensor-log-table">
            <thead>
              <tr>
                <th colSpan={2}>Sensor {addKey}</th>
                <th>Reads</th>
                <th className="vsensor-log-num">{frameLabel ?? 'This frame'}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const first = i === 0 || lines[i - 1].sensor.id !== l.sensor.id;
                return (
                  <tr
                    key={`${l.sensor.id}:${l.channel.key}`}
                    className={`vsensor-hit${first ? ' vsensor-log-first' : ''}${emphasized === l.sensor.id ? ' is-emphasized' : ''}`}
                    onPointerEnter={() => hover(l.sensor.id)}
                    onPointerLeave={() => hover(null)}
                    onClick={() => select(l.sensor.id)}
                  >
                    <td style={{ color: seriesColor(l.sensor, l.place), fontWeight: 600 }}>
                      {first ? sensorLabel(l.sensor, l.place) : ''}
                    </td>
                    <td>{first ? SENSOR_SPECS[l.sensor.kind].name : ''}</td>
                    <td>
                      <b>{l.channel.label}</b> {l.channel.name}
                    </td>
                    <td className="vsensor-log-num">{formatSensorValue(l.channel, l.value, cal, fahrenheit)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!hideTime || measuring.some((s) => SENSOR_SPECS[s.kind].channels.some((c) => c.time)) ? (
            <div className="vsensor-log-note">
              There is no clock here, so no curve: a rate, a speed or an energy needs a recording.
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // ---- A recording: the strips ----
  const { curves, rows } = built;
  const strips: Strip[] = [];
  for (const curve of curves) {
    const strip = strips.find((s) => s.sensor.id === curve.sensor.id && s.axis === curve.axis);
    if (strip) strip.curves.push(curve);
    else strips.push({ sensor: curve.sensor, place: curve.place, axis: curve.axis, curves: [curve] });
  }
  const maxTime = rows.length ? (rows[rows.length - 1].t as number) : 0;
  const long = maxTime >= 600;
  const timeTick = (t: number) => (long ? formatTransportTime(t) : tidy(t));
  const timeLabel = (t: number) => (long ? formatTransportTime(t) : `${t.toFixed(1)} s`);
  const playhead = thermalData.timeOf
    ? thermalData.timeOf(currFrameIndex)
    : currFrameIndex * thermalData.secondPerFrame;
  const seek = (s: { activeLabel?: string | number } | null) => {
    const t = Number(s?.activeLabel);
    if (!Number.isFinite(t)) return;
    updateFrame(thermalData.indexAt ? thermalData.indexAt(t) : Math.floor(t / thermalData.secondPerFrame));
  };

  const exportCSV = () => {
    // Every reading of every sensor, ticked or not: the table is the whole log.
    const columns = measuring.flatMap((sensor) => {
      const place = sensors.indexOf(sensor);
      const log = sensorLog(sensor, thermalData, cal);
      return sensorChannels(sensor).map((channel) => {
        const shown = shownValue(channel.quantity, 0, cal, fahrenheit);
        return {
          head: `${sensorLabel(sensor, place)} ${SENSOR_SPECS[sensor.kind].name}: ${channel.label}${shown.unit ? ` (${shown.unit})` : ''}`,
          at: (i: number) => {
            const v = log.series[channel.key]?.[i];
            return Number.isFinite(v) ? Number(shownValue(channel.quantity, v, cal, fahrenheit).value.toFixed(4)) : '';
          },
        };
      });
    });
    downloadCSV(
      timestampedName('sensor-log', 'csv'),
      rows.map((row, i) => {
        const out: Record<string, unknown> = { 't (s)': row.t };
        for (const column of columns) out[column.head] = column.at(i);
        return out;
      }),
    );
  };

  return (
    <div className="chart-container vsensor-log" style={{ position: 'relative' }} ref={containerRef}>
      {menu(exportCSV)}
      <div className="vsensor-log-strips">
        {strips.length === 0 ? (
          <div className="vsensor-log-note vsensor-log-none">
            No reading is ticked: open a sensor's settings and tick what to log. {addKey}
          </div>
        ) : null}
        {strips.map((strip, n) => {
          const last = n === strips.length - 1;
          const dim = emphasized != null && emphasized !== strip.sensor.id;
          const spec = SENSOR_SPECS[strip.sensor.kind];
          const values = live.get(strip.sensor.id)?.values;
          // The readings it takes that no chart of its draws, offered once — on its first chart. Not a
          // differential thermometer's: it plots every difference, and has no settings to tick them back.
          const drawn = loggedChannels(strip.sensor).map((c) => c.key);
          const others =
            !spec.probes && strips.findIndex((s) => s.sensor.id === strip.sensor.id) === n
              ? sensorChannels(strip.sensor).filter((c) => !drawn.includes(c.key))
              : [];
          // Several of its readings ticked in its settings: a press on one draws that one alone, so two
          // charts of one sensor go back to one from here.
          const several = !spec.probes && drawn.length > 1;
          return (
            <div key={`${strip.sensor.id}:${strip.axis}`} className="vsensor-log-strip">
              {/* Whose chart this is: the sensor's name in its colour, the instrument it is, and each
                  reading drawn here with what it reads on the frame on screen. Pointing at it points at
                  the sensor on the picture; a click selects it. */}
              <div
                className={`vsensor-hit vsensor-log-head${n === 0 ? ' is-first' : ''}${dim ? ' is-dim' : ''}`}
                onPointerEnter={() => hover(strip.sensor.id)}
                onPointerLeave={() => hover(null)}
                onClick={() => select(strip.sensor.id)}
              >
                <span
                  className="vsensor-log-name"
                  style={{
                    // (Over the picture a dark series colour is lightened, as it is on the sensor's own label.)
                    color: overlay.active
                      ? onDark(seriesColor(strip.sensor, strip.place))
                      : seriesColor(strip.sensor, strip.place),
                  }}
                >
                  {sensorLabel(strip.sensor, strip.place)}
                </span>
                <span className="vsensor-log-kind">{spec.name}</span>
                {strip.curves.map((curve) => {
                  const value = values?.[curve.channel.key] ?? NaN;
                  const Entry = several ? 'button' : 'span';
                  return (
                    <Entry
                      key={curve.id}
                      {...(several ? { type: 'button' as const } : {})}
                      className={`vsensor-log-entry${several ? ' vsensor-log-pick' : ''}`}
                      title={several ? `${curve.channel.name} — click to plot it alone` : curve.channel.name}
                      onClick={
                        several
                          ? (e) => {
                              e.stopPropagation();
                              plotOnly(strip.sensor.id, curve.channel.key);
                            }
                          : undefined
                      }
                    >
                      {strip.curves.length > 1 ? (
                        <svg width={18} height={8} aria-hidden>
                          <path
                            d="M1 4H17"
                            stroke={curve.color}
                            strokeWidth={2.5}
                            strokeDasharray={curve.dash}
                            fill="none"
                          />
                        </svg>
                      ) : null}
                      <span className="vsensor-log-symbol">{curve.channel.label}</span>
                      <span className="vsensor-log-now">
                        {/* No reading still says what the axis under it is in. */}
                        {Number.isFinite(value)
                          ? formatSensorValue(curve.channel, value, cal, fahrenheit)
                          : `— ${curve.unit}`.trim()}
                      </span>
                    </Entry>
                  );
                })}
                {others.map((channel) => {
                  const value = values?.[channel.key] ?? NaN;
                  const waits = waitsFor(strip.sensor, channel);
                  return (
                    <button
                      key={channel.key}
                      type="button"
                      className="vsensor-log-entry vsensor-log-pick vsensor-log-other"
                      // (Not `disabled`: a press on it still selects the sensor, as anywhere on the heading.)
                      aria-disabled={!!waits}
                      title={waits ?? `${channel.name} — click to plot it instead`}
                      onClick={(e) => {
                        if (waits) return;
                        e.stopPropagation();
                        plotOnly(strip.sensor.id, channel.key);
                      }}
                    >
                      <span className="vsensor-log-symbol">{channel.label}</span>
                      <span className="vsensor-log-now">
                        {Number.isFinite(value) ? formatSensorValue(channel, value, cal, fahrenheit) : '—'}
                      </span>
                    </button>
                  );
                })}
                {n === 0 ? addKey : null}
              </div>
              <div className="vsensor-log-plot">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={rows}
                    syncId={`vsensor-${expId}`}
                    margin={{ top: 6, right: 20, bottom: last ? 4 : 0, left: 0 }}
                    style={{ cursor: 'pointer' }}
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    onMouseDown={(s: any) => seek(s)}
                  >
                    <CartesianGrid {...chrome.grid} />
                    <XAxis
                      dataKey="t"
                      type="number"
                      domain={[0, maxTime]}
                      hide={!last}
                      tickFormatter={timeTick}
                      {...chrome.axis}
                    />
                    <YAxis
                      type="number"
                      domain={['auto', 'auto']}
                      width={Y_AXIS_WIDTH + 4}
                      tickFormatter={tidy}
                      {...chrome.axis}
                    />
                    <Tooltip
                      content={<LogTooltip curves={strip.curves} timeLabel={timeLabel} />}
                      isAnimationActive={false}
                      cursor={{ stroke: chrome.neutral ?? '#8c8c8c', strokeWidth: 1 }}
                    />
                    {strip.curves.map((curve) => {
                      const strong = emphasized === curve.sensor.id;
                      const dim = emphasized != null && !strong;
                      return (
                        <Line
                          key={curve.id}
                          type="linear"
                          dataKey={curve.id}
                          name={curve.name}
                          stroke={curve.color}
                          strokeWidth={strong ? 3 : 2}
                          strokeOpacity={dim ? 0.3 : 1}
                          strokeDasharray={curve.dash}
                          // A dot at each sample of a short run — and, on any run, at a reading that stands
                          // alone (a front that crossed its temperature in one sampled frame only), which a
                          // line by itself would not draw at all.
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          dot={(d: any) => {
                            const alone =
                              rows[d.index - 1]?.[curve.id] == null && rows[d.index + 1]?.[curve.id] == null;
                            const shown = d.cy != null && d.value != null && (alone || rows.length <= 60);
                            return shown ? (
                              <circle
                                key={d.key}
                                cx={d.cx}
                                cy={d.cy}
                                r={alone ? 2.5 : 1.75}
                                fill={curve.color}
                                fillOpacity={dim ? 0.3 : 1}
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
                    <ReferenceLine x={playhead} stroke="orange" strokeWidth={2} ifOverflow="hidden" />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          );
        })}
      </div>
      <div className="vsensor-log-axis" style={overlay.active ? { color: '#fff', opacity: 0.8 } : undefined}>
        {long ? 't' : 't (s)'}
      </div>
    </div>
  );
};

export default SensorLogPlot;
