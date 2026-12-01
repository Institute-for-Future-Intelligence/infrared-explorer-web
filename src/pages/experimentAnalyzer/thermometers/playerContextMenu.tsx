import type { MenuProps } from 'antd';
import { Input, Modal } from 'antd';
import { ExperimentGraphOption, MeasuringAreaType, ProfileLine, Thermometer } from '../../../types';
import useCommonStore from '../../../stores/common';
import { flowSubmenuItems, measuringAreaSubmenuItem } from './measuringAreaMenu';
import { MENU_ICONS } from '../../../components/menuIcons';
import { LINE_NOUN, flowOf, lineKind, lineLabel } from '../../../utils/lineProfile';
import { setFlowOption } from '../profileLine/addShapedLine';

// Shared "Delete?" confirm (red OK) for every destructive thermometer action — the player menu and
// the keyboard-delete shortcut both go through these so deleting always asks first. Only one confirm
// is ever open: pressing Delete again (or key auto-repeat) while it's up would otherwise stack copies.
let confirmOpen = false;
export const confirmDelete = (title: string, onOk: () => void, content?: string) => {
  if (confirmOpen) return;
  confirmOpen = true;
  Modal.confirm({
    title,
    content,
    okText: 'Delete',
    okButtonProps: { danger: true },
    onOk,
    afterClose: () => {
      confirmOpen = false;
    },
  });
};

export const confirmDeleteThermometer = (expId: string, id: string) =>
  confirmDelete('Delete this thermometer?', () => useCommonStore.getState().removeThermometer(expId, id));

export const confirmDeleteAllThermometers = (expId: string) =>
  confirmDelete('Delete all thermometers?', () => useCommonStore.getState().removeAllThermometers(expId));

// Same confirm flow for the lines — thermorulers, thermoprotractors and heat flow arrows (used by the menu
// AND the overlay's Delete shortcut). The question names what the line is.
export const confirmDeleteProfileLine = (expId: string, id: string) => {
  const line = useCommonStore
    .getState()
    .experimentMap.get(expId)
    ?.profileLines?.find((l) => l.id === id);
  confirmDelete(`Delete this ${LINE_NOUN[line ? lineKind(line) : 'ruler']}?`, () =>
    useCommonStore.getState().removeProfileLine(expId, id),
  );
};

// What "all the lines" are called, by what is among them.
const allLinesNoun = (lines: ProfileLine[] | undefined) =>
  (lines ?? []).every((l) => lineKind(l) === 'ruler') ? 'thermorulers' : 'thermorulers, protractors and arrows';

export const confirmDeleteAllProfileLines = (expId: string) =>
  confirmDelete(`Delete all ${allLinesNoun(useCommonStore.getState().experimentMap.get(expId)?.profileLines)}?`, () =>
    useCommonStore.getState().removeAllProfileLines(expId),
  );

/**
 * Make a thermometer the T(t) chart's reference — the probe every other one is plotted against
 * (LineChartSettings.referenceId) — or clear the reference with null. Choosing one here, from the frame,
 * also turns the T(t) chart on when it is off and the grid has room for it: the chart is the only place
 * the choice changes anything.
 */
export const setTimeReference = (expId: string, id: string | null) => {
  useCommonStore.getState().setLineChartSetting(expId, { referenceId: id });
  if (id === null) return;
  const store = useCommonStore.getState();
  if (!store.experimentMap.get(expId)?.graphsOptions?.includes(ExperimentGraphOption.time)) {
    store.toggleGraphOption(expId, ExperimentGraphOption.time);
  }
};

// The one entry a right-click menu offers while several items are selected on the frame.
export const deleteSelectedLabel = (count: number) => `Delete ${count} selected items`;

// Prompt for a new thermoruler name (prefilled). Empty clears it back to the positional default ("R1", "R2", …).
const promptRenameProfileLine = (current: string, noun: string, onOk: (name: string) => void) => {
  let value = current;
  const submit = () => onOk(value.trim());
  const modal = Modal.confirm({
    title: `Rename ${noun}`,
    icon: null,
    okText: 'Rename',
    content: (
      <Input
        autoFocus
        defaultValue={current}
        maxLength={40}
        placeholder={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} name`}
        onChange={(e) => {
          value = e.target.value;
        }}
        onPressEnter={() => {
          submit();
          modal.destroy();
        }}
      />
    ),
    onOk: submit,
  });
};

// Prompt for a new thermometer name (prefilled with the current label). `onOk` receives the trimmed
// value — empty means "clear the name" so it falls back to the positional default ("T1", "T2", …).
// Enter submits; the modal is captured so a keyboard submit can dismiss it just like clicking OK.
const promptRenameThermometer = (current: string, onOk: (name: string) => void) => {
  let value = current;
  const submit = () => onOk(value.trim());
  const modal = Modal.confirm({
    title: 'Rename thermometer',
    icon: null,
    okText: 'Rename',
    content: (
      <Input
        autoFocus
        defaultValue={current}
        maxLength={40}
        placeholder="Thermometer name"
        onChange={(e) => {
          value = e.target.value;
        }}
        onPressEnter={() => {
          submit();
          modal.destroy();
        }}
      />
    ),
    onOk: submit,
  });
};

// Equality fn for the player's menu-target subscription: re-render only when a field the menu/onPick
// actually use changes. The thermometer's `value` is rewritten every frame during playback; ignoring
// it keeps that churn from re-rendering the whole player while a menu target is held.
export const sameMenuTarget = (a: Thermometer | undefined, b: Thermometer | undefined) =>
  a?.id === b?.id &&
  a?.name === b?.name &&
  a?.measuringAreaType === b?.measuringAreaType &&
  a?.x === b?.x &&
  a?.y === b?.y &&
  a?.measuringAreaWidth === b?.measuringAreaWidth &&
  a?.measuringAreaHeight === b?.measuringAreaHeight;

/**
 * Convert a right-click's clientX/clientY to a [0,1] fraction within the overlay element `elementId`,
 * so a new thermometer / annotation lands where the user clicked instead of at the centre. Returns
 * null when the element is missing or not laid out yet (caller then falls back to the centre).
 */
export const clickFraction = (elementId: string, clientX: number, clientY: number) => {
  const el = document.getElementById(elementId);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {
    x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
  };
};

interface MenuArgs {
  expId: string;
  // Several items (thermometers / lines / notes) selected on the frame when the menu opened: the menu then
  // only offers deleting them all together. Absent → the single-item or background menu below.
  multiSelect?: { count: number; onDelete: () => void };
  selectedThermometer: Thermometer | undefined;
  thermometersId: string[];
  annotationCount: number;
  // The selected T(r) line (right-clicked), and all lines — for the rename label + "delete all" gate.
  selectedProfileLine?: ProfileLine;
  profileLines?: ProfileLine[];
  onAddProfileLine?: () => void;
  // Add a thermoprotractor / a heat flow arrow where the menu was opened. Absent → not offered.
  onAddProtractor?: () => void;
  onAddHeatFlow?: () => void;
  // Whether to offer the "Add annotation" entry (the analyzer is a local sandbox, so always on).
  canAddAnnotation: boolean;
  onAdd: () => void;
  onAddAnnotation: () => void;
  onPickMeasuringArea: (type: MeasuringAreaType) => void;
  onDeleteAllAnnotations: () => void;
  // The T(t) chart's reference thermometer (chartSettings.line.referenceId; null while none is set): a
  // thermometer's own menu then offers to make it the reference — or, on the reference itself, to stop
  // using it. Absent → not offered (a photo set has no T(t) chart to plot against one).
  timeReference?: { id: string | null };
  // Δ frame-difference overlay: when it's on, offer "Set current frame as reference" so the user can pick
  // what the difference is measured against (default is frame 0). Absent → the entry isn't shown.
  onSetDiffReference?: () => void;
  // Save the player box (the frame with its thermometers, annotations & isotherms) as a PNG. The menu is
  // the screenshot's only home (it left the toolbar); absent → the entry isn't shown.
  onScreenshot?: () => void;
  // Make the player as displayed (the frame with its overlays) the picture the experiment's cards show.
  // The owner's to set; absent → the entry isn't shown.
  onSetThumbnail?: () => void;
  // "Ask about this moment" (AI Q&A): attaches the current playhead as a moment to the Q&A panel's next
  // question (owner-staff gated); the moment is a frozen frame snapshot (capped at 3).
  canAskMoment?: boolean;
  onAskMoment?: () => void;
  // The 3D surface is up in place, covering the frame: the menu is then only what reads the player as
  // displayed — set as thumbnail, save a screenshot (both capture the surface). Everything that acts on
  // the frame's probes, lines and notes is left out, since none of it can be seen.
  surface3D?: boolean;
}

/**
 * The player's right-click menu. With several items selected it only deletes them; with a thermometer
 * selected it's a focused menu for that one (rename, Measuring Area, use as the T(t) reference, delete
 * it); over the empty image it's the background menu (add a thermometer / delete all thermometers /
 * delete all annotations / set as thumbnail / save a screenshot). Every delete asks for confirmation first.
 */
export const buildPlayerContextMenu = ({
  expId,
  multiSelect,
  selectedThermometer,
  thermometersId,
  annotationCount,
  selectedProfileLine,
  profileLines,
  onAddProfileLine,
  onAddProtractor,
  onAddHeatFlow,
  canAddAnnotation,
  onAdd,
  onAddAnnotation,
  onPickMeasuringArea,
  onDeleteAllAnnotations,
  timeReference,
  onSetDiffReference,
  onScreenshot,
  onSetThumbnail,
  canAskMoment,
  onAskMoment,
  surface3D,
}: MenuArgs): MenuProps['items'] => {
  if (surface3D) {
    const items: NonNullable<MenuProps['items']> = [];
    if (onSetThumbnail) {
      items.push({
        key: 'setThumbnail',
        label: 'Set as thumbnail & opening view',
        icon: MENU_ICONS.thumbnail,
        onClick: onSetThumbnail,
      });
    }
    if (onScreenshot) {
      items.push({
        key: 'screenshot',
        label: 'Save a screenshot (PNG)',
        icon: MENU_ICONS.screenshot,
        onClick: onScreenshot,
      });
    }
    return items;
  }
  if (multiSelect && multiSelect.count > 1) {
    return [
      {
        key: 'deleteSelected',
        label: deleteSelectedLabel(multiSelect.count),
        icon: MENU_ICONS.delete,
        onClick: multiSelect.onDelete,
      },
    ];
  }
  if (selectedThermometer) {
    // Prefill the rename box with the current label: the user-given name, or the positional default.
    const index = thermometersId.indexOf(selectedThermometer.id);
    const currentLabel = selectedThermometer.name?.trim() || `T${index + 1}`;
    const items: NonNullable<MenuProps['items']> = [
      {
        key: 'rename',
        label: 'Rename',
        icon: MENU_ICONS.rename,
        onClick: () =>
          promptRenameThermometer(currentLabel, (name) =>
            // Empty clears the name (back to the positional default); the chart label follows via `name`.
            useCommonStore.getState().updateThermometer(selectedThermometer.id, { name: name || undefined }),
          ),
      },
      measuringAreaSubmenuItem(selectedThermometer, onPickMeasuringArea)!,
    ];
    if (timeReference) {
      // One entry that flips with the state: this probe becomes what T(t) plots the others against, or —
      // when it already is — the chart goes back to the readings themselves.
      const isReference = timeReference.id === selectedThermometer.id;
      items.push({
        key: 'timeReference',
        label: isReference ? 'Stop using as T(t) reference' : 'Use as T(t) reference',
        icon: MENU_ICONS.reference,
        onClick: () => setTimeReference(expId, isReference ? null : selectedThermometer.id),
      });
    }
    items.push({
      key: 'delete',
      label: 'Delete',
      icon: MENU_ICONS.delete,
      onClick: () => confirmDeleteThermometer(expId, selectedThermometer.id),
    });
    return items;
  }
  // A selected T(r) line: rename it or delete it (parity with the thermometer menu).
  if (selectedProfileLine) {
    const index = (profileLines ?? []).findIndex((l) => l.id === selectedProfileLine.id);
    const currentLabel = lineLabel(selectedProfileLine, index);
    const flow = flowOf(selectedProfileLine);
    return [
      {
        key: 'renameLine',
        label: 'Rename',
        icon: MENU_ICONS.rename,
        onClick: () =>
          promptRenameProfileLine(currentLabel, LINE_NOUN[lineKind(selectedProfileLine)], (name) =>
            useCommonStore.getState().renameProfileLine(expId, selectedProfileLine.id, name || undefined),
          ),
      },
      // A heat flow arrow's own submenus: its region's outline, and its arrows' style, density and size.
      ...(flow ? flowSubmenuItems(flow, (patch) => setFlowOption(expId, selectedProfileLine.id, patch)) : []),
      {
        key: 'deleteLine',
        label: 'Delete',
        icon: MENU_ICONS.delete,
        onClick: () => confirmDeleteProfileLine(expId, selectedProfileLine.id),
      },
    ];
  }
  // Over the empty image: add a thermometer (and an annotation), plus a "delete all" entry for each
  // kind only when there is actually something to delete (hidden, not greyed out).
  const items: NonNullable<MenuProps['items']> = [
    { key: 'add', label: 'Add a thermometer', icon: MENU_ICONS.thermometer, onClick: onAdd },
  ];
  if (canAskMoment && onAskMoment) {
    // Offered for every Q&A model — a text-only one can't see the frame, but the moment still carries its
    // readings + frame stats (the Q&A panel's banner explains the difference).
    items.unshift({
      key: 'askMoment',
      label: 'Ask about this moment',
      icon: MENU_ICONS.askMoment,
      onClick: onAskMoment,
    });
  }
  if (onAddProfileLine) {
    items.push({ key: 'addLine', label: 'Add a thermoruler', icon: MENU_ICONS.line, onClick: onAddProfileLine });
  }
  if (onAddProtractor) {
    items.push({
      key: 'addProtractor',
      label: 'Add a thermoprotractor',
      icon: MENU_ICONS.protractor,
      onClick: onAddProtractor,
    });
  }
  if (onAddHeatFlow) {
    items.push({
      key: 'addHeatFlow',
      label: 'Add a heat flow arrow',
      icon: MENU_ICONS.heatFlow,
      onClick: onAddHeatFlow,
    });
  }
  if (onSetDiffReference) {
    items.push({
      key: 'setDiffRef',
      label: 'Set current frame as Δ reference',
      icon: MENU_ICONS.diffReference,
      onClick: onSetDiffReference,
    });
  }
  if (canAddAnnotation) {
    items.push({
      key: 'addAnnotation',
      label: 'Add annotation',
      icon: MENU_ICONS.annotation,
      onClick: onAddAnnotation,
    });
  }
  if (thermometersId.length > 0) {
    items.push({
      key: 'deleteAll',
      label: 'Delete all thermometers',
      icon: MENU_ICONS.delete,
      onClick: () => confirmDeleteAllThermometers(expId),
    });
  }
  if ((profileLines?.length ?? 0) > 0) {
    items.push({
      key: 'deleteAllLines',
      label: `Delete all ${allLinesNoun(profileLines)}`,
      icon: MENU_ICONS.delete,
      onClick: () => confirmDeleteAllProfileLines(expId),
    });
  }
  if (annotationCount > 0) {
    items.push({
      key: 'deleteAllAnnotations',
      label: 'Delete all annotations',
      icon: MENU_ICONS.delete,
      onClick: onDeleteAllAnnotations,
    });
  }
  if (onSetThumbnail) {
    // The picture on the card AND the view visitors open on (setExperimentThumbnail) — one moment, pinned.
    items.push({
      key: 'setThumbnail',
      label: 'Set as thumbnail & opening view',
      icon: MENU_ICONS.thumbnail,
      onClick: onSetThumbnail,
    });
  }
  if (onScreenshot) {
    // Last on purpose. Reachable on touch too: a long press on the player opens this menu.
    items.push({
      key: 'screenshot',
      label: 'Save a screenshot (PNG)',
      icon: MENU_ICONS.screenshot,
      onClick: onScreenshot,
    });
  }
  return items;
};
