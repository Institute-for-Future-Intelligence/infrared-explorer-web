/**
 * One time base for a recording's frames (docs/time-lapse-experiments.md).
 *
 * An ordinary recording is a 5 fps tick grid (constants FPS): player index i sits at i / FPS seconds. A
 * TIME-LAPSE recording (doc `timelapse.intervalSec` > 0) took one frame every intervalSec seconds of
 * recording time, so index i sits at i × intervalSec seconds — minutes or hours apart, not fifths of a
 * second — while PLAYBACK still paces at FPS (a sped-up film). Every surface that turns a frame index
 * into a RECORDING time (key moments, the T(t) axis, annotation windows, the report's figure instants,
 * the capture-time overlay) reads it from here. The transport clock opens on that recording time too —
 * a time-lapse's real elapsed time — and on a time-lapse the viewer can switch it (TransportClock,
 * below) to the frames' time of day or to the film's own time (frames at FPS, on which a long take
 * scrubs like any other clip). FPS itself is kept only where it means pacing or that film clock (the
 * play tick, the preload distance, the 3D surface's frame rate, the control bar).
 *
 * On the doc `duration` is always seconds of recording time and `frameCount` always the number of frames:
 * when both are present neither is derived from the other.
 *
 * A CAMERA-TIMED recording (doc `timing: 'camera'`; docs/time-lapse-experiments.md "Camera-timed
 * recordings") is neither grid: it keeps every frame the camera delivered, about 8.3 a second and
 * unevenly spaced, and each frame's time is its own (utils/frameIndex.ts, read from the recording's
 * frame-index.bin). For such a take `secondsPerFrame` is only the MEAN gap; a frame's time, the frame at a
 * time and the pace of playback are a PlayerClock's to say (playerClock, at the end of this file), which
 * every surface that used to multiply an index by a constant now asks. Its playback runs in real time.
 */
import dayjs from 'dayjs';
import { FPS } from './constants';

/** One pause of a time-lapse take, real seconds since its `startedAt` (`startSec < endSec`), as the doc lists it. */
export interface TimelapsePause {
  startSec: number;
  endSec: number;
}

/** The doc fields the time base is read from (an Experiment, an ExperimentDoc or a card row). */
export interface FrameTimeSource {
  duration?: number;
  frameCount?: number;
  timelapse?: { intervalSec: number; pausedSec?: number; pauses?: TimelapsePause[] } | null;
  /** Epoch ms the take started; a time-lapse's capture-time clock counts from it. */
  startedAt?: number;
  /** 'camera' = a camera-timed recording (see the note at the top). Absent on every other. */
  timing?: 'camera' | null;
  /** A camera-timed take's MEAN frame rate, frames a second — its pace until its frame times are read. */
  fps?: number;
}

/** Whether the frames are a time-lapse (a positive interval on the doc). */
export const isTimelapse = (exp: FrameTimeSource): boolean => {
  const s = exp.timelapse?.intervalSec;
  return typeof s === 'number' && Number.isFinite(s) && s > 0;
};

/** Whether the frames are camera-timed (the doc's marker; a time-lapse never is). */
export const isCameraTimed = (exp: FrameTimeSource): boolean => exp.timing === 'camera' && !isTimelapse(exp);

/**
 * The MEAN seconds between two frames of a camera-timed take: from its capture times when they are given
 * (`captureMs`, the frame index's list), else the doc's `fps`, else its duration over its frame count,
 * else the 5 fps grid.
 */
export const cameraMeanGapSec = (exp: FrameTimeSource, captureMs?: ArrayLike<number> | null): number => {
  const n = captureMs?.length ?? 0;
  if (captureMs && n > 1) {
    const covered = captureMs[n - 1] - captureMs[0];
    if (Number.isFinite(covered) && covered > 0) return covered / (n - 1) / 1000;
  }
  if (typeof exp.fps === 'number' && Number.isFinite(exp.fps) && exp.fps > 0) return 1 / exp.fps;
  const frames = exp.frameCount;
  const d = exp.duration;
  if (typeof frames === 'number' && frames >= 1 && typeof d === 'number' && Number.isFinite(d) && d > 0) {
    return d / frames;
  }
  return 1 / FPS;
};

/**
 * Seconds of recording time between two consecutive frames: a time-lapse's interval, a camera-timed
 * take's MEAN gap (its frames are unevenly spaced — a frame's own time is a PlayerClock's to say), else
 * 1 / FPS.
 */
export const secondsPerFrame = (exp: FrameTimeSource, captureMs?: ArrayLike<number> | null): number =>
  isTimelapse(exp) ? exp.timelapse!.intervalSec : isCameraTimed(exp) ? cameraMeanGapSec(exp, captureMs) : 1 / FPS;

/**
 * The last player index of the whole (untrimmed) recording: frameCount − 1 when the doc carries a frame
 * count, else the 5 fps derivation round(duration × FPS) − 1. Never below 0. (A trimmed clip's own last
 * index comes from its segments — see useMappingIndex.)
 */
export const lastFrameIndexOf = (exp: FrameTimeSource): number => {
  const n = exp.frameCount;
  if (typeof n === 'number' && Number.isFinite(n) && n >= 1) return Math.floor(n) - 1;
  const d = typeof exp.duration === 'number' && Number.isFinite(exp.duration) ? exp.duration : 0;
  return Math.max(0, Math.round(d * FPS) - 1);
};

/**
 * The length an experiment is LISTED with — a card's corner readout, the Related row, what the assistant
 * is told — in seconds of recording time. An untrimmed take's is its doc's `duration`. A trimmed clip's
 * doc keeps its PARENT's `duration` and `frameCount` (its segments are recording-frame indices, read
 * against the untrimmed take; services/experiments.ts timelapseFields), so a clip's own length is counted
 * from the frames its segments kept (both ends included), the way a doc's duration is defined: a
 * time-lapse's span, (frames − 1) × intervalSec and at least 1; otherwise frames × the seconds per frame
 * (a camera-timed take's mean gap — an estimate of what its player reads from the frames' own times).
 */
export const listedDurationSec = (
  exp: FrameTimeSource & { segments?: { start: number; end: number }[] | null },
): number | undefined => {
  let frames = 0;
  for (const s of Array.isArray(exp.segments) ? exp.segments : []) {
    if (s && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end >= s.start) frames += s.end - s.start + 1;
  }
  if (frames <= 0) return exp.duration;
  if (isTimelapse(exp)) return Math.max(1, Math.round((frames - 1) * exp.timelapse!.intervalSec));
  return frames * secondsPerFrame(exp);
};

/**
 * Recording time (seconds) of a player index on the take's GRID. Unrounded — callers round as they
 * display or store it. (A camera-timed take has no grid: this is then its mean-rate estimate, and its
 * real times are playerClock's.)
 */
export const frameTimeSec = (exp: FrameTimeSource, playerIndex: number): number => playerIndex * secondsPerFrame(exp);

/**
 * How much wall-clock time the take's pauses add to a frame at `recordingSec` of recording time (its grid
 * slot): the lengths of every pause that began before that slot. The doc logs pauses in REAL seconds since
 * the start, and pause i began at recording time `startSec_i − (lengths of the pauses before it)`; a frame
 * whose slot is at or before that instant was taken before the pause, one after it waited the pause out.
 * 0 without a log. Mirrors the app's `frameTime.pausedBeforeMs`.
 */
export const pausedBeforeSec = (pauses: TimelapsePause[] | null | undefined, recordingSec: number): number => {
  if (!pauses || pauses.length === 0) return 0;
  let added = 0;
  for (const p of pauses) {
    const length = p.endSec - p.startSec;
    if (!(length > 0)) continue;
    if (p.startSec - added >= recordingSec) break;
    added += length;
  }
  return added;
};

/**
 * Whether the capture-time clock can be trusted to the frame: a take that was never paused, or one whose doc
 * lists its pauses (`timelapse.pauses`, uploads since 2026-11). A paused take with only `pausedSec` (older
 * uploads) is approximate — a frame after a pause was really taken up to pausedSec later than the grid says.
 */
export const captureTimeIsExact = (exp: FrameTimeSource): boolean =>
  !((exp.timelapse?.pausedSec ?? 0) > 0) || (exp.timelapse?.pauses?.length ?? 0) > 0;

/**
 * Epoch ms when recording frame `recordingFrame` (1-based) of a time-lapse was taken: the take's start plus
 * the frame's recording time plus the pauses that preceded it. Null for an ordinary recording or a doc with
 * no `startedAt`. The capture-time overlay reads this.
 */
export const frameCaptureTimeMs = (exp: FrameTimeSource, recordingFrame: number): number | null => {
  if (!isTimelapse(exp) || typeof exp.startedAt !== 'number' || !Number.isFinite(exp.startedAt)) return null;
  const recordingSec = Math.max(0, recordingFrame - 1) * secondsPerFrame(exp);
  return exp.startedAt + (recordingSec + pausedBeforeSec(exp.timelapse?.pauses, recordingSec)) * 1000;
};

/** "1 s", "30 s", "1 min", "2.5 min", "1 h" — how a time-lapse interval is written. '' when invalid. */
export const formatIntervalSec = (sec: number): string => {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const trim = (v: number) => String(Number(v.toFixed(2)));
  if (sec < 60) return `${trim(sec)} s`;
  if (sec < 3600) return `${trim(sec / 60)} min`;
  return `${trim(sec / 3600)} h`;
};

/**
 * How many times faster than real time a time-lapse plays: its interval times the playback rate
 * (one frame a minute at 5 fps → 300). 0 for an ordinary recording. Scientific viewers state this
 * beside the clock, so the film's speed is never a guess.
 */
export const playbackSpeedFactor = (exp: FrameTimeSource): number =>
  isTimelapse(exp) ? secondsPerFrame(exp) * FPS : 0;

/** `300×` / `12.5×` — the factor with at most one decimal. */
export const formatSpeedFactor = (factor: number): string => {
  const r = Math.round(Math.max(0, factor) * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r}×`;
};

/**
 * The film's clock at a player index, to the tenth of a second: `0:09.8`, `1:02:05.0`. The transport
 * clock's own time base (frames at FPS, a time-lapse included — see the note at the top), but finer
 * than its whole seconds, so the frames of one second read apart: the digital twin's frame picker names
 * the frames the owner picked by it.
 */
export const formatFilmTime = (playerIndex: number): string => formatTenths(Math.max(0, playerIndex) / FPS);

/**
 * The same label for a RECORDING frame (1-based) of any take, on the clock its player counts in: an
 * evenly-paced recording's film time (formatFilmTime), a camera-timed take's real time since its first
 * frame — from its capture times when they are given (`captureMs`, the frame index's list), else its
 * mean rate.
 */
export const formatFrameClock = (
  exp: FrameTimeSource,
  recordingFrame: number,
  captureMs?: ArrayLike<number> | null,
): string => {
  const i = Math.max(0, Math.floor(recordingFrame) - 1);
  if (!isCameraTimed(exp)) return formatFilmTime(i);
  if (captureMs && captureMs.length > 1) {
    return formatTenths(Math.max(0, captureMs[Math.min(i, captureMs.length - 1)] - captureMs[0]) / 1000);
  }
  return formatTenths(i * cameraMeanGapSec(exp));
};

/** `0:09.8` / `1:02:05.0` for a number of seconds. */
const formatTenths = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = Math.floor((tenths % 600) / 10);
  const rest = `${String(s).padStart(2, '0')}.${tenths % 10}`;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
};

/**
 * What the control bar's readout, scrub preview and slider tooltips count in. 'recording' is the take's
 * real elapsed time (a time-lapse's frames an interval apart; the clock it opens on); 'capture', when the
 * take's start is known, the frame's time of day; 'film' the video's own time (frames at FPS — the one
 * clock an ordinary recording has, its film time being its real time). The T(t) chart's axis counts in
 * the same clock (elapsedTicksSec and clockTicksMs, below). The choice is the viewer's for the recording
 * that is open (the store's transportClock) and is not kept: every recording opens on real time.
 */
export type TransportClock = 'film' | 'recording' | 'capture';

/** The clock a click on the readout turns to: recording → (capture →) film → recording. */
export const nextTransportClock = (clock: TransportClock, captureAvailable: boolean): TransportClock =>
  clock === 'film' ? 'recording' : clock === 'recording' && captureAvailable ? 'capture' : 'film';

/**
 * A duration for the transport clock: `mm:ss`, with an hours field in front once it reaches an hour
 * (`04:48`, `1:02:05`, `24:00:00`). Whole seconds — the slider never shows finer.
 */
export const formatTransportTime = (seconds: number): string => {
  const total = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return h > 0 ? `${h}:${mmss}` : mmss;
};

/**
 * The transport clock's `mm:ss` to the tenth of a second (`00:12.4`, `1:02:05.0`): a frame's own instant,
 * where the readout's whole seconds would give the five frames of one second the same name.
 */
export const formatTransportTenths = (seconds: number): string => {
  const tenths = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 10);
  return `${formatTransportTime(Math.floor(tenths / 10))}.${tenths % 10}`;
};

/**
 * Which instant a per-frame chart (T(x), T(r), N(T) …) is drawn from, on the clock the control bar counts
 * in, so the chart and the readout name the frame alike: `t = 00:12.4` on an ordinary or camera-timed
 * recording (`timeOf`, the player's clock, to the tenth); on a time-lapse the bar's chosen clock —
 * `t = 1:02:05` real elapsed time (whole seconds, as the readout), `Film 00:12.4`, or the time of day the
 * frame was taken, `Taken 14:32:05` (a 'capture' on a take without a start reads as real time).
 */
export const frameInstantLabel = (
  playerIndex: number,
  timeOf: (playerIndex: number) => number,
  lapse?: { clock: TransportClock; captureTimeOf?: (playerIndex: number) => number | null },
): string => {
  if (!lapse) return `t = ${formatTransportTenths(timeOf(playerIndex))}`;
  if (lapse.clock === 'film') return `Film ${formatTransportTenths(playerIndex / FPS)}`;
  if (lapse.clock === 'capture') {
    const ms = lapse.captureTimeOf?.(playerIndex);
    if (ms != null) return `Taken ${dayjs(ms).format('HH:mm:ss')}`;
  }
  return `t = ${formatTransportTime(timeOf(playerIndex))}`;
};

// ---- The elapsed-time axis ----
// The T(t) chart's x-axis on a time-lapse's real and film clocks: ticks at round elapsed times from 0,
// clockTickStepSec apart (a clock's round steps: 15 s, 1 min, 30 min, 1 h …), each written as the control
// bar's readout writes it (formatTransportTime), so a tick and the readout agree to the letter. An
// ordinary recording keeps its plain seconds axis — its one clock counts the same.

/** The round elapsed times (seconds, from 0 to `spanSec`) `stepSec` apart. Empty for a bad step or span. */
export const elapsedTicksSec = (spanSec: number, stepSec: number): number[] => {
  const out: number[] = [];
  if (!(stepSec > 0) || !Number.isFinite(spanSec)) return out;
  for (let t = 0; t <= spanSec + 1e-9 && out.length < 2000; t += stepSec) out.push(t);
  return out;
};

/**
 * The elapsed axis's title: `Elapsed time (mm:ss)` on the real clock, `Film time (mm:ss)` on the film's,
 * with `h:mm:ss` once the span reaches an hour (when the readout gains its hours field).
 */
export const elapsedAxisLabel = (clock: 'film' | 'recording', spanSec: number): string =>
  `${clock === 'film' ? 'Film time' : 'Elapsed time'} (${spanSec >= 3600 ? 'h:mm:ss' : 'mm:ss'})`;

// ---- The time-of-day axis ----
// The T(t) chart's x-axis on a time-lapse whose transport clock is the time of day: ticks at round
// wall-clock times (14:00, 14:15, …) in the viewer's time zone, while the chart's rows keep recording
// seconds. Pure; the chart places each tick with playerTimeAtCaptureMs.

/** The steps a clock axis may tick in, seconds: whole seconds and minutes up to a day. */
const CLOCK_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

/**
 * The round clock step (seconds) that ticks a span of `spanSec` about `intervals` times: the smallest
 * listed step that gives that many ticks or fewer (95 min → 15 min, 24 h → 3 h).
 */
export const clockTickStepSec = (spanSec: number, intervals = 8): number => {
  const raw = Math.max(0, Number.isFinite(spanSec) ? spanSec : 0) / Math.max(1, intervals);
  return CLOCK_STEPS_SEC.find((s) => s >= raw) ?? CLOCK_STEPS_SEC[CLOCK_STEPS_SEC.length - 1];
};

/**
 * Epoch ms of the round clock times `stepSec` apart within [startMs, endMs]. Each day's ticks count from
 * its own local midnight, so they read 14:00, 14:15 … in the viewer's time zone and a take that runs
 * across a daylight-saving change stays on the hour after it. Capped so a bad step can't flood the chart.
 */
export const clockTicksMs = (startMs: number, endMs: number, stepSec: number): number[] => {
  const out: number[] = [];
  if (!(stepSec > 0) || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return out;
  const stepMs = stepSec * 1000;
  let day = dayjs(startMs).startOf('day');
  while (day.valueOf() <= endMs && out.length < 2000) {
    const dayStart = day.valueOf();
    const nextDay = day.add(1, 'day').valueOf();
    if (!(nextDay > dayStart)) break;
    for (let t = dayStart; t < nextDay && t <= endMs && out.length < 2000; t += stepMs) {
      if (t >= startMs) out.push(t);
    }
    day = dayjs(nextDay);
  }
  return out;
};

/** A clock tick's label: `14:15`, or `14:15:30` when the ticks are under a minute apart. */
export const formatClockTick = (ms: number, stepSec: number): string =>
  dayjs(ms).format(stepSec < 60 ? 'HH:mm:ss' : 'HH:mm');

/**
 * The clock axis's title: `Time of day (Sep 28, 2026)`, both dates when the take crosses midnight
 * (`Time of day (Sep 28 – 29, 2026)`).
 */
export const clockAxisLabel = (startMs: number, endMs: number): string => {
  const a = dayjs(startMs);
  const b = dayjs(endMs);
  if (a.isSame(b, 'day')) return `Time of day (${a.format('MMM D, YYYY')})`;
  if (a.isSame(b, 'month')) return `Time of day (${a.format('MMM D')} – ${b.format('D, YYYY')})`;
  if (a.isSame(b, 'year')) return `Time of day (${a.format('MMM D')} – ${b.format('MMM D, YYYY')})`;
  return `Time of day (${a.format('MMM D, YYYY')} – ${b.format('MMM D, YYYY')})`;
};

/**
 * Where an instant falls on a chart whose x is player time (index × secondsPerFrame): the index taken at
 * that time, with a fraction of the way to the next frame when it falls between two — so a round clock
 * time sits proportionally inside a pause's or a clip cut's gap, where the drawn line crosses it.
 * `captureTimeOf` must not decrease with the index (the frames are in order). Null before the first
 * frame's time, after the last's, or when a time is unknown.
 */
export const playerTimeAtCaptureMs = (
  captureTimeOf: (playerIndex: number) => number | null,
  lastIndex: number,
  secondsPerFrame: number,
  ms: number,
): number | null => {
  if (!(lastIndex >= 0) || !(secondsPerFrame > 0) || !Number.isFinite(ms)) return null;
  const first = captureTimeOf(0);
  const last = captureTimeOf(lastIndex);
  if (first == null || last == null || ms < first || ms > last) return null;
  // The last index taken at or before `ms` (lo) and the first after it (hi).
  let lo = 0;
  let hi = lastIndex;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const t = captureTimeOf(mid);
    if (t == null) return null;
    if (t <= ms) lo = mid;
    else hi = mid;
  }
  const tLo = captureTimeOf(lo);
  const tHi = captureTimeOf(hi);
  if (tLo == null || tHi == null) return null;
  const frac = tHi > tLo ? (ms - tLo) / (tHi - tLo) : 0;
  return (lo + Math.min(1, Math.max(0, frac))) * secondsPerFrame;
};

// ---- The player's clock ----
// One object that answers "when is this player index" and "which index is at this time" for the take a
// player has open — whatever its kind and however it was trimmed. An ordinary recording and a time-lapse
// are grids, so their clock is the old arithmetic (index × secondsPerFrame) to the digit. A camera-timed
// take's is built from its frames' own capture times.

export interface PlayerClock {
  /** False when the frames are unevenly spaced (a camera-timed take whose frame times were read). */
  readonly uniform: boolean;
  /** Seconds per player index: the grid's step, or an uneven take's mean gap. */
  readonly secondsPerFrame: number;
  /** Recording seconds at a player index (a fraction falls between its two frames). */
  timeOf(playerIndex: number): number;
  /** The player index nearest to a recording time, within 0..lastFrameIndex. */
  indexAt(seconds: number): number;
  /**
   * How long playback at 1× holds a player index before the next, ms. A grid take paces at FPS (a
   * time-lapse is a sped-up film); a camera-timed take runs in real time, each frame for its own gap.
   */
  holdMs(playerIndex: number): number;
}

/**
 * The clock of a (possibly trimmed) take. `getRecordingIndex` maps a player index to its recording frame
 * (1-based; useMappingIndex), `captureMs` is the camera-timed take's frame index (utils/frameIndex.ts
 * `captureMs`), absent for every other take and until it has been read.
 *
 * A camera-timed take, read: recording frame n stays up from its own capture time to the next frame's —
 * its SLOT (the take's last frame, having no next, gets the mean gap). A player index's time is the sum of
 * the slots of the frames before it. Untrimmed, that is exactly the frame's capture time since frame 1.
 * Trimmed, a cut collapses as it does on every other clip (the frames either side of it sit one slot
 * apart) while each kept frame keeps the length it had in the take, so the clip plays, and reads, as the
 * kept stretches run end to end in real time.
 *
 * A camera-timed take whose times could not be read is a grid at its mean rate (doc `fps`).
 */
export const playerClock = (
  exp: FrameTimeSource,
  lastFrameIndex: number,
  getRecordingIndex: (playerIndex: number) => number,
  captureMs?: ArrayLike<number> | null,
): PlayerClock => {
  const last = Math.max(0, Math.floor(Number.isFinite(lastFrameIndex) ? lastFrameIndex : 0));
  const camera = isCameraTimed(exp);
  const spf = secondsPerFrame(exp, camera ? captureMs : null);
  if (!camera || !captureMs || captureMs.length < 2) {
    // Real time for a camera-timed take without its index (its mean gap); the film's pace for a grid.
    const hold = camera ? spf * 1000 : 1000 / FPS;
    return {
      uniform: true,
      secondsPerFrame: spf,
      timeOf: (i) => i * spf,
      indexAt: (sec) => Math.max(0, Math.min(last, Math.round((Number.isFinite(sec) ? sec : 0) / spf))),
      holdMs: () => hold,
    };
  }
  const frames = captureMs.length;
  /** Seconds recording frame n (1-based) stays up. */
  const slot = (n: number): number => {
    if (n >= 1 && n < frames) {
      const d = captureMs[n] - captureMs[n - 1];
      if (Number.isFinite(d) && d >= 0) return d / 1000;
    }
    return spf;
  };
  const times = new Float64Array(last + 1);
  for (let i = 1; i <= last; i++) times[i] = times[i - 1] + slot(getRecordingIndex(i - 1));
  const lastSlot = slot(getRecordingIndex(last));
  const timeOf = (i: number): number => {
    if (!(i > 0)) return 0;
    // Past the end (the tick that follows the last frame): the last frame's own slot, then the mean.
    if (i >= last) return times[last] + (i > last ? lastSlot + (i - last - 1) * spf : 0);
    const lo = Math.floor(i);
    return times[lo] + (times[lo + 1] - times[lo]) * (i - lo);
  };
  const indexAt = (sec: number): number => {
    const s = Number.isFinite(sec) ? sec : 0;
    if (s <= 0) return 0;
    if (s >= times[last]) return last;
    // The last index at or before `s` (lo) and the one after it (hi); whichever is nearer.
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= s) lo = mid;
      else hi = mid;
    }
    return s - times[lo] <= times[hi] - s ? lo : hi;
  };
  return {
    uniform: false,
    secondsPerFrame: last > 0 ? times[last] / last : spf,
    timeOf,
    indexAt,
    holdMs: (i) => (timeOf(Math.floor(i) + 1) - timeOf(Math.floor(i))) * 1000,
  };
};
