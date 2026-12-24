// An instrument's own right-click menu: one skeleton for all eighteen.
//
// A thermometer's, a line's and a sensor's menus were written three ways, in two components. They are
// still mounted where they were — the player's own menu (thermometers/playerContextMenu.tsx) and the
// sensor layer's (sensors/sensorMenu.tsx) — and each still says what ITS instrument offers; what goes in
// which order, how a title, a rename, a settings row and a delete look, and what a submenu of radios is,
// is said once, here. Five parts, always in this order, each left out where an instrument has nothing for
// it (left out, not greyed out):
//
//   ● S3 · Heat loss sensor  the title: its color, its label, what it is — not a row to press
//   ─────────────────
//   Type ▸  Reading ▸        (1) what it reads (Type: typeItem below, the same list on either side of
//                                a thermometer ↔ sensor turn)
//   Measuring Area ▸ …       (2) its shape: an outline, rings, a point more or less
//   Arrows ▸                 (3) how it is drawn
//   Rename   Settings        (4) the instrument itself
//   Delete                   (5) in red
//
// docs/instruments-architecture-plan.md §4.3.

import type { ReactNode } from 'react';
import type { MenuProps } from 'antd';
import { Modal, Radio } from 'antd';
import { SlidersHorizontal } from 'lucide-react';
import { MENU_ICONS, MENU_ICON_SIZE } from '../../../components/menuIcons';
import RenameInput from '../../../components/renameInput';
import { INSTRUMENT_SPECS, InstrumentKind } from '../../../measure/core/instruments';
import { isSensorKind, listedKind } from '../../../measure/core/virtualSensors';
import useCommonStore from '../../../stores/common';
import { Instrument, instrumentName, instrumentNoun, renameInstrument } from './instruments';
import { instrumentTypes } from './instrumentType';
import { RATE_PERS, RatePer, ratePerOf, rateUnitText } from './rateUnit';
import './instruments.css';

export type MenuItem = NonNullable<MenuProps['items']>[number];

/** The parts of an instrument's menu; `title` and `remove` are always there. */
export interface InstrumentMenuParts {
  title: MenuItem;
  /** (1) What it reads: its type, the reading on its label. */
  read?: (MenuItem | null | undefined | false)[];
  /** (2) Its shape: a measuring area, rings, a point more or less. */
  shape?: (MenuItem | null | undefined | false)[];
  /** (3) How it is drawn on the picture. */
  display?: (MenuItem | null | undefined | false)[];
  /** (4) The instrument itself: its name, its settings. */
  own?: (MenuItem | null | undefined | false)[];
  /** (5) Taking it off. */
  remove: MenuItem[];
}

/** The parts laid out in their order, a line between two that both have something. */
export function instrumentMenuItems(parts: InstrumentMenuParts): MenuItem[] {
  const groups = [[parts.title], parts.read, parts.shape, parts.display, parts.own, parts.remove]
    .map((group) => (group ?? []).filter((item): item is MenuItem => !!item))
    .filter((group) => group.length > 0);
  return groups.flatMap((group, i) => (i === 0 ? group : [{ type: 'divider' as const, key: `part-${i}` }, ...group]));
}

// The title is a row of the menu that is not for pressing: antd's own disabled row, with its grey taken
// off again (App.css .instrument-menu-title).
const titleRow = (content: ReactNode): MenuItem => ({
  key: 'title',
  disabled: true,
  className: 'instrument-menu-title',
  label: content,
});

/** "● S3 · Heat loss sensor": whose menu this is. (The length scale has no label: "Length scale".) */
export const instrumentTitle = (instrument: Pick<Instrument, 'label' | 'color' | 'kind' | 'spec'>): MenuItem =>
  titleRow(
    <span className="instrument-menu-title-row">
      {instrument.label ? (
        <>
          <i style={{ background: instrument.color }} />
          <b>{instrument.label}</b>
          <span>· {instrumentName(instrument)}</span>
        </>
      ) : (
        <b>{instrumentName(instrument)}</b>
      )}
    </span>,
  );

/** "3 selected": the menu of several items picked together on the frame. */
export const selectionTitle = (count: number): MenuItem =>
  titleRow(
    <span className="instrument-menu-title-row">
      <b>{count} selected</b>
    </span>,
  );

/** The menu of several items selected together: what they are, and taking them all off. */
export const selectionMenuItems = (count: number, onDelete: () => void): MenuItem[] =>
  instrumentMenuItems({
    title: selectionTitle(count),
    remove: [deleteItem(onDelete, `Delete ${count} items`)],
  });

export const deleteItem = (onClick: () => void, label = 'Delete'): MenuItem => ({
  key: 'delete',
  label,
  icon: MENU_ICONS.delete,
  danger: true,
  onClick,
});

export const settingsItem = (onClick: () => void): MenuItem => ({
  key: 'settings',
  label: 'Settings',
  icon: <SlidersHorizontal size={MENU_ICON_SIZE} />,
  onClick,
});

// Ask for a new name, prefilled with the current label. `onOk` receives the trimmed value — empty means
// "clear the name", back to the instrument's own numbered label ("T1", "R1", "S2"). Enter submits; the
// modal is captured so a keyboard submit can dismiss it just like clicking Rename.
const promptRename = (title: string, current: string, placeholder: string, onOk: (name: string) => void) => {
  let value = current;
  const submit = () => onOk(value.trim());
  const modal = Modal.confirm({
    title,
    icon: null,
    // A confirm focuses its OK button by default, which would take the focus from the name box.
    autoFocusButton: null,
    okText: 'Rename',
    content: (
      <RenameInput
        defaultValue={current}
        maxLength={40}
        placeholder={placeholder}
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

/** "Rename": any instrument's, the same prompt — an empty name gives it its own label back. */
export const renameItem = (expId: string, instrument: Instrument): MenuItem => ({
  key: 'rename',
  label: 'Rename',
  icon: MENU_ICONS.rename,
  onClick: () => {
    const noun = instrumentNoun(instrument);
    promptRename(`Rename ${noun}`, instrument.label, `${noun.charAt(0).toUpperCase()}${noun.slice(1)} name`, (name) =>
      renameInstrument(expId, instrument, name || undefined),
    );
  },
});

// Each option is a fixed-height row with its dot + label left-aligned, so the circles line up in a
// column; the whole group sizes to its widest option.
const radioStyle = { display: 'flex', alignItems: 'center', height: 32, margin: 0 };
const radioHostStyle = {
  backgroundColor: 'transparent',
  cursor: 'default',
  height: 'auto',
  lineHeight: 'normal',
  margin: 0,
  padding: '4px 8px',
};

export interface RadioOption<T> {
  value: T;
  label: ReactNode;
  /** Said at the row's right end, fainter: a type's readings, a reading's value. */
  note?: ReactNode;
  /** Cannot be picked — and why, as the row's tooltip. */
  disabled?: boolean;
  title?: string;
}

/**
 * One submenu of radios: `options` in a column, `value` the one picked, `onPick` with the one chosen. The
 * wrapper swallows the click so picking leaves the menu open — the choice shows on the frame at once, and
 * the next one is a click away. `foot` is put under the radios (a way to what a greyed row waits for).
 */
export const radioSubmenu = <T extends string | number>(spec: {
  key: string;
  label: string;
  icon: ReactNode;
  value: T | undefined;
  options: RadioOption<T>[];
  onPick: (value: T) => void;
  foot?: ReactNode;
}): MenuItem => {
  const noted = spec.options.some((o) => o.note != null);
  return {
    key: spec.key,
    label: spec.label,
    icon: spec.icon,
    children: [
      {
        key: `${spec.key}-radios`,
        // Take the row's layout over from antd: transparent (no hover), auto height for the stacked
        // radios, no inherited margin, and symmetric padding so the list is evenly spaced.
        style: radioHostStyle,
        label: (
          <div
            className={noted ? 'instrument-menu-radios is-noted' : 'instrument-menu-radios'}
            onClick={(e) => e.stopPropagation()}
          >
            <Radio.Group
              style={{ display: 'flex', flexDirection: 'column' }}
              value={spec.value}
              onChange={(e) => spec.onPick(e.target.value)}
            >
              {spec.options.map((o) => (
                <Radio key={String(o.value)} style={radioStyle} value={o.value} disabled={o.disabled} title={o.title}>
                  {noted ? (
                    <span className="instrument-menu-option">
                      <span>{o.label}</span>
                      <span className="instrument-menu-note">{o.note}</span>
                    </span>
                  ) : (
                    o.label
                  )}
                </Radio>
              ))}
            </Radio.Group>
            {spec.foot}
          </div>
        ),
      },
    ],
  };
};

/**
 * "Time Unit": what the recording's readings counted per unit of time — a thermometer's dT/dt, a front's
 * or a tracked spot's speed — are written per, on every label and every chart of one. One pick for the
 * recording, kept with its chart setup (rateUnit.ts); an instrument's menu offers it while its label shows
 * such a reading. `perSecondUnit`: that reading's unit as the core writes it ("°C/s", "cm/s").
 */
export const timeUnitItem = (expId: string, perSecondUnit: string): MenuItem =>
  radioSubmenu<RatePer>({
    key: 'rate-unit',
    label: 'Time Unit',
    icon: MENU_ICONS.reading,
    value: ratePerOf(expId),
    options: RATE_PERS.map(({ per, name }) => ({ value: per, label: name, note: rateUnitText(perSecondUnit, per) })),
    onPick: (per) => useCommonStore.getState().setRatePer(expId, per),
  });

// What a type reads, by symbol, as its row in the Type submenu says it; the same symbol twice (an area as
// a share and as cm²) once.
const symbolsOf = (kind: InstrumentKind) =>
  [...new Set(INSTRUMENT_SPECS[kind].channels.map((c) => c.label))].join(' · ');

/**
 * "Type": the kinds this instrument can be turned into where it stands (instrumentType.ts), itself
 * ticked, each with the symbols of what it reads. Null for an instrument that is only what it is.
 * `noClock`: the picture is a photo, or a set of them — a kind whose first reading needs a recording
 * says so. `onPick` does the turning (and, where the instrument moves to another store, closes the menu:
 * it was the old one's).
 */
export const typeItem = (
  instrument: Instrument,
  noClock: boolean,
  onPick: (kind: InstrumentKind) => void,
): MenuItem | null => {
  // (A kind that is no longer one to pick — a gradient ruler, which is a thermoruler's reading now, an
  // edge sensor, which is a front sensor's other way of finding its place: sensorMenu.tsx, Locate By — is
  // not listed, except as the row of a sensor that is one: instrumentTypes.)
  const kinds = instrumentTypes(instrument);
  if (kinds.length < 2) return null;
  return radioSubmenu<InstrumentKind>({
    key: 'type',
    label: 'Type',
    icon: MENU_ICONS.sensorType,
    value: instrument.kind,
    options: kinds.map((kind) => {
      const spec = INSTRUMENT_SPECS[kind];
      return {
        value: kind,
        // (A second way of working goes by the name of the kind it is one of: an edge sensor is "Front".)
        label: INSTRUMENT_SPECS[isSensorKind(kind) ? listedKind(kind) : kind].typeName,
        note: symbolsOf(kind),
        title:
          noClock && spec.channels[0]?.time ? `${spec.name}: ${spec.channels[0].label} needs a recording` : spec.what,
      };
    }),
    onPick,
  });
};
