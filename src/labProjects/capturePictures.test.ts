import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  capturePicture,
  capturePictureSequence,
  isPictureOnly,
  photoPictureUrl,
  storedPictureTurn,
} from './capturePictures';
import { captureNames } from './core/captureNumbers';
import type { Take } from './core/types';
import type { CloudThumbState } from './useCloudThumbs';

const take = (takeId: string, source: Take['source'], at = 0): Take => ({
  takeId,
  localPath: '',
  source,
  timelapse: false,
  name: `name-${takeId}`,
  announced: true,
  at,
});
const ready = (expId: string, pictureOnly: boolean, thumbnailUrl: string | null = `https://t/${expId}.png`) =>
  ({ kind: 'ready', thumb: { expId, title: '', thumbnailUrl, pictureOnly } }) satisfies CloudThumbState;

describe('isPictureOnly', () => {
  it('is a one-photo set whose photo has no temperature data', () => {
    assert.equal(isPictureOnly({ sourceType: 'photos', photoCount: 1, photoThermal: [false] }), true);
    // the count is the flags' own length where the document leaves it out
    assert.equal(isPictureOnly({ sourceType: 'photos', photoThermal: [false] }), true);
  });
  it('is not a photo with its data, a set of several, a recording, or an upload from before the flags', () => {
    assert.equal(isPictureOnly({ sourceType: 'photos', photoCount: 1, photoThermal: [true] }), false);
    assert.equal(isPictureOnly({ sourceType: 'photos', photoCount: 2, photoThermal: [false, false] }), false);
    assert.equal(isPictureOnly({ sourceType: 'recording' }), false);
    assert.equal(isPictureOnly({ sourceType: 'recording', photoCount: 1, photoThermal: [false] }), false);
    assert.equal(isPictureOnly({ sourceType: 'photos', photoCount: 1 }), false);
    assert.equal(isPictureOnly({}), false);
  });
});

describe('photoPictureUrl', () => {
  const at = (file: string) =>
    `https://firebasestorage.googleapis.com/v0/b/bkt/o/${encodeURIComponent(`recordings/rec1/${file}`)}?alt=media`;

  it("is the render beside the app's thumb.jpg, in either spelling", () => {
    assert.equal(photoPictureUrl({ sourceType: 'photos' }, at('thumb.jpg')), at('data_1.png'));
    assert.equal(
      photoPictureUrl({ sourceType: 'photos' }, 'https://h/recordings/rec1/thumb.jpg'),
      'https://h/recordings/rec1/data_1.png',
    );
  });
  it('is the render of the photo the set opens on', () => {
    assert.equal(photoPictureUrl({ sourceType: 'photos', photoOrder: [2, 0, 1] }, at('thumb.jpg')), at('data_3.png'));
  });
  it('is nothing where the thumbnail is the picture, or for a recording', () => {
    assert.equal(photoPictureUrl({ sourceType: 'photos' }, at('data_1.png')), null);
    assert.equal(photoPictureUrl({ sourceType: 'photos' }, 'https://h/thumbnails/u1/exp1.jpg'), null);
    assert.equal(photoPictureUrl({ sourceType: 'recording' }, at('thumb.jpg')), null);
    assert.equal(photoPictureUrl({ sourceType: 'photos' }, null), null);
  });
});

describe('storedPictureTurn', () => {
  const at = (file: string) =>
    `https://firebasestorage.googleapis.com/v0/b/bkt/o/${encodeURIComponent(`recordings/rec1/${file}`)}?alt=media`;

  it("is the photo's own turn for one of a set's stored pictures", () => {
    const set = { sourceType: 'photos', photoRotations: [0, 270, 90] };
    assert.equal(storedPictureTurn(set, at('data_1.png')), 0);
    assert.equal(storedPictureTurn(set, at('data_2.png')), 270);
    assert.equal(storedPictureTurn(set, 'https://h/recordings/rec1/data_3.png'), 90);
    assert.equal(storedPictureTurn(set, at('vis_2.jpg')), 270);
    // a photo the list does not reach, or a set with no list, is upright
    assert.equal(storedPictureTurn(set, at('data_4.png')), 0);
    assert.equal(storedPictureTurn({ sourceType: 'photos' }, at('data_1.png')), 0);
  });
  it("is the recording's turn for one of its stored frames", () => {
    assert.equal(storedPictureTurn({ sourceType: 'recording', rotation: 180 }, at('data_12.png')), 180);
    assert.equal(storedPictureTurn({ sourceType: 'recording', rotation: 45 }, at('data_12.png')), 0);
    assert.equal(storedPictureTurn({ sourceType: 'recording' }, at('data_12.png')), 0);
  });
  it('is nothing for a picture that is not the stored frame: the app’s upright thumb.jpg, a custom cover', () => {
    const turned = { sourceType: 'photos', photoRotations: [270] };
    assert.equal(storedPictureTurn(turned, at('thumb.jpg')), 0);
    assert.equal(storedPictureTurn(turned, 'https://h/thumbnails/u1/exp1.jpg'), 0);
    assert.equal(storedPictureTurn(turned, null), 0);
  });
});

describe('capturePicture', () => {
  it('is a picture-only photo with a cloud copy, captioned as in Discuss', () => {
    assert.deepEqual(capturePicture(take('a', 'photos'), 'Photo 1', ready('exp1', true)), {
      id: 'take:a',
      url: 'https://t/exp1.png',
      caption: 'Photo 1 · name-a',
    });
  });
  it('is nothing for a photo with temperature data, a recording, or a picture not in the cloud', () => {
    assert.equal(capturePicture(take('a', 'photos'), 'Photo 1', ready('exp1', false)), null);
    assert.equal(capturePicture(take('a', 'recording'), 'Recording 1', ready('exp1', false)), null);
    assert.equal(capturePicture(take('a', 'photos'), 'Photo 1', { kind: 'missing' }), null);
    assert.equal(capturePicture(take('a', 'photos'), 'Photo 1', { kind: 'loading' }), null);
    assert.equal(capturePicture(take('a', 'photos'), 'Photo 1', ready('exp1', true, null)), null);
    assert.equal(capturePicture(take('a', 'photos'), 'Photo 1', undefined), null);
  });
});

describe('capturePictureSequence', () => {
  it('keeps the picture-only captures, in the order given, under what each is called', () => {
    // newest first, as the Captures tab lists them; numbered by kind, as the server files them
    const takes = [
      { ...take('p3', 'photos', 3), n: 3 },
      { ...take('v1', 'recording', 2), n: 1 },
      { ...take('p2', 'photos', 1), n: 2 },
      { ...take('p1', 'photos', 0), n: 1 },
    ];
    const cloud = new Map<string, CloudThumbState>([
      ['p3', ready('e3', true)],
      ['v1', ready('e-v1', false)],
      ['p2', ready('e2', false)],
      ['p1', ready('e1', true)],
    ]);
    const row = capturePictureSequence(takes, captureNames({ takes, numbering: 'kind' }), cloud);
    assert.deepEqual(
      row.map((p) => [p.id, p.caption]),
      [
        ['take:p3', 'Photo 3 · name-p3'],
        ['take:p1', 'Photo 1 · name-p1'],
      ],
    );
  });
});
