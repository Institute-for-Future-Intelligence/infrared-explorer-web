/**
 * Reads a radiometric FLIR JPEG — the file a FLIR camera saves, which looks like an ordinary picture and
 * also carries, in its own APP1 segments, the sensor's raw reading of every pixel and the calibration to
 * turn a reading into a temperature. Pure (bytes in, typed arrays out), so it runs in the page, in a worker
 * and under the test runner alike. Used by the website's own upload (pages/uploadThermalImages) — the app
 * reads the same files through FLIR's SDK (its ThermalFileImporter.kt), and the two are meant to agree.
 *
 * The container, as ExifTool's FLIR module documents it:
 *
 *   JPEG APP1 segments whose payload starts "FLIR\0" + 0x01 + <chunk index> + <last chunk index>; the
 *   chunks, in order, make one "FFF" file: a 64-byte header, then a directory of 32-byte records
 *   (type, offset, length), then the records.
 *
 *   record 0x01 RawData        width, height, then the raw image at +32: a 16-bit greyscale PNG, a 16-bit
 *                              TIFF, or bare uint16s
 *   record 0x20 CameraInfo     emissivity, distance, reflected / atmospheric / window temperatures,
 *                              humidity, the Planck constants R1 B F O R2, the atmospheric constants,
 *                              the camera's model, when the picture was taken
 *   record 0x0e EmbeddedImage  the visible-light picture (a JPEG or PNG), where the camera has a second lens
 *   record 0x2a PiP            how the two pictures overlap: Real2IR and the offset between their centres
 *   record 0x22 PaletteInfo    the palette the camera showed it in (its name)
 *
 * Temperatures: the standard conversion (FLIR's, as published with Thermimage's raw2temp): the raw
 * reading less what the air, the window and the reflected surroundings contributed, over the emissivity
 * and the transmissions, through the inverse of the camera's Planck curve — with the object parameters the
 * file itself carries (what the camera was set to when the picture was taken).
 */
import Pako from 'pako';

/** Why a file could not be read. `not-jpeg` / `no-thermal-data`: not one of these files. `unsupported`: one we cannot decode. */
export type FlirFileProblem = 'not-jpeg' | 'no-thermal-data' | 'unsupported';

export class FlirFileError extends Error {
  readonly problem: FlirFileProblem;
  constructor(problem: FlirFileProblem, message: string) {
    super(message);
    this.name = 'FlirFileError';
    this.problem = problem;
  }
}

/** The visible-light picture a file carries, and the part of it the thermal picture covers. */
export interface FlirVisibleImage {
  bytes: Uint8Array;
  type: 'image/jpeg' | 'image/png';
  /**
   * The thermal picture's footprint in this picture's own pixels (it may reach past an edge: the two
   * lenses do not see quite the same scene). Null when the file does not say how they overlap.
   */
  footprint: { x: number; y: number; width: number; height: number } | null;
}

export interface FlirThermalImage {
  /** The thermal grid as the file stores it. */
  width: number;
  height: number;
  /** °C, row-major (index = y * width + x). */
  celsius: Float32Array;
  /** Coldest and warmest cell. */
  min: number;
  max: number;
  /** The emissivity the temperatures were worked out with (the file's, or 0.95 where it holds none usable). */
  emissivity: number;
  cameraModel: string | null;
  /** The camera's name for the palette the picture was shown in ("Iron", "Rainbow HC", …). */
  paletteName: string | null;
  /** When the picture was taken, epoch ms; null when the file does not say. */
  capturedAtMs: number | null;
  visible: FlirVisibleImage | null;
}

const RECORD_RAW_DATA = 0x01;
const RECORD_EMBEDDED_IMAGE = 0x0e;
const RECORD_CAMERA_INFO = 0x20;
const RECORD_PALETTE_INFO = 0x22;
const RECORD_PIP = 0x2a;

/** A grid bigger than this is not a thermal sensor's (the largest sold are 1280 × 1024). */
const MAX_SIDE = 4096;

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => {
  if (at < 0 || at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
};

/** A NUL-terminated ASCII string of at most `max` bytes, trimmed; null when empty. */
const cString = (bytes: Uint8Array, at: number, max: number): string | null => {
  if (at < 0 || at >= bytes.length) return null;
  let out = '';
  for (let i = at; i < Math.min(bytes.length, at + max); i++) {
    const c = bytes[i];
    if (c === 0) break;
    if (c < 32 || c > 126) return null; // not text: a record laid out some other way
    out += String.fromCharCode(c);
  }
  out = out.trim();
  return out ? out : null;
};

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// ---------------------------------------------------------------------------------------------- JPEG

interface JpegParts {
  /** The FFF file the FLIR segments make, or null when the JPEG has none. */
  fff: Uint8Array | null;
  /** The EXIF block's TIFF structure (after "Exif\0\0"), or null. */
  exif: Uint8Array | null;
}

/** Walk the JPEG's segments up to the picture data, gathering the FLIR chunks and the EXIF block. */
function readJpegSegments(bytes: Uint8Array): JpegParts {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new FlirFileError('not-jpeg', 'This is not a JPEG file.');
  }
  const chunks = new Map<number, Uint8Array>();
  let lastChunk = -1;
  let exif: Uint8Array | null = null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) break; // not a marker: the structure ends here
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // picture data / end of image
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2; // markers that stand alone
      continue;
    }
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2 || at + 2 + length > bytes.length) break;
    const payload = at + 4;
    const end = at + 2 + length;
    if (marker === 0xe1) {
      if (ascii(bytes, payload, 'FLIR\0') && end - payload >= 8) {
        const index = bytes[payload + 6];
        lastChunk = Math.max(lastChunk, bytes[payload + 7]);
        if (!chunks.has(index)) chunks.set(index, bytes.subarray(payload + 8, end));
      } else if (!exif && ascii(bytes, payload, 'Exif\0\0')) {
        exif = bytes.subarray(payload + 6, end);
      }
    }
    at = end;
  }
  if (chunks.size === 0) return { fff: null, exif };
  let total = 0;
  for (let i = 0; i <= lastChunk; i++) {
    const chunk = chunks.get(i);
    if (!chunk) throw new FlirFileError('unsupported', 'The thermal data in this file is incomplete.');
    total += chunk.length;
  }
  const fff = new Uint8Array(total);
  let put = 0;
  for (let i = 0; i <= lastChunk; i++) {
    const chunk = chunks.get(i) as Uint8Array;
    fff.set(chunk, put);
    put += chunk.length;
  }
  return { fff, exif };
}

// ---------------------------------------------------------------------------------------- TIFF / EXIF

interface IfdEntry {
  type: number;
  count: number;
  /** Where the entry's 4-byte value field is (the value itself, or the offset of it). */
  field: number;
}

const TIFF_TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

class Tiff {
  readonly view: DataView;
  readonly little: boolean;
  readonly firstIfd: number;

  constructor(readonly bytes: Uint8Array) {
    this.view = viewOf(bytes);
    const order = bytes.length >= 8 ? (bytes[0] << 8) | bytes[1] : 0;
    if (order !== 0x4949 && order !== 0x4d4d) throw new Error('not a TIFF structure');
    this.little = order === 0x4949;
    if (this.view.getUint16(2, this.little) !== 42) throw new Error('not a TIFF structure');
    this.firstIfd = this.view.getUint32(4, this.little);
  }

  ifd(offset: number): Map<number, IfdEntry> {
    const entries = new Map<number, IfdEntry>();
    if (offset <= 0 || offset + 2 > this.bytes.length) return entries;
    const count = this.view.getUint16(offset, this.little);
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12;
      if (at + 12 > this.bytes.length) break;
      entries.set(this.view.getUint16(at, this.little), {
        type: this.view.getUint16(at + 2, this.little),
        count: this.view.getUint32(at + 4, this.little),
        field: at + 8,
      });
    }
    return entries;
  }

  /** Where an entry's values lie: in its own field when they fit in four bytes, else where the field points. */
  private valuesAt(entry: IfdEntry): number {
    const size = (TIFF_TYPE_SIZE[entry.type] ?? 0) * entry.count;
    return size <= 4 ? entry.field : this.view.getUint32(entry.field, this.little);
  }

  /** An entry's values as numbers (BYTE / SHORT / LONG); empty for any other type or a value out of the file. */
  numbers(entry: IfdEntry | undefined): number[] {
    if (!entry) return [];
    const size = TIFF_TYPE_SIZE[entry.type];
    if (!size || (entry.type !== 1 && entry.type !== 3 && entry.type !== 4)) return [];
    const at = this.valuesAt(entry);
    if (at < 0 || at + size * entry.count > this.bytes.length) return [];
    const out: number[] = [];
    for (let i = 0; i < entry.count; i++) {
      const p = at + i * size;
      out.push(
        size === 1
          ? this.bytes[p]
          : size === 2
            ? this.view.getUint16(p, this.little)
            : this.view.getUint32(p, this.little),
      );
    }
    return out;
  }

  text(entry: IfdEntry | undefined): string | null {
    if (!entry || entry.type !== 2) return null;
    return cString(this.bytes, this.valuesAt(entry), entry.count);
  }
}

/** EXIF DateTimeOriginal (else DateTime) — the camera's local wall clock — as epoch ms in this machine's zone. */
function exifCaptureTime(exif: Uint8Array | null): number | null {
  if (!exif) return null;
  try {
    const tiff = new Tiff(exif);
    const ifd0 = tiff.ifd(tiff.firstIfd);
    const exifIfd = tiff.numbers(ifd0.get(0x8769))[0];
    const stamp = (exifIfd ? tiff.text(tiff.ifd(exifIfd).get(0x9003)) : null) ?? tiff.text(ifd0.get(0x0132));
    const m = stamp ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(stamp) : null;
    if (!m) return null;
    const ms = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    return Number.isFinite(ms) && +m[1] >= 1990 ? ms : null;
  } catch {
    return null;
  }
}

/** A 16-bit greyscale TIFF's pixels (uncompressed strips), in the TIFF's own byte order. */
function decodeTiffGrey16(bytes: Uint8Array, width: number, height: number): Uint16Array {
  const tiff = new Tiff(bytes);
  const ifd = tiff.ifd(tiff.firstIfd);
  const one = (tag: number, fallback: number) => tiff.numbers(ifd.get(tag))[0] ?? fallback;
  const w = one(0x100, 0);
  const h = one(0x101, 0);
  if (w !== width || h !== height) throw new Error('the TIFF is not the size the record states');
  if (one(0x102, 1) !== 16 || one(0x103, 1) !== 1 || one(0x115, 1) !== 1) {
    throw new Error('not an uncompressed 16-bit greyscale TIFF');
  }
  const offsets = tiff.numbers(ifd.get(0x111));
  const counts = tiff.numbers(ifd.get(0x117));
  const out = new Uint16Array(width * height);
  let put = 0;
  for (let s = 0; s < offsets.length && put < out.length; s++) {
    const from = offsets[s];
    const size = counts[s] ?? (out.length - put) * 2;
    const cells = Math.min(Math.floor(size / 2), out.length - put);
    if (from + cells * 2 > bytes.length) throw new Error('a strip runs past the end of the TIFF');
    for (let i = 0; i < cells; i++) out[put++] = tiff.view.getUint16(from + i * 2, tiff.little);
  }
  if (put !== out.length) throw new Error('the TIFF holds fewer pixels than its size');
  return out;
}

// ----------------------------------------------------------------------------------------------- PNG

/** A greyscale PNG's samples (8- or 16-bit, not interlaced), 16-bit ones as the PNG states them (big-endian). */
function decodePngGrey(bytes: Uint8Array, width: number, height: number): Uint16Array {
  const view = viewOf(bytes);
  let at = 8;
  let depth = 0;
  const idat: Uint8Array[] = [];
  let idatSize = 0;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at, false);
    const body = at + 8;
    if (body + size > bytes.length) break;
    if (ascii(bytes, at + 4, 'IHDR')) {
      if (view.getUint32(body, false) !== width || view.getUint32(body + 4, false) !== height) {
        throw new Error('the PNG is not the size the record states');
      }
      depth = bytes[body + 8];
      if (bytes[body + 9] !== 0 || bytes[body + 12] !== 0 || (depth !== 8 && depth !== 16)) {
        throw new Error('not a plain 8- or 16-bit greyscale PNG');
      }
    } else if (ascii(bytes, at + 4, 'IDAT')) {
      idat.push(bytes.subarray(body, body + size));
      idatSize += size;
    } else if (ascii(bytes, at + 4, 'IEND')) {
      break;
    }
    at = body + size + 4;
  }
  if (!depth || idat.length === 0) throw new Error('the PNG has no picture');
  const packed = new Uint8Array(idatSize);
  let put = 0;
  for (const part of idat) {
    packed.set(part, put);
    put += part.length;
  }
  const data = Pako.inflate(packed);
  const bpp = depth / 8;
  const stride = width * bpp;
  if (data.length < (stride + 1) * height) throw new Error('the PNG holds fewer pixels than its size');
  // Undo each row's filter in place (PNG spec §9): a byte is predicted from the one `bpp` back (a), the
  // one above (b) and the one above-and-back (c).
  const out = new Uint16Array(width * height);
  let prev = -1;
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)];
    const row = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? data[row + i - bpp] : 0;
      const b = prev >= 0 ? data[prev + i] : 0;
      const c = prev >= 0 && i >= bpp ? data[prev + i - bpp] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predicted = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error('the PNG uses a filter that does not exist');
      data[row + i] = (data[row + i] + predicted) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      out[y * width + x] = bpp === 2 ? (data[row + x * 2] << 8) | data[row + x * 2 + 1] : data[row + x];
    }
    prev = row;
  }
  return out;
}

// ----------------------------------------------------------------------------------------------- FFF

interface FffRecord {
  offset: number;
  length: number;
}

/** The FFF file's records by type (the first of each). */
function readRecords(fff: Uint8Array): Map<number, FffRecord> {
  if (fff.length < 0x40 || !(ascii(fff, 0, 'FFF\0') || ascii(fff, 0, 'AFF\0'))) {
    throw new FlirFileError('unsupported', 'The thermal data in this file is in a form this page cannot read.');
  }
  const view = viewOf(fff);
  // The header is big-endian in every file seen, but its version field (100-ish) says so either way.
  const version = view.getUint32(0x14, false);
  const little = !(version >= 100 && version < 200);
  const dir = view.getUint32(0x18, little);
  const count = view.getUint32(0x1c, little);
  const records = new Map<number, FffRecord>();
  for (let i = 0; i < count; i++) {
    const at = dir + i * 32;
    if (at + 32 > fff.length) break;
    const type = view.getUint16(at, little);
    const offset = view.getUint32(at + 12, little);
    const length = view.getUint32(at + 16, little);
    if (type === 0 || length === 0 || offset + length > fff.length) continue;
    if (!records.has(type)) records.set(type, { offset, length });
  }
  return records;
}

/**
 * How rough a 16-bit picture is: the mean step between neighbours along its rows. A thermal picture read in
 * the right byte order is smooth (steps of tens); read in the wrong one it is noise (steps of thousands).
 */
function roughness(cells: Uint16Array, width: number, height: number, swap: boolean): number {
  let sum = 0;
  let n = 0;
  const rowStep = Math.max(1, Math.floor(height / 64));
  for (let y = 0; y < height; y += rowStep) {
    let last = -1;
    for (let x = 0; x < width; x++) {
      const raw = cells[y * width + x];
      const v = swap ? ((raw & 0xff) << 8) | (raw >> 8) : raw;
      if (last >= 0) {
        sum += Math.abs(v - last);
        n++;
      }
      last = v;
    }
  }
  return n ? sum / n : 0;
}

/** The raw image: every pixel's 16-bit sensor reading. */
function readRawData(fff: Uint8Array, record: FffRecord): { width: number; height: number; raw: Uint16Array } {
  const view = viewOf(fff);
  const base = record.offset;
  if (record.length < 32) throw new FlirFileError('unsupported', 'The thermal data in this file is incomplete.');
  // The record's first field is the number 2 in the record's own byte order.
  const little = view.getUint16(base, true) === 2 || view.getUint16(base, false) !== 2;
  const width = view.getUint16(base + 2, little);
  const height = view.getUint16(base + 4, little);
  if (!(width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE)) {
    throw new FlirFileError('unsupported', 'The thermal picture in this file has no usable size.');
  }
  const data = fff.subarray(base + 32, base + record.length);
  let raw: Uint16Array;
  try {
    if (ascii(data, 1, 'PNG')) {
      raw = decodePngGrey(data, width, height);
    } else if (ascii(data, 0, 'II*\0') || ascii(data, 0, 'MM\0*')) {
      raw = decodeTiffGrey16(data, width, height);
    } else {
      if (data.length < width * height * 2) throw new Error('fewer readings than the picture has pixels');
      raw = new Uint16Array(width * height);
      const dv = viewOf(data);
      for (let i = 0; i < raw.length; i++) raw[i] = dv.getUint16(i * 2, little);
    }
  } catch (e) {
    throw new FlirFileError(
      'unsupported',
      `The thermal picture in this file could not be decoded (${e instanceof Error ? e.message : String(e)}).`,
    );
  }
  // Cameras disagree with their own containers about byte order (most write a PNG's samples the wrong way
  // round), so the picture decides: whichever reading of it is the smooth one.
  if (roughness(raw, width, height, true) < roughness(raw, width, height, false)) {
    for (let i = 0; i < raw.length; i++) raw[i] = ((raw[i] & 0xff) << 8) | (raw[i] >> 8);
  }
  return { width, height, raw };
}

interface CameraInfo {
  emissivity: number;
  objectDistance: number;
  reflectedK: number;
  atmosphericK: number;
  windowK: number;
  windowTransmission: number;
  relativeHumidity: number;
  r1: number;
  b: number;
  f: number;
  o: number;
  r2: number;
  alpha1: number;
  alpha2: number;
  beta1: number;
  beta2: number;
  x: number;
  cameraModel: string | null;
  capturedAtMs: number | null;
}

function readCameraInfo(fff: Uint8Array, record: FffRecord): CameraInfo {
  if (record.length < 0x314) {
    throw new FlirFileError('unsupported', 'This file has no calibration to work temperatures out with.');
  }
  const view = viewOf(fff);
  const base = record.offset;
  const little = view.getUint16(base, true) === 2 || view.getUint16(base, false) !== 2;
  const f32 = (at: number) => view.getFloat32(base + at, little);
  // When it was taken: seconds since 1970 (UTC), then milliseconds.
  let capturedAtMs: number | null = null;
  if (record.length >= 0x38e) {
    const seconds = view.getUint32(base + 0x384, little);
    const millis = view.getUint32(base + 0x388, little) & 0xffff;
    // Between 1990 and 2100: anything else is an unset clock, not a date.
    if (seconds > 631152000 && seconds < 4102444800) capturedAtMs = seconds * 1000 + Math.min(999, millis);
  }
  return {
    emissivity: f32(0x20),
    objectDistance: f32(0x24),
    reflectedK: f32(0x28),
    atmosphericK: f32(0x2c),
    windowK: f32(0x30),
    windowTransmission: f32(0x34),
    relativeHumidity: f32(0x3c),
    r1: f32(0x58),
    b: f32(0x5c),
    f: f32(0x60),
    alpha1: f32(0x70),
    alpha2: f32(0x74),
    beta1: f32(0x78),
    beta2: f32(0x7c),
    x: f32(0x80),
    o: view.getInt32(base + 0x308, little),
    r2: f32(0x30c),
    cameraModel: cString(fff, base + 0xd4, 32),
    capturedAtMs,
  };
}

/** What the conversion works with, each value held to something physical (a file can carry an unset field). */
export interface RadiometryParams {
  emissivity: number;
  objectDistance: number;
  reflectedK: number;
  atmosphericK: number;
  windowK: number;
  windowTransmission: number;
  /** 0..1. */
  relativeHumidity: number;
  r1: number;
  b: number;
  f: number;
  o: number;
  r2: number;
  alpha1: number;
  alpha2: number;
  beta1: number;
  beta2: number;
  x: number;
}

/** The emissivity used where a file's own is not one (0, negative, above 1, not a number). */
export const FALLBACK_EMISSIVITY = 0.95;

const ROOM_K = 293.15;

function radiometryOf(info: CameraInfo): RadiometryParams {
  const ok = (v: number) => Number.isFinite(v);
  if (!(ok(info.r1) && ok(info.b) && ok(info.f) && ok(info.r2) && info.r1 > 0 && info.b > 0 && info.r2 > 0)) {
    throw new FlirFileError('unsupported', 'This file has no calibration to work temperatures out with.');
  }
  const kelvin = (v: number) => (ok(v) && v > 100 && v < 3000 ? v : ROOM_K);
  // Stored as a fraction by most cameras, as a percentage by some.
  const humidity = ok(info.relativeHumidity) && info.relativeHumidity >= 0 ? info.relativeHumidity : 0.5;
  return {
    emissivity:
      ok(info.emissivity) && info.emissivity > 0 && info.emissivity <= 1 ? info.emissivity : FALLBACK_EMISSIVITY,
    objectDistance: ok(info.objectDistance) && info.objectDistance > 0 ? info.objectDistance : 0,
    reflectedK: kelvin(info.reflectedK),
    atmosphericK: kelvin(info.atmosphericK),
    windowK: kelvin(info.windowK),
    windowTransmission:
      ok(info.windowTransmission) && info.windowTransmission > 0 && info.windowTransmission <= 1
        ? info.windowTransmission
        : 1,
    relativeHumidity: Math.min(1, humidity > 2 ? humidity / 100 : humidity),
    r1: info.r1,
    b: info.b,
    f: info.f,
    o: info.o,
    r2: info.r2,
    alpha1: ok(info.alpha1) ? info.alpha1 : 0,
    alpha2: ok(info.alpha2) ? info.alpha2 : 0,
    beta1: ok(info.beta1) ? info.beta1 : 0,
    beta2: ok(info.beta2) ? info.beta2 : 0,
    x: ok(info.x) ? info.x : 1,
  };
}

/**
 * Raw sensor readings to °C. A reading the calibration has no temperature for (at or below the camera's
 * own offset — a dead pixel) comes out NaN.
 */
export function rawToCelsius(raw: ArrayLike<number>, p: RadiometryParams): Float32Array {
  const e = p.emissivity;
  const window = p.windowTransmission;
  const airC = p.atmosphericK - 273.15;
  // Water vapour in the air, then the air's transmission over the distance to the object (twice: to the
  // window and from it — the same air either side, as the camera has one air temperature).
  const h2o =
    p.relativeHumidity * Math.exp(1.5587 + 0.06939 * airC - 0.00027816 * airC * airC + 0.00000068455 * airC ** 3);
  const half = Math.sqrt(p.objectDistance / 2);
  const tau =
    p.x * Math.exp(-half * (p.alpha1 + p.beta1 * Math.sqrt(h2o))) +
    (1 - p.x) * Math.exp(-half * (p.alpha2 + p.beta2 * Math.sqrt(h2o)));
  const tau1 = tau > 0 && tau <= 1 ? tau : 1;
  const tau2 = tau1;
  // What a black body at temperature `k` reads on this sensor.
  const reading = (k: number) => p.r1 / (p.r2 * (Math.exp(p.b / k) - p.f)) - p.o;
  const reflected = ((1 - e) / e) * reading(p.reflectedK);
  const air1 = ((1 - tau1) / e / tau1) * reading(p.atmosphericK);
  const pane = ((1 - window) / e / tau1 / window) * reading(p.windowK);
  const air2 = ((1 - tau2) / e / tau1 / window / tau2) * reading(p.atmosphericK);
  const gain = 1 / (e * tau1 * window * tau2);
  const less = reflected + air1 + pane + air2;
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const object = raw[i] * gain - less;
    const inside = p.r1 / (p.r2 * (object + p.o)) + p.f;
    out[i] = inside > 1 ? p.b / Math.log(inside) - 273.15 : NaN;
  }
  return out;
}

function readVisible(
  fff: Uint8Array,
  records: Map<number, FffRecord>,
  irWidth: number,
  irHeight: number,
): FlirVisibleImage | null {
  const record = records.get(RECORD_EMBEDDED_IMAGE);
  if (!record || record.length <= 32) return null;
  const view = viewOf(fff);
  const base = record.offset;
  const little = view.getUint16(base, true) === 2 || view.getUint16(base, false) !== 2;
  const width = view.getUint16(base + 2, little);
  const height = view.getUint16(base + 4, little);
  const bytes = fff.subarray(base + 32, base + record.length);
  const type = bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : ascii(bytes, 1, 'PNG') ? 'image/png' : null;
  if (!type) return null; // some cameras store it as bare YCbCr, which nothing here decodes
  let footprint: FlirVisibleImage['footprint'] = null;
  const pip = records.get(RECORD_PIP);
  if (pip && pip.length >= 8 && width > 0 && height > 0) {
    // Real2IR: how many times wider the visible picture's view is than the thermal one's. The offsets:
    // where the thermal picture's centre falls from the visible one's, in the visible picture's pixels.
    for (const le of [true, false]) {
      const real2ir = view.getFloat32(pip.offset, le);
      if (!(real2ir >= 0.5 && real2ir <= 8)) continue;
      const w = width / real2ir;
      const h = (w * irHeight) / irWidth;
      const cx = width / 2 + view.getInt16(pip.offset + 4, le);
      const cy = height / 2 + view.getInt16(pip.offset + 6, le);
      footprint = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
      break;
    }
  }
  return { bytes, type, footprint };
}

/**
 * Read a radiometric FLIR JPEG. Throws FlirFileError: `not-jpeg` for something else altogether,
 * `no-thermal-data` for a JPEG that carries no FLIR data (an ordinary photo, or a thermal picture saved
 * without its temperatures — a screenshot, an export from another program), `unsupported` for FLIR data
 * this cannot decode.
 */
export function parseFlirJpeg(bytes: Uint8Array): FlirThermalImage {
  const { fff, exif } = readJpegSegments(bytes);
  if (!fff) throw new FlirFileError('no-thermal-data', 'This picture carries no temperature data.');
  const records = readRecords(fff);
  const rawRecord = records.get(RECORD_RAW_DATA);
  const infoRecord = records.get(RECORD_CAMERA_INFO);
  if (!rawRecord || !infoRecord) {
    throw new FlirFileError('no-thermal-data', 'This picture carries no temperature data.');
  }
  const { width, height, raw } = readRawData(fff, rawRecord);
  const info = readCameraInfo(fff, infoRecord);
  const params = radiometryOf(info);
  const celsius = rawToCelsius(raw, params);
  let min = Infinity;
  let max = -Infinity;
  let readable = 0;
  for (let i = 0; i < celsius.length; i++) {
    const c = celsius[i];
    if (!Number.isFinite(c)) continue;
    readable++;
    if (c < min) min = c;
    if (c > max) max = c;
  }
  // Nearly every pixel must have a temperature, and one a camera could have measured.
  if (readable < celsius.length * 0.9 || min < -273.15 || max > 3000) {
    throw new FlirFileError('unsupported', 'The temperatures in this file could not be worked out.');
  }
  const palette = records.get(RECORD_PALETTE_INFO);
  return {
    width,
    height,
    celsius,
    min,
    max,
    emissivity: params.emissivity,
    cameraModel: info.cameraModel,
    paletteName: palette && palette.length >= 0x70 ? cString(fff, palette.offset + 0x50, 32) : null,
    capturedAtMs: info.capturedAtMs ?? exifCaptureTime(exif),
    visible: readVisible(fff, records, width, height),
  };
}
