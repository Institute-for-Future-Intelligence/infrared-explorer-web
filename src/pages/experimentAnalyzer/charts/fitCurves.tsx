import { CurveFit, sampleFit } from '../../../utils/curveFit';

/** One fitted curve to draw: the fit, the colour of the curve it is a fit of, and how it stands out. */
export interface FitCurve {
  id: string;
  fit: CurveFit | null;
  color: string;
  /** Its curve is the selected / hovered one. */
  strong?: boolean;
  /** Another curve is: this one fades with its own. */
  faded?: boolean;
}

interface Props {
  /** A document-wide id for the clip (two charts on one page must not share one). */
  clipId: string;
  /** The window the fits are over, in the chart's seconds. */
  lo: number;
  hi: number;
  curves: FitCurve[];
  // What recharts gives a <Customized> layer: the chart's scales and where its plot is.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  xAxisMap?: any;
  yAxisMap?: any;
  offset?: any;
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

/**
 * The fitted curves of a time chart, drawn as dashed SVG paths over the plot through one <Customized>
 * layer so they share the chart's x/y scales. Each fit is sampled across the selected window — a smooth
 * curve, not a polyline through the data's instants — as far as its own readings go in it (a front that
 * first crosses its temperature halfway through the window has no fit before that), and clipped to the
 * plot area (a weakly-constrained fit can extrapolate off-band). The T(t) plot draws its temperatures'
 * fits with it, and each sensor's strip under it the fits of its own readings.
 */
const FitCurves = ({ xAxisMap, yAxisMap, offset, clipId, lo, hi, curves }: Props) => {
  if (!xAxisMap || !yAxisMap || !offset) return null;
  const xScale = xAxisMap[Object.keys(xAxisMap)[0]]?.scale;
  const yScale = yAxisMap[Object.keys(yAxisMap)[0]]?.scale;
  if (!xScale || !yScale) return null;
  return (
    <g style={{ pointerEvents: 'none' }}>
      <defs>
        <clipPath id={clipId}>
          <rect x={offset.left} y={offset.top} width={offset.width} height={offset.height} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {curves.map((p) => {
          if (!p.fit) return null;
          const d = sampleFit(p.fit, Math.max(lo, p.fit.t0), Math.min(hi, p.fit.t1))
            .map((q, i) => `${i === 0 ? 'M' : 'L'}${xScale(q.t).toFixed(1)},${yScale(q.T).toFixed(1)}`)
            .join(' ');
          // Track the data lines: the selected / hovered curves' fits are emphasized and the others' fade,
          // so only those curves and their fits stand out.
          return (
            <path
              key={p.id}
              d={d}
              fill="none"
              stroke={p.color}
              strokeWidth={p.strong ? 3.25 : 2.5}
              strokeDasharray="7 4"
              opacity={p.faded ? 0.15 : 0.9}
            />
          );
        })}
      </g>
    </g>
  );
};

export default FitCurves;
