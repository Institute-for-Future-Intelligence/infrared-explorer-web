// The sensors' labels on the frame: how large one is, where it stands, and how several keep clear of one
// another. What a label says is sensorReadings.ts labelReading; drawing it is sensorMarker.tsx.
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import { SENSOR_SPECS, VirtualSensor, ringRadii } from '../../../measure/core/virtualSensors';
import { FONT_FAMILY, textWidth } from '../profileLine/rulerStyle';
import { Box, Poly, apart, boxPoly } from '../instruments/labelGeometry';

export const FONT_PX = 12;
const NAME_FONT = `600 ${FONT_PX}px ${FONT_FAMILY}`;
const TEXT_FONT = `${FONT_PX}px ${FONT_FAMILY}`;
export const PILL_H = 20;
export const PILL_PAD = 7;

interface Pt {
  x: number;
  y: number;
}
const add = (a: Pt, ux: number, uy: number, d: number): Pt => ({ x: a.x + ux * d, y: a.y + uy * d });

/** A label on the layer: its middle and its width (its height is every label's), and how its text is laid in it. */
export interface LabelPlace {
  lx: number;
  ly: number;
  pillW: number;
  nameW: number;
  nameGap: number;
  /** The middle of what it is the label of: the side a label gives way to is the one away from it. */
  of: Pt;
}

/**
 * Where a sensor's label stands when nothing is in its way, in the layer's px (a layer `w` × `h`): clear of
 * what the sensor draws — over a ring or a region, beside a line on its upper side — and inside the frame.
 */
export function sensorLabelPlace(
  sensor: VirtualSensor,
  name: string,
  readout: string,
  w: number,
  h: number,
): LabelPlace {
  const geometry = SENSOR_SPECS[sensor.kind].geometry;
  const a = { x: sensor.x1 * w, y: sensor.y1 * h };
  const b = { x: sensor.x2 * w, y: sensor.y2 * h };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  // To the left of A→B as seen on screen (y runs down).
  const nx = len > 1e-6 ? (b.y - a.y) / len : 0;
  const ny = len > 1e-6 ? -(b.x - a.x) / len : -1;
  const nameW = textWidth(name, NAME_FONT);
  const readW = readout ? textWidth(readout, TEXT_FONT) : 0;
  // (The length scale has no name: its label is its length alone.)
  const nameGap = name && readout ? 6 : 0;
  const pillW = PILL_PAD * 2 + nameW + nameGap + readW;
  let anchor: Pt;
  if (geometry === 'ring') anchor = { x: a.x, y: a.y - ringRadii(sensor, w, h).ry - 18 };
  else if (geometry === 'box') {
    const top = Math.min(a.y, b.y);
    const bh = Math.abs(b.y - a.y);
    anchor = { x: (a.x + b.x) / 2, y: top - 15 < PILL_H / 2 + 2 ? top + bh + 15 : top - 15 };
  } else if (geometry === 'point') anchor = { x: a.x, y: a.y - 26 };
  else {
    const up = ny < -1e-6 || (Math.abs(ny) <= 1e-6 && nx > 0) ? 1 : -1;
    const off = 13 + Math.abs(nx) * (pillW / 2) + Math.abs(ny) * (PILL_H / 2);
    anchor = add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, nx * up, ny * up, off);
  }
  const of = geometry === 'ring' || geometry === 'point' ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { ...inFrame(anchor.x, anchor.y, pillW, w, h), pillW, nameW, nameGap, of };
}

// A label's middle, held inside the frame.
const inFrame = (x: number, y: number, pillW: number, w: number, h: number) => ({
  lx: Math.min(Math.max(x, pillW / 2 + 2), Math.max(pillW / 2 + 2, w - pillW / 2 - 2)),
  ly: Math.min(Math.max(y, PILL_H / 2 + 2), Math.max(PILL_H / 2 + 2, h - PILL_H / 2 - 2)),
});

/** A label's box in the layer's own px: turned about its middle where the frame is shown on its side. */
export const labelBox = ({ lx, ly, pillW }: Pick<LabelPlace, 'lx' | 'ly' | 'pillW'>, turn: PictureRotation) =>
  turn === 90 || turn === 270
    ? { x: lx - PILL_H / 2, y: ly - pillW / 2, w: PILL_H, h: pillW }
    : { x: lx - pillW / 2, y: ly - PILL_H / 2, w: pillW, h: PILL_H };

// The room kept between two labels.
const LABEL_GAP = 3;
// How many places are tried, one label's height apart, to each side of a label's own.
const LABEL_TRIES = 6;

/**
 * The labels, each moved clear of the ones before it (user, 2026-12-21: "sensors的标签不应该重叠" — two
 * sensors on one region had their labels one on the other). A label in the way of none stays where it
 * is; one that is steps off, a label's height at a time, across its own short side, to the first place
 * that is free and in the frame — away from its sensor first, as far as it takes (so the labels of several
 * sensors on one region stand one over the other outside it), and only then back over it. The order given
 * is the order of the right to a place: the layer gives the sensors' own, so a label does not move for
 * one put down after it, and none moves that is in no one's way. Where no place is free it stays (a frame
 * full of labels).
 *
 * `inTheWay`: what stands on the frame already and moves for no sensor's label, in px of the layer — the
 * thermometers' labels (thermometers/thermometerLabels.ts), upright boxes, and the lines'
 * (profileLine/lineLabels.ts), which may lie any way: shapes by their corners. A label keeps clear of
 * those as of a label before it.
 */
export function spreadLabels(
  places: readonly LabelPlace[],
  turn: PictureRotation,
  w: number,
  h: number,
  inTheWay: readonly (Box | Poly)[] = [],
): LabelPlace[] {
  const sideways = turn === 90 || turn === 270;
  const taken: Box[] = [];
  const fixed: Poly[] = inTheWay.map((t) => ('w' in t ? boxPoly(t) : t));
  const free = (place: LabelPlace) => {
    const box = labelBox(place, turn);
    if (
      taken.some(
        (t) =>
          box.x < t.x + t.w + LABEL_GAP &&
          t.x < box.x + box.w + LABEL_GAP &&
          box.y < t.y + t.h + LABEL_GAP &&
          t.y < box.y + box.h + LABEL_GAP,
      )
    )
      return false;
    const shape = boxPoly(box);
    return fixed.every((t) => apart(shape, t, LABEL_GAP));
  };
  // First every label that is in the way of none before it takes its own place — so one that has to move
  // never takes the place a later label was going to have, and sends that one off in turn.
  const out: (LabelPlace | null)[] = places.map((own) => {
    if (!free(own)) return null;
    taken.push(labelBox(own, turn));
    return own;
  });
  // Then the rest, each to the first place free of them all.
  return places.map((own, i) => {
    if (out[i]) return out[i] as LabelPlace;
    let place = own;
    const step = PILL_H + LABEL_GAP;
    const away = (sideways ? own.lx - own.of.x : own.ly - own.of.y) < 0 ? -1 : 1;
    search: for (const side of [away, -away]) {
      for (let n = 1; n <= LABEL_TRIES; n++) {
        const to = (sideways ? own.lx : own.ly) + side * n * step;
        const moved = {
          ...own,
          ...(sideways ? inFrame(to, own.ly, own.pillW, w, h) : inFrame(own.lx, to, own.pillW, w, h)),
        };
        // (Held at the frame's edge it has gone as far as this side goes.)
        if ((sideways ? moved.lx : moved.ly) !== to) break;
        if (free(moved)) {
          place = moved;
          break search;
        }
      }
    }
    taken.push(labelBox(place, turn));
    return place;
  });
}
