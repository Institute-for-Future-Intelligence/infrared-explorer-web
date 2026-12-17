/*
 * What the website tells the AI about a take when it joins the conversation:
 * the same JSON fields and the same contact sheets as the app's takeOverview
 * (lib/labProjects/phoneTools.ts), read from the take's cloud copy
 * (cloudTake.ts) instead of the phone's files. What the cloud copy lacks
 * (`repeatedFrames`, the info.json fields beyond the camera and emissivity)
 * is left out, not made up; `recordedAt` comes from the experiment's
 * startedAt. The user's sensors are the experiment's thermometers and
 * temperature lines in the analyzer; the other instruments put on the frame
 * there — a differential thermometer, a gradient ruler, a region's statistics,
 * heat loss and the rest — are told under `virtualSensors`, a field the app's
 * overview does not have (virtualSensorReadings.ts); and their notes
 * (`userNotes`, the app's field) are its annotations — what the user wrote on the picture, where,
 * and for which stretch of the take.
 *
 * A take made with the camera turned is told upright, as the phone tells it
 * (takeShape.ts): `frame` says its size and why, the sheets and pictures are
 * of the scene as it stood, and a sensor's or a note's place is its place on
 * that picture. Each sensor is still READ off the stored frames
 * (CloudTake.sensorValue).
 */

import { compressSeries, seriesStats, type SeriesPoint } from './core/compress';
import { LINEPLOT_POINTS_RECORDING } from '../utils/constants';
import { sampleFrameIndices } from '../utils/sampleFrames';
import { detectCamera } from './core/frameSelection';
import { MAX_TILES, sheetsOf, tileFrames } from './core/overviewTiles';
import type { OutImage, Take } from './core/types';
import {
  marksOf,
  openCloudTake,
  readFrames,
  readUserNotes,
  sensorPlace,
  takeSpan,
  type CloudNote,
  type CloudTake,
} from './cloudTake';
import { renderContactSheet, renderThermalJpeg, renderVisibleJpeg, type SheetTile } from './render';
import { photoTurnsNote, turnedFrameNote } from './takeShape';
import {
  VIRTUAL_SENSORS_NOTE,
  readVirtualSensors,
  virtualSensorsOnFrames,
  virtualSensorsOverTake,
} from './virtualSensorReadings';

type Json = Record<string, unknown>;

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * The most frames a sensor's curve reads for the overview. The phone sweeps
 * every frame of a take from its files; here each frame is a request, so a
 * long take is read in a stride instead and the curve says so
 * (`sampledEveryNthFrame`). 1,200 frames is four minutes of an ordinary
 * recording whole, and a 20-minute one every 5th frame.
 */
export const OVERVIEW_CURVE_MAX_FRAMES = 1200;

/** When the take was recorded, on the local clock, as the app words it; null when the cloud copy does not say. */
function recordedAt(d: CloudTake): string | null {
  if (d.startedAt == null) {
    return null;
  }
  const at = new Date(d.startedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())} local time`;
}

/** The camera's moves and shutter calibrations, from frame-stats.bin when the upload carried it. */
export async function cameraOf(
  d: CloudTake,
): Promise<{ movedDuring: [number, number][]; shutterCalibrationsAt: number[] } | null> {
  const stats = await d.frameStats();
  if (!stats) {
    return null;
  }
  const cam = detectCamera(stats);
  // the detector counts frames from 1; a clipped copy's frames are the recording's, so the times are of the whole take
  return {
    movedDuring: cam.moves.map((m) => [r2(d.recordingTimeOf(m.from)), r2(d.recordingTimeOf(m.to))]),
    shutterCalibrationsAt: cam.nuc.map((n) => r2(d.recordingTimeOf(n))),
  };
}

/** The frames (player indexes) a sensor's curve reads: every one, or every k-th of a long take. */
function curveFrames(frameCount: number): { indexes: number[]; every: number } {
  const every = Math.max(1, Math.ceil(frameCount / OVERVIEW_CURVE_MAX_FRAMES));
  const indexes: number[] = [];
  for (let i = 0; i < frameCount; i += every) {
    indexes.push(i);
  }
  if (every > 1 && indexes[indexes.length - 1] !== frameCount - 1) {
    indexes.push(frameCount - 1);
  }
  return { indexes, every };
}

/**
 * The user's notes as the overview's JSON has them — the app's `userNotes`
 * (phoneTools.ts): the text, where it points, and the stretch it shows for
 * when the note has one. A recording counts that stretch in seconds; a photo
 * set in photo numbers (a note there belongs to the photos it was pinned on);
 * a single photo has none.
 */
function userNotesJson(notes: CloudNote[], window: 'seconds' | 'photos' | 'none'): Json[] {
  return notes.map((n) => ({
    text: n.text,
    at: [n.x, n.y],
    ...(n.from == null || n.to == null || window === 'none'
      ? {}
      : window === 'photos'
        ? { fromPhoto: n.from, toPhoto: n.to }
        : { fromSec: r2(n.from), toSec: r2(n.to) }),
  }));
}

/**
 * The photos that do not fill the frame's grid (a picture of another shape, uploaded from the website:
 * utils/photoGrid.ts), and which of its cells each one is — so the AI knows the rest of such a frame is
 * not something the camera measured.
 */
function photoAreasJson(d: CloudTake): Json | null {
  const areas: Json[] = [];
  (d.photoGridRects ?? []).forEach((r, i) => {
    if (r && i < d.frameCount) {
      areas.push({ photo: i + 1, columns: [r.x, r.x + r.width - 1], rows: [r.y, r.y + r.height - 1] });
    }
  });
  if (areas.length === 0) {
    return null;
  }
  return {
    note: "These photos are not the frame's shape. A photo's temperatures are in the columns and rows given here (counted from 0, both ends included); the cells outside them are padding that holds the photo's mean temperature, and are black in its visible-light picture.",
    areas,
  };
}

/** What the website tells the AI about a take when it joins the conversation. */
export async function takeOverview(
  take: Take,
  onStatus?: (line: string) => void,
): Promise<{ text: string; images: OutImage[] }> {
  let d: CloudTake;
  try {
    d = await openCloudTake(take);
  } catch (err) {
    return {
      text: JSON.stringify({ name: take.name, unavailable: (err as Error)?.message ?? 'not in the cloud' }),
      images: [],
    };
  }
  const conditions: Json = {
    camera: d.cameraModel,
    emissivity: d.emissivity,
    recordedAt: recordedAt(d),
    title: d.title,
    description: d.description,
  };
  // (As they stand on the upright picture; sensor k is read by its number: d.sensorValue(k, frame).)
  const sensors = d.sensors;
  // The other instruments on the frame (virtualSensorReadings.ts): told under a field of their own.
  const virtual = d.virtualSensors;
  const notes = await readUserNotes(d);
  const images: OutImage[] = [];
  // a take wider than tall gets sheets whose cells are (render.ts)
  const landscape = d.width > d.height;
  // what the frame is, when it is not the usual one, or which photos of a set lie turned
  const shapeNotes: Json = {
    ...(turnedFrameNote(d) ?? {}),
    ...(photoTurnsNote(d) ? { photoTurns: photoTurnsNote(d) } : {}),
  };

  if (d.kind === 'photo') {
    const n = d.frameCount;
    const out: Json = {
      name: take.name,
      kind: n === 1 ? 'photo' : 'photo set',
      ...(n === 1 ? {} : { photos: n }),
      conditions,
      ...shapeNotes,
    };
    // what the user wrote on the picture(s)
    if (notes.length > 0) {
      out.userNotes = userNotesJson(notes, n === 1 ? 'none' : 'photos');
    }
    const photoAreas = photoAreasJson(d);
    if (photoAreas) {
      out.photoAreas = photoAreas;
    }
    if (!d.hasData) {
      out.note = 'This picture has no temperature data.';
    } else if (n === 1) {
      const celsius = await d.celsius(0);
      // No whole-frame statistics here: run_code reads them when the AI wants them.
      out.sensors = await Promise.all(
        sensors.map(async (s, k) => ({
          ...sensorPlace(s),
          ...(s.kind === 'line' ? { maxC: r2(await d.sensorValue(k, 0)) } : { valueC: r2(await d.sensorValue(k, 0)) }),
        })),
      );
      if (virtual.length > 0) {
        const row = readVirtualSensors(virtual, await d.deflated(0).catch(() => null));
        out.virtualSensors = virtualSensorsOnFrames(virtual, [row], d.rotation);
        out.virtualSensorsNote = VIRTUAL_SENSORS_NOTE;
      }
      const span = await takeSpan(d);
      images.push({
        mime: 'image/jpeg',
        b64: renderThermalJpeg({
          celsius,
          min: span.min,
          max: span.max,
          title: `${take.name} · thermal`,
          marks: marksOf(d),
        }),
        caption: `${take.name}: thermal`,
        takeId: take.takeId,
      });
      const vis = await d.visible(0);
      if (vis) {
        try {
          images.push({
            mime: 'image/jpeg',
            b64: renderVisibleJpeg(vis, `${take.name} · visible`),
            caption: `${take.name}: visible light`,
            takeId: take.takeId,
          });
        } catch {
          // no visible picture then
        }
      }
    } else {
      // a set: every photo is a frame of its own, read by its number
      out.note = `Each photo is a frame of its own, with no time axis. In look, give a photo by its number (1 to ${n}) in \`times\`; in run_code, photo k is frame index k − 1.`;
      const all = Array.from({ length: n }, (_, i) => i);
      out.sensors = await Promise.all(
        sensors.map(async (s, k) => ({
          ...sensorPlace(s),
          [s.kind === 'line' ? 'maxCPerPhoto' : 'valueCPerPhoto']: await Promise.all(
            all.map((i) => d.sensorValue(k, i).then(r2, () => null)),
          ),
        })),
      );
      if (virtual.length > 0) {
        const rows = await readFrames(d, all, (_i, _c, buf) => readVirtualSensors(virtual, buf));
        out.virtualSensors = virtualSensorsOnFrames(virtual, rows, d.rotation);
        out.virtualSensorsNote = VIRTUAL_SENSORS_NOTE;
      }
      const span = await takeSpan(d);
      // every photo, up to a full set of sheets (MAX_TILES of overviewTiles.ts)
      const moments = all.slice(0, MAX_TILES);
      const thermal: (SheetTile | null)[] = moments.map(() => null);
      const visible: (SheetTile | null)[] = moments.map(() => null);
      await readFrames(d, moments, async (i, celsius) => {
        const label = `photo ${i + 1}`;
        if (celsius) {
          thermal[i] = { kind: 'thermal', celsius, min: span.min, max: span.max, label };
        }
        const vis = await d.visible(i);
        if (vis) {
          visible[i] = { kind: 'visible', image: vis, label };
        }
      });
      const sheets: string[] = [];
      const pushSheets = (
        kind: 'visible light' | 'thermal',
        tiles: SheetTile[],
        scale?: { min: number; max: number },
      ) => {
        const pages = sheetsOf(tiles);
        pages.forEach((page, i) => {
          const part = pages.length > 1 ? ` · sheet ${i + 1} of ${pages.length}` : '';
          images.push({
            mime: 'image/jpeg',
            b64: renderContactSheet(page, `${take.name} · ${kind}${part}`, { ...(scale ? { scale } : {}), landscape }),
            caption: `${take.name}: ${kind}, ${page.length} of ${tiles.length} photos, ${page[0].label} to ${page[page.length - 1].label}${part}`,
            takeId: take.takeId,
          });
        });
        sheets.push(
          `${kind}: ${tiles.length} photos${pages.length > 1 ? ` on ${pages.length} sheets` : ''}, the number under each${
            scale ? `, all on one color scale (${scale.min} to ${scale.max} °C, shown on the sheet)` : ''
          }`,
        );
      };
      const visTiles = visible.filter((t): t is SheetTile => t != null);
      if (visTiles.length > 0) {
        pushSheets('visible light', visTiles);
      }
      const thTiles = thermal.filter((t): t is SheetTile => t != null);
      if (thTiles.length > 0) {
        pushSheets('thermal', thTiles, span);
      }
      out.visibleLightKept = visTiles.length > 0;
      if (sheets.length > 0) {
        out.overviewSheets = sheets;
      }
    }
    return { text: JSON.stringify(out), images };
  }

  // a recording
  const out: Json = {
    name: take.name,
    kind: d.timelapse ? 'time-lapse recording' : 'recording',
    durationSec: r2(d.spanSec),
    frames: d.frameCount,
    secondsPerFrame: d.timelapse ? d.secondsPerFrame : r3(d.secondsPerFrame),
    // A camera-timed take: every frame the camera delivered, at its own time (the phone's overview says
    // the same, in the same words — the app's labProjects/phoneTools.ts).
    ...(d.cameraTimed
      ? { frameSpacing: 'uneven — each frame is at the time the camera took it; secondsPerFrame is the mean' }
      : {}),
    ...(d.timelapse && d.timelapseSpec
      ? {
          timelapse: {
            intervalSec: d.timelapseSpec.intervalSec,
            plannedMin: r2((d.timelapseSpec.plannedSec ?? 0) / 60),
            pausedSec: r2(d.timelapseSpec.pausedSec ?? 0),
            // When the take stood still, in seconds of REAL time since its
            // start (the frame grid skips these stretches).
            ...(d.timelapseSpec.pauses?.length
              ? {
                  pauses: d.timelapseSpec.pauses.map((p) => ({
                    startSec: r2(p.startSec),
                    endSec: r2(p.endSec),
                  })),
                }
              : {}),
          },
        }
      : {}),
    conditions,
  };
  const visibleKept = await d.visibleLightKept();
  out.visibleLightKept = visibleKept;
  Object.assign(out, shapeNotes);
  // the user's sensors, over the whole take (in a stride when the take is long)
  if (sensors.length > 0 && d.hasData) {
    onStatus?.('sensors');
    const { indexes, every } = curveFrames(d.frameCount);
    const rows = await readFrames(d, indexes, async (i, _c, buf) => {
      if (!buf) {
        return sensors.map(() => NaN);
      }
      return Promise.all(sensors.map((_s, k) => d.sensorValue(k, i).catch(() => NaN)));
    });
    out.sensors = sensors.map((s, k) => {
      const pts: SeriesPoint[] = indexes.map((i, r) => ({ t: d.timeOf(i), v: rows[r][k] }));
      const c = compressSeries(pts, { tolerance: 0.1, maxPoints: 60 });
      const sampled = every > 1 ? { sampledEveryNthFrame: every } : {};
      return s.kind === 'line'
        ? {
            ...sensorPlace(s),
            maxAlongLine: { points: c.points, kept: c.kept, of: c.read, ...sampled },
            ...seriesStats(pts),
          }
        : {
            ...sensorPlace(s),
            curve: { points: c.points, kept: c.kept, of: c.read, maxDeviationC: c.maxDeviation, ...sampled },
            ...seriesStats(pts),
          };
    });
  } else {
    out.sensors = [];
  }
  // The other instruments the user put on the frame — read at the frames the analyzer's own chart samples
  // (LINEPLOT_POINTS_RECORDING), so a reading worked out over time (a rate, a speed, an energy) is the
  // number the user sees there, not one from a finer run of frames.
  if (virtual.length > 0 && d.hasData) {
    onStatus?.('sensors');
    const { indices } = sampleFrameIndices(d.frameCount, LINEPLOT_POINTS_RECORDING);
    const rows = await readFrames(d, indices, (_i, _c, buf) => readVirtualSensors(virtual, buf));
    out.virtualSensors = virtualSensorsOverTake(
      virtual,
      indices.map((i) => d.timeOf(i)),
      rows,
      d.rotation,
    );
    out.virtualSensorsNote =
      VIRTUAL_SENSORS_NOTE +
      ' Over the recording each reading is given where it starts, ends, is least and is most, as [seconds, value]; the ones the user has on the chart also as a curve. They are read at the ' +
      indices.length +
      " frames the analyzer's chart samples.";
  }
  // what the user wrote on the picture, and when each note shows
  if (notes.length > 0) {
    out.userNotes = userNotesJson(notes, 'seconds');
  }
  // how the camera behaved
  const camera = await cameraOf(d);
  if (camera) {
    out.camera = camera;
  }
  // Contact sheets of the same moments — as many as the take's length
  // asks for (overviewTiles.ts), paged — one kind in visible light (what was
  // there and what people did, when the take kept it) and one thermal (where
  // it was warm, on one colour scale for the whole take, drawn on each sheet).
  const sheets: string[] = [];
  const moments = tileFrames(d.frameCount, d.spanSec).map((n) => n - 1);
  const timeLabel = (i: number) => `${r2(d.timeOf(i))} s`;
  const pushSheets = (kind: 'visible light' | 'thermal', tiles: SheetTile[], scale?: { min: number; max: number }) => {
    const pages = sheetsOf(tiles);
    pages.forEach((page, i) => {
      const part = pages.length > 1 ? ` · sheet ${i + 1} of ${pages.length}` : '';
      images.push({
        mime: 'image/jpeg',
        b64: renderContactSheet(page, `${take.name} · ${kind} over time${part}`, {
          ...(scale ? { scale } : {}),
          landscape,
        }),
        caption: `${take.name}: ${kind}, ${page.length} of ${tiles.length} frames across the take, ${page[0].label} to ${page[page.length - 1].label}${part}`,
        takeId: take.takeId,
      });
    });
    sheets.push(
      `${kind}: ${tiles.length} frames evenly across the take${pages.length > 1 ? ` on ${pages.length} sheets` : ''}, time under each${
        scale ? `, all on one color scale (${scale.min} to ${scale.max} °C, shown on the sheet)` : ''
      }`,
    );
  };
  onStatus?.('sheets');
  if (visibleKept) {
    try {
      const tiles: SheetTile[] = [];
      const found = await Promise.all(moments.map((i) => d.visible(i)));
      moments.forEach((i, k) => {
        const img = found[k];
        if (img) {
          tiles.push({ kind: 'visible', image: img, label: timeLabel(i) });
        }
      });
      if (tiles.length > 0) {
        pushSheets('visible light', tiles);
      }
    } catch (err) {
      sheets.push(`visible light: not drawn (${(err as Error)?.message ?? err})`);
    }
  }
  if (d.hasData) {
    try {
      const span = await takeSpan(d);
      const tiles: SheetTile[] = [];
      const frames = await readFrames(d, moments, (_i, celsius) => celsius);
      moments.forEach((i, k) => {
        const celsius = frames[k];
        if (celsius) {
          tiles.push({ kind: 'thermal', celsius, min: span.min, max: span.max, label: timeLabel(i) });
        }
      });
      if (tiles.length > 0) {
        pushSheets('thermal', tiles, span);
      }
    } catch (err) {
      sheets.push(`thermal: not drawn (${(err as Error)?.message ?? err})`);
    }
  }
  if (sheets.length > 0) {
    out.overviewSheets = sheets;
  }
  return { text: JSON.stringify(out), images };
}
