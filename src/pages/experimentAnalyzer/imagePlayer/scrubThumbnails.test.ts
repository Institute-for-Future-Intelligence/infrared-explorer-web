import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SCRUB_STOPS, ScrubThumbs, nearestFreeStop, scrubStops, stopOfFrame } from './scrubThumbnails';

describe('scrubStops', () => {
  it('is every frame of a recording no longer than the cap', () => {
    assert.deepEqual(scrubStops(4, 100), [0, 1, 2, 3, 4]);
    assert.deepEqual(scrubStops(0, 100), [0]);
  });

  it('is evenly spaced over a longer one, both ends included', () => {
    const stops = scrubStops(1499, 100);
    assert.equal(stops.length, 100);
    assert.equal(stops[0], 0);
    assert.equal(stops[99], 1499);
    for (let k = 1; k < stops.length; k++) {
      const gap = stops[k] - stops[k - 1];
      assert.ok(gap === 15 || gap === 16, `gap ${gap}`);
    }
  });
});

describe('stopOfFrame', () => {
  it('is the stop nearest the frame', () => {
    const stops = scrubStops(1000, 11); // every 100 frames
    assert.equal(stopOfFrame(0, 1000, stops.length), 0);
    assert.equal(stopOfFrame(149, 1000, stops.length), 1);
    assert.equal(stopOfFrame(151, 1000, stops.length), 2);
    assert.equal(stopOfFrame(1000, 1000, stops.length), 10);
    assert.equal(stopOfFrame(5000, 1000, stops.length), 10);
  });

  it('is the one stop of a single frame', () => {
    assert.equal(stopOfFrame(0, 0, 1), 0);
  });
});

describe('nearestFreeStop', () => {
  it('is the stop under the pointer, then its neighbours outwards, each once', () => {
    const taken = new Set<number>();
    const order: number[] = [];
    for (;;) {
      const next = nearestFreeStop(3, 7, (s) => taken.has(s));
      if (next === undefined) break;
      taken.add(next);
      order.push(next);
    }
    assert.deepEqual(order, [3, 4, 2, 5, 1, 6, 0]);
  });

  it('runs on along the bar from a pointer at one end', () => {
    assert.equal(
      nearestFreeStop(0, 5, (s) => s < 2),
      2,
    );
    assert.equal(
      nearestFreeStop(4, 5, (s) => s > 2),
      2,
    );
  });
});

describe('ScrubThumbs', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const thumbsOf = (made: number[], fail: (frame: number) => boolean = () => false) =>
    new ScrubThumbs(async (frame) => {
      made.push(frame);
      if (fail(frame)) throw new Error('no picture');
      return { blob: new Blob([String(frame)]), width: 240, height: 320 };
    });

  it('asks for nothing until the pointer is on the bar, then for the stop under it first', async () => {
    const made: number[] = [];
    const thumbs = thumbsOf(made);
    thumbs.reset(999);
    await settle();
    assert.deepEqual(made, []);
    assert.equal(thumbs.pick(500), null);

    thumbs.hover(500);
    await settle();
    assert.equal(made[0], scrubStops(999)[stopOfFrame(500, 999, SCRUB_STOPS)]);
    const picked = thumbs.pick(500);
    assert.ok(picked?.url);
    assert.equal(picked?.frame, made[0]);
    thumbs.dispose();
  });

  it('fills every stop once while the pointer stays, and stops when it leaves', async () => {
    const made: number[] = [];
    const thumbs = thumbsOf(made);
    thumbs.reset(999);
    thumbs.hover(0);
    for (let i = 0; i < 100 && made.length < SCRUB_STOPS; i++) await settle();
    assert.deepEqual(
      [...made].sort((a, b) => a - b),
      scrubStops(999),
    );

    const again: number[] = [];
    const brief = thumbsOf(again);
    brief.reset(999);
    brief.hover(0);
    brief.hover(null);
    for (let i = 0; i < 20; i++) await settle();
    assert.ok(again.length <= 3, `${again.length} made after the pointer left`);
    thumbs.dispose();
    brief.dispose();
  });

  it('shows the empty place of a picture that is not in, never another stop’s picture', async () => {
    const made: number[] = [];
    // Only the first frame has a picture.
    const thumbs = thumbsOf(made, (frame) => frame !== 0);
    thumbs.reset(999);
    thumbs.hover(0);
    for (let i = 0; i < 100 && made.length < SCRUB_STOPS; i++) await settle();
    await settle();
    const first = thumbs.pick(0);
    assert.ok(first?.url);
    const other = thumbs.pick(999);
    assert.equal(other?.url, null);
    assert.equal(other?.frame, 999);
    // …at the size the pictures come in, so the preview does not change shape as one lands.
    assert.deepEqual([other?.width, other?.height], [first?.width, first?.height]);
    thumbs.dispose();
  });

  it('starts over on reset, dropping a picture still being made for what it showed before', async () => {
    let release: (() => void) | null = null;
    const made: number[] = [];
    const thumbs = new ScrubThumbs(async (frame) => {
      made.push(frame);
      if (made.length === 1) await new Promise<void>((resolve) => (release = resolve));
      return { blob: new Blob(['x']), width: 320, height: 240 };
    });
    let changes = 0;
    thumbs.subscribe(() => (changes += 1));
    thumbs.reset(9);
    thumbs.hover(9);
    await settle();
    thumbs.hover(null);
    thumbs.reset(9);
    const before = changes;
    (release as (() => void) | null)?.();
    await settle();
    // (Its neighbours landed before the reset, so the size is known: stop 9 is an empty place again.)
    assert.equal(thumbs.pick(9)?.url ?? null, null);
    assert.equal(changes, before);
    thumbs.dispose();
  });
});
