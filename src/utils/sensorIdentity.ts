// What tells one sensor from another on the page: its label ("T3", "R2") and its colour. A sensor keeps
// both — deleting T2 of four leaves T1, T3 and T4, each in the colour it had; nothing is renumbered or
// recoloured to close the gap (decided 2026-12-01). Until then both were the sensor's place in the list,
// worked out on show, so a delete changed the ones after it, and a reload could too: a recording's
// thermometers come back in document order, not the order they were added in.
//
// So both are KEPT on the sensor: the label as its `name`, the colour as `colorIndex` (which of the series
// colours, and of the marker shapes — utils/constants seriesColor / seriesShape). A new sensor gets them on
// the way in: the lowest number and the lowest colour not in use. One saved without them (an older
// recording, one from the app) gets them where it stands — its place, which is what it shows until then —
// the moment the list is about to change.

import { validColorIndex } from './constants';

export type SensorIdentity = { name?: string | null; colorIndex?: number | null };

// The number in a label of the given form ("T3" → 3), or null for any other name.
const numberOf = (name: string | null | undefined, form: RegExp): number | null => {
  const m = name?.trim().match(form);
  return m ? Number(m[1]) : null;
};

const firstFree = (taken: Set<number>, from: number): number => {
  let n = from;
  while (taken.has(n)) n++;
  return n;
};

/**
 * A number for every item that needs one: its place in the list (counted from `base`), or, where another
 * item already holds that number, the lowest one still free — so no two share one. `held[i]` is what item
 * i holds already (null for none); `needs[i]` says whether it is to be given one.
 */
const fill = (held: (number | null)[], needs: boolean[], base: number): (number | null)[] => {
  const taken = new Set(held.filter((n): n is number => n != null));
  const out = held.slice();
  // First the ones whose own place is free, so a clash elsewhere cannot take it from them.
  needs.forEach((need, i) => {
    if (need && !taken.has(i + base)) {
      out[i] = i + base;
      taken.add(i + base);
    }
  });
  needs.forEach((need, i) => {
    if (need && out[i] == null) {
      out[i] = firstFree(taken, base);
      taken.add(out[i] as number);
    }
  });
  return out;
};

const unnamed = (it: SensorIdentity) => !it.name?.trim();
const uncoloured = (it: SensorIdentity) => !validColorIndex(it.colorIndex);

/**
 * Give every sensor of the list the label and the colour it lacks (see the top of the file). `form` reads
 * the number out of a label, `labelOf` writes one. The same array comes back when nothing was missing.
 */
export function settleSensors<T extends SensorIdentity>(
  items: readonly T[],
  form: RegExp,
  labelOf: (item: T, n: number) => string,
): T[] {
  if (!items.some((it) => unnamed(it) || uncoloured(it))) return items as T[];
  const numbers = fill(
    items.map((it) => numberOf(it.name, form)),
    items.map(unnamed),
    1,
  );
  const colours = fill(
    items.map((it) => (uncoloured(it) ? null : (it.colorIndex as number))),
    items.map(uncoloured),
    0,
  );
  return items.map((it, i) =>
    unnamed(it) || uncoloured(it)
      ? {
          ...it,
          name: unnamed(it) ? labelOf(it, numbers[i] as number) : it.name,
          colorIndex: colours[i] as number,
        }
      : it,
  );
}

/** The number a new sensor's label takes: the lowest one no label in the list uses. */
export const freeNumber = (items: readonly SensorIdentity[], form: RegExp): number =>
  firstFree(new Set(items.map((it) => numberOf(it.name, form)).filter((n): n is number => n != null)), 1);

/** The colour a new sensor takes: the lowest one no sensor in the list has. */
export const freeColorIndex = (items: readonly SensorIdentity[]): number =>
  firstFree(new Set(items.map((it) => it.colorIndex).filter(validColorIndex)), 0);

const THERMOMETER_LABEL = /^T(\d+)$/i;

/** Thermometers, each with its label and colour: see settleSensors. */
export const settleThermometers = <T extends SensorIdentity>(list: readonly T[]): T[] =>
  settleSensors(list, THERMOMETER_LABEL, (_, n) => `T${n}`);

/** The label and colour of a thermometer added to the list. */
export const newThermometerIdentity = (list: readonly SensorIdentity[]): { name: string; colorIndex: number } => ({
  name: `T${freeNumber(list, THERMOMETER_LABEL)}`,
  colorIndex: freeColorIndex(list),
});
