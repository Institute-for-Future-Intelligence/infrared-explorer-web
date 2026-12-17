import { useLayoutEffect, useRef } from 'react';
import TimeGraphSVG from '../../../assets/time_graph.svg?react';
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

interface Props {
  expId: string;
  graphsOptions: ExperimentGraphOption[] | undefined;
  // Drop the T(t) chip (a photo set has no time axis — see ChartManager.hideTime).
  hideTime?: boolean;
}

// The plottable graph types, each a labelled chip. These toggles used to live on the player's left
// toolbar; they act only on the right-hand panel, so they belong here — right where the plot appears (and
// the labels spell out what the T(t)/T(x)/T(y) glyphs mean for a first-time student). The whole-frame
// min/max/mean is not its own chip: it overlays the T(t) plot via that plot's menu toggle.
const CHIPS = [
  { option: ExperimentGraphOption.time, Img: TimeGraphSVG, label: 'T(t)', sub: 'over time' },
  { option: ExperimentGraphOption.spaceX, Img: XGraphSVG, label: 'T(x)', sub: 'across width' },
  { option: ExperimentGraphOption.spaceY, Img: YGraphSVG, label: 'T(y)', sub: 'across height' },
  { option: ExperimentGraphOption.lineProfile, Img: RGraphSVG, label: 'T(r)', sub: 'along a thermoruler' },
  { option: ExperimentGraphOption.angleProfile, Img: AGraphSVG, label: 'T(θ)', sub: 'along a thermoprotractor' },
  { option: ExperimentGraphOption.radialProfile, Img: RhoGraphSVG, label: 'T(ρ)', sub: 'out from its center' },
  { option: ExperimentGraphOption.histogram, Img: HistGraphSVG, label: 'N(T)', sub: 'distribution' },
  { option: ExperimentGraphOption.colorTemp, Img: ColorGraphSVG, label: 'Color', sub: 'vs temperature' },
  { option: ExperimentGraphOption.hueTemp, Img: HueGraphSVG, label: 'Hue', sub: 'vs temperature' },
  // What the virtual sensors read on the photo on screen, as a table (sensors/sensorLogPlot.tsx): a photo
  // set's chip only. Where there is a clock the sensors are rows of T(t), and this chip is not offered.
  { option: ExperimentGraphOption.sensorLog, Img: LogGraphSVG, label: 'Sensors', sub: 'on this photo' },
] as const;

// How many steps of detail the chips can shed to stay on one line (App.css .chart-toggles[data-fit]):
// sub-label, icon, two steps of padding and type, and last the leave to wrap.
const FIT_TIERS = 5;

/**
 * Keeps the chip row on one line: starting from the full chips, puts the compaction tiers in force one
 * at a time (the row's data-fit, read by App.css) until the row no longer overflows. Measured rather
 * than keyed to fixed widths, so it holds for however many chips there are (a photo set has one fewer)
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
const ChartToggles = ({ expId, graphsOptions, hideTime = false }: Props) => {
  const toggleGraphOption = useCommonStore((state) => state.toggleGraphOption);
  // A photo set has no T(t); anything else has no table of the sensors' readings (they are in T(t)).
  const absent = hideTime ? ExperimentGraphOption.time : ExperimentGraphOption.sensorLog;
  const chips = CHIPS.filter((c) => c.option !== absent);
  // The plots share a 2×2 grid, so only MAX_VISIBLE_CHARTS can sit in it at once. Once that many do, the
  // inactive chips are disabled (an active chip stays clickable so you can turn one off to free a slot).
  // A chart laid over the player is on (its chip lit) but takes no place in the grid, so it isn't counted.
  const savedOnPlayer = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.onPlayer);
  const onPlayer = chartsOnPlayer(graphsOptions, savedOnPlayer);
  const inGridCount = chips.reduce(
    (n, { option }) => (graphsOptions?.includes(option) && !onPlayer.includes(option) ? n + 1 : n),
    0,
  );
  const atCap = inGridCount >= MAX_VISIBLE_CHARTS;
  const { rowRef, rulerRef } = useOneLineFit(chips.length);
  return (
    <div className="chart-toggles" role="group" aria-label="Choose graphs to plot" ref={rowRef}>
      <span className="chart-toggles-ruler" ref={rulerRef} aria-hidden />
      {chips.map(({ option, Img, label, sub }) => {
        const active = !!graphsOptions?.includes(option);
        const disabled = !active && atCap;
        // In a narrow workspace the chip sheds its sub-label and icon (App.css data-fit tiers), so the
        // full wording is pinned here: aria-label keeps the accessible name whole regardless of what's
        // visually hidden, and the title makes the dropped sub-label hoverable again.
        return (
          <button
            key={option}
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
        );
      })}
    </div>
  );
};

export default ChartToggles;
