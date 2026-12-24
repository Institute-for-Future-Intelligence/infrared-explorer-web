import { ReactNode, useContext } from 'react';
import { LineLabelOf, useLineLabelShift } from './lineLabels';
import { f } from './rulerStyle';

/**
 * A line's label, where the layer can find it and move it (lineLabels.ts) —
 * whatever is drawn in it stands `shift` from its own place, clear of the labels that were in its way.
 * `ax`, `ay`: what it is the label of — the middle of its line, the centre of its protractor or region —
 * in the coordinates it is drawn in; it steps away from that. `slide`: for a label that lies along its
 * line (the x of the coordinates it is drawn in), how far the line runs each way from (ax, ay) — it slides
 * along that before it steps away. `id`: the line's, where no marker says it (LineLabelOf).
 */
const HungLabel = ({
  id,
  ax,
  ay,
  slide,
  children,
}: {
  id?: string;
  ax: number;
  ay: number;
  slide?: number;
  children: ReactNode;
}) => {
  const of = useContext(LineLabelOf);
  const line = id ?? of;
  const shift = useLineLabelShift(line);
  return (
    <g
      data-line-label={line ?? undefined}
      data-ax={ax}
      data-ay={ay}
      data-slide={slide}
      transform={shift ? `translate(${f(shift.x)},${f(shift.y)})` : undefined}
    >
      {children}
    </g>
  );
};

export default HungLabel;
