import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ConfigProvider, Slider } from 'antd';
import dayjs from 'dayjs';
import playButton from '../../../assets/play-button.svg';
import pauseButton from '../../../assets/pause-button.svg';
import { FPS } from '../../../utils/constants';
import { formatTransportTime, nextTransportClock, TransportClock } from '../../../utils/frameTime';
import useCommonStore from '../../../stores/common';
import type { ScrubThumbs } from './scrubThumbnails';

/**
 * A time-lapse's other clocks, offered by a click on the readout (docs/time-lapse-experiments.md). Absent
 * on an ordinary recording, whose film time IS its real time: the readout then stays put.
 */
export interface TimelapseClocks {
  /** Seconds of recording time between consecutive frames (the take's interval). */
  secondsPerFrame: number;
  /** Epoch ms a PLAYER index was taken (through the clip mapping and the take's pauses); absent when the start is unknown. */
  captureTimeOf?: (playerIndex: number) => number | null;
}

// The scrub preview's picture: the long side it is shown at, and the frame the preview draws round it.
const SCRUB_THUMB_SHOWN_PX = 160;
const SCRUB_PREVIEW_PAD_PX = 3;
const noThumbs = () => () => {};
const noVersion = () => 0;

const CLOCK_TAG: Record<TransportClock, string> = { film: 'film', recording: 'real', capture: 'clock' };
const CLOCK_NAME: Record<TransportClock, string> = {
  film: 'Film time (frames at 5 fps)',
  recording: 'Real elapsed time of the take',
  capture: 'Time of day each frame was taken',
};

interface Props {
  isPlaying: boolean;
  currFrameIndex: number;
  lastFrameIndex: number;
  onClickPlayButton: () => void;
  onSlide: (n: number) => void;
  // Step one frame back (-1) or forward (+1); pauses playback and paints the neighbouring frame.
  onStep: (delta: number) => void;
  // Playback speed multiplier (0.5 / 1 / 2 / 4). The button shows the current value and cycles it.
  playbackSpeed: number;
  onCycleSpeed: () => void;
  // clip-edit mode: the edit slider is a multi-thumb range over editedSegments (flat pairs),
  // stacked above the always-present playhead slider (telelab dual-slider layout). The Clip /
  // Add / Undo / Reset / Save triggers live on the right-side toolbar.
  editMode: boolean;
  editedSegments: number[];
  onEditRangeChange: (v: number[]) => void;
  // A time-lapse: the readout is a button that switches the bar's clock (film / real / time of day).
  timelapseClocks?: TimelapseClocks;
  // A CAMERA-TIMED recording (utils/frameTime PlayerClock): recording seconds of a player index. Its frames
  // are the camera's own, unevenly spaced, so the bar's one clock reads each frame's real time instead of
  // counting frames at FPS. Absent on every evenly-spaced recording.
  realTimeOf?: (playerIndex: number) => number;
  // The pictures the scrub preview shows over the slider under the pointer (scrubThumbnails.ts). Absent:
  // the preview is the time alone.
  thumbnails?: ScrubThumbs;
}

// Inline transport glyphs (white on the dark bar) — no icon package in the project (parity with the
// toolbar's inline SVGs). A bar + triangle: "step to previous / next frame".
const StepBackSVG = () => (
  <svg viewBox="0 0 24 24" fill="#fff" width="100%" height="100%">
    <rect x="6" y="6" width="2.6" height="12" rx="0.6" />
    <path d="M18.5 6.2v11.6L10 12z" />
  </svg>
);
const StepForwardSVG = () => (
  <svg viewBox="0 0 24 24" fill="#fff" width="100%" height="100%">
    <path d="M5.5 6.2v11.6L14 12z" />
    <rect x="15.4" y="6" width="2.6" height="12" rx="0.6" />
  </svg>
);

const ControlBar = ({
  isPlaying,
  currFrameIndex,
  lastFrameIndex,
  onClickPlayButton,
  onSlide,
  onStep,
  playbackSpeed,
  onCycleSpeed,
  editMode,
  editedSegments,
  onEditRangeChange,
  timelapseClocks,
  realTimeOf,
  thumbnails,
}: Props) => {
  // The bar's clock — the readout, the scrub preview and the slider tooltips all count in it. A
  // time-lapse opens on its REAL elapsed time (frames an interval apart; a 24 h take reads 00:00/24:00:00)
  // and can be switched by clicking the readout to, when the take's start is known, the frames' TIME OF
  // DAY — the same answer as the toolbar's capture-time overlay, here on the slider so one can scrub to
  // "3 pm" — or to the FILM's own time (frames at FPS), on which a 24 h take scrubs like any other clip.
  // An ordinary recording has only the one clock (its film time is its real time), so its readout isn't a
  // button. The choice lasts while this recording is open — the next one opens on real time again — and is
  // held in the store (transportClock) because the T(t) chart's axis counts in the same clock; key moments
  // stay in recording seconds (docs/time-lapse-experiments.md).
  const captureAvailable = !!timelapseClocks?.captureTimeOf;
  const clockPref = useCommonStore((state) => state.transportClock);
  const setTransportClock = useCommonStore((state) => state.setTransportClock);
  // A 'capture' on a take without a start reads as 'recording' here.
  const clock: TransportClock = !timelapseClocks
    ? 'film'
    : clockPref === 'capture' && !captureAvailable
      ? 'recording'
      : clockPref;
  const cycleClock = () => {
    if (!timelapseClocks) return;
    setTransportClock(nextTransportClock(clock, captureAvailable));
  };
  // The label of a player index on the current clock. A frame with no capture time (the mapping's
  // out-of-clip fallback) falls back to its real elapsed time rather than a blank.
  const toTime = (n: number | undefined) => {
    const i = n ?? 0;
    if (clock === 'film') return formatTransportTime(realTimeOf ? realTimeOf(i) : i / FPS);
    if (clock === 'capture') {
      const ms = timelapseClocks?.captureTimeOf?.(i);
      if (ms != null) return dayjs(ms).format('HH:mm:ss');
    }
    return formatTransportTime(i * (timelapseClocks?.secondsPerFrame ?? 1 / FPS));
  };

  // Where the bar was just moved to, until the player catches up. The player renders only when a frame's
  // picture goes up — in the Δ view not before its data too — and until then the controlled slider would
  // snap back to the old spot the moment the mouse let go. `from` is the playhead the move started from:
  // once the player renders a different one, that's the newer word (and the effect drops the move).
  const [seek, setSeek] = useState<{ to: number; from: number } | null>(null);
  useEffect(() => setSeek(null), [currFrameIndex]);
  const shownIndex = seek && seek.from === currFrameIndex ? seek.to : currFrameIndex;
  // The readout's tooltip: what it counts in and, on a time-lapse, that a click turns it. On the time of
  // day, the shown frame's date too — a take can run past midnight.
  const readoutTitle = (() => {
    if (!timelapseClocks) return realTimeOf ? CLOCK_NAME.recording : CLOCK_NAME.film;
    const ms = clock === 'capture' ? timelapseClocks.captureTimeOf?.(shownIndex) : null;
    const date = ms != null ? ` — ${dayjs(ms).format('MMM D, YYYY')}` : '';
    return `${CLOCK_NAME[clock]}${date}. Click for: ${CLOCK_NAME[
      nextTransportClock(clock, captureAvailable)
    ].toLowerCase()}`;
  })();
  const slide = (n: number) => {
    setSeek({ to: n, from: currFrameIndex });
    onSlide(n);
  };

  const atStart = shownIndex <= 0;
  const atEnd = shownIndex >= lastFrameIndex;

  // Scrubber hover preview: as the mouse moves over the playhead track, show the time at that x-position
  // (video-player style), independent of antd's handle-only tooltip — and over it a picture of the
  // recording there (`thumbnails`). hover.left is px from the wrapper's left, hover.width the wrapper's.
  const playSliderRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ left: number; frame: number; width: number } | null>(null);
  // The pictures are for a pointer that hovers: a touch screen's tap arrives as a mouse move too, and
  // never leaves — it would fetch every one of them for a preview nobody is shown.
  const canHover = useMemo(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches,
    [],
  );
  const thumbs = canHover ? thumbnails : undefined;
  // A picture landing draws the preview again (the pictures are held outside React).
  useSyncExternalStore(thumbs?.subscribe ?? noThumbs, thumbs?.getVersion ?? noVersion);
  useEffect(() => () => thumbs?.hover(null), [thumbs]);

  const onScrubHover = (e: React.MouseEvent<HTMLDivElement>) => {
    const rail = playSliderRef.current?.querySelector('.ant-slider-rail');
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    const wrapper = playSliderRef.current?.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const frame = Math.round(ratio * lastFrameIndex);
    setHover({ left: rect.left - (wrapper?.left ?? 0) + ratio * rect.width, frame, width: wrapper?.width ?? 0 });
    thumbs?.hover(frame);
  };
  const onScrubLeave = () => {
    setHover(null);
    thumbs?.hover(null);
  };
  // The picture for the spot under the pointer, at the size it is shown; and where the preview stands:
  // centred on the pointer, kept within the slider's ends once it has a picture's width.
  const thumb = hover && thumbs ? thumbs.pick(hover.frame) : null;
  const thumbScale = thumb ? SCRUB_THUMB_SHOWN_PX / Math.max(thumb.width, thumb.height) : 0;
  const previewLeft = (() => {
    if (!hover) return 0;
    if (!thumb) return hover.left;
    const half = (thumb.width * thumbScale) / 2 + SCRUB_PREVIEW_PAD_PX;
    return hover.width > 2 * half ? Math.min(Math.max(hover.left, half), hover.width - half) : hover.left;
  })();

  return (
    <div className="control-bar">
      <span
        className={`step-button${atStart ? ' step-button-disabled' : ''}`}
        title="Previous frame (←)"
        onClick={() => !atStart && onStep(-1)}
      >
        <StepBackSVG />
      </span>

      <div className="button-wrapper" onClick={onClickPlayButton}>
        {isPlaying ? <img src={pauseButton} /> : <img src={playButton} />}
      </div>

      <span
        className={`step-button${atEnd ? ' step-button-disabled' : ''}`}
        title="Next frame (→)"
        onClick={() => !atEnd && onStep(1)}
      >
        <StepForwardSVG />
      </span>

      {timelapseClocks ? (
        <button
          type="button"
          className="time-readout time-readout-switch"
          title={readoutTitle}
          aria-label={`${toTime(shownIndex)} of ${toTime(lastFrameIndex)}, ${CLOCK_NAME[clock]}. Switch clock`}
          onClick={cycleClock}
        >
          {`${toTime(shownIndex)}/${toTime(lastFrameIndex)}`}
          <span className="time-readout-tag">{CLOCK_TAG[clock]}</span>
        </button>
      ) : (
        <span className="time-readout" title={readoutTitle}>
          {`${toTime(shownIndex)}/${toTime(lastFrameIndex)}`}
        </span>
      )}

      <span className="speed-button" title="Playback speed" onClick={onCycleSpeed}>
        {playbackSpeed % 1 === 0 ? playbackSpeed : playbackSpeed.toString()}×
      </span>

      <div className="slider-stack">
        {editMode && (
          // EDIT slider (top): two-thumb range per kept pair; blue track = kept, grey rail = gap/outside.
          <ConfigProvider
            theme={{
              components: {
                Slider: { trackBg: '#0059b3', trackHoverBg: '#0059b3', railBg: '#595959', railHoverBg: '#595959' },
              },
            }}
          >
            <Slider
              range
              className="edit-slider"
              value={editedSegments}
              max={lastFrameIndex}
              onChange={(v) => onEditRangeChange(v as number[])}
              tooltip={{ formatter: toTime }}
            />
          </ConfigProvider>
        )}

        {/* PLAY slider (always): the playhead. The wrapper tracks mouse-x to show a scrubber time preview. */}
        <div className="play-slider-wrapper" ref={playSliderRef} onMouseMove={onScrubHover} onMouseLeave={onScrubLeave}>
          {hover && (
            <span className={`scrub-preview${thumb ? ' scrub-preview-pictured' : ''}`} style={{ left: previewLeft }}>
              {/* The picture of that spot — or, while it is on its way, its empty place: never another
                  spot's picture under this one's time. */}
              {thumb &&
                (thumb.url ? (
                  <img
                    className="scrub-thumb"
                    src={thumb.url}
                    width={Math.round(thumb.width * thumbScale)}
                    height={Math.round(thumb.height * thumbScale)}
                    alt=""
                    draggable={false}
                  />
                ) : (
                  <span
                    className="scrub-thumb scrub-thumb-pending"
                    style={{
                      width: Math.round(thumb.width * thumbScale),
                      height: Math.round(thumb.height * thumbScale),
                    }}
                  />
                ))}
              <span className="scrub-time">{toTime(hover.frame)}</span>
            </span>
          )}
          <ConfigProvider theme={{ components: { Slider: { railBg: 'grey', railHoverBg: 'white' } } }}>
            {/* (Under the pointer the preview says the time, with its picture: the handle's own tooltip would
                lie over it.) */}
            <Slider
              value={shownIndex}
              max={lastFrameIndex}
              onChange={slide}
              tooltip={{ formatter: toTime, open: hover && thumbs ? false : undefined }}
            />
          </ConfigProvider>
        </div>
      </div>
    </div>
  );
};

export default ControlBar;
