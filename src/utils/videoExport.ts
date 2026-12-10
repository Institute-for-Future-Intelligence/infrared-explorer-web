/**
 * A recording written out as a video file — the capture app's Save as ▸ Video (its src/lib/videoExport.ts,
 * docs/DECISIONS.md "Save as ▸ Video: the views are ticks, and Blended is made"), on the website.
 *
 * The app copies a clip the recorder muxed where there is one and encodes the frame pack otherwise. The
 * website holds no clip, only the frames in Storage, so every video is made here frame by frame: the
 * player hands over each frame's picture as it would show it (`makeFrame` — the view, the palette pick,
 * the scale lock, the view's Process settings), this file stands it the way the capture is shown, and the
 * browser's own encoder (WebCodecs, through mediabunny) writes an .mp4. Clean pictures, as in the app:
 * sensors, notes, the scale bar and the charts are not drawn into them.
 *
 * WITH OVERLAYS (the website's own option): the player then hands over a capture of its box for every
 * frame — what its screenshot saves, already upright — made one at a time while it steps through the
 * recording (`ahead: 1`, `rotation: 0`). The file is written the same way.
 *
 * Each frame is held for as long as the player holds it: a fifth of a second on a grid take, its own
 * span on a camera-timed take (the frames are unevenly spaced, and the file keeps each one's time).
 *
 * The arithmetic at the top is pure and tested (videoExport.test.ts); `exportVideo` below needs a browser.
 */
import { isQuarterTurn } from '../measure/core/pictureRotation';
import type { PictureRotation } from '../measure/core/pictureRotation';
import type { ViewMode } from '../types';

/** The longest edge a video is written at (px): the visible frame's own 1440, with room; past it, scaled down. */
export const VIDEO_MAX_EDGE = 1920;
/** The largest video kept for a second export of the same thing (bytes); a larger one is made again. */
export const VIDEO_KEEP_MAX_BYTES = 300_000_000;
/**
 * The longest edge a capture of the player box is asked for at (px) for a video with overlays, and the
 * most its on-screen size is scaled up to reach it: the labels and lines are drawn sharp at any scale,
 * and every pixel is time on every frame.
 */
export const VIDEO_CAPTURE_EDGE = 1280;
export const VIDEO_CAPTURE_MAX_SCALE = 2;

/** The scale the player box (its on-screen size, CSS px) is captured at for a video with overlays. */
export function videoCaptureScale(boxWidth: number, boxHeight: number): number {
  const long = Math.max(boxWidth, boxHeight);
  if (!(long > 0)) return 1;
  return Math.min(VIDEO_CAPTURE_MAX_SCALE, Math.max(1, VIDEO_CAPTURE_EDGE / long), VIDEO_MAX_EDGE / long);
}

/** How many frames are being fetched and made ahead of the one being encoded. */
export const VIDEO_FRAMES_AHEAD = 4;

/** When each frame goes up and for how long, in seconds from the first. */
export interface FrameTimeline {
  timestamps: number[];
  durations: number[];
  /** The whole length. */
  duration: number;
}

/**
 * The timeline of `count` frames whose times (seconds, on any origin) are `timeOf(i)`. Each frame lasts
 * until the next; the last one as long as the frames before it did on the whole (their median — one long
 * pause in a take is not the last frame's length), or `fallbackDuration` when it is the only one. A time
 * that does not move forward (two frames stamped alike, a clock that stepped back) gets a millisecond, so
 * the file's times always rise.
 */
export function frameTimeline(count: number, timeOf: (index: number) => number, fallbackDuration = 0.2): FrameTimeline {
  const timestamps: number[] = [];
  const durations: number[] = [];
  if (count <= 0) return { timestamps, durations, duration: 0 };
  const origin = timeOf(0);
  let at = 0;
  for (let i = 0; i < count; i++) {
    timestamps.push(at);
    if (i === count - 1) break;
    const next = timeOf(i + 1) - origin;
    const step = Number.isFinite(next) && next - at >= 0.001 ? next - at : 0.001;
    durations.push(step);
    at += step;
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const last = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : fallbackDuration;
  durations.push(last > 0 ? last : fallbackDuration);
  return { timestamps, durations, duration: at + durations[count - 1] };
}

/**
 * The video's size for pictures of w × h stored pixels shown turned `rotation`: the picture's own size
 * stood upright, scaled down to VIDEO_MAX_EDGE where it is larger, each side even (the encoders' rule).
 */
export function videoSize(w: number, h: number, rotation: PictureRotation): { width: number; height: number } {
  const uw = isQuarterTurn(rotation) ? h : w;
  const uh = isQuarterTurn(rotation) ? w : h;
  const scale = Math.min(1, VIDEO_MAX_EDGE / Math.max(uw, uh, 1));
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(uw), height: even(uh) };
}

/**
 * The bitrate (bits a second) asked of the encoder: 0.4 bit a pixel a frame — these are slow takes of
 * smooth pictures, five to nine frames a second — held between 1.5 and 12 Mbit/s.
 */
export function videoBitrate(width: number, height: number, framesPerSecond: number): number {
  const fps = Number.isFinite(framesPerSecond) && framesPerSecond > 0 ? framesPerSecond : 5;
  const wanted = width * height * fps * 0.4;
  return Math.round(Math.min(12_000_000, Math.max(1_500_000, wanted)));
}

/**
 * The most a video of `frameCount` frames lasting `seconds` is expected to weigh (bytes), its pictures
 * being w × h stored pixels shown turned `rotation`: the bitrate asked of the encoder (videoBitrate, over
 * the size the video is written at) for as long as it plays. The encoder keeps to it on the whole and
 * spends less on a still, smooth picture — so this is a ceiling to show before the video is made, not
 * its size.
 */
export function videoBytesCeiling(
  w: number,
  h: number,
  rotation: PictureRotation,
  frameCount: number,
  seconds: number,
): number {
  if (!(seconds > 0) || !(frameCount > 0)) return 0;
  const { width, height } = videoSize(w, h, rotation);
  return Math.round((videoBitrate(width, height, frameCount / seconds) * seconds) / 8);
}

/**
 * What a video not yet made is likely to weigh (bytes), told from the videos already made of the same
 * recording's other views: each came out at some part of its own ceiling (videoBytesCeiling), and this
 * one is taken to come out at the same part of `ceiling`, its own — the mean of them where there are
 * several. The views are the same scene for the same time, so they compress much alike; a guess all the
 * same, shown as "about". Null with none to go by.
 */
export function videoBytesAbout(ceiling: number, made: { bytes: number; ceiling: number }[]): number | null {
  const parts = made
    .filter((video) => video.ceiling > 0 && video.bytes > 0)
    .map((video) => video.bytes / video.ceiling);
  if (parts.length === 0 || !(ceiling > 0)) return null;
  return Math.round((ceiling * parts.reduce((sum, part) => sum + part, 0)) / parts.length);
}

/** A size in bytes as it is shown: megabytes, to a tenth under ten. */
export function megabytesText(bytes: number): string {
  const mb = Math.max(0, bytes) / 1_000_000;
  return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * A file name for the video of one view of a recording: its title and the view — and that the overlays
 * are drawn into it, when they are — safe on any filesystem.
 */
export function videoFileName(title: string | null | undefined, view: string, overlays = false): string {
  const base = (title ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim();
  return `${base || 'recording'} - ${view}${overlays ? ' (overlays)' : ''}.mp4`;
}

/** The views a video can be made of, in the order they are listed and made (the app's). */
export const VIDEO_VIEWS: readonly { mode: ViewMode; label: string }[] = [
  { mode: 'blended', label: 'Blended' },
  { mode: 'ir', label: 'Infrared' },
  { mode: 'visible', label: 'Visible' },
];

/** How a Save as video ended: every video saved, cancelled part-way, or one that could not be made. */
export interface VideoExportOutcome {
  kind: 'saved' | 'cancelled' | 'failed';
  /** How many videos were asked for. */
  total: number;
  /** Why, when it failed. */
  error?: string;
}

/**
 * What is said once a Save as video is over, `saved` of its videos being there — the app's sentences.
 * `before` of those were not written this time: the same video had been made and downloaded earlier
 * (the website keeps it while the recording is open), and it is not downloaded a second time.
 */
export function videoOutcomeText(outcome: VideoExportOutcome, saved: number, before = 0): string {
  if (outcome.kind === 'saved') {
    const fresh = saved - before;
    const savedText = fresh === 1 ? 'Saved 1 video.' : `Saved ${fresh} videos.`;
    if (before <= 0) return savedText;
    if (fresh <= 0) {
      return before === 1 ? 'This video was already downloaded.' : `These ${before} videos were already downloaded.`;
    }
    return `${savedText} ${before === 1 ? '1 was' : `${before} were`} already downloaded.`;
  }
  // (One video asked for and none made: there is no count to give.)
  const kept = outcome.total > 1 || saved > 0 ? ` Saved ${saved} of ${outcome.total}.` : '';
  if (outcome.kind === 'cancelled') return `Export cancelled.${kept}`;
  return `${outcome.error?.trim() || 'The video could not be made.'}${kept}`;
}

/** This browser cannot encode a video (no WebCodecs, or no codec an .mp4 takes). */
export class VideoExportUnsupportedError extends Error {
  constructor() {
    super('This browser cannot make a video file. Try a current version of Chrome, Edge or Safari.');
    this.name = 'VideoExportUnsupportedError';
  }
}

/** The export was cancelled (its AbortSignal). */
export class VideoExportCancelledError extends Error {
  constructor() {
    super('The export was cancelled.');
    this.name = 'VideoExportCancelledError';
  }
}

export interface VideoExportJob {
  /** How many frames, in the order they play. */
  frameCount: number;
  /** When frame `index` goes up, in seconds on the player's clock (frameTimeline). */
  timeOf: (index: number) => number;
  /**
   * Frame `index`'s picture as the player shows it, in the stored frame (not yet stood upright): an
   * encoded picture, or one already drawn (a capture of the player box).
   */
  makeFrame: (index: number) => Promise<Blob | HTMLCanvasElement | ImageBitmap>;
  /** The way the capture is stood. */
  rotation: PictureRotation;
  /**
   * How many frames are made at once, ahead of the one being encoded (VIDEO_FRAMES_AHEAD). 1 where a
   * frame cannot be made before the one in front of it is done: the player stepping through for a capture.
   */
  ahead?: number;
  /**
   * The pictures have fine detail in them (the overlays: text, thin lines), not a thermal picture's smooth
   * shades alone: the whole bitrate is spent on them (see where the encoder is set up). Some five times
   * the file.
   */
  fine?: boolean;
  /** Called as frames are written: `done` of `total`. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * Write the job's frames as an .mp4 and hand it back. A frame whose picture cannot be made holds the
 * frame before it (the player's own rule: playback never sticks on a missing picture); the first one has
 * to be there. Rejects with VideoExportUnsupportedError where the browser cannot encode, and with
 * VideoExportCancelledError when `signal` aborts — nothing is left behind either way.
 */
export async function exportVideo(job: VideoExportJob): Promise<Blob> {
  const { frameCount, makeFrame, rotation, onProgress, signal } = job;
  const framesAhead = Math.max(1, Math.floor(job.ahead ?? VIDEO_FRAMES_AHEAD));
  if (frameCount <= 0) throw new Error('The recording has no frames.');
  if (typeof VideoEncoder === 'undefined') throw new VideoExportUnsupportedError();
  const cancelled = () => !!signal?.aborted;
  if (cancelled()) throw new VideoExportCancelledError();

  // The frames being made ahead of the encoder, a few at a time and handed over in order.
  const ahead = new Map<number, Promise<ImageBitmap | null>>();
  const want = (index: number): Promise<ImageBitmap | null> => {
    let made = ahead.get(index);
    if (!made) {
      made = makeFrame(index)
        .then((picture) => (picture instanceof ImageBitmap ? picture : createImageBitmap(picture)))
        .catch(() => null);
      ahead.set(index, made);
    }
    return made;
  };
  const take = async (index: number): Promise<ImageBitmap | null> => {
    for (let k = index; k < Math.min(frameCount, index + framesAhead); k++) want(k);
    const bitmap = await want(index);
    ahead.delete(index);
    return bitmap;
  };
  const letGo = () => {
    for (const made of ahead.values()) made.then((bitmap) => bitmap?.close());
    ahead.clear();
  };

  let first: ImageBitmap | null;
  try {
    first = await take(0);
  } catch (e) {
    letGo();
    throw e;
  }
  if (!first) {
    letGo();
    throw new Error('The first frame has no picture.');
  }
  if (cancelled()) {
    first.close();
    letGo();
    throw new VideoExportCancelledError();
  }

  const timeline = frameTimeline(frameCount, job.timeOf);
  const { width, height } = videoSize(first.width, first.height, rotation);
  const fps = timeline.duration > 0 ? frameCount / timeline.duration : 5;
  const bitrate = videoBitrate(width, height, fps);

  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, getFirstEncodableVideoCodec } = await import(
    'mediabunny'
  );
  const format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  // H.264 first — the one every player opens — then whatever else an .mp4 takes that this browser encodes.
  const offered = format.getSupportedVideoCodecs();
  const codecs = [...offered.filter((c) => c === 'avc'), ...offered.filter((c) => c !== 'avc')];
  const quality = new Quality({ bitrate });
  const codec = await getFirstEncodableVideoCodec(codecs, { width, height, quality });
  if (!codec) {
    first.close();
    letGo();
    throw new VideoExportUnsupportedError();
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    first.close();
    letGo();
    throw new Error('The frame could not be drawn.');
  }
  // A picture stood upright in the video's frame: turned about the middle, and fitted whole (a frame shown
  // in infrared for want of its own view's picture can be another size; of another shape it is letterboxed).
  const draw = (bitmap: ImageBitmap) => {
    const boxW = isQuarterTurn(rotation) ? height : width;
    const boxH = isQuarterTurn(rotation) ? width : height;
    const fit = Math.min(boxW / bitmap.width, boxH / bitmap.height);
    const w = bitmap.width * fit;
    const h = bitmap.height * fit;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.translate(width / 2, height / 2);
    // (The canvas's y runs down, so a positive angle is a clockwise turn on screen.)
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  };

  const target = new BufferTarget();
  const output = new Output({ format, target });
  const source = new CanvasSource(canvas, {
    codec,
    quality,
    keyFrameInterval: 2,
    // A picture with fine detail: the encoder is told how many frames a second it is given. Untold, it
    // reckons on thirty, and spends on each of these five or so a thirtieth of a second's share of the
    // bitrate — the video comes out at about a fifth of the bitrate asked for. A smooth thermal picture
    // looks no worse for that, and its videos are left the size they have been; the overlays' text and
    // the isotherms came out as mush (2026-12-09). (Not the track's own frameRate, which would also move
    // every frame's time onto a grid; a camera-timed take's frames are not on one.)
    ...(job.fine
      ? {
          onEncoderConfig: (config: VideoEncoderConfig) => {
            config.framerate = fps;
          },
        }
      : {}),
  });
  output.addVideoTrack(source);
  let started = false;
  try {
    await output.start();
    started = true;
    for (let i = 0; i < frameCount; i++) {
      const bitmap = i === 0 ? first : await take(i);
      if (cancelled()) {
        bitmap?.close();
        throw new VideoExportCancelledError();
      }
      // (No picture: the canvas still holds the frame before, and that is what is written again.)
      if (bitmap) {
        draw(bitmap);
        bitmap.close();
      }
      await source.add(timeline.timestamps[i], timeline.durations[i]);
      onProgress?.(i + 1, frameCount);
    }
    if (cancelled()) throw new VideoExportCancelledError();
    await output.finalize();
  } catch (e) {
    letGo();
    if (started) await output.cancel().catch(() => {});
    throw e;
  }
  const buffer = target.buffer;
  if (!buffer) throw new Error('The video could not be written.');
  return new Blob([buffer], { type: 'video/mp4' });
}
