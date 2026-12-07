/**
 * What the Process panel's Undo and Redo walk (processPanel.tsx): every place the panel has rested on
 * since it opened on a picture, and which one it is on. The capture app's rule, from its Adjust panel: a
 * step is one whole move — a drag of a slider from press to release, an Auto, an effect put on or taken
 * off, a Reset (which is a step like the others, so Undo brings back what it cleared). A new step ends
 * what Redo could have gone forward to. The steps go when the panel closes or moves to another picture.
 *
 * A place is the view's settings and where the capture's visible picture stands (align.ts): a move of an
 * Align slider is a step like a move of any other, though what it moves is the capture's, not the view's.
 */
import { PictureAdjust, sameAdjust } from './core/pictureAdjustParams';
import { PictureShift, sameShift } from './align';

/** The steps Undo can walk back; the oldest are let go past this. */
export const STEPS_KEPT = 50;

/** Where the panel rests. */
export interface Step {
  adjust: PictureAdjust;
  /** In the Align sliders' steps (align.ts ALIGN_RANGE), in the STORED picture's frame. */
  shift: PictureShift;
}

export interface Steps {
  list: readonly Step[];
  at: number;
}

const sameStep = (a: Step, b: Step): boolean => sameAdjust(a.adjust, b.adjust) && sameShift(a.shift, b.shift);

export const firstStep = (initial: Step): Steps => ({ list: [initial], at: 0 });

/** `now` becomes a step — unless it is the one the panel is on. */
export function withStep(steps: Steps, now: Step): Steps {
  const { list, at } = steps;
  if (sameStep(list[at], now)) return steps;
  const kept = list.slice(Math.max(0, at + 2 - STEPS_KEPT), at + 1);
  return { list: [...kept, now], at: kept.length };
}

/** Whether `now` — what the panel shows — is the step it is on (a slider under the pointer is not, yet). */
export const resting = (steps: Steps, now: Step): boolean => sameStep(steps.list[steps.at], now);
export const canUndo = (steps: Steps, now: Step): boolean => steps.at > 0 || !resting(steps, now);
export const canRedo = (steps: Steps, now: Step): boolean => resting(steps, now) && steps.at < steps.list.length - 1;
