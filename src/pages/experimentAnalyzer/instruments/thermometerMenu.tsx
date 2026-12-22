// A thermometer's "Reading": which of what it reads its label shows.
//
// Five entries (user, 2026-12-20: "并成 5 项"): its temperature; over a measuring area how uneven the area is
// (σ), its coldest and hottest as one — Tmin–Tmax — and its distribution — the median and the range of the
// middle 90% as one; and how fast its temperature changes (dT/dt). Each with what it is on the frame on
// screen, so this is also where all of them are seen at once. The thermometer is read as a sensor
// (thermometerReadings.ts), and the pick is kept on the thermometer.

import useCommonStore from '../../../stores/common';
import { Thermometer } from '../../../types';
import { MENU_ICONS } from '../../../components/menuIcons';
import { formatSensorValue, primaryChannel, sensorChannels } from '../../../measure/core/virtualSensors';
import { calibrationOf, frameOf, isFahrenheit, liveReading, noClock as hasNoClock } from '../sensors/sensorReadings';
import { sensorsOf } from '../sensors/sensorStore';
import { MenuItem, radioSubmenu } from './instrumentMenu';
import {
  FrameOnScreen,
  RATE,
  TEMPERATURE,
  ThermometerPick,
  distributionText,
  pickOf,
  pickThermometerReading,
  rangeText,
  thermometerSensor,
} from './thermometerReadings';
import { RATE_PERS, RatePer, formatRate, ratePerOf, rateUnitText } from './rateUnit';

/**
 * "Time Unit": what the recording's dT/dt is written per — on every thermometer's label and on the dT/dt
 * chart. Offered while this thermometer's label shows dT/dt. One pick for the recording, kept with its
 * chart setup (rateUnit.ts).
 */
export function thermometerRateUnitItem(t: Thermometer, place: number, expId: string): MenuItem | null {
  if (primaryChannel(thermometerSensor(t, place))?.key !== RATE) return null;
  const degree = isFahrenheit(useCommonStore.getState().temperatureUnit) ? '°F/s' : '°C/s';
  return radioSubmenu<RatePer>({
    key: 'rate-unit',
    label: 'Time Unit',
    icon: MENU_ICONS.reading,
    value: ratePerOf(expId),
    options: RATE_PERS.map(({ per, name }) => ({ value: per, label: name, note: rateUnitText(degree, per) })),
    onPick: (per) => useCommonStore.getState().setRatePer(expId, per),
  });
}

// The entries, in the menu's order, each under the reading it is kept as.
const READING_ENTRIES: ThermometerPick[] = [TEMPERATURE, 'sd', 'max', RATE, 'median'];

/**
 * The Reading submenu of a thermometer — `place` its place among the recording's thermometers, `on` the
 * frame on screen. Null where there is nothing to pick: a thermometer at a point on a picture without a
 * clock reads its temperature and nothing else.
 */
export function thermometerReadingItem(t: Thermometer, place: number, on: FrameOnScreen): MenuItem | null {
  const sensor = thermometerSensor(t, place);
  // (A recording whose sampled frames are not loaded yet has a clock: picking dT/dt is what loads them.)
  const noClock = hasNoClock(on.still, on.thermalData);
  const channels = sensorChannels(sensor);
  const entries = READING_ENTRIES.flatMap((key) => {
    const channel = channels.find((c) => c.key === key);
    return channel ? [channel] : [];
  });
  if (entries.filter((c) => !(c.time && noClock)).length < 2) return null;
  const unit = useCommonStore.getState().temperatureUnit;
  const fahrenheit = isFahrenheit(unit);
  const cal = calibrationOf(sensorsOf(on.expId));
  const values = liveReading(sensor, frameOf(on.buffer), cal, on.thermalData, on.currFrameIndex).values;
  return radioSubmenu<string>({
    key: 'reading',
    label: 'Reading',
    icon: MENU_ICONS.reading,
    value: pickOf(primaryChannel(sensor)?.key),
    options: entries.map((channel) => {
      const waits = !!channel.time && noClock;
      const range = channel.key === 'max';
      const distribution = channel.key === 'median';
      return {
        value: channel.key,
        label: range ? (
          <>
            <b>Tmin–Tmax</b> Coldest and hottest temperature
          </>
        ) : distribution ? (
          <>
            <b>T₅₀ · ΔT₉₀</b> Distribution: the median, and the range of the middle 90%
          </>
        ) : (
          <>
            {/* (Its temperature by the name it has here: of a point, or the mean of an area.) */}
            <b>{channel.label}</b>{' '}
            {channel.key === TEMPERATURE ? (sensor.areaA ? 'Mean temperature' : 'Temperature') : channel.name}
          </>
        ),
        note: waits
          ? '—'
          : range
            ? rangeText(sensor, values, cal, fahrenheit)
            : distribution
              ? distributionText(sensor, values, cal, fahrenheit, false)
              : channel.key === RATE
                ? formatRate(channel, values[channel.key], cal, fahrenheit, ratePerOf(on.expId))
                : formatSensorValue(channel, values[channel.key], cal, fahrenheit),
        disabled: waits,
        title: waits
          ? `${channel.name}: needs a recording`
          : channel.key === TEMPERATURE
            ? 'Show the temperature on the label'
            : range
              ? 'Show the coldest and the hottest on the label and on the picture, and draw both on T(t)'
              : distribution
                ? 'Show both on the label, open N(T) on this area, and draw the median on T(t)'
                : 'Show this reading on the label',
      };
    }),
    onPick: (key) => pickThermometerReading(t, place, key, on.expId),
  });
}
