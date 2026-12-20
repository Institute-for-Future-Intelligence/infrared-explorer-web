// A recording's instruments as ONE list.
//
// What is put on the frame is kept in three places — the thermometers (a subcollection, in the order of
// the experiment's thermometersId), the profile lines (its `profileLines`: thermorulers, thermoprotractors,
// heat flow arrows) and the virtual sensors (its `sensors`) — each with the fields it was first written
// with, and that is not changed: a recording made by any version of the app or the website opens in every
// other (docs/instruments-architecture-plan.md §0). What is the same about them — a kind, a label, a
// color, and what is done to any instrument: rename it, take it off — is read and done here, so the menus,
// the selection, the charts and the catalog work on an instrument without knowing where it is kept.
//
// What a kind IS (its shape, its readings, where it is kept) is the app's table,
// measure/core/instruments.ts. An entry of a kind this page does not know is not in the list: it is
// neither drawn nor read, and it stays in its store as it came (virtualSensors.ts sensorsToKeep).

import { useMemo } from 'react';
import useCommonStore from '../../../stores/common';
import { ProfileLine, Thermometer } from '../../../types';
import { seriesColor } from '../../../utils/constants';
import { LineKind, lineColor, lineKind, lineLabel } from '../../../utils/lineProfile';
import { INSTRUMENT_SPECS, InstrumentKind, InstrumentSpec, InstrumentStore } from '../../../measure/core/instruments';
import { VirtualSensor, cleanSensors, isSensorKind, listedKind } from '../../../measure/core/virtualSensors';
import { removeSensor, renameSensor, sensorLabel, useSensors } from '../sensors/sensorStore';

interface Common {
  /** Its id in its own store. Two stores may hold the same id: `key` is what tells every instrument apart. */
  id: string;
  key: string;
  kind: InstrumentKind;
  spec: InstrumentSpec;
  /** Its place in its own store's list: what one saved without a label or a color shows by. */
  place: number;
  /** "T3", "R1", "S2" — or the name it was given. */
  label: string;
  /** The series color it draws in, on the frame and in every chart. */
  color: string;
}

export interface ThermometerInstrument extends Common {
  store: 'thermometers';
  source: Thermometer;
}
export interface LineInstrument extends Common {
  store: 'profileLines';
  source: ProfileLine;
}
export interface SensorInstrument extends Common {
  store: 'sensors';
  source: VirtualSensor;
}
/** One instrument on the frame, with what its store keeps of it (`source`) as it is. */
export type Instrument = ThermometerInstrument | LineInstrument | SensorInstrument;

export const instrumentKey = (store: InstrumentStore, id: string) => `${store}:${id}`;

const KIND_OF_LINE: Record<LineKind, InstrumentKind> = {
  ruler: 'ruler',
  path: 'ruler',
  arc: 'protractor',
  flow: 'heatFlow',
};
/** The instrument a profile line is: a folded thermoruler is a thermoruler. */
export const lineInstrumentKind = (line: Pick<ProfileLine, 'arc' | 'flow' | 'path'>): InstrumentKind =>
  KIND_OF_LINE[lineKind(line)];

export const thermometerLabel = (t: Pick<Thermometer, 'name'> | undefined, place: number): string =>
  t?.name?.trim() || `T${place + 1}`;

/** What a recording keeps of its instruments, store by store, as the page holds it. */
export interface InstrumentStores {
  /** In the order of the experiment's thermometersId. */
  thermometers?: readonly Thermometer[];
  profileLines?: readonly ProfileLine[];
  /** The sensors already read through cleanSensors (sensorStore.ts useSensors / sensorsOf). */
  sensors?: readonly VirtualSensor[];
}

/** The three stores as one list: thermometers, then lines, then sensors — each in its store's order. */
export function listInstruments(stores: InstrumentStores): Instrument[] {
  const out: Instrument[] = [];
  (stores.thermometers ?? []).forEach((source, place) =>
    out.push({
      store: 'thermometers',
      id: source.id,
      key: instrumentKey('thermometers', source.id),
      kind: 'thermometer',
      spec: INSTRUMENT_SPECS.thermometer,
      place,
      label: thermometerLabel(source, place),
      color: seriesColor(source, place),
      source,
    }),
  );
  (stores.profileLines ?? []).forEach((source, place) => {
    const kind = lineInstrumentKind(source);
    out.push({
      store: 'profileLines',
      id: source.id,
      key: instrumentKey('profileLines', source.id),
      kind,
      spec: INSTRUMENT_SPECS[kind],
      place,
      label: lineLabel(source, place),
      color: lineColor(source, place),
      source,
    });
  });
  (stores.sensors ?? []).forEach((source, place) =>
    out.push({
      store: 'sensors',
      id: source.id,
      key: instrumentKey('sensors', source.id),
      kind: source.kind,
      spec: INSTRUMENT_SPECS[source.kind],
      place,
      label: sensorLabel(source, place),
      color: seriesColor(source, place),
      source,
    }),
  );
  return out;
}

const NO_IDS: string[] = [];
const NO_LINES: ProfileLine[] = [];

/** The open recording's instruments, read off the page's store now. */
export function instrumentsOf(expId: string): Instrument[] {
  const state = useCommonStore.getState();
  const exp = state.experimentMap.get(expId);
  return listInstruments({
    thermometers: (exp?.thermometersId ?? NO_IDS)
      .map((id) => state.thermometerMap.get(id))
      .filter((t): t is Thermometer => !!t),
    profileLines: exp?.profileLines ?? NO_LINES,
    sensors: cleanSensors(exp?.sensors),
  });
}

/** The open recording's instruments (the same array until one of them changes). */
export function useInstruments(expId: string): Instrument[] {
  const ids = useCommonStore((s) => s.experimentMap.get(expId)?.thermometersId) ?? NO_IDS;
  const thermometerMap = useCommonStore((s) => s.thermometerMap);
  const profileLines = useCommonStore((s) => s.experimentMap.get(expId)?.profileLines) ?? NO_LINES;
  const sensors = useSensors(expId);
  return useMemo(
    () =>
      listInstruments({
        thermometers: ids.map((id) => thermometerMap.get(id)).filter((t): t is Thermometer => !!t),
        profileLines,
        sensors,
      }),
    [ids, thermometerMap, profileLines, sensors],
  );
}

/** One instrument of the open recording, by the store it is kept in and its id there. */
export const instrumentOf = (expId: string, store: InstrumentStore, id: string): Instrument | undefined =>
  instrumentsOf(expId).find((i) => i.store === store && i.id === id);

/**
 * What an instrument is called ("Heat loss sensor"): its kind's name — and a sensor that is another kind's
 * second way of working goes by that kind's (an edge sensor is a front sensor that finds its place by the
 * steepest change: the core's listedKind), wherever it is named: its menu, a table, a message.
 */
export const instrumentName = (instrument: Pick<Instrument, 'kind' | 'spec'>) =>
  isSensorKind(instrument.kind) ? INSTRUMENT_SPECS[listedKind(instrument.kind)].name : instrument.spec.name;

/** What an instrument is called in a sentence ("Delete this heat loss sensor?"). */
export const instrumentNoun = (instrument: Pick<Instrument, 'kind' | 'spec'>) =>
  instrumentName(instrument).toLowerCase();

// ---- What is done to any instrument --------------------------------------------------------------------
// Each goes to the store the instrument is kept in, through the action that store already has: so the
// owner's saves, the undo history and the selection hear of it as they always did.

/** Give an instrument a name — or, with nothing, take its name off: it then shows its own label again. */
export function renameInstrument(expId: string, instrument: Instrument, name: string | undefined): void {
  const next = name?.trim() || undefined;
  const state = useCommonStore.getState();
  if (instrument.store === 'thermometers') state.renameThermometer(expId, instrument.id, next);
  else if (instrument.store === 'profileLines') state.renameProfileLine(expId, instrument.id, next);
  else renameSensor(expId, instrument.id, next);
}

/** Take an instrument off the frame. */
export function removeInstrument(expId: string, instrument: Instrument): void {
  const state = useCommonStore.getState();
  if (instrument.store === 'thermometers') state.removeThermometer(expId, instrument.id);
  else if (instrument.store === 'profileLines') state.removeProfileLine(expId, instrument.id);
  else removeSensor(expId, instrument.id);
}
