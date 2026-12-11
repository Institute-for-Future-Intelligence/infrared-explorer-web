import { ReactNode, SVGProps } from 'react';

// Text drawn straight over the thermal frame: a see-through white with a faint dark outline painted under
// the fill — light enough to sit quietly on the picture, the outline still keeping it legible on a pale
// palette. Inline SVG presentation props, not CSS — html2canvas only carries a chart's inline colours
// into a PNG export.
const PLAYER_TEXT = {
  fill: '#fff',
  fillOpacity: 0.75,
  stroke: '#000',
  strokeOpacity: 0.3,
  strokeWidth: 2,
  strokeLinejoin: 'round',
  paintOrder: 'stroke',
} as const;

/**
 * A chart's chrome — axes and their tick labels, axis titles, grid, neutral marks. In the Charts panel
 * the plot sits on the white card and recharts' own greys are right, so every field is empty. Laid over
 * the player (useChartOverlay's `active`) there is no panel behind it, only the frame, and the chrome
 * turns white: `axis` spreads onto XAxis / YAxis, `grid` onto CartesianGrid, `text` onto an axis title,
 * and `neutral` replaces a chart's grey helper strokes.
 */
export const chartChrome = (onPlayer: boolean) =>
  onPlayer
    ? {
        axis: { stroke: '#fff', tick: PLAYER_TEXT },
        grid: { stroke: 'rgba(255, 255, 255, 0.4)' },
        text: PLAYER_TEXT,
        neutral: '#fff',
      }
    : { axis: {}, grid: {}, text: {}, neutral: undefined };

// Mirrors recharts' `ViewBox` (CartesianViewBox | PolarViewBox). Typing the render-prop param as
// this union — rather than the cartesian shape alone — keeps it assignable to recharts' content
// type (an all-optional "weak" cartesian type would reject the polar half of the union).
type ViewBoxLike = { x?: number; y?: number; width?: number; height?: number } | { cx?: number; cy?: number };

/**
 * Render-prop for a recharts `<YAxis><Label>` that draws the axis title horizontally at the TOP of
 * the tick column, in the band `CHART_MARGIN.top` reserves above the plot — instead of the classic
 * rotated-90° title, whose dedicated left gutter cost ~28px of plot width on every chart. Anchored
 * to the axis band's left edge (`viewBox.x`) with the baseline just above the plot top, it clears
 * both the topmost tick label and the data. The `<text>` is rendered inside the chart SVG, so
 * html2canvas still captures it in the "Save as Image" export. `textProps` restyles it (chartChrome's
 * `text`, for a chart laid over the player).
 */
export const renderYAxisTitle =
  (label: string, textProps: SVGProps<SVGTextElement> = {}) =>
  ({ viewBox }: { viewBox?: ViewBoxLike }): ReactNode => {
    if (!viewBox || !('x' in viewBox) || viewBox.x == null || viewBox.y == null) return null;
    return (
      <text
        x={viewBox.x + 2}
        y={viewBox.y - 10}
        textAnchor="start"
        className="recharts-text recharts-label"
        fill="#666"
        fontSize={12}
        {...textProps}
      >
        {label}
      </text>
    );
  };

// How wide the frame's time is drawn, near enough (the axis title's font, ~7.5px a character), and the gap
// kept between it and the title.
const approxLabelWidth = (label: string) => label.length * 7.5;
const TITLE_GAP = 16;

/**
 * Render-prop for a recharts `<XAxis><Label>`: the axis title on the row under the tick labels, and with it,
 * at the right end of that row, which frame the chart is drawn from (`t = 00:12.4`, `Photo 3 of 12` — the
 * player's frameLabel; user, 2026-12-10: "图表时间刻度应该放到横轴"). The title is centred in the room left
 * of the time, so the two never meet on a narrow chart. Where recharts' own `position="bottom"` with
 * `offset={-5}` drew the title (its default grey, the inherited font), so the row looks as it did. SVG
 * inside the chart, so a PNG export carries it; `textProps` restyles both (chartChrome's `text`, laid over
 * the player).
 */
export const renderXAxisTitle =
  (title: string, frameLabel?: string, textProps: SVGProps<SVGTextElement> = {}) =>
  ({ viewBox }: { viewBox?: ViewBoxLike }): ReactNode => {
    if (!viewBox || !('x' in viewBox)) return null;
    const { x, y, width, height } = viewBox;
    if (x == null || y == null || width == null || height == null) return null;
    const top = y + height - 5;
    const timeRoom = frameLabel ? approxLabelWidth(frameLabel) + TITLE_GAP : 0;
    return (
      <g className="recharts-label">
        <text
          x={x + (width - timeRoom) / 2}
          y={top}
          dy="0.71em"
          textAnchor="middle"
          className="recharts-text"
          fill="#808080"
          {...textProps}
        >
          {title}
        </text>
        {frameLabel && (
          <text
            x={x + width}
            y={top}
            dy="0.71em"
            textAnchor="end"
            className="recharts-text chart-frame-time"
            fill="#666"
            style={{ fontVariantNumeric: 'tabular-nums' }}
            {...textProps}
          >
            {frameLabel}
          </text>
        )}
      </g>
    );
  };

// The background of a chart's hover tooltip: a see-through white, so the curves under it still show
// (user, 2026-12-10: "所有浮标都应该半透明").
export const TOOLTIP_BG = 'rgba(255, 255, 255, 0.7)';

/**
 * Tick formatter for the temperature Y axes: whole numbers when every tick is whole (the usual
 * case — the nice-tick steps are 1/2/5/10…), one decimal otherwise (0.5-degree steps). Keeps the
 * narrow axis band tidy instead of forcing a ".0" onto every label.
 */
export const yTickFormatter = (ticks?: number[]) => {
  const decimals = ticks?.length && ticks.every((t) => Number.isInteger(t)) ? 0 : 1;
  return (v: number) => v.toFixed(decimals);
};
