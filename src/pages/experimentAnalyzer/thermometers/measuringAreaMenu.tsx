import type { ReactNode } from 'react';
import type { MenuProps } from 'antd';
import { Radio } from 'antd';
import { MeasuringAreaType, Thermometer } from '../../../types';
import { MENU_ICONS } from '../../../components/menuIcons';
import {
  ARC_RINGS,
  ArcShape,
  arcRings,
  FLOW_ARROW_SIZES,
  FLOW_ARROW_STYLES,
  FLOW_DENSITIES,
  FlowArrowStyle,
  FlowKind,
  FlowShape,
  flowArrowSize,
  flowArrowStyle,
  flowDensity,
  flowKind,
} from '../../../measure/core/probeShapes';

// Each option is a fixed-height row with its dot + label left-aligned, so the circles line up in a
// column; the whole group is then centred as a block in the popup (see the wrapper below).
const radioStyle = { display: 'flex', alignItems: 'center', height: 32, margin: 0 };

/**
 * "Measuring Area" submenu (Point / Rectangle / Ellipse) for the player right-click menu.
 * Pre-selects the thermometer's current type and calls `onPick` with the chosen one.
 * Returns null when no thermometer is selected so the caller can omit it.
 */
export const measuringAreaSubmenuItem = (
  thermometer: Thermometer | undefined,
  onPick: (type: MeasuringAreaType) => void,
): NonNullable<MenuProps['items']>[number] | null => {
  if (!thermometer) return null;
  return {
    key: 'measuringArea',
    label: 'Measuring Area',
    icon: MENU_ICONS.measuringArea,
    children: [
      {
        key: 'measuringArea-radios',
        // Take the row's layout over from antd: transparent (no hover), auto height for the three
        // stacked radios, no inherited margin, and symmetric padding so the list is evenly spaced.
        style: {
          backgroundColor: 'transparent',
          cursor: 'default',
          height: 'auto',
          lineHeight: 'normal',
          margin: 0,
          padding: '4px 8px',
        },
        label: (
          // Centre the radio block; the group sizes to its widest option so every row stretches to
          // the same width and the dots line up in a column. The wrapper swallows the click so picking
          // a radio doesn't bubble to the antd menu item and close the menu (Radio.Group has no onClick).
          <div style={{ display: 'flex', justifyContent: 'center' }} onClick={(e) => e.stopPropagation()}>
            <Radio.Group
              style={{ display: 'flex', flexDirection: 'column' }}
              value={thermometer.measuringAreaType ?? MeasuringAreaType.Point}
              onChange={(e) => onPick(e.target.value)}
            >
              <Radio style={radioStyle} value={MeasuringAreaType.Point}>
                Point
              </Radio>
              <Radio style={radioStyle} value={MeasuringAreaType.Rectangle}>
                Rectangle
              </Radio>
              <Radio style={radioStyle} value={MeasuringAreaType.Ellipse}>
                Ellipse
              </Radio>
            </Radio.Group>
          </div>
        ),
      },
    ],
  };
};

// One submenu of radios, laid out as the Measuring Area one above: `options` in a column, `value` the one
// picked, `onPick` with the one chosen. The wrapper swallows the click so picking leaves the menu open —
// the choice shows on the frame at once, and the next one is a click away.
const radioSubmenuItem = <T extends string | number>(spec: {
  key: string;
  label: string;
  icon: ReactNode;
  value: T;
  options: { value: T; label: string }[];
  onPick: (value: T) => void;
}): NonNullable<MenuProps['items']>[number] => ({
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
              <Radio key={String(o.value)} style={radioStyle} value={o.value}>
                {o.label}
              </Radio>
            ))}
          </Radio.Group>
        </div>
      ),
    },
  ],
});

const STYLE_LABEL: Record<FlowArrowStyle, string> = { arrow: 'Arrow', line: 'Line', wedge: 'Wedge' };
// FLOW_DENSITIES and FLOW_ARROW_SIZES, in their order.
const DENSITY_LABEL = ['Low', 'Medium', 'High'];
const SIZE_LABEL = ['Small', 'Medium', 'Large'];

/**
 * A heat flow arrow's own submenus in the player right-click menu: its region's outline (a thermometer's
 * two area shapes — never a point, the arrows are fitted through many readings), and how its small arrows
 * are drawn — their style, how many there are, how large they are. `onPick` gets the one field chosen
 * (the app's long-press menu offers the same four groups, overlays/flowMenu.ts there).
 */
export const flowSubmenuItems = (
  flow: FlowShape,
  onPick: (patch: Partial<Pick<FlowShape, 'kind' | 'arrowStyle' | 'density' | 'arrowSize'>>) => void,
): NonNullable<MenuProps['items']> => [
  radioSubmenuItem<FlowKind>({
    key: 'flowOutline',
    label: 'Measuring Area',
    icon: MENU_ICONS.measuringArea,
    value: flowKind(flow),
    options: [
      { value: 'rect', label: 'Rectangle' },
      { value: 'ellipse', label: 'Ellipse' },
    ],
    onPick: (kind) => onPick({ kind }),
  }),
  radioSubmenuItem<FlowArrowStyle>({
    key: 'flowArrowStyle',
    label: 'Arrow Style',
    icon: MENU_ICONS.arrowStyle,
    value: flowArrowStyle(flow),
    options: FLOW_ARROW_STYLES.map((value) => ({ value, label: STYLE_LABEL[value] })),
    onPick: (arrowStyle) => onPick({ arrowStyle }),
  }),
  radioSubmenuItem<number>({
    key: 'flowDensity',
    label: 'Arrow Density',
    icon: MENU_ICONS.arrowDensity,
    value: flowDensity(flow),
    options: FLOW_DENSITIES.map((value, i) => ({ value, label: DENSITY_LABEL[i] })),
    onPick: (density) => onPick({ density }),
  }),
  radioSubmenuItem<number>({
    key: 'flowArrowSize',
    label: 'Arrow Size',
    icon: MENU_ICONS.arrowSize,
    // The nearest of the sizes on offer (a region restyled elsewhere may carry another).
    value: FLOW_ARROW_SIZES.reduce((best, v) =>
      Math.abs(v - flowArrowSize(flow)) < Math.abs(best - flowArrowSize(flow)) ? v : best,
    ),
    options: FLOW_ARROW_SIZES.map((value, i) => ({ value, label: SIZE_LABEL[i] })),
    onPick: (arrowSize) => onPick({ arrowSize }),
  }),
];

/**
 * A thermoprotractor's own submenu: how many concentric arcs it reads — its own and the ones inside it,
 * evenly spaced toward its centre (the app's long-press menu has the same row). T(θ) draws a curve for
 * each, and T(ρ) each one's mean against its radius.
 */
export const arcSubmenuItems = (arc: ArcShape, onPick: (rings: number) => void): NonNullable<MenuProps['items']> => [
  radioSubmenuItem<number>({
    key: 'arcRings',
    label: 'Rings',
    icon: MENU_ICONS.rings,
    value: arcRings(arc),
    options: ARC_RINGS.map((value) => ({ value, label: String(value) })),
    onPick,
  }),
];
