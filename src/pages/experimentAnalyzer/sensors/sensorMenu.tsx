import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Dropdown } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { MENU_ICONS } from '../../../components/menuIcons';
import useCommonStore from '../../../stores/common';
import { LineplotData } from '../../../types';
import {
  MAX_PROBES,
  REFERENCE_PROBE,
  SENSOR_SPECS,
  SensorChannel,
  SensorFrame,
  VirtualSensor,
  addSensorProbe,
  primaryChannel,
  probeLetter,
  removeSensorProbe,
  sensorChannels,
  sensorParam,
  sensorProbes,
  shapeSensorProbe,
  shownValue,
  shapeSensorRing,
  withPrimary,
} from '../../../measure/core/virtualSensors';
import { listInstruments } from '../instruments/instruments';
import {
  MenuItem,
  deleteItem,
  instrumentMenuItems,
  instrumentTitle,
  radioSubmenu,
  renameItem,
  selectionMenuItems,
  settingsItem,
  timeUnitItem,
  typeItem as typeMenuItem,
} from '../instruments/instrumentMenu';
import { formatReading, isPerTime, useRatePer } from '../instruments/rateUnit';
import { pickType } from '../instruments/instrumentType';
import { calibrationOf, isFahrenheit, liveReading, noClock as hasNoClock, waitsFor } from './sensorReadings';
import { addLengthScale, hasSettings, updateSensor, useSensorUi, useSensors } from './sensorStore';

/** Where a sensor's menu was asked for: on which sensor, on which of its probes (if on one), and where. */
export interface SensorMenuAt {
  id: string;
  probe?: number;
  x: number;
  y: number;
}

interface Props {
  expId: string;
  at: SensorMenuAt | null;
  /** The frame box on screen, in px: where a probe added from here is put, and what a circle is one in. */
  view: { w: number; h: number };
  /** The frame on screen: a sensor turned into one that counts past a temperature starts from it, and
   *  the Reading submenu says what each reading is on it. */
  frame?: SensorFrame | null;
  /** That frame as the player holds it: a thermometer the sensor is turned into reads its value from it. */
  buffer?: ArrayBufferLike | null;
  /** The sampled frames and where the frame on screen is among them: what a reading over time is read
   *  from (absent on a set of photos, which has no clock). */
  thermalData?: LineplotData | null;
  currFrameIndex?: number;
  /** A set of photos: no clock. (The sampled frames being absent does not say so: on a recording they
   *  are loaded only once something reads them.) */
  still?: boolean;
  /** Several items are selected on the frame, this sensor among them: the menu is then theirs together. */
  selection?: { count: number; onDelete: () => void } | null;
  onDelete: (sensor: VirtualSensor) => void;
  onClose: () => void;
}

/**
 * A sensor's right-click menu — everything that is done to a sensor is here (user, 2026-12-15: no keys
 * beside its label), laid out as every instrument's menu is (instruments/instrumentMenu.tsx): whose it is;
 * its type — what it reads of its place: another sensor of its group, or (a region's) a
 * thermometer, which is kept elsewhere, so the sensor is then gone and this menu with it — and the reading
 * its label shows; its shape (a region's or a
 * ring's outline, a probe's measuring area, a point more or less: the place of the right-click says which
 * probe); which of a heat flux sensor's arrows are drawn (here only, not in its settings: user,
 * 2026-12-16); its name and its settings; and deleting it. It opens where the pointer was, in place of
 * the player's own menu.
 */
const SensorMenu = ({
  expId,
  at,
  view,
  frame,
  buffer,
  thermalData,
  currFrameIndex,
  still,
  selection,
  onDelete,
  onClose,
}: Props) => {
  const sensors = useSensors(expId);
  const unit = useCommonStore((s) => s.temperatureUnit);
  // The time unit a speed is written per: the recording's (instruments/rateUnit.ts).
  const per = useRatePer(expId);
  const place = at ? sensors.findIndex((s) => s.id === at.id) : -1;
  const sensor = place >= 0 ? sensors[place] : undefined;

  // The menu is of the frame as it stood: the page scrolled, or the sensor gone, it goes too.
  useEffect(() => {
    if (!at) return;
    const close = () => onClose();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at, onClose]);
  useEffect(() => {
    if (at && !sensor) onClose();
  }, [at, sensor, onClose]);

  if (!at || !sensor) return null;
  const spec = SENSOR_SPECS[sensor.kind];
  const instrument = listInstruments({ sensors })[place];
  const probes = sensorProbes(sensor);
  const probe = at.probe != null && probes[at.probe] ? at.probe : null;
  const w = view.w || 300;
  const h = view.h || 400;

  // (1) What it reads.
  const noClock = hasNoClock(still, thermalData);
  const typeItem = typeMenuItem(instrument, noClock, (kind) => {
    if (pickType(expId, instrument, kind, buffer)) onClose();
  });
  // A front sensor and an edge sensor are one on screen, which finds its place one way or the other (user,
  // 2026-12-20: "Front 和 Edge 并成一个"; the core's SensorSpec.variantOf). Under it they are still the two
  // kinds, turned into one another as Type turns them.
  const locateItem =
    sensor.kind === 'front' || sensor.kind === 'edge'
      ? radioSubmenu<'front' | 'edge'>({
          key: 'locate',
          label: 'Locate By',
          icon: MENU_ICONS.sensorType,
          value: sensor.kind,
          options: [
            {
              value: 'front',
              label: 'A Set Temperature',
              note: 'x · v',
              title: 'Where the temperature along the line crosses a set value (Settings)',
            },
            {
              value: 'edge',
              label: 'The Steepest Change',
              note: 'x · ΔT · v',
              title: 'Where the temperature along the line changes most sharply, and by how much',
            },
          ],
          onPick: (kind) => {
            if (kind !== sensor.kind) pickType(expId, instrument, kind, buffer);
          },
        })
      : null;
  // Which point of its region a hot-spot tracker follows — here, one step away, and not in a settings
  // window that would hold this one switch (user, 2026-12-20: "挪到菜单"; sensorStore hasSettings).
  const followItem =
    sensor.kind === 'hotSpot'
      ? radioSubmenu<'hottest' | 'coldest'>({
          key: 'follow',
          label: 'Follow',
          icon: MENU_ICONS.sensorType,
          value: sensor.below ? 'coldest' : 'hottest',
          options: [
            { value: 'hottest', label: 'Hottest Point', title: 'Follow the hottest point of the region' },
            { value: 'coldest', label: 'Coldest Point', title: 'Follow the coldest point of the region' },
          ],
          onPick: (point) => updateSensor(expId, { ...sensor, below: point === 'coldest' }),
        })
      : null;
  // The reading its label shows: one of all it takes, each with what it is on the frame on screen — so
  // this is also where every reading of a sensor is seen at once. A sensor of probes has none to pick:
  // each of its probes writes its own. Nor has a sensor of one reading.
  const channels = sensorChannels(sensor);
  let readingItem: MenuItem | null = null;
  if (!probes.length && channels.length > 1) {
    const cal = calibrationOf(sensors);
    const values = liveReading(sensor, frame ?? null, cal, thermalData, currFrameIndex).values;
    const waits = (channel: SensorChannel) =>
      waitsFor(sensor, channel, cal) ?? (channel.time && noClock ? `${channel.name}: needs a recording` : null);
    const wantsScale = !cal.cmPerPx && channels.some((c) => c.scale);
    readingItem = radioSubmenu<string>({
      key: 'reading',
      label: 'Reading',
      icon: MENU_ICONS.reading,
      value: primaryChannel(sensor)?.key,
      options: channels.map((channel) => {
        const why = waits(channel);
        return {
          value: channel.key,
          label: (
            <>
              <b>{channel.label}</b> {channel.name}
            </>
          ),
          note: why ? '—' : formatReading(channel, values[channel.key], cal, isFahrenheit(unit), per),
          disabled: !!why,
          title: why ?? 'Show this reading on the label',
        };
      }),
      onPick: (key) => updateSensor(expId, withPrimary(sensor, key)),
      // The readings that wait for a length scale: the way to one is here, not back through the library.
      foot: wantsScale ? (
        <button
          type="button"
          className="instrument-menu-foot"
          onClick={() => {
            addLengthScale(expId, { width: w, height: h }, frame);
            onClose();
          }}
        >
          <PlusOutlined /> Add a length scale
        </button>
      ) : null,
    });
  }

  // (2) Its shape.
  const shape: (MenuItem | null | false)[] = [];
  if (probe != null) {
    shape.push(
      radioSubmenu<'point' | 'rect' | 'ellipse' | 'ring'>({
        key: 'probeArea',
        label: `Measuring Area (${probeLetter(probe)})`,
        icon: MENU_ICONS.measuringArea,
        value: probes[probe].area?.shape ?? 'point',
        options: [
          { value: 'point', label: 'Point' },
          { value: 'rect', label: 'Rectangle' },
          { value: 'ellipse', label: 'Ellipse' },
          // (As a thermometer's: an ellipse with a hole in its middle, of which the band is read.)
          { value: 'ring', label: 'Ring' },
        ],
        onPick: (area) => updateSensor(expId, shapeSensorProbe(sensor, probe, area)),
      }),
    );
  } else if (spec.geometry === 'box') {
    shape.push(
      radioSubmenu<'rect' | 'ellipse'>({
        key: 'region',
        label: 'Measuring Area',
        icon: MENU_ICONS.measuringArea,
        value: sensor.ellipse ? 'ellipse' : 'rect',
        options: [
          { value: 'rect', label: 'Rectangle' },
          { value: 'ellipse', label: 'Ellipse' },
        ],
        onPick: (outline) => updateSensor(expId, { ...sensor, ellipse: outline === 'ellipse' }),
      }),
    );
  } else if (spec.rectangle || spec.oval) {
    // A ring's outline: a heat flux sensor reads a disc or a rectangle, a ring sensor round a circle or
    // an ellipse.
    const other = spec.rectangle ? ('rect' as const) : ('ellipse' as const);
    shape.push(
      radioSubmenu<'circle' | 'rect' | 'ellipse'>({
        key: 'ringShape',
        label: 'Measuring Area',
        icon: MENU_ICONS.measuringArea,
        value: sensor[other] ? other : 'circle',
        options: [
          { value: 'circle', label: 'Circle' },
          { value: other, label: other === 'rect' ? 'Rectangle' : 'Ellipse' },
        ],
        onPick: (outline) => updateSensor(expId, shapeSensorRing(sensor, outline, w, h)),
      }),
    );
  }
  if (spec.probes) {
    shape.push({
      key: 'addPoint',
      label: 'Add Point',
      icon: MENU_ICONS.addPoint,
      disabled: probes.length >= MAX_PROBES,
      onClick: () => updateSensor(expId, addSensorProbe(sensor, w, h)),
    });
    // (The reference stays, and so do two points at least.)
    if (probe != null && probe !== REFERENCE_PROBE && probes.length > 2) {
      shape.push({
        key: 'deletePoint',
        label: `Delete Point ${probeLetter(probe)}`,
        icon: MENU_ICONS.deletePoint,
        onClick: () => updateSensor(expId, removeSensorProbe(sensor, probe)),
      });
    }
  }

  // (3) How it is drawn. A heat flux sensor's two kinds of arrow: both, or one of them — never neither (a
  // compass with no arrow says nothing on the picture), which is why these are three to pick from and not
  // two boxes to tick. (Drawn is what a sensor is without a word about it: only "not" is kept.)
  const display: MenuItem[] = spec.flowField
    ? [
        radioSubmenu<'both' | 'needle' | 'field'>({
          key: 'arrows',
          label: 'Arrows',
          icon: MENU_ICONS.heatFlow,
          value: sensor.field === false ? 'needle' : sensor.needle === false ? 'field' : 'both',
          options: [
            { value: 'both', label: 'Large and Small' },
            { value: 'needle', label: 'Large Only' },
            { value: 'field', label: 'Small Only' },
          ],
          onPick: (shown) => {
            const next = { ...sensor };
            delete next.needle;
            delete next.field;
            if (shown === 'needle') next.field = false;
            if (shown === 'field') next.needle = false;
            updateSensor(expId, next);
          },
        }),
      ]
    : [];

  // The time unit, while its label shows a reading counted per time — a front's or a tracked spot's speed:
  // the recording's one pick, the same a thermometer's dT/dt is written by.
  const shownChannel = primaryChannel(sensor);
  const timeUnit =
    shownChannel && isPerTime(shownChannel.quantity) && !noClock
      ? timeUnitItem(expId, shownValue(shownChannel.quantity, 0, calibrationOf(sensors), isFahrenheit(unit)).unit)
      : null;
  // A length scale's one number: the real length it stands for. The window it is typed in is its settings'.
  const lengthItem: MenuItem = {
    key: 'length',
    icon: MENU_ICONS.length,
    label: (
      <span className="instrument-menu-option">
        <span>Length</span>
        <span className="instrument-menu-note">{Number((sensorParam(sensor, 'lengthCm') ?? 0).toFixed(2))} cm</span>
      </span>
    ),
    onClick: () => useSensorUi.getState().openSettings(sensor.id),
  };

  const items =
    selection && selection.count > 1
      ? selectionMenuItems(selection.count, selection.onDelete)
      : instrumentMenuItems({
          title: instrumentTitle(instrument),
          read: [typeItem, locateItem, followItem, readingItem, timeUnit],
          shape,
          display,
          // (A length scale is "the length scale": it has no label to rename. And it is set up with one
          // number, which its row names and shows — "Settings" said nothing of it: user, 2026-12-20.)
          own:
            sensor.kind === 'scale'
              ? [lengthItem]
              : [
                  renameItem(expId, instrument),
                  hasSettings(sensor.kind) && settingsItem(() => useSensorUi.getState().openSettings(sensor.id)),
                ],
          remove: [deleteItem(() => onDelete(sensor))],
        });

  // The anchor is put on the page itself: the layer sits in a box that may be turned, where a fixed
  // position is not the window's.
  return createPortal(
    <Dropdown
      // A menu asked for somewhere else is a new menu: no submenu of the last one stays out.
      key={`${at.id}:${at.probe ?? ''}:${at.x}:${at.y}`}
      open
      menu={{ items, onClick: onClose }}
      trigger={['click']}
      rootClassName="player-context-menu vsensor-menu instrument-menu"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <span
        aria-hidden
        style={{ position: 'fixed', left: at.x, top: at.y, width: 1, height: 1, pointerEvents: 'none' }}
      />
    </Dropdown>,
    document.body,
  );
};

export default SensorMenu;
