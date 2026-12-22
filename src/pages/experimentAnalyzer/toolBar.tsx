import ClipSVG from '../../assets/clip.svg?react';
import UndoSVG from '../../assets/undo.svg?react';
import ResetSVG from '../../assets/reset.svg?react';
import SaveSVG from '../../assets/save.svg?react';
import CelsiusSVG from '../../assets/celsius.svg?react';
import FahrenheitSVG from '../../assets/fahrenheit.svg?react';
import RewordAnnotationSVG from '../../assets/rewordAnnotation.svg?react';
import { Fragment, forwardRef, useState } from 'react';
import { Popover, Tooltip } from 'antd';
import { DND_ADD_THERMOMETER } from './thermometers/thermometers';
import { addShapedLine } from './profileLine/addShapedLine';
import {
  IconSVG,
  LengthScaleIcon,
  MoreInstrumentsIcon,
  ProtractorIcon,
  RulerIcon,
  ThermometerIcon,
} from './instruments/instrumentIcons';
import { useSensorUi } from './sensors/sensorStore';
import { useIsMobile } from '../../hooks/useIsMobile';
import useCommonStore, { scaleBarShown } from '../../stores/common';
import { readViewerPref, writeViewerPref } from '../../utils/viewerPrefs';
import { ExperimentGraphOption, TemperatureUnit, ToolPage, ViewMode } from '../../types';

// Inline "thermal relief" glyph for the 3D-surface button (no asset file needed).
const Surface3DSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M2 20 L9 8 L13 14 L16 10 L22 20 Z" />
  </svg>
);

// Inline glyph for the temperature scale-bar toggle: a horizontal bar with tick marks.
const ScaleBarSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <rect x="3" y="10" width="18" height="5" rx="1.5" stroke="none" />
    <path d="M6 8.5 V6 M12 8.5 V6 M18 8.5 V6" fill="none" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

// Inline glyph for a time-lapse's capture-time toggle: a clock face (ring + two hands).
const ClockSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <circle cx="12" cy="12" r="8.5" fill="none" strokeWidth="2" />
    <path d="M12 7.5V12l3.2 2.2" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// Inline glyph for the Process key, which opens pictureAdjust/processPanel.tsx: the capture app's own
// Process glyph (material: photo_filter, its MENU_ICONS.process in src/theme/icons.ts — a frame with two
// sparkles), so the key carries the same sign on the phone and here (user's call, 2026-12-04).
const ProcessedSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path
      stroke="none"
      d="M19 10v9H4.98V5h9V3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2v-9h-2zm-2.94-2.06L17 10l.94-2.06L20 7l-2.06-.94L17 4l-.94 2.06L14 7zM12 8l-1.25 2.75L8 12l2.75 1.25L12 16l1.25-2.75L16 12l-2.75-1.25z"
    />
  </svg>
);

// Inline glyph for the Palette key, which opens scaleBar/palettePicker.tsx: the capture app's own Palette
// glyph (material: palette, its MENU_ICONS.palette in src/theme/icons.ts), as the Process key carries the
// app's.
const PaletteSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path
      stroke="none"
      d="M12,2C6.49,2 2,6.49 2,12s4.49,10 10,10c1.38,0 2.5,-1.12 2.5,-2.5c0,-0.61 -0.23,-1.2 -0.64,-1.67c-0.08,-0.1 -0.13,-0.21 -0.13,-0.33c0,-0.28 0.22,-0.5 0.5,-0.5H16c3.31,0 6,-2.69 6,-6C22,6.04 17.51,2 12,2zM17.5,13c-0.83,0 -1.5,-0.67 -1.5,-1.5c0,-0.83 0.67,-1.5 1.5,-1.5s1.5,0.67 1.5,1.5C19,12.33 18.33,13 17.5,13zM14.5,9C13.67,9 13,8.33 13,7.5C13,6.67 13.67,6 14.5,6S16,6.67 16,7.5C16,8.33 15.33,9 14.5,9zM5,11.5C5,10.67 5.67,10 6.5,10S8,10.67 8,11.5C8,12.33 7.33,13 6.5,13S5,12.33 5,11.5zM11,7.5C11,8.33 10.33,9 9.5,9S8,8.33 8,7.5C8,6.67 8.67,6 9.5,6S11,6.67 11,7.5z"
    />
  </svg>
);

// Isotherm button glyphs — one per cycle state (like the view-mode button shows its current mode), so the
// icon itself distinguishes off / legend / on-line, not just the active tint. All share the wavy contour
// lines; the on-states add a mark for how temperatures are shown.

// Off: plain contour waves.
const IsothermsOffSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M3 7q3-3 6 0t6 0 6 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M3 12q3-3 6 0t6 0 6 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M3 17q3-3 6 0t6 0 6 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

// Legend mode: waves (left) + a small legend list box (right).
const IsothermsLegendSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M2 7q2.2-2.4 4.4 0t4.4 0" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M2 12q2.2-2.4 4.4 0t4.4 0" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M2 17q2.2-2.4 4.4 0t4.4 0" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="14.5" y="6.5" width="7.5" height="11" rx="1.2" fill="none" strokeWidth="1.3" />
    <path d="M16.2 9.5h4.1M16.2 12h4.1M16.2 14.5h3" fill="none" strokeWidth="1" strokeLinecap="round" />
  </svg>
);

// On-line mode: waves with a filled tag riding the middle contour (temperature printed on the line).
const IsothermsLineSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M2 7q3-3 6 0t6 0 6 0" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M2 17q3-3 6 0t6 0 6 0" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <path d="M2 12q3-3 6 0t3 -0.6" fill="none" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="12.5" y="9.3" width="9.5" height="5.4" rx="2.7" stroke="none" />
  </svg>
);

// Inline glyph for the Δ frame-difference overlay toggle: a delta (triangle) outline.
const DiffSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M12 4 L21 20 L3 20 Z" fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);

// Inline glyphs for the view-mode cycle button — one per mode, so the button shows
// the CURRENT view (same convention as the °C/°F toggle). ToolBarIcon paints the
// root svg's fill+stroke; each shape opts out of the one it doesn't want.
//
// The three drawings are the capture app's own (its src/components/ModeGlyph.tsx, the mode key on the
// camera, the player and a still's page), shape for shape, so the same view carries the same sign on the
// phone and here (user's call, 2026-12-04). Change one there and it changes here.

// Infrared: a sun — a disc with eight rays.
const InfraredViewSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <circle cx="12" cy="12" r="5.5" stroke="none" />
    <path
      d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"
      fill="none"
      strokeWidth="1.6"
    />
  </svg>
);

// Visible light: an eye (material: visibility).
const VisibleViewSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path
      stroke="none"
      d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"
    />
  </svg>
);

// Blended: two overlapping circles, one a faint disc and one a ring (the thermal picture and the visible
// one, laid over each other).
const BlendedViewSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <circle cx="9.5" cy="12" r="6" stroke="none" opacity="0.55" />
    <circle cx="14.5" cy="12" r="6" fill="none" strokeWidth="1.8" />
  </svg>
);

const VIEW_MODE_META: Record<ViewMode, { Img: IconSVG; label: string; hint: string }> = {
  ir: { Img: InfraredViewSVG, label: 'Infrared', hint: 'The thermal picture' },
  visible: { Img: VisibleViewSVG, label: 'Visible', hint: 'The visible-light picture taken with it' },
  blended: {
    Img: BlendedViewSVG,
    label: 'Blended',
    hint: 'The thermal picture and the visible one, laid over each other',
  },
};
// The order the views are laid out in beside the View key, and that a click on the key goes round in.
const VIEW_MODES: ViewMode[] = ['ir', 'visible', 'blended'];

// Label + hover text for the mode switcher. It replaced the two unlabelled paging arrows: every available
// page is shown as a named segment with the current one highlighted, so switching modes is a single
// deliberate click rather than blind cycling. Annotation lives on the Analyze page now (not its own mode),
// so the only extra page is Clip — the switcher shows only for owners who can trim.
const PAGE_META: Record<ToolPage, { label: string; title: string }> = {
  analyze: { label: 'Analyze', title: 'Analysis tools — thermometers, lines, isotherms, notes' },
  clip: { label: 'Clip', title: 'Trim a shorter clip from this recording' },
};

interface ToolBarIconProps {
  Img: IconSVG;
  // What the button is called: one or two words that never change with its state, so it can be asked for
  // by name ("the Thermoruler", "Isotherms"). Every button has one. On the desktop rail it is printed
  // under the icon (.tool-bar-label), so it has to fit the rail's width on one line (--tool-rail-w in
  // App.css, sized for "Thermometer"); the phone strip has no room for words, so there it heads the
  // tooltip instead. It is the accessible name on both.
  name: string;
  // The tooltip: what a click does now, or why the button is waiting.
  hint?: string;
  active?: boolean;
  // Greyed + inert (e.g. an absolute-image overlay while the Δ view owns the image). Click/drag do nothing.
  disabled?: boolean;
  onClick?: () => void;
  // A class of its own beside .tool-bar-icon, for what has to know the key (the palette picker, which a
  // press on its own key does not close).
  className?: string;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  // One of the tools laid out in a row beside a group's key (the Sensors): its name is printed under it on
  // a phone too, and its tooltip opens below the row, clear of its neighbours.
  flyout?: boolean;
}

// The size a tool's name is printed at under its icon. The rail is kept narrow, so the long names
// ("Thermometer", "Capture time") only fit at 8px, the label's size in App.css; a shorter name with room
// to spare is printed larger, the more room the larger, so the short ones are not needlessly small. Each
// step up has to leave that much air on each side of the word inside the rail's content box (the rail,
// --tool-rail-w, less the inner div's 2px padding each side). Measured in the page's own font, once per
// name; where it cannot be measured the label keeps its 8px.
const LABEL_STEPS = [
  { px: 10, air: 8 },
  { px: 9, air: 4 },
];
const labelPxCache = new Map<string, number | undefined>();
const labelFontPx = (name: string): number | undefined => {
  if (labelPxCache.has(name)) return labelPxCache.get(name);
  let px: number | undefined;
  try {
    const rail = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tool-rail-w'));
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx && rail > 0) {
      const family = getComputedStyle(document.body).fontFamily;
      px = LABEL_STEPS.find((step) => {
        ctx.font = `400 ${step.px}px ${family}`;
        return ctx.measureText(name).width + 2 * step.air <= rail - 4;
      })?.px;
    }
  } catch {
    px = undefined;
  }
  labelPxCache.set(name, px);
  return px;
};

// The key itself: a glyph over its name, uniformly sized (telelab parity). The active tint is the brand
// teal (lifted for dark grounds) so it reads as "on" against the dark rail and matches the app's teal
// theme. What opens from it — a tooltip, or a group's tools — wraps it and reaches it through the ref and
// the handlers passed down.
type ToolKeyProps = Pick<ToolBarIconProps, 'Img' | 'name' | 'active' | 'disabled'> &
  React.HTMLAttributes<HTMLSpanElement>;

const ToolKey = forwardRef<HTMLSpanElement, ToolKeyProps>(
  ({ Img, name, active, disabled, className, onClick, draggable, onDragStart, ...rest }, ref) => {
    const mobile = useIsMobile();
    const color = disabled ? '#777' : active ? '#1fb6a6' : '#fff';
    return (
      <span
        {...rest}
        ref={ref}
        className={className ? `tool-bar-icon ${className}` : 'tool-bar-icon'}
        role="button"
        aria-label={name}
        aria-disabled={disabled || undefined}
        draggable={!!draggable && !disabled}
        onClick={disabled ? undefined : onClick}
        onDragStart={disabled ? undefined : onDragStart}
        style={disabled ? { color, cursor: 'default', opacity: 0.5 } : { color }}
      >
        <Img style={{ stroke: color, fill: color }} />
        <span className="tool-bar-label" style={mobile ? undefined : { fontSize: labelFontPx(name) }}>
          {name}
        </span>
      </span>
    );
  },
);
ToolKey.displayName = 'ToolKey';

// A key with its tooltip.
const ToolBarIcon = ({ name, hint, flyout, ...key }: ToolBarIconProps) => {
  // The bar is a vertical LEFT rail on desktop (tooltip opens to the right) and a horizontal strip above
  // the player on mobile (tooltip opens below). The antd tooltip replaces the native `title`: it reads
  // without the ~1s delay, can wrap, and — unlike `title` — is reachable on touch. Where the name is
  // already under the icon (the desktop rail, a group's row) the tooltip is the hint alone; on the phone
  // strip, where the label is hidden, it reads name first, then the hint. aria-label keeps the accessible
  // name now that `title` is gone.
  const mobile = useIsMobile();
  const tip =
    mobile && !flyout ? (
      <>
        <div className="tool-tip-name">{name}</div>
        {hint && <div className="tool-tip-hint">{hint}</div>}
      </>
    ) : (
      hint
    );
  return (
    <Tooltip title={tip} placement={mobile || flyout ? 'bottom' : 'right'}>
      <ToolKey name={name} {...key} />
    </Tooltip>
  );
};

// The row's last entry, which opens the sensor library. It is called "More", which says nothing standing
// alone on the rail: picking it leaves the key what it was.
const MORE_SENSORS = 'library';
// The picture's length scale. It has one, so a key that puts one down is no key to keep on the rail:
// picking it leaves the key what it was, too.
const LENGTH_SCALE = 'scale';
const NEVER_THE_KEY = [MORE_SENSORS, LENGTH_SCALE];

// One of the sensors behind the rail's sensor key (see ToolBar). `kind` is what the browser remembers the
// key as (utils/viewerPrefs.ts).
interface Sensor {
  kind: string;
  Img: IconSVG;
  name: string;
  hint: string;
  add: () => void;
  active?: boolean;
  // Can also be dragged onto the image (the thermometer).
  draggable?: boolean;
  // Which stretch of the row it stands in — what it puts on the picture: a point, a line, an area (as the
  // catalog sorts them: measure/core/instruments.ts) — or the catalog itself. A thin rule parts them.
  group: 'points' | 'lines' | 'scale' | 'more';
}
const SENSOR_KEY_PREF = 'sensorKey';

interface Props {
  expId: string;
  graphsOptions?: ExperimentGraphOption[];
  // Paging (telelab up/down arrows). The active page decides which tools are shown; the arrows
  // cycle through availablePages. Arrows are hidden when only one page is available.
  page: ToolPage;
  availablePages: ToolPage[];
  onChangePage: (page: ToolPage) => void;
  // Add a thermometer at the image centre (the button is also draggable onto the image) — or, asked for
  // one over an area (the catalog's card; no key of the toolbar does), with a rectangle to measure in.
  onAddThermometer?: (overArea?: boolean) => void;
  // The View key (app-captured recordings only): it shows the current mode's glyph, and pointing at it
  // lays the three modes out beside it to pick from (see ToolBar). Omit viewMode to hide it.
  viewMode?: ViewMode;
  onSetViewMode?: (mode: ViewMode) => void;
  // Process: opens the panel that adjusts the picture and puts effects on it (image player only); a
  // second click ends it and keeps what was done (the panel's Done). Lit while the view on screen is
  // processed ('on') — in the capture app or here — or the panel is open ('open'); 'unavailable' = this
  // browser cannot draw a processed picture (no WebGL), so the pictures are as made and the key says why.
  // While the panel is open the tools that take the frame away from it, or the page from under it, wait:
  // the Δ view, the 3D surface, Reset, and the Clip page (user's call, 2026-11-23). Omit onToggleProcess
  // to hide the key.
  process?: 'on' | 'off' | 'open' | 'unavailable';
  onToggleProcess?: () => void;
  // The scale bar is not drawn over a processed Infrared / Blended picture (its colours are no longer
  // the scale's — the app's rule): the button is greyed and says so.
  scaleBarHidden?: boolean;
  // Palette: opens and closes the picker that shows the capture in another palette, laid over the picture
  // (image player only; utils/palettePick.ts, scaleBar/palettePicker.tsx). Never lit, open or picked (user,
  // 2026-12-09): the picture and the scale bar's ramp already show the palette. `picked` only words its
  // tooltip; `blocked` is why the view on screen cannot be painted in another palette — the key is greyed
  // and says it. Omit to hide the key.
  palette?: {
    open: boolean;
    onToggle: () => void;
    picked: boolean;
    blocked?: string | null;
  };
  // A time-lapse whose start is known: offer the capture-time overlay toggle — the shown frame's real time
  // of day on the image. Hidden on every other experiment, where the film's clock already IS the real time.
  captureTimeAvailable?: boolean;
  // Toggle the interactive 3D thermal-surface view of the current frame. surface3DOpen covers BOTH
  // presentations (in place over the frame, and the miniplayer): while either is up the button is lit and
  // the click closes it, so it can never stack a second view on top of the one already showing.
  onShow3D?: () => void;
  surface3DOpen?: boolean;
  // The surface is up IN PLACE, covering the frame: the tools that draw on the frame or change the image
  // (probes, lines, notes, view mode, isotherms, scale bar, capture time, Δ) would act on something the
  // user can't see, so they're greyed out — kept as they are, not toggled — until the surface closes.
  // °C/°F stays live (the surface's legend reads in it), as do the 3D button itself and Reset.
  surface3DInPlace?: boolean;
  // Discard the viewer's local sandbox edits (thermometers, annotations, isotherm/chart toggles, view
  // mode, playhead) and restore the author's published view. Only wired for a non-owner — the owner's
  // edits persist to the source, so there's nothing local to reset. Omit it to hide the button.
  onResetView?: () => void;
  // Clip page actions (image player only). Entering the clip page is itself edit mode.
  onAddSegment?: () => void;
  onUndoClip?: () => void;
  onResetClip?: () => void;
  onSaveClip?: () => void;
  savingClip?: boolean;
  // Add a note (annotation) on the image — lives on the Analyze page.
  onAddAnnotation?: () => void;
}

const ToolBar = ({
  expId,
  graphsOptions,
  page,
  availablePages,
  onChangePage,
  onAddThermometer,
  viewMode,
  onSetViewMode,
  process,
  onToggleProcess,
  scaleBarHidden,
  palette,
  captureTimeAvailable,
  onShow3D,
  surface3DOpen,
  surface3DInPlace,
  onResetView,
  onAddSegment,
  onUndoClip,
  onResetClip,
  onSaveClip,
  savingClip,
  onAddAnnotation,
}: Props) => {
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const toggleTemperatureUnit = useCommonStore((state) => state.toggleTemperatureUnit);
  const toggleGraphOption = useCommonStore((state) => state.toggleGraphOption);
  const setIsothermSetting = useCommonStore((state) => state.setIsothermSetting);
  const isothermLabelMode = useCommonStore(
    (s) => s.experimentMap.get(expId)?.chartSettings?.isotherm?.labelMode ?? 'legend',
  );
  const profileLineDrawMode = useCommonStore((state) => state.profileLineDrawMode);
  const setProfileLineDrawMode = useCommonStore((state) => state.setProfileLineDrawMode);

  // The isotherm button is a 3-state cycle: off → on with the corner legend → on with the temperatures
  // printed on the contour lines (no legend) → off. On/off lives in graphsOptions; the legend-vs-line
  // sub-mode lives in chartSettings.isotherm.labelMode (persisted like the other display prefs).
  const isothermsOn = !!graphsOptions?.includes(ExperimentGraphOption.isotherm);
  const cycleIsotherms = () => {
    if (!isothermsOn) {
      setIsothermSetting(expId, { labelMode: 'legend' });
      toggleGraphOption(expId, ExperimentGraphOption.isotherm);
    } else if (isothermLabelMode === 'legend') {
      setIsothermSetting(expId, { labelMode: 'line' });
    } else {
      toggleGraphOption(expId, ExperimentGraphOption.isotherm);
    }
  };
  const isothermHint = !isothermsOn
    ? 'Show lines of equal temperature, with a legend'
    : isothermLabelMode === 'legend'
      ? 'Isotherms are shown with a legend — click to print the temperatures on the lines instead'
      : 'Isotherms are shown with their temperatures on the lines — click to hide them';
  const IsothermIcon = !isothermsOn
    ? IsothermsOffSVG
    : isothermLabelMode === 'legend'
      ? IsothermsLegendSVG
      : IsothermsLineSVG;

  // The Δ frame-difference view REPLACES the false-colour image with a diff image, so the overlays that
  // describe the ABSOLUTE image — isotherms, the colour scale bar (its palette no longer matches the
  // pixels) — are contradictory while it's on. Grey them out (kept off, not toggled, so they return as
  // they were when Δ is turned off). The Δ button itself stays live to exit.
  const diffOn = !!graphsOptions?.includes(ExperimentGraphOption.diff);
  const diffTip = 'Unavailable while Difference is on';
  // Likewise while the 3D surface covers the frame (see Props.surface3DInPlace).
  const in3D = !!surface3DInPlace;
  const tip3D = 'Unavailable while the 3D surface is shown';
  // And while the Process panel is open (see Props.process).
  const processOpen = process === 'open';
  const tipProcess = 'Unavailable while Process is open';
  const captureTimeOn = !!graphsOptions?.includes(ExperimentGraphOption.captureTime);

  // "Add line" arms a hand-draw gesture: the image shows a crosshair and the user presses-drags-releases to
  // draw the transect (see ProfileLineOverlay), rather than dropping a preset line. Clicking again disarms.
  // The line's overlay lives on the frame, independent of the T(r) chart — so a line can be added even when
  // the Charts grid is already full, and adding one never opens, steals, or reshuffles the chart panel. The
  // T(r) plot is turned on separately from the Charts tab whenever the user wants to see it.
  const onAddLine = () => setProfileLineDrawMode(!profileLineDrawMode);

  // Only owners who can trim get a second page (Clip); everyone else has just "analyze" and sees no
  // switcher. Tooltips open beside the rail on desktop, below the strip on mobile.
  const mobile = useIsMobile();
  const tooltipPlacement: 'right' | 'bottom' = mobile ? 'bottom' : 'right';

  // The sensors — what is put on the picture to read it — share one key, so the rail is three keys shorter.
  // The key IS one of them: the one picked last (in this browser; the thermometer to begin with), under
  // its own glyph and name, and a click on it adds that one. Pointing at it slides all of them out in a
  // row beside it, and picking one there adds it, makes it the key and puts the row away. A phone has no
  // pointing, so there a tap on the key opens the row. The key is lit while a thermoruler waits to be
  // drawn, and — being the thermoruler then — a click on it calls that off.
  const [sensorsOpen, setSensorsOpen] = useState(false);
  const [lastSensor, setLastSensor] = useState(() => readViewerPref<string>(SENSOR_KEY_PREF, 'thermometer'));
  const rememberSensor = (kind: string) => {
    if (kind === lastSensor) return;
    setLastSensor(kind);
    writeViewerPref(SENSOR_KEY_PREF, kind);
  };
  const sensors: Sensor[] = [
    ...(onAddThermometer
      ? [
          {
            kind: 'thermometer',
            Img: ThermometerIcon,
            name: 'Thermometer',
            hint: 'Click to add a thermometer at the center, or drag it onto the image',
            add: () => onAddThermometer(),
            draggable: true,
            group: 'points' as const,
          },
        ]
      : []),
    {
      kind: 'ruler',
      Img: RulerIcon,
      name: 'Thermoruler',
      hint: profileLineDrawMode
        ? 'Waiting for you to press and drag on the image — click to cancel (or press Esc)'
        : 'Temperature along a line you draw on the image',
      add: onAddLine,
      active: profileLineDrawMode,
      group: 'lines',
    },
    // The rest are dropped at the centre of the frame, then dragged into place.
    {
      kind: 'arc',
      Img: ProtractorIcon,
      name: 'Protractor',
      hint: 'Add a thermoprotractor: temperature along an arc, read against its angle — T(θ) plots it',
      add: () => addShapedLine(expId, 'arc'),
      group: 'lines',
    },
    // The picture's length scale, where the "Area" key stood (user, 2026-12-20: "工具栏area换成标尺"). A
    // thermometer over an area is a thermometer's Measuring Area, and a card of the catalog; the sensor layer
    // puts the scale down (it has the frame's size), or shows the one the picture has.
    {
      kind: LENGTH_SCALE,
      Img: LengthScaleIcon,
      name: 'Length scale',
      hint: 'Add the length scale: lay it along something whose length you know, and lengths, areas and speeds read in centimeters',
      add: () => useSensorUi.getState().requestAdd('scale'),
      group: 'scale',
    },
    // (No key for the heat flow arrow — user, 2026-12-20: "工具栏去掉 Heat flow". It is a Type of the area
    // thermometer, and a card in the catalog.)
    // Every instrument there is — these, and the differences, gradients, fronts, heat loss… — is in the
    // catalog (sensors/sensorLibrary.tsx), which puts the one picked on the frame.
    // "More" only reads as "more sensors" in the row, so it never becomes the key (MORE_SENSORS below).
    {
      kind: MORE_SENSORS,
      Img: MoreInstrumentsIcon,
      name: 'More',
      hint: 'Every instrument: a temperature difference, a gradient, a front, heat loss… each read on the image and logged over time',
      add: () => useSensorUi.getState().openLibrary(true),
      group: 'more',
    },
  ];
  const sensorKey = sensors.find((s) => s.kind === lastSensor && !NEVER_THE_KEY.includes(s.kind)) ?? sensors[0];
  const pickSensor = (sensor: Sensor) => () => {
    sensor.add();
    if (!NEVER_THE_KEY.includes(sensor.kind)) rememberSensor(sensor.kind);
    setSensorsOpen(false);
  };
  // A thermometer dragged off its key onto the image. The row lies over the picture it is being dragged
  // to, so it is put away — a moment later, as is making it the key: changing the page inside dragstart
  // ends the drag.
  const dragSensor = (sensor: Sensor) =>
    sensor.draggable
      ? (e: React.DragEvent) => {
          e.dataTransfer.setData(DND_ADD_THERMOMETER, '1');
          setTimeout(() => {
            rememberSensor(sensor.kind);
            setSensorsOpen(false);
          }, 0);
        }
      : undefined;
  const sensorTools = (
    <div className="tool-flyout">
      {sensors.map((sensor, i) => (
        <Fragment key={sensor.kind}>
          {i > 0 && sensors[i - 1].group !== sensor.group && <span className="tool-flyout-rule" aria-hidden />}
          <ToolBarIcon
            flyout
            Img={sensor.Img}
            name={sensor.name}
            hint={sensor.hint}
            active={sensor.active}
            onClick={pickSensor(sensor)}
            draggable={sensor.draggable}
            onDragStart={dragSensor(sensor)}
          />
        </Fragment>
      ))}
    </div>
  );

  // The View key works the same way: pointing at it (a tap, on a phone) lays the three views out beside it,
  // the one on screen lit, and a click on one shows it. The row stays while the pointer is on it, so the
  // views can be tried one after another; a phone's tap puts it away. A click on the key itself still goes
  // on to the next view, as it did when that was all the key did.
  const [viewsOpen, setViewsOpen] = useState(false);
  const viewTools = viewMode && onSetViewMode && (
    <div className="tool-flyout">
      {VIEW_MODES.map((mode) => (
        <ToolBarIcon
          key={mode}
          flyout
          Img={VIEW_MODE_META[mode].Img}
          name={VIEW_MODE_META[mode].label}
          hint={VIEW_MODE_META[mode].hint}
          active={mode === viewMode}
          onClick={() => {
            onSetViewMode(mode);
            if (mobile) setViewsOpen(false);
          }}
        />
      ))}
    </div>
  );

  return (
    <div>
      {availablePages.length > 1 && (
        <div className="tool-bar-modes" role="tablist" aria-label="Tool mode">
          {availablePages.map((p) => (
            <Tooltip
              key={p}
              title={processOpen && p !== page ? tipProcess : PAGE_META[p].title}
              placement={tooltipPlacement}
            >
              <button
                type="button"
                role="tab"
                aria-selected={p === page}
                className={p === page ? 'tool-bar-mode active' : 'tool-bar-mode'}
                disabled={processOpen && p !== page}
                onClick={() => onChangePage(p)}
              >
                {PAGE_META[p].label}
              </button>
            </Tooltip>
          ))}
        </div>
      )}

      {page === 'analyze' && (
        <>
          {/* Nothing can be put on the frame while the 3D surface covers it: the key waits and says so. */}
          {in3D ? (
            <ToolBarIcon Img={sensorKey.Img} name={sensorKey.name} hint={tip3D} disabled className="tool-bar-group" />
          ) : (
            <Popover
              content={sensorTools}
              open={sensorsOpen}
              onOpenChange={setSensorsOpen}
              trigger={mobile ? 'click' : 'hover'}
              placement={mobile ? 'bottomLeft' : 'right'}
              arrow={false}
              mouseLeaveDelay={0.15}
              destroyOnHidden
              classNames={{ root: 'tool-flyout-pop' }}
            >
              <ToolKey
                Img={sensorKey.Img}
                name={sensorKey.name}
                active={profileLineDrawMode}
                className="tool-bar-group"
                onClick={mobile ? undefined : pickSensor(sensorKey)}
                draggable={!mobile && sensorKey.draggable}
                onDragStart={dragSensor(sensorKey)}
              />
            </Popover>
          )}

          {onAddAnnotation && (
            <ToolBarIcon
              Img={RewordAnnotationSVG}
              name="Note"
              hint={in3D ? tip3D : 'Add a note on the image'}
              disabled={in3D}
              onClick={onAddAnnotation}
            />
          )}

          <ToolBarIcon
            Img={temperatureUnit === TemperatureUnit.fahrenheit ? FahrenheitSVG : CelsiusSVG}
            name="Unit"
            hint={
              temperatureUnit === TemperatureUnit.fahrenheit ? 'Showing °F — click for °C' : 'Showing °C — click for °F'
            }
            onClick={toggleTemperatureUnit}
          />

          {viewMode &&
            onSetViewMode &&
            (in3D ? (
              <ToolBarIcon
                Img={VIEW_MODE_META[viewMode].Img}
                name="View"
                hint={tip3D}
                disabled
                className="tool-bar-group"
              />
            ) : (
              <Popover
                content={viewTools}
                open={viewsOpen}
                onOpenChange={setViewsOpen}
                trigger={mobile ? 'click' : 'hover'}
                placement={mobile ? 'bottomLeft' : 'right'}
                arrow={false}
                mouseLeaveDelay={0.15}
                destroyOnHidden
                classNames={{ root: 'tool-flyout-pop' }}
              >
                <ToolKey
                  Img={VIEW_MODE_META[viewMode].Img}
                  name="View"
                  className="tool-bar-group"
                  onClick={
                    mobile
                      ? undefined
                      : () => onSetViewMode(VIEW_MODES[(VIEW_MODES.indexOf(viewMode) + 1) % VIEW_MODES.length])
                  }
                />
              </Popover>
            ))}

          <ToolBarIcon
            Img={IsothermIcon}
            name="Isotherms"
            hint={in3D ? tip3D : diffOn ? diffTip : isothermHint}
            active={isothermsOn}
            disabled={diffOn || in3D}
            onClick={cycleIsotherms}
          />

          <ToolBarIcon
            Img={ScaleBarSVG}
            name="Scale bar"
            hint={
              in3D
                ? tip3D
                : diffOn
                  ? diffTip
                  : scaleBarHidden
                    ? 'The scale bar is not shown over a processed picture: its colors are no longer the scale’s'
                    : 'Show or hide the temperature scale on the image'
            }
            active={scaleBarShown(graphsOptions)}
            disabled={diffOn || in3D || !!scaleBarHidden}
            onClick={() => toggleGraphOption(expId, ExperimentGraphOption.scaleBarOff)}
          />

          {/* Stays live in the Δ view: when a frame was taken holds whichever image is shown. */}
          {captureTimeAvailable && (
            <ToolBarIcon
              Img={ClockSVG}
              name="Capture time"
              hint={
                in3D ? tip3D : captureTimeOn ? 'Hide the capture time' : 'Show when each frame was taken (time of day)'
              }
              active={captureTimeOn}
              disabled={in3D}
              onClick={() => toggleGraphOption(expId, ExperimentGraphOption.captureTime)}
            />
          )}

          <ToolBarIcon
            Img={DiffSVG}
            name="Difference"
            hint={
              in3D
                ? tip3D
                : processOpen
                  ? tipProcess
                  : 'Δ view: the current frame minus a reference frame. Right-click the image to set the reference'
            }
            active={!!graphsOptions?.includes(ExperimentGraphOption.diff)}
            disabled={in3D || processOpen}
            onClick={() => toggleGraphOption(expId, ExperimentGraphOption.diff)}
          />

          {onShow3D && (
            <ToolBarIcon
              Img={Surface3DSVG}
              name="3D surface"
              hint={
                processOpen
                  ? tipProcess
                  : surface3DOpen
                    ? 'Hide the 3D thermal surface'
                    : 'See this frame as a surface whose height is temperature'
              }
              active={surface3DOpen}
              disabled={processOpen}
              onClick={onShow3D}
            />
          )}

          {/* The picture's own two keys, last on the rail (user's call, 2026-12-10). Palette re-colours what the
              scale bar reads; it waits where the picture is not the palette's to colour (the Δ view, the 3D
              surface) and while Process has the frame; the player says why on a view that cannot be painted
              again (palette.blocked). */}
          {palette && (
            <ToolBarIcon
              Img={PaletteSVG}
              name="Palette"
              hint={
                in3D
                  ? tip3D
                  : diffOn
                    ? diffTip
                    : processOpen
                      ? tipProcess
                      : (palette.blocked ??
                        (palette.open
                          ? 'Close the palettes'
                          : palette.picked
                            ? 'Shown in a palette picked here — choose another, or the one it was recorded in'
                            : 'See the picture in another palette'))
              }
              disabled={diffOn || in3D || processOpen || !!palette.blocked}
              className="palette-key"
              onClick={palette.onToggle}
            />
          )}

          {process && onToggleProcess && (
            <ToolBarIcon
              Img={ProcessedSVG}
              name="Process"
              hint={
                processOpen
                  ? 'Close Process and keep the changes'
                  : in3D
                    ? tip3D
                    : diffOn
                      ? diffTip
                      : process === 'unavailable'
                        ? 'Not available: this browser cannot draw a processed picture'
                        : process === 'on'
                          ? 'This view is processed — adjust it, or compare it with the picture as made'
                          : 'Adjust the picture and add effects'
              }
              active={process === 'on' || processOpen}
              disabled={!processOpen && (in3D || diffOn || process === 'unavailable')}
              onClick={onToggleProcess}
            />
          )}

          {onResetView && (
            <ToolBarIcon
              Img={ResetSVG}
              name="Reset"
              hint={
                processOpen
                  ? tipProcess
                  : 'Discard your changes (thermometers, notes, isotherms & view) and restore the original'
              }
              disabled={processOpen}
              onClick={onResetView}
            />
          )}
        </>
      )}

      {page === 'clip' && (
        <>
          <ToolBarIcon Img={ClipSVG} name="Add segment" hint="Add another stretch to keep" onClick={onAddSegment} />
          <ToolBarIcon Img={UndoSVG} name="Undo" hint="Remove the segment added last" onClick={onUndoClip} />
          <ToolBarIcon
            Img={ResetSVG}
            name="Reset"
            hint="Back to one segment covering the whole recording"
            onClick={onResetClip}
          />
          <ToolBarIcon
            Img={SaveSVG}
            name="Save clip"
            hint="Save the kept segments as a new clip"
            active={savingClip}
            onClick={onSaveClip}
          />
        </>
      )}
    </div>
  );
};

export default ToolBar;
