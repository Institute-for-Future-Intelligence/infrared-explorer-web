import { RefObject } from 'react';
import { Modal, message } from 'antd';
import { SENSOR_GROUPS, SENSOR_KINDS, SENSOR_SPECS, SensorKind } from '../../../measure/core/virtualSensors';
import { frameSizeOf } from '../../../measure/framePointer';
import { SensorGlyph } from './sensorMarker';
import { frameOf } from './sensorReadings';
import { MAX_SENSORS, addSensor, useSensorUi, useSensors } from './sensorStore';

interface Props {
  expId: string;
  /** The sensor layer over the frame: a new sensor is sized from it, so a ring is a circle on screen. */
  layerRef: RefObject<SVGSVGElement>;
  /** The frame on screen: a front or an isotherm sensor starts at the middle of what it has under it. */
  buffer?: ArrayBuffer;
}

/**
 * The sensor library: every kind of virtual sensor, grouped by what it reads, each with its picture, what
 * it measures and what it is for. A click puts one on the middle of the frame, selected, to be dragged
 * where it belongs. Opened from "More" in the toolbar's sensor row and from the Sensor log.
 */
const SensorLibrary = ({ expId, layerRef, buffer }: Props) => {
  const open = useSensorUi((s) => s.libraryOpen);
  const openLibrary = useSensorUi((s) => s.openLibrary);
  const sensors = useSensors(expId);
  const full = sensors.length >= MAX_SENSORS;
  const hasScale = sensors.some((s) => s.kind === 'scale');

  const pick = (kind: SensorKind) => {
    if (full) {
      message.info(`A picture carries up to ${MAX_SENSORS} sensors — delete one first.`);
      return;
    }
    const view = frameSizeOf(layerRef.current) ?? { width: 360, height: 480 };
    addSensor(expId, kind, view, frameOf(buffer));
    openLibrary(false);
  };

  return (
    <Modal
      open={open}
      onCancel={() => openLibrary(false)}
      footer={null}
      width={760}
      centered
      destroyOnHidden
      title="Sensors"
      className="vsensor-library"
    >
      <p className="vsensor-library-lead">
        Instruments you put on the picture. Each turns the pixels under it into a quantity a thermometer cannot read —
        on this frame, and in a recording at every frame: the Sensor log chart plots it against time and saves it as a
        table.
      </p>
      {SENSOR_GROUPS.map(({ group, title }) => {
        const kinds = SENSOR_KINDS.filter((k) => SENSOR_SPECS[k].group === group);
        if (!kinds.length) return null;
        return (
          <section key={group} className="vsensor-library-group">
            <h4>{title}</h4>
            <div className="vsensor-library-grid">
              {kinds.map((kind) => {
                const spec = SENSOR_SPECS[kind];
                const placed = kind === 'scale' && hasScale;
                return (
                  <button
                    key={kind}
                    type="button"
                    className="vsensor-card"
                    onClick={() => pick(kind)}
                    title={spec.use}
                    aria-disabled={full && !placed}
                  >
                    <SensorGlyph kind={kind} />
                    <span className="vsensor-card-text">
                      <span className="vsensor-card-name">
                        {spec.name}
                        {spec.channels.length > 0 && (
                          <span className="vsensor-card-reads">
                            {/* What it logs, by symbol; the same symbol twice (an area as a share and as cm²) once. */}
                            {[...new Set(spec.channels.map((c) => c.label))].join(' · ')}
                          </span>
                        )}
                      </span>
                      <span className="vsensor-card-what">{spec.what}</span>
                      <span className="vsensor-card-use">
                        {placed ? 'Already on the picture — click to select it.' : spec.use}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
      <p className="vsensor-library-foot">
        {sensors.length} of {MAX_SENSORS} on the picture. Lengths read in pixels of the thermal image until a length
        scale says how long something in the picture really is.
      </p>
    </Modal>
  );
};

export default SensorLibrary;
