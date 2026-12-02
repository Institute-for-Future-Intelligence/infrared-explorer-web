/**
 * A thermal picture of any size put onto the recording contract's grid — the pure half of the website's
 * own upload (services/thermalImageUpload.ts, which also makes the pictures).
 *
 * Everything that reads a frame on the site reads a 120 × 160 portrait grid of temperatures (data_N.dat:
 * utils/thermalFrame.ts), so a picture from another camera is fitted to it: as large as it goes with its
 * own shape kept, centred. A portrait 3 : 4 picture fills the grid; a landscape one sits across the middle
 * with a band above and below (a 4 : 3 picture takes 120 × 90 cells) — it is NOT turned on its side.
 *
 * The bands have to hold some temperature, the format having no "nothing here": they hold the picture's
 * own mean. Of the values they could take it disturbs the readers least — the frame's coldest and warmest
 * cell (the colour scale's ends, the min / max markers) stay inside the picture, and the frame's mean
 * stays the picture's mean. `rect` says which cells are the picture, for a reader that wants to leave
 * the bands out (the experiment doc keeps it: ExperimentDoc.photoGridRects).
 *
 * Resampling is the capture app's (FlirRecordingWriter.resampleToPortrait): the nearest source cell, so a
 * temperature on the grid is one the camera measured, not an average of several.
 */
import Pako from 'pako';
import { INTSIZE, IR_ARRAY_HEIGHT, IR_ARRAY_WIDTH } from './constants';

/** A block of grid cells: left / top cell, and how many across and down. */
export interface GridRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The warmest temperature a frame file can hold: its cells are 16-bit centi-kelvin (655.35 K). */
export const DAT_MAX_CELSIUS = 0xffff / 100 - 273.15;

/** Where a `width` × `height` picture sits on the grid: as large as fits, its shape kept, centred. */
export function fitToGrid(width: number, height: number): GridRect {
  const scale = Math.min(IR_ARRAY_WIDTH / width, IR_ARRAY_HEIGHT / height);
  const w = Math.max(1, Math.min(IR_ARRAY_WIDTH, Math.round(width * scale)));
  const h = Math.max(1, Math.min(IR_ARRAY_HEIGHT, Math.round(height * scale)));
  return { x: Math.floor((IR_ARRAY_WIDTH - w) / 2), y: Math.floor((IR_ARRAY_HEIGHT - h) / 2), width: w, height: h };
}

export interface GridFrame {
  /** °C for every cell of the 120 × 160 grid, row-major. */
  celsius: Float64Array;
  /** The cells that are the picture. */
  rect: GridRect;
  /** The picture does not fill the grid (the rest holds `fill`). */
  padded: boolean;
  /** Coldest and warmest cell of the picture ON THE GRID (a larger picture's own extremes can fall between cells). */
  min: number;
  max: number;
  /** The picture's mean — what the cells outside `rect` hold. */
  fill: number;
  /** Some cell was warmer than a frame file can hold and was written as DAT_MAX_CELSIUS. */
  clipped: boolean;
}

/**
 * `src` (`width` × `height`, row-major, °C) on the grid. A cell with no temperature (NaN — a dead pixel)
 * takes the picture's mean, as the bands do.
 */
export function resampleToGrid(src: ArrayLike<number>, width: number, height: number): GridFrame {
  if (!(width > 0 && height > 0) || src.length < width * height) throw new Error('The picture has no pixels.');
  const rect = fitToGrid(width, height);
  const celsius = new Float64Array(IR_ARRAY_WIDTH * IR_ARRAY_HEIGHT).fill(NaN);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  let clipped = false;
  for (let gy = 0; gy < rect.height; gy++) {
    const sy = Math.floor((gy * height) / rect.height);
    for (let gx = 0; gx < rect.width; gx++) {
      let c = src[sy * width + Math.floor((gx * width) / rect.width)];
      if (!Number.isFinite(c)) continue;
      if (c > DAT_MAX_CELSIUS) {
        c = DAT_MAX_CELSIUS;
        clipped = true;
      } else if (c < -273.15) {
        c = -273.15;
      }
      celsius[(rect.y + gy) * IR_ARRAY_WIDTH + rect.x + gx] = c;
      sum += c;
      count++;
      if (c < min) min = c;
      if (c > max) max = c;
    }
  }
  if (count === 0) throw new Error('The picture has no temperatures.');
  const fill = sum / count;
  for (let i = 0; i < celsius.length; i++) if (Number.isNaN(celsius[i])) celsius[i] = fill;
  return {
    celsius,
    rect,
    padded: rect.width < IR_ARRAY_WIDTH || rect.height < IR_ARRAY_HEIGHT,
    min,
    max,
    fill,
    clipped,
  };
}

/**
 * A frame's data_N.dat: per cell four bytes, the last two the temperature as big-endian centi-kelvin
 * (round((°C + 273.15) × 100), held to 16 bits), the whole deflated — byte for byte the capture app's
 * FlirRecordingWriter.encodeDatFrame, and what utils/thermalFrame.ts decodes.
 */
export function encodeDatFrame(celsius: ArrayLike<number>): Uint8Array {
  const cells = IR_ARRAY_WIDTH * IR_ARRAY_HEIGHT;
  if (celsius.length !== cells) throw new Error(`expected ${cells} cells, got ${celsius.length}`);
  const raw = new Uint8Array(cells * INTSIZE);
  for (let i = 0; i < cells; i++) {
    let v = Math.round((celsius[i] + 273.15) * 100);
    if (!(v > 0)) v = 0;
    if (v > 0xffff) v = 0xffff;
    raw[i * INTSIZE + 2] = v >> 8;
    raw[i * INTSIZE + 3] = v & 0xff;
  }
  return Pako.deflate(raw);
}
