import { useDeferredValue, useMemo, useRef } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { ExperimentGraphOption, LineplotData } from '../../../types';
import { seriesColor } from '../../../utils/constants';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { SENSOR_SPECS, formatSensorValue, sensorChannels, shownValue } from '../../../measure/core/virtualSensors';
import ChartMenu, { ChartPlaceholder } from '../charts/chartMenu';
import { useChartClose, useChartMaximize, useChartOverlay } from '../charts/useChartOverlay';
import { calibrationOf, frameOf, isFahrenheit, liveReading, sampleTimes, sensorLog } from './sensorReadings';
import SensorRows from './sensorRows';
import { sensorLabel, useSensorUi, useSensors } from './sensorStore';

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

/**
 * The Sensor log: what the virtual sensors read, against time — the data logger behind the instruments on
 * the frame. Each sensor has a row of its own (sensorRows.tsx): a heading with every reading it takes,
 * each a key that switches that reading on or off on the chart, and under it its strip with the ones
 * switched on. Save as CSV takes every reading of every sensor at every sampled frame, drawn or not.
 * Where there is no clock — a single picture, a set of photos — it is the table of what the sensors read
 * on the frame on screen.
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
  // A drag changes a sensor at every move; the table follows a beat behind so the drag itself stays smooth.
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
  const containerRef = useRef<HTMLDivElement>(null);

  const cal = useMemo(() => calibrationOf(sensors), [sensors]);
  const timed = !hideTime && !!thermalData && thermalData.arrayBuffer.length >= 2;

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

  // ---- A recording: every sensor's row ----
  const times = sampleTimes(thermalData);
  const long = (times[times.length - 1] ?? 0) >= 600;
  const exportCSV = () => {
    // Every reading of every sensor, drawn or not: the table is the whole log.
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
      times.map((t, i) => {
        const out: Record<string, unknown> = { 't (s)': Number(t.toFixed(2)) };
        for (const column of columns) out[column.head] = column.at(i);
        return out;
      }),
    );
  };

  return (
    <div className="chart-container vsensor-log" style={{ position: 'relative' }} ref={containerRef}>
      {menu(exportCSV)}
      <SensorRows
        expId={expId}
        thermalData={thermalData}
        buffer={buffer}
        currFrameIndex={currFrameIndex}
        updateFrame={updateFrame}
        onPlayer={overlay.active}
        cornerRoom
        firstHeadEnd={addKey}
      />
      <div className="vsensor-log-axis" style={overlay.active ? { color: '#fff', opacity: 0.8 } : undefined}>
        {long ? 't' : 't (s)'}
      </div>
    </div>
  );
};

export default SensorLogPlot;
