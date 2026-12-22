import { Fragment } from 'react';
import { Button, InputNumber, Modal, Segmented, Select, Switch } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import useCommonStore from '../../../stores/common';
import { seriesColor } from '../../../utils/constants';
import { displayTemp, fromDisplayTemp, temperatureSymbol } from '../../../utils/helpers';
import {
  SENSOR_SPECS,
  SensorParam,
  VirtualSensor,
  defaultThreshold,
  listedKind,
  sensorParam,
} from '../../../measure/core/virtualSensors';
import { confirmDelete } from '../thermometers/playerContextMenu';
import { calibrationOf, frameOf, lengthText } from './sensorReadings';
import {
  addLengthScale,
  hasSettings,
  removeSensor,
  sensorLabel,
  updateSensor,
  useSensorUi,
  useSensors,
} from './sensorStore';

interface Props {
  expId: string;
  /** The frame on screen: a temperature to count past can be set to the middle of what is under the sensor. */
  buffer?: ArrayBuffer;
  /** The frame box on screen, in px: where a length scale added from here is put. */
  view: { w: number; h: number };
}

/**
 * One sensor's settings: the numbers it is set up WITH — a front's temperature, a surface's emissivity, a
 * mass — and nothing it reads or is: its name, its type, its shape and which reading its label shows are
 * in its menu, and which readings the chart draws is picked on the chart (user, 2026-12-17:
 * docs/instruments-architecture-plan.md §4.5). So a kind that takes no such number has no settings
 * (sensorStore hasSettings). Every change takes at once — the marker on the frame and the chart follow as
 * it is typed. Opened by "Settings" in a sensor's menu, or a double-click on it.
 */
const SensorSettings = ({ expId, buffer, view }: Props) => {
  const sensors = useSensors(expId);
  const settingsId = useSensorUi((s) => s.settingsId);
  const openSettings = useSensorUi((s) => s.openSettings);
  const unit = useCommonStore((s) => s.temperatureUnit);
  const place = sensors.findIndex((s) => s.id === settingsId);
  const sensor = place >= 0 ? sensors[place] : null;
  // (A sensor turned into a type that has none while its settings are open: nothing to show.)
  if (!sensor || !hasSettings(sensor.kind)) return null;

  const spec = SENSOR_SPECS[sensor.kind];
  const frame = frameOf(buffer);
  const cal = calibrationOf(sensors);
  const patch = (fields: Partial<VirtualSensor>) => updateSensor(expId, { ...sensor, ...fields });
  const close = () => openSettings(null);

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
  // The readings that wait for a length scale (a heat flux, an area in cm²): without one on the picture
  // the way to it is here, not back through the library.
  // (An edge sensor goes by the name of the front sensor it is a way of working of.)
  const name = SENSOR_SPECS[listedKind(sensor.kind)].name;
  const scaled = spec.channels.filter((c) => c.scale);
  const needsScale = scaled.length > 0 && !cal.cmPerPx;
  const addScale = () => {
    // Out of the way: the bar is on the picture, selected, to be laid where it belongs.
    if (addLengthScale(expId, { width: view.w || 360, height: view.h || 480 }, frame)) close();
  };

  return (
    <Modal
      open
      onCancel={close}
      width={460}
      centered
      className="vsensor-settings"
      title={
        // (The length scale has no label: its window is headed by what it is.)
        sensorLabel(sensor, place) ? (
          <span>
            <span style={{ color: seriesColor(sensor, place) }}>{sensorLabel(sensor, place)}</span> · {name}
          </span>
        ) : (
          name
        )
      }
      footer={
        <div className="vsensor-settings-foot">
          <Button
            danger
            onClick={() =>
              confirmDelete(`Delete this ${name.toLowerCase()}?`, () => {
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

      {/* Which side of its temperature an isotherm area sensor counts, as a pick of two that reads on into
          the temperature below — in place of the switch "Count what is colder" (user, 2026-12-20: "改成二选一"). */}
      {sensor.kind === 'isoArea' && (
        <div className="vsensor-field">
          <label>Count what is</label>
          <div className="vsensor-field-input">
            <Segmented<'above' | 'below'>
              value={sensor.below ? 'below' : 'above'}
              options={[
                { value: 'above', label: 'Hotter than' },
                { value: 'below', label: 'Colder than' },
              ]}
              onChange={(side) => patch({ below: side === 'below' })}
            />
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

      {spec.belowLabel && sensor.kind !== 'isoArea' && (
        <div className="vsensor-field vsensor-field-row">
          <label htmlFor="vsensor-below">{spec.belowLabel}</label>
          <Switch id="vsensor-below" size="small" checked={!!sensor.below} onChange={(v) => patch({ below: v })} />
        </div>
      )}

      {sensor.kind === 'scale' && (
        <p className="vsensor-settings-note">
          {cal.cmPerPx
            ? `One pixel of the thermal image is ${Number(cal.cmPerPx.toPrecision(3))} cm here. Every sensor now reads its lengths, areas and speeds in centimeters.`
            : 'Lay the bar along something whose length you know, and enter that length.'}
        </p>
      )}
    </Modal>
  );
};

export default SensorSettings;
