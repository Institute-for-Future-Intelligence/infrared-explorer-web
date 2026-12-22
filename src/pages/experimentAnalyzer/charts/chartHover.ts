// The instant the pointer is at on a chart against time, for all of them (since 2026-12-21).
//
// T(t), dT/dt and every reading's chart count in one time and sample the same frames, so the place the
// pointer is at on one is a place on each: they all draw the line there, with what each curve reads at it
// (user: "鼠标在一个图表上滑动时，应该所有图表都画出对应的时间线"). Until then each chart kept the row under the
// pointer to itself. It is the page's alone — not kept, not in Ctrl+Z — and so a store of its own.
import { useCallback, useEffect, useId } from 'react';
import { create } from 'zustand';

interface ChartHover {
  /** Seconds into the recording, as the charts' rows count them; null while the pointer is on none. */
  time: number | null;
  /** The chart the pointer is on: the only one that may say it has left. */
  source: string | null;
}

const useChartHover = create<ChartHover>(() => ({ time: null, source: null }));
const NOWHERE: ChartHover = { time: null, source: null };

/**
 * The instant pointed at on any chart against time, and this chart's say in it: a time while the pointer
 * is on it, null when it leaves. A chart taken away with the pointer still on it lets go as well.
 */
export function useChartHoverTime(): [number | null, (time: number | null) => void] {
  const id = useId();
  const time = useChartHover((s) => s.time);
  const point = useCallback(
    (to: number | null) => {
      const now = useChartHover.getState();
      if (to == null) {
        if (now.source === id) useChartHover.setState(NOWHERE);
      } else if (now.time !== to || now.source !== id) useChartHover.setState({ time: to, source: id });
    },
    [id],
  );
  useEffect(() => () => point(null), [point]);
  return [time, point];
}

/** The row of a chart nearest an instant (the charts sample the same frames: the row AT it), or none. */
export function rowAtTime<R extends { time: number }>(
  rows: readonly R[] | null | undefined,
  time: number | null,
): R | null {
  if (time == null || !rows?.length) return null;
  let best = rows[0];
  for (const row of rows) if (Math.abs(row.time - time) < Math.abs(best.time - time)) best = row;
  return best;
}
