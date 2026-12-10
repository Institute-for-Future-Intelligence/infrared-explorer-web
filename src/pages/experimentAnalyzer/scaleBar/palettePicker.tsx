import { useEffect, useMemo, useRef } from 'react';
import type { SyntheticEvent } from 'react';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import type { DecodedFrame } from '../../../utils/thermalFrame';
import { paintRamp, paintRange, paintThermalRgba } from '../../../utils/thermalPaint';
import { paletteGradientCss } from '../../../utils/palette';
import { paletteTiles } from '../../../utils/palettePick';
import { isQuarterTurn } from '../../../measure/core/pictureRotation';
import type { PictureRotation } from '../../../measure/core/pictureRotation';

/**
 * The palette picker (utils/palettePick.ts): the capture app's sheet of tiles, as the toolbar's Palette
 * key opens it here. Each tile is the frame on screen through one palette — painted from its
 * temperatures over the range the player paints it over, stood the way the capture is shown — so what a
 * click will do is seen before it is made. The palette the capture was recorded in says so on its tile,
 * and a click on it takes the pick off.
 *
 * It is laid over the player's picture and never past it (user, 2026-12-09: as large as it can be, but
 * inside the frame): the tiles are sized to the frame box (App.css .palette-picker), four across for a
 * picture that stands, three for one turned a quarter. Left out of a screenshot of the frame.
 *
 * A click on a tile picks it and closes the picker (user, 2026-12-10); it also goes with its ×, Escape, the
 * Palette key again, or a press anywhere outside it.
 */
interface Props {
  /** The temperatures of the frame on screen (its data_N.dat); absent while they are being read. */
  buffer?: ArrayBuffer;
  /** The range the picture is painted over — the locked scale, or the camera's for this frame; null: the frame's own. */
  scale?: { min: number; max: number } | null;
  /** The way the capture is stood. */
  rotation: PictureRotation;
  /** The palette the frame was recorded in; null when it is not known. */
  recorded: string | null;
  /** The pick the frame is shown in; null: as recorded. */
  picked: string | null;
  onPick: (palette: string | null) => void;
  onClose: () => void;
}

/** What a press outside the picker that does not close it is on: the Palette key, which toggles it itself. */
const OPENER = '.palette-key';

// A press in the picker is its own: the frame under it must not take it for a click of its own.
const keep = (e: SyntheticEvent) => e.stopPropagation();

/** The frame through one palette, on a canvas of the grid's own size (CSS makes it the tile's). */
const TilePicture = ({
  frame,
  range,
  ramp,
  rotation,
}: {
  frame: DecodedFrame;
  range: { min: number; max: number };
  ramp: string;
  rotation: PictureRotation;
}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { width: w, height: h } = frame;
    const rgba = paintThermalRgba(frame.temps, w, h, range.min, range.max, paintRamp(ramp), w, h);
    const flat = document.createElement('canvas');
    flat.width = w;
    flat.height = h;
    flat.getContext('2d')?.putImageData(new ImageData(rgba, w, h), 0, 0);
    canvas.width = isQuarterTurn(rotation) ? h : w;
    canvas.height = isQuarterTurn(rotation) ? w : h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // (The canvas's y runs down, so a positive angle is a clockwise turn on screen.)
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(flat, -w / 2, -h / 2);
  }, [frame, range.min, range.max, ramp, rotation]);
  return <canvas ref={ref} className="palette-tile-picture" />;
};

const PalettePicker = ({ buffer, scale, rotation, recorded, picked, onPick, onClose }: Props) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    // Heard on the way down, so a press the frame's own tools keep to themselves counts too.
    const onPress = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node) || rootRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(OPENER)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  const frame = useMemo(() => {
    if (!buffer) return null;
    try {
      const decoded = getDecodedFrame(buffer);
      return decoded.complete ? decoded : null;
    } catch {
      return null;
    }
  }, [buffer]);
  const scaleMin = scale?.min;
  const scaleMax = scale?.max;
  const range = useMemo(
    () =>
      frame
        ? paintRange(
            frame.temps,
            scaleMin !== undefined && scaleMax !== undefined ? { min: scaleMin, max: scaleMax } : null,
          )
        : null,
    [frame, scaleMin, scaleMax],
  );
  const tiles = useMemo(() => paletteTiles(recorded), [recorded]);
  // The tile's box before its picture is there (the frame still being read): the grid's shape, stood.
  const grid = frame ?? { width: 3, height: 4 };
  const aspect = isQuarterTurn(rotation) ? `${grid.height} / ${grid.width}` : `${grid.width} / ${grid.height}`;

  return (
    <div
      ref={rootRef}
      className="palette-panel"
      data-html2canvas-ignore
      onPointerDown={keep}
      onMouseDown={keep}
      onClick={keep}
      onDoubleClick={keep}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onWheel={keep}
    >
      <div className="palette-panel-head">
        <span>Palette</span>
        <button type="button" className="palette-panel-close" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
            <path
              d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              fill="currentColor"
            />
          </svg>
        </button>
      </div>
      <div className="palette-panel-body">
        <div
          className={isQuarterTurn(rotation) ? 'palette-picker turned' : 'palette-picker'}
          role="listbox"
          aria-label="Palette"
        >
          {tiles.map((tile) => {
            const on = tile.pick === picked;
            return (
              <button
                key={tile.pick ?? '__recorded'}
                type="button"
                role="option"
                aria-selected={on}
                className={on ? 'palette-tile on' : 'palette-tile'}
                onClick={() => {
                  onPick(tile.pick);
                  onClose();
                }}
              >
                <span
                  className="palette-tile-box"
                  // Until the frame is painted the tile is the palette's ramp, cold at the bottom.
                  style={{
                    aspectRatio: aspect,
                    background: (tile.ramp && paletteGradientCss(tile.ramp, 24, 'to top')) || undefined,
                  }}
                >
                  {frame && range && tile.ramp && (
                    <TilePicture frame={frame} range={range} ramp={tile.ramp} rotation={rotation} />
                  )}
                </span>
                <span className="palette-tile-name">{tile.label}</span>
                {tile.note && <span className="palette-tile-note">{tile.note}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default PalettePicker;
