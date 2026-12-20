import { useLayoutEffect, useRef, useState } from 'react';

/**
 * A box and how tall it is on screen, as it changes (0 until it is laid out): a chart's value axis is made
 * for the height its plot has (stripValueAxis.ts) — a sensor's strip under T(t), and the dT/dt chart.
 */
export const useBoxHeight = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, height };
};
