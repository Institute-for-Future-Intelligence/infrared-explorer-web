// How a stored list of charts is read by this version.

import { ChartSettings, ExperimentGraphOption } from '../types';

const asTime = (options: ExperimentGraphOption[]): ExperimentGraphOption[] => {
  const out: ExperimentGraphOption[] = [];
  for (const option of options) {
    const read = option === ExperimentGraphOption.sensorLog ? ExperimentGraphOption.time : option;
    if (!out.includes(read)) out.push(read);
  }
  return out;
};

/**
 * The chart setup of an experiment as it is opened, where that differs from what is stored — `{}` where
 * it does not. Since 2026-12-17 the Sensor log (17) is no chart of its own on anything with a clock: the
 * virtual sensors' rows stand under T(t) (docs/instruments-architecture-plan.md §4.4), so a stored 17 —
 * among the charts turned on, or among those laid over the player — is read as "T(t) on". A set of photos
 * has no T(t): there 17 stays what it was, the table of what the instruments read on the photo on screen.
 * Nothing is rewritten for it — an owner's next change to the charts saves the list as it is then read —
 * and the number is never given to another chart.
 */
export function chartSetupAsRead(
  exp: { graphsOptions?: ExperimentGraphOption[]; chartSettings?: ChartSettings },
  photoSet: boolean,
): { graphsOptions?: ExperimentGraphOption[]; chartSettings?: ChartSettings } {
  if (photoSet) return {};
  const out: { graphsOptions?: ExperimentGraphOption[]; chartSettings?: ChartSettings } = {};
  if (exp.graphsOptions?.includes(ExperimentGraphOption.sensorLog)) out.graphsOptions = asTime(exp.graphsOptions);
  const onPlayer = exp.chartSettings?.onPlayer;
  if (exp.chartSettings && onPlayer?.includes(ExperimentGraphOption.sensorLog))
    out.chartSettings = { ...exp.chartSettings, onPlayer: asTime(onPlayer) };
  return out;
}
