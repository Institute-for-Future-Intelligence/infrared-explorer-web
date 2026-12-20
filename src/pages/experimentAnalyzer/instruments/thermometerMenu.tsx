// A thermometer's "Reading": which of what it reads its label shows.
//
// Its temperature — or how fast that changes (dT/dt), and over a measuring area how uneven the area is
// (σ) and its hottest and coldest points. The same submenu a sensor has (sensors/sensorMenu.tsx), over the
// thermometer read as a sensor (thermometerReadings.ts): each reading with what it is on the frame on
// screen, so this is also where all of them are seen at once.

import useCommonStore from '../../../stores/common';
import { Thermometer } from '../../../types';
import { MENU_ICONS } from '../../../components/menuIcons';
import { formatSensorValue, primaryChannel, sensorChannels } from '../../../measure/core/virtualSensors';
import { calibrationOf, frameOf, isFahrenheit, liveReading } from '../sensors/sensorReadings';
import { sensorsOf } from '../sensors/sensorStore';
import { MenuItem, radioSubmenu } from './instrumentMenu';
import { FrameOnScreen, RATE, TEMPERATURE, pickThermometerReading, thermometerSensor } from './thermometerReadings';

/**
 * The Reading submenu of a thermometer — `place` its place among the recording's thermometers, `on` the
 * frame on screen. Null where there is nothing to pick: a thermometer at a point on a picture without a
 * clock reads its temperature and nothing else.
 */
export function thermometerReadingItem(t: Thermometer, place: number, on: FrameOnScreen): MenuItem | null {
  const sensor = thermometerSensor(t, place);
  const noClock = !on.thermalData || on.thermalData.arrayBuffer.length < 3;
  const channels = sensorChannels(sensor);
  if (channels.filter((c) => !(c.time && noClock)).length < 2) return null;
  const unit = useCommonStore.getState().temperatureUnit;
  const cal = calibrationOf(sensorsOf(on.expId));
  const values = liveReading(sensor, frameOf(on.buffer), cal, on.thermalData, on.currFrameIndex).values;
  return radioSubmenu<string>({
    key: 'reading',
    label: 'Reading',
    icon: MENU_ICONS.reading,
    value: primaryChannel(sensor)?.key ?? TEMPERATURE,
    options: channels.map((channel) => {
      const waits = channel.time && noClock;
      return {
        value: channel.key,
        label: (
          <>
            {/* (Its temperature by the name it has here: of a point, or the mean of an area.) */}
            <b>{channel.label}</b>{' '}
            {channel.key === TEMPERATURE ? (sensor.areaA ? 'Mean temperature' : 'Temperature') : channel.name}
          </>
        ),
        note: waits ? '—' : formatSensorValue(channel, values[channel.key], cal, isFahrenheit(unit)),
        disabled: waits,
        title: waits
          ? `${channel.name}: needs a recording`
          : channel.key === TEMPERATURE
            ? 'Show the temperature on the label'
            : noClock
              ? 'Show this reading on the label'
              : channel.key === RATE
                ? 'Show this reading on the label, and open the dT/dt chart'
                : 'Show this reading on the label, and draw it under the time chart',
      };
    }),
    onPick: (key) => pickThermometerReading(t, place, key),
  });
}
