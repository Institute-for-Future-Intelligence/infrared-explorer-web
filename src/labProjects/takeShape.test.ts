/*
 * A take made with the camera turned reaches the AI upright in the browser
 * (takeShape.ts), as it does on the phone (the app's
 * __tests__/labProjectsTurnedTake.test.ts): the frames its code reads are the
 * stored frame's pixels, turned, on the take's own grid; a position told of
 * it is its place on that grid; takes of two shapes do not share a run.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inverseRotation, rotatePoint, type PictureRotation } from '../measure/core/pictureRotation';
import { FRAME_DECODER_JS, encodeFrames, sandboxHtml } from './core/sandboxPage';
import { INTSIZE, IR_ARRAY_HEIGHT, IR_ARRAY_LENGTH, IR_ARRAY_WIDTH } from './recordingFormat';
import {
  gridSizeOf,
  mixedShapeRefusal,
  photoTurnsNote,
  takeShapeOf,
  turnedFrameNote,
  uprightCells,
  uprightFrame,
  uprightPixelOrder,
  uprightSensor,
} from './takeShape';

const TURNS: PictureRotation[] = [90, 180, 270];

/** A raw .dat body whose temperature rises with the pixel's index: every pixel is its own value. */
function rawFrame(): Uint8Array {
  const raw = new Uint8Array(IR_ARRAY_LENGTH * INTSIZE);
  for (let i = 0; i < IR_ARRAY_LENGTH; i++) {
    const ck = 27315 + i; // centikelvin
    raw[i * INTSIZE + 2] = (ck >> 8) & 0xff;
    raw[i * INTSIZE + 3] = ck & 0xff;
  }
  return raw;
}

// the page's own decoder of what encodeFrames packs
const decode = new Function('b64', 'missing', FRAME_DECODER_JS) as (b64: string, missing: number[]) => Float32Array[];

/** Where stored pixel (x, y) is on the upright w × h grid: where its centre goes. */
function uprightIndex(x: number, y: number, rotation: PictureRotation, w: number, h: number): number {
  const p = rotatePoint((x + 0.5) / IR_ARRAY_WIDTH, (y + 0.5) / IR_ARRAY_HEIGHT, rotation);
  return Math.floor(p.y * h) * w + Math.floor(p.x * w);
}

const PIXELS: [number, number][] = [
  [0, 0],
  [IR_ARRAY_WIDTH - 1, 0],
  [17, 101],
  [IR_ARRAY_WIDTH - 1, IR_ARRAY_HEIGHT - 1],
];

describe('takeShapeOf', () => {
  it('reads a recording’s way up from `rotation`', () => {
    assert.deepEqual(takeShapeOf({}, false, 100), { rotation: 0, width: 120, height: 160, photoTurns: null });
    assert.deepEqual(takeShapeOf({ rotation: 90 }, false, 100), {
      rotation: 90,
      width: 160,
      height: 120,
      photoTurns: null,
    });
    assert.deepEqual(takeShapeOf({ rotation: 180 }, false, 100), {
      rotation: 180,
      width: 120,
      height: 160,
      photoTurns: null,
    });
    // anything that is not one of the four is upright; a recording does not read the photos' list
    assert.equal(takeShapeOf({ rotation: 45 }, false, 1).rotation, 0);
    assert.equal(takeShapeOf({ rotation: '90' }, false, 1).rotation, 0);
    assert.equal(takeShapeOf({ photoRotations: [90] }, false, 1).rotation, 0);
  });

  it('stands a photo set upright when its photos were all held the same way', () => {
    assert.deepEqual(takeShapeOf({ photoRotations: [270] }, true, 1), {
      rotation: 270,
      width: 160,
      height: 120,
      photoTurns: null,
    });
    assert.equal(takeShapeOf({ photoRotations: [90, 90, 90] }, true, 3).rotation, 90);
    // a photo set does not read the recording's field; no list, or an all-upright one, is upright
    assert.equal(takeShapeOf({ rotation: 90 }, true, 2).rotation, 0);
    assert.deepEqual(takeShapeOf({ photoRotations: [0, 0] }, true, 2), {
      rotation: 0,
      width: 120,
      height: 160,
      photoTurns: null,
    });
  });

  it('gives a set of photos held different ways as stored, and says which lie turned', () => {
    const shape = takeShapeOf({ photoRotations: [0, 270, 0, 90] }, true, 4);
    assert.deepEqual(shape, { rotation: 0, width: 120, height: 160, photoTurns: [0, 270, 0, 90] });
    assert.deepEqual(photoTurnsNote(shape)?.photos, [
      { photo: 2, clockwiseDeg: 270 },
      { photo: 4, clockwiseDeg: 90 },
    ]);
    // a list shorter than the set: the photos it does not reach are upright
    assert.deepEqual(takeShapeOf({ photoRotations: [270] }, true, 2).photoTurns, [270, 0]);
    assert.equal(photoTurnsNote(takeShapeOf({ photoRotations: [270] }, true, 1)), null);
  });
});

describe('a turned take’s frames', () => {
  const raw = rawFrame();
  const [stored] = decode(encodeFrames([raw]), []);

  it('are sent as stored when the take is upright', () => {
    assert.equal(uprightPixelOrder(0), null);
    assert.equal(stored.length, IR_ARRAY_LENGTH);
    assert.equal(uprightFrame(stored, 0), stored);
    assert.deepEqual(gridSizeOf(stored), { width: 120, height: 160 });
  });

  for (const rotation of TURNS) {
    it(`reach the code stood upright at ${rotation}°`, () => {
      const [frame] = decode(encodeFrames([raw], uprightPixelOrder(rotation)), []);
      const quarter = rotation !== 180;
      const w = quarter ? IR_ARRAY_HEIGHT : IR_ARRAY_WIDTH;
      const h = quarter ? IR_ARRAY_WIDTH : IR_ARRAY_HEIGHT;
      assert.equal(frame.length, w * h);
      for (const [x, y] of PIXELS) {
        assert.equal(frame[uprightIndex(x, y, rotation, w, h)], stored[y * IR_ARRAY_WIDTH + x]);
      }
      // the frame look draws from is the same frame, and says its own grid
      const drawn = uprightFrame(stored, rotation);
      assert.deepEqual(gridSizeOf(drawn), { width: w, height: h });
      assert.deepEqual(Array.from(drawn), Array.from(frame));
    });
  }

  it('let a run set the page’s grid from its takes', () => {
    const html = sandboxHtml();
    assert.equal(html.includes('__W__'), false);
    assert.equal(html.includes('__H__'), false);
    assert.equal(html.includes('W = takesMeta[0].width; H = takesMeta[0].height;'), true);
  });
});

describe('a turned take’s positions', () => {
  const raw = rawFrame();
  const [stored] = decode(encodeFrames([raw]), []);

  for (const rotation of TURNS) {
    it(`are told on the upright picture and come back to the stored one at ${rotation}°`, () => {
      const upright = uprightFrame(stored, rotation);
      const { width: w, height: h } = gridSizeOf(upright);
      for (const [x, y] of PIXELS) {
        // a point sensor on a stored pixel is told where that pixel's value is in the upright frame
        const spot = { kind: 'spot' as const, x: (x + 0.5) / IR_ARRAY_WIDTH, y: (y + 0.5) / IR_ARRAY_HEIGHT };
        const told = uprightSensor(spot, rotation);
        assert.equal(upright[Math.floor(told.y * h) * w + Math.floor(told.x * w)], stored[y * IR_ARRAY_WIDTH + x]);
        // and the way back is the same function with the inverse turn
        const back = uprightSensor(told, inverseRotation(rotation));
        assert.ok(Math.abs(back.x - spot.x) < 1e-12 && Math.abs(back.y - spot.y) < 1e-12);
      }
    });
  }

  it('turn an area’s width and height with it, and a line’s two ends', () => {
    const area = { kind: 'spot' as const, x: 0.25, y: 0.1, area: { kind: 'rect' as const, w: 0.2, h: 0.05 } };
    assert.deepEqual(uprightSensor(area, 90), {
      kind: 'spot',
      x: 0.9,
      y: 0.25,
      area: { kind: 'rect', w: 0.05, h: 0.2 },
    });
    assert.deepEqual(uprightSensor(area, 180).area, { kind: 'rect', w: 0.2, h: 0.05 });
    const line = { kind: 'line' as const, x1: 0, y1: 0, x2: 1, y2: 0.5 };
    assert.deepEqual(uprightSensor(line, 270), { kind: 'line', x1: 0, y1: 1, x2: 0.5, y2: 0 });
    assert.equal(uprightSensor(line, 0), line);
  });

  it('turn the cells a photo fills', () => {
    // the top band of the stored grid, 120 wide and 40 tall
    const band = { x: 0, y: 0, width: 120, height: 40 };
    assert.equal(uprightCells(band, 0), band);
    // a quarter clockwise: the stored top is the upright right
    assert.deepEqual(uprightCells(band, 90), { x: 120, y: 0, width: 40, height: 120 });
    assert.deepEqual(uprightCells(band, 180), { x: 0, y: 120, width: 120, height: 40 });
    assert.deepEqual(uprightCells(band, 270), { x: 0, y: 0, width: 40, height: 120 });
  });
});

describe('what the AI is told of a turned take', () => {
  it('says the frame’s size and why, in the phone’s words', () => {
    assert.equal(turnedFrameNote(takeShapeOf({}, false, 1)), null);
    const side = turnedFrameNote(takeShapeOf({ rotation: 270 }, false, 1));
    assert.equal(side?.frame.width, 160);
    assert.equal(side?.frame.height, 120);
    assert.match(
      side?.frame.note ?? '',
      /^The camera was held on its side for this take: its frames are wider than tall\./,
    );
    const over = turnedFrameNote(takeShapeOf({ rotation: 180 }, false, 1));
    assert.deepEqual([over?.frame.width, over?.frame.height], [120, 160]);
    assert.match(over?.frame.note ?? '', /^The camera was held upside down for this take\./);
  });

  it('refuses a run over takes of two shapes, and no other', () => {
    const upright = { name: 'Cup', width: 120, height: 160 };
    const side = { name: 'Kettle', width: 160, height: 120 };
    assert.equal(mixedShapeRefusal([]), null);
    assert.equal(mixedShapeRefusal([upright, { ...upright, name: 'Cup 2' }]), null);
    assert.equal(mixedShapeRefusal([side, { ...side, name: 'Kettle 2' }]), null);
    assert.equal(
      mixedShapeRefusal([upright, side, { ...upright, name: 'Cup 2' }]),
      'These takes do not have the same frame: "Cup" is 120 × 160, "Kettle" is 160 × 120 ' +
        '(a take made with the camera on its side is wider than tall). Run the code on takes of one shape at a time; ' +
        'save() carries values from one run to the next.',
    );
  });
});
