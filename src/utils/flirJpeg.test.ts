import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Pako from 'pako';
import { FlirFileError, parseFlirJpeg } from './flirJpeg';

// Files are made here, to the layout the reader documents, rather than kept in the repository: a camera's
// own picture is somebody's picture. (The reader was also held, by hand, to another implementation over
// pictures from four cameras — docs/photo-set-experiments.md, "Uploaded from the website".)

// A FLIR ONE's calibration, near enough.
const PLANCK = { r1: 16528.178, b: 1427.5, f: 1, o: -1307, r2: 0.012258549 };

/** What a black body at `celsius` reads on that sensor. */
const signal = (celsius: number) =>
  PLANCK.r1 / (PLANCK.r2 * (Math.exp(PLANCK.b / (celsius + 273.15)) - PLANCK.f)) - PLANCK.o;

/** A smooth scene: warmer to the right and down, with a warm patch. */
function scene(width: number, height: number): Float64Array {
  const t = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const patch = Math.exp(-((x - width * 0.6) ** 2 + (y - height * 0.4) ** 2) / (width * 0.8));
      t[y * width + x] = 18 + (12 * x) / width + (6 * y) / height + 25 * patch;
    }
  }
  return t;
}

const rawOf = (temps: Float64Array, emissivity = 1, reflectedC = 20): Uint16Array =>
  Uint16Array.from(temps, (c) => Math.round(emissivity * signal(c) + (1 - emissivity) * signal(reflectedC)));

type RawForm = 'le' | 'be' | 'png-swapped' | 'png' | 'tiff';

/** A PNG (16-bit greyscale) of `cells`, its rows put through all five filters in turn. */
function png16(cells: Uint16Array, width: number, height: number, swapped: boolean): Uint8Array {
  const stride = width * 2;
  const plain = new Uint8Array(stride * height);
  for (let i = 0; i < cells.length; i++) {
    const v = swapped ? ((cells[i] & 0xff) << 8) | (cells[i] >> 8) : cells[i];
    plain[i * 2] = v >> 8;
    plain[i * 2 + 1] = v & 0xff;
  }
  const filtered = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    filtered[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const a = i >= 2 ? plain[y * stride + i - 2] : 0;
      const b = y > 0 ? plain[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= 2 ? plain[(y - 1) * stride + i - 2] : 0;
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
      }
      filtered[y * (stride + 1) + 1 + i] = (plain[y * stride + i] - predicted) & 0xff;
    }
  }
  const idat = Pako.deflate(filtered);
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length);
    new DataView(out.buffer).setUint32(0, body.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    return out; // (the CRC is left zero: nothing here checks it)
  };
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width, false);
  hv.setUint32(4, height, false);
  ihdr[8] = 16; // bit depth; colour type 0, no interlace
  // The picture in two IDAT chunks, as an encoder may split it.
  const half = idat.length >> 1;
  return concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat.subarray(0, half)),
    chunk('IDAT', idat.subarray(half)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** A little-endian TIFF: 16-bit greyscale, uncompressed, in two strips. */
function tiff16(cells: Uint16Array, width: number, height: number): Uint8Array {
  const entries = 8;
  const ifd = 8;
  const arrays = ifd + 2 + entries * 12 + 4; // the two-strip offsets and byte counts
  const pixels = arrays + 16;
  const out = new Uint8Array(pixels + cells.length * 2);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  v.setUint32(4, ifd, true);
  v.setUint16(ifd, entries, true);
  const firstRows = height >> 1;
  const split = firstRows * width * 2;
  const entry = (i: number, tag: number, type: number, count: number, value: number) => {
    const at = ifd + 2 + i * 12;
    v.setUint16(at, tag, true);
    v.setUint16(at + 2, type, true);
    v.setUint32(at + 4, count, true);
    if (type === 3 && count === 1) v.setUint16(at + 8, value, true);
    else v.setUint32(at + 8, value, true);
  };
  entry(0, 0x100, 3, 1, width);
  entry(1, 0x101, 3, 1, height);
  entry(2, 0x102, 3, 1, 16);
  entry(3, 0x103, 3, 1, 1);
  entry(4, 0x111, 4, 2, arrays);
  entry(5, 0x115, 3, 1, 1);
  entry(6, 0x116, 3, 1, firstRows);
  entry(7, 0x117, 4, 2, arrays + 8);
  v.setUint32(arrays, pixels, true);
  v.setUint32(arrays + 4, pixels + split, true);
  v.setUint32(arrays + 8, split, true);
  v.setUint32(arrays + 12, cells.length * 2 - split, true);
  for (let i = 0; i < cells.length; i++) v.setUint16(pixels + i * 2, cells[i], true);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

interface FileSpec {
  width: number;
  height: number;
  raw: Uint16Array;
  form?: RawForm;
  emissivity?: number;
  reflectedC?: number;
  model?: string;
  palette?: string;
  /** Seconds since 1970 in the camera's record; 0 = an unset clock. */
  takenAt?: number;
  /** An EXIF DateTimeOriginal. */
  exifStamp?: string;
  visible?: { width: number; height: number; real2ir: number; offsetX: number; offsetY: number };
  /** Bytes of FFF per JPEG segment. */
  chunkSize?: number;
  /** Write the segments in this order (indices into the natural one). */
  chunkOrder?: (count: number) => number[];
  dropChunk?: number;
}

function flirJpeg(spec: FileSpec): Uint8Array {
  const form = spec.form ?? 'le';
  const little = form !== 'be';
  // RawData
  const head = new Uint8Array(32);
  const hv = new DataView(head.buffer);
  hv.setUint16(0, 2, little);
  hv.setUint16(2, spec.width, little);
  hv.setUint16(4, spec.height, little);
  let body: Uint8Array;
  if (form === 'png' || form === 'png-swapped') body = png16(spec.raw, spec.width, spec.height, form === 'png-swapped');
  else if (form === 'tiff') body = tiff16(spec.raw, spec.width, spec.height);
  else {
    body = new Uint8Array(spec.raw.length * 2);
    const bv = new DataView(body.buffer);
    spec.raw.forEach((v, i) => bv.setUint16(i * 2, v, little));
  }
  const records: { type: number; bytes: Uint8Array }[] = [{ type: 0x01, bytes: concat([head, body]) }];
  // CameraInfo
  const info = new Uint8Array(0x390);
  const iv = new DataView(info.buffer);
  iv.setUint16(0, 2, little);
  const f32 = (at: number, value: number) => iv.setFloat32(at, value, little);
  f32(0x20, spec.emissivity ?? 1);
  f32(0x24, 0); // object distance: no air in the way
  f32(0x28, (spec.reflectedC ?? 20) + 273.15);
  f32(0x2c, 293.15);
  f32(0x30, 293.15);
  f32(0x34, 1);
  f32(0x3c, 0.5);
  f32(0x58, PLANCK.r1);
  f32(0x5c, PLANCK.b);
  f32(0x60, PLANCK.f);
  f32(0x70, 0.006569);
  f32(0x74, 0.01262);
  f32(0x78, -0.002276);
  f32(0x7c, -0.00667);
  f32(0x80, 1.9);
  iv.setInt32(0x308, PLANCK.o, little);
  f32(0x30c, PLANCK.r2);
  [...(spec.model ?? '')].forEach((ch, i) => (info[0xd4 + i] = ch.charCodeAt(0)));
  iv.setUint32(0x384, spec.takenAt ?? 0, little);
  iv.setUint32(0x388, 250, little);
  records.push({ type: 0x20, bytes: info });
  if (spec.palette) {
    const pal = new Uint8Array(0x70);
    [...spec.palette].forEach((ch, i) => (pal[0x50 + i] = ch.charCodeAt(0)));
    records.push({ type: 0x22, bytes: pal });
  }
  if (spec.visible) {
    const vh = new Uint8Array(32);
    const vv = new DataView(vh.buffer);
    vv.setUint16(0, 2, true);
    vv.setUint16(2, spec.visible.width, true);
    vv.setUint16(4, spec.visible.height, true);
    records.push({ type: 0x0e, bytes: concat([vh, Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)]) });
    const pip = new Uint8Array(16);
    const pv = new DataView(pip.buffer);
    pv.setFloat32(0, spec.visible.real2ir, true);
    pv.setInt16(4, spec.visible.offsetX, true);
    pv.setInt16(6, spec.visible.offsetY, true);
    records.push({ type: 0x2a, bytes: pip });
  }
  // The FFF file: header, directory, records.
  const dirAt = 0x40;
  let at = dirAt + records.length * 32;
  const header = new Uint8Array(at);
  const fv = new DataView(header.buffer);
  header.set([0x46, 0x46, 0x46, 0]);
  fv.setUint32(0x14, 100, false);
  fv.setUint32(0x18, dirAt, false);
  fv.setUint32(0x1c, records.length, false);
  records.forEach((r, i) => {
    const e = dirAt + i * 32;
    fv.setUint16(e, r.type, false);
    fv.setUint16(e + 2, 1, false);
    fv.setUint32(e + 12, at, false);
    fv.setUint32(e + 16, r.bytes.length, false);
    at += r.bytes.length;
  });
  const fff = concat([header, ...records.map((r) => r.bytes)]);
  // The JPEG: SOI, an EXIF block, the FLIR segments, the picture.
  const segment = (marker: number, payload: Uint8Array) =>
    concat([Uint8Array.of(0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff), payload]);
  const chunkSize = spec.chunkSize ?? 60000;
  const count = Math.max(1, Math.ceil(fff.length / chunkSize));
  const flirSegments: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const tag = Uint8Array.of(0x46, 0x4c, 0x49, 0x52, 0, 1, i, count - 1);
    flirSegments.push(segment(0xe1, concat([tag, fff.subarray(i * chunkSize, (i + 1) * chunkSize)])));
  }
  const order = spec.chunkOrder ? spec.chunkOrder(count) : flirSegments.map((_, i) => i);
  const parts: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  if (spec.exifStamp) parts.push(segment(0xe1, exifBlock(spec.exifStamp)));
  parts.push(segment(0xe0, Uint8Array.of(0x4a, 0x46, 0x49, 0x46, 0)));
  for (const i of order) if (i !== spec.dropChunk) parts.push(flirSegments[i]);
  parts.push(Uint8Array.of(0xff, 0xda, 0, 2, 0x12, 0x34, 0xff, 0xd9));
  return concat(parts);
}

/** "Exif\0\0" + a big-endian TIFF whose ExifIFD holds DateTimeOriginal. */
function exifBlock(stamp: string): Uint8Array {
  const text = `${stamp}\0`;
  const out = new Uint8Array(6 + 8 + 18 + 18 + text.length);
  const v = new DataView(out.buffer, 6);
  out.set([0x45, 0x78, 0x69, 0x66, 0, 0]);
  out.set([0x4d, 0x4d, 0, 42], 6);
  v.setUint32(4, 8, false);
  v.setUint16(8, 1, false); // IFD0: one entry, the pointer to the ExifIFD
  v.setUint16(10, 0x8769, false);
  v.setUint16(12, 4, false);
  v.setUint32(14, 1, false);
  v.setUint32(18, 26, false);
  v.setUint16(26, 1, false); // ExifIFD: DateTimeOriginal
  v.setUint16(28, 0x9003, false);
  v.setUint16(30, 2, false);
  v.setUint32(32, text.length, false);
  v.setUint32(36, 44, false);
  [...text].forEach((ch, i) => (out[6 + 44 + i] = ch.charCodeAt(0)));
  return out;
}

const W = 48;
const H = 36;

/** Largest difference between what was read and the scene. */
function worst(read: Float32Array, temps: Float64Array): number {
  let d = 0;
  for (let i = 0; i < temps.length; i++) d = Math.max(d, Math.abs(read[i] - temps[i]));
  return d;
}

describe('parseFlirJpeg', () => {
  const temps = scene(W, H);

  for (const form of ['le', 'be', 'png-swapped', 'png', 'tiff'] as RawForm[]) {
    it(`reads the temperatures back from a raw image stored as ${form}`, () => {
      const image = parseFlirJpeg(flirJpeg({ width: W, height: H, raw: rawOf(temps), form }));
      assert.equal(image.width, W);
      assert.equal(image.height, H);
      // a raw count is a few hundredths of a degree
      assert.ok(worst(image.celsius, temps) < 0.03, `off by ${worst(image.celsius, temps)}`);
      assert.ok(Math.abs(image.min - Math.min(...temps)) < 0.03);
      assert.ok(Math.abs(image.max - Math.max(...temps)) < 0.03);
    });
  }

  it('takes off what a surface of lower emissivity reflects', () => {
    const bytes = flirJpeg({ width: W, height: H, raw: rawOf(temps, 0.6, 35), emissivity: 0.6, reflectedC: 35 });
    const image = parseFlirJpeg(bytes);
    assert.ok(Math.abs(image.emissivity - 0.6) < 1e-6);
    assert.ok(worst(image.celsius, temps) < 0.06, `off by ${worst(image.celsius, temps)}`);
  });

  it('works with 0.95 where the file holds no emissivity', () => {
    const image = parseFlirJpeg(flirJpeg({ width: W, height: H, raw: rawOf(temps), emissivity: 0 }));
    assert.equal(image.emissivity, 0.95);
  });

  it('puts the FLIR segments together whatever order and number they come in', () => {
    const bytes = flirJpeg({
      width: W,
      height: H,
      raw: rawOf(temps),
      chunkSize: 700,
      chunkOrder: (n) => Array.from({ length: n }, (_, i) => n - 1 - i),
    });
    assert.ok(worst(parseFlirJpeg(bytes).celsius, temps) < 0.03);
  });

  it('reads the camera, the palette and when the picture was taken', () => {
    const takenAt = Date.UTC(2024, 4, 17, 9, 30, 0) / 1000;
    const image = parseFlirJpeg(
      flirJpeg({ width: W, height: H, raw: rawOf(temps), model: 'FLIR E8', palette: 'Rainbow HC', takenAt }),
    );
    assert.equal(image.cameraModel, 'FLIR E8');
    assert.equal(image.paletteName, 'Rainbow HC');
    assert.equal(image.capturedAtMs, takenAt * 1000 + 250);
  });

  it("falls back to the EXIF date where the camera's own record has none", () => {
    const image = parseFlirJpeg(flirJpeg({ width: W, height: H, raw: rawOf(temps), exifStamp: '2023:11:05 14:07:09' }));
    assert.equal(image.capturedAtMs, new Date(2023, 10, 5, 14, 7, 9).getTime());
    assert.equal(parseFlirJpeg(flirJpeg({ width: W, height: H, raw: rawOf(temps) })).capturedAtMs, null);
  });

  it('says which part of the visible-light picture the thermal one covers', () => {
    const image = parseFlirJpeg(
      flirJpeg({
        width: 30,
        height: 40,
        raw: rawOf(scene(30, 40)),
        visible: { width: 480, height: 640, real2ir: 1.5, offsetX: 12, offsetY: -8 },
      }),
    );
    assert.equal(image.visible?.type, 'image/jpeg');
    const part = image.visible?.footprint;
    assert.ok(part);
    // a third narrower than the picture, the thermal picture's shape, its centre 12 right and 8 up of the middle
    assert.ok(Math.abs(part.width - 320) < 1e-6 && Math.abs(part.height - 320 * (40 / 30)) < 1e-6);
    assert.ok(Math.abs(part.x + part.width / 2 - 252) < 1e-6 && Math.abs(part.y + part.height / 2 - 312) < 1e-6);
    assert.equal(parseFlirJpeg(flirJpeg({ width: W, height: H, raw: rawOf(temps) })).visible, null);
  });

  const problemOf = (bytes: Uint8Array) => {
    try {
      parseFlirJpeg(bytes);
    } catch (e) {
      assert.ok(e instanceof FlirFileError, String(e));
      return e.problem;
    }
    return null;
  };

  it('tells a file that is not one of these from one it cannot decode', () => {
    assert.equal(problemOf(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4)), 'not-jpeg');
    assert.equal(problemOf(new Uint8Array(0)), 'not-jpeg');
    // an ordinary photo: a JPEG with no FLIR segment
    assert.equal(
      problemOf(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda, 0, 2, 0xff, 0xd9)),
      'no-thermal-data',
    );
    // a segment lost on the way
    assert.equal(
      problemOf(flirJpeg({ width: W, height: H, raw: rawOf(temps), chunkSize: 700, dropChunk: 1 })),
      'unsupported',
    );
    // readings no calibration turns into temperatures
    assert.equal(problemOf(flirJpeg({ width: W, height: H, raw: new Uint16Array(W * H) })), 'unsupported');
  });
});
