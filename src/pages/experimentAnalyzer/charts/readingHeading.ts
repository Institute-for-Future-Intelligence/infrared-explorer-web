// What a reading's chart is headed with (chartHeading.tsx draws it).
import { TemperatureUnit } from '../../../types';
import type { ReadingChart } from '../../../utils/readingCharts';
import { setTemperature, shownTemperature } from '../sensors/sensorReadings';
import type { ChartHeadingText } from './chartNames';

/**
 * A reading's chart, by what it draws: its symbol and its reading's name — with the temperature in it where
 * the reading is of a set one and every sensor on the chart is set to the same (user, 2026-12-21: "表头应该
 * 显示真实温度" — "Area past the temperature" did not say which): "Area colder than 5 °C", "Position of the
 * 25 °C front from A". Sensors set to different temperatures share the reading's own name.
 */
export function readingHeading(chart: ReadingChart, unit: TemperatureUnit): ChartHeadingText {
  const plain = { label: chart.label, title: chart.name };
  const sets = chart.members.map((m) => (m.source.of === 'sensor' ? setTemperature(m.source.sensor) : null));
  const first = sets[0];
  if (!first || !sets.every((s) => s && s.celsius === first.celsius && s.side === first.side)) return plain;
  const at = shownTemperature(first.celsius, unit);
  if (first.side === '=') return { ...plain, title: chart.name.replace(/the front/, `the ${at} front`) };
  const than = `${first.side === '<' ? 'colder' : 'hotter'} than ${at}`;
  return { ...plain, title: chart.name.replace(/past the temperature/, than) };
}
