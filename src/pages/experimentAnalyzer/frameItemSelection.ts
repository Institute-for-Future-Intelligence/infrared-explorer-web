import { useEffect, useRef } from 'react';
import useCommonStore, { FrameSelection, frameSelectionSize } from '../../stores/common';
import { confirmDelete } from './thermometers/playerContextMenu';
import { LINE_NOUN, lineKind } from '../../utils/lineProfile';
import { SENSOR_SPECS } from '../../measure/core/virtualSensors';
import { useSensorUi } from './sensors/sensorStore';

// Presses that leave the frame selection as it is: on a selectable item (a thermometer, a T(r) line's
// hit shapes, a sensor's, an annotation callout — the annotation wrapper itself never takes a press), or in
// the menus and windows that act on the selection (the player's right-click menu and an instrument's own,
// with their submenus; the annotation menu; a confirm; a sensor's settings and what its fields open).
// Anywhere else — the charts and their colour key included — a press clears it, as one on the frame's own
// empty ground does: the charts keep the selected series emphasized only until then.
const KEEPS_SELECTION =
  '.draggable-div, .profile-line-hit, .vsensor-hit, #annotations-wrapper, .ant-dropdown, .ant-dropdown-menu, .ant-dropdown-menu-submenu, .annotation-menu, .ant-modal-root, .ant-select-dropdown';

/**
 * Presses that keep the selection for a reason only their owner can tell (the right button inside a
 * selected sensor's measuring area, on its way to that probe's menu): each is asked, and one yes keeps it.
 */
export const selectionKeepers = new Set<(e: PointerEvent) => boolean>();

// "Delete what is selected", as the player that mounts the controls below does it — for a menu that is not
// the player's own (a sensor's) and has no way to the notes.
let deleteSelection: (() => void) | null = null;
/** Ask, then delete everything selected on the frame (nothing while no player is mounted). */
export const deleteFrameSelection = () => deleteSelection?.();

// On a Mac, Ctrl-click is a right-click (it opens the menu), so there only Shift and ⌘ select several.
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

// Shift, Ctrl or ⌘ held on a click adds the item to the selection (or takes it out of it) instead of
// selecting just that item.
export const isToggleClick = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  e.shiftKey || e.metaKey || (e.ctrlKey && !IS_MAC);

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

// What a selected line is: a thermoruler, a thermoprotractor or a heat flow arrow (the open experiment's).
const kindOfLine = (id: string) => {
  const state = useCommonStore.getState();
  for (const exp of state.experimentMap.values()) {
    const line = exp.profileLines?.find((l) => l.id === id);
    if (line) return lineKind(line);
  }
  return 'ruler' as const;
};
// "2 thermorulers" when they are all of a kind, each kind counted when they are not.
const linesCounted = (ids: string[]) =>
  (['ruler', 'arc', 'flow'] as const)
    .map((kind) => [kind, ids.filter((id) => kindOfLine(id) === kind).length] as const)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => counted(n, LINE_NOUN[kind]))
    .join(', ');

// A selected sensor (the open experiment's), for what it is called.
const sensorOf = (id: string) => {
  for (const exp of useCommonStore.getState().experimentMap.values()) {
    const sensor = exp.sensors?.find((s) => s?.id === id);
    if (sensor) return sensor;
  }
  return undefined;
};
const sensorNoun = (id: string) => {
  const kind = sensorOf(id)?.kind;
  return kind && SENSOR_SPECS[kind] ? SENSOR_SPECS[kind].name.toLowerCase() : 'sensor';
};

// What a multi-item delete takes, for its confirm: "2 thermometers, 1 thermoruler and 1 annotation".
const describeSelection = (sel: FrameSelection) => {
  const parts: string[] = [];
  if (sel.thermometers.length) parts.push(counted(sel.thermometers.length, 'thermometer'));
  if (sel.profileLines.length) parts.push(linesCounted(sel.profileLines));
  if (sel.sensors.length) parts.push(counted(sel.sensors.length, 'sensor'));
  if (sel.annotations.length) parts.push(counted(sel.annotations.length, 'annotation'));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
};

/**
 * Ask, then delete everything in `sel` together. Thermometers, lines and sensors go in one store write; the notes
 * are <Annotations>' state, so `removeAnnotations` hands them to it. Both land inside the undo recorder's
 * coalescing window, so Ctrl+Z brings the whole lot back at once. `sel` is a snapshot taken before the
 * confirm opens — the press on its button would clear the live selection.
 */
export const confirmDeleteFrameItems = (
  expId: string,
  sel: FrameSelection,
  removeAnnotations: (ids: string[]) => void,
) => {
  const count = frameSelectionSize(sel);
  if (count === 0) return;
  const title =
    count > 1
      ? `Delete ${count} selected items?`
      : sel.thermometers.length
        ? 'Delete this thermometer?'
        : sel.profileLines.length
          ? `Delete this ${LINE_NOUN[kindOfLine(sel.profileLines[0])]}?`
          : sel.sensors.length
            ? `Delete this ${sensorNoun(sel.sensors[0])}?`
            : 'Delete this annotation?';
  confirmDelete(
    title,
    () => {
      useCommonStore.getState().removeFrameItems(expId, sel);
      if (sel.annotations.length) removeAnnotations(sel.annotations);
    },
    count > 1 ? describeSelection(sel) : undefined,
  );
};

/**
 * The right-click menu's Clear ▸ "Clear all": every thermometer, line, sensor and note on the frame, asking once
 * (the confirm says what goes). Like a selection's delete, it lands as one undo step.
 */
export const confirmDeleteAllFrameItems = (
  expId: string,
  annotationIds: string[],
  removeAnnotations: (ids: string[]) => void,
) => {
  const exp = useCommonStore.getState().experimentMap.get(expId);
  const sel: FrameSelection = {
    thermometers: [...(exp?.thermometersId ?? [])],
    profileLines: (exp?.profileLines ?? []).map((l) => l.id),
    // (Those this version knows: one of a later kind is not on the frame here, and is not this page's to drop.)
    sensors: (exp?.sensors ?? []).filter((s) => s && SENSOR_SPECS[s.kind]).map((s) => s.id),
    annotations: annotationIds,
  };
  if (frameSelectionSize(sel) === 0) return;
  confirmDelete(
    'Clear everything on the frame?',
    () => {
      useCommonStore.getState().removeFrameItems(expId, sel);
      if (sel.annotations.length) removeAnnotations(sel.annotations);
    },
    describeSelection(sel),
    'Clear',
  );
};

/**
 * The frame selection's page-wide keys and clicks, mounted once by each player: a press anywhere that
 * isn't on a selectable item (or in a menu / dialog acting on the selection) clears it, Escape lets go of
 * it, and Delete / Backspace deletes everything selected, asking first. `removeAnnotations` removes notes from
 * <Annotations>, which owns them.
 */
export function useFrameSelectionControls(expId: string, removeAnnotations: (ids: string[]) => void): void {
  const removeRef = useRef(removeAnnotations);
  removeRef.current = removeAnnotations;

  useEffect(() => {
    const onDocDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.(KEEPS_SELECTION)) return;
      for (const keep of selectionKeepers) if (keep(e)) return;
      useCommonStore.getState().clearFrameSelection();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'Escape') return;
      // Never eat a real keypress: typing in a field, or a key meant for an open window (a confirm, the
      // sensors' catalog, a sensor's settings).
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (el?.closest?.('.ant-modal-root')) return;
      const ui = useSensorUi.getState();
      if (ui.libraryOpen || ui.settingsId) return;
      const sel = useCommonStore.getState().frameSelection;
      if (frameSelectionSize(sel) === 0) return;
      if (e.key === 'Escape') {
        // (With a menu up, Escape puts the menu away and no more.)
        if (document.querySelector('.ant-dropdown:not(.ant-dropdown-hidden)')) return;
        useCommonStore.getState().clearFrameSelection();
        return;
      }
      e.preventDefault();
      confirmDeleteFrameItems(expId, sel, (ids) => removeRef.current(ids));
    };
    const deleteNow = () =>
      confirmDeleteFrameItems(expId, useCommonStore.getState().frameSelection, (ids) => removeRef.current(ids));
    deleteSelection = deleteNow;
    document.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      if (deleteSelection === deleteNow) deleteSelection = null;
      document.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expId]);
}
