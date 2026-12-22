// What each chart is called, in one place: its chip in the Charts tab's row says the symbol and a word or
// two (chartToggles.tsx), and the heading over the chart itself says the symbol and what it is in full
// (chartHeading.tsx). (A reading's chart — σ, dT/dx, A … — is named by the reading: utils/readingCharts.ts.)
import { ExperimentGraphOption } from '../../../types';

export interface ChartName {
  /** On its chip: the chart's symbol — "T(t)" — or the word it goes by — "Color". */
  label: string;
  /** On its chip, after that, while the row has room. */
  sub: string;
  /** Over the chart: what it is, in words. None: the chart has a head of its own (the Readings table). */
  title?: string;
  /** `label` is a word the title already says: the heading is the title alone. */
  byWord?: boolean;
}

const NAMES = {
  [ExperimentGraphOption.time]: { label: 'T(t)', sub: 'over time', title: 'Temperature over time' },
  [ExperimentGraphOption.rate]: { label: 'dT/dt', sub: 'rate of change', title: 'Rate of temperature change' },
  [ExperimentGraphOption.spaceX]: { label: 'T(x)', sub: 'across width', title: 'Temperature across the width' },
  [ExperimentGraphOption.spaceY]: { label: 'T(y)', sub: 'across height', title: 'Temperature across the height' },
  [ExperimentGraphOption.lineProfile]: {
    label: 'T(r)',
    sub: 'along a thermoruler',
    title: 'Temperature along a thermoruler',
  },
  [ExperimentGraphOption.angleProfile]: {
    label: 'T(θ)',
    sub: 'along a thermoprotractor',
    title: 'Temperature around a thermoprotractor',
  },
  [ExperimentGraphOption.radialProfile]: {
    label: 'T(ρ)',
    sub: 'out from its center',
    title: 'Temperature out from the center',
  },
  [ExperimentGraphOption.histogram]: { label: 'N(T)', sub: 'distribution', title: 'Temperature distribution' },
  [ExperimentGraphOption.colorTemp]: {
    label: 'Color',
    sub: 'vs temperature',
    title: 'Color against temperature',
    byWord: true,
  },
  [ExperimentGraphOption.hueTemp]: {
    label: 'Hue',
    sub: 'vs temperature',
    title: 'Hue against temperature',
    byWord: true,
  },
  [ExperimentGraphOption.sensorLog]: { label: 'Readings', sub: 'on this photo' },
} satisfies Partial<Record<ExperimentGraphOption, ChartName>>;

/** The charts that have a name: every one the Charts tab has a chip for. */
export type NamedChart = keyof typeof NAMES;

export const chartName = (option: NamedChart): ChartName => NAMES[option];

/** What stands over a chart: its symbol (none where it goes by a word) and what it is. */
export interface ChartHeadingText {
  label?: string;
  title: string;
}

/** The heading of a chart that is a graph option; null of one that has none (and of an overlay's option). */
export function chartHeading(option: ExperimentGraphOption): ChartHeadingText | null {
  const name: ChartName | undefined = (NAMES as Partial<Record<ExperimentGraphOption, ChartName>>)[option];
  if (!name?.title) return null;
  return name.byWord ? { title: name.title } : { label: name.label, title: name.title };
}
