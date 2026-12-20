// What any instrument reads on ONE frame, as lines of a table: a thermometer its temperature (and, over a
// measuring area, how uneven the area is, its hottest and coldest points, its median and the range of its
// middle 90%), a thermoruler the mean along it and — straight — its slope, a thermoprotractor the mean
// round each of its rings and where its arc is hottest and coldest, a heat flow arrow its drop, gradient,
// direction and mean (and, on a material, the heat it conducts), a virtual sensor every reading one frame
// can give. The arithmetic is each store's own (utils/temperatureReader, utils/lineProfile,
// utils/lineReadings, measure/core/virtualSensors); this only puts the three side by side, for the
// Readings table of a set of photos (readingsTable.tsx).

import { arcOf, flowOf, lineMeanC, lineMeanCount, ringLabel } from '../../../utils/lineProfile';
import { conductivityOf, lineReadingChannels, lineValues } from '../../../utils/lineReadings';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { DecodedFrame } from '../../../utils/thermalFrame';
import { SensorCalibration, SensorChannel, readSensor, sensorChannels } from '../../../measure/core/virtualSensors';
import { Instrument } from './instruments';
import { TEMPERATURE, thermometerSensor } from './thermometerReadings';

/** One reading of one instrument on the frame. */
export interface ReadingLine {
  instrument: Instrument;
  /** What is read: its symbol, its name and the quantity it is, which says how it is written. */
  channel: SensorChannel;
  /** In the core's units (°C, px, …) — NaN where the frame gives none. */
  value: number;
}

const number = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

/**
 * An instrument's readings on a frame. `buffer` is the frame as it was fetched (a thermometer is read from
 * it), `frame` the same decoded (null while it is not there: every value is then NaN, and the lines still
 * say what would be read). A reading that needs a clock — a rate, a speed, an energy — is left out: one
 * frame has none.
 */
export function readInstrument(
  instrument: Instrument,
  buffer: ArrayBufferLike | undefined | null,
  frame: DecodedFrame | null,
  cal: SensorCalibration,
): ReadingLine[] {
  const line = (channel: SensorChannel, value: number): ReadingLine => ({ instrument, channel, value });
  if (instrument.store === 'thermometers') {
    let value = NaN;
    if (buffer && frame) {
      try {
        value = number(getThermometerValue(buffer, instrument.source));
      } catch {
        value = NaN;
      }
    }
    // Its temperature as its label has it; what else one frame gives of it — over a measuring area, σ,
    // Tmax, Tmin, T₅₀ and ΔT₉₀ — by the sensors' arithmetic, the thermometer read as a sensor.
    const sensor = thermometerSensor(instrument.source, instrument.place);
    const more = frame ? readSensor(sensor, frame, cal).values : {};
    return sensorChannels(sensor)
      .filter((channel) => !channel.time)
      .map((channel) => line(channel, channel.key === TEMPERATURE ? value : number(more[channel.key])));
  }
  const channels = instrument.spec.channels;
  if (instrument.store === 'profileLines') {
    const source = instrument.source;
    // What a line reads beyond its profile (utils/lineReadings.ts): NaN for all of it without a frame.
    const values = lineValues(source, frame, cal);
    if (flowOf(source)) {
      // (The direction is one on the picture: the frame's own proportions stand for the screen's. Its q
      // only once it is said what it lies on: until then it is not a reading the arrow takes.)
      return channels
        .filter((channel) => channel.key !== 'q' || conductivityOf(source) != null)
        .map((channel) => line(channel, number(values[channel.key])));
    }
    // A thermoruler's mean; a thermoprotractor's, ring by ring ("T̄ 67%").
    const arc = arcOf(source);
    const count = lineMeanCount(source);
    const means = Array.from({ length: count }, (_, ring) => {
      const channel =
        arc && count > 1
          ? { ...channels[0], label: `${channels[0].label}${ringLabel('', arc, ring)}`, key: `mean_r${ring}` }
          : channels[0];
      return line(channel, frame ? number(lineMeanC(frame.temps, frame.width, frame.height, source, ring)) : NaN);
    });
    // …then a straight thermoruler's slope, or where a thermoprotractor's arc is hottest and coldest.
    const more = lineReadingChannels(source)
      .slice(1)
      .map((channel) => line(channel, number(values[channel.key])));
    return [...means, ...more];
  }
  const sensor = instrument.source;
  const values = frame ? readSensor(sensor, frame, cal).values : {};
  return sensorChannels(sensor)
    .filter((channel) => !channel.time)
    .map((channel) => line(channel, number(values[channel.key])));
}
