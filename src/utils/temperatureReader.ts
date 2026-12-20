/*
 * @Copyright 2021. Institute for Future Intelligence, Inc.
 */

import { MeasuringAreaType, TemperatureUnit, Thermometer } from '../types';
import { INTSIZE, IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from './constants';
import { celsiusToFahrenheit, kelvinToCelsius } from './helpers';
import { getDecodedFrame } from './thermalFrame';
import { regionAverageCelsius } from '../measure/core/regionSample';

// These readers are thin shells over getDecodedFrame (utils/thermalFrame.ts): the frame is inflated and
// walked ONCE and cached, so reading many probes off one frame — or a probe and the isotherm grid off the
// same frame — costs a single decode. Probe values read the frame's `raw` centi-Kelvin plane, so the
// Celsius output is bit-for-bit identical to the previous per-pixel DataView reads.

const toDisplay = (celsius: number, unit: TemperatureUnit) =>
  Number((unit === TemperatureUnit.fahrenheit ? celsiusToFahrenheit(celsius) : celsius).toFixed(2));

// Point read from a decoded frame's raw plane. Coordinates map through the fixed sensor grid
// (IR_ARRAY_WIDTH/HEIGHT), regardless of the frame's own resolution. x,y are clamped into the last valid
// column/row before indexing, so a probe on the bottom/right edge (x=1 or y=1 — reachable via right-click
// placement's inclusive clamp or the AI add_thermometer tool) reads the edge pixel instead of an
// out-of-range index → 0 centi-K → a spurious -273.15 label. (1 - 1/W → floor = last col; 1 - 1/H → last row.)
const rawPointCelsius = (raw: Uint16Array, x: number, y: number) => {
  const cx = Math.min(1 - 1 / IR_ARRAY_WIDTH, Math.max(0, x));
  const cy = Math.min(1 - 1 / IR_ARRAY_HEIGHT, Math.max(0, y));
  const idx = Math.floor(cy * IR_ARRAY_HEIGHT) * IR_ARRAY_WIDTH + Math.floor(cx * IR_ARRAY_WIDTH);
  return kelvinToCelsius((raw[idx] ?? 0) / 100);
};

// The mean over a measuring area (a rectangle or an ellipse centred on x,y): every pixel whose centre is
// in it, as the app's thermometer takes them (measure/core/regionSample.ts — the same cells, so the app
// and this page read the same thermometer the same, and so does everything else a thermometer reads over
// its area: virtualSensors.ts readThermometer). Until 2026-12-18 this was a 7 × 7 grid of sample points
// across the area, whatever its size. A pixel with no reading (a frame cut short) is left out; an area
// with none at all reads the pixel under its centre, never -273.15.
const rawAreaAverageCelsius = (
  raw: Uint16Array,
  x: number,
  y: number,
  width: number,
  height: number,
  shape: MeasuringAreaType,
) => {
  const mean = regionAverageCelsius(
    x,
    y,
    { kind: shape === MeasuringAreaType.Ellipse ? 'ellipse' : 'rect', w: width, h: height },
    (px, py) => {
      const celsius = kelvinToCelsius(raw[py * IR_ARRAY_WIDTH + px] / 100);
      return celsius > -273 ? celsius : NaN;
    },
    IR_ARRAY_WIDTH,
    IR_ARRAY_HEIGHT,
  );
  return Number.isFinite(mean) ? mean : rawPointCelsius(raw, x, y);
};

export const getTemperatureAtPosition = (
  arryBuffer: ArrayBufferLike,
  x: number,
  y: number,
  unit: TemperatureUnit = TemperatureUnit.celsius,
) => toDisplay(rawPointCelsius(getDecodedFrame(arryBuffer).raw, x, y), unit);

/** Average temperature over a measuring area (rectangle or ellipse) centred on (x,y). */
export const getAreaAverageTemperature = (
  arryBuffer: ArrayBufferLike,
  x: number,
  y: number,
  width: number,
  height: number,
  shape: MeasuringAreaType,
  unit: TemperatureUnit = TemperatureUnit.celsius,
) => toDisplay(rawAreaAverageCelsius(getDecodedFrame(arryBuffer).raw, x, y, width, height, shape), unit);

/** Read a thermometer's value: a single point, or the average over its measuring area. Celsius. */
export const getThermometerValue = (
  arryBuffer: ArrayBufferLike,
  thermometer: Pick<Thermometer, 'x' | 'y' | 'measuringAreaType' | 'measuringAreaWidth' | 'measuringAreaHeight'>,
) => {
  const { x, y, measuringAreaType, measuringAreaWidth = 0.15, measuringAreaHeight = 0.15 } = thermometer;
  const { raw } = getDecodedFrame(arryBuffer);
  if (measuringAreaType === MeasuringAreaType.Rectangle || measuringAreaType === MeasuringAreaType.Ellipse) {
    return toDisplay(
      rawAreaAverageCelsius(raw, x, y, measuringAreaWidth, measuringAreaHeight, measuringAreaType),
      TemperatureUnit.celsius,
    );
  }
  return toDisplay(rawPointCelsius(raw, x, y), TemperatureUnit.celsius);
};

// Reads consecutive big-endian uint16s (at offset +2 of each 4-byte record) out of an ALREADY-inflated
// buffer. Retained only for the .vir header read in virReader.ts; frame pixels now decode via thermalFrame.
export const readArrayBufferSegment = (arrBuf: ArrayBufferLike, begin: number, length: number) => {
  const intArrView = new DataView(arrBuf.slice(begin * INTSIZE, (begin + length) * INTSIZE));
  const intArr = [];
  for (let i = 0; i < length; i++) {
    try {
      intArr.push(intArrView.getUint16(i * INTSIZE + 2, false));
    } catch (error) {
      // ignore the out of bound errors
    }
  }
  return intArr;
};
