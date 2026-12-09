import ThermometerSVG from '../../assets/thermometer.svg?react';
import ClipSVG from '../../assets/clip.svg?react';
import UndoSVG from '../../assets/undo.svg?react';
import ResetSVG from '../../assets/reset.svg?react';
import SaveSVG from '../../assets/save.svg?react';
import CelsiusSVG from '../../assets/celsius.svg?react';
import FahrenheitSVG from '../../assets/fahrenheit.svg?react';
import RewordAnnotationSVG from '../../assets/rewordAnnotation.svg?react';
import { Tooltip } from 'antd';
import { DND_ADD_THERMOMETER } from './thermometers/thermometers';
import { addShapedLine } from './profileLine/addShapedLine';
import { useIsMobile } from '../../hooks/useIsMobile';
import useCommonStore from '../../stores/common';
import { ExperimentGraphOption, TemperatureUnit, ToolPage, ViewMode } from '../../types';

type IconSVG = React.FunctionComponent<React.SVGProps<SVGSVGElement> & { title?: string }>;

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

// Inline glyph for the "add line profile" button: the marker it draws — the app's thermoruler (a band with
// inward ticks on both edges and a row of holes down the middle, see profileLine.tsx) laid diagonally.
const AddLineSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <g transform="rotate(-45 12 12)">
      <rect x="2.5" y="8.75" width="19" height="6.5" rx="1" fill="none" strokeWidth="1.5" />
      <path
        d="M6.3 8.75v1.6M10.1 8.75v1.6M13.9 8.75v1.6M17.7 8.75v1.6M6.3 15.25v-1.6M10.1 15.25v-1.6M13.9 15.25v-1.6M17.7 15.25v-1.6"
        fill="none"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <circle cx="6.3" cy="12" r="0.95" stroke="none" />
      <circle cx="10.1" cy="12" r="0.95" stroke="none" />
      <circle cx="13.9" cy="12" r="0.95" stroke="none" />
      <circle cx="17.7" cy="12" r="0.95" stroke="none" />
    </g>
  </svg>
);

// The thermoprotractor's glyph: the marker it adds — a half ring with ticks along it and the arms down to
// its centre.
const ProtractorSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <path d="M2.5 17a9.5 9.5 0 0 1 19 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M7 17a5 5 0 0 1 10 0" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M2.5 17h4.5M17 17h4.5" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    <path
      d="M12 7.5v2.2M5.3 10.3l1.6 1.6M18.7 10.3l-1.6 1.6M8.1 8.2l.9 1.9M15.9 8.2l-.9 1.9"
      fill="none"
      strokeWidth="1.2"
      strokeLinecap="round"
    />
    <circle cx="12" cy="17" r="1.1" stroke="none" />
  </svg>
);

// The heat flow arrow's glyph: the region it reads, and the arrow through it from the hot side to the cold.
const HeatFlowSVG: IconSVG = (props) => (
  <svg viewBox="0 0 24 24" {...props}>
    <circle cx="12" cy="12" r="9" fill="none" strokeWidth="1.5" strokeDasharray="2.6 2.4" />
    <path d="M7 17 L15.5 8.5" fill="none" strokeWidth="2" strokeLinecap="round" />
    <path d="M17.5 6.5 L16.6 11.6 L12.4 7.4 Z" strokeWidth="1" strokeLinejoin="round" />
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

const VIEW_MODE_META: Record<ViewMode, { Img: IconSVG; label: string }> = {
  ir: { Img: InfraredViewSVG, label: 'Infrared' },
  visible: { Img: VisibleViewSVG, label: 'Visible' },
  blended: { Img: BlendedViewSVG, label: 'Blended' },
};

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

// A single uniformly-sized toolbar button (telelab parity). The active tint is the brand teal (lifted for
// dark grounds) so it reads as "on" against the dark rail and matches the app's teal theme.
const ToolBarIcon = ({
  Img,
  name,
  hint,
  active,
  disabled,
  onClick,
  className,
  draggable,
  onDragStart,
}: ToolBarIconProps) => {
  const color = disabled ? '#777' : active ? '#1fb6a6' : '#fff';
  // The bar is a vertical LEFT rail on desktop (tooltip opens to the right) and a horizontal strip above
  // the player on mobile (tooltip opens below). The antd tooltip replaces the native `title`: it reads
  // without the ~1s delay, can wrap, and — unlike `title` — is reachable on touch. On desktop the name is
  // already under the icon, so the tooltip is the hint alone; on mobile, where the label is hidden, it
  // reads name first, then the hint. aria-label keeps the accessible name now that `title` is gone.
  const mobile = useIsMobile();
  const tip = mobile ? (
    <>
      <div className="tool-tip-name">{name}</div>
      {hint && <div className="tool-tip-hint">{hint}</div>}
    </>
  ) : (
    hint
  );
  return (
    <Tooltip title={tip} placement={mobile ? 'bottom' : 'right'}>
      <span
        className={className ? `tool-bar-icon ${className}` : 'tool-bar-icon'}
        role="button"
        aria-label={name}
        aria-disabled={disabled || undefined}
        draggable={draggable && !disabled}
        onClick={disabled ? undefined : onClick}
        onDragStart={disabled ? undefined : onDragStart}
        style={disabled ? { color, cursor: 'default', opacity: 0.5 } : { color }}
      >
        <Img style={{ stroke: color, fill: color }} />
        <span className="tool-bar-label" style={mobile ? undefined : { fontSize: labelFontPx(name) }}>
          {name}
        </span>
      </span>
    </Tooltip>
  );
};

interface Props {
  expId: string;
  graphsOptions?: ExperimentGraphOption[];
  // Paging (telelab up/down arrows). The active page decides which tools are shown; the arrows
  // cycle through availablePages. Arrows are hidden when only one page is available.
  page: ToolPage;
  availablePages: ToolPage[];
  onChangePage: (page: ToolPage) => void;
  // Add a thermometer at the image centre (the button is also draggable onto the image).
  onAddThermometer?: () => void;
  // View-mode cycle button (app-captured recordings only): shows the current mode's
  // glyph; each click advances ir → visible → blended. Omit viewMode to hide it.
  viewMode?: ViewMode;
  onCycleViewMode?: () => void;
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
  onCycleViewMode,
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
  const tooltipPlacement: 'right' | 'bottom' = useIsMobile() ? 'bottom' : 'right';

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
          {onAddThermometer && (
            <ToolBarIcon
              Img={ThermometerSVG}
              name="Thermometer"
              hint={in3D ? tip3D : 'Click to add a thermometer at the centre, or drag it onto the image'}
              disabled={in3D}
              onClick={onAddThermometer}
              draggable
              onDragStart={(e) => e.dataTransfer.setData(DND_ADD_THERMOMETER, '1')}
            />
          )}

          <ToolBarIcon
            Img={AddLineSVG}
            name="Thermoruler"
            hint={
              in3D
                ? tip3D
                : profileLineDrawMode
                  ? 'Press and drag on the image to draw the thermoruler (Esc to cancel)'
                  : 'Temperature along a line you draw on the image'
            }
            active={profileLineDrawMode}
            disabled={in3D}
            onClick={onAddLine}
          />

          {/* The thermoruler's two relatives: dropped at the centre of the frame, then dragged into place. */}
          <ToolBarIcon
            Img={ProtractorSVG}
            name="Protractor"
            hint={
              in3D ? tip3D : 'Add a thermoprotractor: temperature along an arc, read against its angle — T(θ) plots it'
            }
            disabled={in3D}
            onClick={() => addShapedLine(expId, 'arc')}
          />
          <ToolBarIcon
            Img={HeatFlowSVG}
            name="Heat flow"
            hint={
              in3D ? tip3D : 'Add a heat flow arrow: it points from hot to cold across its area, and reads the drop'
            }
            disabled={in3D}
            onClick={() => addShapedLine(expId, 'flow')}
          />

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

          {viewMode && onCycleViewMode && (
            <ToolBarIcon
              Img={VIEW_MODE_META[viewMode].Img}
              name="View"
              hint={
                in3D
                  ? tip3D
                  : `Showing ${VIEW_MODE_META[viewMode].label} — click to switch (Infrared / Visible / Blended)`
              }
              disabled={in3D}
              onClick={onCycleViewMode}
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
                    ? 'The scale bar is not shown over a processed picture: its colours are no longer the scale’s'
                    : 'Show or hide the temperature scale on the image'
            }
            active={!!graphsOptions?.includes(ExperimentGraphOption.scaleBar)}
            disabled={diffOn || in3D || !!scaleBarHidden}
            onClick={() => toggleGraphOption(expId, ExperimentGraphOption.scaleBar)}
          />

          {/* Beside the scale bar it re-colours. Waits where the picture is not the palette's to colour
              (the Δ view, the 3D surface) and while Process has the frame; the player says why on a view
              that cannot be painted again (palette.blocked). */}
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

          {onResetView && (
            <ToolBarIcon
              Img={ResetSVG}
              name="Reset"
              hint={
                processOpen
                  ? tipProcess
                  : 'Discard your changes (thermometers, annotations, isotherms & view) and restore the original'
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
