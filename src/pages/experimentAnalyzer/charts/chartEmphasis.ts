import { useEffect, useMemo, useRef } from 'react';
import useCommonStore from '../../../stores/common';

// The two kinds of sensor a chart's series stand for, each with its own hover channel in the store.
type SensorKind = 'thermometer' | 'profileLine';

const hoveredOf = (kind: SensorKind): string | null => {
  const state = useCommonStore.getState();
  return kind === 'thermometer' ? state.hoveredThermometerId : state.hoveredProfileLineId;
};
const setHovered = (kind: SensorKind, id: string | null) => {
  const state = useCommonStore.getState();
  if (kind === 'thermometer') state.hoverThermometer(id);
  else state.hoverProfileLine(id);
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
 * handler learns the sensor from its data (a scatter's points, a legend's entries). The hover is dropped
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
    const enter = (id: string | null | undefined, ...event: unknown[]) => {
      if (id == null || buttonHeld(event)) return;
      mine.current = id;
      setHovered(kind, id);
    };
    const on = (id: string) => ({
      onMouseEnter: (...event: unknown[]) => enter(id, ...event),
      onMouseLeave: leave,
    });
    return { enter, leave, on };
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
