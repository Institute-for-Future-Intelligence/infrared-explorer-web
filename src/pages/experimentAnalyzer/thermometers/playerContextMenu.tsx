import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { MenuProps } from 'antd';
import { Checkbox, Modal } from 'antd';
import { MeasuringAreaType, ProfileLine, Thermometer } from '../../../types';
import useCommonStore, { FrameHideKind, lineHideKind } from '../../../stores/common';
import { arcSubmenuItems, flowArrowsItem, flowOutlineItem, measuringAreaSubmenuItem } from './measuringAreaMenu';
import { MENU_ICONS } from '../../../components/menuIcons';
import { LINE_NOUN, arcOf, flowOf, isRuler, lineKind, pathOf } from '../../../utils/lineProfile';
import { PATH_MAX_POINTS } from '../../../measure/core/probeShapes';
import type { InstrumentKind } from '../../../measure/core/instruments';
import { framePointAt } from '../../../measure/framePointer';
import { setArcRings, setFlowOption } from '../profileLine/addShapedLine';
import { instrumentOf } from '../instruments/instruments';
import { sensorsOf } from '../sensors/sensorStore';
import {
  deleteItem,
  instrumentMenuItems,
  instrumentTitle,
  renameItem,
  selectionMenuItems,
  typeItem,
} from '../instruments/instrumentMenu';
import { thermometerReadingItem } from '../instruments/thermometerMenu';
import type { FrameOnScreen } from '../instruments/thermometerReadings';

// Shared "Delete?" confirm (red OK) for every destructive thermometer action — the player menu and
// the keyboard-delete shortcut both go through these so deleting always asks first. Only one confirm
// is ever open: pressing Delete again (or key auto-repeat) while it's up would otherwise stack copies.
// `okText` is the red button's word: "Delete" for one item or a selection, "Clear" for the right-click
// Clear submenu's entries.
let confirmOpen = false;
export const confirmDelete = (title: string, onOk: () => void, content?: string, okText = 'Delete') => {
  if (confirmOpen) return;
  confirmOpen = true;
  Modal.confirm({
    title,
    content,
    okText,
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
  confirmDelete(
    'Clear all thermometers?',
    () => useCommonStore.getState().removeAllThermometers(expId),
    undefined,
    'Clear',
  );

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

// The kinds on the frame — what the Clear and Hide submenus list: thermometers, the three line tools (a
// folded thermoruler is a thermoruler), the virtual sensors and annotations — each with its plural and its
// icon.
const FRAME_KINDS: { kind: FrameHideKind; noun: string; icon: ReactNode }[] = [
  { kind: 'thermometers', noun: 'thermometers', icon: MENU_ICONS.thermometer },
  { kind: 'ruler', noun: 'thermorulers', icon: MENU_ICONS.line },
  { kind: 'arc', noun: 'thermoprotractors', icon: MENU_ICONS.protractor },
  { kind: 'flow', noun: 'heat flow arrows', icon: MENU_ICONS.heatFlow },
  { kind: 'sensors', noun: 'sensors', icon: MENU_ICONS.sensorType },
  { kind: 'annotations', noun: 'annotations', icon: MENU_ICONS.annotation },
];

// A menu row's checkbox, in its icon slot. The row's click toggles it; the box itself only shows the state.
const rowCheckbox = (checked: boolean, indeterminate = false) => (
  <Checkbox checked={checked} indeterminate={indeterminate} style={{ pointerEvents: 'none' }} />
);

// The keys of the Hide submenu's rows — the checkboxes a click on which leaves the menu up.
const HIDE_ROW_KEY = 'hide-';

/**
 * Keeps the player's right-click menu up after a click on one of the Hide submenu's checkboxes, so several
 * kinds can be hidden or shown in one visit (the app's menus do the same for a checkbox row); every other
 * row closes it as before. antd closes a Dropdown on any item click, and rc-menu the open submenu with it,
 * so both are controlled here and the two closes such a click sets off are let pass. `open` / `setOpen`
 * are the player's own menu state. Spread `menu` into the Dropdown's `menu` beside its items, and give
 * the Dropdown `onOpenChange` and, as its `open`, the `open` returned here.
 */
export const usePlayerMenuHold = (open: boolean, setOpen: (open: boolean) => void) => {
  const [openKeys, setOpenKeys] = useState<string[]>([]);
  // True from a click on a Hide checkbox until that click's event is over.
  const held = useRef(false);
  // What the Dropdown is given as `open`: it closes one render after the player's own flag does. A closed
  // Dropdown's content is frozen (rc-trigger renders a closed popup from its cache), so the Menu inside
  // never hears of open keys that are emptied in the render that closes it — and a submenu that was out
  // (Add ›, after a click on one of its rows) stayed on screen by itself, its popup being a layer of its
  // own. So the submenus are closed first, with the Dropdown still up, and the Dropdown after them; both
  // before the browser paints.
  const [shown, setShown] = useState(open);
  useLayoutEffect(() => {
    if (open) setShown(true);
    else if (openKeys.length > 0) setOpenKeys([]);
    else setShown(false);
  }, [open, openKeys]);
  const menu: Pick<MenuProps, 'openKeys' | 'onOpenChange' | 'onClick'> = {
    openKeys,
    onOpenChange: (keys) => {
      if (!held.current) setOpenKeys(keys);
    },
    onClick: ({ key }) => {
      if (!key.startsWith(HIDE_ROW_KEY)) return;
      held.current = true;
      // The closes come within this click's own event (the Dropdown's, then the submenu's).
      setTimeout(() => {
        held.current = false;
      }, 0);
    },
  };
  const onOpenChange = (next: boolean, info?: { source: 'trigger' | 'menu' }) => {
    if (!next && info?.source === 'menu' && held.current) return;
    setOpen(next);
  };
  return { menu, onOpenChange, open: open || shown };
};

// Ask, then delete every line of one kind (the rest stay).
const confirmClearLineKind = (expId: string, kind: FrameHideKind, noun: string) => {
  const ids = (useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? [])
    .filter((l) => lineHideKind(l) === kind)
    .map((l) => l.id);
  if (ids.length === 0) return;
  confirmDelete(
    `Clear all ${noun}?`,
    () => useCommonStore.getState().removeFrameItems(expId, { thermometers: [], profileLines: ids }),
    undefined,
    'Clear',
  );
};

// Ask, then delete every virtual sensor (the length scale with them).
const confirmClearSensors = (expId: string) => {
  const ids = sensorsOf(expId).map((s) => s.id);
  if (ids.length === 0) return;
  confirmDelete(
    'Clear all sensors?',
    () => useCommonStore.getState().removeFrameItems(expId, { thermometers: [], profileLines: [], sensors: ids }),
    undefined,
    'Clear',
  );
};

// The one entry a right-click menu offers while several items are selected on the frame.
export const deleteSelectedLabel = (count: number) => `Delete ${count} selected items`;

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
  a?.measuringAreaHeight === b?.measuringAreaHeight &&
  a?.primary === b?.primary &&
  a?.log === b?.log;

/**
 * Convert a right-click's clientX/clientY to a [0,1] fraction within the overlay element `elementId`,
 * so a new thermometer / annotation lands where the user clicked instead of at the centre. Returns
 * null when the element is missing or not laid out yet (caller then falls back to the centre). The
 * fraction is of the element's own box — the frame as stored — whichever way up the frame is shown
 * (measure/framePointer.ts).
 */
export const clickFraction = (elementId: string, clientX: number, clientY: number) => {
  const el = document.getElementById(elementId);
  if (!el) return null;
  const at = framePointAt(el, clientX, clientY);
  if (!at.width || !at.height) return null;
  return {
    x: Math.min(1, Math.max(0, at.fx)),
    y: Math.min(1, Math.max(0, at.fy)),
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
  // A thermoruler's Add Point / Delete Point, where the menu was opened. Absent → not offered.
  onAddRulerPoint?: (lineId: string) => void;
  onDeleteRulerPoint?: (lineId: string) => void;
  // Whether to offer the "Add annotation" entry (the analyzer is a local sandbox, so always on).
  canAddAnnotation: boolean;
  onAdd: () => void;
  onAddAnnotation: () => void;
  onPickMeasuringArea: (type: MeasuringAreaType) => void;
  // A thermometer's Type: turn it into a sensor that reads the same place (instruments/instrumentType.ts).
  // The thermometer is then gone, and the player closes this menu. Absent → not offered.
  onPickThermometerType?: (kind: InstrumentKind) => void;
  // The picture has no clock (a photo, a set of them): a type that needs a recording says so.
  noClock?: boolean;
  // The frame on screen: a thermometer's Reading lists what each of its readings is there. Absent → the
  // thermometer's menu has no Reading.
  frame?: FrameOnScreen;
  onDeleteAllAnnotations: () => void;
  // The Clear submenu's "Clear all": every thermometer, line and annotation on the frame, asking once.
  // Absent → not offered.
  onDeleteEverything?: () => void;
  // The kinds hidden on the frame (store hiddenOnFrame[expId]): the state of the Hide submenu's checkboxes.
  hiddenOnFrame?: FrameHideKind[];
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
 * The player's right-click menu. With several items selected it only deletes them; with a thermometer or a
 * line selected it is that instrument's own menu (instruments/instrumentMenu.tsx: its title, its shape, how
 * it is drawn, Rename, Delete); over the empty image it's the background menu (an Add submenu, a Clear submenu, a Hide submenu,
 * set as thumbnail, save a screenshot). Every delete asks for confirmation first.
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
  onAddRulerPoint,
  onDeleteRulerPoint,
  canAddAnnotation,
  onAdd,
  onAddAnnotation,
  onPickMeasuringArea,
  onPickThermometerType,
  noClock,
  frame,
  onDeleteAllAnnotations,
  onDeleteEverything,
  hiddenOnFrame,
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
        label: 'Set as thumbnail',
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
  // Several items selected: what they are together, and taking them all off.
  if (multiSelect && multiSelect.count > 1) return selectionMenuItems(multiSelect.count, multiSelect.onDelete);
  // An instrument's own menu, laid out as every instrument's is (instruments/instrumentMenu.tsx): whose it
  // is, its shape, how it is drawn, its name, and deleting it.
  const thermometer = selectedThermometer && instrumentOf(expId, 'thermometers', selectedThermometer.id);
  if (selectedThermometer && thermometer) {
    return instrumentMenuItems({
      title: instrumentTitle(thermometer),
      // What it reads of its place: over an area, a region's sensor instead (Type) — and which of its own
      // readings its label shows (its temperature, how fast that changes, what its area holds).
      read: [
        onPickThermometerType && typeItem(thermometer, !!noClock, onPickThermometerType),
        frame && thermometerReadingItem(selectedThermometer, thermometer.place, frame),
      ],
      shape: [measuringAreaSubmenuItem(selectedThermometer, onPickMeasuringArea)],
      // An empty name clears it: back to a T-number (renameThermometer). The chart label follows.
      own: [renameItem(expId, thermometer)],
      remove: [deleteItem(() => confirmDeleteThermometer(expId, selectedThermometer.id))],
    });
  }
  const line = selectedProfileLine && instrumentOf(expId, 'profileLines', selectedProfileLine.id);
  if (selectedProfileLine && line) {
    const flow = flowOf(selectedProfileLine);
    const arc = arcOf(selectedProfileLine);
    const setFlow = (patch: Parameters<typeof setFlowOption>[2]) => setFlowOption(expId, selectedProfileLine.id, patch);
    // A thermoruler's points: two when it is straight, more once it has been folded.
    const rulerPoints = isRuler(selectedProfileLine) ? (pathOf(selectedProfileLine)?.points.length ?? 2) : 0;
    return instrumentMenuItems({
      title: instrumentTitle(line),
      shape: [
        // A heat flow arrow's region's outline.
        flow && flowOutlineItem(flow, setFlow),
        // A thermoprotractor's: how many concentric arcs it reads.
        ...(arc ? arcSubmenuItems(arc, (rings) => setArcRings(expId, selectedProfileLine.id, rings)) : []),
        // A thermoruler's: fold it where the menu was opened, and take a joint out again — the only way
        // its points come and go.
        rulerPoints >= 2 &&
          rulerPoints < PATH_MAX_POINTS &&
          onAddRulerPoint && {
            key: 'addRulerPoint',
            label: 'Add Point',
            icon: MENU_ICONS.addPoint,
            onClick: () => onAddRulerPoint(selectedProfileLine.id),
          },
        rulerPoints > 2 &&
          onDeleteRulerPoint && {
            key: 'deleteRulerPoint',
            label: 'Delete Point',
            icon: MENU_ICONS.deletePoint,
            onClick: () => onDeleteRulerPoint(selectedProfileLine.id),
          },
      ],
      // A heat flow arrow's arrows: their style, how many, how large.
      display: [flow && flowArrowsItem(flow, setFlow)],
      own: [renameItem(expId, line)],
      remove: [deleteItem(() => confirmDeleteProfileLine(expId, selectedProfileLine.id))],
    });
  }
  // Over the empty image, two groups with a divider between them. First what is on the frame: the Add
  // submenu (a thermometer, the three line tools, an annotation), the Clear submenu (each kind, or all of
  // them) and the Hide submenu (a checkbox for each kind, or all of them) — both list a kind only when
  // there is something of it (left out, not greyed out), and are left
  // out when there is nothing at all. Then what is done with the frame on screen: ask about this moment, make it
  // the Δ reference, set it as the thumbnail, save a screenshot.
  const items: NonNullable<MenuProps['items']> = [];
  const addItems: NonNullable<MenuProps['items']> = [
    { key: 'add', label: 'Thermometer', icon: MENU_ICONS.thermometer, onClick: onAdd },
  ];
  if (onAddProfileLine) {
    addItems.push({ key: 'addLine', label: 'Thermoruler', icon: MENU_ICONS.line, onClick: onAddProfileLine });
  }
  if (onAddProtractor) {
    addItems.push({
      key: 'addProtractor',
      label: 'Thermoprotractor',
      icon: MENU_ICONS.protractor,
      onClick: onAddProtractor,
    });
  }
  if (onAddHeatFlow) {
    addItems.push({ key: 'addHeatFlow', label: 'Heat flow arrow', icon: MENU_ICONS.heatFlow, onClick: onAddHeatFlow });
  }
  if (canAddAnnotation) {
    addItems.push({
      key: 'addAnnotation',
      label: 'Annotation',
      icon: MENU_ICONS.annotation,
      onClick: onAddAnnotation,
    });
  }
  items.push({ key: 'addMenu', label: 'Add', icon: MENU_ICONS.add, children: addItems });
  // The kinds there are something of on the frame — what Clear and Hide act on.
  const present = FRAME_KINDS.filter(({ kind }) =>
    kind === 'thermometers'
      ? thermometersId.length > 0
      : kind === 'annotations'
        ? annotationCount > 0
        : kind === 'sensors'
          ? // (Read as the menu is built: the player draws again whenever its experiment changes.)
            sensorsOf(expId).length > 0
          : (profileLines ?? []).some((l) => lineHideKind(l) === kind),
  );
  if (present.length > 0) {
    const clearItems: NonNullable<MenuProps['items']> = present.map(({ kind, noun, icon }) => ({
      key: `clear-${kind}`,
      label: `All ${noun}`,
      icon,
      onClick: () =>
        kind === 'thermometers'
          ? confirmDeleteAllThermometers(expId)
          : kind === 'annotations'
            ? onDeleteAllAnnotations()
            : kind === 'sensors'
              ? confirmClearSensors(expId)
              : confirmClearLineKind(expId, kind, noun),
    }));
    if (onDeleteEverything) {
      // Everything on the frame — thermometers, lines and notes, shown or hidden — behind one confirm.
      clearItems.push(
        { type: 'divider' },
        { key: 'clearAll', label: 'Clear all', icon: MENU_ICONS.delete, danger: true, onClick: onDeleteEverything },
      );
    }
    items.push({ key: 'clearMenu', label: 'Clear', icon: MENU_ICONS.delete, children: clearItems });

    // The Hide submenu, laid out like Clear: a checkbox for each kind there is something of — ticked while
    // that kind is hidden — then "Hide all". It was a single "Show all" checkbox for everything on the
    // frame. Hidden items are only not drawn: they stay in the experiment, the charts and the AI's data.
    // A click on one of these rows leaves the menu up (usePlayerMenuHold), so their keys share a prefix.
    const isHidden = (kind: FrameHideKind) => !!hiddenOnFrame?.includes(kind);
    const hideItems: NonNullable<MenuProps['items']> = present.map(({ kind, noun }) => ({
      key: `${HIDE_ROW_KEY}${kind}`,
      label: `All ${noun}`,
      icon: rowCheckbox(isHidden(kind)),
      onClick: () => useCommonStore.getState().setHiddenOnFrame(expId, [kind], !isHidden(kind)),
    }));
    // Everything at once: ticking hides every kind, unticking shows them all again. Adding an item while
    // they are hidden shows its own kind only (the store does that), which leaves the box half-ticked; a
    // click then hides the rest.
    const hiddenCount = present.filter(({ kind }) => isHidden(kind)).length;
    const allHidden = hiddenCount === present.length;
    hideItems.push(
      { type: 'divider' },
      {
        key: `${HIDE_ROW_KEY}all`,
        label: 'Hide all',
        icon: rowCheckbox(allHidden, hiddenCount > 0 && !allHidden),
        onClick: () =>
          useCommonStore.getState().setHiddenOnFrame(
            expId,
            FRAME_KINDS.map((k) => k.kind),
            !allHidden,
          ),
      },
    );
    items.push({ key: 'hideMenu', label: 'Hide', icon: MENU_ICONS.hide, children: hideItems });
  }
  // The second group: what is done with the frame on screen.
  const frameItems: NonNullable<MenuProps['items']> = [];
  if (canAskMoment && onAskMoment) {
    // Offered for every Q&A model — a text-only one can't see the frame, but the moment still carries its
    // readings + frame stats (the Q&A panel's banner explains the difference).
    frameItems.push({
      key: 'askMoment',
      label: 'Ask about this moment',
      icon: MENU_ICONS.askMoment,
      onClick: onAskMoment,
    });
  }
  if (onSetDiffReference) {
    frameItems.push({
      key: 'setDiffRef',
      label: 'Set current frame as Δ reference',
      icon: MENU_ICONS.diffReference,
      onClick: onSetDiffReference,
    });
  }
  if (onSetThumbnail) {
    // The picture on the card AND the view visitors open on (setExperimentThumbnail) — one moment, pinned.
    frameItems.push({
      key: 'setThumbnail',
      label: 'Set as thumbnail',
      icon: MENU_ICONS.thumbnail,
      onClick: onSetThumbnail,
    });
  }
  if (onScreenshot) {
    // Last on purpose. Reachable on touch too: a long press on the player opens this menu.
    frameItems.push({
      key: 'screenshot',
      label: 'Save a screenshot (PNG)',
      icon: MENU_ICONS.screenshot,
      onClick: onScreenshot,
    });
  }
  if (frameItems.length > 0) items.push({ type: 'divider' }, ...frameItems);
  return items;
};
