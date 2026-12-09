/**
 * The palette a capture is LOOKED AT in — the capture app's Palette… (its docs/DECISIONS.md "A recording
 * can be seen in another palette"), on the website.
 *
 * A capture's pictures were coloured by the camera through one palette (the document's `palette`, a photo
 * set's `photoPalettes`, or read off the pictures for a legacy upload): that is the palette it was
 * RECORDED in, and nothing here changes it. A pick is the other half of the scale lock (utils/scaleLock.ts):
 * the Infrared picture — and the infrared half of a Blended picture made here — is painted from each
 * frame's temperatures through the picked palette instead, over the locked range when there is one and
 * the frame's own otherwise. A pick of the palette it was recorded in is no pick: the pictures are shown
 * as recorded.
 *
 * The pick is kept with the experiment (`chartSettings.palette`, a paletteData key; null / absent = as
 * recorded), one for a whole photo set (user, 2026-12-09 — the set's scale lock is one too). The app
 * keeps its own in a capture's workspace.json and does not upload it, so the two do not meet.
 *
 * This file is the arithmetic: what a stored value is read as, what a frame is painted with, and the
 * picker's tiles. Painting is the player's (pages/experimentAnalyzer/imagePlayer) over utils/thermalPaint.
 */
import { PALETTE_COLORS } from './paletteData';
import { ScaleRange, scaleSig } from './scaleLock';

/** The palettes the picker offers, in the app's order and by its names (its lib/heatmap.ts HEATMAP_PALETTES). */
export const OFFERED_PALETTES: readonly { key: string; label: string }[] = [
  { key: 'iron', label: 'Iron' },
  { key: 'rainbow', label: 'Rainbow' },
  { key: 'rainhc', label: 'Rainbow HC' },
  { key: 'whitehot', label: 'White Hot' },
  { key: 'blackhot', label: 'Black Hot' },
  { key: 'arctic', label: 'Arctic' },
  { key: 'lava', label: 'Lava' },
  { key: 'contrast', label: 'Contrast' },
  { key: 'coldest', label: 'Coldest' },
  { key: 'hottest', label: 'Hottest' },
];

/**
 * A stored pick as it is read: a key the palette tables hold, else no pick (the app's rule for
 * workspace.json `palette`).
 */
export function palettePickOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return key && Object.prototype.hasOwnProperty.call(PALETTE_COLORS, key) ? key : null;
}

/** The pick as a frame recorded in `recorded` has it: a pick of that palette is no pick. */
export const pickInEffect = (pick: string | null, recorded: string | null): string | null =>
  pick && pick !== recorded ? pick : null;

/** What a frame is painted with here, in place of its picture as recorded. */
export interface FramePaint {
  /** The palette it is painted through: the pick, else the one it was recorded in. */
  palette: string;
  /** The locked range it is painted over; null = the frame's own (the camera's for it, where the take says). */
  range: ScaleRange | null;
  /** Whether the palette is a pick (not the one the frame was recorded in). */
  picked: boolean;
}

/**
 * How a frame is painted: null where it is shown as recorded — nothing picked and the scale unlocked, a
 * frame with no temperatures to paint from, or a locked frame whose recorded palette is not known (and
 * none is picked to stand in for it).
 */
export function framePaint(
  pick: string | null,
  recorded: string | null,
  lock: ScaleRange | null,
  hasTemperatures: boolean,
): FramePaint | null {
  if (!hasTemperatures) return null;
  const picked = pickInEffect(pick, recorded);
  const palette = picked ?? recorded;
  if (!palette || (!picked && !lock)) return null;
  return { palette, range: lock, picked: picked != null };
}

/** A paint as a key: '' for none. */
export const paintSig = (paint: FramePaint | null | undefined): string =>
  paint ? `${paint.palette}@${scaleSig(paint.range)}` : '';

/** One tile of the picker. */
export interface PaletteTile {
  /** What a click on it picks: a palette key, or null — the capture as recorded. */
  pick: string | null;
  label: string;
  /** The palette its preview is painted through; null when none is known (a legacy upload not yet read). */
  ramp: string | null;
  /** The tile of the palette the capture was recorded in. */
  recorded: boolean;
  /** A second line under the name: a listed palette that is the recorded one says so. */
  note: string | null;
}

/**
 * The picker's tiles for a capture recorded in `recorded` (null: not known). The recorded palette's tile
 * is the one that says so, and picks nothing; when the grid does not list it (ColorWheel6, or a palette
 * that could not be read) it has a tile of its own, first — so the capture as recorded always has one.
 */
export function paletteTiles(recorded: string | null): PaletteTile[] {
  const tiles: PaletteTile[] = OFFERED_PALETTES.map((p) =>
    p.key === recorded
      ? { pick: null, label: p.label, ramp: p.key, recorded: true, note: 'as recorded' }
      : { pick: p.key, label: p.label, ramp: p.key, recorded: false, note: null },
  );
  if (!tiles.some((t) => t.recorded)) {
    tiles.unshift({ pick: null, label: 'As recorded', ramp: recorded, recorded: true, note: null });
  }
  return tiles;
}
