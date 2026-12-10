import { CHART_MARGIN, Y_AXIS_WIDTH } from '../../../utils/constants';

/**
 * (The charts with an axis title draw the frame's time on the X axis's row: renderXAxisTitle. This one is
 * for a chart without, the colour chart, whose X axis is a colour ramp with labels of its own along it.)
 * Which frame a per-frame chart is drawn from (`t = 00:12.4`, `Photo 3 of 12` — the player's frameLabel),
 * centred over the plot area in the title band CHART_MARGIN.top reserves, on the row of the Y-axis title;
 * so a chart read away from the player, or saved as a picture, still says when it is from. Plain HTML in
 * the chart's container, which the PNG export captures with it. Laid over the player, in the chart text's
 * see-through white.
 */
const FrameTimeLabel = ({ label, onPlayer }: { label?: string; onPlayer: boolean }) =>
  label ? (
    <div
      className="chart-frame-time"
      style={{
        position: 'absolute',
        top: 3,
        left: CHART_MARGIN.left + Y_AXIS_WIDTH,
        right: CHART_MARGIN.right,
        textAlign: 'center',
        fontSize: 12,
        lineHeight: '16px',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        pointerEvents: 'none',
        fontVariantNumeric: 'tabular-nums',
        ...(onPlayer
          ? { color: 'rgba(255, 255, 255, 0.75)', textShadow: '0 0 2px rgba(0, 0, 0, 0.5)' }
          : { color: '#666' }),
      }}
    >
      {label}
    </div>
  ) : null;

export default FrameTimeLabel;
