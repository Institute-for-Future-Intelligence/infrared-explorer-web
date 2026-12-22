// The virtual sensors of the open recording: where they are kept, and what is done to them.
//
// What a sensor IS — its kinds, its geometry, what it reads from a frame — is the app's
// (measure/core/virtualSensors.ts, a verbatim copy; edit it in the app repo). Here is the website's side:
// the list lives ON the experiment (experimentMap[id].sensors, the document's `sensors` field), like its
// profile lines, so a recording opens with the sensors its owner put on it. Which are selected is the frame's
// own selection (stores/common frameSelection.sensors), one with the thermometers, lines and notes, so any
// of them are picked and deleted together; which one is hovered or being set up is page state, in the
// small store below.

import { useMemo } from 'react';
import { create } from 'zustand';
import { message } from 'antd';
import useCommonStore, { withChartOpened } from '../../../stores/common';
import { ExperimentGraphOption } from '../../../types';
import { chartBroughtBy } from '../../../utils/chartsToDraw';
import {
  SENSOR_SPECS,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  cleanSensors,
  defaultThreshold,
  isRegionKind,
  newSensorPoints,
  sensorsToKeep,
} from '../../../measure/core/virtualSensors';
import { freeColorIndex, freeNumber } from '../../../utils/sensorIdentity';

/** How many sensors one recording carries: past this the picture is all instruments. */
export const MAX_SENSORS = 12;

const NO_SENSORS: VirtualSensor[] = [];
const SENSOR_LABEL = /^S(\d+)$/i;

interface SensorUiState {
  hoveredId: string | null;
  /** The library — the gallery a sensor is picked from — is open. */
  libraryOpen: boolean;
  /** The sensor whose settings are open. */
  settingsId: string | null;
  /**
   * A sensor asked for from where the frame is not at hand (a key of the toolbar): the layer over the
   * frame, which knows its size and what it shows, puts it on (SensorLayer).
   */
  pendingAdd: SensorKind | null;
  hover: (id: string | null) => void;
  openLibrary: (open?: boolean) => void;
  openSettings: (id: string | null) => void;
  requestAdd: (kind: SensorKind | null) => void;
}

export const useSensorUi = create<SensorUiState>((set) => ({
  hoveredId: null,
  libraryOpen: false,
  settingsId: null,
  pendingAdd: null,
  hover: (id) => set((s) => (s.hoveredId === id ? s : { hoveredId: id })),
  openLibrary: (open = true) => set({ libraryOpen: open }),
  openSettings: (id) => set({ settingsId: id }),
  requestAdd: (kind) => set({ pendingAdd: kind }),
}));

// What the document carries is read through cleanSensors — it is not validated on the way in, and one
// written by a later version of the app may hold a kind this page does not know — once per list: the
// cleaned list is kept against the list it was made from, so it is the same array until that changes.
const cleaned = new WeakMap<object, VirtualSensor[]>();
const tidy = (raw: unknown): VirtualSensor[] => {
  if (!Array.isArray(raw) || raw.length === 0) return NO_SENSORS;
  let list = cleaned.get(raw);
  if (!list) {
    list = cleanSensors(raw);
    cleaned.set(raw, list);
  }
  return list;
};

/** The recording's sensors (the same array until one changes). */
export const useSensors = (expId: string): VirtualSensor[] =>
  tidy(useCommonStore((s) => s.experimentMap.get(expId)?.sensors));

export const sensorsOf = (expId: string): VirtualSensor[] =>
  tidy(useCommonStore.getState().experimentMap.get(expId)?.sensors);

/** The sensors selected on the frame, by id (the same array until the selection changes). */
export const useSelectedSensors = (): string[] => useCommonStore((s) => s.frameSelection.sensors);

/**
 * Select a sensor: alone (`only`), in or out of what is selected (`toggle`: Shift / Ctrl / ⌘ held), or
 * left as it is when it is already part of the selection (`ensure`: a right-click).
 */
export const selectSensor = (id: string, mode: 'only' | 'toggle' | 'ensure' = 'only') =>
  useCommonStore.getState().selectFrameItem('sensors', id, mode);

/**
 * The sensors a chart draws strongly, the rest faintly: the one pointed at — on the picture or in a chart —
 * else those selected. Null while there is neither: all are drawn alike.
 */
export const useEmphasizedSensors = (): ReadonlySet<string> | null => {
  const hoveredId = useSensorUi((s) => s.hoveredId);
  const selected = useSelectedSensors();
  return useMemo(
    () => (hoveredId ? new Set([hoveredId]) : selected.length ? new Set(selected) : null),
    [hoveredId, selected],
  );
};

// `brought`: the chart a sensor just added brings with it, turned on in the same write (utils/chartsToDraw.ts).
const write = (expId: string, sensors: VirtualSensor[], brought: ExperimentGraphOption | null = null) => {
  const state = useCommonStore.getState();
  const exp = state.experimentMap.get(expId);
  if (!exp) return;
  // What the list holds of kinds this version does not know (a later app's) stays in it, untouched and
  // unseen: this page neither draws nor reads those, and they are not its to drop.
  const next = { ...exp, sensors: sensorsToKeep(sensors, exp.sensors) as VirtualSensor[] };
  state.setExperiment(expId, withChartOpened(next, brought, state.thermometerMap));
};

const newId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A series colour made light enough to read on the label's dark plate (the darkest are olive and slate). */
export const onDark = (hex: string) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c: number) => Math.round(c + (255 - c) * 0.45);
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
};

/**
 * The colour of the probe the others are read against, on a sensor of several probes: none of the series
 * colours, nor the selection's, so it is told from the rest whichever sensor it is on.
 */
export const REFERENCE_COLOR = '#ff4fd8';

/**
 * The sensors that are numbered and colored as a series: all of them but the picture's length scale. That
 * reads nothing, there is one of it, and it is called what it is — so it takes no S-number and no color
 * (user, 2026-12-21: "标尺不占序号"). One put down before then has a name and a color in its document:
 * neither is shown, nor counted here, and both are written back as they came.
 */
const inSeries = (list: readonly VirtualSensor[]) => list.filter((s) => s.kind !== 'scale');

/**
 * A sensor's label: its own name, else its place ("S2") — what one saved without a name shows. The length
 * scale has none: whoever names it says "Length scale".
 */
export const sensorLabel = (sensor: VirtualSensor, place: number) =>
  sensor.kind === 'scale' ? '' : sensor.name?.trim() || `S${place + 1}`;

/**
 * Put a new sensor of `kind` on the picture, at the middle of a view `width` × `height` px (the frame box
 * as it is on screen, so a ring is a circle and a box a square there). `frame`, when the shown frame's
 * temperatures are at hand, gives a front or an isotherm sensor a temperature to start from: halfway
 * between the coldest and hottest it has under it. The new one is selected. Null when the picture is full.
 */
export function addSensor(
  expId: string,
  kind: SensorKind,
  view: { width: number; height: number },
  frame?: SensorFrame | null,
): VirtualSensor | null {
  const list = sensorsOf(expId);
  if (list.length >= MAX_SENSORS) return null;
  // The picture carries one length scale: a second would leave it unclear which one the others read by.
  if (kind === 'scale') {
    const bar = list.find((s) => s.kind === 'scale');
    if (bar) {
      useCommonStore.getState().setHiddenOnFrame(expId, ['sensors'], false);
      selectSensor(bar.id);
      return bar;
    }
  }
  // Staggered a little, so a second sensor of a kind does not land exactly on the first.
  // (A region sensor may be another kind by now than the one it was put down as: the core's asSensorType.)
  const same = list.filter((s) => s.kind === kind || (isRegionKind(kind) && isRegionKind(s.kind))).length;
  const shift = (same % 4) * 0.06 * Math.min(view.width, view.height);
  const points = newSensorPoints(kind, view.width / 2 + shift, view.height / 2 + shift, view.width, view.height);
  const sensor: VirtualSensor = {
    id: newId(),
    kind,
    ...(kind === 'scale'
      ? {}
      : { name: `S${freeNumber(inSeries(list), SENSOR_LABEL)}`, colorIndex: freeColorIndex(inSeries(list)) }),
    ...points,
  };
  if (frame && SENSOR_SPECS[kind].params.some((p) => p.key === 'threshold')) {
    const threshold = defaultThreshold(sensor, frame);
    if (threshold != null) sensor.threshold = threshold;
  }
  // The first sensor of a line brings T(r) with it, the first ring T(θ): the chart that draws the
  // temperature under it, which was not offered until there was something for it to draw.
  const profileLines = useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? [];
  write(expId, [...list, sensor], chartBroughtBy({ sensor: kind }, { profileLines, sensors: list }));
  // (One added while the sensors are hidden shows them again, as with a thermometer or a line.)
  useCommonStore.getState().setHiddenOnFrame(expId, ['sensors'], false);
  selectSensor(sensor.id);
  return sensor;
}

/**
 * Put a sensor that is already made on the picture — what a thermometer is as a sensor, when it is turned
 * into one (instruments/instrumentType.ts) — under the name and in the color it brings, else the next
 * S-number and the first color free. It is selected. Null when the picture is full.
 */
export function putSensor(expId: string, made: Omit<VirtualSensor, 'id'>): VirtualSensor | null {
  const list = sensorsOf(expId);
  if (list.length >= MAX_SENSORS) return null;
  const sensor: VirtualSensor = {
    ...made,
    id: newId(),
    name: made.name?.trim() || `S${freeNumber(inSeries(list), SENSOR_LABEL)}`,
    colorIndex: made.colorIndex ?? freeColorIndex(inSeries(list)),
  };
  write(expId, [...list, sensor]);
  useCommonStore.getState().setHiddenOnFrame(expId, ['sensors'], false);
  selectSensor(sensor.id);
  return sensor;
}

/** Said where a sensor is asked for and the picture has no room for one. */
export const sayPictureFull = () => message.info(`A picture carries up to ${MAX_SENSORS} sensors — delete one first.`);

/**
 * Put the picture's length scale on it (the one it has is selected instead): what the readings that wait
 * for one are sent to — a heat flux, an area in cm². Says what to do with it, or why there is none.
 */
export function addLengthScale(
  expId: string,
  view: { width: number; height: number },
  frame?: SensorFrame | null,
): VirtualSensor | null {
  const had = sensorsOf(expId).some((s) => s.kind === 'scale');
  const bar = addSensor(expId, 'scale', view, frame);
  if (!bar) sayPictureFull();
  else if (!had)
    message.info(
      'Length scale added. Lay it along something whose length you know, then double-click it to enter that length.',
      6,
    );
  return bar;
}

/**
 * Whether a kind has a settings window at all: it holds what a sensor is set up WITH — a temperature to
 * count past, an emissivity, a mass — and nothing else, so a kind that takes no such number has none
 * (its name, its type, its shape and the reading on its label are in its menu).
 */
export const hasSettings = (kind: SensorKind) =>
  // (A hot-spot tracker's one pick — the hottest point or the coldest — is in its menu, one step away:
  // sensorMenu.tsx, Follow. It has no settings window.)
  kind !== 'hotSpot' && (SENSOR_SPECS[kind].params.length > 0 || !!SENSOR_SPECS[kind].belowLabel);

/** Replace the sensor of the same id. */
export function updateSensor(expId: string, sensor: VirtualSensor): void {
  write(
    expId,
    sensorsOf(expId).map((s) => (s.id === sensor.id ? sensor : s)),
  );
}

/**
 * Give a sensor a name — or, with nothing, take it off: it goes back to an S-number, the one it holds by
 * its place where that is free, else the lowest one that is (as a thermometer's cleared name does).
 */
export function renameSensor(expId: string, id: string, name: string | undefined): void {
  const list = sensorsOf(expId);
  const place = list.findIndex((s) => s.id === id);
  if (place < 0) return;
  const others = list.filter((s) => s.id !== id);
  const taken = (label: string) => others.some((s, i) => sensorLabel(s, i < place ? i : i + 1) === label);
  const typed = name?.trim();
  const next = typed || (taken(`S${place + 1}`) ? `S${freeNumber(inSeries(others), SENSOR_LABEL)}` : `S${place + 1}`);
  updateSensor(expId, { ...list[place], name: next });
}

export function removeSensor(expId: string, id: string): void {
  write(
    expId,
    sensorsOf(expId).filter((s) => s.id !== id),
  );
  useCommonStore.getState().deselectFrameItems('sensors', [id]);
  const ui = useSensorUi.getState();
  if (ui.hoveredId === id) ui.hover(null);
  if (ui.settingsId === id) ui.openSettings(null);
}
