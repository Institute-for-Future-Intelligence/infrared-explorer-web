import type { MenuProps } from 'antd';
import { Radio } from 'antd';
import { MeasuringAreaType, Thermometer } from '../../../types';
import { MeasuringAreaPick, measuringAreaPick } from '../../../utils/thermometerSpot';
import { MENU_ICONS } from '../../../components/menuIcons';
import { radioSubmenu as radioSubmenuItem } from '../instruments/instrumentMenu';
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
 * "Measuring Area" submenu (Point / Rectangle / Ellipse / Ring) for the player right-click menu.
 * Pre-selects the thermometer's current area and calls `onPick` with the chosen one — a ring is an
 * ellipse with a hole in its middle, of which the band between the two is read (thermometerSpot.ts).
 * Returns null when no thermometer is selected so the caller can omit it.
 */
export const measuringAreaSubmenuItem = (
  thermometer: Thermometer | undefined,
  onPick: (area: MeasuringAreaPick) => void,
): NonNullable<MenuProps['items']>[number] | null => {
  if (!thermometer) return null;
  return {
    key: 'measuringArea',
    label: 'Measuring Area',
    icon: MENU_ICONS.measuringArea,
    children: [
      {
        key: 'measuringArea-radios',
        // Take the row's layout over from antd: transparent (no hover), auto height for the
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
              value={measuringAreaPick(thermometer)}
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
              <Radio style={radioStyle} value={'ring' satisfies MeasuringAreaPick}>
                Ring
              </Radio>
            </Radio.Group>
          </div>
        ),
      },
    ],
  };
};

const STYLE_LABEL: Record<FlowArrowStyle, string> = { arrow: 'Arrow', line: 'Line', wedge: 'Wedge' };
// FLOW_DENSITIES and FLOW_ARROW_SIZES, in their order.
const DENSITY_LABEL = ['Low', 'Medium', 'High'];
const SIZE_LABEL = ['Small', 'Medium', 'Large'];

type FlowPick = (patch: Partial<Pick<FlowShape, 'kind' | 'arrowStyle' | 'density' | 'arrowSize'>>) => void;

/**
 * A heat flow arrow's region's outline, in the player right-click menu: a thermometer's two area shapes —
 * never a point, the arrows are fitted through many readings. `onPick` gets the one field chosen.
 */
export const flowOutlineItem = (flow: FlowShape, onPick: FlowPick): NonNullable<MenuProps['items']>[number] =>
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
  });

/**
 * How a heat flow arrow's small arrows are drawn — their style, how many there are, how large they are —
 * as one "Arrows" submenu of three, named and placed as a heat flux sensor's own Arrows is
 * (instruments/instrumentMenu.tsx; they were three rows of the menu itself until 2026-12-17). The app's
 * long-press menu offers the same groups (overlays/flowMenu.ts there).
 */
export const flowArrowsItem = (flow: FlowShape, onPick: FlowPick): NonNullable<MenuProps['items']>[number] => ({
  key: 'flowArrows',
  label: 'Arrows',
  icon: MENU_ICONS.heatFlow,
  children: flowArrowItems(flow, onPick),
});

const flowArrowItems = (flow: FlowShape, onPick: FlowPick): NonNullable<MenuProps['items']> => [
  radioSubmenuItem<FlowArrowStyle>({
    key: 'flowArrowStyle',
    label: 'Style',
    icon: MENU_ICONS.arrowStyle,
    value: flowArrowStyle(flow),
    options: FLOW_ARROW_STYLES.map((value) => ({ value, label: STYLE_LABEL[value] })),
    onPick: (arrowStyle) => onPick({ arrowStyle }),
  }),
  radioSubmenuItem<number>({
    key: 'flowDensity',
    label: 'Density',
    icon: MENU_ICONS.arrowDensity,
    value: flowDensity(flow),
    options: FLOW_DENSITIES.map((value, i) => ({ value, label: DENSITY_LABEL[i] })),
    onPick: (density) => onPick({ density }),
  }),
  radioSubmenuItem<number>({
    key: 'flowArrowSize',
    label: 'Size',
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
 * each, and T(ρ) marks each on its curve.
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
