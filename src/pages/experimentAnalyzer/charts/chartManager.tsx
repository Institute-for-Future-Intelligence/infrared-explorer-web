import { ReactElement, ReactNode } from 'react';
import { ExperimentGraphOption, LineplotData, ProfileLine } from '../../../types';
import useCommonStore, { chartsOnPlayer } from '../../../stores/common';
import LinePlot from './linePlot';
import RatePlot from './ratePlot';
import ReadingPlot from './readingPlot';
import { useChartsShown } from './useChartsShown';
import ScatterPlot from './scatterPlot';
import ProfilePlot from './profilePlot';
import TempHistogram from './tempHistogram';
import ColorTempPlot from './colorTempPlot';
import ReadingsTable from '../instruments/readingsTable';
import type { VisibleFrameFetcher } from './useVisibleGrid';
import ChartToggles from './chartToggles';
import ChartColorKey from './chartColorKey';
import { ChartPlaceholder } from './chartMenu';
import { ChartHeadingFor, ChartHeadingOf } from './chartHeading';
import { readingHeading } from './readingHeading';
import { LineCurve, keyLineCurves } from './timeLineCurves';
import { profiledSensors } from '../sensors/sensorProfiles';
import { useSensors } from '../sensors/sensorStore';

const NO_LINES: ProfileLine[] = [];

// Every chart is mounted under what it is, which its heading reads (chartHeading.tsx): the chart keeps its
// key, on the element the grid holds.
const headed = (option: ExperimentGraphOption, chart: ReactElement) => (
  <ChartHeadingFor key={chart.key} option={option}>
    {chart}
  </ChartHeadingFor>
);
const NO_THERMOMETERS: string[] = [];

// Also what PlayerChartOverlay takes: the two render the same charts off the same live player props.
export interface ChartManagerProps {
  expId: string;
  thermometersId: string[];
  thermalData: LineplotData | null;
  updateFrame: (index: number) => void;
  currFrameIndex: number;
  graphsOptions: ExperimentGraphOption[] | undefined;
  // The displayed frame's decoded-thermal buffer, for the live T(r) profile plot (undefined until a
  // recording's frame lands; always present for videos). Re-passed each frame so the curve animates.
  buffer?: ArrayBuffer;
  // Leave the T(t) chart (and its chip) out: a photo set has no time axis — its frames are separate
  // shots — so "temperature over time" would plot unrelated instants 0.2 s apart. The per-frame
  // charts (T(x) / T(y) / T(r) / N(T)) stay. A saved `time` option is ignored, not cleared.
  hideTime?: boolean;
  // A frame's visible-light picture, for the colour–temperature chart (see useVisibleGrid). Absent on a
  // capture that kept none; the chart then says so.
  visibleFrame?: VisibleFrameFetcher;
  // Which frame the per-frame charts (every one but T(t)) are drawn from, named on the control bar's
  // clock (utils/frameTime frameInstantLabel) or as a photo's place in the set; each shows it at the right end of its X axis.
  frameLabel?: string;
}

// The Charts tab body: a chip row to pick which graphs to plot, then the plots themselves. Always
// rendered (even with nothing enabled) so the toggles are the empty state — the panel no longer points
// users at the far-off toolbar. A maximized chart takes the whole plot area; otherwise the plots tile a
// 2-column grid — and whenever both spatial scatters are on, T(x)/T(y) are kept together in one row.
const ChartManager = ({
  expId,
  thermometersId,
  thermalData,
  currFrameIndex,
  graphsOptions,
  updateFrame,
  buffer,
  hideTime = false,
  visibleFrame,
  frameLabel,
}: ChartManagerProps) => {
  const maximizedChart = useCommonStore((state) => state.maximizedChart);
  const savedOnPlayer = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.onPlayer);
  // The thermometer T(t) plots the others against, for the colour key to tag (never on a photo set, which
  // has no T(t) chart).
  // T(t) can be set to plot no thermometer (its Show menu: only the thermorulers' and thermoprotractors' means);
  // it then has no reference either, and is not one of the charts the colour key is for.
  const timeThermometers = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.line?.thermometers ?? true,
  );
  const referenceId = useCommonStore((state) =>
    hideTime || !timeThermometers ? null : (state.experimentMap.get(expId)?.chartSettings?.line?.referenceId ?? null),
  );

  // The line sensors T(t) plots as well (its Show menu's other two ticks), for the key to name their curves.
  const timeRulers = useCommonStore((state) => state.experimentMap.get(expId)?.chartSettings?.line?.rulers ?? false);
  const timeProtractors = useCommonStore(
    (state) => state.experimentMap.get(expId)?.chartSettings?.line?.protractors ?? false,
  );
  const profileLines = useCommonStore((state) => state.experimentMap.get(expId)?.profileLines) ?? NO_LINES;
  const sensors = useSensors(expId);

  // A chart laid over the player (PlayerChartOverlay) leaves the grid — it shows in one place, never
  // both. Its chip stays lit: the chips get the unfiltered graphsOptions below.
  const onPlayer = chartsOnPlayer(graphsOptions, savedOnPlayer);
  // A chart with nothing left to draw is not shown, and has no chip (chartToggles) — it stays in
  // graphsOptions, so it is back with the next instrument it draws, or with Ctrl+Z (utils/chartsToDraw.ts).
  const shown = useChartsShown(expId, { photoSet: hideTime, visible: !!visibleFrame });
  const options = shown.options.filter((o) => !onPlayer.includes(o));
  const anyOnPlayer = onPlayer.length > 0;
  const wantsTime = !hideTime && options.includes(ExperimentGraphOption.time);
  // The time plot needs thermal data to build its series; the scatters derive from the store and tolerate null.
  const hasTime = wantsTime && !!thermalData;
  // dT/dt, T(t)'s companion: on the same sampled frames, and like it never on a photo set.
  const wantsRate = !hideTime && options.includes(ExperimentGraphOption.rate);
  const hasRate = wantsRate && !!thermalData;
  const hasX = options.includes(ExperimentGraphOption.spaceX);
  const hasY = options.includes(ExperimentGraphOption.spaceY);
  const wantsProfile = options.includes(ExperimentGraphOption.lineProfile);
  const wantsHistogram = options.includes(ExperimentGraphOption.histogram);
  const wantsAngle = options.includes(ExperimentGraphOption.angleProfile);
  const wantsRadial = options.includes(ExperimentGraphOption.radialProfile);
  const wantsColor = options.includes(ExperimentGraphOption.colorTemp);
  const wantsHue = options.includes(ExperimentGraphOption.hueTemp);
  // Readings (the option the Sensor log had): a photo set's only — where there is a clock the instruments'
  // readings are T(t)'s curves and the charts of their own below.
  const wantsReadings = hideTime && options.includes(ExperimentGraphOption.sensorLog);
  // The readings that are charts of their own (utils/readingCharts.ts), those switched on.
  const readingCharts = shown.readings;
  const wanted = [
    ...readingCharts.map(() => true),
    wantsTime,
    wantsRate,
    hasX,
    hasY,
    wantsProfile,
    wantsAngle,
    wantsRadial,
    wantsHistogram,
    wantsColor,
    wantsHue,
    wantsReadings,
  ];
  const anyChart = wanted.some(Boolean);
  // Alone in the grid, a chart has the panel to itself: the fit / gradient tools show their readouts there,
  // and there's nothing to maximize it over, so it drops the maximize button.
  const alone = wanted.filter(Boolean).length === 1;

  // Keys are stable per graph type (not positional) so that reordering the slots — e.g. when both scatters
  // turn on and T(x)/T(y) move to the trailing pair — moves the mounted charts instead of remounting them.
  const timeChart = hasTime
    ? headed(
        ExperimentGraphOption.time,
        <LinePlot
          key="time"
          expId={expId}
          thermometersId={thermometersId}
          thermalData={thermalData}
          currFrameIndex={currFrameIndex}
          updateFrame={updateFrame}
          alone={alone}
        />,
      )
    : null;
  const rateChart = hasRate
    ? headed(
        ExperimentGraphOption.rate,
        <RatePlot
          key="rate"
          expId={expId}
          thermalData={thermalData}
          currFrameIndex={currFrameIndex}
          updateFrame={updateFrame}
          alone={alone}
        />,
      )
    : null;
  const xChart = hasX
    ? headed(
        ExperimentGraphOption.spaceX,
        <ScatterPlot
          key="x"
          expId={expId}
          thermometersId={thermometersId}
          type="X"
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  const yChart = hasY
    ? headed(
        ExperimentGraphOption.spaceY,
        <ScatterPlot
          key="y"
          expId={expId}
          thermometersId={thermometersId}
          type="Y"
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // Mounted whenever T(r) is on; ProfilePlot renders its own empty ("add a line") / loading states so the
  // slot stays put and the manager row above it is reachable even before a line exists or the frame lands.
  const profileChart = wantsProfile
    ? headed(
        ExperimentGraphOption.lineProfile,
        <ProfilePlot
          key="line"
          expId={expId}
          buffer={buffer}
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // T(θ): the same chart over the thermoprotractors, against the angle along their arc.
  const angleChart = wantsAngle
    ? headed(
        ExperimentGraphOption.angleProfile,
        <ProfilePlot
          key="angle"
          kind="arc"
          expId={expId}
          buffer={buffer}
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // T(ρ): the same chart again, over the protractors — each one's mean round its centre against the radius.
  const radialChart = wantsRadial
    ? headed(
        ExperimentGraphOption.radialProfile,
        <ProfilePlot
          key="radial"
          kind="radial"
          expId={expId}
          buffer={buffer}
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // Colour against temperature; it renders its own empty states (no visible-light picture, no thermometer).
  const colorChart = wantsColor
    ? headed(
        ExperimentGraphOption.colorTemp,
        <ColorTempPlot
          key="color"
          expId={expId}
          thermometersId={thermometersId}
          currFrameIndex={currFrameIndex}
          visibleFrame={visibleFrame}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // Hue against temperature: the same chart on its other axis — next to the colour chart in the grid, so
  // the two are read against each other.
  const hueChart = wantsHue
    ? headed(
        ExperimentGraphOption.hueTemp,
        <ColorTempPlot
          key="hue"
          axis="hue"
          expId={expId}
          thermometersId={thermometersId}
          currFrameIndex={currFrameIndex}
          visibleFrame={visibleFrame}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;
  // What every instrument reads on the photo on screen, as a table: a photo set's own chart, which has no
  // clock to draw them against. It renders its own empty state.
  const readingsChart = wantsReadings ? (
    <ReadingsTable key="readings" expId={expId} buffer={buffer} alone={alone} frameLabel={frameLabel} />
  ) : null;
  // Mounted whenever N(T) is on; TempHistogram renders its own loading state (undefined buffer) so the slot
  // stays put and the manager row above it is reachable even before the frame's thermal data lands.
  const histogramChart = wantsHistogram
    ? headed(
        ExperimentGraphOption.histogram,
        <TempHistogram
          key="hist"
          expId={expId}
          buffer={buffer}
          thermalData={thermalData}
          alone={alone}
          frameLabel={frameLabel}
        />,
      )
    : null;

  // Show one chart full-panel while it's maximized — but only while it's actually enabled (toggling it
  // off clears the flag in the store; this guards the render in the gap between those two updates).
  const maximized: ReactNode =
    (maximizedChart === ExperimentGraphOption.time && timeChart) ||
    (maximizedChart === ExperimentGraphOption.rate && rateChart) ||
    (maximizedChart === ExperimentGraphOption.spaceX && xChart) ||
    (maximizedChart === ExperimentGraphOption.spaceY && yChart) ||
    (maximizedChart === ExperimentGraphOption.lineProfile && profileChart) ||
    (maximizedChart === ExperimentGraphOption.histogram && histogramChart) ||
    (maximizedChart === ExperimentGraphOption.angleProfile && angleChart) ||
    (maximizedChart === ExperimentGraphOption.radialProfile && radialChart) ||
    (maximizedChart === ExperimentGraphOption.colorTemp && colorChart) ||
    (maximizedChart === ExperimentGraphOption.hueTemp && hueChart) ||
    (maximizedChart === ExperimentGraphOption.sensorLog && readingsChart) ||
    null;

  // Ordered chart slots. Product rule: when both spatial scatters are on, T(x) and T(y) must share a row —
  // so render them as the trailing pair after the other plots and let the 2-column grid land them side by
  // side. With 1 or 3 other plots present the odd-count rule floats a single plot full-width on top while
  // X/Y still pair below; with 0 or 2 others they fill their own row. Otherwise keep the natural
  // T(t),T(x),T(y),T(r),N(T) order (time on top). A wanted plot still loading its data keeps its slot as a
  // placeholder, so the grid's parity doesn't shift while it loads.
  const loadingPlot = (key: string, option: ExperimentGraphOption) =>
    headed(
      option,
      <ChartPlaceholder key={key} expId={expId} option={option} kind="loading">
        loading plot…
      </ChartPlaceholder>,
    );
  const timeSlot = wantsTime ? (timeChart ?? loadingPlot('time', ExperimentGraphOption.time)) : null;
  // (Next to T(t): the two are read against each other.)
  const rateSlot = wantsRate ? (rateChart ?? loadingPlot('rate', ExperimentGraphOption.rate)) : null;
  // Each reading's chart, after the two it is read against.
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);
  const readingSlots = readingCharts.map((chart) =>
    thermalData ? (
      <ChartHeadingOf key={`reading-${chart.key}`} heading={readingHeading(chart, temperatureUnit)}>
        <ReadingPlot
          expId={expId}
          chart={chart}
          thermalData={thermalData}
          currFrameIndex={currFrameIndex}
          updateFrame={updateFrame}
          alone={alone}
        />
      </ChartHeadingOf>
    ) : (
      <div key={`reading-${chart.key}`} className="chart-container chart-loading">
        loading plot…
      </div>
    ),
  );
  const orderedSlots = (
    hasX && hasY
      ? [
          timeSlot,
          rateSlot,
          ...readingSlots,
          readingsChart,
          profileChart,
          angleChart,
          radialChart,
          histogramChart,
          colorChart,
          hueChart,
          xChart,
          yChart,
        ]
      : [
          timeSlot,
          rateSlot,
          ...readingSlots,
          readingsChart,
          xChart,
          yChart,
          profileChart,
          angleChart,
          radialChart,
          histogramChart,
          colorChart,
          hueChart,
        ]
  ).filter(Boolean);
  const slotCount = orderedSlots.length;

  // A reading's chart maximized fills the panel, as the others do (the store holds one or the other).
  const readingMaximizedKey = useCommonStore((state) => state.maximizedReading);
  const readingMaximizedAt = readingCharts.findIndex((chart) => chart.key === readingMaximizedKey);
  let body: ReactNode;
  if (readingMaximizedAt >= 0 && !maximized) {
    body = readingSlots[readingMaximizedAt];
  } else if (maximized) {
    body = maximized;
  } else if (anyChart) {
    // Two-column grid: with an odd count the first plot spans the full width (top) and the rest pair up —
    // so 1 fills the panel, 2 sit side by side, and 3 float one plot on top with two below. orderedSlots
    // above guarantees T(x)/T(y) land as a same-row pair whenever both are shown.
    body = <div className={`chart-grid${slotCount % 2 === 1 ? ' chart-grid-odd' : ''}`}>{orderedSlots}</div>;
  } else {
    body = (
      <div className="chart-hint">
        {anyOnPlayer
          ? 'Your graphs are showing on the player.'
          : thermometersId.length === 0
            ? 'Add a thermometer to the image, then pick a graph above to plot it.'
            : 'Pick a graph above to plot your thermometers.'}
      </div>
    );
  }

  // The colour key maps T1…T7 → thermometer for the colour-coded plots (T(t)/T(x)/T(y)); show it once
  // above the grid whenever one of those is visible (in the grid, or as the maximized chart) and there's
  // at least one thermometer to key. T(r)/N(T) aren't thermometer-coloured, so it's hidden for those.
  const colorKeyRelevant = maximized
    ? (maximizedChart === ExperimentGraphOption.time && timeThermometers) ||
      maximizedChart === ExperimentGraphOption.rate ||
      maximizedChart === ExperimentGraphOption.spaceX ||
      maximizedChart === ExperimentGraphOption.spaceY
    : (wantsTime && timeThermometers) || wantsRate || hasX || hasY;
  // The key names the line sensors' curves too, for every chart showing that draws them — the maximized
  // one, or those in the grid: T(t)'s means of the kinds its Show menu has ticked, T(r)'s thermorulers,
  // T(θ)'s rings, T(ρ)'s thermoprotractors (keyLineCurves). No chart in the panel has a legend of its own.
  // (On the player a chart has no key above it and names its curves itself.)
  const showing = (option: ExperimentGraphOption, wanted: boolean) => (maximized ? maximizedChart === option : wanted);
  const timeShowing = showing(ExperimentGraphOption.time, wantsTime);
  const timeLines = timeShowing && (timeRulers || timeProtractors);
  const keyCurves = keyLineCurves(profileLines, {
    rulers: (timeShowing && timeRulers) || showing(ExperimentGraphOption.lineProfile, wantsProfile),
    rings: (timeShowing && timeProtractors) || showing(ExperimentGraphOption.angleProfile, wantsAngle),
    radial: showing(ExperimentGraphOption.radialProfile, wantsRadial),
    flowMeans: timeShowing,
  });
  const keyThermometers = colorKeyRelevant ? thermometersId : NO_THERMOMETERS;
  // …and the virtual sensors with a curve of their own on T(r) or T(θ), each under its name on the frame.
  // (A reading's own chart names its curves where the pointer is.)
  const keySensors = [
    ...(showing(ExperimentGraphOption.lineProfile, wantsProfile) ? profiledSensors(sensors, 'ruler') : []),
    ...(showing(ExperimentGraphOption.angleProfile, wantsAngle) ? profiledSensors(sensors, 'arc') : []),
  ].map((p) => ({ id: p.sensor.id, name: p.name, color: p.color }));
  const showColorKey = keyThermometers.length > 0 || keyCurves.length > 0 || keySensors.length > 0;

  return (
    <>
      <ChartToggles expId={expId} graphsOptions={graphsOptions} hideTime={hideTime} visible={!!visibleFrame} />
      {showColorKey && (
        <ChartColorKey
          thermometersId={keyThermometers}
          referenceId={referenceId}
          curves={keyCurves}
          curvesWithThermometers={timeLines && timeThermometers}
          sensors={keySensors}
        />
      )}
      {body}
    </>
  );
};

export default ChartManager;
