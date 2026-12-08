/*
 * Synthesized Blended view — the website's half. Since 2026-10-08 a recording made with the capture app
 * no longer uploads FLIR's MSX render (mix_N.jpg); it keeps the infrared picture (data_N.png, or the
 * frame's temperatures) and the visible-light frame (vis_N.jpg), which the recorder renders through the
 * SDK's fusion with ONE transform, so they are pixel-aligned. The player recreates the blend from those
 * two.
 *
 * THE RECIPE IS THE APP'S, AS ONE FILE: msxCore/msxSynthParams.ts, a verbatim copy of the app's
 * src/lib/msxSynthParams.ts (npm run sync:lab-core; never edited here). Its header says what the recipe
 * is and how its numbers were set; in a line: the visible frame's detail, each line divided by how much
 * detail there is around it and gated by the frame's own noise, so a faint edge is drawn about as
 * strongly as a hard one and a hard one stays a thin line. The app draws it with shaders, the website
 * with that file's `blendPixels` over the two pictures' pixels — the same arithmetic, which the app's
 * tests hold its shaders to.
 *
 * Until 2026-12-07 this file had a recipe of its own (a 5×5 ring of taps 1/270 of the width apart at a
 * fixed gain, behind two gates — set on 2026-10-28/29, when the app's adjacent-pixel ring turned out to
 * draw nothing on its own 1080×1440 frames). It drew the lines, but at one gain for every picture: faint
 * on a pale scene, burnt into bars along a hard edge.
 *
 * What is left here is the page's side: decoding the two frames, reading their pixels, and encoding the
 * result. Nothing needs the page itself: the canvases are OffscreenCanvas where the browser has it and a
 * picture is decoded with createImageBitmap, so the player's frames are made in a worker
 * (utils/blendedFrame.ts) — on the page the decodes, the two read-backs, the arithmetic and the JPEG
 * encode of one frame held the main thread for longer than a camera-timed take's frame lasts, and
 * Blended playback stuttered (2026-11-20). The arithmetic is some 40–80 ms of a 1080×1440 frame (Node,
 * 2026-12-07; the recipe it replaced took 35–55 on the same frames).
 */

import { DEFAULT_MSX_PARAMS, blendPixels } from './msxCore/msxSynthParams';
import type { MsxParams } from './msxCore/msxSynthParams';

export { DEFAULT_MSX_PARAMS, blendPixels };
export type { MsxParams };

/** The JPEG quality of a synthesized frame — the same class of picture as the mix_N.jpg it stands in for. */
const BLENDED_JPEG_QUALITY = 0.9;

export type Decoded = ImageBitmap | HTMLImageElement;

/**
 * A blob or data URL decoded for drawing (a bitmap where the browser has them, an element otherwise).
 * (Exported with the three below for the other maker of frames, pictureAdjust/adjustFrameJob.)
 */
export async function decode(source: Blob | string): Promise<Decoded> {
  if (typeof source === 'string' && typeof Image !== 'function') {
    // In a worker there is no element to hand a URL to: read it as a blob.
    source = await (await fetch(source)).blob();
  }
  if (typeof source !== 'string' && typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(source);
    } catch (e) {
      // Not a picture createImageBitmap reads: the element may still, where there is one.
      if (typeof Image !== 'function') throw e;
    }
  }
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The frame could not be decoded.'));
      img.src = url;
    });
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  }
}

export function sizeOf(p: Decoded): { w: number; h: number } {
  return 'naturalWidth' in p ? { w: p.naturalWidth, h: p.naturalHeight } : { w: p.width, h: p.height };
}

export function release(p: Decoded) {
  if ('close' in p) p.close();
}

type Canvas2D =
  | { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D }
  | { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

/**
 * A 2D canvas of the given size — offscreen where the browser has it (no layout, no DOM). `read`: its
 * pixels are about to be read back, so it is kept in memory rather than on the GPU, where every read is a
 * round trip.
 */
function canvas2d(w: number, h: number, read: boolean = false): Canvas2D {
  const settings: CanvasRenderingContext2DSettings | undefined = read ? { willReadFrequently: true } : undefined;
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', settings);
    if (ctx) return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', settings);
  if (!ctx) throw new Error('The frame could not be drawn.');
  return { canvas, ctx };
}

/**
 * Where a capture's visible picture stands against its infrared one, set after the capture — in the
 * capture app, or with the Process panel's Align here (pictureAdjust/align.ts) — and kept on its document
 * (ExperimentDoc.visibleShift): fractions of the picture, x to the right and y down, in the frame as
 * stored. The two lenses sit side by side, so the outlines land on their objects at one subject
 * distance only; this is the owner's correction.
 */
export interface VisibleShift {
  x: number;
  y: number;
}

/** A document's `visibleShift` as a shift; null when it has none (or it is not two finite numbers). */
export function visibleShiftOf(raw: unknown): VisibleShift | null {
  const r = raw as Partial<VisibleShift> | null | undefined;
  const one = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-0.12, Math.min(0.12, v)) : 0);
  const x = one(r?.x);
  const y = one(r?.y);
  return x === 0 && y === 0 ? null : { x, y };
}

/**
 * The pixels of a decoded picture drawn at w×h (a visible frame of another size is stretched onto the
 * infrared's grid). `shift` moves it (see VisibleShift); the strip it leaves keeps the picture as it was
 * there, so no hard edge is drawn for the blend to find.
 */
function pixelsOf(picture: Decoded, w: number, h: number, shift?: VisibleShift | null): Uint8ClampedArray {
  const { ctx } = canvas2d(w, h, true);
  ctx.drawImage(picture, 0, 0, w, h);
  if (shift && (shift.x !== 0 || shift.y !== 0)) ctx.drawImage(picture, shift.x * w, shift.y * h, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/** RGBA pixels (w×h) as a JPEG blob of a made frame's quality. */
export async function encode(pixels: Uint8ClampedArray, w: number, h: number): Promise<Blob> {
  const c = canvas2d(w, h);
  c.ctx.putImageData(new ImageData(pixels, w, h), 0, 0);
  if ('convertToBlob' in c.canvas) return c.canvas.convertToBlob({ type: 'image/jpeg', quality: BLENDED_JPEG_QUALITY });
  const element = c.canvas;
  return new Promise<Blob>((resolve, reject) =>
    element.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('The frame could not be encoded.'))),
      'image/jpeg',
      BLENDED_JPEG_QUALITY,
    ),
  );
}

/**
 * The Blended render of one frame from its infrared render and visible-light frame (each a blob from
 * Storage or an already-cached data URL): a JPEG blob, the infrared's size. This is what the player and
 * the lightbox show for a recording whose upload carries vis_N.jpg but no mix_N.jpg (every app recording
 * since 2026-10-08). Rejects when either picture cannot be decoded; the callers fall back to infrared.
 */
export async function synthesizeBlended(
  ir: Blob | string,
  vis: Blob | string,
  params: MsxParams = DEFAULT_MSX_PARAMS,
  shift?: VisibleShift | null,
): Promise<Blob> {
  const [irPic, visPic] = await Promise.all([decode(ir), decode(vis)]);
  try {
    const { w, h } = sizeOf(irPic);
    if (!w || !h) throw new Error('The infrared frame is empty.');
    const blended = blendPixels(pixelsOf(irPic, w, h), pixelsOf(visPic, w, h, shift), w, h, params);
    return await encode(blended, w, h);
  } finally {
    release(irPic);
    release(visPic);
  }
}

/**
 * The same over an infrared picture that is pixels already (RGBA, w×h) — a camera-timed take's frame as
 * utils/thermalPaint paints it from the temperatures, which so never has to be encoded as a picture and
 * decoded again to be blended.
 */
export async function synthesizeBlendedOver(
  irPixels: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  vis: Blob | string,
  params: MsxParams = DEFAULT_MSX_PARAMS,
  shift?: VisibleShift | null,
): Promise<Blob> {
  if (!w || !h) throw new Error('The infrared frame is empty.');
  const visPic = await decode(vis);
  try {
    return await encode(blendPixels(irPixels, pixelsOf(visPic, w, h, shift), w, h, params), w, h);
  } finally {
    release(visPic);
  }
}
