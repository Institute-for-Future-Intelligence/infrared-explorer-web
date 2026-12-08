import { useEffect, useMemo, useRef } from 'react';
import useCommonStore from '../../../stores/common';

// The two kinds of sensor a chart's series stand for, each with its own hover channel in the store.
type SensorKind = 'thermometer' | 'profileLine';

const hoveredOf = (kind: SensorKind): string | null => {
  const state = useCommonStore.getState();
  return kind === 'thermometer' ? state.hoveredThermometerId : state.hoveredProfileLineId;
};
// `ring`: which ring of a thermoprotractor (a profile line's own; null = the line as a whole).
const setHovered = (kind: SensorKind, id: string | null, ring: number | null = null) => {
  const state = useCommonStore.getState();
  if (kind === 'thermometer') state.hoverThermometer(id);
  else state.hoverProfileLine(id, ring);
};

// A button held down is a drag across the plot (a fit window, a gradient interval), not a hover. recharts
// hands a handler its own data before the event, so the event is looked for among the arguments.
const buttonHeld = (args: unknown[]) =>
  args.some((a) => typeof a === 'object' && a !== null && Number((a as { buttons?: unknown }).buttons) > 0);

/**
 * Chart → frame: the pointer on a series' curve or point hovers its sensor, through the same store channel
 * the frame's own hover uses — so the sensor lights up on the frame, and its series stands out on every
 * chart while the others fade, exactly as when the sensor itself is hovered. `on(id)` is the pair of
 * handlers for an element that is one sensor's (a curve); `enter` / `leave` are for an element whose
 * handler learns the sensor from its data (a scatter's points, a legend's entries). A curve that is one
 * ring of a thermoprotractor says which (`on(id, ring)`, `enterRing`): that ring alone is then the hover —
 * on the frame, and among the protractor's curves on T(t) and T(θ) (curveEmphasized). The hover is dropped
 * when the chart unmounts with the pointer still on a series.
 */
export function useSeriesHover(kind: SensorKind) {
  // The sensor this chart is hovering, so leaving clears only a hover that is still this chart's.
  const mine = useRef<string | null>(null);
  const hover = useMemo(() => {
    const leave = () => {
      const id = mine.current;
      mine.current = null;
      if (id != null && hoveredOf(kind) === id) setHovered(kind, null);
    };
    const enterRing = (id: string | null | undefined, ring: number | null, ...event: unknown[]) => {
      if (id == null || buttonHeld(event)) return;
      mine.current = id;
      setHovered(kind, id, ring);
    };
    const enter = (id: string | null | undefined, ...event: unknown[]) => enterRing(id, null, ...event);
    const on = (id: string, ring: number | null = null) => ({
      onMouseEnter: (...event: unknown[]) => enterRing(id, ring, ...event),
      onMouseLeave: leave,
    });
    return { enter, enterRing, leave, on };
  }, [kind]);
  useEffect(() => hover.leave, [hover]);
  return hover;
}

// How much wider than its stroke a curve answers the pointer: a few pixels either side of it.
const HIT_PAD = 12;

/**
 * A curve's hit band: a second, invisible <Line> on the same data, wide enough to point at, carrying the
 * hover handlers. It is drawn under the visible curves, which carry the handlers too — so the pointer
 * exactly on a curve hovers that one even where another's band reaches over it. Inert for the legend, the
 * tooltip and its dots.
 */
export const hitCurveProps = (lineWidth: number) => ({
  stroke: 'transparent',
  strokeWidth: lineWidth + HIT_PAD,
  pointerEvents: 'stroke',
  dot: false,
  activeDot: false,
  legendType: 'none' as const,
  tooltipType: 'none' as const,
  isAnimationActive: false,
});

// The ids a chart draws emphasized: the items selected on the frame (any number — Shift / Ctrl / ⌘-click
// builds the selection) plus the one under the pointer. null when there's none, so every series draws at
// full strength; with a set, the series in it are emphasized and the rest fade. The selection keeps its
// highlight after the pointer leaves; hovering previews one more on top of it.
const emphasisSet = (selected: string[], hovered: string | null): Set<string> | null => {
  if (selected.length === 0 && hovered == null) return null;
  const set = new Set(selected);
  if (hovered != null) set.add(hovered);
  return set;
};

/** The thermometers to emphasize on T(t), T(x), T(y) and the colour key: selected on the frame, or hovered
 * on the image / the colour key / a chart's own curve or point (useSeriesHover). */
export function useEmphasizedThermometers(): Set<string> | null {
  const selected = useCommonStore((state) => state.frameSelection.thermometers);
  const hovered = useCommonStore((state) => state.hoveredThermometerId);
  return useMemo(() => emphasisSet(selected, hovered), [selected, hovered]);
}

/** The T(r) lines to emphasize on the profile chart: selected on the frame, or hovered on the image or on
 * the chart's own curve / legend entry (useSeriesHover). */
export function useEmphasizedProfileLines(): Set<string> | null {
  const selected = useCommonStore((state) => state.frameSelection.profileLines);
  const hovered = useCommonStore((state) => state.hoveredProfileLineId);
  return useMemo(() => emphasisSet(selected, hovered), [selected, hovered]);
}

/** The one ring of a thermoprotractor under the pointer — on the frame, or on that ring's curve in a chart. */
export interface HoveredRing {
  id: string;
  ring: number;
}

/** That ring, or null while the pointer is on no line, or on a line as a whole (its body, its label, a
 * thermoruler). For the charts that give a protractor a curve for each ring: T(t) and T(θ). */
export function useHoveredRing(): HoveredRing | null {
  const id = useCommonStore((state) => state.hoveredProfileLineId);
  const ring = useCommonStore((state) => state.hoveredProfileRing);
  return useMemo(() => (id != null && ring != null ? { id, ring } : null), [id, ring]);
}

/**
 * Whether a line's curve is one of those drawn emphasized. `emphasis` holds the lines that are (selected,
 * or hovered); a curve that is ONE ring of a protractor (`ring` given) is narrowed by a hover on one ring
 * of that protractor to that ring's curve — its other rings' curves fade with the rest, selected or not,
 * so a ring can be picked out of a protractor one has just clicked. `ring` null: the curve stands for the
 * whole line.
 */
export const curveEmphasized = (
  emphasis: Set<string> | null,
  hoveredRing: HoveredRing | null,
  lineId: string,
  ring: number | null,
): boolean =>
  !!emphasis?.has(lineId) &&
  (ring == null || hoveredRing == null || hoveredRing.id !== lineId || hoveredRing.ring === ring);
