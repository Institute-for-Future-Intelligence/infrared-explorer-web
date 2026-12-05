/*
 * Which way up a take is, for the tools the AI runs in the browser — the
 * website's half of the app's lib/labProjects/takeData.ts (`rotation`,
 * `width`, `height`, TakeFrame, uprightPixelOrder).
 *
 * A capture is filed as the sensor saw it, with the turn that stands it
 * upright beside it (measure/core/pictureRotation.ts): `rotation` on a
 * recording's experiment document, `photoRotations` (one entry a photo) on a
 * photo set's. THE AI IS GIVEN EVERY TAKE UPRIGHT, as on the phone: the frames
 * it reads, the pictures it is shown and every position it is told are of the
 * scene as it stood, whichever way the camera was held; the cloud copy itself
 * stays as stored, and what samples the stored frames keeps the stored
 * coordinates (cloudTake.ts `storedSensors`).
 *
 * One case the phone does not have: a photo SET whose photos were not all
 * held the same way. A take has one frame size and one set of sensor
 * positions, so such a set cannot be stood upright photo by photo and still
 * be one take; it is given as stored, and the overview says which of its
 * photos lie turned and by how much (`photoTurns`).
 *
 * Pure (no DOM, no Firebase); tested in takeShape.test.ts.
 */

import {
  cleanRotation,
  rotateExtent,
  rotateGrid,
  rotatePoint,
  uprightSize,
  type PictureRotation,
} from '../measure/core/pictureRotation';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from './recordingFormat';

export type { PictureRotation };

/**
 * A frame's temperatures as the AI is given them: row-major over the take's
 * own grid, whose size rides on the array (a take made with the camera on its
 * side is handed over stood upright — 160 × 120). What draws a frame asks
 * gridSizeOf; an array that says nothing is the stored 120 × 160.
 */
export type TakeFrame = Float32Array & { gridWidth?: number; gridHeight?: number };

/** The grid a frame is laid out on (see TakeFrame). */
export function gridSizeOf(celsius: ArrayLike<number>): { width: number; height: number } {
  const f = celsius as { gridWidth?: number; gridHeight?: number };
  return f.gridWidth && f.gridHeight
    ? { width: f.gridWidth, height: f.gridHeight }
    : { width: IR_ARRAY_WIDTH, height: IR_ARRAY_HEIGHT };
}

export interface TakeShape {
  /** The clockwise turn that stands every frame of the take upright; 0 when it is given as stored. */
  rotation: PictureRotation;
  /** The size of its frames as the AI gets them. */
  width: number;
  height: number;
  /**
   * A photo set whose photos were not all held the same way: each photo's own
   * turn (index 0 = photo 1). The take is then given as stored (rotation 0).
   * Null for every other take.
   */
  photoTurns: PictureRotation[] | null;
}

/** What an experiment document says of which way up it is. */
export interface TurnFields {
  rotation?: unknown;
  photoRotations?: unknown;
}

/** The take's way up, from its cloud copy's document. `photos`: it is a photo set of `frameCount` photos. */
export function takeShapeOf(doc: TurnFields, photos: boolean, frameCount: number): TakeShape {
  let rotation: PictureRotation = 0;
  let photoTurns: PictureRotation[] | null = null;
  if (photos) {
    const list = Array.isArray(doc.photoRotations) ? doc.photoRotations : [];
    const turns: PictureRotation[] = [];
    for (let i = 0; i < Math.max(0, frameCount); i++) {
      turns.push(cleanRotation(list[i]));
    }
    if (turns.length > 0 && turns.every((t) => t === turns[0])) {
      rotation = turns[0];
    } else if (turns.some((t) => t !== 0)) {
      photoTurns = turns;
    }
  } else {
    rotation = cleanRotation(doc.rotation);
  }
  return { rotation, ...uprightSize(IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT, rotation), photoTurns };
}

/** A stored frame's temperatures stood upright, with the grid's size on the array. The stored array itself at 0. */
export function uprightFrame(stored: Float32Array, rotation: PictureRotation): TakeFrame {
  if (rotation === 0) {
    return stored;
  }
  const turned = rotateGrid({ nx: IR_ARRAY_WIDTH, ny: IR_ARRAY_HEIGHT, data: stored }, rotation);
  const out: TakeFrame = turned.data;
  out.gridWidth = turned.nx;
  out.gridHeight = turned.ny;
  return out;
}

/**
 * For each pixel of the take's UPRIGHT frame, row-major, the index of that
 * pixel in the frame as stored — what turns a stored frame's bytes into the
 * upright frame without decoding them (the code sandbox's frames,
 * core/sandboxPage.ts encodeFrames). Null for a take that is upright as stored.
 * The app's takeData.uprightPixelOrder.
 */
export function uprightPixelOrder(rotation: PictureRotation): Int32Array | null {
  if (rotation === 0) {
    return null;
  }
  const index = new Float32Array(IR_ARRAY_WIDTH * IR_ARRAY_HEIGHT);
  for (let i = 0; i < index.length; i++) {
    index[i] = i;
  }
  return Int32Array.from(rotateGrid({ nx: IR_ARRAY_WIDTH, ny: IR_ARRAY_HEIGHT, data: index }, rotation).data);
}

/** Where a sensor is, in the shape cloudTake.ts keeps it: a spot with its area, or a line's ends. */
export interface PlacedSensor {
  kind: 'spot' | 'line';
  x?: number;
  y?: number;
  area?: { kind: 'point' | 'rect' | 'ellipse'; w: number; h: number };
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

/** A sensor as it stands on the upright picture (what is told and drawn); the sensor itself at 0. */
export function uprightSensor<S extends PlacedSensor>(s: S, rotation: PictureRotation): S {
  if (rotation === 0) {
    return s;
  }
  if (s.kind === 'line') {
    if (s.x1 == null || s.y1 == null || s.x2 == null || s.y2 == null) {
      return s;
    }
    const a = rotatePoint(s.x1, s.y1, rotation);
    const b = rotatePoint(s.x2, s.y2, rotation);
    return { ...s, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  if (s.x == null || s.y == null) {
    return s;
  }
  const p = rotatePoint(s.x, s.y, rotation);
  return { ...s, x: p.x, y: p.y, ...(s.area ? { area: rotateExtent(s.area, rotation) } : {}) };
}

/** A point of the stored picture (fractions, origin top-left) on the upright one. */
export function uprightPoint(x: number, y: number, rotation: PictureRotation): { x: number; y: number } {
  return rotatePoint(x, y, rotation);
}

/**
 * A block of the stored grid's cells (ExperimentDoc.photoGridRects) as the
 * cells it covers on the upright grid.
 */
export function uprightCells(
  r: { x: number; y: number; width: number; height: number },
  rotation: PictureRotation,
): { x: number; y: number; width: number; height: number } {
  if (rotation === 0) {
    return r;
  }
  const out = uprightSize(IR_ARRAY_WIDTH, IR_ARRAY_HEIGHT, rotation);
  const a = rotatePoint(r.x / IR_ARRAY_WIDTH, r.y / IR_ARRAY_HEIGHT, rotation);
  const b = rotatePoint((r.x + r.width) / IR_ARRAY_WIDTH, (r.y + r.height) / IR_ARRAY_HEIGHT, rotation);
  const x0 = Math.round(Math.min(a.x, b.x) * out.width);
  const x1 = Math.round(Math.max(a.x, b.x) * out.width);
  const y0 = Math.round(Math.min(a.y, b.y) * out.height);
  const y1 = Math.round(Math.max(a.y, b.y) * out.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * What the overview says of a take whose frame is not the usual one: its
 * size as the AI gets it, and why — the app's phoneTools.turnedFrameNote, in
 * the same words. Null for a take that is upright as stored.
 */
export function turnedFrameNote(shape: TakeShape): { frame: { width: number; height: number; note: string } } | null {
  if (shape.rotation === 0) {
    return null;
  }
  return {
    frame: {
      width: shape.width,
      height: shape.height,
      note:
        shape.width > shape.height
          ? 'The camera was held on its side for this take: its frames are wider than tall. Pictures, positions and the frames code reads are all of the scene the right way up.'
          : 'The camera was held upside down for this take. Pictures, positions and the frames code reads are all of the scene the right way up.',
    },
  };
}

/**
 * What the overview says of a photo set that is given as stored because its
 * photos were not all held the same way: which photos lie turned, and the
 * clockwise turn that stands each upright. Null for every other take.
 */
export function photoTurnsNote(
  shape: TakeShape,
): { note: string; photos: { photo: number; clockwiseDeg: number }[] } | null {
  if (!shape.photoTurns) {
    return null;
  }
  const photos = shape.photoTurns.flatMap((t, i) => (t === 0 ? [] : [{ photo: i + 1, clockwiseDeg: t }]));
  if (photos.length === 0) {
    return null;
  }
  return {
    note: 'The photos of this set were not all taken with the camera held the same way, so the set is given as the camera stored it, not stood upright: the photos listed here lie turned in their pictures, in their frames and under the positions given. Turning a photo clockwise by its `clockwiseDeg` stands it the right way up.',
    photos,
  };
}

/**
 * Why a run of the AI's code cannot have these takes together: the page lays
 * every frame of a run on ONE grid, so takes of two shapes cannot share one.
 * The app's runCode refusal, in the same words. Null when they all have the
 * first one's shape.
 */
export function mixedShapeRefusal(takes: readonly { name: string; width: number; height: number }[]): string | null {
  if (takes.length === 0) {
    return null;
  }
  const first = takes[0];
  const odd = takes.filter((t) => t.width !== first.width || t.height !== first.height);
  if (odd.length === 0) {
    return null;
  }
  return (
    `These takes do not have the same frame: "${first.name}" is ${first.width} × ${first.height}, ` +
    `${odd.map((o) => `"${o.name}" is ${o.width} × ${o.height}`).join(', ')} ` +
    '(a take made with the camera on its side is wider than tall). Run the code on takes of one shape at a time; ' +
    'save() carries values from one run to the next.'
  );
}
