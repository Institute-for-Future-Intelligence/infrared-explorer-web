import useCommonStore from '../../../stores/common';
import {
  FlowShape,
  cleanFlow,
  fitFlowGrid,
  newArcAt,
  newFlowAt,
  addPathPoint,
  pathPointsAt,
  removePathPoint,
  rulerFromPath,
  rulerPath,
  withArc,
  withFlow,
  withRings,
} from '../../../measure/core/probeShapes';
import { arcOf, flowOf, isRuler, pathOf } from '../../../utils/lineProfile';
import { framePointAt, frameSizeOf } from '../../../measure/framePointer';
import { ARC_DEFAULT_RADIUS, ARC_MIN_RADIUS, FLOW_DEFAULT_RADIUS, FLOW_MIN_HALF, clamp } from './rulerStyle';

// The frame box both players draw their markers in (thermometers.tsx THERMOMETERS_WRAPPER_ID; always
// mounted, and the size of the picture).
const FRAME_BOX_ID = 'thermometers-wrapper';

// The box's own size on screen and, for a point of the page, that point in it — in the box's own frame,
// which is the frame as stored: on a capture shown turned the box is turned with it, and a shape is laid
// out, sized and kept in the stored frame (measure/framePointer.ts). Null while no frame is up.
const frameBox = (client?: { x: number; y: number } | null) => {
  const el = document.getElementById(FRAME_BOX_ID);
  const size = frameSizeOf(el);
  if (!el || !size) return null;
  const at = client ? framePointAt(el, client.x, client.y) : null;
  return { w: size.width, h: size.height, at: at ? { x: at.x, y: at.y } : null };
};

/**
 * Add a thermoprotractor ('arc') or a heat flow arrow ('flow') to the frame: at a point of the page
 * (`client`, a right-click's position) or, without one, at the frame's centre (or beside it, when the
 * frame already has lines). A new protractor is the
 * upper half circle, read from the right (A, 0°) round to the left (B, 180°); a new arrow reads a square.
 * Sized from the frame as it is on screen — the shape is a circle or a square on the picture, so its two radii are
 * different fractions of the frame's width and height — and nudged inside it (the app's newArcAt /
 * newFlowAt). Nothing is added once the experiment holds its cap of lines, or while no frame is up.
 */
export const addShapedLine = (expId: string, kind: 'arc' | 'flow', client?: { x: number; y: number } | null) => {
  const box = frameBox(client);
  if (!box) return;
  const { w, h } = box;
  // Without a point (the toolbar's buttons): the centre for the first line, then a step to one side and
  // the other by turns, so two markers added one after the other do not land on the same centre — where
  // the one on top would take every press meant for the one under it, its right-click menu included.
  const count = useCommonStore.getState().experimentMap.get(expId)?.profileLines?.length ?? 0;
  const turn = count % 5;
  const step = turn === 0 ? 0 : (turn % 2 === 1 ? 1 : -1) * Math.ceil(turn / 2);
  const x = box.at ? clamp(box.at.x, 0, w) : w / 2 + step * 0.12 * w;
  const y = box.at ? clamp(box.at.y, 0, h) : h / 2 + step * 0.09 * h;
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
  const box = frameBox();
  const changed = { ...flow, ...patch };
  const next = cleanFlow(box ? fitFlowGrid(changed, box.w, box.h) : changed);
  if (!next) return;
  store.updateProfileLine(expId, { ...line, ...withFlow(next) });
};

/**
 * Give a thermoprotractor another number of rings — concentric arcs inside its own, evenly spaced toward
 * its centre (each can then be dragged by its own handle), each read over the same angle (the app's
 * withRings). T(θ) then has a curve for each, and
 * T(ρ) a dot on its curve.
 */
export const setArcRings = (expId: string, lineId: string, rings: number) => {
  const store = useCommonStore.getState();
  const line = store.experimentMap.get(expId)?.profileLines?.find((l) => l.id === lineId);
  const arc = line && arcOf(line);
  if (!line || !arc) return;
  store.updateProfileLine(expId, { ...line, ...withArc(withRings(arc, rings)) });
};

/**
 * A thermoruler's own menu rows. Add Point folds it: a joint on it at the spot nearest `client` (where the
 * menu was opened, in page px; without one, the middle of its length), to drag from there — the ruler lies
 * as it did until then. Delete Point takes out the joint nearest `client`; with its last joint gone the
 * ruler is the plain segment again (the app's addPathPoint / removePathPoint / rulerFromPath). These two
 * rows are the only way a point comes or goes: no handle or drag makes one (user, 2026-12-01 — a handle
 * that did was touched by mistake too easily on a phone's picture, and the two clients work alike).
 */
const editRulerPoints = (
  expId: string,
  lineId: string,
  client: { x: number; y: number } | null | undefined,
  edit: typeof addPathPoint,
) => {
  const store = useCommonStore.getState();
  const line = store.experimentMap.get(expId)?.profileLines?.find((l) => l.id === lineId);
  const box = frameBox(client);
  if (!line || !isRuler(line) || !box) return;
  const path = rulerPath({ x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2, path: pathOf(line) ?? undefined });
  const mid = pathPointsAt(path, [0.5])[0];
  const x = box.at ? box.at.x : mid.fx * box.w;
  const y = box.at ? box.at.y : mid.fy * box.h;
  const next = edit(path, x, y, box.w, box.h);
  if (next === path) return;
  store.updateProfileLine(expId, { ...line, ...rulerFromPath(next) });
};
export const addRulerPoint = (expId: string, lineId: string, client?: { x: number; y: number } | null) =>
  editRulerPoints(expId, lineId, client, addPathPoint);
export const deleteRulerPoint = (expId: string, lineId: string, client?: { x: number; y: number } | null) =>
  editRulerPoints(expId, lineId, client, removePathPoint);
