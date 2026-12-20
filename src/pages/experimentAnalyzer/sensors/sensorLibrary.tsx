import { RefObject, useState } from 'react';
import { Modal, Segmented } from 'antd';
import { Clock, Plus, Ruler } from 'lucide-react';
import useCommonStore from '../../../stores/common';
import {
  BasicInstrumentKind,
  INSTRUMENT_GROUPS,
  INSTRUMENT_KINDS,
  INSTRUMENT_SPECS,
  InstrumentGroup,
  InstrumentKind,
  catalogChannels,
  firstReadingNeedsClock,
  isOffered,
  usesLengthScale,
} from '../../../measure/core/instruments';
import { SensorKind } from '../../../measure/core/virtualSensors';
import { frameSizeOf } from '../../../measure/framePointer';
import { addShapedLine } from '../profileLine/addShapedLine';
import {
  AreaIcon,
  HeatFlowIcon,
  IconSVG,
  ProtractorIcon,
  RulerIcon,
  ThermometerIcon,
} from '../instruments/instrumentIcons';
import { SensorGlyph } from './sensorMarker';
import { calibrationOf, frameOf } from './sensorReadings';
import {
  MAX_SENSORS,
  addLengthScale,
  addSensor,
  sayPictureFull,
  selectSensor,
  useSensorUi,
  useSensors,
} from './sensorStore';

interface Props {
  expId: string;
  /** The sensor layer over the frame: a new sensor is sized from it, so a ring is a circle on screen. */
  layerRef: RefObject<SVGSVGElement>;
  /** The frame on screen: a front or an isotherm sensor starts at the middle of what it has under it. */
  buffer?: ArrayBuffer;
  /** Put a thermometer on the frame (the player's own: it reads the place at once) — `overArea`: one
   *  with a rectangle to measure in. */
  onAddThermometer?: (overArea?: boolean) => void;
  /** The picture has no clock (a set of photos, a single frame): what reads only against time waits. */
  noClock?: boolean;
}

const BASIC_ICONS: Record<BasicInstrumentKind, IconSVG> = {
  thermometer: ThermometerIcon,
  ruler: RulerIcon,
  protractor: ProtractorIcon,
  heatFlow: HeatFlowIcon,
};
const isBasic = (kind: InstrumentKind): kind is BasicInstrumentKind => kind in BASIC_ICONS;

/** A basic instrument's picture: its toolbar glyph on the patch of warm and cold the sensors' are drawn on. */
const BasicGlyph = ({ kind }: { kind: BasicInstrumentKind | 'area' }) => {
  const Icon = kind === 'area' ? AreaIcon : BASIC_ICONS[kind];
  const gradient = `vsensor-glyph-${kind}`;
  return (
    <svg className="vsensor-glyph" viewBox="0 0 72 52" width={72} height={52} aria-hidden>
      <defs>
        <radialGradient id={gradient} cx="0.62" cy="0.42" r="0.75">
          <stop offset="0" stopColor="#f6c544" />
          <stop offset="0.3" stopColor="#e0552f" />
          <stop offset="0.65" stopColor="#7a1f6b" />
          <stop offset="1" stopColor="#1b1040" />
        </radialGradient>
      </defs>
      <rect width={72} height={52} rx={6} fill={`url(#${gradient})`} />
      <Icon x={19} y={9} width={34} height={34} fill="#fff" stroke="#fff" />
    </svg>
  );
};

type Filter = 'all' | InstrumentGroup;
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...INSTRUMENT_GROUPS.map(({ group, title }) => ({ value: group as Filter, label: title })),
];

/**
 * The catalog of every instrument that can be put on the picture — the four basic ones and the virtual
 * sensors — sorted by what is put down: a point, a line, an area (measure/core/instruments.ts). A click
 * puts one on the middle of the frame, selected, to be dragged where it belongs (a thermoruler is drawn
 * instead: the picture waits for the drag). The length scale is not one of the cards: the picture has one
 * or none, and the row at the top says which. The thermometer has two cards, being put down in two forms:
 * at a point, and — "Area", as the toolbar's key — over a rectangle. Opened from "More" in the toolbar's
 * sensor row and from the charts.
 */
const SensorLibrary = ({ expId, layerRef, buffer, onAddThermometer, noClock = false }: Props) => {
  const open = useSensorUi((s) => s.libraryOpen);
  const openLibrary = useSensorUi((s) => s.openLibrary);
  const sensors = useSensors(expId);
  const setProfileLineDrawMode = useCommonStore((s) => s.setProfileLineDrawMode);
  const [filter, setFilter] = useState<Filter>('all');
  const full = sensors.length >= MAX_SENSORS;
  const bar = sensors.find((s) => s.kind === 'scale');
  const { cmPerPx } = calibrationOf(sensors);
  const view = () => frameSizeOf(layerRef.current) ?? { width: 360, height: 480 };

  const pick = (kind: InstrumentKind) => {
    if (kind === 'thermometer') onAddThermometer?.();
    else if (kind === 'ruler') setProfileLineDrawMode(true);
    else if (kind === 'protractor') addShapedLine(expId, 'arc');
    else if (kind === 'heatFlow') addShapedLine(expId, 'flow');
    else if (!addSensor(expId, kind, view(), frameOf(buffer))) {
      sayPictureFull();
      return;
    }
    openLibrary(false);
  };

  // What the picture's length scale says, or that it has none.
  const scaleRow = (
    <div className="vsensor-library-scale">
      <Ruler size={16} aria-hidden />
      <span className="vsensor-library-scale-text">
        <b>Length scale</b>
        {bar
          ? cmPerPx
            ? ` — 1 px of the thermal image is ${Number(cmPerPx.toPrecision(3))} cm.`
            : ' — on the picture, without a length yet: double-click it to enter one.'
          : ' — none yet: lengths read in pixels of the thermal image.'}
      </span>
      <button
        type="button"
        className="vsensor-library-scale-key"
        onClick={() => {
          if (bar) selectSensor(bar.id);
          else if (!addLengthScale(expId, view(), frameOf(buffer))) return;
          openLibrary(false);
        }}
      >
        {bar ? (
          'Show'
        ) : (
          <>
            <Plus size={14} aria-hidden /> Add
          </>
        )}
      </button>
    </div>
  );

  const card = (kind: InstrumentKind) => {
    const spec = INSTRUMENT_SPECS[kind];
    const timed = firstReadingNeedsClock(kind);
    const scaled = usesLengthScale(kind);
    const waits = timed && noClock;
    const noRoom = spec.store === 'sensors' && full;
    const off = waits || noRoom;
    // What it reads, by symbol; the same symbol twice (an area as a share and as cm²) once. (Its other way
    // of working's readings too — a front sensor's, found by the steepest change: the core's catalogChannels.)
    const channels = catalogChannels(kind);
    const reads = [...new Set(channels.map((c) => c.label))].join(' · ');
    const waiting = channels.filter((c) => c.scale).map((c) => c.label);
    return (
      <button
        key={kind}
        type="button"
        className="vsensor-card"
        // What it is for, on pointing at it — or why it cannot be had.
        title={
          waits
            ? 'It reads against time: it needs a recording, and these pictures have no clock.'
            : noRoom
              ? `A picture carries up to ${MAX_SENSORS} sensors — delete one first.`
              : spec.use
        }
        aria-disabled={off}
        onClick={() => {
          if (waits) return;
          pick(kind);
        }}
      >
        {isBasic(kind) ? <BasicGlyph kind={kind} /> : <SensorGlyph kind={kind as SensorKind} />}
        <span className="vsensor-card-text">
          <span className="vsensor-card-name">
            {spec.name}
            {reads && <span className="vsensor-card-reads">{reads}</span>}
          </span>
          <span className="vsensor-card-what">{spec.what}</span>
          {(timed || scaled) && (
            <span className="vsensor-card-marks">
              {timed && (
                <span className="vsensor-card-mark" title="It reads against time: it needs a recording.">
                  <Clock size={11} aria-hidden /> Recording
                </span>
              )}
              {scaled && (
                <span
                  className="vsensor-card-mark"
                  title={`${waiting.join(', ')} ${waiting.length > 1 ? 'wait' : 'waits'} for a length scale on the picture.`}
                >
                  <Ruler size={11} aria-hidden /> Length scale
                </span>
              )}
            </span>
          )}
        </span>
      </button>
    );
  };

  // The thermometer's other form, among the areas: put down with a rectangle to measure in (the toolbar's
  // "Area" key). It is the thermometer — what it reads and what it is for are the thermometer's own.
  const thermometer = INSTRUMENT_SPECS.thermometer;
  const areaCard = (
    <button
      key="area"
      type="button"
      className="vsensor-card"
      title={thermometer.use}
      onClick={() => {
        onAddThermometer?.(true);
        openLibrary(false);
      }}
    >
      <BasicGlyph kind="area" />
      <span className="vsensor-card-text">
        <span className="vsensor-card-name">
          Area thermometer
          <span className="vsensor-card-reads">
            {[...new Set(thermometer.channels.map((c) => c.label))].join(' · ')}
          </span>
        </span>
        <span className="vsensor-card-what">
          A thermometer over a rectangle or an ellipse: the mean of the region, how uneven it is (σ), its hottest and
          coldest points, how its temperatures are spread (their median, the range of the middle 90%), and how fast it
          changes.
        </span>
      </span>
    </button>
  );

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
      <div className="vsensor-library-top">
        <Segmented<Filter> size="small" options={FILTERS} value={filter} onChange={setFilter} />
        <span className="vsensor-library-count">
          {sensors.length} of {MAX_SENSORS} sensors on the picture
        </span>
      </div>
      {scaleRow}
      {INSTRUMENT_GROUPS.filter(({ group }) => filter === 'all' || filter === group).map(({ group, title }) => {
        // (The length scale has the row above; a thermometer needs the player's own way of adding one.)
        const kinds = INSTRUMENT_KINDS.filter(
          (k) =>
            INSTRUMENT_SPECS[k].group === group &&
            k !== 'scale' &&
            // A card for every kind that is one to pick (the core's isOffered): none for a sensor whose
            // readings a basic instrument takes now — a gradient ruler (the thermoruler), a ring (a
            // thermoprotractor opened to a full circle), a heat flux sensor (the heat flow arrow), a
            // distribution sensor (the area thermometer) — nor for an edge sensor, which is the front
            // sensor's other way of finding its place (its menu's Locate By).
            isOffered(k) &&
            (k !== 'thermometer' || !!onAddThermometer),
        );
        if (!kinds.length && !(group === 'areas' && onAddThermometer)) return null;
        return (
          <section key={group} className="vsensor-library-group">
            <h4>{title}</h4>
            <div className="vsensor-library-grid">
              {group === 'areas' && onAddThermometer && areaCard}
              {kinds.map(card)}
            </div>
          </section>
        );
      })}
    </Modal>
  );
};

export default SensorLibrary;
