/**
 * Align — the capture app's Process ▸ Transform ▸ Align on this site: where a capture's visible picture
 * stands against its infrared one. The two lenses sit side by side, so the visible light's outlines land
 * on their objects at one subject distance only; Align Across and Align Down move them afterwards.
 *
 * The capture's own, like its way up (measure/core/pictureRotation.ts), not one view's settings: it says
 * where Blended's outlines are drawn (the Visible view is shown as taken — this site does not move it,
 * though the app does), the panel's Reset leaves it alone, and it is kept beside
 * the settings — `visibleShift` on a recording's document, the photo's entry of `photoVisibleShifts` on a
 * photo set's (ExperimentDoc.visibleShift) — the keys the app writes, so a capture aligned on either side
 * opens aligned on the other.
 *
 * Two units, as in the app's panel (PictureAdjustPanel.tsx). The document and the pictures have the shift
 * as fractions of the picture (utils/msxSynth VisibleShift, ±0.12). The sliders count in tenths of a
 * percent of the picture, whole steps, ±ALIGN_RANGE. And two frames: the shift is kept in the frame the
 * capture is STORED in, while the sliders are the picture's as it is on screen — on a capture shown turned
 * "Across +" still moves the outlines to the right (`seenShift`, `withSeenShift`). A Rotate therefore moves
 * the numbers between the two sliders; the outlines stay where they are on the picture.
 */
import { PictureRotation, inverseRotation, rotateVector } from '../measure/core/pictureRotation';
import { VisibleShift, visibleShiftOf } from '../utils/msxSynth';

/** The visible picture's shift against the infrared one: fractions of the picture, or the sliders' steps. */
export interface PictureShift {
  x: number;
  y: number;
}

/** The Align sliders' reach each way, in their own steps: tenths of a percent of the picture. */
export const ALIGN_RANGE = 120;

export type AlignAxis = 'x' | 'y';
export const ALIGN_AXES: readonly AlignAxis[] = ['x', 'y'];
/** The sliders' names, as the app's panel has them. */
export const ALIGN_LABEL: Record<AlignAxis, string> = { x: 'Align Across', y: 'Align Down' };

/** A fraction of the picture as a slider's whole step, and back. */
export const toAlignStep = (v: number): number => Math.max(-ALIGN_RANGE, Math.min(ALIGN_RANGE, Math.round(v * 1000)));
export const fromAlignStep = (s: number): number => s / 1000;

/** A shift (fractions; null = as captured) in the sliders' steps, and back. */
export const alignSteps = (shift: PictureShift | null | undefined): PictureShift => ({
  x: toAlignStep(shift?.x ?? 0),
  y: toAlignStep(shift?.y ?? 0),
});
export const alignFractions = (steps: PictureShift): PictureShift => ({
  x: fromAlignStep(steps.x),
  y: fromAlignStep(steps.y),
});

/** Whether two shifts are the same place (none = as captured = zero). */
export const sameShift = (a: PictureShift | null | undefined, b: PictureShift | null | undefined): boolean =>
  (a?.x ?? 0) === (b?.x ?? 0) && (a?.y ?? 0) === (b?.y ?? 0);

/** A shift from the stored picture's frame to the one a capture turned by `r` is seen in. */
const turnShift = (s: PictureShift, r: PictureRotation): PictureShift => {
  const v = rotateVector(s.x, s.y, r);
  // (+ 0: a turned zero is 0, not −0.)
  return { x: v.dx + 0, y: v.dy + 0 };
};

/** The sliders' positions: a stored shift as it lies on the picture on screen, turned by `r`. */
export const seenShift = (stored: PictureShift, r: PictureRotation): PictureShift => turnShift(stored, r);

/** The stored shift once the slider of `axis` — the screen's — is put at `v`, the other left where it is. */
export const withSeenShift = (stored: PictureShift, r: PictureRotation, axis: AlignAxis, v: number): PictureShift =>
  turnShift({ ...turnShift(stored, r), [axis]: v }, inverseRotation(r));

/** The keys a document takes for an alignment; null where a key is to go (as captured). */
export interface ShiftFields {
  visibleShift?: VisibleShift | null;
  photoVisibleShifts?: (VisibleShift | null)[] | null;
}

/**
 * What an experiment's document takes when Align has left its visible picture at `drafts` — by slot: a
 * recording is slot 0, a photo of a set its capture slot — or null when that is where the document has
 * it already. A recording's `visibleShift`; a photo set's `photoVisibleShifts`, one entry a photo in
 * capture order, null where a photo is as captured. `photoCount`: the set's number of photos; 0 for a
 * recording. The app's own writes (its cloudAdjustSync recordingShiftWrite / photoShiftWrite).
 */
export function shiftFieldsOf(
  exp: { visibleShift?: unknown; photoVisibleShifts?: unknown },
  drafts: Readonly<Record<number, PictureShift>>,
  photoCount: number,
): ShiftFields | null {
  if (photoCount <= 0) {
    if (!(0 in drafts)) return null;
    const next = visibleShiftOf(drafts[0]);
    return sameShift(next, visibleShiftOf(exp.visibleShift)) ? null : { visibleShift: next };
  }
  const raw = Array.isArray(exp.photoVisibleShifts) ? exp.photoVisibleShifts : [];
  const had = Array.from({ length: photoCount }, (_, i) => visibleShiftOf(raw[i]));
  const next = had.map((one, i) => (i in drafts ? visibleShiftOf(drafts[i]) : one));
  if (next.every((one, i) => sameShift(one, had[i]))) return null;
  return { photoVisibleShifts: next.some((one) => one != null) ? next : null };
}
