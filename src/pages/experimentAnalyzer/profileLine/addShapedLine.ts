import useCommonStore from '../../../stores/common';
import { FlowShape, cleanFlow, fitFlowGrid, newArcAt, newFlowAt, withFlow } from '../../../measure/core/probeShapes';
import { flowOf } from '../../../utils/lineProfile';
import { ARC_DEFAULT_RADIUS, ARC_MIN_RADIUS, FLOW_DEFAULT_RADIUS, FLOW_MIN_HALF, clamp } from './rulerStyle';

// The frame box both players draw their markers in (thermometers.tsx THERMOMETERS_WRAPPER_ID; always
// mounted, and the size of the picture).
const FRAME_BOX_ID = 'thermometers-wrapper';

/**
 * Add a thermoprotractor ('arc') or a heat flow arrow ('flow') to the frame: at a point of the page
 * (`client`, a right-click's position) or, without one, at the frame's centre (or beside it, when the
 * frame already has lines). A new protractor is the
 * upper half circle, read from the right (A, 0°) round to the left (B, 180°); a new arrow reads a circle.
 * Sized from the frame as it is on screen — the shape is a circle on the picture, so its two radii are
 * different fractions of the frame's width and height — and nudged inside it (the app's newArcAt /
 * newFlowAt). Nothing is added once the experiment holds its cap of lines, or while no frame is up.
 */
export const addShapedLine = (expId: string, kind: 'arc' | 'flow', client?: { x: number; y: number } | null) => {
  const rect = document.getElementById(FRAME_BOX_ID)?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return;
  const w = rect.width;
  const h = rect.height;
  // Without a point (the toolbar's buttons): the centre for the first line, then a step to one side and
  // the other by turns, so two markers added one after the other do not land on the same centre — where
  // the one on top would take every press meant for the one under it, its right-click menu included.
  const count = useCommonStore.getState().experimentMap.get(expId)?.profileLines?.length ?? 0;
  const turn = count % 5;
  const step = turn === 0 ? 0 : (turn % 2 === 1 ? 1 : -1) * Math.ceil(turn / 2);
  const x = client ? clamp(client.x - rect.left, 0, w) : w / 2 + step * 0.12 * w;
  const y = client ? clamp(client.y - rect.top, 0, h) : h / 2 + step * 0.09 * h;
  const short = Math.min(w, h);
  const geo =
    kind === 'arc'
      ? newArcAt(x, y, w, h, Math.max(ARC_MIN_RADIUS, short * ARC_DEFAULT_RADIUS))
      : newFlowAt(x, y, w, h, Math.max(FLOW_MIN_HALF, short * FLOW_DEFAULT_RADIUS));
  useCommonStore.getState().addShapedProfileLine(expId, geo);
};

/**
 * Change something about a heat flow arrow's region, its centre and size kept: its outline (`kind`: an
 * ellipse or a rectangle), or how its small arrows are drawn — their `arrowStyle`, how closely they are
 * set (`density`) and how large (`arrowSize`). A density is a spacing, so how many arrows the region then
 * has depends on its size on screen: its lattice is refitted to the frame as it is now (the app's
 * fitFlowGrid — the counts are kept on the shape). What says only the default is dropped again
 * (cleanFlow), so a region nobody restyled stays the four numbers it was.
 */
export const setFlowOption = (
  expId: string,
  lineId: string,
  patch: Partial<Pick<FlowShape, 'kind' | 'arrowStyle' | 'density' | 'arrowSize'>>,
) => {
  const store = useCommonStore.getState();
  const line = store.experimentMap.get(expId)?.profileLines?.find((l) => l.id === lineId);
  const flow = line && flowOf(line);
  if (!line || !flow) return;
  const rect = document.getElementById(FRAME_BOX_ID)?.getBoundingClientRect();
  const changed = { ...flow, ...patch };
  const next = cleanFlow(
    rect && rect.width > 0 && rect.height > 0 ? fitFlowGrid(changed, rect.width, rect.height) : changed,
  );
  if (!next) return;
  store.updateProfileLine(expId, { ...line, ...withFlow(next) });
};
