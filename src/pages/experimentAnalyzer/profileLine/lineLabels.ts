// The lines' labels keep clear of the thermometers' and of one another.
//
// A line's label — a thermoruler's beside its middle, turned to lie along it; a thermoprotractor's under
// its centre; a heat flow arrow's under its region — is drawn by its own marker, each its own way. So
// where one stands is not worked out a second time here: it is read off the page. Every label is drawn
// inside a HungLabel (hungLabel.tsx), the layer measures those after each render (settleLineLabels) and
// says how far each stands from its own place, and the HungLabel moves by that much.
//
// The rules are the other labels' (sensors/sensorLabels.ts, thermometers/thermometerLabels.ts; user,
// 2026-12-22: "线的标签也要参与避让"): a label in no one's way stays; one that is steps off, its own
// height at a time, away from what it is the label of — and, where that finds no room, to the other side
// of it; a line drawn earlier keeps its place. A thermoruler's label first slides along its ruler, where
// the ruler is long enough: beside its line is where one looks for it. Who gives way to whom is by kind:
// the thermometers' labels stand first, the lines' keep clear of those, and the sensors' of both (the
// sensors' layer is told where the lines' labels ended up: usePlacedLineLabels).
import { createContext } from 'react';
import { create } from 'zustand';
import { Poly, Pt, apart } from '../instruments/labelGeometry';

/** The line a marker is drawn for: its label says so to the layer without every marker being handed an id. */
export const LineLabelOf = createContext<string | null>(null);

/** A label as the page has it: its box at its own place (corners in order), and what it hangs off. */
export interface Hung {
  id: string;
  quad: Pt[];
  anchor: Pt;
  /** The places it may slide to along what it is the label of, as moves from its own: tried first, in order. */
  slides?: Pt[];
}

// The room kept between two labels, and how many places are tried each way.
const GAP = 3;
const TRIES = 5;

const moved = (quad: readonly Pt[], dx: number, dy: number): Pt[] => quad.map((p) => ({ x: p.x + dx, y: p.y + dy }));
const middle = (quad: readonly Pt[]): Pt => ({
  x: quad.reduce((s, p) => s + p.x, 0) / quad.length,
  y: quad.reduce((s, p) => s + p.y, 0) / quad.length,
});

/**
 * How far each label stands from its own place, in px of the layer (`w` × `h`), in the labels' order —
 * {0, 0} for one that keeps its place — given what stands on the frame already and moves for no line
 * (`inTheWay`).
 */
export function spreadHung(labels: readonly Hung[], inTheWay: readonly Poly[], w: number, h: number): Pt[] {
  const taken: Poly[] = [...inTheWay];
  const free = (quad: Poly) => taken.every((t) => apart(quad, t, GAP));
  const inFrame = (quad: Poly) => quad.every((p) => p.x >= -0.5 && p.y >= -0.5 && p.x <= w + 0.5 && p.y <= h + 0.5);
  const out: (Pt | null)[] = labels.map((label) => {
    if (!free(label.quad)) return null;
    taken.push(label.quad);
    return { x: 0, y: 0 };
  });
  return labels.map((label, i) => {
    if (out[i]) return out[i] as Pt;
    const c = middle(label.quad);
    // Away from what it is the label of — down, for one that stands right on it.
    let ux = c.x - label.anchor.x;
    let uy = c.y - label.anchor.y;
    const far = Math.hypot(ux, uy);
    if (far < 1e-6) {
      ux = 0;
      uy = 1;
    } else {
      ux /= far;
      uy /= far;
    }
    // A step: the label's own reach that way, and the room between two.
    const along = label.quad.map((p) => p.x * ux + p.y * uy);
    const step = Math.max(...along) - Math.min(...along) + GAP;
    // Along its line where it may; then further out, a step at a time; then across to the other side of
    // it, and further out there.
    const tries: Pt[] = [
      ...(label.slides ?? []),
      ...Array.from({ length: TRIES }, (_, n) => ({ x: ux * step * (n + 1), y: uy * step * (n + 1) })),
      ...Array.from({ length: TRIES }, (_, n) => ({
        x: -2 * far * ux - ux * step * n,
        y: -2 * far * uy - uy * step * n,
      })),
    ];
    let shift: Pt = { x: 0, y: 0 };
    for (const to of tries) {
      const quad = moved(label.quad, to.x, to.y);
      if (inFrame(quad) && free(quad)) {
        shift = to;
        break;
      }
    }
    taken.push(moved(label.quad, shift.x, shift.y));
    return shift;
  });
}

interface LineLabels {
  /** How far each line's label is moved, by line id, in its HungLabel's own coordinates. */
  shifts: Record<string, Pt>;
  /** Where the labels stand, in px of the layer. */
  placed: Poly[];
  /** What the two were worked out from: the same again changes nothing. */
  sig: string;
}
const EMPTY: LineLabels = { shifts: {}, placed: [], sig: '' };
const useLineLabels = create<LineLabels>(() => EMPTY);

/** How far this line's label is moved from its own place, in the coordinates it is drawn in. */
export const useLineLabelShift = (id: string | null) => useLineLabels((s) => (id ? s.shifts[id] : undefined));

/** Where the lines' labels stand on the frame, in px of the layer: what the sensors' labels keep clear of. */
export const usePlacedLineLabels = () => useLineLabels((s) => s.placed);

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Read the lines' labels off the layer, spread them, and say the result — after every render of the
 * layer. `svg` null (the layer is gone): no labels.
 */
export function settleLineLabels(svg: SVGSVGElement | null, inTheWay: readonly Poly[], w: number, h: number) {
  const found: (Hung & { toLocal: (d: Pt) => Pt })[] = [];
  for (const g of svg ? Array.from(svg.querySelectorAll<SVGGElement>('g[data-line-label]')) : []) {
    try {
      const box = g.getBBox();
      // (Its own place: the coordinates it is drawn in, without the move it was given.)
      const m = (g.parentNode as SVGGraphicsElement | null)?.getCTM?.();
      const det = m ? m.a * m.d - m.b * m.c : 0;
      if (!m || !det || !(box.width > 0) || !(box.height > 0)) continue;
      const at = (x: number, y: number): Pt => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
      // (A label that lies along its line may slide along it, a label's width at a time, while all of it
      // is still beside the line: `slide` is how far the line runs each way from its middle.)
      const reach = (Number(g.dataset.slide) || 0) - box.width / 2;
      const slides: Pt[] = [];
      for (let s = box.width + GAP; s <= reach; s += box.width + GAP)
        for (const side of [1, -1]) slides.push({ x: m.a * s * side, y: m.b * s * side });
      found.push({
        id: g.dataset.lineLabel ?? '',
        quad: [
          at(box.x, box.y),
          at(box.x + box.width, box.y),
          at(box.x + box.width, box.y + box.height),
          at(box.x, box.y + box.height),
        ],
        anchor: at(Number(g.dataset.ax) || 0, Number(g.dataset.ay) || 0),
        slides,
        toLocal: (d) => ({ x: (m.d * d.x - m.c * d.y) / det, y: (-m.b * d.x + m.a * d.y) / det }),
      });
    } catch {
      // not drawn (a layer that is not shown has no boxes)
    }
  }
  const sig = JSON.stringify([
    found.map((l) => [l.id, l.quad.map((p) => [r1(p.x), r1(p.y)]), r1(l.anchor.x), r1(l.anchor.y)]),
    inTheWay.map((t) => t.map((p) => [r1(p.x), r1(p.y)])),
    w,
    h,
  ]);
  if (sig === useLineLabels.getState().sig) return;
  if (!found.length) {
    useLineLabels.setState({ ...EMPTY, sig });
    return;
  }
  const spread = spreadHung(found, inTheWay, w, h);
  const shifts: Record<string, Pt> = {};
  spread.forEach((d, i) => {
    if (d.x || d.y) shifts[found[i].id] = found[i].toLocal(d);
  });
  useLineLabels.setState({ shifts, placed: found.map((l, i) => moved(l.quad, spread[i].x, spread[i].y)), sig });
}
