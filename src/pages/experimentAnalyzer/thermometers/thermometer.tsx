import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DraggableCore, DraggableCoreProps, DraggableData, DraggableEvent } from 'react-draggable';
import React from 'react';

// react-draggable is a class component whose props are all flagged required under the
// resolved @types/react; cast to partial so JSX defaults apply (runtime behavior unchanged).
// Its CORE, which only follows the press (mouse and touch alike, `cancel`, the Ctrl-press rule) and keeps
// no position of its own: the probe stands where the store has it, and a drag writes the store on every
// move. The full Draggable moved the node by the pointer's travel ON SCREEN, which is not the node's own
// frame once the frame is shown turned (measure/framePointer.ts) — a probe dragged right went down.
const DraggableBox = DraggableCore as unknown as React.ComponentType<Partial<DraggableCoreProps>>;
import { MeasuringAreaType, Thermometer } from '../../../types';
import useCommonStore from '../../../stores/common';
import { displayTemp, displayTempDelta, temperatureSymbol } from '../../../utils/helpers';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { seriesColor as seriesColorOf } from '../../../utils/constants';
import { isToggleClick } from '../frameItemSelection';
import { framePointAt, turnedCursor } from '../../../measure/framePointer';
import { useFrameRotation } from '../../../measure/frameRotation';

const DEFAULT_AREA = 0.15; // fractional default size when switching to a measuring area
const HANDLE_SIZE = 8; // px – measuring-area resize handle
const MIN_AREA_PX = 24; // px – smallest measuring area while dragging a handle

// 8 selection handles: 4 corners (resize width+height) + 4 edge midpoints (resize one axis).
// dx/dy ∈ {-1,0,1} mark the handle's position on the box edge and which dimension(s) it drives.
// Thermometer glyph (28×36 viewBox): the capsule tube + bulb merged into ONE silhouette path — a
// single path, not stacked tube/bulb shapes, so the double-stroke outline shows no seam where they
// would intersect. The bulb centre (14, 26.5) is the probe's measured point (see the -22px anchor
// shift in App.css). Junction maths: tube half-width 2.6 meets the r=4.6 bulb at y = 26.5 − √(4.6² − 2.6²).
const GLYPH_BULB = { cx: 14, cy: 26.5, r: 4.6 };
const GLYPH_PATH = 'M 11.4 6 A 2.6 2.6 0 0 1 16.6 6 L 16.6 22.71 A 4.6 4.6 0 1 1 11.4 22.71 Z';

const HANDLES: { dx: number; dy: number; cursor: string }[] = [
  { dx: -1, dy: -1, cursor: 'nwse-resize' },
  { dx: 0, dy: -1, cursor: 'ns-resize' },
  { dx: 1, dy: -1, cursor: 'nesw-resize' },
  { dx: 1, dy: 0, cursor: 'ew-resize' },
  { dx: 1, dy: 1, cursor: 'nwse-resize' },
  { dx: 0, dy: 1, cursor: 'ns-resize' },
  { dx: -1, dy: 1, cursor: 'nesw-resize' },
  { dx: -1, dy: 0, cursor: 'ew-resize' },
];

interface WrapperProps {
  id: string;
  index: number;
  onUpdate: (id: string, x: number, y: number) => void;
  // Δ frame-difference mode: when on, the label reads Δ<name> and the value shows this probe's reading
  // minus its reading on the reference frame (refBuffer). Off → the usual absolute temperature.
  showDiff?: boolean;
  refBuffer?: ArrayBuffer;
  // This probe is the T(t) chart's reference — the one the other series are plotted against
  // (chartSettings.line.referenceId). Its label carries a "ref" tag; its reading stays its own.
  isReference?: boolean;
}

interface ComponentProps {
  index: number;
  thermometer: Thermometer;
  onUpdate: (id: string, x: number, y: number) => void;
  showDiff?: boolean;
  refBuffer?: ArrayBuffer;
  isReference?: boolean;
}

const Wrapper = ({ id, index, onUpdate, showDiff, refBuffer, isReference }: WrapperProps) => {
  const thermometer = useCommonStore((state) => state.thermometerMap.get(id));
  if (!thermometer) return null;
  return (
    <ThermometerComponent
      index={index}
      thermometer={thermometer}
      onUpdate={onUpdate}
      showDiff={showDiff}
      refBuffer={refBuffer}
      isReference={isReference}
    />
  );
};

const ThermometerComponent = ({ thermometer, index, onUpdate, showDiff, refBuffer, isReference }: ComponentProps) => {
  const {
    id,
    name,
    x,
    y,
    value = 0,
    measuringAreaType,
    measuringAreaWidth = DEFAULT_AREA,
    measuringAreaHeight = DEFAULT_AREA,
  } = thermometer;
  // Its name: the user's, or the T-number it was given and keeps (utils/sensorIdentity). One saved without
  // a name reads by its place in the list until the list changes — the same fallback the charts use.
  const label = name?.trim() || `T${index + 1}`;
  const temperatureUnit = useCommonStore((state) => state.temperatureUnit);

  // Δ mode: read this probe on the reference frame and show (current − reference). getThermometerValue
  // decodes off the cached frame (cheap), returns Celsius. Falls back to the absolute reading until the
  // reference frame's buffer is available. `diffActive` gates the Δ prefix + delta formatting.
  let refValueC: number | null = null;
  if (showDiff && refBuffer) {
    try {
      refValueC = getThermometerValue(refBuffer, thermometer);
    } catch {
      refValueC = null;
    }
  }
  const diffActive = refValueC !== null;
  // An AI-placed probe announces itself: the position was chosen by the Lab Assistant, not the student,
  // and that provenance should be as visible as the reading. Text prefix rather than styling — it
  // survives html2canvas exports, screenshots and colour-blind viewing alike.
  const aiMark = thermometer.aiPlaced ? '✨' : '';
  // The T(t) reference says so the same way — a text tag after the name — so the frame, and a screenshot
  // of it, shows which probe the chart's differences are measured from.
  const refMark = isReference ? ' · ref' : '';
  const displayLabel = `${aiMark}${diffActive ? `Δ${label}` : label}${refMark}`;
  const labelTitle =
    [
      thermometer.aiPlaced ? 'Placed by the Lab Assistant' : '',
      isReference ? 'Reference: the T(t) chart plots the other thermometers against this one' : '',
    ]
      .filter(Boolean)
      .join(' · ') || undefined;
  const shownValue = diffActive
    ? displayTempDelta(value - (refValueC as number), temperatureUnit)
    : displayTemp(value, temperatureUnit);
  const sign = diffActive && shownValue > 0 ? '+' : '';
  // Bigger resize handles on touch so the measuring-area corners/edges are grabbable with a finger.
  const isMobile = useIsMobile();
  const handleSize = isMobile ? 20 : HANDLE_SIZE;

  const selected = useCommonStore((state) => state.frameSelection.thermometers.includes(id));
  // Shared hover state (also dims the other series in the charts), not just this icon's colour.
  const hovered = useCommonStore((state) => state.hoveredThermometerId === id);
  // Live pixel size of #thermometers-wrapper, kept current by a ResizeObserver. Drives both the px
  // projection of the probe's [0,1] coords and the measuring-area box. The observer fires once the
  // wrapper first has a box and again on every size change (image load, window resize, chart/rail
  // toggles, clip-aspect switches), so we never guess with a fixed delay and the probe can't drift
  // off-frame — replacing the old 500ms timer + window-resize-only re-projection + remount hack.
  const [wrapperSize, setWrapperSize] = useState<{ w: number; h: number } | null>(null);

  // bypass warning: https://github.com/react-grid-layout/react-draggable/issues/749
  const nodeRef = React.useRef(null);

  const wrapperRef = useRef<HTMLElement | null>(null);
  // Active document listeners during a handle drag; torn down on mouseup or on unmount.
  const resizeCleanup = useRef<(() => void) | null>(null);
  // The player's current onUpdate, for a handle drag's document listeners: they outlive the render that
  // started them, and the player's callback reads the frame that is on screen now (playback may be running).
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useLayoutEffect(() => {
    const wrapper = document.getElementById('thermometers-wrapper');
    if (!wrapper) return;
    wrapperRef.current = wrapper;
    const measure = () => setWrapperSize({ w: wrapper.clientWidth, h: wrapper.clientHeight });
    measure(); // synchronous first read; the observer re-fires the moment the image lays out
    const ro = new ResizeObserver(measure);
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, []);

  // Tear down any in-flight handle-drag listeners if the thermometer unmounts mid-resize.
  useEffect(() => () => resizeCleanup.current?.(), []);
  // A drag of the whole probe: how far the probe point stood from the pointer when it was pressed (px of
  // the wrapper's own box), and whether the pointer has moved since.
  const dragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  // Which way up the frame is shown: the handles' cursors point the way they pull on screen.
  const frameTurn = useFrameRotation((s) => s.rotation);

  if (!wrapperSize || wrapperSize.w === 0) return null;
  // Where the probe stands, from the store alone: re-projected whenever wrapperSize changes (no remount),
  // and following a drag because the drag writes the store on every move.
  const position = { x: x * wrapperSize.w, y: y * wrapperSize.h };

  // State accent for the glyph outline + measuring-area border: the selected amber wins over hover teal
  // (--ifi-teal-dk) — the pointer is still over a probe right after clicking it, so letting hover win
  // hid the selection exactly when the user looks for it. Concrete values, not var()/CSS classes:
  // html2canvas rasterizes the inline SVG standalone, so the colour is safest resolved inline.
  const accent = selected ? '#ffc53d' : hovered ? '#1fb6a6' : '#ffffff';
  // Mercury colour = this probe's series colour in the T(t)/T(x)/T(y) charts (see chartColorKey).
  const seriesColor = seriesColorOf(thermometer, index);

  const onPointerEnter = () => useCommonStore.getState().hoverThermometer(id);
  const onPointerLeave = () => useCommonStore.getState().hoverThermometer(null);

  // The pointer of a drag, as a point of the wrapper's own box — the frame as stored, whichever way up it
  // is shown (measure/framePointer.ts). The core reports it in px from its offset parent's box on screen
  // (mouse or the touch it is following); that is put back into a point of the screen first.
  const pointerOf = (data: DraggableData) => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return null;
    const parent = (data.node.offsetParent as HTMLElement | null) ?? wrapper;
    const from = parent.getBoundingClientRect();
    return framePointAt(wrapper, data.x + from.left - parent.scrollLeft, data.y + from.top - parent.scrollTop);
  };
  const onDragStart = (data: DraggableData) => {
    const p = pointerOf(data);
    dragRef.current = p ? { dx: p.x - x * p.width, dy: p.y - y * p.height, moved: false } : null;
  };
  // Where the drag has the probe, written to the store on every move and again on release — not on release
  // alone: onUpdate re-reads the probe from the frame on screen, so its own reading and every chart that
  // plots it (T(t), T(x), T(y), colour against temperature) follow the probe while it is still being dragged.
  // The probe keeps the offset from the pointer it was pressed at, and stays inside the frame (its last
  // pixel: a fraction of exactly 1 is one past the grid).
  const onDragMove = (_e: DraggableEvent, data: DraggableData) => {
    const drag = dragRef.current;
    const p = pointerOf(data);
    if (!drag || !p || p.width <= 0 || p.height <= 0) return;
    drag.moved = true;
    const px = Math.min(Math.max(p.x - drag.dx, 0), Math.max(0, p.width - 1));
    const py = Math.min(Math.max(p.y - drag.dy, 0), Math.max(0, p.height - 1));
    onUpdate(id, px / p.width, py / p.height);
  };
  const onDragStop = (e: DraggableEvent, data: DraggableData) => {
    // A press that never moved leaves the probe exactly where it is (and re-reads it, as a drop does).
    if (dragRef.current?.moved) onDragMove(e, data);
    else onUpdate(id, x, y);
    dragRef.current = null;
  };

  const showArea = measuringAreaType === MeasuringAreaType.Rectangle || measuringAreaType === MeasuringAreaType.Ellipse;
  const areaW = (measuringAreaWidth ?? DEFAULT_AREA) * wrapperSize.w;
  const areaH = (measuringAreaHeight ?? DEFAULT_AREA) * wrapperSize.h;

  // Drag a selection handle to resize the measuring area. The box stays centred on the
  // thermometer, so the new size = twice the cursor's distance from the centre, clamped to a
  // minimum and to the wrapper bounds, then stored as [0,1] fractions. Works for both mouse and
  // touch (the handles are grabbable with a finger on phones).
  const startResize = (e: React.MouseEvent | React.TouchEvent, dx: number, dy: number) => {
    const isTouch = 'touches' in e;
    if (!isTouch && (e as React.MouseEvent).button !== 0) return; // ignore right/middle click so the menu still opens
    e.stopPropagation(); // don't let react-draggable start a mouse move (the `cancel` prop covers touch)
    // On touch, preventDefault is a no-op here (React's touchstart listener is passive) and would warn;
    // scroll suppression on touch comes from touch-action:none + the non-passive touchmove listener below.
    if (!isTouch) e.preventDefault();
    // The handles only show on a selected probe; resizing one keeps whatever else is selected with it.
    useCommonStore.getState().selectFrameItem('thermometers', id, 'ensure');

    const wrapper = wrapperRef.current ?? document.getElementById('thermometers-wrapper');
    const node = nodeRef.current as HTMLElement | null;
    if (!wrapper || !node) return;

    // Re-read the wrapper + node rects on EVERY move (not once at drag start): the analyzer page now
    // scrolls, so a wheel mid-resize would otherwise compare live cursor coords against stale rects and
    // jump the measuring area. (Mirrors annotations.tsx's per-move getBoundingClientRect.) Both points are
    // taken in the wrapper's own box — the frame as stored — so a handle that widens the area widens it
    // whichever way up the frame is shown (measure/framePointer.ts).
    const apply = (clientX: number, clientY: number) => {
      const c = node.getBoundingClientRect(); // 1px node → its centre is the thermometer point
      const center = framePointAt(wrapper, c.left + c.width / 2, c.top + c.height / 2);
      const at = framePointAt(wrapper, clientX, clientY);
      if (at.width <= 0 || at.height <= 0) return;
      const fields: Partial<Thermometer> = {};
      if (dx !== 0) {
        const wPx = Math.min(
          Math.max(2 * Math.abs(at.x - center.x), MIN_AREA_PX),
          2 * Math.min(center.x, at.width - center.x),
        );
        fields.measuringAreaWidth = wPx / at.width;
      }
      if (dy !== 0) {
        const hPx = Math.min(
          Math.max(2 * Math.abs(at.y - center.y), MIN_AREA_PX),
          2 * Math.min(center.y, at.height - center.y),
        );
        fields.measuringAreaHeight = hPx / at.height;
      }
      useCommonStore.getState().updateThermometer(id, fields);
      // The reading is the average over the area, so it changes with the area's size: re-read it on every
      // move (at the unchanged position), and the charts follow with it.
      onUpdateRef.current(id, x, y);
    };

    const onMouseMove = (ev: MouseEvent) => apply(ev.clientX, ev.clientY);
    const onTouchMove = (ev: TouchEvent) => {
      if (!ev.touches[0]) return;
      ev.preventDefault(); // stop the page from scrolling while resizing
      apply(ev.touches[0].clientX, ev.touches[0].clientY);
    };

    const cleanup = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onUp);
      document.removeEventListener('touchcancel', onUp);
      resizeCleanup.current = null;
    };
    const onUp = () => {
      cleanup();
      onUpdateRef.current(id, x, y); // refresh the reading from the current frame at the unchanged position
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onUp);
    document.addEventListener('touchcancel', onUp);
    resizeCleanup.current = cleanup;
  };

  return (
    <DraggableBox
      nodeRef={nodeRef}
      // Don't start a whole-thermometer drag when the gesture begins on a resize handle. This is the
      // only thing that stops it on touch: react-draggable binds its touchstart listener natively in
      // the capture phase, so a handle's synthetic stopPropagation can't reach it — `cancel` (checked
      // inside react-draggable for both mouse and touch) is what makes it bail.
      cancel=".resize-handle"
      // Shift / Ctrl / ⌘-click adds the probe to the selection (or takes it out). Done here, not in onStart:
      // react-draggable never starts on a Ctrl-press (it reads it as a Mac right-click), but every press
      // reaches onMouseDown first.
      onMouseDown={(e) => {
        if (e.button !== 0 || !isToggleClick(e)) return;
        e.preventDefault(); // a Shift-click would otherwise extend a text selection across the page
        useCommonStore.getState().selectFrameItem('thermometers', id, 'toggle');
      }}
      onStart={(e, data) => {
        if (isToggleClick(e)) return false; // toggled in onMouseDown; such a click doesn't drag the probe
        useCommonStore.getState().selectFrameItem('thermometers', id);
        onDragStart(data);
      }}
      onDrag={onDragMove}
      onStop={onDragStop}
    >
      <div
        ref={nodeRef}
        className={`draggable-div${selected ? ' draggable-div--selected' : ''}`}
        // Where the store has the probe, in the wrapper's own px (see `position`).
        style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        // Right-click selects this thermometer — keeping a multi-selection it's part of, so the menu can
        // delete them all — then keeps bubbling to the player's Dropdown, which opens the menu.
        onContextMenu={() => useCommonStore.getState().selectFrameItem('thermometers', id, 'ensure')}
      >
        <div style={{ position: 'relative' }}>
          {showArea && (
            <div
              style={{
                position: 'absolute',
                left: -areaW / 2,
                top: -areaH / 2,
                width: areaW,
                height: areaH,
                // Selected: a solid, thicker amber border instead of the dashes, so it reads at a glance.
                border: selected ? `2px solid ${accent}` : `1.5px dashed ${accent}`,
                // Square corners on purpose: rawAreaAverageCelsius samples the full square grid
                // (only the ellipse is shape-masked), so rounding the drawn corners would exclude
                // pixels visually that the average still includes.
                borderRadius: measuringAreaType === MeasuringAreaType.Ellipse ? '50%' : 0,
                // faint fill so the area reads against the image (amber-tinted while selected)
                backgroundColor: selected ? 'rgba(255, 197, 61, 0.14)' : 'rgba(255, 255, 255, 0.1)',
                boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.28)', // dark rim so the white dashes read on bright areas
                pointerEvents: 'none',
              }}
            >
              {selected &&
                HANDLES.map((h) => (
                  <div
                    key={`${h.dx},${h.dy}`}
                    className="resize-handle"
                    onMouseDown={(e) => startResize(e, h.dx, h.dy)}
                    onTouchStart={(e) => startResize(e, h.dx, h.dy)}
                    style={{
                      position: 'absolute',
                      width: handleSize,
                      height: handleSize,
                      left: (h.dx < 0 ? 0 : h.dx > 0 ? areaW : areaW / 2) - handleSize / 2,
                      top: (h.dy < 0 ? 0 : h.dy > 0 ? areaH : areaH / 2) - handleSize / 2,
                      background: '#fff',
                      border: '1px solid rgba(0, 0, 0, 0.35)',
                      borderRadius: '50%',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
                      pointerEvents: 'auto',
                      touchAction: 'none',
                      cursor: turnedCursor(h.cursor, frameTurn),
                      zIndex: 101,
                    }}
                  />
                ))}
            </div>
          )}
          <div
            className={`thermometer-component${selected ? ' thermometer-component--selected' : ''}${
              hovered && !selected ? ' thermometer-component--hovered' : ''
            }`}
          >
            {/* Modern thermometer glyph, bulb centred on the measured pixel: frosted-white body over
                a dark rim (legible on any palette), mercury in this probe's chart series colour. */}
            <svg className="thermometer-glyph" viewBox="0 0 28 36" aria-hidden="true" style={{ color: accent }}>
              {/* Halo only when selected; the inline opacity is the prefers-reduced-motion static
                  fallback that the CSS breathing animation overrides while running. (Exports never
                  contain it: the press that reaches any export control clears the selection first.) */}
              {/* Steady ring round the bulb while selected: the breathing halo alone fades to nothing
                  for most of its cycle, which is why the selection was easy to miss. */}
              {selected && (
                <circle
                  cx={GLYPH_BULB.cx}
                  cy={GLYPH_BULB.cy}
                  r={7.4}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                />
              )}
              {selected && (
                <circle
                  className="thermometer-glyph-halo"
                  cx={GLYPH_BULB.cx}
                  cy={GLYPH_BULB.cy}
                  r={6.6}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.2}
                  style={{ opacity: 0.35 }}
                />
              )}
              {/* dark rim under the frosted body; the accent outline rides the body's edge on top */}
              <path d={GLYPH_PATH} fill="none" stroke="rgba(0, 0, 0, 0.5)" strokeWidth={3.2} strokeLinejoin="round" />
              <path
                d={GLYPH_PATH}
                fill="rgba(255, 255, 255, 0.92)"
                stroke="currentColor"
                strokeWidth={selected ? 2.2 : 1.4}
                strokeLinejoin="round"
              />
              {/* mercury: same colour this probe's series has in the T(t)/T(x)/T(y) charts */}
              <line
                x1={GLYPH_BULB.cx}
                y1={12}
                x2={GLYPH_BULB.cx}
                y2={GLYPH_BULB.cy}
                stroke={seriesColor}
                strokeWidth={2.2}
                strokeLinecap="round"
              />
              <circle cx={GLYPH_BULB.cx} cy={GLYPH_BULB.cy} r={2.9} fill={seriesColor} />
            </svg>
            <div className="thermometer-pill">
              <span className="thermometer-pill-name" title={labelTitle}>
                {displayLabel}
              </span>
              <span className="thermometer-pill-value">
                {`${sign}${shownValue.toFixed(2)}`}
                <span className="thermometer-pill-unit">&nbsp;{temperatureSymbol(temperatureUnit)}</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </DraggableBox>
  );
};

export default Wrapper;
