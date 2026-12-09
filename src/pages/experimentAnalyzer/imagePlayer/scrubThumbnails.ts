/**
 * The pictures the control bar shows over its slider under the pointer (controlBar.tsx's scrub preview).
 *
 * A recording is a file a frame in Storage, each its own request: a picture of every frame the pointer
 * passes would be hundreds of requests for one sweep of the bar, none of them back before the pointer has
 * left. So the bar has at most SCRUB_STOPS pictures, evenly spaced over the recording ("stops" — every
 * frame of one that short), and the pointer is shown the stop nearest to it. Nothing is asked for until
 * the pointer is first on the bar; then the stop under it goes first and the rest fill in outwards from
 * it while it stays there, a few at a time. Until a stop's own picture is in, its place is shown empty
 * (`url` null) — never another stop's picture: that would be a picture of some other moment under this
 * one's time (user, 2026-12-09).
 *
 * What a stop's picture IS — the view, the Process settings, the scale lock, the way up — is the
 * player's (`make`); when any of that changes it calls `reset` and the pictures are made again.
 *
 * Held outside React: a picture landing re-renders the control bar (subscribe / getVersion), never the
 * player.
 */
import { isQuarterTurn, type PictureRotation } from '../../../measure/core/pictureRotation';

/** How many pictures a recording's bar has at most. */
export const SCRUB_STOPS = 50;
/** The long side of a stop's picture, in pixels: under what the bar shows it at (controlBar.tsx) — it is a glimpse. */
export const SCRUB_THUMB_PX = 120;
/** How many are being made at once. */
const CONCURRENCY = 3;

/** The frames (player indices, ascending) the bar has pictures of: every frame of a short recording, else `max` evenly spaced. */
export function scrubStops(lastFrameIndex: number, max = SCRUB_STOPS): number[] {
  const last = Math.max(0, Math.floor(lastFrameIndex));
  const count = Math.max(1, Math.min(last + 1, Math.floor(max)));
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, k) => Math.round((k * last) / (count - 1)));
}

/** Which of `count` stops is nearest to `frame`. */
export function stopOfFrame(frame: number, lastFrameIndex: number, count: number): number {
  if (count <= 1 || lastFrameIndex <= 0) return 0;
  const at = Math.round((frame * (count - 1)) / lastFrameIndex);
  return Math.max(0, Math.min(count - 1, at));
}

/**
 * Of `count` stops, the one to make next for a pointer over stop `at`: the nearest to it that `taken`
 * does not say is asked for already (the later one of two equally near); undefined once all are.
 */
export function nearestFreeStop(at: number, count: number, taken: (stop: number) => boolean): number | undefined {
  for (let d = 0; d < count; d++) {
    if (at + d < count && !taken(at + d)) return at + d;
    if (d > 0 && at - d >= 0 && !taken(at - d)) return at - d;
  }
  return undefined;
}

/** A stop's picture as made: a small image and its size. */
export interface MadeThumb {
  blob: Blob;
  width: number;
  height: number;
}

/** What the bar shows for a frame: its stop's picture, or — `url` null — the place of one still on its way. */
export interface ScrubThumb {
  url: string | null;
  width: number;
  height: number;
  /** The frame it is (to be) a picture of. */
  frame: number;
}

type Entry = { url: string; width: number; height: number };
type Slot = Entry | 'pending' | 'failed' | undefined;

export class ScrubThumbs {
  private lastFrameIndex = 0;
  private stops: number[] = [0];
  private slots: Slot[] = [];
  /** The size the pictures come in (the last one made), for the place of one that is not in yet. */
  private size: { width: number; height: number } | null = null;
  /** Bumped by reset: a picture made for what the bar showed before is dropped as it lands. */
  private generation = 0;
  private inFlight = 0;
  private wanted: number | null = null;
  private version = 0;
  private listeners = new Set<() => void>();

  constructor(private readonly make: (frame: number) => Promise<MadeThumb>) {}

  /** The recording's length, or what its pictures are, changed: start over. */
  reset(lastFrameIndex: number) {
    this.generation += 1;
    this.dropPictures();
    this.lastFrameIndex = Math.max(0, Math.floor(lastFrameIndex));
    this.stops = scrubStops(this.lastFrameIndex);
    this.slots = [];
    this.inFlight = 0;
    this.changed();
    this.pump();
  }

  /** The pointer is over `frame` of the bar; null: it has left, and nothing more is started. */
  hover(frame: number | null) {
    this.wanted = frame == null ? null : stopOfFrame(frame, this.lastFrameIndex, this.stops.length);
    this.pump();
  }

  /**
   * What to show for `frame` now: its stop's picture, or the empty place of it while that is on its way
   * (or could not be made). Null until the size the pictures come in is known — the first one is in.
   */
  pick(frame: number): ScrubThumb | null {
    const at = stopOfFrame(frame, this.lastFrameIndex, this.stops.length);
    const slot = this.slots[at];
    if (slot && typeof slot === 'object') return { ...slot, frame: this.stops[at] };
    return this.size ? { url: null, ...this.size, frame: this.stops[at] } : null;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = () => this.version;

  /** The player is going: its pictures are let go. (A later reset starts it again — a dev remount.) */
  dispose() {
    this.generation += 1;
    this.inFlight = 0;
    this.wanted = null;
    this.dropPictures();
  }

  private dropPictures() {
    for (const slot of this.slots) if (slot && typeof slot === 'object') URL.revokeObjectURL(slot.url);
    this.slots = [];
  }

  private changed() {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  private pump() {
    while (this.wanted != null && this.inFlight < CONCURRENCY) {
      // The stop under the pointer, then its neighbours outwards: where the pointer goes next.
      const stop = nearestFreeStop(this.wanted, this.stops.length, (s) => this.slots[s] !== undefined);
      if (stop === undefined) return;
      this.start(stop);
    }
  }

  private start(stop: number) {
    const generation = this.generation;
    this.slots[stop] = 'pending';
    this.inFlight += 1;
    // (A make that throws before its first await is a failed stop like any other.)
    Promise.resolve()
      .then(() => this.make(this.stops[stop]))
      .then(
        (made) => {
          if (generation !== this.generation) return;
          this.slots[stop] = { url: URL.createObjectURL(made.blob), width: made.width, height: made.height };
          this.size = { width: made.width, height: made.height };
          this.changed();
        },
        () => {
          if (generation === this.generation) this.slots[stop] = 'failed';
        },
      )
      .finally(() => {
        if (generation !== this.generation) return;
        this.inFlight -= 1;
        this.pump();
      });
  }
}

/**
 * A frame's picture made small for the bar: stood `rotation` degrees clockwise (as the player's frame box
 * stands it), its long side `longSide` pixels at most, a JPEG.
 */
export async function scrubThumbOf(
  picture: Blob,
  rotation: PictureRotation = 0,
  longSide = SCRUB_THUMB_PX,
): Promise<MadeThumb> {
  const bitmap = await createImageBitmap(picture);
  try {
    const k = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height, 1));
    const w = Math.max(1, Math.round(bitmap.width * k));
    const h = Math.max(1, Math.round(bitmap.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = isQuarterTurn(rotation) ? h : w;
    canvas.height = isQuarterTurn(rotation) ? w : h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The picture could not be drawn.');
    ctx.imageSmoothingQuality = 'high';
    // (The canvas's y runs down, so a positive angle is a clockwise turn on screen.)
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('The picture could not be encoded.'))),
        'image/jpeg',
        0.8,
      ),
    );
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}
