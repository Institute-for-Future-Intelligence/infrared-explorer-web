// The time axis of a chart drawn against time: T(t), the sensors' strips under it, and dT/dt.
//
// A chart's rows keep their instants in recording seconds (the playhead, a click to seek, a fit's window
// and the CSV all read those); only the ticks and the axis's title are written in the clock the axis
// counts in. That is said here once, so two charts side by side count time the same way.

import { useMemo } from 'react';
import dayjs from 'dayjs';
import useCommonStore from '../../../stores/common';
import { LineplotData } from '../../../types';
import { FPS } from '../../../utils/constants';
import {
  clockAxisLabel,
  clockTickStepSec,
  clockTicksMs,
  elapsedAxisLabel,
  elapsedTicksSec,
  formatClockTick,
  formatTransportTime,
  isTimelapse,
  playerTimeAtCaptureMs,
  TransportClock,
} from '../../../utils/frameTime';

export interface TimeAxis {
  /** Where the ticks stand, in recording seconds. */
  ticks: number[];
  /** A tick as it is written — undefined on an ordinary recording, whose seconds print as they are. */
  tickFormatter?: (t: number) => string;
  /** The axis's title. */
  title: string;
  /** An instant written out on the axis's clock, for a hover readout ("12.4 s", "45:10", "14:15:30"). */
  instant: (t: number) => string | null;
}

/**
 * The time axis of the recording `expId`, from 0 to `maxTime` (recording seconds).
 *
 * An ordinary recording's: evenly spaced, round-numbered ticks in seconds (about nine intervals), as it
 * always was — its one clock counts the same.
 *
 * A time-lapse's counts in the control bar's clock (the store's transportClock; real time until the viewer
 * turns it), resolved as the bar resolves it — a time of day reads as real time on a take whose start is
 * unknown — and writes its ticks as the bar's readout writes them, so a tick and the readout agree to the
 * letter (docs/time-lapse-experiments.md):
 *  · recording — the take's real elapsed time: round steps (15 min, 30 min, 1 h …), `mm:ss` / `h:mm:ss`;
 *  · film — the film's own time (frames at FPS, the take sped up): round film-second steps, `mm:ss`;
 *  · capture — the time of day: ticks at round wall-clock times (14:00, 14:15, …) in the viewer's time
 *    zone, titled with the date, each placed where its instant falls between the two frames around it
 *    (utils/frameTime playerTimeAtCaptureMs): proportionally inside a pause's or a clip cut's gap, where
 *    the drawn line crosses it.
 * Keyed on the sampled range, so a playback frame does not rebuild it.
 */
export function useTimeAxis(expId: string, thermalData: LineplotData, maxTime: number): TimeAxis {
  const transportClock = useCommonStore((state) => state.transportClock);
  const lapse = useCommonStore((state) => {
    const exp = state.experimentMap.get(expId);
    return exp != null && isTimelapse(exp);
  });
  const spf = thermalData.secondPerFrame;
  const clock: TransportClock = !lapse
    ? 'film'
    : transportClock === 'capture' && !thermalData.captureTimeOf
      ? 'recording'
      : transportClock;
  const captureTimeOf = clock === 'capture' ? thermalData.captureTimeOf : undefined;
  return useMemo(() => {
    if (!lapse || !(maxTime > 0)) {
      const raw = maxTime / 9 || 1;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const norm = raw / mag;
      const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
      const ticks: number[] = [];
      for (let t = 0; t <= maxTime + 1e-9; t += step) ticks.push(Number(t.toFixed(2)));
      return { ticks, title: 'Time (Second)', instant: (t: number) => `${Number(t.toFixed(2))} s` };
    }
    // Every tick is a recording second carrying its label.
    const ticks: number[] = [];
    const labels = new Map<number, string>();
    const add = (sec: number, label: string) => {
      const x = Number(sec.toFixed(2));
      if (labels.has(x)) return;
      ticks.push(x);
      labels.set(x, label);
    };
    const tickFormatter = (t: number) => labels.get(t) ?? '';
    if (captureTimeOf) {
      const lastIndex = Math.round(maxTime / spf);
      const startMs = captureTimeOf(0);
      const endMs = captureTimeOf(lastIndex);
      if (startMs != null && endMs != null && endMs > startMs) {
        const stepSec = clockTickStepSec((endMs - startMs) / 1000);
        for (const ms of clockTicksMs(startMs, endMs, stepSec)) {
          const t = playerTimeAtCaptureMs(captureTimeOf, lastIndex, spf, ms);
          if (t != null) add(t, formatClockTick(ms, stepSec));
        }
        const instant = (sec: number) => {
          const ms = captureTimeOf(Math.round(sec / spf));
          return ms != null ? dayjs(ms).format('HH:mm:ss') : null;
        };
        return { ticks, tickFormatter, title: clockAxisLabel(startMs, endMs), instant };
      }
    }
    // Seconds of the axis's clock per recording second: the film runs interval × FPS times as fast.
    const elapsed = clock === 'film' ? 'film' : 'recording';
    const perSec = elapsed === 'film' ? 1 / (spf * FPS) : 1;
    const span = maxTime * perSec;
    for (const t of elapsedTicksSec(span, clockTickStepSec(span))) add(t / perSec, formatTransportTime(t));
    return {
      ticks,
      tickFormatter,
      title: elapsedAxisLabel(elapsed, span),
      instant: (sec: number) => formatTransportTime(sec * perSec),
    };
  }, [lapse, clock, captureTimeOf, maxTime, spf]);
}

/**
 * The sampled frames' instants as a time chart's rows write them, in recording seconds. A camera-timed
 * recording's samples are unevenly spaced: its clock places each one (to the hundredth — its frames are
 * about 0.12 s apart, and two must not round onto one instant).
 */
export const sampleInstants = (data: LineplotData): number[] =>
  data.arrayBuffer.map((_, index) =>
    data.timeOf
      ? Number(data.timeOf(index * data.step).toFixed(2))
      : Number((index * data.step * data.secondPerFrame).toFixed(1)),
  );
