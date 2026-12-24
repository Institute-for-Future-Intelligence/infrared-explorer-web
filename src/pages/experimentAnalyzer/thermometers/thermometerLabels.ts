// The thermometers' labels keep clear of one another.
//
// A thermometer's label is the pill under its glyph. Two thermometers standing close — one over a ring and
// one over the ellipse in its hole, say — had their pills one on the other (user, 2026-12-22: "两个sensor
// 标签重叠了怎么解决？"). Now each thermometer on the frame says where its pill would stand and how large it
// is, and a pill that would lie on another's steps down, a pill's height at a time, to the first place
// that is free — or, where the frame ends below it, to over its glyph. The rules are the sensors' labels'
// (sensors/sensorLabels.ts spreadLabels): a pill in no one's way stays, a thermometer put down earlier
// keeps its place, and one that finds no place stays where it was.
//
// The sensors' labels keep clear of the thermometers' in turn (user, the same day: "温度计标签和传感器标签
// 之间也要避让"): the pills take their places first, among themselves, and the sensors' layer is told where
// they stand (usePillBoxes) and lays its labels out around them — a thermometer's label never moves for a
// sensor's. (The lines' labels keep clear of the thermometers' the same way: profileLine/lineLabels.ts.)
//
// Everything here is in px of the frame as it is shown — upright on screen, whichever way the frame is
// turned: a thermometer's glyph and pill are drawn upright (App.css .frame-turn-* .thermometer-component),
// so "down" is down the screen.
import { useMemo } from 'react';
import { create } from 'zustand';
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import type { Box } from '../instruments/labelGeometry';

/** A thermometer's label, as the thermometer itself reports it. */
export interface Pill {
  /** Its place among the frame's thermometers: an earlier one keeps its place. */
  index: number;
  /** Its probe point, in px of the frame as shown. */
  x: number;
  y: number;
  /** The pill's own size. */
  w: number;
  h: number;
  /** The frame as shown. */
  frameW: number;
  frameH: number;
}

// The glyph about the probe point (App.css .thermometer-glyph, 23 × 30px, the bulb 22px down it).
const GLYPH_ABOVE = 22;
const GLYPH_BELOW = 8;
const GLYPH_W = 23;
// The room kept between two pills, and how many places are tried each way.
const GAP = 3;
const TRIES = 6;

/** A probe point of the stored frame (fractions of it) as a point of the frame as shown, `w` × `h` px stored. */
export function shownPoint(fx: number, fy: number, w: number, h: number, turn: PictureRotation) {
  const x = fx * w;
  const y = fy * h;
  if (turn === 90) return { x: h - y, y: x, frameW: h, frameH: w };
  if (turn === 180) return { x: w - x, y: h - y, frameW: w, frameH: h };
  if (turn === 270) return { x: y, y: w - x, frameW: h, frameH: w };
  return { x, y, frameW: w, frameH: h };
}

/** A box of the frame as shown (`frameW` × `frameH`) as a box of the stored frame: shownPoint, undone. */
export function storedBox(box: Box, frameW: number, frameH: number, turn: PictureRotation): Box {
  // (Turned on its side, the stored frame is as wide as the shown one is tall.)
  if (turn === 90) return { x: box.y, y: frameW - box.x - box.w, w: box.h, h: box.w };
  if (turn === 180) return { x: frameW - box.x - box.w, y: frameH - box.y - box.h, w: box.w, h: box.h };
  if (turn === 270) return { x: frameH - box.y - box.h, y: box.x, w: box.h, h: box.w };
  return box;
}

/** Where every pill stands once they have kept clear of one another, in px of the frame as shown. */
export function pillBoxes(pills: Readonly<Record<string, Pill>>): { box: Box; of: Pill }[] {
  const shifts = spreadPills(pills);
  return Object.keys(pills).map((id) => {
    const p = pills[id];
    return { box: { x: p.x - p.w / 2, y: p.y + GLYPH_BELOW + (shifts[id] ?? 0), w: p.w, h: p.h }, of: p };
  });
}

/**
 * How far down each pill stands from its own place (negative: up, over its glyph), by thermometer id —
 * 0 for one that keeps its place, which is every one that is in no other's way.
 */
export function spreadPills(pills: Readonly<Record<string, Pill>>): Record<string, number> {
  const ids = Object.keys(pills).sort((a, b) => pills[a].index - pills[b].index);
  const taken: Box[] = [];
  // A pill's box with its top `top` px under the probe point.
  const boxAt = (p: Pill, top: number): Box => ({ x: p.x - p.w / 2, y: p.y + top, w: p.w, h: p.h });
  const free = (box: Box) =>
    !taken.some(
      (t) =>
        box.x < t.x + t.w + GAP && t.x < box.x + box.w + GAP && box.y < t.y + t.h + GAP && t.y < box.y + box.h + GAP,
    );
  const out: Record<string, number> = {};
  // First every pill that is in the way of none before it takes its own place, so that one that has to
  // move never takes the place a later one was going to have.
  const waiting: string[] = [];
  for (const id of ids) {
    const home = boxAt(pills[id], GLYPH_BELOW);
    if (free(home)) {
      taken.push(home);
      out[id] = 0;
    } else waiting.push(id);
  }
  // Then the rest, each to the first place free of them all: down first, then over its glyph and up.
  for (const id of waiting) {
    const p = pills[id];
    const step = p.h + GAP;
    let place = boxAt(p, GLYPH_BELOW);
    let shift = 0;
    const tops = [
      ...Array.from({ length: TRIES }, (_, n) => GLYPH_BELOW + (n + 1) * step),
      ...Array.from({ length: TRIES }, (_, n) => -GLYPH_ABOVE - GAP - p.h - n * step),
    ];
    for (const top of tops) {
      const box = boxAt(p, top);
      // (Not past the frame's edge: there it has gone as far as that side goes.)
      if (box.y < 0 || box.y + box.h > p.frameH) continue;
      if (free(box)) {
        place = box;
        shift = top - GLYPH_BELOW;
        break;
      }
    }
    taken.push(place);
    out[id] = shift;
  }
  return out;
}

const usePills = create<{ pills: Record<string, Pill> }>(() => ({ pills: {} }));

const same = (a: Pill | undefined, b: Pill) =>
  !!a &&
  a.index === b.index &&
  a.x === b.x &&
  a.y === b.y &&
  a.w === b.w &&
  a.h === b.h &&
  a.frameW === b.frameW &&
  a.frameH === b.frameH;

/** A thermometer on the frame says where its pill is and how large — or, with null, that it is gone. */
export function reportPill(id: string, pill: Pill | null) {
  const { pills } = usePills.getState();
  if (pill) {
    if (!same(pills[id], pill)) usePills.setState({ pills: { ...pills, [id]: pill } });
  } else if (id in pills) {
    const rest = { ...pills };
    delete rest[id];
    usePills.setState({ pills: rest });
  }
}

/**
 * The thermometers as they stand on the frame — each one's label and its glyph — in px of the stored
 * frame turned `turn`, the sensors' layer's own px: what its labels keep clear of.
 */
export function usePillBoxes(turn: PictureRotation): Box[] {
  const pills = usePills((s) => s.pills);
  return useMemo(
    () =>
      pillBoxes(pills).flatMap(({ box, of }) =>
        [box, { x: of.x - GLYPH_W / 2, y: of.y - GLYPH_ABOVE, w: GLYPH_W, h: GLYPH_ABOVE + GLYPH_BELOW }].map((b) =>
          storedBox(b, of.frameW, of.frameH, turn),
        ),
      ),
    [pills, turn],
  );
}

// (One spread for every thermometer that asks about the same set of pills.)
let spreadOf: Record<string, Pill> | null = null;
let spread: Record<string, number> = {};

/** How far down from its own place this thermometer's pill stands, px. */
export const usePillShift = (id: string) =>
  usePills((s) => {
    if (spreadOf !== s.pills) {
      spreadOf = s.pills;
      spread = spreadPills(s.pills);
    }
    return spread[id] ?? 0;
  });
