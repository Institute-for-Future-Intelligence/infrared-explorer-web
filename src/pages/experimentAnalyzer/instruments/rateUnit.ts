// The time unit a reading counted per unit of time is written per: a second, a minute or an hour. Those
// readings are a thermometer's dT/dt and — since 2026-12-22 — a speed: a front's, an edge's, a tracked
// spot's v (isPerTime).
//
// A slow experiment's rates are thousandths of a degree a second, and read as nothing; per minute or per
// hour they are numbers (user, 2026-12-20) — and melting ice's edge moves at 0.002 cm/s, which is 0.14 cm
// a minute (user, 2026-12-22: "把单位改成可以选择的"). One pick for a recording, because a recording has one
// pace: every label, every Reading menu and every chart of such a reading write by it. It is kept with the
// recording's chart setup (ChartSettings.ratePer; absent = per second), so the owner's pick is what a
// visitor reads. The arithmetic is untouched: the core reads per second (measure/core/virtualSensors.ts),
// and the number is multiplied where it is written. (Not multiplied: what the AI is told, and T(t)'s CSV,
// whose columns say their own unit.)

import useCommonStore from '../../../stores/common';
import { formatSensorValue, sensorDecimals, shownValue } from '../../../measure/core/virtualSensors';
import type { Quantity, SensorCalibration, SensorChannel } from '../../../measure/core/virtualSensors';

export type RatePer = 's' | 'min' | 'h';
export const RATE_PERS: { per: RatePer; name: string; seconds: number }[] = [
  { per: 's', name: 'Per second', seconds: 1 },
  { per: 'min', name: 'Per minute', seconds: 60 },
  { per: 'h', name: 'Per hour', seconds: 3600 },
];

const known = (v: unknown): RatePer => (v === 'min' || v === 'h' ? v : 's');

/** The unit a recording's rates are written per, as the store has it now. */
export const ratePerOf = (expId: string): RatePer =>
  known(useCommonStore.getState().experimentMap.get(expId)?.chartSettings?.ratePer);

/** The same, followed. */
export const useRatePer = (expId: string): RatePer =>
  useCommonStore((state) => known(state.experimentMap.get(expId)?.chartSettings?.ratePer));

/** Seconds in the unit: what a per-second rate is multiplied by. */
export const rateFactor = (per: RatePer) => RATE_PERS.find((p) => p.per === per)?.seconds ?? 1;

/** "°C/s" as "°C/min", "cm/s" as "cm/h". */
export const rateUnitText = (perSecondUnit: string, per: RatePer) => perSecondUnit.replace(/\/s$/, `/${per}`);

/** Whether a quantity is counted per unit of time, and so written by the recording's time unit. */
export const isPerTime = (quantity: Quantity): boolean => quantity === 'rate' || quantity === 'speed';

/**
 * How a quantity is written on a chart's axis: its unit — by the recording's time unit where it is counted
 * per time — and what a value in the unit the core shows it in (per second) is multiplied by.
 */
export function shownPer(
  quantity: Quantity,
  cal: SensorCalibration,
  fahrenheit: boolean,
  per: RatePer,
): { unit: string; factor: number } {
  const unit = shownValue(quantity, 0, cal, fahrenheit).unit;
  return isPerTime(quantity) ? { unit: rateUnitText(unit, per), factor: rateFactor(per) } : { unit, factor: 1 };
}

/** A per-second reading (as the core reads it) written per the picked unit: "-0.12 °C/min", "+0.143 cm/min". */
export function formatRate(
  channel: Pick<SensorChannel, 'quantity' | 'signed'>,
  value: number,
  cal: SensorCalibration,
  fahrenheit: boolean,
  per: RatePer,
): string {
  if (per === 's' || !Number.isFinite(value)) return formatSensorValue(channel, value, cal, fahrenheit);
  const shown = shownValue(channel.quantity, value, cal, fahrenheit);
  const v = shown.value * rateFactor(per);
  const text = v.toFixed(sensorDecimals(channel.quantity, v));
  const sign = channel.signed && v > 0 && Number(text) !== 0 ? '+' : '';
  return `${sign}${text} ${rateUnitText(shown.unit, per)}`;
}

/** Any reading written out: one counted per time by the picked unit, every other as the core writes it. */
export const formatReading = (
  channel: Pick<SensorChannel, 'quantity' | 'signed'>,
  value: number,
  cal: SensorCalibration,
  fahrenheit: boolean,
  per: RatePer,
): string =>
  isPerTime(channel.quantity)
    ? formatRate(channel, value, cal, fahrenheit, per)
    : formatSensorValue(channel, value, cal, fahrenheit);
