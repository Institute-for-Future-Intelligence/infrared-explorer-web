import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TemperatureUnit } from '../types';
import {
  UploadedPhoto,
  buildUploadedPhotoSetDoc,
  inCaptureOrder,
  paintPaletteOf,
  paletteKeyOf,
} from './uploadedPhotoSet';

const FULL = { x: 0, y: 0, width: 120, height: 160 };
const ACROSS = { x: 0, y: 35, width: 120, height: 90 };

const photo = (over: Partial<UploadedPhoto> = {}): UploadedPhoto => ({
  title: 'FLIR0001',
  capturedAtMs: 1_700_000_000_000,
  palette: 'iron',
  rect: FULL,
  cameraModel: 'FLIR E8',
  emissivity: 0.95,
  ...over,
});

const build = (photos: UploadedPhoto[]) =>
  buildUploadedPhotoSetDoc({
    recordingId: '0b9c2a4e-1f7d-4c33-9a61-5d2e8f0a7b14',
    ownerId: 'owner',
    author: 'A. Person',
    displayName: 'Thermal Images',
    thumbnailURL: 'https://example.invalid/data_1.png',
    thermalUnit: TemperatureUnit.celsius,
    photos,
    serverTimestamp: 'NOW',
    now: new Date(2026, 11, 1, 9, 0, 0),
  });

describe('paletteKeyOf', () => {
  it("finds the site's key for a camera's palette name", () => {
    assert.equal(paletteKeyOf('Iron'), 'iron');
    assert.equal(paletteKeyOf('Rainbow HC'), 'rainhc');
    assert.equal(paletteKeyOf('White hot'), 'whitehot');
    assert.equal(paletteKeyOf('Gray'), 'whitehot');
    assert.equal(paletteKeyOf('Arctic'), 'arctic');
  });

  it('has none for a name it does not know, and paints that one through the fallback', () => {
    assert.equal(paletteKeyOf('Medical'), null);
    assert.equal(paletteKeyOf(null), null);
    assert.equal(paintPaletteOf('Medical'), 'iron');
    assert.equal(paintPaletteOf('Lava'), 'lava');
  });
});

describe('inCaptureOrder', () => {
  it('puts the pictures in the order taken, the undated last, ties by name', () => {
    const order = inCaptureOrder([
      { title: 'c', capturedAtMs: null },
      { title: 'IMG_10', capturedAtMs: 500 },
      { title: 'b', capturedAtMs: 100 },
      { title: 'IMG_9', capturedAtMs: 500 },
      { title: 'a', capturedAtMs: null },
    ]).map((p) => p.title);
    assert.deepEqual(order, ['b', 'IMG_9', 'IMG_10', 'a', 'c']);
  });
});

describe('buildUploadedPhotoSetDoc', () => {
  it("writes the capture app's photo set, with what the create rule asks", () => {
    const doc = build([photo(), photo({ title: 'FLIR0002', capturedAtMs: null })]);
    assert.equal(doc.sourceType, 'photos');
    assert.equal(doc.duration, 0);
    assert.equal(doc.photoCount, 2);
    assert.deepEqual(doc.photoThermal, [true, true]);
    assert.deepEqual(doc.photoCapturedAt, [1_700_000_000_000, 0]);
    assert.deepEqual(doc.photoTitles, ['FLIR0001', 'FLIR0002']);
    assert.equal(doc.visibility, 'unlisted');
    assert.equal(doc.isRaw, true);
    assert.equal(doc.segments, null);
    assert.equal(doc.trash, false);
    for (const counter of ['ratingSum', 'ratingCount', 'viewCount', 'commentCount']) assert.equal(doc[counter], 0);
    assert.equal(doc.createdAt, 'NOW');
    assert.equal(doc.ownerId, 'owner');
    // nothing undefined: Firestore refuses it
    for (const [key, value] of Object.entries(doc)) assert.notEqual(value, undefined, key);
  });

  it('names one palette for a set that shares it, else one a photo', () => {
    const same = build([photo(), photo()]);
    assert.equal(same.palette, 'iron');
    assert.equal(same.paletteSource, 'app');
    assert.equal('photoPalettes' in same, false);
    const mixed = build([photo(), photo({ palette: 'rainhc' })]);
    assert.deepEqual(mixed.photoPalettes, ['iron', 'rainhc']);
    assert.equal('palette' in mixed, false);
  });

  it('keeps the camera and the emissivity only where the whole set agrees', () => {
    const same = build([photo(), photo()]);
    assert.equal(same.cameraModel, 'FLIR E8');
    assert.equal(same.emissivity, 0.95);
    const mixed = build([photo(), photo({ cameraModel: 'FLIR C5', emissivity: 0.8 })]);
    assert.equal('cameraModel' in mixed, false);
    assert.equal('emissivity' in mixed, false);
    assert.equal('cameraModel' in build([photo({ cameraModel: null })]), false);
  });

  it('says which cells are the photo only for a set with a photo that does not fill the grid', () => {
    assert.equal('photoGridRects' in build([photo(), photo()]), false);
    // which way up each photo is: a key only when one is turned, an entry a photo
    assert.equal('photoRotations' in build([photo(), photo()]), false);
    assert.deepEqual(build([photo(), photo({ rotation: 270 }), photo({ rotation: 45 })]).photoRotations, [0, 270, 0]);
    assert.deepEqual(build([photo(), photo({ rect: ACROSS })]).photoGridRects, [null, ACROSS]);
  });

  it('refuses an empty set', () => {
    assert.throws(() => build([]));
  });
});
