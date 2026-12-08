/*
 * Synthesized Blended view — the pure half: the recipe, its numbers, the
 * shader sources, and the recipe over plain pixels. No React Native import:
 * the website runs this file as it is (its src/utils/msxCore/ copy, brought
 * over by `npm run sync:lab-core` there), so a frame blended on the phone and
 * one blended on the website are the same arithmetic. The Skia half is
 * msxSynth.ts.
 *
 * A recording does not store FLIR's MSX render; the player recreates it from
 * the two frames it does keep: the infrared picture (data_N.png, or the
 * frame's temperatures painted) and the visible-light frame (vis_N.jpg), which
 * the recorder renders through the SDK's fusion with ONE transform, so they
 * are pixel-aligned (FlirCameraController renderFramePair).
 *
 * MSX's idea: the visible frame's fine detail laid over the thermal picture,
 * as relief lines — bright on the light side of an edge, dark on the other.
 *
 * THE RECIPE (2026-12-07; what it replaced, and why, is under "Before").
 * Every line is drawn at about the same strength and width whatever the
 * contrast of the edge under it, and how faint an edge may be and still be
 * drawn follows the frame's own noise. Per pixel p of a w×h frame:
 *
 *   L        luminance of the visible frame (Rec. 601), 0..1
 *   b(p)   = centre(p) − wide(p)                 the DETAIL: a band-pass
 *              centre: L under a 3×3 binomial, taps `inner` px apart
 *              wide:   L under a 5×5 binomial, taps `spacing` px apart
 *   e(p)     the ENVELOPE: how much detail there is around p — |b| averaged
 *            over some 30 px. Read from the frame's GUIDE (below), bilinear.
 *   n      = b / (e + floor)                     detail against its surroundings
 *   d      = sign(n) · max(|n| − threshold, 0)   a soft gate
 *   out    = clamp(ir + clamp(strength · d, ±MSX_LIMIT))   on every channel
 *
 * Dividing by the envelope is what the old recipes lacked. On an edge b is
 * the largest thing around, so n is about the same number for a faint edge
 * and a hard one: both draw. Beside a hard edge b falls off while e is still
 * large, so the line ends where the edge does — it does not spread into a bar
 * as a clipped gain does. Over busy texture (cork, a keyboard) e is large
 * everywhere and only what stands out of the texture is drawn.
 *
 * `floor` is what keeps "nothing divided by nothing" from being a line. It is
 * the frame's own: MSX_FLOOR_GAIN × the median of the guide — in a frame that
 * is mostly plain surfaces that median is the level of the camera's noise and
 * the JPEG's grain, which a dark frame has several times more of than a
 * well-lit one. So a clean frame draws its faint edges and a noisy one does
 * not draw its grain; a fixed number could do one or the other.
 *
 * THE GUIDE: the envelope on a grid of cells, `cell` px a side. A cell's value
 * is the mean of |b| at 9 sites in it (`spacing` apart), then the grid is
 * smoothed with a 5×5 binomial. It is small (a 1080×1440 frame has 180×240
 * cells), which is the point: on the phone it is made once per frame in two
 * small offscreen passes and read back, the frame's floor is read off it, and
 * the picture itself stays ONE pass over the frame wherever it is drawn.
 *
 * The sizes follow the frame: `spacing` = the short side / 540, rounded (2 px
 * on the recorder's 1080×1440, 1 px on a 480-wide frame); `inner` = half of
 * it, rounded down (so on a small frame the centre is the pixel itself);
 * `cell` = 3 × spacing.
 *
 * The numbers were set on real frames (docs/DECISIONS.md, "Blended lines
 * follow the picture", has the table): two petri dishes on white paper from
 * two cameras, a blank sheet, a laptop on a dark desk shot twice (once with
 * the screen blown out), a cork mat. Against the website's recipe of
 * 2026-10-28: the dishes' faint rims draw stronger and whole, the laptop's
 * lines are half as wide and cover half as much of the picture, the cork's
 * grain no longer covers a fifth of the frame, and the blank sheet stays
 * blank.
 *
 * BEFORE. The first recipe (2026-10-08) took a 5×5 ring of ADJACENT pixels at
 * a fixed gain and threshold. The frames turned out to be 1080×1440 with a
 * 640×480 picture stretched over them, where neighbours hardly differ: on a
 * low-contrast scene it changed no pixel at all and Blended looked like
 * Infrared (2026-12-07, a one-hour time-lapse of a petri dish: 0, 7 and 51
 * pixels of 1.5 million in three frames). The website had met that on
 * 2026-10-28 and spaced the ring's taps; that drew the lines, but still at a
 * fixed gain — faint on a pale scene, burnt into bars on a hard one.
 */

export interface MsxParams {
  /** Gain on the gated detail (the line's strength). */
  strength: number;
  /** Dead band on the normalized detail `n` (see the header). */
  threshold: number;
}

/** Set on real frames (see the header). */
export const DEFAULT_MSX_PARAMS: MsxParams = {strength: 0.6, threshold: 0.4};

export const MSX_STRENGTH_RANGE: readonly [number, number] = [0, 2];
export const MSX_THRESHOLD_RANGE: readonly [number, number] = [0, 1.5];

/** The most a line may add to or take from the infrared picture (0..1). */
export const MSX_LIMIT = 0.5;

/** The floor is this many times the median of the frame's guide… */
export const MSX_FLOOR_GAIN = 10;
/** …but never under this (a frame with no noise at all — a drawing, a screenshot)… */
export const MSX_FLOOR_MIN = 0.006;
/** …nor over this (a frame that is texture from edge to edge). */
export const MSX_FLOOR_MAX = 0.06;
/** The floor used with no guide (msxSynth.ts, where the guide's passes cannot be trusted). */
export const MSX_FALLBACK_FLOOR = 0.02;

/** The largest envelope a guide's byte can say; more reads as this. */
export const MSX_GUIDE_MAX = 0.25;

/** Rec. 601 luma weights, as the shaders use them. */
export const LUMA = [0.299, 0.587, 0.114] as const;

// ---------------------------------------------------------------- sizes

export interface MsxGeometry {
  /** Px between the wide ring's taps, and between a cell's sites. */
  spacing: number;
  /** Px between the centre's taps (0: the centre is the pixel itself). */
  inner: number;
  /** A guide cell's side, px. */
  cell: number;
  guideWidth: number;
  guideHeight: number;
}

/** The recipe's sizes for a w×h frame. */
export function msxGeometry(w: number, h: number): MsxGeometry {
  const spacing = Math.max(1, Math.round(Math.min(w, h) / 540));
  const cell = 3 * spacing;
  return {
    spacing,
    inner: Math.floor(spacing / 2),
    cell,
    guideWidth: Math.max(1, Math.ceil(w / cell)),
    guideHeight: Math.max(1, Math.ceil(h / cell)),
  };
}

// ---------------------------------------------------------------- the shaders

/** The 1-4-6-4-1 weight of tap `i` (−2..2), and the detail `b` at a point. Children: `vis`. */
const DETAIL_SKSL = `
uniform shader vis;
uniform float spacing;
uniform float inner;

float bw(int i) {
  int a = i < 0 ? -i : i;
  return a == 0 ? 6.0 : (a == 1 ? 4.0 : 1.0);
}

float lum(float2 p) {
  float3 c = float3(vis.eval(p).rgb);
  return dot(c, float3(0.299, 0.587, 0.114));
}

float detail(float2 p) {
  float centre = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      float wgt = (i == 0 ? 2.0 : 1.0) * (j == 0 ? 2.0 : 1.0);
      centre += wgt * lum(p + float2(float(i), float(j)) * inner);
    }
  }
  float wide = 0.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      wide += bw(i) * bw(j) * lum(p + float2(float(i), float(j)) * spacing);
    }
  }
  return centre / 16.0 - wide / 256.0;
}
`;

/**
 * An envelope as a byte and back: the square root of its share of
 * MSX_GUIDE_MAX, the same in all three channels. The root gives the small
 * values — where the floor is read — most of the byte's steps. GREY because a
 * canvas with a colour space of its own converts every texture a shader reads
 * (thermalRender.ts STAGE_COLOR_SPACE has the story): a grey comes through
 * such a conversion as itself, which bytes that differ by channel do not.
 */
const GUIDE_CODE_SKSL = `
half4 enc(float e) {
  float v = sqrt(clamp(e / ${MSX_GUIDE_MAX}, 0.0, 1.0));
  return half4(half3(half(v)), 1.0);
}

float dec(half4 t) {
  float v = floor(float(t.g) * 255.0 + 0.5) / 255.0;
  return v * v * ${MSX_GUIDE_MAX};
}
`;

/**
 * The guide's first pass, drawn guideWidth×guideHeight: a pixel is a cell,
 * its value the mean of |b| at the cell's 9 sites. Child: `vis`, in the
 * frame's px. Uniforms in declared order: spacing, inner, cell, size (w, h).
 */
export const MSX_CELLS_SKSL = `${DETAIL_SKSL}
uniform float cell;
uniform float2 size;
${GUIDE_CODE_SKSL}
half4 main(float2 xy) {
  float2 first = floor(xy) * cell + inner;
  float sum = 0.0;
  for (int l = 0; l < 3; l++) {
    for (int k = 0; k < 3; k++) {
      float2 px = min(first + float2(float(k), float(l)) * spacing, size - 1.0);
      sum += abs(detail(px + 0.5));
    }
  }
  return enc(sum / 9.0);
}
`;

/**
 * The guide's second pass, same size: the first one's cells (child `cells`,
 * read cell by cell, its edge repeating) under a 5×5 binomial. No uniforms.
 */
export const MSX_GUIDE_SKSL = `
uniform shader cells;
${GUIDE_CODE_SKSL}
float bw(int i) {
  int a = i < 0 ? -i : i;
  return a == 0 ? 6.0 : (a == 1 ? 4.0 : 1.0);
}

half4 main(float2 xy) {
  float2 c = floor(xy) + 0.5;
  float sum = 0.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      sum += bw(i) * bw(j) * dec(cells.eval(c + float2(float(i), float(j))));
    }
  }
  return enc(sum / 256.0);
}
`;

/**
 * The picture: `ir` with `vis`'s lines on it, both in the frame's px; `guide`
 * the frame's guide, in ITS px and read cell by cell (its edge repeating).
 * Uniforms in declared order: spacing, inner, strength, threshold, floor,
 * cell, guideSize (w, h). Past the frame's edge the children repeat it, so no
 * line is drawn along the border.
 *
 * Luminance is worked in `float`: a faint edge is a difference in the third
 * decimal place, which a phone's half-precision float does not hold.
 */
export const MSX_SKSL = `
uniform shader ir;
${DETAIL_SKSL}
uniform shader guide;
uniform float strength;
uniform float threshold;
uniform float floorLevel;
uniform float cell;
uniform float2 guideSize;
${GUIDE_CODE_SKSL}
half4 main(float2 xy) {
  half4 base = ir.eval(xy);
  float b = detail(xy);
  float2 g = clamp(xy / cell - 0.5, float2(0.0), guideSize - 1.0);
  float2 g0 = floor(g);
  float2 g1 = min(g0 + 1.0, guideSize - 1.0);
  float2 t = g - g0;
  float e00 = dec(guide.eval(g0 + 0.5));
  float e10 = dec(guide.eval(float2(g1.x, g0.y) + 0.5));
  float e01 = dec(guide.eval(float2(g0.x, g1.y) + 0.5));
  float e11 = dec(guide.eval(g1 + 0.5));
  float e = mix(mix(e00, e10, t.x), mix(e01, e11, t.x), t.y);
  float n = b / (e + floorLevel);
  float d = sign(n) * max(abs(n) - threshold, 0.0);
  d = clamp(strength * d, ${-MSX_LIMIT}, ${MSX_LIMIT});
  return half4(clamp(base.rgb + half(d), 0.0, 1.0), base.a);
}
`;

/** Texture reads one pixel of MSX_SKSL makes of the visible frame and the guide (the infrared's are its own). */
export const MSX_READS = 9 + 25 + 4;

// ---------------------------------------------------------------- the recipe over pixels

/** The luminance (0..1) of RGBA bytes, row-major. */
export function luminanceOf(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Float32Array {
  const lum = new Float32Array(w * h);
  const lr = LUMA[0] / 255;
  const lg = LUMA[1] / 255;
  const lb = LUMA[2] / 255;
  for (let i = 0, o = 0; i < lum.length; i++, o += 4) {
    lum[i] = rgba[o] * lr + rgba[o + 1] * lg + rgba[o + 2] * lb;
  }
  return lum;
}

/** A binomial's weights by `radius`: 1-2-1 (1) or 1-4-6-4-1 (2), as centre, ±1 tap, ±2 taps. */
const weightsOf = (radius: 1 | 2): readonly [number, number, number] =>
  radius === 1 ? [0.5, 0.25, 0] : [6 / 16, 4 / 16, 1 / 16];

/**
 * `src` (w×h) under a binomial ALONG X, its taps `step` px apart, a tap past
 * the row's end reading the end. A `step` of 0 is the picture itself (and is
 * handed back as it is, not copied).
 *
 * With alongY below this is the website's hot loop — it runs over every frame
 * blended there — so the middle of a row, where no tap can leave it, is summed
 * without the edge's checks.
 */
function alongX(src: Float32Array, w: number, h: number, radius: 1 | 2, step: number): Float32Array {
  if (step <= 0) {
    return src;
  }
  const [centre, near, far] = weightsOf(radius);
  const one = step;
  const two = 2 * step;
  const rows = new Float32Array(w * h);
  /** The sum at index `i` of the row from `first` to `last`, every tap checked. */
  const checked = (i: number, first: number, last: number): number =>
    centre * src[i] +
    near * (src[i - one < first ? first : i - one] + src[i + one > last ? last : i + one]) +
    far * (src[i - two < first ? first : i - two] + src[i + two > last ? last : i + two]);
  // The columns whose every tap is inside the row: from `from` up to `to`.
  const from = Math.min(two, w);
  const to = Math.max(from, w - two);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const last = row + w - 1;
    for (let i = row, end = row + from; i < end; i++) {
      rows[i] = checked(i, row, last);
    }
    for (let i = row + from, end = row + to; i < end; i++) {
      rows[i] =
        centre * src[i] + near * (src[i - one] + src[i + one]) + far * (src[i - two] + src[i + two]);
    }
    for (let i = row + to; i <= last; i++) {
      rows[i] = checked(i, row, last);
    }
  }
  return rows;
}

/**
 * The other half — ALONG Y, a tap past the first or last row reading that row
 * — of TWO pictures at once, the second taken from the first:
 *
 *   out = binomial(a; radiusA, stepA) − binomial(b; radiusB, stepB)
 *
 * (`b` null: the first alone.) One loop over the frame for both, which is what
 * the detail is: a narrow blur less a wide one. A `step` of 0 is the picture
 * itself here too: all of its taps land on the one row.
 */
function alongY(
  w: number,
  h: number,
  a: Float32Array,
  radiusA: 1 | 2,
  stepA: number,
  b: Float32Array | null = null,
  radiusB: 1 | 2 = 2,
  stepB: number = 0,
): Float32Array {
  const [ca, na, fa] = weightsOf(radiusA);
  const [cb, nb, fb] = weightsOf(radiusB);
  const out = new Float32Array(w * h);
  /** Row `y`, held inside the picture, as an offset from row `at`. */
  const off = (y: number, at: number): number => ((y < 0 ? 0 : y >= h ? h - 1 : y) - at) * w;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const end = row + w;
    const a1 = off(y - stepA, y);
    const a2 = off(y - 2 * stepA, y);
    const a3 = off(y + stepA, y);
    const a4 = off(y + 2 * stepA, y);
    if (b == null) {
      for (let i = row; i < end; i++) {
        out[i] = ca * a[i] + na * (a[i + a1] + a[i + a3]) + fa * (a[i + a2] + a[i + a4]);
      }
      continue;
    }
    const b1 = off(y - stepB, y);
    const b2 = off(y - 2 * stepB, y);
    const b3 = off(y + stepB, y);
    const b4 = off(y + 2 * stepB, y);
    for (let i = row; i < end; i++) {
      out[i] =
        ca * a[i] +
        na * (a[i + a1] + a[i + a3]) +
        fa * (a[i + a2] + a[i + a4]) -
        (cb * b[i] + nb * (b[i + b1] + b[i + b3]) + fb * (b[i + b2] + b[i + b4]));
    }
  }
  return out;
}

/** The detail `b` of a luminance frame (see the header). */
export function detailOf(
  lum: Float32Array,
  w: number,
  h: number,
  geo: MsxGeometry = msxGeometry(w, h),
): Float32Array {
  return alongY(
    w,
    h,
    alongX(lum, w, h, 1, geo.inner),
    1,
    geo.inner,
    alongX(lum, w, h, 2, geo.spacing),
    2,
    geo.spacing,
  );
}

/** A frame's guide: the envelope on its grid of cells, row-major, guideWidth×guideHeight. */
export function guideOf(
  detail: Float32Array,
  w: number,
  h: number,
  geo: MsxGeometry = msxGeometry(w, h),
): Float32Array {
  const {spacing, inner, cell, guideWidth: gw, guideHeight: gh} = geo;
  const cells = new Float32Array(gw * gh);
  for (let v = 0; v < gh; v++) {
    for (let u = 0; u < gw; u++) {
      let sum = 0;
      for (let l = 0; l < 3; l++) {
        const y = Math.min(h - 1, v * cell + inner + l * spacing);
        for (let k = 0; k < 3; k++) {
          const x = Math.min(w - 1, u * cell + inner + k * spacing);
          const b = detail[y * w + x];
          sum += b < 0 ? -b : b;
        }
      }
      cells[v * gw + u] = sum / 9;
    }
  }
  return alongY(gw, gh, alongX(cells, gw, gh, 2, 1), 2, 1);
}

const clampFloor = (level: number): number =>
  Math.min(MSX_FLOOR_MAX, Math.max(MSX_FLOOR_MIN, MSX_FLOOR_GAIN * level));

/** The frame's floor, from its guide: MSX_FLOOR_GAIN × the guide's median, within its limits. */
export function floorOfGuide(guide: Float32Array): number {
  if (guide.length === 0) {
    return MSX_FALLBACK_FLOOR;
  }
  return clampFloor(lowerMedian(guide));
}

/**
 * The lower-middle value of `values` (the middle one of an odd count), which
 * are left as they are. A selection, not a sort: it is asked of 43 000 cells
 * for every frame.
 */
function lowerMedian(values: Float32Array): number {
  const v = Float32Array.from(values);
  const k = Math.floor((v.length - 1) / 2);
  let lo = 0;
  let hi = v.length - 1;
  while (lo < hi) {
    const pivot = v[Math.floor((lo + hi) / 2)];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (v[i] < pivot) {
        i += 1;
      }
      while (v[j] > pivot) {
        j -= 1;
      }
      if (i <= j) {
        const t = v[i];
        v[i] = v[j];
        v[j] = t;
        i += 1;
        j -= 1;
      }
    }
    if (k <= j) {
      hi = j;
    } else if (k >= i) {
      lo = i;
    } else {
      break;
    }
  }
  return v[k];
}

/** One envelope as the guide's byte (GUIDE_CODE_SKSL's `enc`). */
export function guideByte(e: number): number {
  return Math.round(Math.sqrt(Math.min(1, Math.max(0, e / MSX_GUIDE_MAX))) * 255);
}

/** A guide's byte as an envelope (GUIDE_CODE_SKSL's `dec`). */
export function guideValue(byte: number): number {
  const v = byte / 255;
  return v * v * MSX_GUIDE_MAX;
}

/**
 * The floor of a guide that came back as bytes (RGBA, the guide's passes read
 * off the phone's GPU). The median is taken INSIDE the byte it falls in, by
 * where in that byte's count the middle sample sits: a byte near the bottom of
 * the scale is a step of a tenth of the floor or more, and a floor that hopped
 * between two such steps from one frame to the next would make a recording's
 * faint lines flicker.
 */
export function floorOfGuideBytes(rgba: Uint8Array | Uint8ClampedArray): number {
  const n = Math.floor(rgba.length / 4);
  if (n === 0) {
    return MSX_FALLBACK_FLOOR;
  }
  const counts = new Uint32Array(256);
  for (let i = 0, o = 1; i < n; i++, o += 4) {
    counts[rgba[o]] += 1;
  }
  // The middle sample's rank, counted from 0.
  const rank = (n - 1) / 2;
  let before = 0;
  for (let k = 0; k < 256; k++) {
    const c = counts[k];
    if (c > 0 && before + c > rank) {
      // Byte k stands for roots from k − ½ to k + ½.
      const into = (rank - before + 0.5) / c;
      const v = Math.max(0, k - 0.5 + into) / 255;
      return clampFloor(v * v * MSX_GUIDE_MAX);
    }
    before += c;
  }
  return MSX_FALLBACK_FLOOR;
}

/**
 * The recipe over RGBA byte buffers (row-major, 4 bytes a pixel, both w×h): a
 * new RGBA buffer, the alpha the infrared's. This is what the website shows,
 * and what the phone's shaders are held to (__tests__/msxSynthParams.test.ts
 * runs them through Skia's own code beside it).
 *
 * `floor`: the frame's floor when the caller already has it; left out, it is
 * read off the frame's guide, as the recipe says. `geo`: the frame's own
 * sizes; a test passes others, to run the recorder's spacing on a small frame.
 */
export function blendPixels(
  ir: Uint8Array | Uint8ClampedArray,
  vis: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  params: MsxParams = DEFAULT_MSX_PARAMS,
  floor?: number | null,
  geo: MsxGeometry = msxGeometry(w, h),
): Uint8ClampedArray {
  if (ir.length !== w * h * 4 || vis.length !== w * h * 4) {
    throw new Error('blendPixels: buffers must be w*h*4 bytes');
  }
  const detail = detailOf(luminanceOf(vis, w, h), w, h, geo);
  const guide = guideOf(detail, w, h, geo);
  const level = floor ?? floorOfGuide(guide);
  const {cell, guideWidth: gw, guideHeight: gh} = geo;
  const {strength, threshold} = params;
  // The picture starts as the infrared's, byte for byte — most of a frame
  // stays that — and only the pixels a line crosses are written again.
  const out = new Uint8ClampedArray(ir.length);
  out.set(ir);
  // Under this no envelope can lift the detail over the gate (e is never negative).
  const quiet = threshold * level;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = gy - y0;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const b = detail[row + x];
      if (b <= quiet && b >= -quiet) {
        continue;
      }
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = gx - x0;
      const top = guide[y0 * gw + x0] * (1 - tx) + guide[y0 * gw + x1] * tx;
      const bottom = guide[y1 * gw + x0] * (1 - tx) + guide[y1 * gw + x1] * tx;
      const n = b / (top * (1 - ty) + bottom * ty + level);
      if (n <= threshold && n >= -threshold) {
        continue;
      }
      let d = strength * (n > 0 ? n - threshold : n + threshold);
      if (d > MSX_LIMIT) {
        d = MSX_LIMIT;
      } else if (d < -MSX_LIMIT) {
        d = -MSX_LIMIT;
      }
      // In byte units; the clamped array rounds and clamps the sum to 0..255.
      const add = d * 255;
      const i = (row + x) * 4;
      out[i] = ir[i] + add;
      out[i + 1] = ir[i + 1] + add;
      out[i + 2] = ir[i + 2] + add;
    }
  }
  return out;
}
