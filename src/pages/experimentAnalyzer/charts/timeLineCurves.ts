import { ProfileLine } from '../../../types';
import { arcOf, flowOf, lineColor, lineLabel, lineMeanCount, RING_DASH, ringLabel } from '../../../utils/lineProfile';
import { lineReading } from '../../../utils/lineReadings';

// One curve a line sensor gives T(t) (LineChartSettings.rulers / .protractors): the mean along a thermoruler,
// or along one ring of a thermoprotractor, frame by frame (utils/lineProfile lineMeanC — the number T(ρ)'s
// curve has at the ring's radius). Named and coloured as on T(r) / T(θ): the line's name ("R1"), a ring's with its
// radius ("P1 67%"), the line's colour on every ring and a dash of its own on each inner one. Also an entry
// of the key above the grid (keyLineCurves), which names those charts' curves as well.
// A heat flow arrow gives T(t) one too — the mean of its region (its plane's, utils/lineReadings.ts
// readFlow) — while its label shows that mean (its menu's Reading), whatever the Show menu has ticked.
export interface LineCurve {
  line: ProfileLine;
  ring: number;
  // The ring a hover on the curve names, and a hover on which picks the curve out of its protractor's
  // (chartEmphasis curveEmphasized): its own when the protractor has several, else null — the whole line.
  hoverRing: number | null;
  // Its column in the rows.
  key: string;
  name: string;
  color: string;
  dash?: string;
}

/** Whether T(t) draws a heat flow arrow's mean: while its label shows it. */
export const flowMeanOnTime = (line: ProfileLine) => !!flowOf(line) && lineReading(line) === 'mean';

/** Whether T(t) plots this line: a thermoprotractor, or a thermoruler (straight or folded), of a kind its
 * Show menu has ticked — or a heat flow arrow whose label shows its mean. */
export const plottedOnTime = (line: ProfileLine, showRulers: boolean, showProtractors: boolean) =>
  flowOf(line) ? flowMeanOnTime(line) : arcOf(line) ? showProtractors : showRulers;

// A line's curves: one for a thermoruler, one for each ring of a thermoprotractor, one for a heat flow
// arrow (its mean). It keeps the name and the colour of its place among ALL the lines, as on the frame and
// on T(r).
const curvesOf = (line: ProfileLine, index: number): LineCurve[] => {
  const arc = arcOf(line);
  const count = flowOf(line) ? 1 : lineMeanCount(line);
  const name = lineLabel(line, index);
  return Array.from({ length: count }, (_, ring) => ({
    line,
    ring,
    hoverRing: arc && count > 1 ? ring : null,
    key: ring === 0 ? `line_${line.id}` : `line_${line.id}_r${ring}`,
    name: arc && count > 1 ? ringLabel(name, arc, ring) : name,
    color: lineColor(line, index),
    dash: RING_DASH[ring],
  }));
};

/** The curves T(t) draws for the experiment's line sensors, in the lines' order. */
export const timeLineCurves = (
  allLines: readonly ProfileLine[],
  showRulers: boolean,
  showProtractors: boolean,
): LineCurve[] =>
  allLines.flatMap((line, index) => (plottedOnTime(line, showRulers, showProtractors) ? curvesOf(line, index) : []));

/**
 * The line sensors' entries in the key above the Charts grid (chartColorKey), which names every curve the
 * charts showing there draw, once, in the lines' order (user, 2026-12-08: T(r) / T(θ) / T(ρ) in that row
 * too, not a legend inside each plot). `rulers`: a chart plots the thermorulers (T(r), or T(t) with them
 * ticked). `rings`: one plots a thermoprotractor's rings each as a curve (T(θ), or T(t) with them ticked) —
 * an entry a ring, in its dash. `radial`: T(ρ) is showing, which draws one curve for a protractor — an
 * entry for the protractor, unless its rings are named already (they carry its colour). `flowMeans`: T(t)
 * is showing, which draws the mean of a heat flow arrow whose label shows it.
 */
export const keyLineCurves = (
  allLines: readonly ProfileLine[],
  show: { rulers: boolean; rings: boolean; radial: boolean; flowMeans?: boolean },
): LineCurve[] =>
  allLines.flatMap((line, index) => {
    const arc = arcOf(line);
    if (flowOf(line)) return show.flowMeans && flowMeanOnTime(line) ? curvesOf(line, index) : [];
    if (arc ? show.rings : show.rulers) return curvesOf(line, index);
    if (arc && show.radial)
      return [
        {
          line,
          ring: 0,
          hoverRing: null,
          key: `line_${line.id}`,
          name: lineLabel(line, index),
          color: lineColor(line, index),
        },
      ];
    return [];
  });
