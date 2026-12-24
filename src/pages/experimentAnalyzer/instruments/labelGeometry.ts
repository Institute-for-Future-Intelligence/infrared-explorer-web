// The geometry the labels on the frame keep clear of one another by.
//
// A thermometer's label and a sensor's stand upright; a thermoruler's lies along its line. So what is in
// a label's way is a shape with corners — a box turned any way — and "clear of it" is asked of two of
// those (the separating-axis test, with the room to keep between them).

export interface Pt {
  x: number;
  y: number;
}

/** A convex shape on the frame, by its corners in order. */
export type Poly = readonly Pt[];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const boxPoly = (b: Box): Pt[] => [
  { x: b.x, y: b.y },
  { x: b.x + b.w, y: b.y },
  { x: b.x + b.w, y: b.y + b.h },
  { x: b.x, y: b.y + b.h },
];

/** Whether two convex shapes are at least `gap` px apart (for two upright boxes: on one axis or the other). */
export function apart(a: Poly, b: Poly, gap = 0): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1e-9) continue;
      // Across this side.
      const nx = (q.y - p.y) / len;
      const ny = -(q.x - p.x) / len;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const c of a) {
        const d = c.x * nx + c.y * ny;
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const c of b) {
        const d = c.x * nx + c.y * ny;
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (minB - maxA >= gap || minA - maxB >= gap) return true;
    }
  }
  return false;
}
