import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PICTURE_ROTATIONS, rotatePoint, uprightSize } from './core/pictureRotation';
import { pointInTurnedBox, turnedCursor } from './framePointer';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

describe('the point of a frame layer under the pointer', () => {
  // A 300 × 400 layer (the frame as stored), at (50, 20) on screen when it is not turned.
  const W = 300;
  const H = 400;

  it('is the plain fraction of the box when the frame is not turned', () => {
    const p = pointInTurnedBox({ left: 50, top: 20, width: W, height: H }, 50 + 75, 20 + 300, 0);
    near(p.fx, 0.25);
    near(p.fy, 0.75);
    near(p.x, 75);
    near(p.y, 300);
    assert.deepEqual([p.width, p.height], [W, H]);
  });

  it('finds the stored corner that each corner of the screen shows, a quarter turn clockwise', () => {
    // On screen the turned layer is H wide and W tall.
    const screen = { left: 0, top: 0, width: H, height: W };
    // Turned clockwise, the stored top-left corner is at the screen's top right…
    const topRight = pointInTurnedBox(screen, H, 0, 90);
    near(topRight.fx, 0);
    near(topRight.fy, 0);
    // …and the stored bottom-left at the screen's top left.
    const topLeft = pointInTurnedBox(screen, 0, 0, 90);
    near(topLeft.fx, 0);
    near(topLeft.fy, 1);
    assert.deepEqual([topLeft.width, topLeft.height], [W, H]);
    near(topLeft.y, H);
  });

  it('undoes the turn the frame is shown with, at every turn', () => {
    for (const r of PICTURE_ROTATIONS) {
      const up = uprightSize(W, H, r);
      const screen = { left: 12, top: 34, width: up.width, height: up.height };
      for (const [fx, fy] of [
        [0.1, 0.2],
        [0.9, 0.35],
        [0.5, 0.5],
        [0, 1],
      ]) {
        // Where the stored point is drawn on screen…
        const shown = rotatePoint(fx, fy, r);
        const p = pointInTurnedBox(screen, 12 + shown.x * up.width, 34 + shown.y * up.height, r);
        // …reads back as the stored point, in the layer's own px.
        near(p.fx, fx);
        near(p.fy, fy);
        near(p.x, fx * W);
        near(p.y, fy * H);
        assert.deepEqual([p.width, p.height], [W, H]);
      }
    }
  });

  it('does not clamp a pointer that is off the frame', () => {
    const p = pointInTurnedBox({ left: 0, top: 0, width: W, height: H }, -30, H + 40, 180);
    near(p.fx, 1.1);
    near(p.fy, -0.1);
  });

  it('gives no fractions of a box that has no size', () => {
    const p = pointInTurnedBox({ left: 0, top: 0, width: 0, height: 0 }, 10, 10, 90);
    assert.deepEqual([p.x, p.y, p.width, p.height], [0, 0, 0, 0]);
  });
});

describe('a resize handle’s cursor on a turned frame', () => {
  it('is its own upright and upside down', () => {
    assert.equal(turnedCursor('ew-resize', 0), 'ew-resize');
    assert.equal(turnedCursor('nwse-resize', 180), 'nwse-resize');
  });

  it('is the other way a quarter turn round', () => {
    assert.equal(turnedCursor('ew-resize', 90), 'ns-resize');
    assert.equal(turnedCursor('ns-resize', 270), 'ew-resize');
    assert.equal(turnedCursor('nwse-resize', 90), 'nesw-resize');
    assert.equal(turnedCursor('nesw-resize', 270), 'nwse-resize');
    assert.equal(turnedCursor('move', 90), 'move');
  });
});
