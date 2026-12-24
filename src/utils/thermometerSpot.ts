// A thermometer as the shared arithmetic sees it, and the thermometers that two sensors became.
//
// The core (measure/core/instruments.ts) speaks of a thermometer's place and measuring area as a
// ThermometerSpot; the website keeps them in the thermometer's own fields. This is the way between the
// two — and, over it, what is made of a retired sensor.
//
// Until 2026-12-18 a recording's `sensors` could hold a rate sensor (dT/dt at a point) and an area sensor
// (the mean, spread, hottest and coldest of a region). Both read what a thermometer reads, and are the
// thermometer now (user, 2026-12-18): a list that still holds one is read as holding the thermometer it
// is — at its place, with its outline, under its name, showing what it showed. Where that is written back
// is the reader's business: the analyzer writes it for the owner when the recording is opened
// (services/experiments.ts adoptRetiredSensors); a visitor, a copy and the AI's overview only read it so.

import { MeasuringAreaType, TemperatureUnit, Thermometer } from '../types';
import { ThermometerSpot, retiredSensors, thermometerAsSensor } from '../measure/core/instruments';
import { MeasureArea, RING_INNER, ringInner } from '../measure/core/regionSample';
import { RETIRED_SENSOR_KINDS } from '../measure/core/virtualSensors';
import type { VirtualSensor } from '../measure/core/virtualSensors';
import { validColorIndex } from './constants';
import { freeColorIndex, newThermometerIdentity, settleThermometers } from './sensorIdentity';

const AREA_OF: Record<string, ThermometerSpot['area']> = {
  [MeasuringAreaType.Rectangle]: 'rect',
  [MeasuringAreaType.Ellipse]: 'ellipse',
};
// (A ring is kept as the ellipse it is the rim of, with its hole beside it: isRing.)
const AREA_TYPE: Record<ThermometerSpot['area'], MeasuringAreaType> = {
  point: MeasuringAreaType.Point,
  rect: MeasuringAreaType.Rectangle,
  ellipse: MeasuringAreaType.Ellipse,
  ring: MeasuringAreaType.Ellipse,
};
// (A measuring area with no size written is 0.15 of the frame each way: temperatureReader.ts.)
const DEFAULT_AREA = 0.15;

export type Placed = Pick<
  Thermometer,
  'x' | 'y' | 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight' | 'measuringAreaInner'
>;

type Shaped = Pick<Thermometer, 'measuringAreaType' | 'measuringAreaInner'>;

/**
 * Whether a thermometer's measuring area is a ring: an ellipse with a hole in its middle, of which the
 * band between the two is read. It is kept as that — `measuringAreaType: 'ellipse'` and the hole,
 * `measuringAreaInner` — so that a reader that knows no ring still has the ellipse it is the rim of.
 */
export const isRing = (t: Shaped): boolean =>
  t.measuringAreaType === MeasuringAreaType.Ellipse &&
  typeof t.measuringAreaInner === 'number' &&
  Number.isFinite(t.measuringAreaInner);

/** A measuring area as a thermometer's menu offers it: one of the kept types, or a ring. */
export type MeasuringAreaPick = MeasuringAreaType | 'ring';

/** Which of them a thermometer's measuring area is. */
export const measuringAreaPick = (t: Shaped): MeasuringAreaPick =>
  isRing(t) ? 'ring' : (t.measuringAreaType ?? MeasuringAreaType.Point);

/**
 * A thermometer's area fields once `pick` is its measuring area: the size it had (the usual one where it
 * had none), and a hole — the usual one, the core's RING_INNER — on a ring alone.
 */
export const measuringAreaFields = (
  pick: MeasuringAreaPick,
  t: Pick<Thermometer, 'measuringAreaWidth' | 'measuringAreaHeight'>,
): Required<Pick<Thermometer, 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight'>> &
  Pick<Thermometer, 'measuringAreaInner'> => ({
  measuringAreaType: pick === 'ring' ? MeasuringAreaType.Ellipse : pick,
  measuringAreaWidth: t.measuringAreaWidth ?? DEFAULT_AREA,
  measuringAreaHeight: t.measuringAreaHeight ?? DEFAULT_AREA,
  measuringAreaInner: pick === 'ring' ? RING_INNER : undefined,
});

/**
 * The measuring area a name stands for, from whoever names one in words — the Lab Assistant's
 * add_thermometer, whose model answers with a string: an area, or null for a point and for a word that is
 * no area (which is then never written to a thermometer as its type).
 */
export const areaPickNamed = (name: string | undefined): Exclude<MeasuringAreaPick, MeasuringAreaType.Point> | null =>
  name === MeasuringAreaType.Rectangle || name === MeasuringAreaType.Ellipse || name === 'ring' ? name : null;

/** A thermometer's place and measuring area, as the core reads them. */
export const spotOfThermometer = (t: Placed): ThermometerSpot => {
  const ring = isRing(t);
  return {
    x: t.x,
    y: t.y,
    area: ring ? 'ring' : (t.measuringAreaType && AREA_OF[t.measuringAreaType]) || 'point',
    width: t.measuringAreaWidth ?? DEFAULT_AREA,
    height: t.measuringAreaHeight ?? DEFAULT_AREA,
    ...(ring ? { inner: ringInner(t.measuringAreaInner) } : {}),
  };
};

/**
 * A thermometer's measuring area as the thermometer's own sampler takes it (the core's regionSample.ts):
 * its rectangle, its ellipse or its ring. Undefined at a point.
 */
export const measureAreaOf = (t: Placed): MeasureArea | undefined => {
  const spot = spotOfThermometer(t);
  return spot.area === 'point'
    ? undefined
    : {
        kind: spot.area,
        w: spot.width,
        h: spot.height,
        ...(spot.inner != null ? { inner: spot.inner } : {}),
      };
};

/** The core's place and measuring area as a thermometer's own fields (a point carries no area fields). */
export const thermometerOfSpot = (spot: ThermometerSpot): Placed =>
  spot.area === 'point'
    ? { x: spot.x, y: spot.y }
    : {
        x: spot.x,
        y: spot.y,
        measuringAreaType: AREA_TYPE[spot.area],
        measuringAreaWidth: spot.width,
        measuringAreaHeight: spot.height,
        ...(spot.area === 'ring' ? { measuringAreaInner: ringInner(spot.inner) } : {}),
      };

/** What a thermometer is read as a sensor from: its place, its measuring area and its two picks. */
export type ReadThermometer = Placed & Pick<Thermometer, 'id' | 'name' | 'colorIndex' | 'primary' | 'log'>;

/**
 * A thermometer as the sensors' arithmetic reads it (the core's thermometerAsSensor), under its own label
 * and in its own color. `place` is its place among the recording's thermometers — what one saved without
 * a name or a color shows by. Made on the spot, never kept.
 */
export const thermometerSensor = (t: ReadThermometer, place: number): VirtualSensor => ({
  ...thermometerAsSensor(spotOfThermometer(t), t, t.id),
  name: t.name?.trim() || `T${place + 1}`,
  colorIndex: t.colorIndex ?? place,
});

// A label that is only an instrument's number in its store ("T3", "S2"): not a name it was given.
const NUMBERED = /^[TS]\d+$/i;

type Known = Pick<Thermometer, 'id' | 'name' | 'colorIndex'>;

/**
 * The thermometers a stored list's retired sensors are (`rawSensors`: a document's `sensors`, as it
 * came), beside the thermometers already there. Each keeps the sensor's id — so one that was made a
 * thermometer before is not made again — its place and outline, the name it was given (a bare "S2"
 * becomes the next free T-number), its color unless a thermometer has it, and what it showed: `primary`
 * and `log`. `value` is the frame's to give.
 */
export function thermometersOfRetiredSensors(rawSensors: unknown, existing: readonly Known[]): Thermometer[] {
  const retired = retiredSensors(rawSensors).filter((r) => !existing.some((t) => t.id === r.id));
  if (!retired.length) return [];
  // (The ones already there under the label and color each shows by, for the new ones to keep clear of.)
  const taken: Pick<Thermometer, 'name' | 'colorIndex'>[] = [...settleThermometers(existing)];
  return retired.map((r) => {
    const given = r.name && !NUMBERED.test(r.name) ? r.name : undefined;
    const free = !taken.some((t) => t.colorIndex === r.colorIndex);
    const made: Thermometer = {
      id: r.id,
      ...thermometerOfSpot(r.spot),
      value: 0,
      unit: TemperatureUnit.celsius,
      name: given ?? newThermometerIdentity(taken).name,
      colorIndex: validColorIndex(r.colorIndex) && free ? r.colorIndex : freeColorIndex(taken),
      ...r.picks,
    };
    taken.push(made);
    return made;
  });
}

/** A stored list of sensors without the retired ones: what is left once those are thermometers. */
export const withoutRetiredSensors = <T>(rawSensors: T): T =>
  Array.isArray(rawSensors)
    ? (rawSensors.filter(
        (s) => !(s && typeof s === 'object' && RETIRED_SENSOR_KINDS.includes((s as { kind?: unknown }).kind as string)),
      ) as unknown as T)
    : rawSensors;
