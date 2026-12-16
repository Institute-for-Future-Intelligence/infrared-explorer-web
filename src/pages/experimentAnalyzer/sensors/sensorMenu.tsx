import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { Dropdown, Radio } from 'antd';
import type { MenuProps } from 'antd';
import { SlidersHorizontal } from 'lucide-react';
import { MENU_ICONS, MENU_ICON_SIZE } from '../../../components/menuIcons';
import {
  MAX_PROBES,
  REFERENCE_PROBE,
  SENSOR_SPECS,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  addSensorProbe,
  probeLetter,
  removeSensorProbe,
  sensorProbes,
  shapeSensorProbe,
  shapeSensorRing,
} from '../../../measure/core/virtualSensors';
import { REGION_KINDS, asRegionType, regionTypeName } from './regionTypes';
import { updateSensor, useSensorUi, useSensors } from './sensorStore';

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
  /** The frame on screen: a region sensor turned into one that counts past a temperature starts from it. */
  frame?: SensorFrame | null;
  onDelete: (sensor: VirtualSensor) => void;
  onClose: () => void;
}

type Item = NonNullable<MenuProps['items']>[number];

// One submenu of radios, as the player's own Measuring Area one (thermometers/measuringAreaMenu.tsx): the
// options in a column, the one picked marked. The wrapper swallows the click so picking leaves the menu
// open — the choice shows on the frame at once.
const radioStyle = { display: 'flex', alignItems: 'center', height: 32, margin: 0 };
const radioSubmenu = <T extends string>(spec: {
  key: string;
  label: string;
  icon: ReactNode;
  value: T;
  options: { value: T; label: string }[];
  onPick: (value: T) => void;
}): Item => ({
  key: spec.key,
  label: spec.label,
  icon: spec.icon,
  children: [
    {
      key: `${spec.key}-radios`,
      style: {
        backgroundColor: 'transparent',
        cursor: 'default',
        height: 'auto',
        lineHeight: 'normal',
        margin: 0,
        padding: '4px 8px',
      },
      label: (
        <div style={{ display: 'flex', justifyContent: 'center' }} onClick={(e) => e.stopPropagation()}>
          <Radio.Group
            style={{ display: 'flex', flexDirection: 'column' }}
            value={spec.value}
            onChange={(e) => spec.onPick(e.target.value)}
          >
            {spec.options.map((o) => (
              <Radio key={o.value} style={radioStyle} value={o.value}>
                {o.label}
              </Radio>
            ))}
          </Radio.Group>
        </div>
      ),
    },
  ],
});

/**
 * A sensor's right-click menu — everything that is done to a sensor is here (user, 2026-12-15: no keys
 * beside its label). On a probe of a differential thermometer: that probe's measuring area, and taking it
 * off. On any part of one: one more probe. On a region sensor: its type — what it reads of its region
 * (regionTypes.ts) — and its outline. On a heat flux sensor,
 * whether it reads a disc or a rectangle, and which of its arrows are drawn — the large one across the
 * whole of it, the small ones of the flow inside (all here only, not in its settings: user, 2026-12-16).
 * On every sensor: its settings,
 * and deleting it. It opens where the pointer was, in place of the player's own menu.
 */
const SensorMenu = ({ expId, at, view, frame, onDelete, onClose }: Props) => {
  const sensors = useSensors(expId);
  const sensor = at ? sensors.find((s) => s.id === at.id) : undefined;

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
  const probes = sensorProbes(sensor);
  const probe = at.probe != null && probes[at.probe] ? at.probe : null;
  const items: Item[] = [];

  if (probe != null) {
    items.push(
      radioSubmenu<'point' | 'rect' | 'ellipse'>({
        key: 'probeArea',
        label: `Measuring Area (${probeLetter(probe)})`,
        icon: MENU_ICONS.measuringArea,
        value: probes[probe].area?.shape ?? 'point',
        options: [
          { value: 'point', label: 'Point' },
          { value: 'rect', label: 'Rectangle' },
          { value: 'ellipse', label: 'Ellipse' },
        ],
        onPick: (shape) => updateSensor(expId, shapeSensorProbe(sensor, probe, shape)),
      }),
    );
  } else if (spec.geometry === 'box') {
    items.push(
      radioSubmenu<SensorKind>({
        key: 'type',
        label: 'Type',
        icon: MENU_ICONS.sensorType,
        value: sensor.kind,
        options: REGION_KINDS.map((kind) => ({ value: kind, label: regionTypeName(kind) })),
        onPick: (kind) => updateSensor(expId, asRegionType(sensor, kind, frame)),
      }),
      radioSubmenu<'rect' | 'ellipse'>({
        key: 'region',
        label: 'Measuring Area',
        icon: MENU_ICONS.measuringArea,
        value: sensor.ellipse ? 'ellipse' : 'rect',
        options: [
          { value: 'rect', label: 'Rectangle' },
          { value: 'ellipse', label: 'Ellipse' },
        ],
        onPick: (shape) => updateSensor(expId, { ...sensor, ellipse: shape === 'ellipse' }),
      }),
    );
  } else if (spec.rectangle) {
    items.push(
      radioSubmenu<'circle' | 'rect'>({
        key: 'ringShape',
        label: 'Measuring Area',
        icon: MENU_ICONS.measuringArea,
        value: sensor.rect ? 'rect' : 'circle',
        options: [
          { value: 'circle', label: 'Circle' },
          { value: 'rect', label: 'Rectangle' },
        ],
        onPick: (shape) => updateSensor(expId, shapeSensorRing(sensor, shape, view.w || 300, view.h || 400)),
      }),
    );
  }
  if (spec.flowField) {
    // Its two kinds of arrow: both, or one of them — never neither (a compass with no arrow says nothing
    // on the picture), which is why these are three to pick from and not two boxes to tick. (Drawn is
    // what a sensor is without a word about it: only "not" is kept.)
    items.push(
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
    );
  }
  if (spec.probes) {
    items.push({
      key: 'addPoint',
      label: 'Add Point',
      icon: MENU_ICONS.addPoint,
      disabled: probes.length >= MAX_PROBES,
      onClick: () => updateSensor(expId, addSensorProbe(sensor, view.w || 300, view.h || 400)),
    });
    // (The reference stays, and so do two points at least.)
    if (probe != null && probe !== REFERENCE_PROBE && probes.length > 2) {
      items.push({
        key: 'deletePoint',
        label: `Delete Point ${probeLetter(probe)}`,
        icon: MENU_ICONS.deletePoint,
        onClick: () => updateSensor(expId, removeSensorProbe(sensor, probe)),
      });
    }
  }
  if (items.length) items.push({ type: 'divider' });
  items.push({
    key: 'settings',
    label: 'Settings',
    icon: <SlidersHorizontal size={MENU_ICON_SIZE} />,
    onClick: () => useSensorUi.getState().openSettings(sensor.id),
  });
  items.push({
    key: 'delete',
    label: 'Delete',
    icon: MENU_ICONS.delete,
    danger: true,
    onClick: () => onDelete(sensor),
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
      rootClassName="player-context-menu vsensor-menu"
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
