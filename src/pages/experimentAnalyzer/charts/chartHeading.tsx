// A heading over every chart, saying what the chart is (since 2026-12-21).
//
// Until then a chart said what it is only by the title of its value axis — "ΔT₉₀ (°C)", "θ, hottest point
// (°)" — and by its chip in the row above, which sheds its words where the panel is narrow (user: "右侧的图表
// 中是否应该用表头显示每个图表都是什么？"). The heading stands in the band over the plot the axis title is
// in, on the title's own line and in the middle of the chart — it takes no row of its own (user, the same
// day: "表头是否可以居中显示，并不需要单独占一行，可以和纵轴单位水平对齐"): the chart's symbol, as on its
// chip, and what that is in words (chartNames.ts; a reading's chart: readingHeading.ts). It is the same on
// a chart laid over the player, in the light ink the rest of that chart is drawn in.
//
// Whoever mounts a chart says which chart it is (ChartHeadingFor, ChartHeadingOf); the corner menu every
// chart carries draws it (chartMenu.tsx), so no chart knows of it.
import { CSSProperties, ReactNode, createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { CHART_MARGIN } from '../../../utils/constants';
import { ExperimentGraphOption } from '../../../types';
import { ChartHeadingText, chartHeading } from './chartNames';

const Heading = createContext<ChartHeadingText | null>(null);

/** Around a chart that is a graph option. */
export const ChartHeadingFor = ({ option, children }: { option: ExperimentGraphOption; children: ReactNode }) => (
  <Heading.Provider value={chartHeading(option)}>{children}</Heading.Provider>
);

/** Around a chart of one reading, which says itself what it is (utils/readingCharts.ts). */
export const ChartHeadingOf = ({ heading, children }: { heading: ChartHeadingText; children: ReactNode }) => (
  <Heading.Provider value={heading}>{children}</Heading.Provider>
);

// The room kept clear at each end of the band: at least this much, and as much as the axis title takes.
const MIN_SIDE = 56;
const TITLE_GAP = 14;
// The band over the plot.
const BAND = CHART_MARGIN.top;

// How near the corner buttons the heading's words may come, and over how much of itself it fades out there.
const CORNER_GAP = 8;

/**
 * The heading of the chart this is drawn in, if whoever mounted the chart gave it one: in the middle of the
 * chart, on the line of its value axis's title, and cut short where the two would meet (the title is
 * measured where it is drawn; as much is kept clear at the right end, so the heading stays in the middle).
 * The chart's corner buttons come up over that end while the pointer is on the chart: where they would
 * stand on the heading's words — a narrow chart with many buttons — the heading fades out short of them
 * for as long as they show (App.css .chart-heading.gives-way), and is whole again when they go. Colors
 * inline, so a PNG of the chart carries it. It takes no press.
 */
export const ChartHeading = ({ onPlayer = false }: { onPlayer?: boolean }) => {
  const heading = useContext(Heading);
  const ref = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLSpanElement>(null);
  const [side, setSide] = useState(MIN_SIDE);
  // Where, from the heading's own left edge, the corner buttons begin — null while they are clear of its words.
  const [corner, setCorner] = useState<number | null>(null);
  // The axis title is drawn by the chart, after this and again whenever its words change (the unit, the
  // thermometer it is of, the picture's scale): measured when the chart's drawing changes, once a frame.
  const shown = !!heading;
  useLayoutEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // (The value axis's title is the label in the band over the plot; the time axis's is one too, below.)
      const at = box.getBoundingClientRect();
      let end = 0;
      box.querySelectorAll<SVGTextElement>('text.recharts-label').forEach((label) => {
        const r = label.getBoundingClientRect();
        if (r.top - at.top < BAND && r.width > 0) end = Math.max(end, r.right - at.left);
      });
      const next = Math.max(MIN_SIDE, Math.ceil(end) + TITLE_GAP);
      setSide((now) => (now === next ? now : next));
      // The corner buttons are laid out whether they show or not (chartMenu.tsx: the heading's next sibling).
      const own = ref.current?.getBoundingClientRect();
      const words = wordsRef.current?.getBoundingClientRect();
      const buttons = box.querySelector(':scope > .chart-corner')?.getBoundingClientRect();
      const reach =
        own && words && buttons && buttons.width > 0 && Math.min(words.right, own.right) > buttons.left - CORNER_GAP
          ? Math.round(buttons.left - CORNER_GAP - own.left)
          : null;
      setCorner((now) => (now === reach ? now : reach));
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const seen = new MutationObserver(soon);
    seen.observe(box, { childList: true, subtree: true, characterData: true });
    const sized = new ResizeObserver(soon);
    sized.observe(box);
    measure();
    return () => {
      seen.disconnect();
      sized.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [shown]);
  if (!heading) return null;
  const ink = onPlayer ? 'rgba(255, 255, 255, 0.9)' : '#262626';
  return (
    <div
      ref={ref}
      className={corner == null ? 'chart-heading' : 'chart-heading gives-way'}
      style={{
        ...(corner == null ? null : ({ '--chart-heading-end': `${corner}px` } as CSSProperties)),
        position: 'absolute',
        // (The axis title's baseline is 16px down the band: chartLabels renderYAxisTitle.)
        top: 3,
        left: side,
        right: side,
        textAlign: 'center',
        fontSize: 13,
        lineHeight: '18px',
        color: ink,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        pointerEvents: 'none',
        textShadow: onPlayer ? '0 0 3px rgba(0, 0, 0, 0.6)' : undefined,
      }}
      title={heading.title}
    >
      <span ref={wordsRef}>
        {heading.label && <b style={{ fontWeight: 600, marginRight: 6 }}>{heading.label}</b>}
        <span style={{ opacity: heading.label ? 0.75 : 1, fontWeight: heading.label ? 400 : 600 }}>
          {heading.title}
        </span>
      </span>
    </div>
  );
};
