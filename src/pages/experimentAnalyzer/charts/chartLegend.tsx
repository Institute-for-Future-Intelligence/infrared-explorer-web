import { MouseEvent } from 'react';

// What recharts hands a legend's `content` for each series (getLegendProps): the series' row key, its name
// and colour, its legendType, and the props of the <Line> it stands for.
interface LegendEntry {
  dataKey?: unknown;
  value?: unknown;
  color?: string;
  type?: string;
  payload?: { strokeDasharray?: string | number };
}

interface Props {
  payload?: readonly LegendEntry[];
  // Whether the series with this row key is one of those drawn emphasized; null while none is, and every
  // entry is at full strength.
  emphasized: ((dataKey: string) => boolean) | null;
  // The pointer on an entry hovers its series, as on the curve (chartEmphasis useSeriesHover).
  onEnter: (dataKey: string, e: MouseEvent) => void;
  onLeave: () => void;
}

// The sample of its curve an entry carries: wide enough for the longest ring dash to repeat.
const SAMPLE_W = 28;
const SAMPLE_H = 10;

/**
 * A chart's legend, as recharts' own lays it out (a centred row of entries in their series' colours), with
 * two things it lacks. An entry follows its curve's emphasis (user, 2026-12-07: "曲线高亮时，对应的标签也
 * 应该高亮"): while some series stand out — selected on the frame, or hovered there or on a chart — their
 * entries do, the sample stroke heavier as the curve's is, and the others fade as their curves do. And the
 * sample is the curve's own stroke, dash and all, so a thermoprotractor's rings — one colour, a dash each —
 * can be told apart in the legend too. Series kept out of the legend (legendType none: hit bands, traces,
 * the thermometers on T(t)) are left out here.
 */
const ChartLegend = ({ payload, emphasized, onEnter, onLeave }: Props) => (
  <ul className="recharts-default-legend" style={{ padding: 0, margin: 0, textAlign: 'center', listStyle: 'none' }}>
    {payload?.map((entry) => {
      if (entry.type === 'none') return null;
      const key = String(entry.dataKey);
      const on = emphasized?.(key) ?? false;
      const faded = emphasized != null && !on;
      return (
        <li
          key={key}
          className="recharts-legend-item"
          style={{ display: 'inline-block', marginRight: 10, opacity: faded ? 0.35 : 1 }}
          onMouseEnter={(e) => onEnter(key, e)}
          onMouseLeave={onLeave}
        >
          <svg
            width={SAMPLE_W}
            height={SAMPLE_H}
            style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 4 }}
          >
            <line
              x1={1}
              y1={SAMPLE_H / 2}
              x2={SAMPLE_W - 1}
              y2={SAMPLE_H / 2}
              stroke={entry.color}
              strokeWidth={on ? 3.5 : 2.5}
              strokeDasharray={entry.payload?.strokeDasharray}
            />
          </svg>
          <span className="recharts-legend-item-text" style={{ color: entry.color }}>
            {String(entry.value ?? '')}
          </span>
        </li>
      );
    })}
  </ul>
);

export default ChartLegend;
