// An instrument's Type: what it reads of the place it stands on.
//
// Inside one store that is a field of the entry: a region sensor is turned into another by its `kind`
// (the core's asSensorType). A thermometer over an area, a heat flow arrow and the sensors of a region
// are one instrument read in different ways too (the arrow since 2026-12-20; user: "Type 加热流"), but they
// are kept in three different places, so turning one into another takes it out of its store and puts what
// it becomes into the other's (docs/instruments-architecture-plan.md §4.3, P5): where it stood, with the
// outline it had, in the color it had, under the name it was given — or, where it only had its number,
// the next number of the other's letter (T3 becomes S1, or H1). Which may become which, and the shape of
// the one as the other, is the core's (measure/core/instruments.ts regionTypes, sensorOfThermometer,
// thermometerOfSensor, heatFlowOfSpot, spotOfHeatFlow); here the stores are changed, through the actions
// each already has, in one go: one step of Ctrl+Z. What an instrument was set up with (a sensor's
// numbers, an arrow's style and material, a thermometer's readings) is not the other's to keep.
// (A thermometer at a point has no Type: how fast it changes — once a rate sensor's to read — is a
// reading of its own now, as an area's spread and extremes are. thermometerReadings.ts.)

import { message } from 'antd';
import useCommonStore from '../../../stores/common';
import { TemperatureUnit } from '../../../types';
import { validColorIndex } from '../../../utils/constants';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { spotOfThermometer, thermometerOfSpot } from '../../../utils/thermometerSpot';
import { fitFlowGrid, withFlow } from '../../../measure/core/probeShapes';
import { MAX_PROFILE_LINES, flowOf } from '../../../utils/lineProfile';
import { frameSizeOf } from '../../../measure/framePointer';
import {
  InstrumentKind,
  InstrumentStore,
  becomesThermometer,
  isWholeRegion,
  heatFlowOfSpot,
  regionTypes,
  sensorOfThermometer,
  spotOfHeatFlow,
  thermometerOfSensor,
} from '../../../measure/core/instruments';
import {
  SensorKind,
  asSensorType,
  isSensorKind,
  offeredTypesOf,
  sensorTypesOf,
} from '../../../measure/core/virtualSensors';
import { frameOf } from '../sensors/sensorReadings';
import { MAX_SENSORS, putSensor, removeSensor, sayPictureFull, sensorsOf, updateSensor } from '../sensors/sensorStore';
import { Instrument, instrumentNoun, instrumentOf } from './instruments';

export { spotOfThermometer };

/**
 * The kinds an instrument's "Type" lists, itself among them. Of what reads a region — a thermometer over
 * an area, a heat flow arrow, a region sensor — the thermometer first, then the arrow, then the sensors in
 * the library's order (the core's regionTypes); of any other sensor, the kinds of its own group that are
 * kinds to pick (offeredTypesOf). Fewer than two: it has no Type.
 */
export function instrumentTypes(instrument: Instrument): InstrumentKind[] {
  if (instrument.store === 'thermometers')
    // (A thermometer at a point has no Type; neither has one over a ring, which nothing else reads.)
    return isWholeRegion(spotOfThermometer(instrument.source).area) ? regionTypes() : ['thermometer'];
  if (instrument.store === 'profileLines') return flowOf(instrument.source) ? regionTypes() : [];
  const kind = instrument.source.kind;
  return becomesThermometer(kind) ? regionTypes(kind) : offeredTypesOf(instrument.source);
}

/**
 * Whether an instrument can be turned into a kind: one of its types — or, of a sensor, any kind of its own
 * group, listed or not (a front sensor's Locate By turns it into an edge sensor, which Type does not list).
 */
const canBecome = (instrument: Instrument, kind: InstrumentKind) =>
  instrumentTypes(instrument).includes(kind) ||
  (instrument.store === 'sensors' && isSensorKind(kind) && sensorTypesOf(instrument.source).includes(kind));

const HEAT_FLOW: InstrumentKind = 'heatFlow';

// A label that is only the instrument's number in its own store ("T3", "S2", a line's "H1"): not a name it
// was given.
const NUMBERED = /^[A-Z]\d+$/i;
const givenName = (name: string | undefined) => (name?.trim() && !NUMBERED.test(name.trim()) ? name.trim() : undefined);

const article = (noun: string) => (/^[aeiou]/i.test(noun) ? 'an' : 'a');

const newId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Where an instrument is after its type was picked: the same entry, or the one it has become. */
export interface Turned {
  store: InstrumentStore;
  id: string;
  /** It is another entry now, in another store: the menu that was open on the old one has nothing to show. */
  moved: boolean;
}

/**
 * Turn an instrument into another of its types (instrumentTypes). `buffer` is the frame on screen: a kind
 * that counts past a temperature starts from the middle of what is under it there, and a thermometer
 * reads its first value from it. Null when nothing was done: the kind is not one of its types, or the
 * picture has no room for another sensor or another line. (Nothing is said here: pickType.)
 */
export function turnInto(
  expId: string,
  instrument: Instrument,
  kind: InstrumentKind,
  buffer?: ArrayBufferLike | null,
): Turned | null {
  if (kind === instrument.kind) return { store: instrument.store, id: instrument.id, moved: false };
  if (!canBecome(instrument, kind)) return null;
  const state = useCommonStore.getState();
  const color = validColorIndex(instrument.source.colorIndex) ? instrument.source.colorIndex : instrument.place;

  // To and from a heat flow arrow, which is kept with the lines.
  if (kind === HEAT_FLOW) return intoHeatFlow(expId, instrument, color);
  if (instrument.store === 'profileLines') return fromHeatFlow(expId, instrument, kind, color, buffer);

  if (instrument.store === 'sensors' && isSensorKind(kind)) {
    updateSensor(expId, asSensorType(instrument.source, kind, frameOf(buffer)));
    return { store: 'sensors', id: instrument.id, moved: false };
  }

  if (instrument.store === 'thermometers') {
    const made = sensorOfThermometer(spotOfThermometer(instrument.source), kind as SensorKind, frameOf(buffer));
    if (!made) return null;
    const sensor = putSensor(expId, { ...made, name: givenName(instrument.source.name), colorIndex: color });
    if (!sensor) return null;
    state.removeThermometer(expId, instrument.id);
    return { store: 'sensors', id: sensor.id, moved: true };
  }

  if (instrument.store === 'sensors' && kind === 'thermometer') {
    const spot = thermometerOfSensor(instrument.source);
    if (!spot) return null;
    const shape = thermometerOfSpot(spot);
    let value = 0;
    try {
      if (buffer) value = getThermometerValue(buffer, shape);
    } catch {
      // (A frame that is not there yet: the player reads the thermometer at its next frame.)
    }
    const id = newId();
    removeSensor(expId, instrument.id);
    // (Without a name it is given the lowest T-number free, as any new thermometer is: addThermometer.)
    state.addThermometer(expId, {
      id,
      ...shape,
      value,
      unit: TemperatureUnit.celsius,
      name: givenName(instrument.source.name),
      colorIndex: color,
    });
    state.selectFrameItem('thermometers', id);
    return { store: 'thermometers', id, moved: true };
  }
  return null;
}

// A thermometer over an area, or a sensor of a region, as a heat flow arrow over the same rectangle or
// ellipse — and back. The arrow is added and the other taken away through the stores' own actions; it
// keeps a given name and the color.
function intoHeatFlow(expId: string, instrument: Instrument, color: number): Turned | null {
  const spot =
    instrument.store === 'thermometers'
      ? spotOfThermometer(instrument.source)
      : instrument.store === 'sensors'
        ? thermometerOfSensor(instrument.source)
        : null;
  const region = spot && heatFlowOfSpot(spot);
  if (!region) return null;
  const before = useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? [];
  if (before.length >= MAX_PROFILE_LINES) return null;
  // (Its lattice of measure points is fitted to the frame as it is on screen, as a new arrow's is.)
  const box = typeof document === 'undefined' ? null : frameSizeOf(document.getElementById('thermometers-wrapper'));
  const flow = box ? fitFlowGrid(region, box.width, box.height) : region;
  useCommonStore.getState().addShapedProfileLine(expId, withFlow(flow));
  const state = useCommonStore.getState();
  const made = (state.experimentMap.get(expId)?.profileLines ?? []).find((l) => !before.some((o) => o.id === l.id));
  if (!made) return null;
  const name = givenName(instrument.source.name);
  state.updateProfileLine(expId, { ...made, ...(name ? { name } : {}), colorIndex: color });
  if (instrument.store === 'thermometers') state.removeThermometer(expId, instrument.id);
  else removeSensor(expId, instrument.id);
  useCommonStore.getState().selectFrameItem('profileLines', made.id);
  return { store: 'profileLines', id: made.id, moved: true };
}

function fromHeatFlow(
  expId: string,
  instrument: Instrument,
  kind: InstrumentKind,
  color: number,
  buffer?: ArrayBufferLike | null,
): Turned | null {
  if (instrument.store !== 'profileLines') return null;
  const flow = flowOf(instrument.source);
  if (!flow) return null;
  const state = useCommonStore.getState();
  const spot = spotOfHeatFlow(flow);
  const name = givenName(instrument.source.name);
  if (kind === 'thermometer') {
    const shape = thermometerOfSpot(spot);
    let value = 0;
    try {
      if (buffer) value = getThermometerValue(buffer, shape);
    } catch {
      // (A frame that is not there yet: the player reads the thermometer at its next frame.)
    }
    const id = newId();
    state.removeProfileLine(expId, instrument.id);
    state.addThermometer(expId, { id, ...shape, value, unit: TemperatureUnit.celsius, name, colorIndex: color });
    state.selectFrameItem('thermometers', id);
    return { store: 'thermometers', id, moved: true };
  }
  if (!isSensorKind(kind)) return null;
  const made = sensorOfThermometer(spot, kind, frameOf(buffer));
  if (!made) return null;
  const sensor = putSensor(expId, { ...made, name, colorIndex: color });
  if (!sensor) return null;
  state.removeProfileLine(expId, instrument.id);
  return { store: 'sensors', id: sensor.id, moved: true };
}

/**
 * A type picked in an instrument's menu: the turn, and what is said of it — that the picture is full, or,
 * where the instrument went to another store, what it is now and under which label (and, of one that has
 * become a sensor, that the mobile app will not show it: it draws no sensors yet).
 * True when it moved: the menu that was open was the old entry's, and is closed by whoever opened it.
 */
export function pickType(
  expId: string,
  instrument: Instrument,
  kind: InstrumentKind,
  buffer?: ArrayBufferLike | null,
): boolean {
  // (An arrow turned into a sensor needs room among the sensors, as a thermometer does; either turned into
  // an arrow needs room among the lines.)
  if (instrument.store !== 'sensors' && isSensorKind(kind) && sensorsOf(expId).length >= MAX_SENSORS) {
    sayPictureFull();
    return false;
  }
  const lines = useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? [];
  if (kind === HEAT_FLOW && instrument.kind !== HEAT_FLOW && lines.length >= MAX_PROFILE_LINES) {
    message.info(`A picture carries up to ${MAX_PROFILE_LINES} rulers, protractors and arrows — delete one first.`);
    return false;
  }
  const turned = turnInto(expId, instrument, kind, buffer);
  if (!turned?.moved) return false;
  const now = instrumentOf(expId, turned.store, turned.id);
  if (now) {
    const noun = instrumentNoun(now);
    const what = `${instrument.label} is now ${article(noun)} ${noun}, ${now.label}.`;
    message.info({
      key: 'instrument-type',
      content:
        now.store === 'sensors'
          ? `${what} The mobile app does not show virtual sensors yet, so it will not show this one.`
          : what,
      duration: now.store === 'sensors' ? 6 : 3,
    });
  }
  return true;
}
