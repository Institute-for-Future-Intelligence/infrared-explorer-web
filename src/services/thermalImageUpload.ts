/**
 * Thermal pictures uploaded from the website: a radiometric FLIR JPEG from any FLIR camera, read in the
 * browser, becomes a photo of a photo set — the experiment the capture app makes of photos uploaded
 * together, so the photo browser, the thermometers, the charts and the AI take it as they take the app's
 * (docs/photo-set-experiments.md, "Uploaded from the website").
 *
 * Per picture, under recordings/{recordingId}/ (k = its place, from 1):
 *
 *   data_k.dat   its temperatures on the 120 × 160 grid (utils/photoGrid.ts: a landscape picture sits
 *                across the middle, not turned)
 *   data_k.png   the infrared picture, painted here from the file's own full-size temperatures over the
 *                grid's range, through the palette the camera showed it in — 720 × 960, the bands black
 *   vis_k.jpg    the visible-light picture, where the file carries one: the part of it the thermal
 *                picture covers, in the same place on the same 720 × 960
 *
 * No mix_k.jpg: the player makes Blended from the other two (utils/msxSynth), as it does for a recording.
 *
 * The upload is the app's, step for step: claim the id (beginRecordingUpload) BEFORE the first object,
 * put the objects (create-only, storage.rules), then create the document. A failure on the way asks
 * deleteRecording to clear what went up — which it does only while no document points there.
 */
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { TemperatureUnit, User } from '../types';
import { IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from '../utils/constants';
import { FlirThermalImage, FlirVisibleImage, parseFlirJpeg } from '../utils/flirJpeg';
import { GridFrame, GridRect, encodeDatFrame, resampleToGrid } from '../utils/photoGrid';
import { THERMAL_PAINT_SCALE, paintRamp, paintThermalRgba } from '../utils/thermalPaint';
import { UploadedPhoto, buildUploadedPhotoSetDoc, paintPaletteOf } from '../utils/uploadedPhotoSet';
import { firebaseDatabase, firebaseFunctions, firebaseStorage } from './firebase';
import { ensureUgcConsent } from './ugcConsent';

/** A file bigger than this is not read (a camera's JPEG is a few hundred kB to a few MB). */
export const MAX_THERMAL_FILE_BYTES = 40 * 1024 * 1024;

const PICTURE_WIDTH = IR_ARRAY_WIDTH * THERMAL_PAINT_SCALE;
const PICTURE_HEIGHT = IR_ARRAY_HEIGHT * THERMAL_PAINT_SCALE;

/** One picture read and made ready to go up. */
export interface PreparedThermalImage extends UploadedPhoto {
  dat: Uint8Array;
  infrared: Blob;
  visible: Blob | null;
  /** The thermal picture's own size in the file. */
  sourceWidth: number;
  sourceHeight: number;
  /** Coldest and warmest reading, °C. */
  min: number;
  max: number;
  /** Some of it was warmer than a frame file holds (photoGrid DAT_MAX_CELSIUS) and reads as that. */
  clipped: boolean;
}

function blackCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE_WIDTH;
  canvas.height = PICTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The picture could not be drawn.');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT);
  return { canvas, ctx };
}

const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be encoded.'))), type, quality),
  );

/** The picture's place on the 720 × 960 canvas: its grid cells at the paint scale. */
const placeOf = (rect: GridRect) => ({
  x: rect.x * THERMAL_PAINT_SCALE,
  y: rect.y * THERMAL_PAINT_SCALE,
  width: rect.width * THERMAL_PAINT_SCALE,
  height: rect.height * THERMAL_PAINT_SCALE,
});

/**
 * The infrared picture: the file's temperatures at their own size (not the grid's — a 640 × 480 camera
 * keeps its detail in the picture), coloured over the GRID's coldest-to-warmest so a colour here is the
 * colour the scale bar gives that temperature.
 */
function paintInfrared(image: FlirThermalImage, grid: GridFrame, palette: string): Promise<Blob> {
  let temps: ArrayLike<number> = image.celsius;
  if (image.celsius.some((c) => !Number.isFinite(c))) {
    // a dead pixel takes the picture's mean, as it does on the grid
    temps = Float32Array.from(image.celsius, (c) => (Number.isFinite(c) ? c : grid.fill));
  }
  const place = placeOf(grid.rect);
  const rgba = paintThermalRgba(
    temps,
    image.width,
    image.height,
    grid.min,
    grid.max,
    paintRamp(palette),
    place.width,
    place.height,
  );
  const { canvas, ctx } = blackCanvas();
  ctx.putImageData(new ImageData(rgba, place.width, place.height), place.x, place.y);
  return blobOf(canvas, 'image/png');
}

/**
 * The visible-light picture, framed as the infrared one: the part of it the thermal picture covers (the
 * file's own account of how the two overlap; without one, its middle at the thermal picture's shape)
 * drawn where the infrared picture is.
 */
async function makeVisible(visible: FlirVisibleImage, image: FlirThermalImage, rect: GridRect): Promise<Blob> {
  const bitmap = await createImageBitmap(new Blob([visible.bytes], { type: visible.type }));
  try {
    let part = visible.footprint;
    if (part) {
      // A footprint mostly outside the picture is a record this did not understand, not an overlap.
      const inside =
        Math.max(0, Math.min(part.x + part.width, bitmap.width) - Math.max(part.x, 0)) *
        Math.max(0, Math.min(part.y + part.height, bitmap.height) - Math.max(part.y, 0));
      if (!(inside >= part.width * part.height * 0.5)) part = null;
    }
    if (!part) {
      const shape = image.width / image.height;
      const width = Math.min(bitmap.width, bitmap.height * shape);
      const height = width / shape;
      part = { x: (bitmap.width - width) / 2, y: (bitmap.height - height) / 2, width, height };
    }
    const place = placeOf(rect);
    const { canvas, ctx } = blackCanvas();
    ctx.imageSmoothingQuality = 'high';
    // (Where the part reaches past the picture's edge the canvas draws what there is, in its place.)
    ctx.drawImage(bitmap, part.x, part.y, part.width, part.height, place.x, place.y, place.width, place.height);
    return await blobOf(canvas, 'image/jpeg', 0.88);
  } finally {
    bitmap.close();
  }
}

const withoutExtension = (name: string) => name.replace(/\.[^.\\/]+$/, '');

/** A camera's model as the site shows it: null for a field a camera left as a placeholder. */
const modelOf = (model: string | null) => (model && /[a-z0-9]{2}/i.test(model) ? model : null);

/**
 * Read one file and make everything that goes up for it. Throws utils/flirJpeg's FlirFileError for a
 * file that is not a radiometric FLIR JPEG or that cannot be decoded.
 */
export async function prepareThermalImage(file: File): Promise<PreparedThermalImage> {
  if (file.size > MAX_THERMAL_FILE_BYTES) throw new Error('This file is too large to be a thermal picture.');
  const image = parseFlirJpeg(new Uint8Array(await file.arrayBuffer()));
  const grid = resampleToGrid(image.celsius, image.width, image.height);
  const palette = paintPaletteOf(image.paletteName);
  const infrared = await paintInfrared(image, grid, palette);
  // The thermal picture is what the upload is for: one whose visible-light half will not decode goes up without it.
  const visible = image.visible ? await makeVisible(image.visible, image, grid.rect).catch(() => null) : null;
  return {
    title: withoutExtension(file.name),
    capturedAtMs: image.capturedAtMs,
    palette,
    rect: grid.rect,
    cameraModel: modelOf(image.cameraModel),
    emissivity: image.emissivity,
    dat: encodeDatFrame(grid.celsius),
    infrared,
    visible,
    sourceWidth: image.width,
    sourceHeight: image.height,
    min: grid.min,
    max: grid.max,
    clipped: grid.clipped,
  };
}

interface UploadObject {
  path: string;
  data: Blob | Uint8Array;
  contentType: string;
}

/** Objects in flight at once. */
const UPLOAD_CONCURRENCY = 4;

/**
 * Put `photos` (in this order: photo k is frame k) up as one photo set owned by `user`, and create its
 * experiment. Resolves to the new experiment's id. `onProgress` hears how many of the objects are up.
 */
export async function uploadThermalImages(
  user: User,
  photos: readonly PreparedThermalImage[],
  options: { title: string; thermalUnit: TemperatureUnit; onProgress?: (done: number, total: number) => void },
): Promise<string> {
  if (photos.length === 0) throw new Error('There is nothing to upload.');
  // Publishing anything of the user's own needs the UGC terms record firestore.rules asks for (as a copy does).
  await ensureUgcConsent(user.id).catch((e) => console.warn('could not record UGC consent', e));
  const recordingId = crypto.randomUUID();
  await httpsCallable(firebaseFunctions, 'beginRecordingUpload')({ recordingId });
  try {
    const objects: UploadObject[] = [];
    photos.forEach((photo, i) => {
      const k = i + 1;
      objects.push({ path: `data_${k}.dat`, data: photo.dat, contentType: 'application/octet-stream' });
      objects.push({ path: `data_${k}.png`, data: photo.infrared, contentType: 'image/png' });
      if (photo.visible) objects.push({ path: `vis_${k}.jpg`, data: photo.visible, contentType: 'image/jpeg' });
    });
    let next = 0;
    let done = 0;
    // The first failure stops every worker at its next object, and is thrown once they have all come to
    // rest — so nothing is still going up when the clearing below starts.
    let failure: { error: unknown } | null = null;
    options.onProgress?.(0, objects.length);
    const worker = async () => {
      while (next < objects.length && !failure) {
        const object = objects[next++];
        try {
          await uploadBytes(ref(firebaseStorage, `recordings/${recordingId}/${object.path}`), object.data, {
            contentType: object.contentType,
          });
          options.onProgress?.(++done, objects.length);
        } catch (error) {
          failure = failure ?? { error };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, objects.length) }, worker));
    if (failure) throw (failure as { error: unknown }).error;
    const thumbnailURL = await getDownloadURL(ref(firebaseStorage, `recordings/${recordingId}/data_1.png`));
    const doc = buildUploadedPhotoSetDoc({
      recordingId,
      ownerId: user.id,
      author: user.displayName ?? '',
      displayName: options.title.trim() || photos[0].title || 'Thermal Images',
      thumbnailURL,
      thermalUnit: options.thermalUnit,
      photos,
      serverTimestamp: serverTimestamp(),
      now: new Date(),
    });
    const created = await addDoc(collection(firebaseDatabase, 'experiments'), doc);
    return created.id;
  } catch (e) {
    // Nothing points at what went up, so it can be cleared (best effort: the failure being reported is
    // the upload's, whatever becomes of the clearing).
    await httpsCallable(firebaseFunctions, 'deleteRecording')({ recordingId }).catch(() => undefined);
    throw e;
  }
}
