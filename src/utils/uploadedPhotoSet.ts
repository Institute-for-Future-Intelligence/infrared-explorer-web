/**
 * The experiment a set of thermal pictures uploaded FROM THE WEBSITE becomes — the pure half of
 * services/thermalImageUpload.ts (no Firebase here, so the test runner can hold it to the contract).
 *
 * It is a photo set, the same document the capture app writes for photos uploaded together (the app
 * repo's experimentDoc.buildPhotoSetExperimentDoc; docs/photo-set-experiments.md): photo k is frame k
 * under recordings/{recordingId}/, `sourceType: 'photos'`, `duration: 0`, one entry per photo in each
 * photo* array. What the website adds is `photoGridRects`, for the pictures that do not fill the grid.
 */
import { ExperimentType, TemperatureUnit, Visibility } from '../types';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from './constants';
import { normalizePaletteName } from './palette';
import type { GridRect } from './photoGrid';
import { FALLBACK_PAINT_PALETTE } from './thermalPaint';

/** The most pictures one upload takes. */
export const MAX_UPLOAD_PHOTOS = 50;

// A camera's names for the palettes the site holds under another key.
const PALETTE_ALIASES: Record<string, string> = {
  rainbowhc: 'rainhc',
  rainbowhighcontrast: 'rainhc',
  ironbow: 'iron',
  gray: 'whitehot',
  grey: 'whitehot',
  grayscale: 'whitehot',
  greyscale: 'whitehot',
  bw: 'whitehot',
};

/** The site's palette key for the name a camera gives ("Iron", "Rainbow HC", "White hot"); null when it holds none like it. */
export function paletteKeyOf(cameraName: string | null | undefined): string | null {
  const compact = (cameraName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compact) return null;
  return normalizePaletteName(PALETTE_ALIASES[compact] ?? compact);
}

/** The palette a picture is painted through: the camera's where the site holds it, else the fallback. */
export const paintPaletteOf = (cameraName: string | null | undefined): string =>
  paletteKeyOf(cameraName) ?? FALLBACK_PAINT_PALETTE;

/** What the document needs to know of one picture. */
export interface UploadedPhoto {
  /** Its caption: the file's name without the extension. */
  title: string;
  capturedAtMs: number | null;
  /** The palette key its infrared picture was painted through. */
  palette: string;
  /** The grid cells that hold it. */
  rect: GridRect;
  cameraModel: string | null;
  emissivity: number;
  /**
   * Which way up it is (ExperimentDoc.rotation): the clockwise turn, 90 / 180 / 270, that stands the
   * picture as it is stored upright. A landscape picture is stored a quarter turn clockwise, to lie in
   * the portrait grid, and says 270. Absent / 0 = upright as stored.
   */
  rotation?: number;
}

/** In the order they were taken; those that do not say when go last; ties by name. */
export function inCaptureOrder<T extends { title: string; capturedAtMs: number | null }>(photos: readonly T[]): T[] {
  return photos.slice().sort((a, b) => {
    const ta = a.capturedAtMs ?? Infinity;
    const tb = b.capturedAtMs ?? Infinity;
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.title.localeCompare(b.title, undefined, { numeric: true });
  });
}

const fillsGrid = (r: GridRect) => r.x === 0 && r.y === 0 && r.width === IR_ARRAY_WIDTH && r.height === IR_ARRAY_HEIGHT;

/** The one value every item shares, or null. */
function shared<T>(values: readonly (T | null)[]): T | null {
  const first = values[0];
  return first != null && values.every((v) => v === first) ? first : null;
}

export interface UploadedPhotoSetInput {
  recordingId: string;
  /** The account's mongoId (User.id). */
  ownerId: string;
  author: string;
  displayName: string;
  /** Download URL of recordings/{recordingId}/data_1.png. */
  thumbnailURL: string;
  thermalUnit: TemperatureUnit;
  /** In the order uploaded: photo k is frame k. */
  photos: readonly UploadedPhoto[];
  /** The Firestore serverTimestamp() sentinel. */
  serverTimestamp: unknown;
  /** The machine's clock, for the `date` string. */
  now: Date;
}

/** The experiments/{expId} document for an uploaded set. */
export function buildUploadedPhotoSetDoc(input: UploadedPhotoSetInput): Record<string, unknown> {
  const { photos } = input;
  if (photos.length < 1 || photos.length > MAX_UPLOAD_PHOTOS) {
    throw new Error(`A set holds 1 to ${MAX_UPLOAD_PHOTOS} pictures.`);
  }
  if (!input.ownerId || !input.recordingId || !input.thumbnailURL) throw new Error('The upload is incomplete.');
  const doc: Record<string, unknown> = {
    sourceType: ExperimentType.Photos,
    recordingId: input.recordingId,
    ownerId: input.ownerId,
    visibility: Visibility.Unlisted,
    displayName: input.displayName,
    author: input.author,
    description: '',
    subject: null,
    duration: 0,
    photoCount: photos.length,
    photoThermal: photos.map(() => true),
    photoCapturedAt: photos.map((p) =>
      typeof p.capturedAtMs === 'number' && Number.isFinite(p.capturedAtMs) && p.capturedAtMs > 0
        ? Math.round(p.capturedAtMs)
        : 0,
    ),
    date: input.now.toLocaleString(),
    thumbnailURL: input.thumbnailURL,
    graphsOptions: [],
    thermalUnit: input.thermalUnit,
    trash: false,
    isRaw: true,
    segments: null,
    ratingSum: 0,
    ratingCount: 0,
    viewCount: 0,
    commentCount: 0,
    createdAt: input.serverTimestamp,
    updatedAt: input.serverTimestamp,
  };
  if (photos.some((p) => p.title.trim().length > 0)) doc.photoTitles = photos.map((p) => p.title.trim());
  // One palette for the set where the pictures share it (the recording convention), else one a picture.
  // `paletteSource: 'app'` is the tier for a key that is known rather than guessed from the pixels — here
  // because the site painted the pictures through that very table.
  const palette = shared(photos.map((p) => p.palette));
  if (palette) {
    doc.palette = palette;
    doc.paletteSource = 'app';
  } else {
    doc.photoPalettes = photos.map((p) => p.palette);
  }
  // What the pictures were taken with and the emissivity their temperatures were worked out with, where
  // the whole set agrees (the fields a recording carries).
  const cameraModel = shared(photos.map((p) => p.cameraModel));
  if (cameraModel) doc.cameraModel = cameraModel;
  const emissivity = shared(photos.map((p) => Math.round(p.emissivity * 100) / 100));
  if (emissivity && emissivity > 0 && emissivity <= 1) doc.emissivity = emissivity;
  if (photos.some((p) => !fillsGrid(p.rect))) {
    doc.photoGridRects = photos.map((p) => (fillsGrid(p.rect) ? null : { ...p.rect }));
  }
  // Which way up each is, as the capture app writes it for its own photo sets: a key only when one is turned.
  const rotations = photos.map((p) => (p.rotation === 90 || p.rotation === 180 || p.rotation === 270 ? p.rotation : 0));
  if (rotations.some((r) => r !== 0)) doc.photoRotations = rotations;
  return doc;
}
