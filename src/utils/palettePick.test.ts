import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE_COLORS } from './paletteData';
import { OFFERED_PALETTES, framePaint, paintSig, palettePickOf, paletteTiles, pickInEffect } from './palettePick';

describe('OFFERED_PALETTES', () => {
  it('offers only palettes the tables hold, each once', () => {
    for (const p of OFFERED_PALETTES) assert.ok(PALETTE_COLORS[p.key], p.key);
    assert.equal(new Set(OFFERED_PALETTES.map((p) => p.key)).size, OFFERED_PALETTES.length);
  });
});

describe('palettePickOf', () => {
  it('reads a key the tables hold, whatever its case', () => {
    assert.equal(palettePickOf('iron'), 'iron');
    assert.equal(palettePickOf(' RainHC '), 'rainhc');
    assert.equal(palettePickOf('colorwheel6'), 'colorwheel6');
  });

  it('reads anything else as no pick', () => {
    assert.equal(palettePickOf(null), null);
    assert.equal(palettePickOf(undefined), null);
    assert.equal(palettePickOf(''), null);
    assert.equal(palettePickOf('inferno'), null);
    assert.equal(palettePickOf('toString'), null);
    assert.equal(palettePickOf(3), null);
    assert.equal(palettePickOf({ key: 'iron' }), null);
  });
});

describe('pickInEffect', () => {
  it('is the pick, unless it is the palette the frame was recorded in', () => {
    assert.equal(pickInEffect('lava', 'iron'), 'lava');
    assert.equal(pickInEffect('lava', null), 'lava');
    assert.equal(pickInEffect('iron', 'iron'), null);
    assert.equal(pickInEffect(null, 'iron'), null);
  });
});

describe('framePaint', () => {
  const lock = { min: 18, max: 42 };

  it('is nothing with no pick and no lock: the frame as recorded', () => {
    assert.equal(framePaint(null, 'iron', null, true), null);
    assert.equal(framePaint('iron', 'iron', null, true), null);
  });

  it('paints a pick over the frame’s own range while the scale is unlocked', () => {
    assert.deepEqual(framePaint('lava', 'iron', null, true), { palette: 'lava', range: null, picked: true });
  });

  it('paints the recorded palette over a locked range', () => {
    assert.deepEqual(framePaint(null, 'iron', lock, true), { palette: 'iron', range: lock, picked: false });
    assert.deepEqual(framePaint('iron', 'iron', lock, true), { palette: 'iron', range: lock, picked: false });
  });

  it('paints a pick over a locked range', () => {
    assert.deepEqual(framePaint('lava', 'iron', lock, true), { palette: 'lava', range: lock, picked: true });
  });

  it('cannot lock a frame whose recorded palette is not known — until one is picked', () => {
    assert.equal(framePaint(null, null, lock, true), null);
    assert.deepEqual(framePaint('lava', null, lock, true), { palette: 'lava', range: lock, picked: true });
    assert.deepEqual(framePaint('lava', null, null, true), { palette: 'lava', range: null, picked: true });
  });

  it('is nothing for a frame with no temperatures', () => {
    assert.equal(framePaint('lava', 'iron', lock, false), null);
  });
});

describe('paintSig', () => {
  it('tells apart the palette and the range', () => {
    const a = paintSig({ palette: 'iron', range: { min: 18, max: 42 }, picked: false });
    const b = paintSig({ palette: 'lava', range: { min: 18, max: 42 }, picked: true });
    const c = paintSig({ palette: 'lava', range: null, picked: true });
    assert.equal(new Set([a, b, c, paintSig(null)]).size, 4);
    assert.equal(paintSig(null), '');
    assert.equal(paintSig(undefined), '');
  });
});

describe('paletteTiles', () => {
  it('marks the recorded palette’s own tile, which picks nothing', () => {
    const tiles = paletteTiles('rainbow');
    assert.equal(tiles.length, OFFERED_PALETTES.length);
    const recorded = tiles.filter((t) => t.recorded);
    assert.deepEqual(recorded, [
      { pick: null, label: 'Rainbow', ramp: 'rainbow', recorded: true, note: 'as recorded' },
    ]);
    assert.ok(tiles.filter((t) => !t.recorded).every((t) => t.pick === t.ramp && t.pick !== 'rainbow'));
  });

  it('gives a recorded palette the grid does not list a tile of its own, first', () => {
    const tiles = paletteTiles('colorwheel6');
    assert.equal(tiles.length, OFFERED_PALETTES.length + 1);
    assert.deepEqual(tiles[0], { pick: null, label: 'As recorded', ramp: 'colorwheel6', recorded: true, note: null });
    assert.equal(tiles.filter((t) => t.recorded).length, 1);
  });

  it('keeps an "as recorded" tile when the recorded palette is not known', () => {
    const tiles = paletteTiles(null);
    assert.deepEqual(tiles[0], { pick: null, label: 'As recorded', ramp: null, recorded: true, note: null });
    assert.equal(tiles.length, OFFERED_PALETTES.length + 1);
  });
});
