// The region sensors as one instrument with a type.
//
// Every kind whose geometry is a box — two corners, a rectangle or the ellipse that fills it — is put on
// the picture, dragged and sized the same way; the kinds differ in what they make of the pixels inside.
// So one put on the picture is turned into another in place — "Type" in its own menu and in its settings
// (user, 2026-12-16) — without being drawn again. The library still has a card for each: they are six
// instruments to pick from (user, same day). Nothing is listed here: a kind is a type because its
// geometry says so, and it is named by its spec. The kinds themselves, and what each reads, stay the
// app's (measure/core/virtualSensors.ts); this file is the website's.

import {
  SENSOR_KINDS,
  SENSOR_SPECS,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  defaultThreshold,
} from '../../../measure/core/virtualSensors';

export const isRegionKind = (kind: SensorKind) => SENSOR_SPECS[kind].geometry === 'box';

/** The types a region sensor can be, in the library's order. */
export const REGION_KINDS: SensorKind[] = SENSOR_KINDS.filter(isRegionKind);

/** A type as a menu names it: its kind's name without the word every one of them ends in ("Heat Loss"). */
export const regionTypeName = (kind: SensorKind) =>
  SENSOR_SPECS[kind].name
    .replace(/ sensor$/i, '')
    .replace(/(^|\s)(\S)/g, (_m, space: string, letter: string) => space + letter.toUpperCase());

/**
 * A region sensor read as another type: the same region — its place, its shape — under the same name and
 * in the same color, and everything it was set up with kept (a mass typed in for a calorimeter is there
 * when it is one again). The readings it logs are the new type's first: a key means something else from
 * one type to the next (P is what a surface gives off, or what a mass takes in). A type that counts past
 * a temperature and has none yet takes the middle of what is under it in `frame`, as a new one does.
 * The sensor itself where it is not a region sensor, `kind` is not a type, or it is that type already.
 */
export function asRegionType<T extends VirtualSensor>(sensor: T, kind: SensorKind, frame?: SensorFrame | null): T {
  if (sensor.kind === kind || !isRegionKind(sensor.kind) || !isRegionKind(kind)) return sensor;
  const next: T = { ...sensor, kind };
  delete next.log;
  if (frame && next.threshold == null && SENSOR_SPECS[kind].params.some((p) => p.key === 'threshold')) {
    const threshold = defaultThreshold(next, frame);
    if (threshold != null) next.threshold = threshold;
  }
  return next;
}
