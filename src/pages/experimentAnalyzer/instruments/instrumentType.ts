// An instrument's Type: what it reads of the place it stands on.
//
// Inside one store that is a field of the entry: a region sensor is turned into another by its `kind`
// (the core's asSensorType). A thermometer and some of the sensors are one instrument read in different
// ways too — a thermometer at a point and a rate sensor, a thermometer over an area and every sensor of a
// region — but they are kept in different places, so turning one into the other takes it out of its store
// and puts what it becomes into the other's (docs/instruments-architecture-plan.md §4.3, P5): where it
// stood, with the outline it had, in the color it had, under the name it was given — or, where it only
// had its number, the next number of the other's letter (T3 becomes S1). Which may become which, and the
// shape of the one as the other, is the core's (measure/core/instruments.ts); here the two stores are
// changed, through the actions each already has, in one go: one step of Ctrl+Z.

import { message } from 'antd';
import useCommonStore from '../../../stores/common';
import { MeasuringAreaType, TemperatureUnit, Thermometer } from '../../../types';
import { validColorIndex } from '../../../utils/constants';
import { getThermometerValue } from '../../../utils/temperatureReader';
import {
  InstrumentKind,
  InstrumentStore,
  ThermometerSpot,
  becomesThermometer,
  sensorOfThermometer,
  thermometerOfSensor,
  thermometerTypes,
} from '../../../measure/core/instruments';
import { SensorKind, asSensorType, isSensorKind, sensorTypesOf } from '../../../measure/core/virtualSensors';
import { frameOf } from '../sensors/sensorReadings';
import { MAX_SENSORS, putSensor, removeSensor, sayPictureFull, sensorsOf, updateSensor } from '../sensors/sensorStore';
import { Instrument, instrumentNoun, instrumentOf } from './instruments';

const AREA_OF: Record<string, ThermometerSpot['area']> = {
  [MeasuringAreaType.Rectangle]: 'rect',
  [MeasuringAreaType.Ellipse]: 'ellipse',
};
const AREA_TYPE: Record<ThermometerSpot['area'], MeasuringAreaType> = {
  point: MeasuringAreaType.Point,
  rect: MeasuringAreaType.Rectangle,
  ellipse: MeasuringAreaType.Ellipse,
};
// (A measuring area with no size written is 0.15 of the frame each way: temperatureReader.ts.)
const DEFAULT_AREA = 0.15;

/** A thermometer's place and measuring area, as the core reads them. */
export const spotOfThermometer = (
  t: Pick<Thermometer, 'x' | 'y' | 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight'>,
): ThermometerSpot => ({
  x: t.x,
  y: t.y,
  area: (t.measuringAreaType && AREA_OF[t.measuringAreaType]) || 'point',
  width: t.measuringAreaWidth ?? DEFAULT_AREA,
  height: t.measuringAreaHeight ?? DEFAULT_AREA,
});

/**
 * The kinds an instrument's "Type" lists, itself among them — the thermometer first, then the sensors in
 * the library's order. Fewer than two: it has no Type.
 */
export function instrumentTypes(instrument: Instrument): InstrumentKind[] {
  if (instrument.store === 'thermometers')
    return ['thermometer', ...thermometerTypes(spotOfThermometer(instrument.source).area)];
  if (instrument.store !== 'sensors') return [];
  const own = sensorTypesOf(instrument.source);
  if (!becomesThermometer(instrument.source.kind)) return own;
  return ['thermometer', ...(own.length ? own : [instrument.source.kind])];
}

// A label that is only the instrument's number in its own store ("T3", "S2"): not a name it was given.
const NUMBERED = /^[TS]\d+$/i;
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
 * picture has no room for another sensor. (Nothing is said here: pickType.)
 */
export function turnInto(
  expId: string,
  instrument: Instrument,
  kind: InstrumentKind,
  buffer?: ArrayBufferLike | null,
): Turned | null {
  if (kind === instrument.kind) return { store: instrument.store, id: instrument.id, moved: false };
  if (!instrumentTypes(instrument).includes(kind)) return null;
  const state = useCommonStore.getState();
  const color = validColorIndex(instrument.source.colorIndex) ? instrument.source.colorIndex : instrument.place;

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
    const shape: Pick<Thermometer, 'x' | 'y' | 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight'> =
      spot.area === 'point'
        ? { x: spot.x, y: spot.y }
        : {
            x: spot.x,
            y: spot.y,
            measuringAreaType: AREA_TYPE[spot.area],
            measuringAreaWidth: spot.width,
            measuringAreaHeight: spot.height,
          };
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

/**
 * A type picked in an instrument's menu: the turn, and what is said of it — that the picture is full, or,
 * where the instrument went to the other store, what it is now and under which label (and, of a
 * thermometer that has become a sensor, that the mobile app will not show it: it draws no sensors yet).
 * True when it moved: the menu that was open was the old entry's, and is closed by whoever opened it.
 */
export function pickType(
  expId: string,
  instrument: Instrument,
  kind: InstrumentKind,
  buffer?: ArrayBufferLike | null,
): boolean {
  if (instrument.store === 'thermometers' && kind !== 'thermometer' && sensorsOf(expId).length >= MAX_SENSORS) {
    sayPictureFull();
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
