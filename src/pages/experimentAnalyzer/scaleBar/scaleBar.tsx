import { CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, SyntheticEvent } from 'react';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import { temp01ToCss } from '../../../utils/colormap';
import { normalizePaletteName, paletteGradientCss } from '../../../utils/palette';
import useCommonStore from '../../../stores/common';
import { displayTemp, temperatureSymbol } from '../../../utils/helpers';
import { ScaleRange, steppedScaleEnd, typedScaleEnd, withScaleEnd } from '../../../utils/scaleLock';
import { TemperatureUnit } from '../../../types';

/**
 * The scale's lock, where the player offers one (utils/scaleLock.ts; the capture app's padlock on its
 * scale strip). The bar draws the padlock at its right end and, while the lock is in force, lets its two
 * end temperatures be set — the app's number wheels, as a page has them: typed, stepped with the arrow
 * keys, or rolled with the mouse wheel.
 *
 * The ends stand as steppers when the padlock is closed, and go back to the bar's plain numbers at the
 * first press anywhere else; a click on either number brings the steppers back (user, 2026-12-08). The
 * padlock itself carries no tooltip (same day).
 */
export interface ScaleLockControl {
  /** The range kept with the experiment (°C); null while the padlock is open. */
  range: ScaleRange | null;
  /** Whether the picture on screen is painted over it. On a view it does not reach it is kept, not in force. */
  inForce: boolean;
  /** Why the padlock cannot act on the view on screen (it is dimmed; the player says this when it is
   *  clicked); absent = it can. */
  blocked?: string | null;
  /** The padlock was clicked where it can act; `shown` is the range the bar was showing. */
  onToggle: (shown: ScaleRange) => void;
  /** An end was set: the whole range as it now stands. */
  onChange: (next: ScaleRange) => void;
}

interface Props {
  buffer?: ArrayBuffer;
  // The resolved FLIR palette key of the baked frames (see utils/palette). When known, the bar draws that
  // exact ramp so its colours line up with the image; when null/unknown it falls back to the approximate
  // HSL ramp below and flags the strip "approx.".
  paletteName?: string | null;
  // The range the picture was PAINTED over, when that is not the frame's own coldest → warmest: a
  // camera-timed recording's infrared view is painted here over the range the camera coloured the frame
  // over (utils/frameIndex frameScaleOf), and the bar must read the same ends as the picture. Absent /
  // null: the frame's own min / max, as for every baked render.
  paintedRange?: { min: number; max: number } | null;
  // The padlock (image player only). Absent: a bar with no lock, as on a showcase video, whose colours
  // are baked into its mp4.
  lock?: ScaleLockControl;
  // A click on the ramp opens the palette picker (image player only; utils/palettePick.ts) — the app's
  // tap on its colour scale. The player says why where the picture cannot be painted in another palette.
  onPalette?: () => void;
}

const GRADIENT_STOPS = 12;
// Fallback ramp when the experiment's real FLIR palette isn't known (see utils/palette). Blue→red HSL
// (hue 240→0, the app's own 3D-surface / isotherm-legend ramp) — a rough stand-in that roughly tracks the
// common rainbow palette but does NOT match iron / lava / etc. Left (cold, t=0) → right (hot, t=1).
const HSL_FALLBACK_GRADIENT = `linear-gradient(to right, ${Array.from({ length: GRADIENT_STOPS + 1 }, (_, i) =>
  temp01ToCss(i / GRADIENT_STOPS),
).join(', ')})`;

const pill: CSSProperties = {
  background: 'rgba(0,0,0,0.55)',
  borderRadius: 3,
  padding: '1px 4px',
  whiteSpace: 'nowrap',
};

// The padlock's two glyphs — the capture app's own (its PlaybackScreen ICON_LOCK / ICON_LOCK_OPEN).
const ICON_LOCK =
  'M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z';
const ICON_LOCK_OPEN =
  'M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2z';

// A press on the bar's controls is theirs: the frame under them must not take it for a click of its own.
const keep = (e: SyntheticEvent) => e.stopPropagation();

// How far a wheel must turn for one step (px). A mouse's notch is more than this in one event, and is one
// step whatever it reports; a trackpad's glide comes in small pieces, which add up to it.
const WHEEL_STEP_PX = 50;
// A − / + key held down: how long before it starts stepping on its own, and how often it then steps.
const HOLD_WAIT_MS = 400;
const HOLD_EVERY_MS = 90;

/**
 * One end of a locked scale: its temperature, to be set — the app's number wheel, as a page has one. A
 * stepper: − and + keys either side of the number (a degree a press; held, they keep going), and the
 * number itself a field — a click on it and it is typed over. The arrow keys step it too (Shift: a tenth),
 * and so does the mouse wheel over it. Every step is told at once — the picture follows it, as the app's
 * follows a rolling wheel. It is drawn as a control on purpose (framed, the keys in sight): as the bar's
 * plain label it was not seen to be one (user, 2026-12-08). A screenshot of the frame leaves the two keys
 * out and keeps the number.
 */
const ScaleEnd = ({
  end,
  range,
  unit,
  onChange,
  focused,
  onClose,
}: {
  end: 'min' | 'max';
  range: ScaleRange;
  unit: TemperatureUnit;
  onChange: (next: ScaleRange) => void;
  /** It was this end's number that was clicked to bring the steppers up: the keyboard is its. */
  focused: boolean;
  /** Escape on the number (not while it is typed in): back to the plain numbers. */
  onClose: () => void;
}) => {
  // What is being typed; null = not typing.
  const [draft, setDraft] = useState<string | null>(null);
  // The whole stepper (the wheel turns anywhere over it), and the number in it (what takes the focus).
  const frameRef = useRef<HTMLSpanElement>(null);
  const boxRef = useRef<HTMLSpanElement>(null);
  // Escape leaves the field without keeping what was typed (the blur that follows would keep it).
  const droppedRef = useRef(false);
  // Read by the wheel's listener, which is bound once.
  const live = useRef({ range, unit, onChange, draft });
  live.current = { range, unit, onChange, draft };
  const focusedAtFirst = useRef(focused);
  useEffect(() => {
    if (focusedAtFirst.current) boxRef.current?.focus();
  }, []);

  const textOf = (celsius: number) => displayTemp(celsius, live.current.unit).toFixed(1);
  const moveTo = (celsius: number): ScaleRange => {
    const { range: kept, onChange: tell } = live.current;
    const next = withScaleEnd(kept, end, celsius);
    if (next !== kept) tell(next);
    return next;
  };
  // One step from where the end stands — what is typed, where that reads as a temperature.
  const step = (direction: 1 | -1, fine: boolean) => {
    const { range: kept, unit: shownIn, draft: typing } = live.current;
    const typed = typing != null ? typedScaleEnd(typing, shownIn) : null;
    const next = moveTo(steppedScaleEnd(typed ?? kept[end], shownIn, direction, fine));
    if (typing != null) setDraft(textOf(next[end]));
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  const commit = () => {
    if (droppedRef.current) {
      droppedRef.current = false;
      return;
    }
    const { draft: typing, unit: shownIn } = live.current;
    if (typing != null) {
      const typed = typedScaleEnd(typing, shownIn);
      if (typed != null) moveTo(typed);
    }
    setDraft(null);
  };

  // A − / + key: one step as it goes down, and more for as long as it is held.
  const holdRef = useRef<{ wait: number | null; every: number | null }>({ wait: null, every: null });
  const endHold = () => {
    const hold = holdRef.current;
    if (hold.wait != null) window.clearTimeout(hold.wait);
    if (hold.every != null) window.clearInterval(hold.every);
    hold.wait = null;
    hold.every = null;
  };
  const startHold = (direction: 1 | -1) => (e: ReactPointerEvent) => {
    e.stopPropagation();
    // (The key takes no focus: a number being typed stays the field it is, and is stepped from.)
    e.preventDefault();
    if (e.button !== 0) return;
    endHold();
    step(direction, e.shiftKey);
    holdRef.current.wait = window.setTimeout(() => {
      holdRef.current.wait = null;
      holdRef.current.every = window.setInterval(() => stepRef.current(direction, false), HOLD_EVERY_MS);
    }, HOLD_WAIT_MS);
  };
  useEffect(() => {
    const hold = holdRef.current;
    return () => {
      if (hold.wait != null) window.clearTimeout(hold.wait);
      if (hold.every != null) window.clearInterval(hold.every);
    };
  }, []);

  // The wheel, bound by hand: React's wheel listener is passive, and the page must not scroll under it.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    let turned = 0;
    const onWheel = (e: WheelEvent) => {
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (Math.abs(delta) >= WHEEL_STEP_PX) {
        turned = 0;
        stepRef.current(delta < 0 ? 1 : -1, false);
        return;
      }
      turned += delta;
      if (Math.abs(turned) >= WHEEL_STEP_PX) {
        stepRef.current(turned < 0 ? 1 : -1, false);
        turned = 0;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onStepKey = (e: ReactKeyboardEvent): boolean => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
    return true;
  };

  const sym = temperatureSymbol(unit);
  const name = end === 'min' ? 'Scale minimum' : 'Scale maximum';
  const shown = displayTemp(range[end], unit);
  const stepKey = (direction: 1 | -1) => (
    <button
      type="button"
      // Left out of a screenshot of the frame, which keeps the number.
      data-html2canvas-ignore
      className="scale-end-step"
      // (The arrow keys on the number do this for the keyboard.)
      tabIndex={-1}
      aria-label={`${direction > 0 ? 'Raise' : 'Lower'} the ${name.toLowerCase()} by a degree`}
      title={`${direction > 0 ? 'Raise' : 'Lower'} by a degree — hold to keep going`}
      onPointerDown={startHold(direction)}
      onPointerUp={endHold}
      onPointerLeave={endHold}
      onPointerCancel={endHold}
      onMouseDown={keep}
      onClick={keep}
      onDoubleClick={keep}
      onContextMenu={(e) => e.preventDefault()}
    >
      {direction > 0 ? '+' : '−'}
    </button>
  );
  return (
    <span ref={frameRef} className={draft != null ? 'scale-end typing' : 'scale-end'}>
      {stepKey(-1)}
      <span
        ref={boxRef}
        className="scale-end-value"
        role={draft != null ? undefined : 'spinbutton'}
        tabIndex={draft != null ? -1 : 0}
        aria-label={name}
        aria-valuenow={draft != null ? undefined : Number(shown.toFixed(1))}
        aria-valuetext={draft != null ? undefined : `${shown.toFixed(1)} ${sym}`}
        title={
          draft != null ? undefined : `${name}: click to type a temperature — or scroll, or press ↑ ↓ (Shift: a tenth)`
        }
        onPointerDown={keep}
        onMouseDown={keep}
        onDoubleClick={keep}
        onClick={(e) => {
          e.stopPropagation();
          if (draft == null) setDraft(textOf(range[end]));
        }}
        onKeyDown={(e) => {
          if (draft != null) return; // the field's own handler below
          if (onStepKey(e)) return;
          if (e.key === 'Enter' || e.key === 'F2') {
            e.preventDefault();
            e.stopPropagation();
            setDraft(textOf(range[end]));
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key.length === 1 && /[0-9.,-]/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // A number typed onto the label starts the field with it.
            e.preventDefault();
            e.stopPropagation();
            setDraft(e.key);
          }
        }}
      >
        {draft != null ? (
          <>
            <input
              className="scale-end-input"
              // As wide as what it holds, so the stepper keeps its size when the number becomes a field.
              style={{ width: `${Math.max(4, draft.length) + 0.5}ch` }}
              value={draft}
              inputMode="decimal"
              aria-label={`${name} (${sym})`}
              autoFocus
              onFocus={(e) => {
                // Opened by a click: all of it selected, to type over. Opened by a typed digit: after it.
                const field = e.currentTarget;
                if (field.value.length > 1) field.select();
                else field.setSelectionRange(field.value.length, field.value.length);
              }}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (onStepKey(e)) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commit();
                  boxRef.current?.focus();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  droppedRef.current = true;
                  setDraft(null);
                  boxRef.current?.focus();
                  // (No blur came of it — the field was let go of some other way: the next one is a commit.)
                  window.setTimeout(() => {
                    droppedRef.current = false;
                  }, 0);
                }
              }}
            />{' '}
            {sym}
          </>
        ) : (
          `${shown.toFixed(1)} ${sym}`
        )}
      </span>
      {stepKey(1)}
    </span>
  );
};

/**
 * The current frame's temperature scale bar, along the top edge of the image. The capture app auto-gains
 * each frame — its coldest→hottest pixel spans the baked FLIR palette — so a bar labelled with THIS
 * frame's min/max, drawn in that same palette (when `paletteName` is known; otherwise an approximate ramp
 * flagged "approx."), lines up with the colours on the image. The temperature LABELS are always exact
 * (read off the .dat) regardless of palette. Captured in screenshots (like the isotherms) — a plain
 * overlay, no ignore.
 *
 * With `lock` it also carries the scale's padlock (ScaleLockControl above): locked and in force, the two
 * ends are the lock's — the range every frame is painted over — and can be set.
 */
const ScaleBar = ({ buffer, paletteName, paintedRange, lock, onPalette }: Props) => {
  const unit = useCommonStore((s) => s.temperatureUnit);
  // Draw the experiment's real palette LUT when we know it; otherwise the approximate HSL ramp, flagged.
  const paletteKey = normalizePaletteName(paletteName);
  const barGradient = (paletteKey && paletteGradientCss(paletteKey)) || HSL_FALLBACK_GRADIENT;
  const approxColours = !paletteKey;
  const paintedMin = paintedRange?.min;
  const paintedMax = paintedRange?.max;
  // The lock as the picture on screen has it: its range where the picture is painted over it.
  const lockRange = lock?.inForce ? lock.range : null;
  const lockMin = lockRange?.min;
  const lockMax = lockRange?.max;
  const range = useMemo(() => {
    if (lockMin !== undefined && lockMax !== undefined) return { min: lockMin, max: lockMax };
    if (!buffer) return null;
    try {
      const { min, max, complete } = getDecodedFrame(buffer);
      // A truncated frame fills its missing pixels with the -273.15 sentinel (thermalFrame flags it
      // `complete=false`), which would poison the min label / midpoint — so skip it, the same way the
      // thumbnail path does.
      if (!complete || !isFinite(min) || !isFinite(max)) return null;
      if (paintedMin !== undefined && paintedMax !== undefined && paintedMax > paintedMin) {
        return { min: paintedMin, max: paintedMax };
      }
      return { min, max };
    } catch (e) {
      console.error('failed to decode frame for the scale bar', e);
      return null;
    }
  }, [buffer, paintedMin, paintedMax, lockMin, lockMax]);

  const locked = !!lock?.range;
  // The ends as steppers (null = the plain numbers): up when the padlock is closed, down at the first
  // press anywhere else, and up again at a click on either number — which then has the keyboard.
  const [adjusting, setAdjusting] = useState<'both' | 'min' | 'max' | null>(null);
  useEffect(() => {
    if (!locked) setAdjusting(null);
  }, [locked]);
  useEffect(() => {
    if (!adjusting) return;
    // Heard on the way down: a press the frame's own tools keep to themselves counts too.
    const onPress = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('.scale-end')) return;
      // A number being typed is kept first (its field goes with the stepper, and would take it along).
      const held = document.activeElement;
      if (held instanceof HTMLElement && held.closest('.scale-end')) held.blur();
      setAdjusting(null);
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => document.removeEventListener('pointerdown', onPress, true);
  }, [adjusting]);

  if (!range) return null;
  const sym = temperatureSymbol(unit);
  const dMin = displayTemp(range.min, unit);
  const dMax = displayTemp(range.max, unit);
  const dMid = (dMin + dMax) / 2;
  // The ends can be set where the lock is what the picture is painted over.
  const settable = lock && lockRange ? { range: lockRange, onChange: lock.onChange } : null;
  const scaleEnd = (end: 'min' | 'max') => {
    const text = `${(end === 'min' ? dMin : dMax).toFixed(1)} ${sym}`;
    if (!settable) return <span style={pill}>{text}</span>;
    if (adjusting) {
      return (
        <ScaleEnd
          end={end}
          range={settable.range}
          unit={unit}
          onChange={settable.onChange}
          focused={adjusting === end}
          onClose={() => setAdjusting(null)}
        />
      );
    }
    // The plain number, as on an unlocked bar — and a click on it brings the steppers back.
    return (
      <button
        type="button"
        className="scale-end-plain"
        aria-label={`${end === 'min' ? 'Scale minimum' : 'Scale maximum'}: ${text}. Set it`}
        onPointerDown={keep}
        onMouseDown={keep}
        onDoubleClick={keep}
        onClick={(e) => {
          e.stopPropagation();
          setAdjusting(end);
        }}
      >
        {text}
      </button>
    );
  };

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {/* Horizontal scale bar, spanning the top edge (the isotherm legend sits bottom-right); the padlock,
          where there is one, at its right end, beside the bar itself. */}
      <div style={{ position: 'absolute', top: 8, left: 8, right: 8, display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div
            // The ramp is where the palette shows, and (in the image player) the way to another one.
            className={onPalette ? 'scale-ramp pickable' : 'scale-ramp'}
            role={onPalette ? 'button' : undefined}
            aria-label={onPalette ? 'Change the palette' : undefined}
            onPointerDown={onPalette ? keep : undefined}
            onMouseDown={onPalette ? keep : undefined}
            onDoubleClick={onPalette ? keep : undefined}
            onClick={
              onPalette
                ? (e) => {
                    e.stopPropagation();
                    onPalette();
                  }
                : undefined
            }
            style={{
              position: 'relative',
              height: 10,
              borderRadius: 2,
              background: barGradient,
              boxShadow: '0 0 0 1px rgba(0,0,0,0.5)',
            }}
          >
            {/* Colours are a guess when the real FLIR palette isn't known — the temperature labels stay
              exact (they read off the .dat), only the ramp hues are approximate. */}
            {approxColours && (
              <span
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 8,
                  fontStyle: 'italic',
                  letterSpacing: 0.5,
                  color: 'rgba(255,255,255,0.9)',
                  textShadow: '0 0 2px rgba(0,0,0,0.9)',
                }}
              >
                approx.
              </span>
            )}
          </div>
          <div
            style={{
              position: 'relative',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              fontSize: 10,
              color: '#fff',
            }}
          >
            {scaleEnd('min')}
            {/* Under the bar's middle whatever stands at the ends (a stepper is wider than a label, and
                wider again while it is typed in). */}
            <span style={{ ...pill, position: 'absolute', left: '50%', transform: 'translateX(-50%)' }}>
              {dMid.toFixed(1)}
            </span>
            {scaleEnd('max')}
          </div>
        </div>
        {/* On the bar's own line, centred on it (App.css): it is the bar's lock, not the numbers'.
            Left out of a screenshot of the frame: a control, not part of the scale. */}
        {lock && (
          <button
            type="button"
            data-html2canvas-ignore
            className={`scale-lock-button${locked ? ' locked' : ''}${lock.blocked ? ' dim' : ''}`}
            aria-label={locked ? 'Unlock the colour scale' : 'Lock the colour scale'}
            aria-pressed={locked}
            onPointerDown={keep}
            onMouseDown={keep}
            onDoubleClick={keep}
            onClick={(e) => {
              e.stopPropagation();
              // Closing it brings the two ends up as steppers, to be set there and then.
              setAdjusting(!locked && !lock.blocked ? 'both' : null);
              lock.onToggle(range);
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
              <path d={locked ? ICON_LOCK : ICON_LOCK_OPEN} fill="currentColor" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
};

export default ScaleBar;
