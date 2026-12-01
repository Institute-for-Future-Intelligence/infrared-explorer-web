import { CSSProperties } from 'react';

// The sizes, colours and text measuring of the markers drawn over the frame for the line probes: the
// thermoruler (profileLine.tsx) and, in the same visual language, the thermoprotractor and the heat flow
// arrow (shapedLine.tsx). In a file of their own because a component file exports components only.

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// Path coordinates rounded to 1/100 px so the tick/hole strings stay short.
export const f = (v: number) => Math.round(v * 100) / 100;

// ---- The app's thermoruler, in CSS px -----------------------------------------------------------------
// The marker is the app's thermoruler (ProbeOverlay.tsx, itself a port of the Android Thermoruler): a
// translucent white band with a drop shadow, a white edge, inward ticks on both edges (a long one every
// fifth), a row of dark "holes" down the centreline, and the R# label + the live min-max ø mean floating
// beside the line, rotated to its angle. The app draws it in reference px scaled to the phone's width
// (px(v) = v·W/1080); on a 360-dp phone that is v/3, which also sits right beside the web's fixed-size
// thermometer glyph, so the same 1/3 is used here as a fixed CSS-px scale (the sizes keep the app's names).
export const REF = 1 / 3;
export const HALF_WIDTH = 25 * REF; // rulerHalfWidth
export const EDGE_STROKE = 4 * REF; // rulerEdgeStroke
export const HOLE_R = 3 * REF; // rulerHoleRadius
export const HOLE_STROKE = 2 * REF; // rulerHoleStroke
export const MINOR_TICK = 5 * REF; // rulerMinorTick
export const MAJOR_TICK = 10 * REF; // rulerMajorTick, every fifth measure point
export const MEASURE_SPACING = 20 * REF; // rulerMeasureSpacing: one tick pair + hole per measure point
export const LABEL_FONT = 36 * REF; // textNormal
export const LINE_H = Math.round(LABEL_FONT * 1.17); // the font's ascent + descent
export const PILL_PAD_X = 20 * REF; // label pill: drawRoundRect(tx-20, ty-100, tx+lx+20, ty-40, 10)
export const PILL_H = 60 * REF;
export const PILL_R = 10 * REF;
export const STATS_PAD = 2 * REF; // stats box: 2 ref-px of padding around the text
export const STATS_GAP = 8 * REF; // stats baseline = label baseline + line height + 8 ref-px
// The app floats the label 70 ref-px off the centreline, which lets the stats line run into the band; here
// the block is pushed up until the stats box clears the band's edge by this much.
export const BLOCK_CLEARANCE = 2;
export const SHADOW = { dx: 5 * REF, dy: 5 * REF, sigma: 10 * REF * 0.5774 }; // rulerPaint.setShadowLayer(10, 5, 5, BLACK)
export const BAND_FILL = 'rgba(255,255,255,0.333)'; // colors.rulerBand (0x55FFFFFF)
export const HOLE_FILL = '#444444'; // colors.canvasDkGray
export const LABEL_BG = 'rgba(0,0,0,0.667)'; // colors.labelBackground (0xAA000000)
export const FONT_FAMILY = 'Helvetica, Arial, sans-serif'; // the app's Helvetica / sans-serif
export const LABEL_FONT_CSS = `${LABEL_FONT}px ${FONT_FAMILY}`;
// State accents shared with the thermometer marker: amber while selected, teal while hovered.
export const SELECTED = '#ffc53d';
export const HOVERED = '#1fb6a6';
export const END_HANDLE_R = 5.5; // endpoint grab handle, shown (and live) while the line is selected

// ---- The thermoprotractor and the heat flow arrow ------------------------------------------------------
// A new one's size, as a fraction of the frame's shorter side on screen (the app's 200 and 100 reference
// px of its 1080-wide view), and the smallest it can be dragged to, in CSS px: past the centre's own grab
// circle, so an end or the resize handle can always be told from the centre.
export const ARC_DEFAULT_RADIUS = 0.2;
export const ARC_MIN_RADIUS = 30;
export const FLOW_DEFAULT_RADIUS = 0.1;
export const FLOW_MIN_HALF = 18;

// Synchronous text measurement for the label pills (the app measures with the Skia font the same way), on
// one shared off-screen 2D context.
let measureCtx: CanvasRenderingContext2D | null | undefined;
export const textWidth = (text: string, font: string) => {
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * LABEL_FONT * 0.6;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
};

// Label text: font inline (not via a stylesheet) so a screenshot's SVG rasterization sees the same face.
export const labelTextStyle: CSSProperties = { userSelect: 'none', pointerEvents: 'none', fontFamily: FONT_FAMILY };
// The readout line: tabular digits so the numbers don't jitter from frame to frame.
export const statsTextStyle: CSSProperties = { ...labelTextStyle, fontVariantNumeric: 'tabular-nums' };
// The A/B endpoint letters: white with a dark halo (paint the stroke under the fill).
export const endLetterStyle: CSSProperties = { ...labelTextStyle, paintOrder: 'stroke' };
