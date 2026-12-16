import { Fragment, useState } from 'react';
import { Button, Checkbox, Input, InputNumber, Modal, Segmented, Select, Switch, message } from 'antd';
import { CloseOutlined, PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { LineplotData } from '../../../types';
import { seriesColor } from '../../../utils/constants';
import { displayTemp, fromDisplayTemp, temperatureSymbol } from '../../../utils/helpers';
import {
  MAX_PROBES,
  REFERENCE_PROBE,
  SENSOR_SPECS,
  SensorKind,
  SensorParam,
  VirtualSensor,
  addSensorProbe,
  defaultThreshold,
  formatSensorValue,
  loggedChannels,
  probeLetter,
  removeSensorProbe,
  sensorChannels,
  sensorParam,
  sensorProbes,
  shapeSensorProbe,
} from '../../../measure/core/virtualSensors';
import { confirmDelete } from '../thermometers/playerContextMenu';
import { calibrationOf, frameOf, isFahrenheit, lengthText, liveReading, probeReadouts } from './sensorReadings';
import { REGION_KINDS, asRegionType, regionTypeName } from './regionTypes';
import {
  MAX_SENSORS,
  REFERENCE_COLOR,
  addSensor,
  removeSensor,
  sensorLabel,
  updateSensor,
  useSensorUi,
  useSensors,
} from './sensorStore';

interface Props {
  expId: string;
  /** The frame on screen, and — for what needs the frames around it — the sampled run and its place in it. */
  buffer?: ArrayBuffer;
  thermalData?: LineplotData | null;
  currFrameIndex?: number;
  /** The frame box on screen, in px: where a probe added from here is put. */
  view: { w: number; h: number };
}

/**
 * One sensor's settings: its name, the numbers it is set up with (a front's temperature, a surface's
 * emissivity, a mass), and which of its readings the Sensor log plots. Every change takes at once — the
 * marker on the frame and the log follow as it is typed. Opened from the key beside a selected sensor's
 * label, a double-click or a right-click on it.
 */
const SensorSettings = ({ expId, buffer, thermalData, currFrameIndex, view }: Props) => {
  const sensors = useSensors(expId);
  const settingsId = useSensorUi((s) => s.settingsId);
  const openSettings = useSensorUi((s) => s.openSettings);
  const unit = useCommonStore((s) => s.temperatureUnit);
  // The name as it is being typed: the sensor keeps it trimmed, which would eat a space before the next
  // word is begun.
  const [nameDraft, setNameDraft] = useState<{ id: string; text: string } | null>(null);
  const place = sensors.findIndex((s) => s.id === settingsId);
  const sensor = place >= 0 ? sensors[place] : null;
  if (!sensor) return null;

  const spec = SENSOR_SPECS[sensor.kind];
  const frame = frameOf(buffer);
  const cal = calibrationOf(sensors);
  const reading = liveReading(sensor, frame, cal, thermalData, currFrameIndex);
  const channels = sensorChannels(sensor);
  const probes = sensorProbes(sensor);
  const probeValues = probeReadouts(sensor, reading.values, cal, unit);
  const logged = loggedChannels(sensor).map((c) => c.key);
  const patch = (fields: Partial<VirtualSensor>) => updateSensor(expId, { ...sensor, ...fields });
  const close = () => {
    setNameDraft(null);
    openSettings(null);
  };

  // A temperature is typed in the page's unit and kept in °C.
  const shownParam = (param: SensorParam): number | null => {
    const v = sensorParam(sensor, param.key);
    if (v == null) return null;
    return param.unit === 'temp' ? Number(displayTemp(v, unit).toFixed(1)) : v;
  };
  const setParam = (param: SensorParam, typed: number | null) => {
    if (typed == null || !Number.isFinite(typed)) {
      // Cleared: back to the kind's own value (or, for a temperature that has none, to nothing).
      const next = { ...sensor };
      delete next[param.key];
      updateSensor(expId, next);
      return;
    }
    const v = param.unit === 'temp' ? fromDisplayTemp(typed, unit) : typed;
    patch({ [param.key]: Math.min(param.max, Math.max(param.min, v)) });
  };
  const toggleLog = (key: string, on: boolean) => {
    const next = channels.map((c) => c.key).filter((k) => (k === key ? on : logged.includes(k)));
    // At least one stays: a sensor with nothing logged is not on the chart at all.
    if (next.length) patch({ log: next });
  };
  // The readings that wait for a length scale (a heat flux, an area in cm²): without one on the picture
  // the way to it is here, not back through the library.
  const scaled = spec.channels.filter((c) => c.scale);
  const needsScale = scaled.length > 0 && !cal.cmPerPx;
  const addScale = () => {
    const bar = addSensor(expId, 'scale', { width: view.w || 360, height: view.h || 480 }, frame);
    if (!bar) {
      message.info(`A picture carries up to ${MAX_SENSORS} sensors — delete one first.`);
      return;
    }
    // Out of the way: the bar is on the picture, selected, to be laid where it belongs.
    close();
    message.info(
      'Length scale added. Lay it along something whose length you know, then double-click it to enter that length.',
      6,
    );
  };
  const noClock = !thermalData || thermalData.arrayBuffer.length < 3;

  return (
    <Modal
      open
      onCancel={close}
      width={460}
      centered
      className="vsensor-settings"
      title={
        <span>
          <span style={{ color: seriesColor(sensor, place) }}>{sensorLabel(sensor, place)}</span> · {spec.name}
        </span>
      }
      footer={
        <div className="vsensor-settings-foot">
          <Button
            danger
            onClick={() =>
              confirmDelete(`Delete this ${spec.name.toLowerCase()}?`, () => {
                removeSensor(expId, sensor.id);
              })
            }
          >
            Delete
          </Button>
          <Button type="primary" onClick={close}>
            Done
          </Button>
        </div>
      }
    >
      <p className="vsensor-settings-what">{spec.what}</p>

      <div className="vsensor-field">
        <label htmlFor="vsensor-name">Name</label>
        <Input
          id="vsensor-name"
          value={nameDraft?.id === sensor.id ? nameDraft.text : (sensor.name ?? '')}
          maxLength={12}
          placeholder={`S${place + 1}`}
          onChange={(e) => {
            setNameDraft({ id: sensor.id, text: e.target.value });
            patch({ name: e.target.value });
          }}
        />
      </div>

      {/* What a region sensor reads of its region: the rest of this window is that type's. */}
      {spec.geometry === 'box' && (
        <div className="vsensor-field">
          <label htmlFor="vsensor-type">Type</label>
          <Select<SensorKind>
            id="vsensor-type"
            value={sensor.kind}
            options={REGION_KINDS.map((kind) => ({ value: kind, label: regionTypeName(kind) }))}
            onChange={(kind) => updateSensor(expId, asRegionType(sensor, kind, frame))}
          />
        </div>
      )}
      {spec.geometry === 'box' && (
        <div className="vsensor-field">
          <label>Shape</label>
          <Segmented
            options={[
              { label: 'Rectangle', value: 'rect' },
              { label: 'Ellipse', value: 'ellipse' },
            ]}
            value={sensor.ellipse ? 'ellipse' : 'rect'}
            onChange={(v) => patch({ ellipse: v === 'ellipse' })}
          />
        </div>
      )}

      {probes.length > 0 && (
        <div className="vsensor-field vsensor-field-wide">
          <label>Points</label>
          <div className="vsensor-probes">
            {probes.map((probe, i) => (
              <div key={i} className="vsensor-probe">
                <span className="vsensor-probe-letter">{probeLetter(i)}</span>
                <Select<'point' | 'rect' | 'ellipse'>
                  size="small"
                  className="vsensor-probe-shape"
                  aria-label={`What point ${probeLetter(i)} reads`}
                  value={probe.area?.shape ?? 'point'}
                  options={[
                    { value: 'point', label: 'Point' },
                    { value: 'rect', label: 'Rectangle' },
                    { value: 'ellipse', label: 'Ellipse' },
                  ]}
                  onChange={(shape) => updateSensor(expId, shapeSensorProbe(sensor, i, shape))}
                />
                {/* What it reads now: the reference its own temperature, the others their difference from it. */}
                <span
                  className="vsensor-probe-value"
                  title={
                    i === REFERENCE_PROBE
                      ? `Temperature at ${probeLetter(i)}`
                      : `Temperature difference, ${probeLetter(i)} − ${probeLetter(REFERENCE_PROBE)}`
                  }
                >
                  {probeValues?.[i]}
                </span>
                <span className="vsensor-probe-end">
                  {i === REFERENCE_PROBE && (
                    <span className="vsensor-probe-ref">
                      <i style={{ background: REFERENCE_COLOR }} />
                      Reference
                    </span>
                  )}
                  {i !== REFERENCE_PROBE && probes.length > 2 && (
                    <Button
                      size="small"
                      type="text"
                      icon={<CloseOutlined />}
                      title={`Take point ${probeLetter(i)} off`}
                      aria-label={`Take point ${probeLetter(i)} off`}
                      onClick={() => updateSensor(expId, removeSensorProbe(sensor, i))}
                    />
                  )}
                </span>
              </div>
            ))}
            <Button
              size="small"
              icon={<PlusOutlined />}
              disabled={probes.length >= MAX_PROBES}
              onClick={() => updateSensor(expId, addSensorProbe(sensor, view.w || 300, view.h || 400))}
            >
              Add a point
            </Button>
          </div>
          <div className="vsensor-field-help">
            {probeLetter(REFERENCE_PROBE)} is the reference: it reads its own temperature, and every other point its
            difference from {probeLetter(REFERENCE_PROBE)}. A point that reads a rectangle or an ellipse reads the
            average of what is in it; drag the handles on the picture to size it. The Sensor log plots every difference.
          </div>
        </div>
      )}

      {spec.params.map((param) => {
        const paramUnit = param.unit === 'temp' ? temperatureSymbol(unit) : param.unit;
        const value = shownParam(param);
        return (
          <Fragment key={param.key}>
            {/* What it is commonly: a pick fills the number below in, and a number typed there that is one
                of them names it here. The sensor keeps the number alone. */}
            {param.presets && (
              <div className="vsensor-field">
                <label htmlFor={`vsensor-${param.key}-preset`}>{param.presets.label}</label>
                <Select<number>
                  id={`vsensor-${param.key}-preset`}
                  value={param.presets.options.find((o) => o.value === value)?.value}
                  placeholder={value == null ? 'Choose one' : 'Custom'}
                  options={param.presets.options.map((o) => ({ value: o.value, label: o.name }))}
                  optionRender={(option) => (
                    <span className="vsensor-preset-option">
                      {option.label}
                      <span>{option.value}</span>
                    </span>
                  )}
                  onChange={(v) => setParam(param, v)}
                />
              </div>
            )}
            <div className="vsensor-field">
              <label htmlFor={`vsensor-${param.key}`}>{param.label}</label>
              <div className="vsensor-field-input">
                <InputNumber
                  id={`vsensor-${param.key}`}
                  value={value}
                  step={param.step}
                  placeholder={param.def == null ? 'not set' : undefined}
                  onChange={(v) => setParam(param, typeof v === 'number' ? v : null)}
                />
                {paramUnit && <span className="vsensor-field-unit">{paramUnit}</span>}
                {param.key === 'threshold' && frame && (
                  <Button
                    size="small"
                    type="link"
                    title="Halfway between the coldest and the hottest the sensor has under it on this frame"
                    onClick={() => {
                      const mid = defaultThreshold(sensor, frame);
                      if (mid != null) patch({ threshold: mid });
                    }}
                  >
                    Middle of this frame
                  </Button>
                )}
              </div>
              {param.help && <div className="vsensor-field-help">{param.help}</div>}
            </div>
          </Fragment>
        );
      })}

      {needsScale && (
        <div className="vsensor-field">
          <label>Length scale</label>
          <div className="vsensor-field-input">
            <Button size="small" icon={<PlusOutlined />} onClick={addScale}>
              Add length scale
            </Button>
          </div>
          <div className="vsensor-field-help">
            {scaled.map((c) => c.label).join(' and ')} {scaled.length > 1 ? 'need' : 'needs'} a length scale on the
            picture: a bar laid along something whose length you know.
          </div>
        </div>
      )}
      {!needsScale && scaled.length > 0 && spec.geometry === 'line' && (
        <div className="vsensor-field">
          <label>Length</label>
          <span className="vsensor-field-fact">{lengthText(sensor, cal)}</span>
          <div className="vsensor-field-help">From A to B, by the picture&rsquo;s length scale.</div>
        </div>
      )}

      {spec.belowLabel && (
        <div className="vsensor-field vsensor-field-row">
          <label htmlFor="vsensor-below">{spec.belowLabel}</label>
          <Switch id="vsensor-below" size="small" checked={!!sensor.below} onChange={(v) => patch({ below: v })} />
        </div>
      )}

      {sensor.kind === 'scale' ? (
        <p className="vsensor-settings-note">
          {cal.cmPerPx
            ? `One pixel of the thermal image is ${Number(cal.cmPerPx.toPrecision(3))} cm here. Every sensor now reads its lengths, areas and speeds in centimeters.`
            : 'Lay the bar along something whose length you know, and enter that length.'}
        </p>
      ) : probes.length ? null : (
        <>
          <h4 className="vsensor-settings-head">Readings</h4>
          <div className="vsensor-channels">
            {channels.map((channel) => (
              <Checkbox
                key={channel.key}
                checked={logged.includes(channel.key)}
                onChange={(e) => toggleLog(channel.key, e.target.checked)}
              >
                <span className="vsensor-channel">
                  <span className="vsensor-channel-label">{channel.label}</span>
                  <span className="vsensor-channel-name">{channel.name}</span>
                  <span className="vsensor-channel-value">
                    {formatSensorValue(channel, reading.values[channel.key], cal, isFahrenheit(unit))}
                  </span>
                </span>
              </Checkbox>
            ))}
          </div>
          <p className="vsensor-settings-note">
            The ticked readings are plotted in the Sensor log; the first of them is the one the label shows. Save as CSV
            there takes them all.
            {spec.channels.some((c) => c.time) &&
              noClock &&
              ' A reading over time needs a recording: on a single picture it has none.'}
          </p>
        </>
      )}
    </Modal>
  );
};

export default SensorSettings;
