import { useEffect, useRef } from 'react';
import useCommonStore, { FrameSelection, frameSelectionSize } from '../../stores/common';
import { confirmDelete } from './thermometers/playerContextMenu';
import { LINE_NOUN, lineKind } from '../../utils/lineProfile';

// Presses that leave the frame selection as it is: on a selectable item (a thermometer, a T(r) line's
// hit shapes, an annotation callout — the annotation wrapper itself never takes a press), in the menus
// and dialogs that act on the selection (the player's right-click menu, the annotation menu, a confirm),
// or on a chart and the colour key, which show the selection: seeking, dragging a fit window or using a
// chart's menus (their panels are portalled out of the chart — the ☰'s options, the ΔT reference list)
// must not drop the highlight they're displaying.
const KEEPS_SELECTION =
  '.draggable-div, .profile-line-hit, #annotations-wrapper, .ant-dropdown-menu, .annotation-menu, .ant-modal-root, ' +
  '.chart-container, .chart-color-key, .chart-menu-panel';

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

// What a multi-item delete takes, for its confirm: "2 thermometers, 1 thermoruler and 1 annotation".
const describeSelection = (sel: FrameSelection) => {
  const parts: string[] = [];
  if (sel.thermometers.length) parts.push(counted(sel.thermometers.length, 'thermometer'));
  if (sel.profileLines.length) parts.push(linesCounted(sel.profileLines));
  if (sel.annotations.length) parts.push(counted(sel.annotations.length, 'annotation'));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
};

/**
 * Ask, then delete everything in `sel` together. Thermometers and lines go in one store write; the notes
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
 * The right-click menu's Clear ▸ "Clear all": every thermometer, line and note on the frame, asking once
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
 * isn't on a selectable item (or in a menu / dialog acting on the selection) clears it, and Delete /
 * Backspace deletes everything selected, asking first. `removeAnnotations` removes notes from
 * <Annotations>, which owns them.
 */
export function useFrameSelectionControls(expId: string, removeAnnotations: (ids: string[]) => void): void {
  const removeRef = useRef(removeAnnotations);
  removeRef.current = removeAnnotations;

  useEffect(() => {
    const onDocDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.(KEEPS_SELECTION)) return;
      useCommonStore.getState().clearFrameSelection();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      // Never eat a real keypress: typing in a field, or a key meant for an open dialog.
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (el?.closest?.('.ant-modal-root')) return;
      const sel = useCommonStore.getState().frameSelection;
      if (frameSelectionSize(sel) === 0) return;
      e.preventDefault();
      confirmDeleteFrameItems(expId, sel, (ids) => removeRef.current(ids));
    };
    document.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expId]);
}
