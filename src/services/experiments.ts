import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  type DocumentData,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type UpdateData,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ref, uploadString } from 'firebase/storage';
import { firebaseAuth, firebaseDatabase, firebaseStorage } from './firebase';
import { copyTwinScene } from './ai';
import { ensureUgcConsent } from './ugcConsent';
import {
  Annotation,
  ChartSettings,
  Experiment,
  ExperimentDoc,
  ExperimentSubjects,
  ExperimentType,
  Presentation,
  ProfileLine,
  SavedView,
  Segment,
  StoredKeyMoment,
  TemperatureUnit,
  Thermometer,
  TwinRecord,
  User,
  Visibility,
} from '../types';
import useCommonStore from '../stores/common';
import { cleanSensors, sensorsToKeep } from '../measure/core/virtualSensors';
import { isRing, thermometersOfRetiredSensors } from '../utils/thermometerSpot';
import { ringInner } from '../measure/core/regionSample';
import { listedDurationSec } from '../utils/frameTime';
import { unknownLineFields } from '../utils/lineProfile';
import { cleanArc, cleanFlow, cleanPath } from '../measure/core/probeShapes';
import { AdjustedExperiment, PhotoPictureAdjustDoc, PictureAdjustDoc, adjustFieldsOf } from '../pictureAdjust/doc';

/** Move an experiment to / out of the trash (owner-only; trash is a flag, not a separate collection). */
export async function setTrash(expId: string, trash: boolean): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { trash, updatedAt: serverTimestamp() });
}

/** Rename an experiment's title (owner-only; rules permit changing displayName). */
export async function renameExperiment(expId: string, displayName: string): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { displayName, updatedAt: serverTimestamp() });
}

/** Edit an experiment's description (owner-only; rules permit changing description). */
export async function updateDescription(expId: string, description: string): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { description, updatedAt: serverTimestamp() });
}

/** Set an experiment's subject — the single predefined, filterable label (owner-only). */
export async function updateSubject(expId: string, subject: ExperimentSubjects | null): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { subject, updatedAt: serverTimestamp() });
}

/**
 * Persist the owner's key moments (owner-only; rules allow arbitrary owner field writes). Stores only
 * { recordingIndex, tSeconds, end…, text } — never the in-memory thumbnail (a full-frame data URL, which
 * would balloon the doc). Undefined fields are dropped so no `undefined` reaches Firestore.
 */
export async function saveKeyMoments(expId: string, keyMoments: StoredKeyMoment[]): Promise<void> {
  const clean = keyMoments.map((m) => {
    const stored: StoredKeyMoment = { recordingIndex: m.recordingIndex, tSeconds: m.tSeconds };
    if (m.endRecordingIndex !== undefined && m.endTSeconds !== undefined) {
      stored.endRecordingIndex = m.endRecordingIndex;
      stored.endTSeconds = m.endTSeconds;
    }
    if (m.text && m.text.trim()) stored.text = m.text.trim();
    return stored;
  });
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { keyMoments: clean, updatedAt: serverTimestamp() });
}

/**
 * Persist part of where the owner left the analyzer (ExperimentDoc.savedView) — the playhead frame, the 3D
 * surface, the °C/°F unit — so the experiment opens that way for everyone. Each part is written as its own
 * field path, so the writers of the parts never overwrite each other (and the map is created on first
 * use). Deliberately NOT an `updatedAt` bump: pausing on another frame is not an edit of the work, and
 * bumping would reorder the "recently updated" lists and relabel the experiment on every pause.
 * Owner-only by the rules (savedView is an ordinary owner-writable field); the caller checks ownership.
 */
export async function saveView(expId: string, patch: SavedView): Promise<void> {
  const fields: UpdateData<DocumentData> = {};
  if (patch.frame !== undefined) fields['savedView.frame'] = patch.frame;
  if (patch.surface3d !== undefined) fields['savedView.surface3d'] = patch.surface3d;
  if (patch.unit !== undefined) fields['savedView.unit'] = patch.unit;
  if (Object.keys(fields).length === 0) return;
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), fields);
}

/**
 * Persist the owner's order for a photo set (owner-only; photoOrder is an ordinary owner-writable field,
 * see ExperimentDoc.photoOrder). `thumbnailURL`, when given, moves the set's cover to its new first photo
 * in the same write, so the cards never show a photo the set no longer opens on.
 */
export async function savePhotoOrder(expId: string, photoOrder: number[], thumbnailURL?: string): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    photoOrder,
    ...(thumbnailURL ? { thumbnailURL } : {}),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Save which way up the owner's capture is (ExperimentDoc.rotation): what the Process panel's Rotate
 * leaves on Done. `rotation` for a recording, `photoRotations` (one entry a photo) for a photo set; null
 * takes the key off — upright as stored. The capture app writes the same keys; the frames are never touched.
 */
export async function saveRotation(
  expId: string,
  fields: { rotation?: number | null; photoRotations?: number[] | null },
): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    ...('rotation' in fields ? { rotation: fields.rotation ?? deleteField() } : {}),
    ...('photoRotations' in fields ? { photoRotations: fields.photoRotations ?? deleteField() } : {}),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Save where the owner's capture has its visible picture against its infrared one
 * (ExperimentDoc.visibleShift): what the Process panel's Align sliders leave on Done
 * (pictureAdjust/align.ts shiftFieldsOf has the keys' values). `visibleShift` for a recording,
 * `photoVisibleShifts` (one entry a photo, null where a photo is as captured) for a photo set; null takes
 * the key off — as captured. The capture app writes the same keys; the frames are never touched.
 */
export async function saveVisibleShift(
  expId: string,
  fields: {
    visibleShift?: { x: number; y: number } | null;
    photoVisibleShifts?: ({ x: number; y: number } | null)[] | null;
  },
): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    ...('visibleShift' in fields ? { visibleShift: fields.visibleShift ?? deleteField() } : {}),
    ...('photoVisibleShifts' in fields ? { photoVisibleShifts: fields.photoVisibleShifts ?? deleteField() } : {}),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Save the owner's Process settings on the experiment (pictureAdjust/doc.ts adjustDocFields has the two
 * keys' values, null where a key is to go): what the Process panel's Done keeps. The same keys, in the
 * same shape, the capture app writes with an upload — the frames in Storage are never touched.
 */
export async function savePictureAdjust(
  expId: string,
  fields: { pictureAdjust: PictureAdjustDoc | null; photoPictureAdjust: PhotoPictureAdjustDoc | null },
): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    pictureAdjust: fields.pictureAdjust ?? deleteField(),
    photoPictureAdjust: fields.photoPictureAdjust ?? deleteField(),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Make `dataURL` (a capture of the player as displayed) the experiment's card thumbnail (owner-only):
 * upload it under the caller's own thumbnails/ prefix, then point the doc's thumbnailURL at it. Returns
 * the Storage path. Storage rules key that prefix by the Firebase auth uid (not the app's user id).
 *
 * One object per experiment, overwritten by every later capture. thumbnailURL is copied by value into
 * clones, history rows and classroom submissions; with a fixed path, every copy taken since the first
 * custom thumbnail shows the newest picture without anyone rewriting it, and no old picture is left
 * behind. Revalidated on every load, since the bytes behind the path change. deleteAccount purges the
 * whole prefix.
 *
 * The same write pins `presentation`, the opening view visitors get (ExperimentDoc.presentation): the
 * picture on the card and what the link opens on are one and the same moment. The owner's later work
 * keeps auto-saving as the working state and never touches it until the next "Set as thumbnail".
 */
export async function saveCustomThumbnail(expId: string, dataURL: string, presentation: Presentation): Promise<string> {
  const authUid = firebaseAuth.currentUser?.uid;
  if (!authUid) throw new Error('not signed in');
  const path = `thumbnails/${authUid}/${expId}.jpg`;
  await uploadString(ref(firebaseStorage, path), dataURL, 'data_url', { cacheControl: 'private, max-age=0' });
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    thumbnailURL: path,
    presentation: serializePresentation(presentation),
    updatedAt: serverTimestamp(),
  });
  return path;
}

// A pinned opening view as Firestore takes it: the analyzer's live objects carry `undefined` in their
// optional fields (a thermometer's name, a transect's name, a note's offset), which the default Firestore
// config rejects, and a JSON round trip simply drops those keys. Everything in it is plain data
// (numbers, strings, booleans, maps and arrays of maps — never an array in an array), so nothing else
// is lost. Reads treat an absent key as the default, as they do for the subcollections.
const serializePresentation = (p: Presentation): Presentation => JSON.parse(JSON.stringify(p)) as Presentation;

/**
 * The working-state fields a visitor's copy of an experiment should start from when the owner pinned an
 * opening view: the copy opens as the visitor saw the source (the pinned view), not as the owner's
 * private working state stands. Returns nothing for the owner's own copy — that one carries the working
 * state and the pinned view alike, like every other field.
 */
const presentationAsWorkingState = (src: ExperimentDoc, userId: string) => {
  const p = src.presentation;
  if (!p || src.ownerId === userId) return null;
  const savedView: SavedView = { frame: p.frame };
  if (p.surface3d) savedView.surface3d = p.surface3d;
  if (p.unit) savedView.unit = p.unit;
  return {
    graphsOptions: p.graphsOptions ?? [],
    chartSettings: p.chartSettings,
    savedView,
    profileLines: p.profileLines ?? [],
    // (Absent on a view pinned before the sensors were part of it: the copy takes the source's own.)
    sensors: p.sensors,
    thermometers: p.thermometers ?? [],
    annotations: p.annotations ?? [],
  };
};

/**
 * The experiment's twin as it is stored now — for a run the owner stopped while the Function was already
 * saving (twinRun.ts, §31.5), whose twin may have been written anyway.
 */
export async function readStoredTwin(expId: string): Promise<{ twinScene: TwinRecord | null }> {
  const snap = await getDoc(doc(firebaseDatabase, `experiments/${expId}`));
  const data = snap.data() as Pick<ExperimentDoc, 'twinScene'> | undefined;
  return { twinScene: data?.twinScene ?? null };
}

/**
 * Change an experiment's visibility (owner-only). Thermometer/annotation sub-docs carry a
 * redundant `visibility` field (list rules cannot get() the parent), so they are updated in the
 * same pass — otherwise a newly public experiment's thermometers would stay unreadable to
 * viewers, whose load query filters `visibility in [public, unlisted]`. Rules are not filters:
 * even the owner's sub-doc list reads must be constrained (`ownerId == me`) to be provable,
 * matching the owner branch of the analyzer's loads. The parent doc is written LAST — it is the
 * access gate, so a sub-doc failure can't leave the experiment re-tiered while the UI reports
 * failure.
 *
 * `unfeature` clears the homepage `featured` flag in that same parent write — demoting a featured
 * experiment below Public must un-feature it (the "featured ⇒ public" invariant), and a single
 * write can't leave the two flags contradicting each other.
 */
export async function updateVisibility(
  expId: string,
  user: User,
  visibility: Visibility,
  opts?: { unfeature?: boolean },
): Promise<void> {
  const [thermometers, annotations] = await Promise.all([
    getDocs(query(collection(firebaseDatabase, `experiments/${expId}/thermometers`), where('ownerId', '==', user.id))),
    getDocs(query(collection(firebaseDatabase, `experiments/${expId}/annotations`), where('ownerId', '==', user.id))),
  ]);
  await Promise.all([...thermometers.docs, ...annotations.docs].map((d) => updateDoc(d.ref, { visibility })));
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), {
    visibility,
    ...(opts?.unfeature ? { featured: false } : {}),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Feature (or un-feature) an experiment on the site homepage. Staff-only, and only on the
 * caller's OWN experiments — the Firestore rules enforce both (a non-staff/non-owner write is
 * rejected). The homepage query is `featured == true && visibility == 'public'`, so featuring
 * requires the experiment to be public: if it isn't yet, promote it first (via updateVisibility,
 * which also mirrors the sub-doc visibility) so the rule's "featured ⇒ public" check passes and
 * viewers can actually read it. Un-featuring leaves visibility untouched. Returns whether the
 * experiment was promoted to public as a side effect, so the UI can say so.
 */
export async function setFeatured(
  expId: string,
  user: User,
  featured: boolean,
  currentVisibility?: Visibility,
): Promise<{ promotedToPublic: boolean }> {
  let promotedToPublic = false;
  if (featured && currentVisibility !== Visibility.Public) {
    await updateVisibility(expId, user, Visibility.Public);
    promotedToPublic = true;
  }
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), { featured, updatedAt: serverTimestamp() });
  return { promotedToPublic };
}

/** Edit a comment's text (owner-only under the rules: senderId == mongoId). */
export async function updateComment(expId: string, commentId: string, content: string): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}/comments/${commentId}`), { content });
}

/** Delete a comment (owner-only). A Function cascades to its replies. */
export async function deleteComment(expId: string, commentId: string): Promise<void> {
  await deleteDoc(doc(firebaseDatabase, `experiments/${expId}/comments/${commentId}`));
}

/** Add an image annotation (owner-only). visibility mirrors the experiment so viewers can read it. */
export async function addAnnotation(
  expId: string,
  user: User,
  annotation: {
    x: number;
    y: number;
    dx?: number;
    dy?: number;
    note: string;
    time?: { start: number; end: number };
    color?: string | null;
  },
  visibility: Visibility = Visibility.Unlisted,
): Promise<string> {
  const ref = await addDoc(collection(firebaseDatabase, `experiments/${expId}/annotations`), {
    ...annotation,
    ownerId: user.id,
    visibility,
  });
  return ref.id;
}

/** Edit an annotation's note text, position, offset, time window or colour (owner-only). A null colour
 *  clears it back to the default. */
export async function updateAnnotation(
  expId: string,
  annotationId: string,
  fields: Partial<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    note: string;
    time: { start: number; end: number };
    color: string | null;
  }>,
): Promise<void> {
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}/annotations/${annotationId}`), fields);
}

/** Delete an annotation (owner-only). */
export async function deleteAnnotation(expId: string, annotationId: string): Promise<void> {
  await deleteDoc(doc(firebaseDatabase, `experiments/${expId}/annotations/${annotationId}`));
}

/**
 * Write an annotation at a KNOWN id (owner-only) — used by undo to re-create a note that was deleted,
 * keeping its original id (unlike addAnnotation, which auto-generates one via addDoc). Reasserts
 * ownerId + visibility so the recreated doc satisfies the read rules just like the original.
 */
export async function setAnnotation(
  expId: string,
  annotationId: string,
  annotation: {
    x: number;
    y: number;
    dx?: number;
    dy?: number;
    note: string;
    time?: { start: number; end: number };
    color?: string | null;
  },
  user: User,
  visibility: Visibility = Visibility.Unlisted,
): Promise<void> {
  await setDoc(doc(firebaseDatabase, `experiments/${expId}/annotations/${annotationId}`), {
    ...annotation,
    ownerId: user.id,
    visibility,
  });
}

// Serialize T(r) transects for Firestore: an optional `name` must be written as null, never undefined
// (the default Firestore config rejects undefined field values — same reason thermometers use `name ?? null`).
// Reads treat null the same as absent (fall back to the positional "R1"/"R2" default).
// (What a later version put on a line — a shape this page does not know — rides along as it came:
// utils/lineProfile unknownLineFields.)
const serializeProfileLines = (lines: ProfileLine[]) =>
  lines.map((l) => ({
    ...unknownLineFields(l),
    id: l.id,
    name: l.name ?? null,
    // Its series colour, kept with it like its label (utils/sensorIdentity). Left off a line that has none.
    ...(typeof l.colorIndex === 'number' ? { colorIndex: l.colorIndex } : {}),
    x1: l.x1,
    y1: l.y1,
    x2: l.x2,
    y2: l.y2,
    // Calibrated real length for the gradient tool; null (not undefined) when uncalibrated. Reads treat
    // null the same as absent (the tool falls back to °/pixel). See ProfileLine.lengthCm.
    lengthCm: l.lengthCm ?? null,
    // A thermoprotractor's arc / a heat flow arrow's region, rebuilt field by field so nothing else rides
    // along. Left OFF a straight thermoruler altogether: its document is what it always was.
    // (The app's cleanArc: the six numbers, and its rings when it has more than the one.)
    ...(cleanArc(l.arc) ? { arc: cleanArc(l.arc) } : {}),
    // A folded thermoruler's path, rebuilt point by point (the app's cleanPath).
    ...(cleanPath(l.path) ? { path: cleanPath(l.path) } : {}),
    // (The app's cleanFlow: the region, its outline and how its arrows are drawn, where those are not the
    // defaults; nothing at all for a region that is not whole.)
    ...(cleanFlow(l.flow) ? { flow: cleanFlow(l.flow) } : {}),
    // The reading its label shows, and what a heat flow arrow lies on (ProfileLine.primary / .k): only
    // where there is something to keep — a line that shows what it always showed is written as it was.
    ...(typeof l.primary === 'string' && l.primary ? { primary: l.primary } : {}),
    ...(typeof l.k === 'number' && Number.isFinite(l.k) && l.k > 0 ? { k: l.k } : {}),
  }));

// Which of its readings a thermometer shows beyond its temperature (Thermometer.primary / .log), as its
// document keeps them: only where there is something to keep — a thermometer that shows its temperature
// alone is written with the fields it always had, and no others.
const thermometerPicksToKeep = (t: Pick<Thermometer, 'primary' | 'log'>) => ({
  ...(typeof t.primary === 'string' && t.primary ? { primary: t.primary } : {}),
  ...(Array.isArray(t.log) && t.log.length ? { log: t.log } : {}),
});

// A thermometer's document: the placement and what it shows, never the frame-dependent `value`.
const thermometerDocOf = (t: Thermometer, ownerId: string, visibility: Visibility) => ({
  id: t.id,
  name: t.name ?? null,
  // Which series colour it draws in, kept with it (utils/sensorIdentity); null = by its place.
  colorIndex: t.colorIndex ?? null,
  x: t.x,
  y: t.y,
  unit: t.unit,
  measuringAreaType: t.measuringAreaType ?? null,
  measuringAreaWidth: t.measuringAreaWidth ?? null,
  measuringAreaHeight: t.measuringAreaHeight ?? null,
  // (A ring is the ellipse above with its hole: written on a ring alone, so any other thermometer is
  // written as it always was — utils/thermometerSpot.ts isRing.)
  ...(isRing(t) ? { measuringAreaInner: ringInner(t.measuringAreaInner) } : {}),
  ...thermometerPicksToKeep(t),
  // Always a boolean, never undefined (Firestore rejects undefined): provenance of the placement.
  aiPlaced: t.aiPlaced ?? false,
  ownerId,
  visibility,
});

/**
 * Persist the current analysis (graph options + thermometer positions/areas) for an owned,
 * recording-sourced experiment. Thermometers are stored in the subcollection that the analyzer
 * reads on load; the frame-dependent `value` is intentionally not persisted. Thermometers removed
 * in-memory are passed in `deletedThermometerIds` so their subcollection docs are reconciled away —
 * otherwise a deleted thermometer would reappear on the next load.
 */
export async function saveAnalysis(
  expId: string,
  user: User,
  thermometers: Thermometer[],
  graphsOptions: number[],
  visibility: Visibility = Visibility.Unlisted,
  deletedThermometerIds: string[] = [],
  options: { markCustomThermometers?: boolean; chartSettings?: ChartSettings; profileLines?: ProfileLine[] } = {},
): Promise<void> {
  const expFields: Record<string, unknown> = { graphsOptions, updatedAt: serverTimestamp() };
  // Video sources re-derive their thermometers from the .wrk preset on load unless the doc is flagged
  // `customThermometers`; once the owner saves an edited set into the subcollection we set the flag so
  // load reads the subcollection instead (mirrors cloneExperimentById's videoHasCustomThermometers).
  // Recordings always read the subcollection, so the flag is a harmless no-op for them.
  if (options.markCustomThermometers) expFields.customThermometers = true;
  // Per-experiment chart display prefs (line width / symbols / grids / error bars / frame overlay), so
  // every viewer sees the owner's configured chart appearance. Passes the owner update rule (chartSettings
  // isn't a protected field). Omitted → the doc keeps whatever it had.
  if (options.chartSettings) expFields.chartSettings = options.chartSettings;
  // The T(r) transects (fractional endpoints), same owner-update path as chartSettings. Undefined → the
  // doc keeps whatever it had; an empty array persists "all lines deleted" (both are non-undefined-safe).
  if (options.profileLines) expFields.profileLines = serializeProfileLines(options.profileLines);
  await updateDoc(doc(firebaseDatabase, `experiments/${expId}`), expFields);
  await Promise.all([
    ...thermometers.map((t) =>
      setDoc(
        doc(firebaseDatabase, `experiments/${expId}/thermometers/${t.id}`),
        thermometerDocOf(t, user.id, visibility),
      ),
    ),
    ...deletedThermometerIds.map((id) => deleteDoc(doc(firebaseDatabase, `experiments/${expId}/thermometers/${id}`))),
  ]);
}

/**
 * The owner's recording had rate or area sensors in its `sensors` — instruments that are the thermometer
 * since 2026-12-18 (utils/thermometerSpot.ts): write the thermometers they became (`thermometers`) and the
 * list without them, together, so the recording holds each once. `rawSensors` is the document's list as it
 * came (what it holds of kinds this version does not know stays in it). Not a new version of the
 * recording: `updatedAt` is left alone, as when an instrument is moved. `markCustomThermometers`: a
 * video source, whose thermometers are read from its preset until the document says they are its own —
 * `thermometers` is then every one it has, the preset's with the new ones.
 */
export async function adoptRetiredSensors(
  expId: string,
  user: User,
  thermometers: Thermometer[],
  rawSensors: unknown,
  visibility: Visibility = Visibility.Unlisted,
  markCustomThermometers = false,
): Promise<void> {
  const batch = writeBatch(firebaseDatabase);
  thermometers.forEach((t) =>
    batch.set(
      doc(firebaseDatabase, `experiments/${expId}/thermometers/${t.id}`),
      thermometerDocOf(t, user.id, visibility),
    ),
  );
  batch.update(doc(firebaseDatabase, `experiments/${expId}`), {
    sensors: sensorsToKeep(cleanSensors(rawSensors), rawSensors),
    ...(markCustomThermometers ? { customThermometers: true } : {}),
  });
  await batch.commit();
}

/**
 * Record that the user viewed an experiment, into users/{uid}/history/{expId} (doc id == expId,
 * so re-viewing dedupes and bumps viewedAt). A denormalized snapshot lets the Recent page render
 * without re-reading each experiment.
 */
export async function recordHistory(user: User, experiment: Experiment): Promise<void> {
  // createdAt/updatedAt are server-set Timestamps that live on the doc and ride along when the
  // analyzer spreads ExperimentDoc into the runtime Experiment — read them via the doc shape.
  const docFields = experiment as unknown as ExperimentDoc;
  await setDoc(doc(firebaseDatabase, `users/${user.id}/history/${experiment.id}`), {
    viewedAt: serverTimestamp(),
    displayName: experiment.displayName,
    thumbnailURL: experiment.thumbnailURL ?? '',
    subject: experiment.subject ?? null,
    author: experiment.author ?? '',
    // Lets the Recent page link the author line to the owner's profile. Snapshots written
    // before this field existed simply render an unlinked author until the next view.
    ownerId: experiment.ownerId ?? null,
    description: experiment.description ?? '',
    // A clip's own length, not its parent's (the snapshot keeps no segments to count it from later).
    duration: listedDurationSec(experiment) ?? null,
    // A photo set's Recent card shows its photo count where a clip shows its duration.
    photoCount: experiment.photoCount ?? null,
    // A time-lapse's Recent card says so (its duration above is already the real span).
    timelapse: experiment.timelapse ?? null,
    createdAt: docFields.createdAt ?? null,
    updatedAt: docFields.updatedAt ?? null,
    sourceType: experiment.sourceType ?? null,
    recordingId: experiment.recordingId ?? null,
  });
}

/**
 * The photo-set fields a clone must carry, or the copy would open as an empty browser: the count
 * says how many frames the shared prefix holds, and the aligned arrays caption / palette each one.
 * Absent on every other source type (Firestore rejects `undefined`, so only present keys are set).
 */
function photoSetFields(src: {
  photoCount?: number;
  photoCapturedAt?: number[];
  photoTitles?: string[];
  photoPalettes?: (string | null)[];
  photoThermal?: boolean[];
  photoOrder?: number[];
  photoGridRects?: ({ x: number; y: number; width: number; height: number } | null)[];
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof src.photoCount === 'number') out.photoCount = src.photoCount;
  if (src.photoCapturedAt) out.photoCapturedAt = src.photoCapturedAt;
  if (src.photoTitles) out.photoTitles = src.photoTitles;
  if (src.photoPalettes) out.photoPalettes = src.photoPalettes;
  if (src.photoThermal) out.photoThermal = src.photoThermal;
  // The copy opens in the order the source was showing (its cover, thumbnailURL, is copied as is).
  if (src.photoOrder) out.photoOrder = src.photoOrder;
  // A fact of the frames the copy shares: which cells of each are the photo.
  if (src.photoGridRects) out.photoGridRects = src.photoGridRects;
  return out;
}

/**
 * The time-axis fields a copy or clip of a time-lapse must carry (docs/time-lapse-experiments.md): without
 * `timelapse` + `frameCount` the copy would play its frames as 1/5 s ticks and read a day as five minutes.
 * A clip's `segments` are recording-frame indices, so a clip keeps the parent's timelapse / frameCount
 * unchanged — its own span is what the player derives from its segments — and `duration` stays the
 * parent's, exactly as it already does for every clip. startedAt / complete are display facts of the
 * take and ride along — startedAt on any recording, it dates the copy's capture (utils/captureTime). Absent
 * on every other source type (Firestore rejects `undefined`).
 *
 * A CAMERA-TIMED take's marker rides along the same way (`timing: 'camera'` + its mean `fps`,
 * docs/time-lapse-experiments.md): the copy shares the source's frames, which have no data_N.png and
 * whose times are in frame-index.bin — without the marker the copy would ask Storage for renders that were
 * never uploaded and play its frames as 1/5 s ticks.
 *
 * `requires` rides along for the same reason (ExperimentDoc.requires): the copy's frames are the source's,
 * so an app that could not read the source cannot read the copy, and has to be told so by the copy too.
 */
function timelapseFields(src: {
  timelapse?: {
    intervalSec: number;
    plannedSec?: number;
    pausedSec?: number;
    pauses?: { startSec: number; endSec: number }[];
  };
  frameCount?: number;
  startedAt?: number;
  complete?: boolean;
  timing?: 'camera';
  fps?: number;
  requires?: string[];
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (src.timelapse) out.timelapse = src.timelapse;
  if (typeof src.frameCount === 'number') out.frameCount = src.frameCount;
  if (typeof src.startedAt === 'number') out.startedAt = src.startedAt;
  if (typeof src.complete === 'boolean') out.complete = src.complete;
  if (src.timing === 'camera') {
    out.timing = 'camera';
    if (typeof src.fps === 'number' && Number.isFinite(src.fps) && src.fps > 0) out.fps = src.fps;
  }
  if (Array.isArray(src.requires) && src.requires.length > 0) out.requires = [...src.requires];
  return out;
}

/** Recording and photo-set experiments keep their thermometers in the subcollection. */
const hasThermometerSubcollection = (t: ExperimentType | undefined): boolean =>
  t === ExperimentType.Recording || t === ExperimentType.Photos;

/**
 * Permanently delete an experiment doc (owner-only). Firestore does not cascade to subcollections, so the
 * onExperimentDeleted Cloud Function (functions/src/index.ts) fires on this delete and runs
 * db.recursiveDelete() over the doc's subtree (thermometers/annotations/comments/ratings/qaTurns) — they
 * are cleaned up server-side, not orphaned.
 */
export async function deleteExperiment(expId: string): Promise<void> {
  await deleteDoc(doc(firebaseDatabase, `experiments/${expId}`));
}

/**
 * Copy an experiment's annotations into a freshly cloned copy. Unlike thermometers — which only
 * recording-sourced experiments keep in a subcollection — annotations live in a subcollection for
 * EVERY source type, so this runs for any clone. Reads only the publicly readable (public/unlisted)
 * source notes, matching the annotations' read rule so cloning someone else's experiment isn't
 * permission-denied, then re-owns each note to the new owner as unlisted (mirroring the copy's
 * visibility) under the same doc id.
 */
async function copyAnnotations(sourceExpId: string, newExpId: string, user: User): Promise<void> {
  const annos = await getDocs(
    query(
      collection(firebaseDatabase, `experiments/${sourceExpId}/annotations`),
      where('visibility', 'in', [Visibility.Public, Visibility.Unlisted]),
    ),
  ).catch(() => null);
  if (!annos) return;
  await Promise.all(
    annos.docs.map((d) => {
      const a = d.data();
      return setDoc(doc(firebaseDatabase, `experiments/${newExpId}/annotations/${d.id}`), {
        ...a,
        ownerId: user.id,
        visibility: Visibility.Unlisted,
      });
    }),
  );
}

/**
 * Live (in-analyzer) edits to copy into a clone instead of re-reading the Firestore source —
 * so the viewer's local sandbox changes (moved / added / deleted thermometers, edited notes) are
 * preserved. Omitted (classroom copies made outside the analyzer) → fall back to the source copy.
 */
export interface CloneLiveState {
  thermometers?: Thermometer[];
  annotations?: Annotation[];
  // The viewer's live T(r) transects (experimentMap[id].profileLines) so a "Save to My Experiments" keeps
  // them, like their thermometers/annotations. Undefined = not provided (fall back to the source doc's).
  profileLines?: ProfileLine[];
  // The Process settings as the analyzer has them (experimentMap[id]'s two keys): a visitor's own, kept
  // by the Process panel's Done for their visit, so the copy opens as they left it — the site's "save as
  // a new file". Both keys absent = nothing is processed. Undefined = not provided (the source doc's).
  processed?: AdjustedExperiment;
}

/** Persist live thermometer placements to a clone — the same whitelist as saveAnalysis (the
 *  frame-dependent `value` is intentionally not stored). */
async function writeThermometers(newExpId: string, thermometers: Thermometer[], user: User): Promise<void> {
  await Promise.all(
    thermometers.map((t) =>
      // (Provenance survives the clone — a probe the Lab Assistant placed must not arrive on the copy
      // re-attributed to the student — and so does the probe's name: both are in the whitelist.)
      setDoc(
        doc(firebaseDatabase, `experiments/${newExpId}/thermometers/${t.id}`),
        thermometerDocOf(t, user.id, Visibility.Unlisted),
      ),
    ),
  );
}

/** Persist live annotations to a clone, re-owned and unlisted under the same doc id. Omits any
 *  undefined optional field (Firestore rejects undefined values). */
async function writeAnnotations(newExpId: string, annotations: Annotation[], user: User): Promise<void> {
  await Promise.all(
    annotations.map((a) => {
      const data: Record<string, unknown> = {
        x: a.x,
        y: a.y,
        note: a.note,
        ownerId: user.id,
        visibility: Visibility.Unlisted,
      };
      if (a.dx !== undefined) data.dx = a.dx;
      if (a.dy !== undefined) data.dy = a.dy;
      if (a.time !== undefined) data.time = a.time;
      if (a.color != null) data.color = a.color;
      return setDoc(doc(firebaseDatabase, `experiments/${newExpId}/annotations/${a.id}`), data);
    }),
  );
}

/** What a clone produced: the new experiment's id, and whether its source's digital twin failed to
 *  come along (false when there was none to copy — only a real loss sets it). */
export interface CloneResult {
  id: string;
  twinCopyFailed: boolean;
}

/**
 * Clone an experiment into a new unlisted, user-owned doc given only the source id — fetching
 * the source doc straight from Firestore. References only — no thermal binary is duplicated.
 * `live` carries the analyzer's in-memory thermometers/annotations so a "Save to My Experiments"
 * keeps the viewer's local edits; without it (the classroom workspace copying a teacher's material)
 * thermometers and annotations are copied from the Firestore source instead.
 *
 * The whole analysis travels, not just the frames: probes, notes, transects, chapters, chart prefs —
 * and the digital twin, whose 3D model is copied by a Function at the end (see copyTwinScene).
 */
export async function cloneExperimentById(
  sourceExpId: string,
  user: User,
  title?: string,
  live?: CloneLiveState,
): Promise<CloneResult> {
  // Publishing anything of the user's own needs the UGC terms record firestore.rules asks for.
  // Asked again here, not only at sign-in, for the session that predates the record: without it
  // the first save after the rule goes live is a bare permission-denied with nothing on the page
  // able to explain why.
  await ensureUgcConsent(user.id).catch((e) => console.warn('could not record UGC consent', e));
  const srcSnap = await getDoc(doc(firebaseDatabase, `experiments/${sourceExpId}`));
  if (!srcSnap.exists()) throw new Error('Source recording not found.');
  const src = srcSnap.data() as ExperimentDoc;

  const segments = src.segments?.length ? src.segments : null;
  const sourceType = src.sourceType ?? ExperimentType.Recording;
  // Someone else's copy of an experiment with a pinned opening view starts from that view — what they
  // saw — wherever the analyzer didn't hand over live edits; the owner's own copy starts from the working
  // state (null here) and carries the pinned view along below.
  const pinned = presentationAsWorkingState(src, user.id);
  // The viewer's live transects when the analyzer provided them (an empty array means they deleted all),
  // else the pinned view's, else the source doc's. Serialized on write (name → null) below.
  const clonedProfileLines = live?.profileLines ?? pinned?.profileLines ?? src.profileLines;
  const clonedChartSettings = pinned ? pinned.chartSettings : src.chartSettings;
  // The sensors as the analyzer has them when it is what asked (the viewer's own changes, on top of the
  // pinned view it opened on), else the pinned view's, else the source's.
  // (With what the list holds of kinds this version does not know, as it came: sensorsToKeep.)
  const storeSensors = useCommonStore.getState().experimentMap.get(sourceExpId)?.sensors;
  const rawSensors = (live ? storeSensors : undefined) ?? pinned?.sensors ?? storeSensors ?? src.sensors;
  const clonedSensors = sensorsToKeep(cleanSensors(rawSensors), rawSensors);
  // A video clone keeps its thermometers in the subcollection — and is flagged so load reads them
  // instead of re-deriving the defaults from the .wrk preset — whenever the analyzer hands over its
  // live placements (snapshotting the viewer's edits, even an empty set if they deleted them all), the
  // copy starts from a pinned view (whose thermometers are written there), or the source video was
  // itself already saved with custom thermometers.
  const videoHasCustomThermometers =
    sourceType === ExperimentType.Video &&
    (live?.thermometers !== undefined || !!pinned || src.customThermometers === true);
  const data: Record<string, unknown> = {
    sourceType,
    ownerId: user.id,
    visibility: Visibility.Unlisted,
    displayName: title?.trim() || `Copy of ${src.displayName ?? ''}`,
    author: user.displayName ?? src.author ?? '',
    description: src.description ?? '',
    subject: src.subject ?? null,
    duration: src.duration ?? 0,
    date: new Date().toLocaleString(),
    thumbnailURL: src.thumbnailURL ?? '',
    graphsOptions: pinned ? pinned.graphsOptions : (src.graphsOptions ?? []),
    // Carry the source's chart display prefs forward so a copy/clip opens looking the same (omit when
    // absent — Firestore rejects `undefined`).
    ...(clonedChartSettings ? { chartSettings: clonedChartSettings } : {}),
    // And where the source was left (the frame, the 3D surface): the copy opens just as its source does.
    ...(pinned ? { savedView: pinned.savedView } : src.savedView ? { savedView: src.savedView } : {}),
    // The owner's own copy keeps the opening view they pinned, so its link shows the same moment; a
    // visitor's copy has none — the pinned view IS its working state (the fields above).
    ...(!pinned && src.presentation ? { presentation: src.presentation } : {}),
    thermalUnit: src.thermalUnit ?? TemperatureUnit.celsius,
    // Carry the source's palette forward so a copy/clip keeps its exact scale-bar ramp (omit when absent —
    // Firestore rejects `undefined` fields).
    ...(src.palette ? { palette: src.palette } : {}),
    ...(src.paletteSource ? { paletteSource: src.paletteSource } : {}),
    // The footage's capture setup is a fact of the frames, so a copy/clip keeps it.
    ...(src.cameraModel ? { cameraModel: src.cameraModel } : {}),
    ...(src.phoneOs ? { phoneOs: src.phoneOs } : {}),
    // The phone's attitude at record start — a fact of the frames like the camera model. (The twin itself
    // is copied server-side after the doc exists, copyTwinScene below, since the rules bar client writes
    // to it.)
    ...(src.capturePose ? { capturePose: src.capturePose } : {}),
    // Carry the T(r) transects — the viewer's live edits when the analyzer provided them (an empty array
    // means they deleted all), else the source doc's. Fractional coords → trim-safe, like thermometers.
    ...(clonedProfileLines ? { profileLines: serializeProfileLines(clonedProfileLines) } : {}),
    // And the virtual sensors (positions are fractions of the frame, so a copy keeps them as they are):
    // the ones on the frame now where the analyzer has this recording open — a visitor's own — else the
    // source document's.
    ...(clonedSensors.length ? { sensors: clonedSensors } : {}),
    trash: false,
    isRaw: !segments,
    segments,
    // Provenance marker: this doc is a copy, not an original recording (isRaw alone can't tell: an
    // untrimmed copy is isRaw too).
    clonedFrom: sourceExpId,
    ratingSum: 0,
    ratingCount: 0,
    viewCount: 0,
    commentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (src.name) data.name = src.name;
  if (src.recordingId) data.recordingId = src.recordingId;
  Object.assign(data, photoSetFields(src));
  Object.assign(data, timelapseFields(src));
  // The Process settings the capture was uploaded with: the copy shares the source's frames, which are
  // the capture as made, so without them it would open unprocessed. (The analyzer's, where it handed
  // them over: what the viewer's own Process panel was left at.)
  Object.assign(data, adjustFieldsOf(live?.processed ?? src));
  if (videoHasCustomThermometers) data.customThermometers = true;
  // Carry the owner's chapters. recordingIndex is recording-frame space, so a full copy keeps them valid;
  // out-of-range ones (after a re-trim) are just hidden by the strip's reachability filter.
  if (src.keyMoments?.length) data.keyMoments = src.keyMoments;

  const ref = await addDoc(collection(firebaseDatabase, 'experiments'), data);

  // Thermometers: recording / photo-set sources always keep them in a subcollection; video sources
  // keep them only when flagged above (else they re-derive from the .wrk preset on load). Either way,
  // take the analyzer's live placements (local edits included) when provided, else copy the source's
  // readable subcollection placements.
  if (hasThermometerSubcollection(sourceType) || videoHasCustomThermometers) {
    if (live?.thermometers) {
      await writeThermometers(ref.id, live.thermometers, user);
    } else if (pinned) {
      // The pinned view's placements, not the owner's working set (which this visitor never saw — and
      // the rules may not even let them read). `value` is frame-dependent and never stored anyway.
      // (With the thermometers its rate and area sensors are now: utils/thermometerSpot.ts.)
      const placed = pinned.thermometers.map((t) => ({ ...t, value: 0 }));
      await writeThermometers(
        ref.id,
        [...placed, ...thermometersOfRetiredSensors(pinned.sensors ?? src.sensors, placed)],
        user,
      );
    } else {
      const therms = await getDocs(
        query(
          collection(firebaseDatabase, `experiments/${sourceExpId}/thermometers`),
          where('visibility', 'in', [Visibility.Public, Visibility.Unlisted]),
        ),
      ).catch(() => null);
      if (therms) {
        await Promise.all(
          therms.docs.map((d) =>
            setDoc(doc(firebaseDatabase, `experiments/${ref.id}/thermometers/${d.id}`), {
              ...d.data(),
              ownerId: user.id,
              visibility: Visibility.Unlisted,
            }),
          ),
        );
        // A source its owner has not opened since its rate and area sensors became thermometers still
        // lists them as sensors: the copy is given the thermometers they are (utils/thermometerSpot.ts).
        await writeThermometers(
          ref.id,
          thermometersOfRetiredSensors(
            src.sensors,
            therms.docs.map((d) => ({ ...(d.data() as Thermometer), id: d.id })),
          ),
          user,
        );
      }
    }
  }

  // Annotations belong to every source type: take the analyzer's live notes (local edits included)
  // when provided, else the pinned view's, else copy the source's readable notes.
  const clonedAnnotations = live?.annotations ?? pinned?.annotations;
  if (clonedAnnotations) {
    await writeAnnotations(ref.id, clonedAnnotations, user);
  } else {
    await copyAnnotations(sourceExpId, ref.id, user);
  }

  // The digital twin last: it is the one analysis the client may not write (the rules reserve twinScene
  // for the Functions that derive it), so a Function copies the source's record onto the new doc. Its
  // failure must not undo an otherwise complete copy — the caller is told instead, so a lost twin is
  // said out loud rather than discovered later in an empty 3D tab.
  let twinCopyFailed = false;
  if (src.twinScene) {
    try {
      await copyTwinScene(ref.id, sourceExpId);
    } catch (e) {
      console.error('failed to copy the digital twin onto the new experiment', e);
      twinCopyFailed = true;
    }
  }

  return { id: ref.id, twinCopyFailed };
}

/**
 * Clone an experiment into a new private, user-owned doc. References only — no thermal binary
 * is copied; `name`/`recordingId`/`segments` point at the same Storage objects as the source.
 * Returns the new experiment id. See docs/telelab-migration.md §4 (clone = refs only).
 */
export async function cloneExperiment(
  source: Experiment,
  user: User,
  segmentsOverride?: Segment[],
  title?: string,
): Promise<string> {
  await ensureUgcConsent(user.id).catch((e) => console.warn('could not record UGC consent', e));
  // A trimmed clip carries the new segments and is no longer "raw"; a plain copy keeps the source's.
  const segments = segmentsOverride?.length ? segmentsOverride : source.segments?.length ? source.segments : null;
  const data: Record<string, unknown> = {
    sourceType: source.sourceType ?? ExperimentType.Video,
    ownerId: user.id,
    // Clips default to unlisted so their shared links open for logged-out viewers. The
    // visibility field + Firestore rules stay in place for a future per-clip privacy toggle.
    visibility: Visibility.Unlisted,
    displayName:
      title?.trim() || (segmentsOverride?.length ? `Clip of ${source.displayName}` : `Copy of ${source.displayName}`),
    author: user.displayName ?? source.author ?? '',
    description: source.description ?? '',
    subject: source.subject ?? null,
    duration: source.duration ?? 0,
    date: new Date().toLocaleString(),
    thumbnailURL: source.thumbnailURL ?? '',
    graphsOptions: source.graphsOptions ?? [],
    thermalUnit: source.thermalUnit ?? TemperatureUnit.celsius,
    // Carry the source's chart display prefs + palette forward so a copy/clip opens looking the same
    // (omit when absent — Firestore rejects `undefined` fields).
    ...(source.chartSettings ? { chartSettings: source.chartSettings } : {}),
    // Where the source was left, too — minus the frame when this is a trimmed clip: a frame index counts
    // in the player space of the clip's own segments, so the source's would point at some other instant.
    ...(source.savedView
      ? { savedView: segmentsOverride?.length ? { ...source.savedView, frame: null } : source.savedView }
      : {}),
    // Not the pinned opening view (presentation): its frame counts in the source's player space too, and
    // a visitor's store experiment already carries the pinned view as the working fields above.
    ...(source.palette ? { palette: source.palette } : {}),
    ...(source.paletteSource ? { paletteSource: source.paletteSource } : {}),
    // The footage's capture setup is a fact of the frames, so a copy/clip keeps it.
    ...(source.cameraModel ? { cameraModel: source.cameraModel } : {}),
    ...(source.phoneOs ? { phoneOs: source.phoneOs } : {}),
    // Carry the T(r) transects forward (fractional coords → trim-safe, like thermometer positions).
    ...(source.profileLines?.length ? { profileLines: serializeProfileLines(source.profileLines) } : {}),
    ...(sensorsToKeep(cleanSensors(source.sensors), source.sensors).length
      ? { sensors: sensorsToKeep(cleanSensors(source.sensors), source.sensors) }
      : {}),
    trash: false,
    isRaw: !segments,
    segments,
    // Provenance marker: this doc is a copy/clip, not an original recording (isRaw alone can't tell:
    // an untrimmed copy is isRaw too).
    clonedFrom: source.id,
    ratingSum: 0,
    ratingCount: 0,
    viewCount: 0,
    commentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (source.name) data.name = source.name;
  if (source.recordingId) data.recordingId = source.recordingId;
  Object.assign(data, photoSetFields(source));
  // (As cloneExperimentById: a copy or a clip opens processed as its source does.)
  Object.assign(data, adjustFieldsOf(source));
  Object.assign(data, timelapseFields(source));
  // Carry the owner's chapters (recording-frame space). A trimmed clip may drop some of them out of
  // range, but the strip's reachability filter hides those rather than seeking to the wrong frame.
  if (source.keyMoments?.length) data.keyMoments = source.keyMoments;

  const ref = await addDoc(collection(firebaseDatabase, 'experiments'), data);

  // Recording / photo-set experiments keep thermometers in a subcollection; copy the live placements
  // from the analyzer store (local edits included). Video experiments derive thermometers from the
  // .wrk preset on load, so there is nothing to copy.
  if (hasThermometerSubcollection(source.sourceType)) {
    const thermometerMap = useCommonStore.getState().thermometerMap;
    const thermometers = (source.thermometersId ?? [])
      .map((tid) => thermometerMap.get(tid))
      .filter((t): t is Thermometer => !!t);
    await writeThermometers(ref.id, thermometers, user);
  }

  // Annotations belong to every source type: use the analyzer's live notes (local edits included),
  // falling back to the source's readable notes if none were mirrored.
  const liveAnnotations = useCommonStore.getState().analyzerAnnotations.get(source.id);
  if (liveAnnotations) {
    await writeAnnotations(ref.id, liveAnnotations, user);
  } else {
    await copyAnnotations(source.id, ref.id, user);
  }

  return ref.id;
}
