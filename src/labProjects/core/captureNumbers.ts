/*
 * What a capture is called in its project: the number and the name its tile
 * shows everywhere and the AI is told.
 *
 * A project made since 2026-11-13 by a client that shows the names numbers
 * photos and recordings apart, each from 1 (`numbering: 'kind'`): Photo 1, 2,
 * … and Recording 1, 2, … — a video and a time-lapse are both recordings. An
 * older project has one sequence over them all: Capture 1, 2, …, "#2" on a
 * tile. Either way the server gives the number out when a capture is filed
 * (functions/src/store.ts takeNumbersUsed); one that has been sent to the AI
 * keeps it for good, and one taken out before it was sent gives it back
 * (closeNumberGap). A take that arrives without a number (a server from
 * before numbers) is numbered here the same way, after the numbered ones, in
 * the order added.
 */

import {say, type Note, type Project, type SharedProject, type Take, type Wording} from './types';

/** A capture's name in words, by the app's i18n key (Wording in types.ts). */
export const CAPTURE_NAME_EN = {
  lab_capture_photo_n: 'Photo {n}',
  lab_capture_recording_n: 'Recording {n}',
  lab_lib_capture_n: 'Capture {n}',
} as const;

export type CaptureNameKey = keyof typeof CAPTURE_NAME_EN;

export function captureNumbers(takes: Pick<Take, 'takeId' | 'at' | 'n'>[]): Map<string, number> {
  const out = new Map<string, number>();
  let next = 0;
  for (const t of takes) {
    if (t.n != null) {
      out.set(t.takeId, t.n);
      next = Math.max(next, t.n);
    }
  }
  for (const t of [...takes].sort((a, b) => a.at - b.at)) {
    if (t.n == null) {
      out.set(t.takeId, ++next);
    }
  }
  return out;
}

/** What a capture is numbered as where each kind is numbered from 1. */
export type CaptureKind = 'photo' | 'recording';

/** What a capture is called: its number, and the words for it. */
export interface CaptureName {
  n: number;
  /** Null in a project with one sequence over photos and recordings. */
  kind: CaptureKind | null;
  /** In a sentence: "Capture 3", or "Photo 1" / "Recording 2". */
  label: string;
  /** On a tile: "#3", or the name itself where "#1" would be a photo and a recording both. */
  tag: string;
}

/**
 * The name of capture `n`. Without `tr` it is the English the server tells
 * the AI (functions/src/prompt.ts captureLabel); with the app's translator,
 * the words the screen shows. `kind` is null or absent for a project with one
 * sequence.
 */
export function captureName(n: number, kind?: CaptureKind | null, tr?: Wording<CaptureNameKey>): CaptureName {
  const key: CaptureNameKey =
    kind === 'photo' ? 'lab_capture_photo_n' : kind === 'recording' ? 'lab_capture_recording_n' : 'lab_lib_capture_n';
  const label = say(CAPTURE_NAME_EN, key, tr, {n});
  return {n, kind: kind ?? null, label, tag: kind ? label : `#${n}`};
}

/** Every capture's name in the project, by take id. */
export function captureNames(
  project: Pick<Project | SharedProject, 'numbering'> & {takes: Pick<Take, 'takeId' | 'at' | 'n' | 'source'>[]},
  tr?: Wording<CaptureNameKey>,
): Map<string, CaptureName> {
  const byKind = project.numbering === 'kind';
  const numbers = captureNumbers(project.takes);
  const out = new Map<string, CaptureName>();
  for (const t of project.takes) {
    const n = numbers.get(t.takeId);
    if (n != null) {
      out.set(t.takeId, captureName(n, byKind ? (t.source === 'photos' ? 'photo' : 'recording') : null, tr));
    }
  }
  return out;
}

/** The name a removed capture had, from the note of its removal; null when the note carries no number. */
export function removedCaptureName(
  note: Extract<Note, {type: 'takeRemoved'}>,
  tr?: Wording<CaptureNameKey>,
): CaptureName | null {
  return note.n != null ? captureName(note.n, note.kind, tr) : null;
}
