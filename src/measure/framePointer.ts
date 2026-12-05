// Where the pointer is ON THE FRAME AS STORED, for a layer drawn over a frame that may be shown turned.
//
// The capture app files a capture as the sensor saw it and says which way up it is
// (measure/core/pictureRotation.ts); the player shows it upright by turning the frame's layers as one box
// (imagePlayer.tsx FrameTurn, App.css `.frame-turn`). Every layer in that box — the thermometers, the lines
// and shapes, the notes — is laid out in the frame as stored, at its own fractions and in its own px, and
// stores what it is told in that frame. So a press, a drag or a drop over one of them is read here: the
// point of the screen → the point of the layer's own box under it.
//
// The box's turn is read off the DOM (the nearest `data-frame-turn`), not off a store: what a pointer lands
// on is what is on screen. Outside a turned box all of this is the plain arithmetic it replaces
// ((client − rect.left) / rect.width), which is why the video player's layers use it unchanged.
import {
  cleanRotation,
  inverseRotation,
  isQuarterTurn,
  rotatePoint,
  type PictureRotation,
} from './core/pictureRotation';

/** The attribute a turned frame box carries: its turn, in clockwise degrees (imagePlayer.tsx FrameTurn). */
export const FRAME_TURN_ATTR = 'data-frame-turn';

/** A point of a layer's own box — the frame as stored — and the box's size, in px as it is on screen. */
export interface FramePoint {
  /** Fractions of the box, not clamped: under 0 or over 1 when the pointer is off the frame. */
  fx: number;
  fy: number;
  /** The same in px of the box (fx × width, fy × height). */
  x: number;
  y: number;
  /** The box's own width and height, before its turn — a quarter turn shows them swapped. */
  width: number;
  height: number;
}

/** A box on screen: what getBoundingClientRect gives. */
export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The point of a layer's own box under a point of the screen. `screen` is the box AS IT IS ON SCREEN (its
 * bounding rect — for a quarter or half turn that is exactly the turned box), `rotation` the clockwise turn
 * the box is shown with.
 */
export function pointInTurnedBox(
  screen: ScreenBox,
  clientX: number,
  clientY: number,
  rotation: PictureRotation,
): FramePoint {
  const ux = screen.width > 0 ? (clientX - screen.left) / screen.width : 0;
  const uy = screen.height > 0 ? (clientY - screen.top) / screen.height : 0;
  // Upright (as seen) → as stored.
  const p = rotatePoint(ux, uy, inverseRotation(rotation));
  const quarter = isQuarterTurn(rotation);
  const width = quarter ? screen.height : screen.width;
  const height = quarter ? screen.width : screen.height;
  return { fx: p.x, fy: p.y, x: p.x * width, y: p.y * height, width, height };
}

/** The turn of the frame box `el` is laid out in; 0 outside one. */
export function frameTurnOf(el: Element | null | undefined): PictureRotation {
  const box = el?.closest?.(`[${FRAME_TURN_ATTR}]`);
  return box ? cleanRotation(Number(box.getAttribute(FRAME_TURN_ATTR))) : 0;
}

/** The point of `el`'s own box under a point of the screen (`el` fills the frame box it is in). */
export function framePointAt(el: Element, clientX: number, clientY: number): FramePoint {
  return pointInTurnedBox(el.getBoundingClientRect(), clientX, clientY, frameTurnOf(el));
}

/** `el`'s own width and height in px as it is on screen, before its turn; null while it has no box. */
export function frameSizeOf(el: Element | null | undefined): { width: number; height: number } | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  return isQuarterTurn(frameTurnOf(el))
    ? { width: rect.height, height: rect.width }
    : { width: rect.width, height: rect.height };
}

// The resize cursors, a quarter turn apart: what pulls across the frame as stored pulls up and down the
// screen once the frame is shown on its side.
const QUARTER_CURSOR: Record<string, string> = {
  'ew-resize': 'ns-resize',
  'ns-resize': 'ew-resize',
  'nwse-resize': 'nesw-resize',
  'nesw-resize': 'nwse-resize',
  'col-resize': 'row-resize',
  'row-resize': 'col-resize',
};

/** The cursor that shows, on screen, the way a handle given `cursor` in the stored frame pulls. */
export function turnedCursor(cursor: string, rotation: PictureRotation): string {
  return isQuarterTurn(rotation) ? (QUARTER_CURSOR[cursor] ?? cursor) : cursor;
}
