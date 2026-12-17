import useCommonStore from '../../../stores/common';
import { SERIES_SHAPES, seriesColor, seriesShape } from '../../../utils/constants';
import {
  curveEmphasized,
  useEmphasizedProfileLines,
  useEmphasizedThermometers,
  useHoveredRing,
  useSeriesHover,
} from './chartEmphasis';
import { LineCurve } from './timeLineCurves';
import { useEmphasizedSensors, useSensorUi } from '../sensors/sensorStore';

interface Props {
  thermometersId: string[];
  // The T(t) chart's reference thermometer (chartSettings.line.referenceId), if any: its chip is tagged
  // "ref" — it's the probe T(t) plots the others against, drawn there as the dashed zero line.
  referenceId?: string | null;
  // The line sensors' curves the charts showing are drawing (keyLineCurves), named after the thermometers:
  // T(t)'s means, T(r)'s thermorulers, T(θ)'s rings, T(ρ)'s thermoprotractors.
  curves?: LineCurve[];
  // T(t) plots the thermometers beside line sensors: the two kinds then stand out and fade against each
  // other here, as their curves do on that chart.
  curvesWithThermometers?: boolean;
  // The virtual sensors with a curve of their own on a chart showing (sensorProfiles profiledSensors): on
  // T(r) the gradient ruler, the front, the edge and the width sensor, on T(θ) the ring. Named last, each
  // by its name on the frame; a chip follows its sensor's emphasis and hovers it.
  sensors?: { id: string; name: string; color: string }[];
}

// A short coloured line with the series' marker centred on it — bridges the T(t) line encoding and the
// T(x)/T(y) scatter symbols, so a single swatch identifies a thermometer across all three plots.
const KeySwatch = ({ color, shape }: { color: string; shape: (typeof SERIES_SHAPES)[number] }) => {
  const c = 9; // centre of the 18×18 box
  const s = 4;
  let marker: JSX.Element;
  switch (shape) {
    case 'square':
      marker = <rect x={c - s} y={c - s} width={2 * s} height={2 * s} fill={color} />;
      break;
    case 'triangle':
      marker = <polygon points={`${c},${c - s} ${c - s},${c + s} ${c + s},${c + s}`} fill={color} />;
      break;
    case 'diamond':
      marker = <polygon points={`${c},${c - s} ${c + s},${c} ${c},${c + s} ${c - s},${c}`} fill={color} />;
      break;
    case 'cross':
      marker = (
        <g stroke={color} strokeWidth={2}>
          <line x1={c - s} y1={c} x2={c + s} y2={c} />
          <line x1={c} y1={c - s} x2={c} y2={c + s} />
        </g>
      );
      break;
    default:
      marker = <circle cx={c} cy={c} r={s} fill={color} />;
  }
  return (
    <svg width={18} height={18} viewBox="0 0 18 18" aria-hidden>
      <line x1={1} y1={c} x2={17} y2={c} stroke={color} strokeWidth={2} />
      {marker}
    </svg>
  );
};

// A line sensor's sample: its curve's own stroke, dash and all — a thermoprotractor's rings are one colour
// and a dash each — wide enough for the longest ring dash to repeat.
const CurveSwatch = ({ color, dash }: { color: string; dash?: string }) => (
  <svg width={28} height={18} viewBox="0 0 28 18" aria-hidden>
    <line x1={1} y1={9} x2={27} y2={9} stroke={color} strokeWidth={2} strokeDasharray={dash} />
  </svg>
);

// One shared colour key for the thermometer-coloured plots (T(t), T(x), T(y)). It replaces the per-plot
// legend that used to eat the T(t) chart's height: the T1…T7 colour↔thermometer mapping is identical
// across those plots, so it's shown once above the grid instead of inside each chart. Colour/shape are
// the thermometer's own (utils/constants seriesColor / seriesShape), as on the scatter symbols and the T(t)
// lines, and stay with it when another is deleted. Hovering a chip emphasises that thermometer across every plot — the same hover
// channel the image's thermometer list uses (hoveredThermometerId) — and the chips of the thermometers
// selected on the frame stay emphasised, like their series.
// The line sensors' curves are named in the same row, after the thermometers — the means T(t) draws, and
// T(r)'s, T(θ)'s and T(ρ)'s curves (user, 2026-12-07 / 12-08: the labels in one place, not some above the
// grid and some inside each plot): a chip follows its curve's emphasis, and hovers its line — or its one
// ring — as the curve does.
const NO_CURVES: LineCurve[] = [];
const NO_SENSORS: NonNullable<Props['sensors']> = [];

const ChartColorKey = ({
  thermometersId,
  referenceId,
  curves = NO_CURVES,
  curvesWithThermometers = false,
  sensors = NO_SENSORS,
}: Props) => {
  const thermometerMap = useCommonStore((state) => state.thermometerMap);
  const thermometerEmphasis = useEmphasizedThermometers();
  const lineEmphasis = useEmphasizedProfileLines();
  const hoveredRing = useHoveredRing();
  const hoverThermometer = useCommonStore((state) => state.hoverThermometer);
  const lineHover = useSeriesHover('profileLine');
  const sensorEmphasis = useEmphasizedSensors();
  const hoverSensor = useSensorUi((s) => s.hover);
  // (They share T(r) / T(θ) with the lines: either standing out fades the other, as on the chart.)
  const sensorsEmphasis =
    sensorEmphasis != null && sensors.some((s) => sensorEmphasis.has(s.id)) ? sensorEmphasis : null;
  // A line selected or hovered on the frame counts here only if one of its curves is named here.
  const curvesEmphasis = lineEmphasis != null && curves.some((c) => lineEmphasis.has(c.line.id)) ? lineEmphasis : null;
  // Sharing T(t), either kind standing out fades the other, as on the chart.
  const thermometersFade = thermometerEmphasis != null || (curvesWithThermometers && curvesEmphasis != null);
  const curvesFade =
    curvesEmphasis != null || sensorsEmphasis != null || (curvesWithThermometers && thermometerEmphasis != null);
  const sensorsFade = sensorsEmphasis != null || curvesEmphasis != null;

  const items = thermometersId
    .map((id, i) => ({ id, thermometer: thermometerMap.get(id), i }))
    .filter((x) => x.thermometer !== undefined)
    .map(({ id, thermometer, i }) => ({
      id,
      name: thermometer?.name?.trim() || `T${i + 1}`,
      color: seriesColor(thermometer, i),
      shape: seriesShape(thermometer, i),
    }));

  if (items.length === 0 && curves.length === 0 && sensors.length === 0) return null;

  return (
    <div className="chart-color-key" role="list" aria-label="Sensor color key">
      {items.map((it) => (
        <span
          key={it.id}
          role="listitem"
          className="chart-color-key-item"
          style={{ opacity: thermometersFade && !thermometerEmphasis?.has(it.id) ? 0.35 : 1 }}
          onMouseEnter={() => hoverThermometer(it.id)}
          onMouseLeave={() => hoverThermometer(null)}
        >
          <KeySwatch color={it.color} shape={it.shape} />
          <span className="chart-color-key-label">{it.name}</span>
          {it.id === referenceId && (
            <span className="chart-color-key-ref" title="Reference: T(t) plots the other thermometers against this one">
              ref
            </span>
          )}
        </span>
      ))}
      {curves.map((curve) => (
        <span
          key={curve.key}
          role="listitem"
          className="chart-color-key-item"
          style={{
            opacity:
              curvesFade && !curveEmphasized(curvesEmphasis, hoveredRing, curve.line.id, curve.hoverRing) ? 0.35 : 1,
          }}
          onMouseEnter={(e) => lineHover.enterRing(curve.line.id, curve.hoverRing, e)}
          onMouseLeave={lineHover.leave}
        >
          <CurveSwatch color={curve.color} dash={curve.dash} />
          <span className="chart-color-key-label">{curve.name}</span>
        </span>
      ))}
      {sensors.map((sensor) => (
        <span
          key={`sensor_${sensor.id}`}
          role="listitem"
          className="chart-color-key-item"
          style={{ opacity: sensorsFade && !sensorsEmphasis?.has(sensor.id) ? 0.35 : 1 }}
          onMouseEnter={() => hoverSensor(sensor.id)}
          onMouseLeave={() => hoverSensor(null)}
        >
          <CurveSwatch color={sensor.color} />
          <span className="chart-color-key-label">{sensor.name}</span>
        </span>
      ))}
    </div>
  );
};

export default ChartColorKey;
