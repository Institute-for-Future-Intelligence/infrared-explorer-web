import { Button, Checkbox, Dropdown, InputNumber, Radio, Slider } from 'antd';
import { ReactNode, useEffect, useState } from 'react';
import {
  ArrowDownOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  CloseOutlined,
  CompressOutlined,
  ExpandOutlined,
  EyeOutlined,
  FunctionOutlined,
  MenuOutlined,
  RiseOutlined,
} from '@ant-design/icons';
import { CHART_MARGIN } from '../../../utils/constants';
import { MAX_OVERLAY_CHARTS, MAX_VISIBLE_CHARTS } from '../../../stores/common';
import { ExperimentGraphOption } from '../../../types';
import { FIT_CHOICES, FitChoice } from '../../../utils/curveFit';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { ChartOverlayControl, useChartClose, useChartOverlay } from './useChartOverlay';
import { ChartHeading } from './chartHeading';
import { RATE_PERS } from '../instruments/rateUnit';
import type { RatePer } from '../instruments/rateUnit';

/** Live chart-display controls shown in the menu (telelab parity). Optional — charts that
 * only need save actions can omit it and the menu falls back to save-only. Within `controls`,
 * the symbol sliders (line plot) and the error-bars toggle (scatter) are each optional, so a
 * chart only surfaces the options that apply to it. */
export interface ChartControls {
  // Line width — line / scatter / profile plots; omit on the histogram (its marks are bars, not lines).
  lineWidth?: number;
  onLineWidth?: (v: number) => void;
  // Bin count — histogram only; omit elsewhere.
  bins?: number;
  binsMin?: number;
  binsMax?: number;
  onBins?: (v: number) => void;
  // X-axis (temperature) range, in the display unit — histogram only. `null` = AUTO; `auto` is what AUTO
  // currently resolves to (shown in the box while that end is AUTO). onRange(null, null) resets to AUTO.
  range?: { min: number | null; max: number | null; auto: [number, number]; unit: string };
  onRange?: (min: number | null, max: number | null) => void;
  // Symbol controls — line plot only; omit on scatter.
  symbolCount?: number;
  symbolCountMax?: number;
  onSymbolCount?: (v: number) => void;
  symbolSize?: number;
  onSymbolSize?: (v: number) => void;
  // Error bars — scatter plot only; omit on line plot.
  errorBars?: boolean;
  onErrorBars?: (v: boolean) => void;
  // Whole-frame min/max/mean overlay — line plot only; omit on scatter.
  frameStats?: boolean;
  onFrameStats?: (v: boolean) => void;
  // Temperature axis over the whole recording instead of the current frame — profile plots only.
  wholeRecordingY?: boolean;
  onWholeRecordingY?: (v: boolean) => void;
  // The time unit the chart's readings are written per — the dT/dt chart and a chart of speeds only: the
  // recording's one pick (instruments/rateUnit.ts), which an instrument's own menu sets too.
  timeUnit?: RatePer;
  onTimeUnit?: (per: RatePer) => void;
  horizontalGrid: boolean;
  onHorizontalGrid: (v: boolean) => void;
  verticalGrid: boolean;
  onVerticalGrid: (v: boolean) => void;
}

/** Which sensors the T(t) chart plots, as its Show menu ticks them (Props.sensors). */
export interface ChartSensors {
  thermometers: boolean;
  rulers: boolean;
  protractors: boolean;
}

/** The T(t) chart's reference thermometer, as its corner menu shows it (Props.reference). */
export interface ChartReference {
  id: string | null;
  zero: boolean;
  steady: boolean;
  options: { id: string; label: string; color: string }[];
  // How many curves the chart draws that are not a thermometer's (the line sensors' means, the frame's
  // min / max / mean): they are plotted against the reference too, so with any of them one thermometer
  // is enough to have something to compare.
  otherSeries?: number;
}

interface Props {
  /** A Show menu of the chart's own (the eye button), its rows given whole: a reading chart's kinds of instrument. */
  show?: ReactNode;
  // The options menu (☰): its save actions, plus the display `controls`. Omit the saves while there's
  // nothing plotted yet — the ☰ then stays out of the row.
  onSavePNG?: () => void;
  onExportCSV?: () => void;
  controls?: ChartControls;
  // Maximize / restore this chart to fill the Charts panel — or, on the player, the whole frame
  // (useChartMaximize). Omit to hide the button.
  maximized?: boolean;
  onToggleMaximize?: () => void;
  // T(r) gradient tool (dT/dx) toggle — profile chart only. Omit both to hide the button.
  gradientActive?: boolean;
  onToggleGradient?: () => void;
  // T(t) curve-fit tool — line chart only: a corner button with a menu of its own (ƒx), Off and the models
  // a curve can be fitted with (utils/curveFit FIT_CHOICES). `fit` is the model in force, null while the
  // tool is off; onFit(null) turns it off. Omit both to hide the button.
  fit?: FitChoice | null;
  onFit?: (model: FitChoice | null) => void;
  // Reference thermometer — line chart only: T(t) then plots every series as its difference from this probe
  // (LineChartSettings.referenceId). A corner button with a menu of its own (ΔT), beside the fit tool —
  // it changes what the chart plots, which the ☰'s display options don't (user, 2026-11-12). `id` null =
  // none, the readings themselves; `options` are the experiment's thermometers, in series order with their
  // series colours; `zero` also starts every curve at 0 (LineChartSettings.referenceZero), which needs a
  // reference to be chosen; `steady` holds the reference flat at its mean and keeps the chart in
  // temperatures (LineChartSettings.referenceSteady), in place of the differences and of `zero`. Omit to
  // hide the button.
  reference?: ChartReference;
  onReference?: (id: string | null) => void;
  onReferenceZero?: (v: boolean) => void;
  onReferenceSteady?: (v: boolean) => void;
  // Which sensors the chart plots — line chart only: the thermometers' readings, the mean along each
  // thermoruler, the mean along each ring of a thermoprotractor (LineChartSettings.thermometers / .rulers /
  // .protractors). A tick each, so any of them, all or none. A corner button with a menu of its own (Show), like the reference's
  // and for its reason: it changes what the chart plots, which the ☰'s display options don't (user,
  // 2026-12-07 — it was a section of the ☰ for a few hours). Omit both to hide the button.
  sensors?: ChartSensors;
  onSensors?: (v: Partial<ChartSensors>) => void;
  // Traces toggle — scatter and profile charts: every sampled frame's points / curves, faint, behind the
  // current frame's (the app's playback Traces). A corner button, not a menu checkbox (user, 2026-11-04).
  // Omit both to hide the button.
  tracesActive?: boolean;
  onToggleTraces?: () => void;
  // Move this chart onto the player and back (useChartOverlay). Omit to hide the button.
  overlay?: ChartOverlayControl;
  // Turn the chart off — the ✕ in the corner, same as its chip (useChartClose). Omit to hide it.
  onClose?: () => void;
}

// Shared look for the top-right icon buttons (a dark chip so they read over any chart background).
const ICON_STYLE = {
  fontSize: 13,
  padding: '3px 6px',
  cursor: 'pointer',
  borderRadius: 4,
  background: 'rgba(0,0,0,0.5)',
  color: 'white',
} as const;
// A button that can't act right now (the move to / from the player at a cap): dimmed, still clickable —
// the click explains why.
const BLOCKED_ICON_STYLE = { ...ICON_STYLE, opacity: 0.45 } as const;
// Shared highlight for a toggle button that is on.
const ACTIVE_ICON_STYLE = { ...ICON_STYLE, background: 'rgba(19,124,124,0.92)' } as const;

// The Traces glyph: one curve with two fainter copies behind it — the chart with its ghost trails. Drawn
// inline (no Ant icon reads as "traces"); the anticon class gives it the Ant icons' box and alignment.
const TracesIcon = ({ title, style, onClick }: { title: string; style: object; onClick: () => void }) => (
  <span role="img" aria-label="traces" className="anticon" title={title} style={style} onClick={onClick}>
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2}>
      <path d="M3 8c3-6 6-6 9 0s6 6 9 0" strokeOpacity={0.3} strokeLinecap="round" />
      <path d="M3 12.5c3-6 6-6 9 0s6 6 9 0" strokeOpacity={0.55} strokeLinecap="round" />
      <path d="M3 17c3-6 6-6 9 0s6 6 9 0" strokeLinecap="round" />
    </svg>
  </span>
);

const round1 = (v: number) => Number(v.toFixed(1));

// The reference menu's "no reference" row. A radio wants a concrete value, so None is this sentinel in the
// list (no thermometer id looks like it) and null in the settings.
const NO_REFERENCE = '__none__';

/**
 * The T(t) chart's reference menu, under its own corner button: which thermometer every other one is
 * plotted against ("Relative to" — None is the readings themselves), and whether the curves are also
 * zeroed at the start, which only means something once a reference is chosen. Or, instead of differences,
 * the reference held steady: a flat line at its average, the other curves still temperatures with its
 * wobble taken out of them (user, 2026-12-08) — which leaves nothing to zero. Like the ☰'s panel it
 * swallows its clicks, so it stays open while the choice is tried out against the chart.
 */
const ReferencePanel = ({
  reference,
  onReference,
  onReferenceZero,
  onReferenceSteady,
}: {
  reference: ChartReference;
  onReference: (id: string | null) => void;
  onReferenceZero?: (v: boolean) => void;
  onReferenceSteady?: (v: boolean) => void;
}) => (
  <div className="chart-menu-panel" style={{ minWidth: 160 }} onClick={(e) => e.stopPropagation()}>
    <span className="chart-menu-label" style={{ fontWeight: 600 }}>
      Relative to
    </span>
    <Radio.Group
      style={{ display: 'flex', flexDirection: 'column', rowGap: 6, maxHeight: 240, overflowY: 'auto' }}
      value={reference.id ?? NO_REFERENCE}
      onChange={(e) => onReference(e.target.value === NO_REFERENCE ? null : e.target.value)}
    >
      <Radio value={NO_REFERENCE}>None</Radio>
      {reference.options.map((o) => (
        <Radio key={o.id} value={o.id}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <span
              style={{
                width: 9,
                height: 9,
                marginRight: 6,
                borderRadius: '50%',
                background: o.color,
                flex: '0 0 auto',
              }}
            />
            {o.label}
          </span>
        </Radio>
      ))}
    </Radio.Group>
    {onReferenceZero && (
      <>
        <div className="chart-menu-divider" />
        <Checkbox
          disabled={reference.id === null || reference.steady}
          checked={reference.id !== null && !reference.steady && reference.zero}
          onChange={(e) => onReferenceZero(e.target.checked)}
        >
          <span title="Start every curve at 0: each one’s difference from the reference at the first sample is taken away, so a fixed offset between two probes drops out and only what changed since the start is left">
            Zero at start
          </span>
        </Checkbox>
      </>
    )}
    {onReferenceSteady && (
      <Checkbox
        disabled={reference.id === null}
        checked={reference.id !== null && reference.steady}
        onChange={(e) => onReferenceSteady(e.target.checked)}
      >
        <span title="Treat the reference’s temperature as constant: it becomes a flat line at its average, and its ups and downs are taken out of every other curve, which stays a temperature">
          Hold it steady
        </span>
      </Checkbox>
    )}
  </div>
);

// The fit menu's "off" row: a sentinel in the radio list, null to the chart (like NO_REFERENCE).
const FIT_OFF = '__off__';

/**
 * The T(t) chart's fit menu, under its own corner button: Off, or the model every curve is fitted with over
 * the selected time window — Auto picks, per curve, the simplest law the data supports. It swallows its
 * clicks like the reference menu, so it stays open while one model after another is tried against the
 * chart: which law a curve follows is the question the tool is there to answer.
 */
const FitPanel = ({ fit, onFit }: { fit: FitChoice | null; onFit: (model: FitChoice | null) => void }) => (
  <div className="chart-menu-panel" style={{ minWidth: 170 }} onClick={(e) => e.stopPropagation()}>
    <span className="chart-menu-label" style={{ fontWeight: 600 }}>
      Curve fit
    </span>
    <Radio.Group
      style={{ display: 'flex', flexDirection: 'column', rowGap: 6 }}
      value={fit ?? FIT_OFF}
      onChange={(e) => onFit(e.target.value === FIT_OFF ? null : e.target.value)}
    >
      <Radio value={FIT_OFF}>Off</Radio>
      {FIT_CHOICES.map((c) => (
        <Radio key={c.value} value={c.value}>
          <span title={c.hint}>{c.label}</span>
        </Radio>
      ))}
    </Radio.Group>
  </div>
);

/**
 * The T(t) chart's Show menu, under its own corner button: a tick for the thermometers, one for the
 * thermorulers and one for the thermoprotractors (the two were one tick at first; user, 2026-12-07:
 * "直尺和量角器也分开"). It swallows its clicks, so it stays open while they are tried against the chart —
 * and it is there with nothing ticked, which is how they are ticked again.
 */
const SensorsPanel = ({
  sensors,
  onSensors,
}: {
  sensors: ChartSensors;
  onSensors: (v: Partial<ChartSensors>) => void;
}) => (
  <div className="chart-menu-panel" onClick={(e) => e.stopPropagation()}>
    <span className="chart-menu-label" style={{ fontWeight: 600 }}>
      Show
    </span>
    <Checkbox checked={sensors.thermometers} onChange={(e) => onSensors({ thermometers: e.target.checked })}>
      Thermometers
    </Checkbox>
    <Checkbox checked={sensors.rulers} onChange={(e) => onSensors({ rulers: e.target.checked })}>
      <span title="The mean along each thermoruler">Thermorulers</span>
    </Checkbox>
    <Checkbox checked={sensors.protractors} onChange={(e) => onSensors({ protractors: e.target.checked })}>
      <span title="The mean along each ring of each thermoprotractor">Thermoprotractors</span>
    </Checkbox>
  </div>
);

/**
 * Min / max inputs for a chart's X range. Each box always shows the range actually drawn (the stored value,
 * or what AUTO resolves to). Clicking a box's up/down arrows applies at once; typed text is held locally and
 * applied on Enter / blur, so a half-typed value ("-", "1" on the way to "15") never reaches the chart.
 * Clearing a box returns that end to AUTO; a value that would make min ≥ max is rejected (the box snaps back).
 */
const RangeControl = ({
  range,
  onRange,
}: {
  range: NonNullable<ChartControls['range']>;
  onRange: (min: number | null, max: number | null) => void;
}) => {
  const shownMin = round1(range.min ?? range.auto[0]);
  const shownMax = round1(range.max ?? range.auto[1]);
  const [min, setMin] = useState<number | null>(shownMin);
  const [max, setMax] = useState<number | null>(shownMax);
  useEffect(() => setMin(shownMin), [shownMin]);
  useEffect(() => setMax(shownMax), [shownMax]);

  // Apply one end (null = back to AUTO), leaving the other end's stored value (possibly AUTO) untouched.
  const applyMin = (v: number | null) => {
    if (v === shownMin && range.min !== null) return;
    if (v !== null && v >= shownMax) return setMin(shownMin);
    if (v === null && range.min === null) return setMin(shownMin);
    onRange(v, range.max);
  };
  const applyMax = (v: number | null) => {
    if (v === shownMax && range.max !== null) return;
    if (v !== null && v <= shownMin) return setMax(shownMax);
    if (v === null && range.max === null) return setMax(shownMax);
    onRange(range.min, v);
  };
  // Blur / Enter after typing: a box left at the value it already showed is a no-op (so merely focusing an
  // AUTO box doesn't pin it).
  const commitMin = () => (min === shownMin ? undefined : applyMin(min));
  const commitMax = () => (max === shownMax ? undefined : applyMax(max));

  return (
    <div className="chart-menu-control">
      <span className="chart-menu-label">Temperature Range ({range.unit}):</span>
      <div style={{ display: 'flex', alignItems: 'center', margin: '4px 0' }}>
        <InputNumber
          size="small"
          style={{ width: 80 }}
          value={min}
          step={1}
          precision={1}
          onChange={(v) => setMin(v ?? null)}
          onStep={(v) => applyMin(round1(Number(v)))}
          onBlur={commitMin}
          onPressEnter={commitMin}
        />
        <span style={{ margin: '0 6px' }}>–</span>
        <InputNumber
          size="small"
          style={{ width: 80 }}
          value={max}
          step={1}
          precision={1}
          onChange={(v) => setMax(v ?? null)}
          onStep={(v) => applyMax(round1(Number(v)))}
          onBlur={commitMax}
          onPressEnter={commitMax}
        />
        <Button
          size="small"
          type="link"
          disabled={range.min === null && range.max === null}
          onClick={() => onRange(null, null)}
        >
          Auto
        </Button>
      </div>
    </div>
  );
};

/**
 * Per-chart controls, pinned top-right: the tools (traces / gradient / the Show menu / the ΔT reference menu / the fit menu), a
 * hamburger menu offering Save as CSV / Save as Image and, when `controls` are supplied, telelab-style
 * line/symbol/grid display options, maximize / restore, the move to / from the player (next to the ✕ —
 * user, 2026-11-12) — and the ✕ that turns the chart off, always last, in the corner. The row shows only while the pointer is over the chart (App.css
 * .chart-corner), or while one of its menus is open; on a touch screen, with no hover, it always shows.
 * Marked `data-html2canvas-ignore` so the buttons are excluded from the chart's PNG export.
 */
const ChartMenu = ({
  onSavePNG,
  onExportCSV,
  controls,
  maximized,
  onToggleMaximize,
  gradientActive,
  onToggleGradient,
  tracesActive,
  onToggleTraces,
  fit,
  onFit,
  reference,
  onReference,
  onReferenceZero,
  onReferenceSteady,
  sensors,
  onSensors,
  overlay,
  onClose,
  show,
}: Props) => {
  // The chart's own Show menu (Props.show), held open like the others.
  const [showOpen, setShowOpen] = useState(false);
  const onPlayer = !!overlay?.active;
  // Held open while the options menu is: the pointer leaves the chart for the (portalled) menu. (Only
  // while the ☰ exists — one dropped mid-open must not pin the row up.)
  const hasMenu = !!(onSavePNG || onExportCSV);
  const [menuOpen, setMenuOpen] = useState(false);
  // The reference menu (ΔT), held open the same way. A reference needs a thermometer to be one and a second
  // curve to be compared with it — another thermometer's, or any other the chart draws (user, 2026-12-08:
  // one thermometer beside a thermoprotractor's rings must offer it too) — but one already chosen stays
  // reachable (to clear it) however few are left.
  const hasReference = !!(
    reference &&
    onReference &&
    ((reference.options.length > 0 && reference.options.length + (reference.otherSeries ?? 0) > 1) ||
      reference.id !== null)
  );
  const [referenceOpen, setReferenceOpen] = useState(false);
  const referenceLabel = reference?.options.find((o) => o.id === reference.id)?.label;
  // The Show menu, held open the same way.
  const hasSensors = !!(sensors && onSensors);
  const [sensorsOpen, setSensorsOpen] = useState(false);
  // The fit menu, held open the same way.
  const [fitOpen, setFitOpen] = useState(false);
  const fitLabel = FIT_CHOICES.find((c) => c.value === fit)?.label;
  const isMobile = useIsMobile();
  // The move button's arrow points where the chart goes: onto the player, left of the workspace — or
  // back to the workspace, right of the player. (Up / down on a phone, where the two are stacked.)
  const MoveArrow = onPlayer
    ? isMobile
      ? ArrowDownOutlined
      : ArrowRightOutlined
    : isMobile
      ? ArrowUpOutlined
      : ArrowLeftOutlined;
  const moveTitle = onPlayer
    ? overlay?.blocked
      ? `The Charts tab already shows ${MAX_VISIBLE_CHARTS} graphs — turn one off there first`
      : 'Move back to the Charts tab'
    : overlay?.blocked
      ? `The player already shows ${MAX_OVERLAY_CHARTS} charts — take one off first`
      : 'Show on the player, over the frame';
  // Stop clicks inside the panel from bubbling to the document and closing the dropdown,
  // so dragging sliders / toggling checkboxes keeps the menu open.
  const panel = (
    <div className="chart-menu-panel" onClick={(e) => e.stopPropagation()}>
      <div className="chart-menu-action" onClick={onExportCSV}>
        Save as CSV
      </div>
      <div className="chart-menu-action" onClick={onSavePNG}>
        Save as Image
      </div>

      {controls && (
        <>
          {controls.onBins && (
            <div className="chart-menu-control">
              <span className="chart-menu-label">Bins:</span>
              <Slider
                min={controls.binsMin ?? 10}
                max={controls.binsMax ?? 100}
                step={1}
                value={controls.bins}
                onChange={controls.onBins}
              />
            </div>
          )}

          {controls.onRange && controls.range && <RangeControl range={controls.range} onRange={controls.onRange} />}

          {controls.onLineWidth && (
            <div className="chart-menu-control">
              <span className="chart-menu-label">Line Width:</span>
              <Slider min={1} max={8} step={0.5} value={controls.lineWidth} onChange={controls.onLineWidth} />
            </div>
          )}

          {controls.onSymbolCount && (
            <div className="chart-menu-control">
              <span className="chart-menu-label">Symbol Count:</span>
              <Slider
                min={0}
                max={controls.symbolCountMax}
                step={1}
                value={controls.symbolCount}
                onChange={controls.onSymbolCount}
              />
            </div>
          )}

          {controls.onSymbolSize && (
            <>
              <div className="chart-menu-divider" />
              <div className="chart-menu-control">
                <span className="chart-menu-label">Symbol Size:</span>
                <Slider min={1} max={10} step={0.5} value={controls.symbolSize} onChange={controls.onSymbolSize} />
              </div>
            </>
          )}

          {controls.onTimeUnit && (
            <div className="chart-menu-control">
              <span className="chart-menu-label">Time Unit:</span>
              <Radio.Group
                size="small"
                optionType="button"
                value={controls.timeUnit ?? 's'}
                onChange={(e) => controls.onTimeUnit?.(e.target.value)}
                options={RATE_PERS.map(({ per, name }) => ({ value: per, label: name }))}
              />
            </div>
          )}

          <div className="chart-menu-divider" />

          {controls.onErrorBars && (
            <Checkbox checked={controls.errorBars} onChange={(e) => controls.onErrorBars?.(e.target.checked)}>
              Error Bars
            </Checkbox>
          )}
          {controls.onFrameStats && (
            <Checkbox checked={controls.frameStats} onChange={(e) => controls.onFrameStats?.(e.target.checked)}>
              Frame min / max / mean
            </Checkbox>
          )}
          {controls.onWholeRecordingY && (
            <Checkbox
              checked={controls.wholeRecordingY}
              onChange={(e) => controls.onWholeRecordingY?.(e.target.checked)}
            >
              Y axis: whole recording
            </Checkbox>
          )}
          <Checkbox checked={controls.horizontalGrid} onChange={(e) => controls.onHorizontalGrid(e.target.checked)}>
            Horizontal Grid Lines
          </Checkbox>
          <Checkbox checked={controls.verticalGrid} onChange={(e) => controls.onVerticalGrid(e.target.checked)}>
            Vertical Grid Lines
          </Checkbox>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* What the chart is, over the plot (chartHeading.tsx). */}
      <ChartHeading onPlayer={!!overlay?.active} />
      {/* Right edge lines up with the plot area's right edge; vertically the cluster sits in the
        title band CHART_MARGIN.top reserves above the plot, so the buttons no longer cover the top of
        the chart. A flex row, so every chip hangs from its top edge. */}
      <div
        data-html2canvas-ignore
        className={
          (menuOpen && hasMenu) ||
          (referenceOpen && hasReference) ||
          (sensorsOpen && hasSensors) ||
          (fitOpen && !!onFit) ||
          (showOpen && !!show)
            ? 'chart-corner is-open'
            : 'chart-corner'
        }
        style={{ position: 'absolute', right: CHART_MARGIN.right, top: 2, zIndex: 1, display: 'flex', gap: 4 }}
      >
        {onToggleTraces && (
          <TracesIcon
            title={tracesActive ? 'Hide traces' : 'Traces — every sampled frame, faint, behind the current one'}
            style={tracesActive ? ACTIVE_ICON_STYLE : ICON_STYLE}
            onClick={onToggleTraces}
          />
        )}
        {onToggleGradient && (
          <RiseOutlined
            title={
              gradientActive ? 'Exit gradient tool' : 'Gradient (dT/dx) — draws a fitted line; drag to fit an interval'
            }
            style={gradientActive ? ACTIVE_ICON_STYLE : ICON_STYLE}
            onClick={onToggleGradient}
          />
        )}
        {/* The Show menu: which sensors the chart plots. First of the chart's own tools, the others working
          on what it lets through. */}
        {/* …or the chart's own, its rows given by the chart (a reading chart's kinds of instrument). */}
        {show && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            popupRender={() => (
              <div className="chart-menu-panel" onClick={(e) => e.stopPropagation()}>
                {show}
              </div>
            )}
            open={showOpen}
            onOpenChange={setShowOpen}
          >
            <EyeOutlined title="Show — which sensors this chart plots" style={ICON_STYLE} />
          </Dropdown>
        )}
        {hasSensors && sensors && onSensors && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            popupRender={() => <SensorsPanel sensors={sensors} onSensors={onSensors} />}
            open={sensorsOpen}
            onOpenChange={setSensorsOpen}
          >
            <EyeOutlined title="Show — which sensors this chart plots" style={ICON_STYLE} />
          </Dropdown>
        )}
        {/* The reference menu. Its ΔT glyph is drawn inline like the Traces one (no Ant icon reads as
          "difference"), and is lit while a reference is on, as a tool that is armed. */}
        {hasReference && reference && onReference && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            popupRender={() => (
              <ReferencePanel
                reference={reference}
                onReference={onReference}
                onReferenceZero={onReferenceZero}
                onReferenceSteady={onReferenceSteady}
              />
            )}
            open={referenceOpen}
            onOpenChange={setReferenceOpen}
          >
            <span
              role="img"
              aria-label="relative"
              className="anticon"
              title={
                referenceLabel
                  ? `${reference.steady ? `${referenceLabel} held steady` : `Relative to ${referenceLabel}`} — change or turn off`
                  : 'Relative (ΔT) — plot every curve as its difference from a reference thermometer'
              }
              style={reference.id !== null ? ACTIVE_ICON_STYLE : ICON_STYLE}
            >
              <svg
                width="1.5em"
                height="1em"
                viewBox="0 0 36 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3.5 19.5 11 4.5l7.5 15z" />
                <path d="M23 5.5h11M28.5 5.5v14" />
              </svg>
            </span>
          </Dropdown>
        )}
        {/* The fit menu: lit while a model is on, as a tool that is armed. */}
        {onFit && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            popupRender={() => <FitPanel fit={fit ?? null} onFit={onFit} />}
            open={fitOpen}
            onOpenChange={setFitOpen}
          >
            <FunctionOutlined
              title={
                fitLabel
                  ? `Curve fit: ${fitLabel} — change or turn off`
                  : 'Curve fit — fits each curve over time; drag on the chart to fit a time window'
              }
              style={fit != null ? ACTIVE_ICON_STYLE : ICON_STYLE}
            />
          </Dropdown>
        )}
        {hasMenu && (
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            popupRender={() => panel}
            open={menuOpen}
            onOpenChange={setMenuOpen}
          >
            <MenuOutlined title="Chart options" style={ICON_STYLE} />
          </Dropdown>
        )}
        {onToggleMaximize &&
          (maximized ? (
            <CompressOutlined title="Restore chart" style={ICON_STYLE} onClick={onToggleMaximize} />
          ) : (
            <ExpandOutlined
              title={onPlayer ? 'Fill the frame' : 'Maximize chart'}
              style={ICON_STYLE}
              onClick={onToggleMaximize}
            />
          ))}
        {overlay && (
          <MoveArrow
            title={moveTitle}
            // Dimmed at a cap, but still clickable: the click says why (useChartOverlay).
            style={overlay.blocked ? BLOCKED_ICON_STYLE : ICON_STYLE}
            onClick={overlay.toggle}
          />
        )}
        {onClose && <CloseOutlined title="Hide this graph" style={ICON_STYLE} onClick={onClose} />}
      </div>
    </>
  );
};

/**
 * A chart's place while it has nothing to plot (its data still loading, or no line to sample yet): the
 * message, under the corner buttons that need no data — move it to / from the player, and close it — so a
 * chart has them from the moment its chip is on.
 */
export const ChartPlaceholder = ({
  expId,
  option,
  kind,
  children,
}: {
  expId: string;
  option: ExperimentGraphOption;
  kind: 'loading' | 'hint';
  children: ReactNode;
}) => {
  const overlay = useChartOverlay(expId, option);
  const onClose = useChartClose(expId, option);
  return (
    <div className={`chart-container chart-${kind}`} style={{ position: 'relative' }}>
      <ChartMenu overlay={overlay} onClose={onClose} />
      {children}
    </div>
  );
};

export default ChartMenu;
