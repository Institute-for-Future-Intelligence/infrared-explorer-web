import { Fragment, useLayoutEffect, useRef } from 'react';
import TimeGraphSVG from '../../../assets/time_graph.svg?react';
import RateGraphSVG from '../../../assets/rate_graph.svg?react';
import XGraphSVG from '../../../assets/x_graph.svg?react';
import YGraphSVG from '../../../assets/y_graph.svg?react';
import RGraphSVG from '../../../assets/r_graph.svg?react';
import HistGraphSVG from '../../../assets/hist_graph.svg?react';
import AGraphSVG from '../../../assets/a_graph.svg?react';
import RhoGraphSVG from '../../../assets/rho_graph.svg?react';
import ColorGraphSVG from '../../../assets/color_graph.svg?react';
import HueGraphSVG from '../../../assets/hue_graph.svg?react';
import LogGraphSVG from '../../../assets/log_graph.svg?react';
import useCommonStore, { MAX_VISIBLE_CHARTS, chartsOnPlayer } from '../../../stores/common';
import { ExperimentGraphOption } from '../../../types';
import { useChartsShown } from './useChartsShown';

interface Props {
  expId: string;
  graphsOptions: ExperimentGraphOption[] | undefined;
  // Drop the T(t) chip (a photo set has no time axis — see ChartManager.hideTime).
  hideTime?: boolean;
  // The capture kept its visible-light pictures: without them Color and Hue can never draw anything.
  visible?: boolean;
}

// The plottable graph types, each a labelled chip. These toggles used to live on the player's left
// toolbar; they act only on the right-hand panel, so they belong here — right where the plot appears (and
// the labels spell out what the T(t)/T(x)/T(y) glyphs mean for a first-time student). The whole-frame
// min/max/mean is not its own chip: it overlays the T(t) plot via that plot's menu toggle.
// Not all of them are in the row at once (user, 2026-12-20): a chip is there only while its chart has
// something to draw on this recording — a thermoruler for T(r), a thermoprotractor for T(θ) and T(ρ), a
// thermometer for T(x) and T(y) (utils/chartsToDraw.ts). A chart that is on and has nothing left to draw
// loses its chip with its last instrument ("删掉温度计之后对应图表的标签也应该消失") and is not shown; it stays
// on, and is back with the next instrument it draws. The chart a thermoruler, a thermoprotractor or a line
// or ring sensor is put down for opens with the first of them (stores/common.ts withChartOpened), so a
// chart nobody has seen a chip for is not one nobody finds.
// After the time charts' chips stand those of the readings that are charts of their own — σ, ΔT, dT/dx, q …
// (utils/readingCharts.ts): one for every reading an instrument on the frame takes.
const CHIPS = [
  { option: ExperimentGraphOption.time, Img: TimeGraphSVG, label: 'T(t)', sub: 'over time' },
  // Beside T(t) (user, 2026-12-20): how fast every thermometer's temperature changes, one chart for all.
  { option: ExperimentGraphOption.rate, Img: RateGraphSVG, label: 'dT/dt', sub: 'rate of change' },
  { option: ExperimentGraphOption.spaceX, Img: XGraphSVG, label: 'T(x)', sub: 'across width' },
  { option: ExperimentGraphOption.spaceY, Img: YGraphSVG, label: 'T(y)', sub: 'across height' },
  { option: ExperimentGraphOption.lineProfile, Img: RGraphSVG, label: 'T(r)', sub: 'along a thermoruler' },
  { option: ExperimentGraphOption.angleProfile, Img: AGraphSVG, label: 'T(θ)', sub: 'along a thermoprotractor' },
  { option: ExperimentGraphOption.radialProfile, Img: RhoGraphSVG, label: 'T(ρ)', sub: 'out from its center' },
  { option: ExperimentGraphOption.histogram, Img: HistGraphSVG, label: 'N(T)', sub: 'distribution' },
  { option: ExperimentGraphOption.colorTemp, Img: ColorGraphSVG, label: 'Color', sub: 'vs temperature' },
  { option: ExperimentGraphOption.hueTemp, Img: HueGraphSVG, label: 'Hue', sub: 'vs temperature' },
  // What every instrument reads on the photo on screen, as a table (instruments/readingsTable.tsx): a
  // photo set's chip only. Where there is a clock the readings are T(t), and this chip is not offered.
  { option: ExperimentGraphOption.sensorLog, Img: LogGraphSVG, label: 'Readings', sub: 'on this photo' },
] as const;

// How many steps of detail the chips can shed to stay on one line (App.css .chart-toggles[data-fit]):
// sub-label, icon, two steps of padding and type, and last the leave to wrap.
const FIT_TIERS = 5;

/**
 * Keeps the chip row on one line: starting from the full chips, puts the compaction tiers in force one
 * at a time (the row's data-fit, read by App.css) until the row no longer overflows. Measured rather
 * than keyed to fixed widths, so it holds for however many chips there are (they come and go with what is
 * on the frame)
 * and whatever the font makes of them. Run before paint, again whenever the row's width changes (the
 * ruler: as wide as the row, with no height of its own to change with the tier), and once the web font
 * is in.
 */
const useOneLineFit = (chipCount: number) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    const ruler = rulerRef.current;
    if (!row || !ruler) return;
    const fit = () => {
      const tiers: number[] = [];
      row.dataset.fit = '';
      while (row.scrollWidth > row.clientWidth && tiers.length < FIT_TIERS) {
        tiers.push(tiers.length + 1);
        row.dataset.fit = tiers.join(' ');
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(ruler);
    let live = true;
    document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [chipCount]);
  return { rowRef, rulerRef };
};

// A chip row pinned above the charts: pick which of T(t)/T(x)/T(y) to plot. Toggling writes to the
// experiment's graphsOptions (owner edits autosave); it never changes the workspace tab, since the
// user is already looking at the Charts panel.
const ChartToggles = ({ expId, graphsOptions, hideTime = false, visible = false }: Props) => {
  const toggleGraphOption = useCommonStore((state) => state.toggleGraphOption);
  // A photo set has no T(t); anything else has no Readings table (the readings are T(t) there).
  const absent = hideTime ? ExperimentGraphOption.time : ExperimentGraphOption.sensorLog;
  const shown = useChartsShown(expId, { photoSet: hideTime, visible });
  // (dT/dt is against time: a photo set has none of it either — chartsToDraw leaves it out there.)
  const chips = CHIPS.filter((c) => c.option !== absent && shown.toDraw.has(c.option));
  // The plots share a 2×2 grid, so only MAX_VISIBLE_CHARTS can sit in it at once. Once that many do, the
  // inactive chips are disabled (an active chip stays clickable so you can turn one off to free a slot).
  // A chart laid over the player is on (its chip lit) but takes no place in the grid, so it isn't counted.
  const savedOnPlayer = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.onPlayer);
  const onPlayer = chartsOnPlayer(graphsOptions, savedOnPlayer);
  const inGridCount = chips.reduce(
    (n, { option }) => (graphsOptions?.includes(option) && !onPlayer.includes(option) ? n + 1 : n),
    0,
  );
  // A chip for every reading that is a chart of its own, after the time charts'. They take places in the
  // grid like the rest.
  const toggleReading = useCommonStore((state) => state.toggleReadingChart);
  const readingChips = shown.readingCharts;
  const readingsOn = shown.readings.map((chart) => chart.key);
  const atCap = inGridCount + readingsOn.length >= MAX_VISIBLE_CHARTS;
  const isTimeChip = (option: ExperimentGraphOption) =>
    option === ExperimentGraphOption.time || option === ExperimentGraphOption.rate;
  const { rowRef, rulerRef } = useOneLineFit(chips.length + readingChips.length);
  const readingButtons = readingChips.map((group) => {
    const active = readingsOn.includes(group.key);
    const disabled = !active && atCap;
    return (
      <button
        key={`reading-${group.key}`}
        type="button"
        className={active ? 'chart-toggle chart-toggle-active' : 'chart-toggle'}
        aria-pressed={active}
        aria-label={`${group.label}${group.sub ? `, ${group.sub},` : ''} over time`}
        disabled={disabled}
        title={
          disabled
            ? `Show up to ${MAX_VISIBLE_CHARTS} graphs at once — turn one off first.`
            : `${group.label} — ${group.name}, over time`
        }
        onClick={() => toggleReading(expId, group.key)}
      >
        <RateGraphSVG className="chart-toggle-icon" aria-hidden />
        <span className="chart-toggle-text">
          <span className="chart-toggle-label">{group.label}</span>
          <span className="chart-toggle-sub">{group.sub ?? 'over time'}</span>
        </span>
      </button>
    );
  });
  const lastTimeChip = chips.reduce((last, c, i) => (isTimeChip(c.option) ? i : last), -1);
  return (
    <div className="chart-toggles" role="group" aria-label="Choose graphs to plot" ref={rowRef}>
      <span className="chart-toggles-ruler" ref={rulerRef} aria-hidden />
      {lastTimeChip < 0 && readingButtons}
      {chips.map(({ option, Img, label, sub }, chipIndex) => {
        const active = !!graphsOptions?.includes(option);
        const disabled = !active && atCap;
        // In a narrow workspace the chip sheds its sub-label and icon (App.css data-fit tiers), so the
        // full wording is pinned here: aria-label keeps the accessible name whole regardless of what's
        // visually hidden, and the title makes the dropped sub-label hoverable again.
        return (
          <Fragment key={option}>
            <button
              type="button"
              className={active ? 'chart-toggle chart-toggle-active' : 'chart-toggle'}
              aria-pressed={active}
              aria-label={`${label} ${sub}`}
              disabled={disabled}
              title={
                disabled ? `Show up to ${MAX_VISIBLE_CHARTS} graphs at once — turn one off first.` : `${label} — ${sub}`
              }
              onClick={() => toggleGraphOption(expId, option)}
            >
              <Img className="chart-toggle-icon" aria-hidden />
              <span className="chart-toggle-text">
                <span className="chart-toggle-label">{label}</span>
                <span className="chart-toggle-sub">{sub}</span>
              </span>
            </button>
            {chipIndex === lastTimeChip && readingButtons}
          </Fragment>
        );
      })}
    </div>
  );
};

export default ChartToggles;
