// The time unit a thermometer's dT/dt is written per: a second, a minute or an hour.
//
// A slow experiment's rates are thousandths of a degree a second, and read as nothing; per minute or per
// hour they are numbers (user, 2026-12-20). One pick for a recording — every thermometer's label, its
// Reading menu and the dT/dt chart write by it — kept with its chart setup (ChartSettings.ratePer; absent
// = per second), so the owner's pick is what a visitor reads. The arithmetic is untouched: the core reads
// per second (measure/core/virtualSensors.ts), and the number is multiplied where it is written.

import useCommonStore from '../../../stores/common';
import { formatSensorValue, sensorDecimals, shownValue } from '../../../measure/core/virtualSensors';
import type { SensorCalibration, SensorChannel } from '../../../measure/core/virtualSensors';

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

/** "°C/s" as "°C/min". */
export const rateUnitText = (perSecondUnit: string, per: RatePer) => perSecondUnit.replace(/\/s$/, `/${per}`);

/** A per-second rate (as the core reads it) written per the picked unit: "-0.12 °C/min". */
export function formatRate(
  channel: Pick<SensorChannel, 'quantity' | 'signed'>,
  value: number,
  cal: SensorCalibration,
  fahrenheit: boolean,
  per: RatePer,
): string {
  if (per === 's' || !Number.isFinite(value)) return formatSensorValue(channel, value, cal, fahrenheit);
  const shown = shownValue('rate', value, cal, fahrenheit);
  const v = shown.value * rateFactor(per);
  const text = v.toFixed(sensorDecimals('rate', v));
  const sign = v > 0 && Number(text) !== 0 ? '+' : '';
  return `${sign}${text} ${rateUnitText(shown.unit, per)}`;
}
