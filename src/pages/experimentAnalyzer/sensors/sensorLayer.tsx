import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { debounce } from 'lodash';
import { doc, updateDoc } from 'firebase/firestore';
import useCommonStore from '../../../stores/common';
import { firebaseDatabase } from '../../../services/firebase';
import { LineplotData } from '../../../types';
import { seriesColor } from '../../../utils/constants';
import { FRAME_TURN_ATTR, framePointAt, frameSizeOf, frameTurnOf } from '../../../measure/framePointer';
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import {
  SENSOR_SPECS,
  VirtualSensor,
  cleanSensors,
  dragSensorPoint,
  dragSensorProbe,
  moveSensor,
  placedAs,
  resizeSensorProbe,
  resizeSensorRing,
  sensorProbes,
  sensorsToKeep,
} from '../../../measure/core/virtualSensors';
import { confirmDelete } from '../thermometers/playerContextMenu';
import SensorMarker, { SensorGrip } from './sensorMarker';
import SensorLibrary from './sensorLibrary';
import SensorSettings from './sensorSettings';
import SensorMenu, { SensorMenuAt } from './sensorMenu';
import { calibrationOf, frameOf, labelReading, liveReading, probeReadouts, ringReadouts } from './sensorReadings';
import {
  addSensor,
  hasSettings,
  removeSensor,
  sayPictureFull,
  sensorLabel,
  sensorsOf,
  updateSensor,
  useSensorUi,
  useSensors,
} from './sensorStore';
import './sensors.css';

interface Props {
  expId: string;
  /** The frame on screen (undefined until a recording's frame lands). */
  buffer?: ArrayBuffer;
  /** The sampled frames the charts share, and where the frame on screen is among them: what a rate, a
   *  speed or an energy is read from. Leave both out where the frames have no clock (a set of photos). */
  thermalData?: LineplotData | null;
  currFrameIndex?: number;
  /** Put a thermometer on the frame: the catalog lists every instrument, the four basic ones among them. */
  onAddThermometer?: () => void;
  /** The frames have no clock (a set of photos): what reads only against time cannot be had here. */
  still?: boolean;
}

const layerStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  // Nothing of the layer takes a press but the sensors' own hit shapes.
  pointerEvents: 'none',
  overflow: 'visible',
};

// The least a sensor can be dragged down to, in px of the frame on screen — and a probe's measuring area
// (a thermometer's own least).
const MIN_SPAN = 16;
// A ring sized to within this of a circle, in px of the frame on screen, is one.
const RING_SNAP = 5;
// (A ring that is a rectangle is no smaller than this across either way: it is for what is narrow.)
const MIN_AREA = 24;

// A press on any of these leaves the selected sensor selected: a sensor, and the windows that act on one.
const KEEPS_SENSOR =
  '.vsensor-hit, .ant-modal-root, .ant-popover, .ant-select-dropdown, .ant-tooltip, .ant-dropdown, .ant-dropdown-menu-submenu';

/**
 * The owner's sensors are kept on the recording (its document's `sensors`), written a moment after the
 * last change so a drag is one write. Anyone else's stay in their visit. The write does not touch
 * `updatedAt`: like the saved view, moving an instrument is not a new version of the recording.
 */
function useSensorPersistence(expId: string): void {
  const userId = useCommonStore((s) => s.user?.id);
  const ownerId = useCommonStore((s) => s.experimentMap.get(expId)?.ownerId);
  useEffect(() => {
    if (!userId || userId !== ownerId) return;
    const listOf = () => useCommonStore.getState().experimentMap.get(expId)?.sensors;
    // (With what it holds of kinds this version does not know, as it came: sensorsToKeep.)
    const kept = (raw: unknown) => sensorsToKeep(cleanSensors(raw), raw);
    let seen = listOf();
    let saved = JSON.stringify(kept(seen));
    // What the write sends is what was last SEEN on the experiment, not a re-read at the time: leaving
    // the page empties the store first, and a flush would then save an empty list over the real one.
    let latest = kept(seen);
    const save = debounce(() => {
      const next = JSON.stringify(latest);
      if (next === saved) return;
      const before = saved;
      saved = next;
      updateDoc(doc(firebaseDatabase, 'experiments', expId), { sensors: latest }).catch((e) => {
        console.error('failed to save the sensors', e);
        saved = before;
      });
    }, 800);
    const unsubscribe = useCommonStore.subscribe((state) => {
      const exp = state.experimentMap.get(expId);
      if (!exp || exp.sensors === seen) return;
      seen = exp.sensors;
      latest = kept(seen);
      save();
    });
    return () => {
      unsubscribe();
      save.flush();
    };
  }, [expId, userId, ownerId]);
}

/**
 * The virtual sensors over the frame (measure/core/virtualSensors.ts says what each is): drawn as the
 * instruments they are, each with a label that carries its live reading. A press selects one; selected, it
 * is dragged by its body or by its points — a ring is sized by the corners of the box about it (a heat flux
 * sensor made a rectangle, by its sides as well). A
 * right-click on it is its menu (sensorMenu.tsx) — settings, delete, and on a differential thermometer one more probe and each probe's measuring area; a
 * double-click is its settings, and Delete takes the selected one off. A differential thermometer's
 * probes each have their own handle — eight more on one that reads an area. Always mounted by both players — it also
 * holds the two windows sensors are added and set up in, which the toolbar and the log chart open.
 */
const SensorLayer = ({ expId, buffer, thermalData, currFrameIndex, onAddThermometer, still }: Props) => {
  const sensors = useSensors(expId);
  const unit = useCommonStore((s) => s.temperatureUnit);
  const selectedId = useSensorUi((s) => s.selectedId);
  const hoveredId = useSensorUi((s) => s.hoveredId);
  const select = useSensorUi((s) => s.select);
  const hover = useSensorUi((s) => s.hover);
  const openSettings = useSensorUi((s) => s.openSettings);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [turn, setTurn] = useState<PictureRotation>(0);
  // The sensor whose right-click menu is open, and where.
  const [menuAt, setMenuAt] = useState<SensorMenuAt | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);

  useSensorPersistence(expId);

  // The layer's own size in px (before any turn of the frame box), and that turn — which changes the
  // box's attribute and not always its size, so the attribute is watched as well.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const measure = () => setTurn(frameTurnOf(svg));
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r) return;
      setSize((s) => (s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }));
      measure();
    });
    ro.observe(svg);
    const box = svg.closest(`[${FRAME_TURN_ATTR}]`);
    const mo = box ? new MutationObserver(measure) : null;
    if (box) mo?.observe(box, { attributes: true, attributeFilter: [FRAME_TURN_ATTR] });
    measure();
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, []);

  // A sensor asked for by a key of the toolbar, which has neither the frame's size nor what it shows.
  const pendingAdd = useSensorUi((s) => s.pendingAdd);
  useEffect(() => {
    if (!pendingAdd) return;
    useSensorUi.getState().requestAdd(null);
    const view = frameSizeOf(svgRef.current) ?? { width: 360, height: 480 };
    if (!addSensor(expId, pendingAdd, view, frameOf(buffer))) sayPictureFull();
  }, [pendingAdd, expId, buffer]);

  // Another recording: nothing of the last one's stays selected or open.
  useEffect(() => {
    const ui = useSensorUi.getState();
    ui.select(null);
    ui.hover(null);
    ui.openSettings(null);
    ui.openLibrary(false);
    ui.requestAdd(null);
    setMenuAt(null);
  }, [expId]);

  // The measuring area of the selected sensor a point of the screen is inside, if any. The inside of an
  // area takes no press (what is under it stays workable), so a right-click there is placed by where it is.
  const areaAt = useCallback(
    (e: MouseEvent): { id: string; probe: number } | null => {
      const svg = svgRef.current;
      const id = useSensorUi.getState().selectedId;
      const target = e.target as Element | null;
      if (!svg || !id || !target || target.closest?.('.vsensor-hit')) return null;
      if (!svg.parentElement?.contains(target)) return null;
      const sensor = sensorsOf(expId).find((s) => s.id === id);
      if (!sensor) return null;
      const at = framePointAt(svg, e.clientX, e.clientY);
      const probe = sensorProbes(sensor).findIndex((p) => {
        if (!p.area) return false;
        const u = (at.fx - p.x) / (p.area.w / 2);
        const v = (at.fy - p.y) / (p.area.h / 2);
        return p.area.shape === 'ellipse' ? u * u + v * v <= 1 : Math.abs(u) <= 1 && Math.abs(v) <= 1;
      });
      return probe < 0 ? null : { id, probe };
    },
    [expId],
  );

  // A right-click INSIDE a measuring area of the selected sensor is that probe's menu too: caught on its
  // way down, before the player's own menu hears of it.
  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const hit = areaAt(e);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      setMenuAt({ ...hit, x: e.clientX, y: e.clientY });
    };
    document.addEventListener('contextmenu', onContext, true);
    return () => document.removeEventListener('contextmenu', onContext, true);
  }, [areaAt]);

  const askDelete = (sensor: VirtualSensor) =>
    confirmDelete(`Delete this ${SENSOR_SPECS[sensor.kind].name.toLowerCase()}?`, () => removeSensor(expId, sensor.id));
  const askDeleteRef = useRef(askDelete);
  askDeleteRef.current = askDelete;

  // A press anywhere else lets go of the selected sensor; Delete takes it off, Escape lets go of it.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.(KEEPS_SENSOR)) return;
      // The right button inside one of its measuring areas is on its way to that probe's menu.
      if (e.button === 2 && areaAt(e)) return;
      useSensorUi.getState().select(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const id = useSensorUi.getState().selectedId;
      if (!id) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      // …or a key meant for an open window: the library, a sensor's settings, a confirm.
      const ui = useSensorUi.getState();
      if (ui.libraryOpen || ui.settingsId || el?.closest?.('.ant-modal-root')) return;
      if (e.key === 'Escape') {
        useSensorUi.getState().select(null);
        return;
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const sensor = useCommonStore
        .getState()
        .experimentMap.get(expId)
        ?.sensors?.find((s) => s.id === id);
      if (!sensor) return;
      e.preventDefault();
      askDeleteRef.current(sensor);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expId, areaAt]);

  const startDrag = (
    e: ReactPointerEvent,
    start: VirtualSensor,
    grip: SensorGrip,
    handle?: { x: number; y: number },
  ) => {
    if (e.button === 2) return; // a right-click opens its menu (onContextMenu)
    e.preventDefault();
    select(start.id);
    // Its menu, left open by a pick in it (a shape shows on the frame at once), is in the way of the drag
    // that follows — and hears nothing of this press, which is kept from the page.
    setMenuAt(null);
    const svg = svgRef.current;
    if (!svg) return;
    const from = framePointAt(svg, e.clientX, e.clientY);
    // A point is carried by where it was taken hold of, not snapped to the pointer.
    const offX = handle ? handle.x / from.width - from.fx : 0;
    const offY = handle ? handle.y / from.height - from.fy : 0;

    const onMove = (ev: PointerEvent) => {
      const at = framePointAt(svg, ev.clientX, ev.clientY);
      const fx = at.fx + offX;
      const fy = at.fy + offY;
      const drag = (s: VirtualSensor, which: 1 | 2, x: number, y: number) =>
        dragSensorPoint(s, which, x, y, at.width, at.height, MIN_SPAN);
      let next: VirtualSensor;
      if (grip === 'body') next = moveSensor(start, at.fx - from.fx, at.fy - from.fy);
      else if (typeof grip === 'object' && 'frame' in grip) {
        // A handle on the box about a ring: it sizes a ring sensor about its centre, each way on its own —
        // and a heat flux sensor, which is a region, from the corner (or side) opposite, which stays.
        const least = start.rect ? MIN_AREA / 2 : MIN_SPAN;
        next = resizeSensorRing(start, grip.sx, grip.sy, fx, fy, at.width, at.height, least, RING_SNAP);
      } else if (typeof grip === 'object') {
        // One probe of several: the probe itself, or a handle on its measuring area.
        next =
          grip.sx || grip.sy
            ? resizeSensorProbe(start, grip.probe, grip.sx ?? 0, grip.sy ?? 0, fx, fy, at.width, at.height, MIN_AREA)
            : dragSensorProbe(start, grip.probe, fx, fy, at.width, at.height, MIN_SPAN);
      } else if (grip === 'p1') next = drag(start, 1, fx, fy);
      else if (grip === 'p2') next = drag(start, 2, fx, fy);
      else if (grip === 'c12') {
        // A box's other two corners: each moves one side of the first corner and one of the second.
        const s = drag(start, 1, fx, start.y1);
        next = drag(s, 2, s.x2, fy);
      } else {
        const s = drag(start, 2, fx, start.y2);
        next = drag(s, 1, s.x1, fy);
      }
      // What was set up meanwhile (the settings window stays usable) is kept: only the place is the drag's.
      const live = useCommonStore
        .getState()
        .experimentMap.get(expId)
        ?.sensors?.find((s) => s.id === start.id);
      if (!live) return;
      updateSensor(expId, placedAs(live, next));
    };
    // touch-action:none is unreliable on SVG sub-elements: stop the page scrolling under a touch drag.
    const onTouchMove = (ev: TouchEvent) => ev.preventDefault();
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      document.removeEventListener('touchmove', onTouchMove);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
  };

  const frame = frameOf(buffer);
  const cal = calibrationOf(sensors);
  const laidOut = size.w > 0 && size.h > 0;
  // The selected one last: on top, so its handles are never under another sensor.
  const order = sensors
    .map((sensor, place) => ({ sensor, place }))
    .sort((p, q) => Number(p.sensor.id === selectedId) - Number(q.sensor.id === selectedId));

  return (
    <>
      <svg ref={svgRef} className="vsensor-layer" style={layerStyle}>
        {laidOut &&
          order.map(({ sensor, place }) => {
            const reading = liveReading(sensor, frame, cal, thermalData, currFrameIndex);
            return (
              <SensorMarker
                key={sensor.id}
                sensor={sensor}
                name={sensorLabel(sensor, place)}
                color={seriesColor(sensor, place)}
                readout={labelReading(sensor, reading.values, cal, unit)}
                pointNotes={
                  probeReadouts(sensor, reading.values, cal, unit) ?? ringReadouts(sensor, reading.values, cal, unit)
                }
                reading={reading}
                w={size.w}
                h={size.h}
                frameW={frame?.width ?? 120}
                frameH={frame?.height ?? 160}
                frame={frame}
                turn={turn}
                selected={sensor.id === selectedId}
                hovered={sensor.id === hoveredId}
                onGrip={(e, grip, handle) => startDrag(e, sensor, grip, handle)}
                onHover={(over) => hover(over ? sensor.id : null)}
                onSettings={() => {
                  select(sensor.id);
                  // (A kind with nothing to set up has no settings: its menu holds everything it has.)
                  if (hasSettings(sensor.kind)) openSettings(sensor.id);
                }}
                onMenu={(e, probe) => {
                  select(sensor.id);
                  setMenuAt({ id: sensor.id, probe, x: e.clientX, y: e.clientY });
                }}
              />
            );
          })}
      </svg>
      <SensorMenu
        expId={expId}
        at={menuAt}
        view={size}
        frame={frame}
        thermalData={thermalData}
        currFrameIndex={currFrameIndex}
        onDelete={askDelete}
        onClose={closeMenu}
      />
      <SensorLibrary
        expId={expId}
        layerRef={svgRef}
        buffer={buffer}
        onAddThermometer={onAddThermometer}
        noClock={still || (!!thermalData && thermalData.arrayBuffer.length < 2)}
      />
      <SensorSettings expId={expId} buffer={buffer} view={size} />
    </>
  );
};

export default SensorLayer;
