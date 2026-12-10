import React, { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { Modal, Form, Input, InputNumber, Row, Col } from 'antd';
import useCommonStore, { FrameSelection, frameSelectionSize } from '../../../stores/common';
import { firebaseDatabase } from '../../../services/firebase';
import { Annotation, Visibility } from '../../../types';
import { addAnnotation, deleteAnnotation, setAnnotation, updateAnnotation } from '../../../services/experiments';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { annotationRegistry, AnnotationInfo } from '../../../components/aiChat/annotationRegistry';
import { windowFromPlaces, windowToPlaces } from '../../../utils/photoOrder';
import { confirmDelete as confirmDeleteShared, deleteSelectedLabel } from '../thermometers/playerContextMenu';
import { confirmDeleteFrameItems, isToggleClick } from '../frameItemSelection';
import { annotationColorOf } from './annotationColor';
import { placeTurnedAnnotationText } from './annotationPlacement';
import { framePointAt } from '../../../measure/framePointer';
import { inverseRotation, rotateVector, type PictureRotation } from '../../../measure/core/pictureRotation';
import { AnnotationColorRow } from './annotationColorRow';
import RenameInput from '../../../components/renameInput';

const WRAPPER_ID = 'annotations-wrapper';

// How far the bottom of a note's text stands above the end of its line, in px: the text's baseline is
// 6 px above it (the callout's dy={-6}) and the descenders hang about 4 below the baseline. Used to keep
// the whole text inside the frame (annotationPlacement.ts).
const TEXT_LIFT = 2;

// Arrow-key nudge direction per key (the selected notes move by a 1% step).
const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

// Imperative handle so the toolbar's "Add Annotation" button can open the add dialog (telelab parity),
// the player's right-click menu can clear every annotation at once, and deleting a frame selection can
// remove the notes in it (the notes are this component's state).
export interface AnnotationsHandle {
  // `pos` (a [0,1] anchor) drops the new note where the user right-clicked; omitted → centre default.
  add: (pos?: { x: number; y: number }) => void;
  deleteAll: () => void;
  // Remove these notes straight away (the caller has already asked).
  remove: (ids: string[]) => void;
  // Every note's id (the right-click menu's "Clear all" takes them with the thermometers and lines).
  ids: () => string[];
}

interface Props {
  expId: string;
  ownerId?: string;
  visibility?: Visibility;
  // The notes of the owner's pinned opening view (experiment.presentation.annotations): a visitor starts
  // from these instead of the source's notes — the owner's working set, which is theirs. The owner
  // ignores them. Absent → the source's notes, as always.
  pinned?: Annotation[];
  // Current playback position / clip length in seconds (drives the time-window visibility).
  currentTime?: number;
  duration?: number;
  // What the window's numbers count. A photo set has no clock: the player passes the 1-based photo
  // number as currentTime and the photo count as duration, and the editor labels the fields as photos
  // rather than seconds. Default 'seconds'.
  timeUnit?: 'seconds' | 'photos';
  // A photo set's viewing order (utils/photoOrder). Windows stay stored — and currentTime stays — in
  // capture numbers, so a note keeps to its photo when the owner reorders the set; the dialog shows and
  // takes them as the strip's "Photo k" places instead.
  photoOrder?: number[];
  // Reports the count of deletable annotations (any, for a signed-in user) so the player can disable
  // "Delete all annotations" when there are none / a signed-out visitor can't edit them.
  onCountChange?: (count: number) => void;
  // Called when a callout takes over a pointer interaction (select/drag or right-click menu), so the
  // player can shut its own right-click menu — which rc-dropdown would otherwise leave open, since it
  // only auto-hides a contextMenu menu on a left click and the callout stops propagation.
  onCloseContextMenu?: () => void;
  // Which way up the frame is shown (measure/core/pictureRotation.ts; the image player's FrameTurn turns
  // this overlay with the picture). The notes are stored, laid out and dragged in the frame as stored;
  // what is said in the picture AS SEEN goes through this: a note's text stands upright and is fitted
  // into the picture as seen, an arrow key nudges the way it points, a new note's text starts below-left.
  // Absent = upright (the video player).
  rotation?: PictureRotation;
}

// Where a note's text stands from its anchor when nothing says: below-left of it in the picture as seen
// (a new note, and — a little nearer — a note from before offsets were stored), as fractions of the frame
// as stored.
const offsetAsStored = (dx: number, dy: number, rotation: PictureRotation) =>
  rotateVector(dx, dy, inverseRotation(rotation));

// id === null means the dialog is creating a new annotation (telelab's "Add Annotation" flow).
// x/y are the [0,1] anchor for a new note (from a right-click); absent → centre default on save.
// color: the callout's colour, null for the default (annotationColor.ts).
type Draft = {
  id: string | null;
  note: string;
  start: number;
  end: number;
  x?: number;
  y?: number;
  color: string | null;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Persisted annotation fields (no undefined — omit absent optionals so Firestore never sees `undefined`).
// The colour is always written, as null when there is none: an undo of a recolour must clear it, and an
// update that omitted the field would leave the old colour in place.
const annoData = (a: Annotation) => {
  const data: {
    x: number;
    y: number;
    dx?: number;
    dy?: number;
    note: string;
    time?: { start: number; end: number };
    color: string | null;
  } = { x: a.x, y: a.y, note: a.note, color: a.color ?? null };
  if (a.dx != null) data.dx = a.dx;
  if (a.dy != null) data.dy = a.dy;
  if (a.time) data.time = a.time;
  return data;
};

// Whether two annotations have the same persisted geometry / text / window / colour (for the undo Firestore diff).
const annoEqual = (a: Annotation, b: Annotation) =>
  a.x === b.x &&
  a.y === b.y &&
  (a.dx ?? null) === (b.dx ?? null) &&
  (a.dy ?? null) === (b.dy ?? null) &&
  a.note === b.note &&
  (a.time?.start ?? null) === (b.time?.start ?? null) &&
  (a.time?.end ?? null) === (b.time?.end ?? null) &&
  (a.color ?? null) === (b.color ?? null);

/**
 * Telelab-style annotation overlay: each note is an SVG callout (anchor dot + connector line +
 * underlined text, in the note's own colour). Anyone (signed-out visitors included) can drag the note or
 * the anchor, Shift / Ctrl / ⌘-click to select several (thermometers and lines included), nudge the
 * selected ones with the arrow keys, right-click a callout for Edit / Delete, add via a dialog (text +
 * time window + colour) and recolour or reword via that same dialog. Those edits persist to the source only for the owner;
 * everyone else's are a local sandbox kept by cloning. Notes are filtered by the time window.
 */
const Annotations = forwardRef<AnnotationsHandle, Props>(
  (
    {
      expId,
      ownerId,
      visibility,
      pinned,
      currentTime = 0,
      duration = 0,
      timeUnit = 'seconds',
      photoOrder,
      onCountChange,
      onCloseContextMenu,
      rotation = 0,
    },
    ref,
  ) => {
    const user = useCommonStore((state) => state.user);
    // Anyone — including signed-out visitors — can manipulate annotations locally (the analyzer is a
    // sandbox, like the thermometers). Only the owner's edits persist to the source; everyone else
    // keeps their work by cloning. `isOwner` gates the writes to Firestore.
    const isOwner = !!user && user.id === ownerId;
    // Select / drag / right-click annotations on ANY toolbar page (telelab parity) — not just the
    // annotate page. The annotate page only adds the Add / Reword buttons.
    const interactive = true;

    // Whole-second video length, used as BOTH the default end time and the InputNumber max so the
    // default never exceeds max (a raw float would, making antd render the value red as out-of-range).
    const maxTime = Math.max(0, Math.round(duration));
    const windowLabels =
      timeUnit === 'photos'
        ? { start: 'From photo #', end: 'To photo #' }
        : { start: 'Start time (s)', end: 'End time (s)' };

    // A visitor on an experiment with a pinned opening view starts from its notes (copies — the pinned list
    // is the experiment's, and these are about to be dragged), in place from the first render. Seeding them
    // from the load effect instead would let the store mirror below publish the empty list of that same
    // commit first, and the notes arriving after it would read as the visitor's own edit (a false "your
    // changes stay on this page" banner, an undo step). The pinned list is read once, like the fetch: the
    // experiment is reloaded whole when it should change (a Reset, the owner signing in), which remounts this.
    const pinnedStart = !isOwner && pinned ? pinned : null;
    const [items, setItems] = useState<Annotation[]>(() => pinnedStart?.map((a) => ({ ...a })) ?? []);
    // The selected notes: the store's frame selection, shared with the thermometers and lines.
    const selectedIds = useCommonStore((s) => s.frameSelection.annotations);
    const notesHidden = useCommonStore((s) => !!s.hiddenOnFrame[expId]?.includes('annotations'));
    const [draft, setDraft] = useState<Draft | null>(null);
    // Only surface the empty-note error after a submit attempt, not while the dialog first opens.
    const [noteError, setNoteError] = useState(false);
    // Right-click context menu (Edit / Delete) anchored at the cursor. `several`: the multi-selection the
    // note was part of when right-clicked — the menu then only deletes it all.
    const [menu, setMenu] = useState<{ id: string; x: number; y: number; several: FrameSelection | null } | null>(null);

    const svgRef = useRef<SVGSVGElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    // The overlay's own size in px (its layout size, which is what the SVG's coordinates count in), kept
    // up to date as the player resizes. A note's text is fitted into it when drawn, so no text is ever
    // outside the frame where it could not be grabbed (annotationPlacement.ts). Null until measured: the
    // notes are then drawn where their offsets say, as they always were.
    const wrapperRef = useRef<HTMLDivElement>(null);
    const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);
    const frameRef = useRef(frame);
    frameRef.current = frame;
    useLayoutEffect(() => {
      const el = wrapperRef.current;
      if (!el) return;
      const measure = () => {
        const width = el.clientWidth;
        const height = el.clientHeight;
        setFrame((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }, []);
    // True once the initial Firestore load has populated `items`. The store mirror below waits on it
    // so the pre-load empty array is never mirrored — otherwise an immediate clone would save no notes.
    const loadedRef = useRef(!!pinnedStart);

    useEffect(() => {
      // The pinned notes are already in place (see `items`); the source's are the owner's working set.
      if (!isOwner && pinned) return;
      let active = true;
      (async () => {
        try {
          // "Rules are not filters": filter the list to match the read rule (own docs, or public),
          // otherwise an unfiltered list on a per-doc-data rule is rejected with permission-denied.
          const coll = collection(firebaseDatabase, `experiments/${expId}/annotations`);
          const q = isOwner
            ? query(coll, where('ownerId', '==', ownerId))
            : query(coll, where('visibility', 'in', [Visibility.Public, Visibility.Unlisted]));
          const snap = await getDocs(q);
          if (active) {
            loadedRef.current = true;
            setItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Annotation, 'id'>) })));
          }
        } catch (e) {
          console.error('failed to load annotations', e);
        }
      })();
      return () => {
        active = false;
      };
      // Keyed on isOwner, NOT the whole user: a non-owner signing in (the common sandbox case — a
      // visitor playing with a showcase's annotations) must not re-run this fetch, or it would clobber
      // their unsaved local edits. Only an owner⇄non-owner transition changes which notes are visible
      // and warrants a reload. (Reading `user` directly would re-fetch on every sign-in and lose edits.)
    }, [expId, ownerId, isOwner, pinned]);

    // Mirror the live notes into the store so a clone ("Save to My Experiments" / "Save clip") can
    // include the viewer's local sandbox edits — these notes are component state and aren't otherwise
    // visible to the clone service. Only after the initial load (loadedRef) so a not-yet-loaded empty
    // list can't wipe the copy's notes; the clone falls back to copying the source when nothing is set.
    useEffect(() => {
      if (!loadedRef.current) return;
      useCommonStore.getState().setAnalyzerAnnotations(expId, items);
    }, [expId, items]);

    // ---- Undo/redo restore bridge ----
    // The analyzer history layer (Ctrl+Z) restores annotations by writing them into analyzerAnnotations
    // and bumping annotationsRestoreNonce. Reload the notes from the store; for the owner, reconcile
    // Firestore so the restore survives a reload (a non-owner's notes are sandbox-only, never written).
    // The ref-gated nonce skips the initial mount (no restore has happened yet). `items` here is the
    // pre-restore list — the render fires before setItems below — so it's the correct diff baseline.
    const restoreNonce = useCommonStore((s) => s.annotationsRestoreNonce);
    const prevRestoreNonceRef = useRef(restoreNonce);
    useEffect(() => {
      if (prevRestoreNonceRef.current === restoreNonce) return;
      prevRestoreNonceRef.current = restoreNonce;
      const target = useCommonStore.getState().analyzerAnnotations.get(expId) ?? [];
      if (isOwner && user) {
        const nextById = new Map(target.map((a) => [a.id, a]));
        const curById = new Map(items.map((a) => [a.id, a]));
        items.forEach((a) => {
          if (!nextById.has(a.id))
            deleteAnnotation(expId, a.id).catch((e) => console.error('undo: delete annotation', e));
        });
        target.forEach((a) => {
          const prev = curById.get(a.id);
          if (!prev)
            setAnnotation(expId, a.id, annoData(a), user, visibility).catch((e) =>
              console.error('undo: restore annotation', e),
            );
          else if (!annoEqual(prev, a))
            updateAnnotation(expId, a.id, annoData(a)).catch((e) => console.error('undo: update annotation', e));
        });
      }
      setItems(target.map((a) => ({ ...a })));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [restoreNonce]);

    // Keep the selection to notes that exist: one deleted (here, by an undo, or by a reload) leaves it.
    useEffect(() => {
      const present = new Set(items.map((a) => a.id));
      const gone = useCommonStore.getState().frameSelection.annotations.filter((id) => !present.has(id));
      if (gone.length) useCommonStore.getState().deselectFrameItems('annotations', gone);
    }, [items]);

    const patchLocal = (id: string, fields: Partial<Annotation>) =>
      setItems((prev) => prev.map((a) => (a.id === id ? { ...a, ...fields } : a)));

    // Apply a drag / keyboard nudge (optimistic local update first). Persisted to the source only for
    // the owner; a non-owner's change stays local until they clone the experiment.
    const persist = (id: string, fields: Partial<Annotation>) => {
      patchLocal(id, fields);
      if (isOwner) updateAnnotation(expId, id, fields).catch((e) => console.error('failed to update annotation', e));
    };

    // Remove notes (optimistic local update first); deleted at the source only for the owner.
    const removeMany = (ids: string[]) => {
      const drop = new Set(ids);
      const doomed = items.filter((a) => drop.has(a.id));
      if (doomed.length === 0) return;
      setItems((prev) => prev.filter((a) => !drop.has(a.id)));
      if (isOwner) {
        doomed.forEach((a) =>
          deleteAnnotation(expId, a.id).catch((e) => console.error('failed to delete annotation', e)),
        );
      }
    };
    // Called after a confirm closes, so route through the latest render's notes.
    const removeManyRef = useRef(removeMany);
    removeManyRef.current = removeMany;
    const remove = (id: string) => removeManyRef.current([id]);

    const confirmDelete = (id: string) => confirmDeleteShared('Delete this annotation?', () => remove(id));

    // Clear all annotations at once (player's right-click "Delete all annotations"), asking first.
    const deleteAll = () => {
      if (items.length === 0) return;
      confirmDeleteShared(
        'Clear all annotations?',
        () => removeManyRef.current(items.map((a) => a.id)),
        undefined,
        'Clear',
      );
    };

    // Keep the player's "Delete all annotations" enablement in sync (anyone can clear them locally).
    useEffect(() => {
      onCountChange?.(items.length);
    }, [items, onCountChange]);

    // "Add Annotation" opens the dialog for a new note (id === null); it's created on OK. `pos`
    // (from a right-click) becomes the new note's anchor, so it lands where the user clicked.
    const onAdd = (pos?: { x: number; y: number }) => {
      setNoteError(false);
      setDraft({ id: null, note: '', start: 0, end: maxTime, x: pos?.x, y: pos?.y, color: null });
    };

    // Always invoke the latest handlers (avoids a stale closure captured at mount).
    const onAddRef = useRef(onAdd);
    onAddRef.current = onAdd;
    const deleteAllRef = useRef(deleteAll);
    deleteAllRef.current = deleteAll;
    const itemsRef = useRef(items);
    itemsRef.current = items;
    useImperativeHandle(
      ref,
      () => ({
        add: (pos) => onAddRef.current(pos),
        deleteAll: () => deleteAllRef.current(),
        remove: (ids) => removeManyRef.current(ids),
        ids: () => itemsRef.current.map((a) => a.id),
      }),
      [],
    );

    // Programmatic add / edit / list / remove for the Lab Assistant (the global AI widget), reusing the
    // SAME owner→Firestore / non-owner→sandbox persistence as the dialog. Published via annotationRegistry
    // (like playerRegistry) and routed through a latest-ref so the once-registered controller always sees
    // the current items/handlers. Cleared on unmount.
    const agentAdd = async (a: { x: number; y: number; note: string; startSec?: number; endSec?: number }) => {
      const note = a.note.trim();
      if (!note) return null;
      const start = Math.max(0, a.startSec ?? 0);
      const end = Math.max(start, a.endSec ?? maxTime);
      const drafted = { x: clamp(a.x, 0, 1), y: clamp(a.y, 0, 1), dx: -0.08, dy: 0.14, note, time: { start, end } };
      if (isOwner && user) {
        try {
          const id = await addAnnotation(expId, user, drafted, visibility);
          setItems((prev) => [...prev, { id, ...drafted }]);
          useCommonStore.getState().selectFrameItem('annotations', id);
          return id;
        } catch (e) {
          console.error('failed to add annotation', e);
          return null;
        }
      }
      const id = crypto.randomUUID ? crypto.randomUUID() : `a-${Date.now()}-${Math.round(performance.now())}`;
      setItems((prev) => [...prev, { id, ...drafted }]);
      useCommonStore.getState().selectFrameItem('annotations', id);
      return id;
    };
    const agentUpdate = (
      id: string,
      fields: { note?: string; x?: number; y?: number; startSec?: number; endSec?: number },
    ) => {
      const a = items.find((x) => x.id === id);
      if (!a) return false;
      const patch: Partial<Annotation> = {};
      if (fields.note != null) patch.note = fields.note.trim();
      if (fields.x != null) patch.x = clamp(fields.x, 0, 1);
      if (fields.y != null) patch.y = clamp(fields.y, 0, 1);
      if (fields.startSec != null || fields.endSec != null) {
        const start = Math.max(0, fields.startSec ?? a.time?.start ?? 0);
        const end = Math.max(start, fields.endSec ?? a.time?.end ?? maxTime);
        patch.time = { start, end };
      }
      persist(id, patch);
      return true;
    };
    const agentList = (): AnnotationInfo[] =>
      items.map((a) => ({
        id: a.id,
        note: a.note,
        x: Number(a.x.toFixed(3)),
        y: Number(a.y.toFixed(3)),
        time: a.time ?? null,
      }));
    const agentOpsRef = useRef({ add: agentAdd, update: agentUpdate, remove, list: agentList });
    agentOpsRef.current = { add: agentAdd, update: agentUpdate, remove, list: agentList };
    useEffect(() => {
      const controller = {
        add: (a: { x: number; y: number; note: string; startSec?: number; endSec?: number }) =>
          agentOpsRef.current.add(a),
        update: (id: string, f: { note?: string; x?: number; y?: number; startSec?: number; endSec?: number }) =>
          agentOpsRef.current.update(id, f),
        remove: (id: string) => agentOpsRef.current.remove(id),
        list: () => agentOpsRef.current.list(),
      };
      annotationRegistry.controller = controller;
      return () => {
        if (annotationRegistry.controller === controller) annotationRegistry.controller = null;
      };
    }, []);

    // Close the context menu on any click outside it.
    useEffect(() => {
      if (!menu) return;
      const onDown = (e: MouseEvent) => {
        if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
      };
      const timer = setTimeout(() => document.addEventListener('mousedown', onDown), 0);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('mousedown', onDown);
      };
    }, [menu]);

    // Keyboard: nudge the selected callouts with the arrows. (Delete/Backspace deletes the whole frame
    // selection, notes included — useFrameSelectionControls.)
    useEffect(() => {
      if (!interactive || selectedIds.length === 0 || draft) return;
      const onKey = (e: KeyboardEvent) => {
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
        const dir = ARROWS[e.key];
        if (!dir) return;
        const selected = items.filter((a) => selectedIds.includes(a.id));
        if (selected.length === 0) return;
        const step = 0.01;
        // (The way the arrow points in the picture as seen, in the frame as stored.)
        const d = rotateVector(dir[0], dir[1], inverseRotation(rotation));
        selected.forEach((a) =>
          persist(a.id, d.dx ? { x: clamp(a.x + d.dx * step, 0, 1) } : { y: clamp(a.y + d.dy * step, 0, 1) }),
        );
        e.preventDefault();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [interactive, selectedIds, draft, items, rotation]);

    // Drag a callout part. `mode` = 'note' moves the offset (dx,dy); 'anchor' moves the point (x,y).
    const startDrag = (e: React.PointerEvent, a: Annotation, mode: 'note' | 'anchor') => {
      if (!interactive) return;
      if (e.button === 2) return; // ignore right-click so the context menu can open
      e.stopPropagation(); // the press is this callout's alone
      e.preventDefault();
      onCloseContextMenu?.(); // we stopped propagation, so dismiss any open player menu ourselves
      // Shift / Ctrl / ⌘-click adds the note to the selection (or takes it out) and doesn't drag it.
      if (isToggleClick(e)) {
        useCommonStore.getState().selectFrameItem('annotations', a.id, 'toggle');
        return;
      }
      useCommonStore.getState().selectFrameItem('annotations', a.id);
      const svg = svgRef.current;
      if (!svg) return;
      let moved = false;
      // The size of the text being dragged (the press is on the <text> itself), to keep all of it inside
      // the frame while it moves. Unmeasurable (a hidden player) → the pointer alone is kept inside.
      let textSize: { width: number; height: number } | null = null;
      if (mode === 'note') {
        try {
          const box = (e.currentTarget as unknown as SVGGraphicsElement).getBBox();
          if (box.width > 0 && box.height > 0) textSize = { width: box.width, height: box.height };
        } catch {
          textSize = null;
        }
      }

      // (The overlay's own fractions — the frame as stored, whichever way up it is shown:
      // measure/framePointer.ts.)
      const toFrac = (clientX: number, clientY: number) => {
        const at = framePointAt(svg, clientX, clientY);
        return { fx: clamp(at.fx, 0, 1), fy: clamp(at.fy, 0, 1) };
      };

      // The text's offset for a pointer at (fx, fy): the place the text is DRAWN at there — fitted into
      // the frame — so what a drop stores is what was on screen (annotationPlacement.ts).
      const noteOffset = (fx: number, fy: number) => {
        const f = frameRef.current;
        if (!textSize || !f || f.width <= 0 || f.height <= 0) {
          return { dx: clamp(fx - a.x, -1, 1), dy: clamp(fy - a.y, -1, 1) };
        }
        const at = placeTurnedAnnotationText(
          { x: a.x * f.width, y: a.y * f.height },
          { x: fx * f.width, y: fy * f.height },
          textSize,
          f,
          rotation,
          TEXT_LIFT,
        );
        return { dx: at.x / f.width - a.x, dy: at.y / f.height - a.y };
      };

      const onMove = (ev: PointerEvent) => {
        moved = true;
        const { fx, fy } = toFrac(ev.clientX, ev.clientY);
        if (mode === 'note') patchLocal(a.id, noteOffset(fx, fy));
        else patchLocal(a.id, { x: fx, y: fy });
      };

      // On touch, touch-action:none on an SVG sub-element is unreliable (iOS Safari ignores it), so the
      // browser claims the drag for scrolling and pointermove stops firing (→ pointercancel). A native
      // non-passive touchmove listener that preventDefaults is what actually stops the page scrolling,
      // matching the thermometer resize handles. (preventDefault on the React pointerdown can't: that
      // listener is passive.)
      const onTouchMove = (ev: TouchEvent) => ev.preventDefault();

      const cleanup = () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onUp);
        document.removeEventListener('touchmove', onTouchMove);
      };

      const onUp = (ev: PointerEvent) => {
        cleanup();
        // A click (no drag) just selects (done on pointerdown); editing is via right-click → Edit.
        if (!moved) return;
        const { fx, fy } = toFrac(ev.clientX, ev.clientY);
        // The anchor's drag leaves the offset as stored: the text is fitted when drawn, and is back where
        // it was once the anchor leaves the edge again.
        if (mode === 'note') persist(a.id, noteOffset(fx, fy));
        else persist(a.id, { x: fx, y: fy });
      };

      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp); // a stolen gesture would otherwise leak listeners
      document.addEventListener('touchmove', onTouchMove, { passive: false });
    };

    // Right-click a callout: open our Edit / Delete menu and suppress the image's thermometer menu.
    const openContextMenu = (e: React.MouseEvent, id: string) => {
      if (!interactive) return;
      e.preventDefault();
      e.stopPropagation();
      // Keep a multi-selection this note is part of, so the menu can delete all of it.
      useCommonStore.getState().selectFrameItem('annotations', id, 'ensure');
      const sel = useCommonStore.getState().frameSelection;
      onCloseContextMenu?.(); // close the player's right-click menu (rc-dropdown won't, on a right-click)
      setMenu({ id, x: e.clientX, y: e.clientY, several: frameSelectionSize(sel) > 1 ? sel : null });
    };

    // A reordered photo set's window, stored ⇄ as the dialog shows it (see the photoOrder prop).
    const shownWindow = (w: { start: number; end: number }) => (photoOrder ? windowToPlaces(w, photoOrder) : w);
    // Numbers the dialog hands back unchanged keep the stored window as it was: a run of photos the
    // reorder scattered shows as the places of its two ends, which would not convert back to it.
    const storedWindow = (id: string | null, start: number, end: number) => {
      if (!photoOrder) return { start, end };
      const kept = id !== null ? items.find((x) => x.id === id)?.time : undefined;
      if (kept) {
        const shown = windowToPlaces(kept, photoOrder);
        if (shown.start === start && shown.end === end) return kept;
      }
      return windowFromPlaces({ start, end }, photoOrder);
    };

    const openEditor = (id: string) => {
      const a = items.find((x) => x.id === id);
      if (!a) return;
      setNoteError(false);
      const shown = shownWindow({ start: a.time?.start ?? 0, end: a.time?.end ?? maxTime });
      setDraft({ id, note: a.note, start: shown.start, end: shown.end, color: a.color ?? null });
    };

    const saveDraft = async () => {
      if (!draft) return;
      const note = draft.note.trim();
      const start = Math.max(0, draft.start);
      const end = draft.end;
      // Guard the OK / Enter paths: an empty note reveals the error (shown only on submit), and an
      // invalid time window is blocked too.
      if (!note) {
        setNoteError(true);
        return;
      }
      if (end < start) return;
      const time = storedWindow(draft.id, start, end);
      if (draft.id === null) {
        // A new note shows the notes again if they were hidden.
        useCommonStore.getState().setHiddenOnFrame(expId, ['annotations'], false);
        // New annotation: anchor where the user right-clicked (draft.x/y) or near the centre by
        // default; note offset below-left (as the picture is seen) so the connector shows. A picked
        // colour goes along; the default is left off the doc, as on every note made before colours existed.
        const offset = offsetAsStored(-0.08, 0.14, rotation);
        const drafted = {
          x: draft.x ?? 0.5,
          y: draft.y ?? 0.4,
          dx: offset.dx,
          dy: offset.dy,
          note,
          time,
          ...(draft.color ? { color: draft.color } : {}),
        };
        if (isOwner && user) {
          try {
            const id = await addAnnotation(expId, user, drafted, visibility);
            setItems((prev) => [...prev, { id, ...drafted }]);
            useCommonStore.getState().selectFrameItem('annotations', id);
          } catch (err) {
            console.error('failed to add annotation', err);
          }
        } else {
          // Non-owner (or signed-out): add locally only — a sandbox edit, not written to the source.
          const id = crypto.randomUUID ? crypto.randomUUID() : `a-${Date.now()}-${Math.round(performance.now())}`;
          setItems((prev) => [...prev, { id, ...drafted }]);
          useCommonStore.getState().selectFrameItem('annotations', id);
        }
      } else {
        persist(draft.id, { note, time, color: draft.color });
      }
      setDraft(null);
    };

    // Hidden from the right-click Hide submenu: no note is drawn (they are all still here).
    const visible = (a: Annotation) =>
      !notesHidden && (!a.time || (currentTime >= a.time.start && currentTime <= a.time.end));

    return (
      <div ref={wrapperRef} id={WRAPPER_ID} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        <svg ref={svgRef} width="100%" height="100%" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
          {items.filter(visible).map((a) => (
            <Callout
              key={a.id}
              data={a}
              selected={selectedIds.includes(a.id)}
              interactive={interactive}
              frame={frame}
              rotation={rotation}
              onPointerDownNote={(e) => startDrag(e, a, 'note')}
              onPointerDownAnchor={(e) => startDrag(e, a, 'anchor')}
              onContextMenu={(e) => openContextMenu(e, a.id)}
            />
          ))}
        </svg>

        {menu &&
          createPortal(
            <div
              ref={menuRef}
              className="annotation-menu"
              style={{
                position: 'fixed',
                left: Math.min(menu.x, window.innerWidth - (menu.several ? 200 : 140)),
                top: Math.min(menu.y, window.innerHeight - 80),
              }}
            >
              {menu.several ? (
                // Part of a multi-selection: the one thing to do with all of it is delete it.
                <div
                  className="annotation-menu-item"
                  onClick={() => {
                    if (menu.several) confirmDeleteFrameItems(expId, menu.several, (ids) => removeManyRef.current(ids));
                    setMenu(null);
                  }}
                >
                  {deleteSelectedLabel(frameSelectionSize(menu.several))}
                </div>
              ) : (
                <>
                  <div
                    className="annotation-menu-item"
                    onClick={() => {
                      openEditor(menu.id);
                      setMenu(null);
                    }}
                  >
                    Edit
                  </div>
                  <div
                    className="annotation-menu-item"
                    onClick={() => {
                      confirmDelete(menu.id);
                      setMenu(null);
                    }}
                  >
                    Delete
                  </div>
                </>
              )}
            </div>,
            document.body,
          )}

        <Modal
          title={draft?.id ? 'Edit Annotation' : 'Add Annotation'}
          open={!!draft}
          onOk={saveDraft}
          onCancel={() => {
            setDraft(null);
            setNoteError(false);
          }}
          okText="OK"
          okButtonProps={{ disabled: !draft || draft.end < draft.start }}
          destroyOnHidden
        >
          {draft && (
            <Form layout="vertical">
              <Form.Item
                label="Note"
                required
                validateStatus={noteError && !draft.note.trim() ? 'error' : ''}
                help={noteError && !draft.note.trim() ? 'Note cannot be empty' : undefined}
              >
                <RenameInput
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  onPressEnter={saveDraft}
                  placeholder="Annotation text"
                />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item label={windowLabels.start}>
                    <InputNumber
                      min={0}
                      max={maxTime || undefined}
                      value={draft.start}
                      onChange={(v) => setDraft({ ...draft, start: v ?? 0 })}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    label={windowLabels.end}
                    validateStatus={draft.end < draft.start ? 'error' : ''}
                    help={draft.end < draft.start ? 'End must be ≥ start' : undefined}
                  >
                    <InputNumber
                      min={0}
                      max={maxTime || undefined}
                      value={draft.end}
                      onChange={(v) => setDraft({ ...draft, end: v ?? 0 })}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item label="Color" style={{ marginBottom: 0 }}>
                <AnnotationColorRow value={draft.color} onChange={(color) => setDraft({ ...draft, color })} />
              </Form.Item>
            </Form>
          )}
        </Modal>
      </div>
    );
  },
);
Annotations.displayName = 'Annotations';

interface CalloutProps {
  data: Annotation;
  selected: boolean;
  interactive: boolean;
  // The overlay's size in px, once measured: the text is fitted into it.
  frame: { width: number; height: number } | null;
  // Which way up the frame is shown (see Props.rotation): the text is stood upright about its line's end.
  rotation: PictureRotation;
  onPointerDownNote: (e: React.PointerEvent) => void;
  onPointerDownAnchor: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

// The selection accent shared with the thermometer marker and the profile line.
const SELECTED = '#ffc53d';

/**
 * One annotation rendered as an SVG callout: anchor dot + connector line + underlined note text, all in
 * the note's own colour (white unless it was given one). A selected note keeps its colour and gains an
 * amber ring round the dot and an amber halo behind the text — the same accent as a selected probe or
 * line — so a yellow note still shows as selected and a recoloured one shows its new colour at once.
 * The anchor is positioned with percentages, so the browser resolves it against the live overlay size.
 * The text and its end of the line are too, until the text has been measured — then they are placed in
 * px, fitted INTO the frame (annotationPlacement.ts): pushed in from an edge the stored offset would
 * run it over, moved to the anchor's other side when it has no room on its own. Text outside the frame
 * could not be grabbed, and the only way to it was to move the anchor first. Drawing a note changes
 * nothing it stores. The click handlers live directly on the painted
 * text and dot (pointer-events: auto, which reliably overrides the wrapper's pointer-events: none).
 * A fat transparent stroke around the text widens its grab area without changing its look. Every
 * colour is an inline attribute: html2canvas serialises the SVG on its own for a screenshot, where a
 * CSS class or currentColor would be lost.
 */
const Callout = ({
  data,
  selected,
  interactive,
  frame,
  rotation,
  onPointerDownNote,
  onPointerDownAnchor,
  onContextMenu,
}: CalloutProps) => {
  const { x, y, note } = data;
  const color = annotationColorOf(data.color);
  // A finger needs a far bigger grab area than a cursor: widen the anchor dot's and the note text's
  // transparent hit zone on touch so they're easy to drag and long-press (matches the bigger
  // thermometer resize handles on mobile). The painted dot / text are unchanged; only the invisible
  // stroke that catches the pointer grows.
  const isMobile = useIsMobile();
  // Legacy notes (created before offsets existed) have no dx/dy — give them a visible offset so the
  // connector + anchor still read as a callout. An explicit 0 (note dragged onto the dot) is kept.
  const legacy = offsetAsStored(-0.06, 0.1, rotation);
  const dx = data.dx ?? legacy.dx;
  const dy = data.dy ?? legacy.dy;
  // The text's own size, as the browser laid it out — it does not depend on where the text stands, so it
  // is measured once per text (and again when the frame resizes, in case the font did). Measured before
  // the paint, so a note whose offset points outside the frame is never shown there first.
  const textRef = useRef<SVGTextElement>(null);
  const [textSize, setTextSize] = useState<{ width: number; height: number } | null>(null);
  const frameWidth = frame?.width ?? 0;
  const frameHeight = frame?.height ?? 0;
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    try {
      const box = el.getBBox();
      if (box.width > 0 && box.height > 0) {
        setTextSize((prev) =>
          prev && prev.width === box.width && prev.height === box.height
            ? prev
            : { width: box.width, height: box.height },
        );
      }
    } catch {
      // Not rendered (a hidden player): the next layout measures it.
    }
  }, [note, frameWidth, frameHeight]);
  const measured = frameWidth > 0 && frameHeight > 0;
  const placed =
    textSize && measured
      ? placeTurnedAnnotationText(
          { x: x * frameWidth, y: y * frameHeight },
          { x: (x + dx) * frameWidth, y: (y + dy) * frameHeight },
          textSize,
          { width: frameWidth, height: frameHeight },
          rotation,
          TEXT_LIFT,
        )
      : null;
  const ax = `${x * 100}%`;
  const ay = `${y * 100}%`;
  // On a frame shown turned the text is turned about the end of its line, which takes that end in px:
  // the overlay's measured size gives it even before the text itself has been measured.
  const turnedEnd = rotation !== 0 && measured ? { x: (x + dx) * frameWidth, y: (y + dy) * frameHeight } : null;
  const nx = placed ? placed.x : turnedEnd ? turnedEnd.x : `${(x + dx) * 100}%`;
  const ny = placed ? placed.y : turnedEnd ? turnedEnd.y : `${(y + dy) * 100}%`;
  // The frame's box is turned with the picture (imagePlayer.tsx FrameTurn); the text is turned back about
  // the end of its line, so it reads upright from there. An attribute, not a class: a screenshot
  // serialises the SVG on its own (see the colours below).
  const upright =
    rotation !== 0 && typeof nx === 'number' && typeof ny === 'number' ? `rotate(${-rotation} ${nx} ${ny})` : undefined;
  const cursor = interactive ? 'move' : 'default';
  const grab = interactive ? 'auto' : 'none';
  // The text runs away from the anchor — on the side the fit chose, when it had to choose. (As seen: on a
  // turned frame "left" is the upright picture's.)
  const anchorEnd = placed ? placed.toLeft : rotateVector(dx, dy, rotation).dx < 0;
  const anchorHitStroke = isMobile ? 28 : 0; // transparent ring widening the dot's tap target
  const noteHitStroke = isMobile ? 28 : 14;

  return (
    <g>
      <line x1={ax} y1={ay} x2={nx} y2={ny} stroke={color} strokeWidth={1.5} style={{ pointerEvents: 'none' }} />
      {selected && (
        <>
          {/* Steady amber ring round the anchor, as round a selected probe's bulb. */}
          <circle
            cx={ax}
            cy={ay}
            r={10}
            fill="none"
            stroke={SELECTED}
            strokeWidth={2}
            style={{ pointerEvents: 'none' }}
          />
          {/* Amber halo behind the text: the same glyph drawn once more underneath with a fat stroke. */}
          <text
            className="frame-turn-own"
            transform={upright}
            x={nx}
            y={ny}
            dy={-6}
            fill="none"
            stroke={SELECTED}
            strokeWidth={4}
            strokeLinejoin="round"
            opacity={0.9}
            fontSize={14}
            fontWeight="bold"
            textAnchor={anchorEnd ? 'end' : 'start'}
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {note}
          </text>
        </>
      )}
      <circle
        cx={ax}
        cy={ay}
        r={6}
        fill={color}
        // A transparent stroke widens the hittable area without changing the painted dot (same trick
        // the note text uses below). Bigger on touch so a fingertip lands on it reliably.
        stroke="transparent"
        strokeWidth={anchorHitStroke}
        paintOrder="stroke"
        // touchAction: 'none' so a touch-drag moves the dot instead of scrolling the page (otherwise
        // the browser claims the gesture and pointermove stops firing → the anchor won't move on mobile).
        style={{ pointerEvents: grab, cursor, touchAction: 'none' }}
        onPointerDown={onPointerDownAnchor}
        onContextMenu={onContextMenu}
      />
      <text
        ref={textRef}
        className="frame-turn-own"
        transform={upright}
        x={nx}
        y={ny}
        dy={-6}
        fill={color}
        stroke="transparent"
        strokeWidth={noteHitStroke}
        paintOrder="stroke"
        fontSize={14}
        fontWeight="bold"
        textAnchor={anchorEnd ? 'end' : 'start'}
        // touchAction: 'none' so a touch-drag moves the note instead of scrolling the page on mobile.
        style={{ pointerEvents: grab, cursor, textDecoration: 'underline', userSelect: 'none', touchAction: 'none' }}
        onPointerDown={onPointerDownNote}
        onContextMenu={onContextMenu}
      >
        {note}
      </text>
    </g>
  );
};

export default Annotations;
