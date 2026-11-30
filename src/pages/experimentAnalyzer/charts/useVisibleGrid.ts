import { useEffect, useRef, useState } from 'react';
import type { VisibleGrid } from '../../../measure/core/colorTemp';

/**
 * How the players hand the colour–temperature chart a frame's visible-light picture (vis_N.jpg): by the
 * player's own frame index, null when that frame has none. Absent altogether on a capture that kept no
 * visible-light pictures (and on a showcase video, which never had any).
 */
export type VisibleFrameFetcher = (playerIndex: number) => Promise<Blob | null>;

// 'none' = the capture has no visible-light pictures; 'loading' = the first one is on its way; 'missing' =
// this frame has none; 'ready' = `grid` is a picture's (this frame's, or the last one read while the
// playhead moves on).
export type VisibleGridState = 'none' | 'loading' | 'missing' | 'ready';

// The grid's width. A patch is a few percent of the frame across, so this is a dozen cells of it — the
// chart reads a surface's colour, not its texture (the app's grid, colorTempPicture.ts).
const GRID_WIDTH = 240;
// The picture is decoded for the frame the playhead has RESTED on this long, not for every frame that
// goes by: a scene's colours do not change from one frame to the next as its temperatures do.
const REST_MS = 150;
const GRIDS_KEPT = 40;

const gridOf = async (blob: Blob): Promise<VisibleGrid | null> => {
  const bitmap = await createImageBitmap(blob);
  try {
    const width = Math.min(GRID_WIDTH, bitmap.width);
    const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } finally {
    bitmap.close();
  }
};

/**
 * The visible-light picture of frame `index` as a small RGBA grid, for reading the colour under each
 * thermometer. The last few are kept, so scrubbing back costs nothing; `scope` (the experiment) drops them
 * all when it changes.
 */
export function useVisibleGrid(
  scope: string,
  fetchFrame: VisibleFrameFetcher | undefined,
  index: number,
): { grid: VisibleGrid | null; state: VisibleGridState } {
  // The players hand over a new function every render: read it through a ref, not as a dependency.
  const fetchRef = useRef(fetchFrame);
  fetchRef.current = fetchFrame;
  const available = !!fetchFrame;
  const cache = useRef(new Map<number, VisibleGrid | null>());
  const [result, setResult] = useState<{ scope: string; index: number; grid: VisibleGrid | null } | null>(null);

  useEffect(() => {
    cache.current.clear();
  }, [scope]);

  useEffect(() => {
    if (!available) return;
    const kept = cache.current.get(index);
    if (kept !== undefined) {
      setResult({ scope, index, grid: kept });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      let grid: VisibleGrid | null = null;
      try {
        const blob = await fetchRef.current?.(index);
        grid = blob ? await gridOf(blob) : null;
      } catch {
        grid = null; // a frame without a picture, or one that would not decode: nothing to read
      }
      if (cancelled) return;
      cache.current.set(index, grid);
      if (cache.current.size > GRIDS_KEPT) {
        const oldest = cache.current.keys().next().value;
        if (oldest !== undefined) cache.current.delete(oldest);
      }
      setResult({ scope, index, grid });
    }, REST_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [available, scope, index]);

  if (!available) return { grid: null, state: 'none' };
  if (!result || result.scope !== scope) return { grid: null, state: 'loading' };
  if (result.grid) return { grid: result.grid, state: 'ready' };
  return { grid: null, state: result.index === index ? 'missing' : 'loading' };
}
