import { useDeferredValue, useMemo, useRef } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { ExperimentGraphOption } from '../../../types';
import { downloadCSV, exportElementToPNG, timestampedName } from '../../../utils/exporters';
import { formatSensorValue, shownValue } from '../../../measure/core/virtualSensors';
import ChartMenu, { ChartPlaceholder } from '../charts/chartMenu';
import { useEmphasizedProfileLines, useEmphasizedThermometers } from '../charts/chartEmphasis';
import { useChartClose, useChartMaximize, useChartOverlay } from '../charts/useChartOverlay';
import { isToggleClick } from '../frameItemSelection';
import { calibrationOf, frameOf, isFahrenheit } from '../sensors/sensorReadings';
import { useEmphasizedSensors, useSensorUi } from '../sensors/sensorStore';
import { Instrument, instrumentName, useInstruments } from './instruments';
import { ReadingLine, readInstrument } from './instrumentReadings';

interface Props {
  expId: string;
  /** The photo on screen. */
  buffer?: ArrayBuffer;
  alone?: boolean;
  /** Which photo the table is read from, as the player names it. */
  frameLabel?: string;
}

/**
 * Readings: what every instrument on the picture reads on the photo on screen — the thermometers, the
 * thermorulers, thermoprotractors and heat flow arrows, and the virtual sensors — one line a reading. The
 * chart of a set of photos, which has no clock to draw them against (on a recording they are T(t): its
 * curves, and the sensors' rows under it). Pointing at a line points at its instrument on the picture; a
 * click selects it. Save as CSV takes the table as it stands.
 */
const ReadingsTable = ({ expId, buffer, alone = false, frameLabel }: Props) => {
  const liveInstruments = useInstruments(expId);
  // A drag changes an instrument at every move; the table follows a beat behind so the drag stays smooth.
  const instruments = useDeferredValue(liveInstruments);
  const unit = useCommonStore((s) => s.temperatureUnit);
  const fahrenheit = isFahrenheit(unit);
  const hoverThermometer = useCommonStore((s) => s.hoverThermometer);
  const hoverProfileLine = useCommonStore((s) => s.hoverProfileLine);
  const selectFrameItem = useCommonStore((s) => s.selectFrameItem);
  const hoverSensor = useSensorUi((s) => s.hover);
  const openLibrary = useSensorUi((s) => s.openLibrary);
  const emphasis = {
    thermometers: useEmphasizedThermometers(),
    profileLines: useEmphasizedProfileLines(),
    sensors: useEmphasizedSensors(),
  };
  const overlay = useChartOverlay(expId, ExperimentGraphOption.sensorLog);
  const { maximized, toggle: toggleMaximize } = useChartMaximize(
    ExperimentGraphOption.sensorLog,
    overlay.active,
    alone,
  );
  const close = useChartClose(expId, ExperimentGraphOption.sensorLog);
  const containerRef = useRef<HTMLDivElement>(null);

  const cal = useMemo(
    () => calibrationOf(instruments.flatMap((i) => (i.store === 'sensors' ? [i.source] : []))),
    [instruments],
  );
  const frame = frameOf(buffer);
  const lines: ReadingLine[] = instruments.flatMap((instrument) => readInstrument(instrument, buffer, frame, cal));

  const addKey = (small: boolean) => (
    <button
      type="button"
      className={small ? 'vsensor-log-add vsensor-log-add-small' : 'vsensor-log-add'}
      data-html2canvas-ignore
      title="Add an instrument"
      onClick={() => openLibrary(true)}
    >
      <PlusOutlined />
      {small ? null : ' Add an instrument'}
    </button>
  );
  if (lines.length === 0) {
    return (
      <ChartPlaceholder expId={expId} option={ExperimentGraphOption.sensorLog} kind="hint">
        <div className="vsensor-log-empty">
          <div>Readings lists what every instrument on the picture reads on this photo.</div>
          {addKey(false)}
        </div>
      </ChartPlaceholder>
    );
  }

  const hover = (instrument: Instrument | null, to: Instrument) => {
    const id = instrument ? instrument.id : null;
    if (to.store === 'thermometers') hoverThermometer(id);
    else if (to.store === 'profileLines') hoverProfileLine(id);
    else hoverSensor(id);
  };
  const exportCSV = () =>
    downloadCSV(
      timestampedName('readings', 'csv'),
      lines.map((l) => {
        const shown = shownValue(l.channel.quantity, l.value, cal, fahrenheit);
        return {
          instrument: l.instrument.label,
          kind: instrumentName(l.instrument),
          reading: l.channel.name,
          symbol: l.channel.label,
          value: Number.isFinite(shown.value) ? Number(shown.value.toFixed(4)) : '',
          unit: shown.unit,
        };
      }),
    );
  // A reading no single photo gives is not in the table; the note says why, where a sensor has one.
  // (A thermometer's dT/dt is one such, but only where it was asked for: every thermometer could read it.)
  const leftOut = instruments.some((i) =>
    i.store === 'thermometers'
      ? i.source.primary === 'rate' || !!i.source.log?.includes('rate')
      : i.spec.channels.some((c) => c.time),
  );

  return (
    <div className="chart-container vsensor-log" style={{ position: 'relative' }} ref={containerRef}>
      <ChartMenu
        onSavePNG={() =>
          containerRef.current && exportElementToPNG(containerRef.current, timestampedName('readings', 'png'))
        }
        onExportCSV={exportCSV}
        maximized={maximized}
        onToggleMaximize={toggleMaximize}
        overlay={overlay}
        onClose={close}
      />
      <div className="vsensor-log-table-wrap">
        <table className="vsensor-log-table">
          <thead>
            <tr>
              <th colSpan={2}>Instrument {addKey(true)}</th>
              <th>Reads</th>
              <th className="vsensor-log-num">{frameLabel ?? 'This photo'}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const { instrument, channel } = l;
              const first = i === 0 || lines[i - 1].instrument.key !== instrument.key;
              const strong = !!emphasis[instrument.store]?.has(instrument.id);
              return (
                <tr
                  key={`${instrument.key}:${channel.key}`}
                  className={`vsensor-hit${first ? ' vsensor-log-first' : ''}${strong ? ' is-emphasized' : ''}`}
                  onPointerEnter={() => hover(instrument, instrument)}
                  onPointerLeave={() => hover(null, instrument)}
                  onClick={(e) =>
                    selectFrameItem(instrument.store, instrument.id, isToggleClick(e) ? 'toggle' : 'only')
                  }
                >
                  <td style={{ color: instrument.color, fontWeight: 600 }}>{first ? instrument.label : ''}</td>
                  <td>{first ? instrumentName(instrument) : ''}</td>
                  <td>
                    <b>{channel.label}</b> {channel.name}
                  </td>
                  <td className="vsensor-log-num">{formatSensorValue(channel, l.value, cal, fahrenheit)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {leftOut ? (
          <div className="vsensor-log-note">
            There is no clock here, so a rate, a speed or an energy has no reading: those need a recording.
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default ReadingsTable;
