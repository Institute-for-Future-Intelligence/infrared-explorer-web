import { getBlob, getBytes, getMetadata, ref } from 'firebase/storage';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode, Ref, SyntheticEvent } from 'react';
import { Button, Dropdown, Input, Modal, message } from 'antd';
import type { MenuProps } from 'antd';
import { firebaseStorage } from '../../../services/firebase';
import ControlBar from './controlBar';
import PhotoStrip from './photoStrip';
import { ScrubThumbs, scrubThumbOf } from './scrubThumbnails';
import SaveVideoDialog from './saveVideoDialog';
import type { VideoSize } from './saveVideoDialog';
import { throttle } from 'lodash';
import {
  Experiment,
  ExperimentGraphOption,
  ExperimentType,
  LineplotData,
  MeasuringAreaType,
  Segment,
  TemperatureUnit,
  ToolPage,
  ViewMode,
} from '../../../types';
import { useMappingIndex } from '../hooks';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { cleanRotation, nextRotation, type PictureRotation } from '../../../measure/core/pictureRotation';
import { useFrameRotation } from '../../../measure/frameRotation';
import { FRAME_TURN_ATTR } from '../../../measure/framePointer';
import Thermometers from '../thermometers/thermometers';
import { buildPlayerContextMenu, clickFraction, sameMenuTarget } from '../thermometers/playerContextMenu';
import Annotations, { AnnotationsHandle } from '../annotations/annotations';
import Isotherms from '../isotherms/isotherms';
import ScaleBar from '../scaleBar/scaleBar';
import PalettePicker from '../scaleBar/palettePicker';
import DiffView from '../diffView/diffView';
import Spotmeter from '../spotmeter/spotmeter';
import ProfileLineOverlay from '../profileLine/profileLine';
import SensorLayer from '../sensors/sensorLayer';
import { instrumentOf } from '../instruments/instruments';
import { pickType } from '../instruments/instrumentType';
import type { InstrumentKind } from '../../../measure/core/instruments';
import { SENSOR_SPECS } from '../../../measure/core/virtualSensors';
import { addRulerPoint, addShapedLine, deleteRulerPoint } from '../profileLine/addShapedLine';
import ThermalSurface3D, { SURFACE3D_INLINE_SELECTOR } from '../surface3d/thermalSurface3D';
import { useSurface3DState } from '../surface3d/useSurface3DState';
import useCommonStore, {
  scaleBarShown,
  FrameSelection,
  frameSelectionSize,
  SnapshotPurpose,
  MAX_KEY_MOMENTS,
} from '../../../stores/common';
import { confirmDeleteAllFrameItems, confirmDeleteFrameItems, useFrameSelectionControls } from '../frameItemSelection';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import ChartManager from '../charts/chartManager';
import PlayerChartOverlay, { PLAYER_CHART_OVERLAY_SELECTOR } from '../charts/playerChartOverlay';
import WorkspacePanel from '../workspace/workspacePanel';
import ToolBar from '../toolBar';
import { FPS, LINEPLOT_POINTS_RECORDING } from '../../../utils/constants';
import dayjs from 'dayjs';
import {
  captureTimeIsExact,
  frameCaptureTimeMs,
  frameInstantLabel,
  isCameraTimed,
  isTimelapse,
  playerClock,
  secondsPerFrame,
} from '../../../utils/frameTime';
import { frameScaleOf } from '../../../utils/frameIndex';
import { loadFrameIndex, useFrameIndex } from '../../../utils/frameIndexLoader';
import { getDecodedFrame } from '../../../utils/thermalFrame';
import { FALLBACK_PAINT_PALETTE } from '../../../utils/thermalPaint';
import { paintedFrameBlob } from '../../../utils/thermalPaintDom';
import { formatDuration } from '../../../utils/helpers';
import { sampleFrameIndices } from '../../../utils/sampleFrames';
import { useNavigate } from 'react-router-dom';
import {
  cloneExperiment,
  savePhotoOrder,
  savePictureAdjust,
  saveRotation,
  saveVisibleShift,
} from '../../../services/experiments';
import { coverAfterReorder, normalizePhotoOrder, photoPlaces } from '../../../utils/photoOrder';
import { useAnalysisPersistence } from '../useAnalysisPersistence';
import { useAnalyzerHistory } from '../useAnalyzerHistory';
import { usePlayheadMemory } from '../usePlayheadMemory';
import { useTemperatureUnitMemory } from '../useTemperatureUnitMemory';
import {
  createElementCapturer,
  captureElementImage,
  captureElementThumbnail,
  exportElementToPNG,
  timestampedName,
} from '../../../utils/exporters';
import {
  VIDEO_KEEP_MAX_BYTES,
  exportVideo,
  videoBytesAbout,
  videoBytesCeiling,
  videoCaptureScale,
} from '../../../utils/videoExport';
import { setExperimentThumbnail } from '../setThumbnail';
import { detectPaletteFromImageSource } from '../../../utils/paletteDetect';
import { normalizePaletteName } from '../../../utils/palette';
import { ScaleRange, pinnedScale, scaleLockOf, scaleSig } from '../../../utils/scaleLock';
import { FramePaint, framePaint, paintSig, palettePickOf } from '../../../utils/palettePick';
import { useLongPressContextMenu } from '../../../hooks/useLongPressContextMenu';
import { playerRegistry, PlayerController } from '../../../components/aiChat/playerRegistry';
import { blendedFrameBlob } from '../../../utils/blendedFrame';
import { VisibleShift, visibleShiftOf } from '../../../utils/msxSynth';
import { adjustedFrameBlob, adjustedFramesYet, canAdjustFrames } from '../../../pictureAdjust/adjustFrame';
import { hidesScale, NO_ADJUST, PictureAdjust } from '../../../pictureAdjust/core/pictureAdjustParams';
import {
  ExperimentAdjusts,
  adjustDocFields,
  experimentAdjusts,
  frameAdjust,
  sameAdjusts,
  withFrameAdjust,
} from '../../../pictureAdjust/doc';
import { shiftFieldsOf } from '../../../pictureAdjust/align';
import { autoFor, effectPreviews } from '../../../pictureAdjust/panelPictures';
import ProcessPanel from '../../../pictureAdjust/processPanel';
import RenameInput from '../../../components/renameInput';

type ImageSrc = string | undefined;

/**
 * A frame's picture and the scale lock it was painted over (utils/scaleLock.ts): `lock` is the range
 * where the picture was painted from the frame's temperatures over the locked scale, null where it is
 * the picture as recorded — the lock open, or a picture it does not reach (the visible frame, the
 * camera's own Blended). `palette` is the same of the palette pick (utils/palettePick.ts): the palette
 * it was painted through in place of the one it was recorded in, null where it is in its own.
 */
interface FramePicture {
  blob: Blob;
  lock: ScaleRange | null;
  palette: string | null;
}
/**
 * What a cached picture knows of the lock and the palette pick: what it was painted over (`applied`) and
 * through (`palette`), and the paint asked of it (a key, palettePick.paintSig) when it was made.
 */
interface PictureLock {
  applied: ScaleRange | null;
  palette: string | null;
  wanted: string;
}

// Storage file for each ViewMode render: data_N.png is the classic palette render
// (every recording has it); app-captured recordings additionally upload vis_N.jpg
// (visible-light still) and, before 2026-10-08, mix_N.jpg (FLIR's MSX blend). A
// recording without mix frames gets its Blended render synthesized from the other
// two (fetchImage). Temperatures always come from data_N.dat regardless.
const VIEW_MODE_FILE: Record<ViewMode, (n: number) => string> = {
  ir: (n) => `data_${n}.png`,
  visible: (n) => `vis_${n}.jpg`,
  blended: (n) => `mix_${n}.jpg`,
};

// The thermometers drawn while they are hidden on the frame (one constant, so the prop doesn't change).
const NO_IDS: string[] = [];

// How long a Q&A moment's capture waits for its frame to finish decoding, and how often it looks. One
// Storage fetch of a single frame, so this is generous on purpose — it only ever costs the wait when the
// frame really is still coming, and the alternative is a capture with no overlays on it.
const CAPTURE_WAIT_MS = 3000;
const CAPTURE_POLL_MS = 60;
// A video with the overlays drawn in: how long a frame is waited for to come up on the player before the
// frame in front of it is written again, and how often it is looked for.
const VIDEO_CAPTURE_WAIT_MS = 8000;
const VIDEO_CAPTURE_POLL_MS = 4;
// How many frames past the one coming up are fetched meanwhile, and how many captures are under way at
// once (one at the player, the others being drawn).
const VIDEO_CAPTURE_PRELOAD = 6;
const VIDEO_CAPTURE_AHEAD = 3;

// Playback-speed multipliers the control-bar button cycles through.
const PLAYBACK_SPEEDS = [0.5, 1, 2, 4];

// How many frames ahead of the playhead are kept loading. Five is a second of a 5 fps recording; a
// camera-timed take runs at the camera's ~8.3 frames a second, so the same second is nine of its frames.
const PRELOAD_AHEAD = 5;
const PRELOAD_AHEAD_CAMERA_TIMED = 9;
// A camera-timed take's infrared frames are painted here (no data_N.png), and painting one again from its
// cached .dat costs a few milliseconds — so only the most recent are kept as pictures (each is a PNG data
// URL of a few hundred KB; a ten-minute take has five thousand). 150 is the last 18 seconds played.
const PAINTED_FRAMES_KEPT = 150;
// How long a frame of a processed view waits for the session's first processed picture (the recipe's
// engine is being fetched and started) before the picture as made goes up in its place meanwhile.
const AS_MADE_MEANWHILE_MS = 400;
// The Process panel: how many frames' pictures AS MADE are held (a slider's drag makes the frame on screen
// again at every move, and must not fetch or synthesize its picture again each time), and how long the
// settings must rest before the frames after the one on screen are made with them.
const MADE_PICTURES_KEPT = 6;
const PROCESS_SETTLED_MS = 400;
// …and how many of the pictures a Blended frame is made from (its infrared render, its visible frame) are
// held meanwhile: the panel's Align sliders make the frame on screen again from the same two at every move.
const BLEND_HALVES_KEPT = 8;
// The views' names, as the Process panel's heading says which one it is on.
const VIEW_MODE_LABEL: Record<ViewMode, string> = { ir: 'Infrared', visible: 'Visible', blended: 'Blended' };
// Playback of a camera-timed take that has fallen this far behind its clock (a hidden tab, a slow stretch
// of the network) starts counting again from where it is instead of racing through the frames it owes.
const PLAY_CATCH_UP_MAX_MS = 500;

interface Props {
  experiment: Experiment;
  // Toolbar "Reset" (non-owner only): discard local sandbox edits and reload from source. Owned by the
  // analyzer page (it re-fetches + remounts this player); we just surface it on the toolbar.
  onReset?: () => void;
}

/**
 * The layers that are OF the stored frame, on a frame that is shown turned: one box, turned as a whole
 * (App.css `.frame-turn`), so each layer is laid out in the frame it was stored in — the picture, the
 * isotherms, every sensor at its own fractions — and lands upright. Upright as stored it is nothing at
 * all: the layers are the frame box's own children, as they always were.
 */
const FrameTurn = ({
  rotation,
  boxRef,
  children,
}: {
  rotation: PictureRotation;
  boxRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) =>
  rotation === 0 ? (
    <>{children}</>
  ) : (
    // (The turn is said on the box too: what reads a pointer over one of its layers finds it there —
    // measure/framePointer.ts.)
    <div ref={boxRef} className={`frame-turn frame-turn-${rotation}`} {...{ [FRAME_TURN_ATTR]: rotation }}>
      {children}
    </div>
  );

const ImagePlayer = ({ experiment, onReset }: Props) => {
  const { recordingId, currentFrameNumber = 1, duration, segments, graphsOptions, thermometersId } = experiment;
  // A PHOTO SET (sourceType 'photos'): the same recordings/<id>/data_N.* frames, but N is a photo, not a
  // 1/5 s tick. The player becomes a photo browser — no playback, no clip page, a filmstrip in place of
  // the transport, photo numbers in place of times, and the T(t) chart (which has no x axis to stand
  // on) left out. Everything spatial — probes, lines, isotherms, the scale bar, Δ between two photos,
  // the 3D surface — works on each photo unchanged. See docs/photo-set-experiments.md.
  const isPhotoSet = experiment.sourceType === ExperimentType.Photos;
  const photoCount = isPhotoSet ? Math.max(1, Math.floor(experiment.photoCount ?? 1)) : 0;
  // A photo set may hold pictures WITHOUT temperature data (photoThermal[k] false): there is no
  // data_k.dat to fetch, so every thermal read is skipped for that index and the frame says so.
  // Absent flags (older sets, recordings) mean every frame has data.
  const photoThermal = isPhotoSet ? experiment.photoThermal : undefined;
  const hasThermal = (index: number) => !photoThermal || photoThermal[index] !== false;
  // The set's viewing order (the owner drags the filmstrip; utils/photoOrder): photoOrder[p] is the
  // capture slot shown at place p. Frame k stays capture photo k everywhere — the caches, the per-photo
  // arrays, annotation windows, the twin — and only what walks the set follows the order: the strip and
  // its "Photo k of N", stepping, preloading, slideshow playback and the 3D surface's timeline.
  const photoOrder = useMemo(
    () => (isPhotoSet ? normalizePhotoOrder(experiment.photoOrder, photoCount) : []),
    [isPhotoSet, experiment.photoOrder, photoCount],
  );
  const photoPlace = useMemo(() => photoPlaces(photoOrder), [photoOrder]);
  // Frame index ⇄ place in that walk. A recording's frames walk in time order, so both are the identity.
  const frameAtPlace = (place: number) => (isPhotoSet ? (photoOrder[place] ?? place) : place);
  const placeOfFrame = (frame: number) => (isPhotoSet ? (photoPlace[frame] ?? frame) : frame);
  // Playback speed multiplier (session-only, not persisted). The frame interval is 1/(FPS·speed) so 2×
  // shows twice as many frames per second. Recordings fetch each frame over the network, so a fast speed
  // on a cold cache may not keep up — we don't drop frames, playback just paces to what's loaded.
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const delay = useMemo(() => {
    return (1 / (FPS * playbackSpeed)) * 1000;
  }, [playbackSpeed]);

  // only map to recording index when fetch from firebase.
  const mapping = useMappingIndex(segments, experiment);
  // A photo set is never segmented: photo k IS frame k, and the last index is photoCount - 1 (its doc's
  // duration is 0, which the segment mapping would read as an empty clip).
  const lastFrameIndex = isPhotoSet ? photoCount - 1 : mapping.lastFrameIndex;
  const getRecordingIndex = isPhotoSet ? (i: number) => i + 1 : mapping.getRecordingIndex;
  const getPlayerIndex = isPhotoSet
    ? (frame: number) => Math.max(0, Math.min(frame - 1, photoCount - 1))
    : mapping.getPlayerIndex;
  // The recording's TIME AXIS: seconds of recording time per frame index (utils/frameTime) — 1/FPS, or a
  // time-lapse's interval (its frames are minutes apart while playback still paces at FPS, below). Every
  // frame → time conversion here goes through it; FPS itself is only the playback tick and preload reach.
  //
  // A CAMERA-TIMED take (doc `timing: 'camera'`, docs/time-lapse-experiments.md) is not a grid: its frames
  // are the camera's own, unevenly spaced, each with its capture time in the recording's frame-index.bin
  // (utils/frameIndex) — read once here, and the first paint waits for it (below) so the clock never
  // changes under the viewer. `clock` answers "when is this index" / "which index is at this time" for
  // whatever the take is (utils/frameTime playerClock): the old `index × spf` to the digit for a grid,
  // the frames' own times for a camera-timed take — through the clip mapping, so a trimmed one reads
  // right. Such a take also has no data_N.png: its Infrared view is painted from data_N.dat (fetchImage),
  // and it plays in real time (startTicking).
  const cameraTimed = !isPhotoSet && isCameraTimed(experiment);
  const frameIndex = useFrameIndex(recordingId, cameraTimed);
  const frameTimes = cameraTimed ? (frameIndex.index?.captureMs ?? null) : null;
  const clock = useMemo(
    () => playerClock(experiment, lastFrameIndex, getRecordingIndex, frameTimes),
    // getRecordingIndex is a fresh closure every render; it changes with `segments` alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      experiment.timing,
      experiment.fps,
      experiment.duration,
      experiment.frameCount,
      experiment.timelapse?.intervalSec,
      lastFrameIndex,
      segments,
      isPhotoSet,
      frameTimes,
    ],
  );
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const spf = cameraTimed ? clock.secondsPerFrame : secondsPerFrame(experiment);
  // The capture-time overlay (the toolbar's clock toggle, a time-lapse only): epoch ms of recording frame
  // 1, when the start is known. Null hides the toggle and the pill. A frame's time is the start plus its
  // grid slot plus the pauses before it (`frameCaptureTimeMs`): the doc lists each pause since 2026-11
  // (`timelapse.pauses`), so a paused take reads to the frame like a never-paused one. An older upload
  // that was paused carries only the total — still offered, with no visible marker (the user asked for
  // none — a "≈" glyph flickered in the fallback font); only the pill's tooltip says it's approximate and
  // by how much (docs/time-lapse-experiments.md).
  const captureStartMs =
    isTimelapse(experiment) && typeof experiment.startedAt === 'number' ? experiment.startedAt : null;
  const capturePausedSec = Math.max(0, experiment.timelapse?.pausedSec ?? 0);
  const captureTimeExact = captureTimeIsExact(experiment);
  const showCaptureTime = captureStartMs != null && !!graphsOptions?.includes(ExperimentGraphOption.captureTime);
  // Epoch ms a PLAYER index was taken, through the clip mapping so a trimmed take reads right: the control
  // bar's time-of-day clock and the T(t) chart's time-of-day axis. Undefined when the start is unknown.
  const captureTimeOf =
    captureStartMs != null ? (i: number) => frameCaptureTimeMs(experiment, getRecordingIndex(i)) : undefined;
  // Seconds per player index for the time-facing surfaces (the Lab Assistant's seek / playhead
  // readout): a photo has no clock, so a "second" there is one photo.
  const secondsPerIndex = isPhotoSet ? 1 : spf;

  const navigate = useNavigate();
  const user = useCommonStore((state) => state.user);
  // The control bar's clock, which the per-frame charts name their frame in (chartFrameLabel, below).
  const transportClock = useCommonStore((state) => state.transportClock);
  // Gate the owner-hidden Reset button on this: `user` is null until auth hydrates, so without it an owner
  // opening their OWN public clip would briefly see the button (isOwner false) until the session resolves.
  const authReady = useCommonStore((state) => state.authReady);
  // "Ask about this moment" / "+ Add moment" (the Ask AI tab, pages/experimentAnalyzer/ai/) is open to every
  // signed-in viewer, as the tab is: a non-owner's thread is their own. Owner-gating the snapshot would
  // silently no-op "+ Add moment" for a viewer who still sees the button.
  const canAskMoment = !!user;
  // Key moments (chapters) are the OWNER's to curate — independent of the staff Q&A gate above.
  const isOwner = !!user && experiment.ownerId === user.id;
  // The player right-click menu is controlled so we can (a) force it shut when the annotation layer
  // takes over an interaction — rc-dropdown only auto-hides a contextMenu menu on a left click, which
  // a right-click on a callout never produces — and (b) freeze its target while it's open.
  const [menuOpen, setMenuOpen] = useState(false);
  // The 3D surface is one view with two presentations (in place over the frame, or the miniplayer), so it's
  // one open flag + which presentation — never a flag each, which is what used to let the toolbar button
  // stack a second view on top of an already-popped-out one. The presentation is sticky: pop the surface
  // out, close it, and the button brings back the miniplayer. Both are part of the experiment's saved view
  // (useSurface3DState): the owner leaves the surface up, and everyone opens the experiment with it up.
  const {
    open: surface3DOpen,
    setOpen: setSurface3DOpen,
    view: surface3DView,
    setView: setSurface3DView,
  } = useSurface3DState(experiment);
  // The surface shown in place: it covers the frame and its overlays (the toolbar, the right-click menu and
  // the Ask AI capture all answer to this).
  const surface3DInPlace = surface3DOpen && surface3DView === 'modal';
  // The thermometer the menu targets, snapshotted when the menu opens (on right-click). Building the
  // menu off the *live* selection instead would let it morph to the background variant the instant a
  // stray click clears the selection while the menu is still closing — a visible flash. Subscribing
  // by id keeps the "Measuring Area" submenu reflecting that thermometer's type reactively.
  const [menuTargetId, setMenuTargetId] = useState<string | null>(null);
  const menuTarget = useStoreWithEqualityFn(
    useCommonStore,
    (state) => (menuTargetId ? state.thermometerMap.get(menuTargetId) : undefined),
    sameMenuTarget,
  );
  // And for a multi-selection: the items a right-click on one of them found selected, for the menu's
  // "Delete N selected items" (null when one item or none was selected).
  const [menuSelection, setMenuSelection] = useState<FrameSelection | null>(null);
  // Same freeze for the right-clicked profile line (has no per-frame churn, so a plain selector is stable).
  const [menuProfileLineId, setMenuProfileLineId] = useState<string | null>(null);
  const menuProfileLine = useCommonStore((state) =>
    menuProfileLineId
      ? state.experimentMap.get(experiment.id)?.profileLines?.find((l) => l.id === menuProfileLineId)
      : undefined,
  );
  // True once every thermometer for this experiment is present in the store. Thermometers load
  // asynchronously, and the experiment can be served from the (never-cleared) experimentMap cache
  // before they arrive — e.g. revisiting one whose thermometers were cleared on leaving the
  // analyzer — so reading-seeding must wait for them rather than run once at mount. Returns a
  // boolean so per-frame value writes don't re-render the player.
  const thermometersReady = useCommonStore(
    (state) => thermometersId.length > 0 && thermometersId.every((id) => state.thermometerMap.has(id)),
  );
  // Whether the store already reflects this clip's saved analysis: nothing to load, or every
  // thermometer present. Gates the owner auto-save below so the async (re)load of thermometers on a
  // cached revisit isn't mistaken for a user edit (which would bump `updatedAt` and reshuffle the list).
  const analysisLoaded = thermometersId.length === 0 || thermometersReady;
  // Active toolbar page. Only "analyze" and (for signed-in users) "clip"; the clip page is itself "edit
  // clip" mode. Note tools live on the Analyze page — annotation is no longer its own page.
  const [toolPage, setToolPage] = useState<ToolPage>('analyze');
  const editMode = toolPage === 'clip';
  const annotationsRef = useRef<AnnotationsHandle>(null);
  // Kinds hidden on the frame from the right-click Hide submenu.
  const hiddenOnFrame = useCommonStore((s) => s.hiddenOnFrame[experiment.id]);
  // Count of deletable annotations, reported up by <Annotations>, so the background right-click menu
  // only shows "Delete all annotations" when there are some.
  const [annotationCount, setAnnotationCount] = useState(0);
  // Selecting several thermometers / lines / notes and deleting them together; the notes are <Annotations>'.
  const removeAnnotations = (ids: string[]) => annotationsRef.current?.remove(ids);
  useFrameSelectionControls(experiment.id, removeAnnotations);
  // Last right-click position (client coords), captured on the wrapper's onContextMenu, so a menu
  // "Add …" drops the thermometer / annotation at the cursor rather than at the centre.
  const lastContextPos = useRef<{ x: number; y: number } | null>(null);
  const canTrim = !!user;
  // The analyzer is a local sandbox: anyone (signed-out included) can place thermometers and
  // annotations on any experiment; signed-in users keep their work by cloning it (add clips / Save to
  // My Experiments). Edits to the source itself persist only for the owner (auto-save + the Firestore
  // rules are owner-gated).
  const canAnnotate = true;
  const availablePages: ToolPage[] = ['analyze'];
  // A photo set has no timeline to trim.
  if (canTrim && !isPhotoSet) availablePages.push('clip');
  // Flat array of even length; consecutive pairs [s0,e0, s1,e1, ...] are kept ranges, inclusive,
  // in player-index space (0-based, 0..lastFrameIndex). One full segment = [0, lastFrameIndex].
  // Kept sorted by start so the range slider + save stay ordered.
  const [editedSegments, setEditedSegments] = useState<number[]>([0, 0]);
  // Per-pair add-order ids, aligned 1:1 with the sorted pairs above (ids[k] tags pair k). Each add
  // mints a larger id, so the pair with the max id is the most recently added — that's what undo
  // drops first, even when the pair was inserted mid-timeline rather than at the tail.
  const nextSegmentId = useRef(1);
  const segmentIds = useRef<number[]>([0]);
  const freshSegmentId = () => nextSegmentId.current++;
  const [savingClip, setSavingClip] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [clipTitle, setClipTitle] = useState('');

  // Frame-image caches, one per view mode (a frame index means a different
  // image in each mode). The thermal-buffer cache below is mode-independent.
  const cacheImageRef = useRef<Record<ViewMode, ImageSrc[]>>({
    ir: [],
    visible: [],
    blended: [],
  });
  // What each cached picture knows of the scale lock (PictureLock), written with the picture; and the
  // same of the picture on screen, which is what the scale bar and its padlock answer to.
  const cacheLockRef = useRef<Record<ViewMode, (PictureLock | undefined)[]>>({ ir: [], visible: [], blended: [] });
  const shownLockRef = useRef<PictureLock | null>(null);
  // Current view mode. The state drives the toggle UI; the ref is what the
  // fetch/play closures read (they outlive renders — same pattern as
  // currFrameIdxRef), so switching mid-playback takes effect on the next tick. It opens on the view saved
  // with the experiment (chartSettings.viewMode — the owner's auto-save keeps it, like the isotherms). A
  // frame missing that render falls back to infrared (loadImage), so a saved view never blanks the player.
  const savedViewMode = experiment.chartSettings?.viewMode ?? 'ir';
  const [viewMode, setViewMode] = useState<ViewMode>(savedViewMode);
  const viewModeRef = useRef<ViewMode>(savedViewMode);
  // Whether this recording has the vis/mix companions (probed once below); legacy
  // telelab recordings don't, and then the toolbar's view-mode button never shows.
  // null = probe still pending; first paint waits for it (below) so the button never
  // pops into the toolbar after the fact and shifts its neighbours mid-click.
  const [viewModesAvailable, setViewModesAvailable] = useState<boolean | null>(null);
  const cacheThermoArrayBufferRef = useRef<ArrayBuffer[]>([]);
  // In-flight thermal-data fetches, keyed by frame index, so overlapping requests for the same frame
  // (e.g. the 3D playback prefetch + the 2D preloader) share one Storage download instead of racing.
  const pendingThermoRef = useRef<Map<number, Promise<ArrayBuffer>>>(new Map());
  // Bumped when the displayed frame's thermal buffer lands in the ref cache. The cache fill is
  // invisible to React, but the isotherm overlay reads that ref at render — without this bump a
  // fresh open (image wins the race against the .dat) paints the overlay empty and nothing ever
  // repaints it until playback happens to re-render the player.
  const [, setThermoFrameTick] = useState(0);
  const imageWrapperRef = useRef<HTMLDivElement>(null);

  // Composited PNG screenshot of the frame + thermometer / annotation / isotherm overlays (the player's
  // right-click menu).
  const saveScreenshot = async () => {
    if (!imageWrapperRef.current) return;
    try {
      await exportElementToPNG(imageWrapperRef.current, timestampedName('frame', 'png'));
    } catch (e) {
      console.error('failed to export screenshot', e);
      message.error('Failed to export screenshot');
    }
  };

  // "Set as thumbnail" (the right-click menu, owner only): the player as displayed becomes the picture
  // the experiment's cards show — charts laid over the player included, like the screenshot — and this
  // moment (the frame, the surface, the unit, with everything else read off the store) becomes the view
  // visitors open on (setExperimentThumbnail).
  const setAsThumbnail = () => {
    const el = imageWrapperRef.current;
    if (!el) return;
    void setExperimentThumbnail(experiment.id, () => captureElementThumbnail(el), {
      frame: currFrameIdxRef.current,
      surface3d: { open: surface3DOpen, view: surface3DView },
      unit: useCommonStore.getState().temperatureUnit,
    });
  };

  // currentFrameNumber is a recording-frame number (the stored thumbnail frame), so map it back into
  // player-index space before seeding the playhead. Treating it directly as a player index breaks
  // segmented clips whose thumbnail frame sits at a high recording number: the index lands outside
  // every segment and getRecordingIndex falls through to 0, fetching a non-existent data_0.png.
  // A photo set opens on the first photo of its order. Either way, the frame the owner left the clip on
  // wins (usePlayheadMemory — the experiment's saved view) while that frame is still in the clip.
  const playhead = usePlayheadMemory(experiment);
  // And the °C/°F it opens in — the third part of the saved view.
  useTemperatureUnitMemory(experiment);
  const currFrameIdxRef = useRef(
    playhead.saved !== null && playhead.saved <= lastFrameIndex
      ? playhead.saved
      : isPhotoSet
        ? frameAtPlace(0)
        : getPlayerIndex(currentFrameNumber),
  );
  // Index of the frame whose IMAGE is actually on screen. Lags currFrameIdxRef while a seeked-to
  // frame's image is still decoding — and that gap is exactly when pairing the isotherm overlay to
  // the playhead would draw the NEW frame's contours over the OLD frame's still-displayed image, so
  // the overlay (and the arrival bump in loadThermalDataOnFrame) key off this instead.
  const imgFrameIdxRef = useRef(currFrameIdxRef.current);
  // Which way up the picture on the frame is: the capture app files a capture as the sensor saw it and
  // says how to stand it (ExperimentDoc.rotation; a photo set says it photo by photo). The frame box
  // shows it upright (FrameTurn below); everything that reads the frame — the buffers, the sensors'
  // fractions — stays in the stored frame. Told to the charts beside the frame (useFrameRotation).
  const storedRotation: PictureRotation = isPhotoSet
    ? cleanRotation(experiment.photoRotations?.[imgFrameIdxRef.current])
    : cleanRotation(experiment.rotation);
  // …or the way up being tried in the Process panel (its Rotate key): of the recording, or of the one
  // photo of a set the panel is open on. Kept on Done, dropped on Cancel.
  const [rotationDraft, setRotationDraft] = useState<{ slot: number; rotation: PictureRotation } | null>(null);
  const draftSlot = isPhotoSet ? imgFrameIdxRef.current : 0;
  const frameRotation: PictureRotation =
    rotationDraft && rotationDraft.slot === draftSlot ? rotationDraft.rotation : storedRotation;
  const frameTurnRef = useRef<HTMLDivElement>(null);
  // (For what stands a picture upright off the page, between renders: the control bar's scrub pictures.)
  const frameRotationRef = useRef(frameRotation);
  frameRotationRef.current = frameRotation;
  // Where the visible picture stands against the infrared one, when its owner aligned it — in the app, or
  // with the Process panel's Align here (ExperimentDoc.visibleShift; a photo set says it photo by photo,
  // photoVisibleShifts): Blended's outlines are drawn there. The Visible view itself is NOT moved: it is
  // the visible frame as it was taken (user's call, 2026-12-07 — it used to be shown moved by the same, as
  // the app shows it). `shiftOfFrame`: of any frame (a photo of a set is frame = capture slot);
  // `visibleShift`: of the frame on screen.
  const recordingShift = useMemo(
    () => (isPhotoSet ? null : visibleShiftOf(experiment.visibleShift)),
    [isPhotoSet, experiment.visibleShift],
  );
  const photoShifts = experiment.photoVisibleShifts;
  // (What the document says. Through a ref, as the drafts below: a frame being made between renders reads
  // where its visible picture stands NOW.)
  const storedShiftOf = (index: number): VisibleShift | null =>
    isPhotoSet ? visibleShiftOf(Array.isArray(photoShifts) ? photoShifts[index] : null) : recordingShift;
  const storedShiftOfRef = useRef(storedShiftOf);
  storedShiftOfRef.current = storedShiftOf;
  // …or where the Process panel's Align sliders have it meanwhile (pictureAdjust/align.ts), by slot: a
  // recording is slot 0, a photo of a set its frame. Kept on Done, dropped on Cancel.
  const shiftDraftsRef = useRef<Readonly<Record<number, VisibleShift>>>({});
  const [, setShiftDraftTick] = useState(0);
  const shiftOfFrame = (index: number): VisibleShift | null => {
    const draft = shiftDraftsRef.current[isPhotoSet ? index : 0];
    return draft ? visibleShiftOf(draft) : storedShiftOfRef.current(index);
  };
  // Which place that is, for telling one Blended picture of a frame from another made before a move.
  const shiftSig = (index: number): string => {
    const shift = shiftOfFrame(index);
    return shift ? `${shift.x},${shift.y}` : '';
  };
  const visibleShift = shiftOfFrame(imgFrameIdxRef.current);
  useEffect(() => {
    useFrameRotation.setState({ rotation: frameRotation });
    return () => useFrameRotation.setState({ rotation: 0 });
  }, [frameRotation]);
  // The frame updateFrame was last asked to show. Frames download in parallel and land in any order — a
  // drag along the bar asks for every frame it passes — so one that lands after the playhead has moved
  // on is checked against this before it goes up (showFrame).
  const wantedFrameIdxRef = useRef(currFrameIdxRef.current);

  /**
   * This is the only one true state for Player.
   * Only image change would cause rerender, not even frame index.
   * We need index to fetch image first, and render the sence after we got the image. Nothing else can cause rerender.
   * So everything is updated together with image change, no other intermiddle state.
   * Try use ref for other valus if possible
   */
  const [currFrameImg, setCurrFrameImg] = useState<ImageSrc>();
  // The shown picture's own shape (width ÷ height), for the desktop width cap: App.css sizes the frame
  // by height, and needs the shape to know the height at which the width would pass the cap (see
  // .current-frame-image there). Read off the picture as it loads; a recording's frames all share one.
  const [frameAspect, setFrameAspect] = useState<number | null>(null);
  const onFrameLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    if (naturalWidth > 0 && naturalHeight > 0) setFrameAspect(naturalWidth / naturalHeight);
  };
  // Mobile: a long press on the player synthesises a contextmenu so the right-click menu opens. The
  // wrapper only mounts once the first frame loads, so re-bind then (currFrameImg flips truthy once).
  useLongPressContextMenu(imageWrapperRef, !!currFrameImg);

  const [lineplotThermoData, setLineplotThermoData] = useState<LineplotData | null>(null);

  // The T(t) plot (and its optional whole-frame min/max/mean overlay) builds its series from the
  // ≤25-frame sample, so enabling it turns the sampled loader on.
  // …and so does a reading's own chart (charts/readingPlot.tsx), which is drawn from the same sample.
  const showLineplotThremoData =
    graphsOptions?.includes(ExperimentGraphOption.time) ||
    graphsOptions?.includes(ExperimentGraphOption.rate) ||
    (experiment.chartSettings?.readings?.length ?? 0) > 0;
  const showIsotherms = graphsOptions?.includes(ExperimentGraphOption.isotherm);
  // The scale-bar overlay reads the current frame's decoded grid (its min/max), so it needs the frame's
  // .dat fetched just like isotherms do.
  const showScaleBar = scaleBarShown(graphsOptions);
  // The T(r) profile plot samples the current frame's decoded grid, so it needs the .dat fetched too, and
  // its chart must repaint when a seeked-to frame's buffer arrives (same as the isotherm overlay).
  const showProfile = graphsOptions?.includes(ExperimentGraphOption.lineProfile);
  // The on-image line overlay is independent of the T(r) chart: it draws (and reads the current frame's
  // .dat for its endpoint temperatures) whenever ANY transect exists — even with the chart off or the
  // Charts grid full. So the frame-data plumbing below keys off "a line exists", not the chart toggle.
  const hasProfileLines = !!experiment.profileLines?.length;
  // The virtual sensors (sensors/sensorLayer.tsx) read the frame's grid as well, wherever one is on the
  // frame. And the sampled run of frames is needed by any sensor with a reading that one frame cannot
  // give — a rate, a speed, an energy — for the label it shows on the frame (T(t), which draws the
  // sensors' curves, asks for the run itself). Not on a photo set, whose frames have no clock.
  const hasSensors = !!experiment.sensors?.length;
  // …and by a thermometer whose label shows how fast it changes (its menu's Reading), whatever charts are on.
  const thermometersShowRate = useCommonStore((state) =>
    thermometersId.some((id) => state.thermometerMap.get(id)?.primary === 'rate'),
  );
  const sensorsNeedRun =
    !isPhotoSet &&
    (thermometersShowRate || !!experiment.sensors?.some((s) => SENSOR_SPECS[s.kind]?.channels.some((c) => c.time)));
  // The N(T) histogram bins the current frame's decoded grid, so it needs the .dat fetched too, and its
  // bars must repaint when a seeked-to frame's buffer arrives (same as the isotherm overlay / profile plot).
  const showHistogram = graphsOptions?.includes(ExperimentGraphOption.histogram);
  // Δ frame-difference overlay: reads the current frame's grid (same as isotherms) AND a reference frame's
  // grid (fetched separately below). Its reference-frame player index is session-local (default 0).
  const showDiff = graphsOptions?.includes(ExperimentGraphOption.diff);
  const [diffRefIndex, setDiffRefIndex] = useState(0);
  const needCurrFrameThermoData =
    thermometersId.length > 0 ||
    !!showIsotherms ||
    showScaleBar ||
    hasProfileLines ||
    hasSensors ||
    !!showHistogram ||
    !!showDiff;
  // Latest-ref mirrors for the arrival bump: the load closures outlive renders (same pattern as
  // viewModeRef), and these overlays are the cache's only render-time readers — with both off
  // (thermometer-only sessions also fetch .dat), a bump would re-render the whole tree for nothing.
  const showIsothermsRef = useRef(showIsotherms);
  showIsothermsRef.current = showIsotherms;
  const showScaleBarRef = useRef(showScaleBar);
  showScaleBarRef.current = showScaleBar;
  const hasProfileLinesRef = useRef(hasProfileLines);
  hasProfileLinesRef.current = hasProfileLines;
  const hasSensorsRef = useRef(hasSensors);
  hasSensorsRef.current = hasSensors;
  const showHistogramRef = useRef(showHistogram);
  showHistogramRef.current = showHistogram;
  const showDiffRef = useRef(showDiff);
  showDiffRef.current = showDiff;

  // Palette detection: when the scale bar is shown for an experiment with no stored palette, infer the
  // FLIR palette once from the IR render's pixels vs the frame temperatures (utils/paletteDetect).
  // Session-only (the player remounts per experiment); the resolved key feeds ScaleBar so its ramp
  // matches the baked image instead of the approximate fallback.
  const [detectedPalette, setDetectedPalette] = useState<string | null>(null);
  const detectedPaletteRef = useRef(detectedPalette);
  detectedPaletteRef.current = detectedPalette;
  const paletteDetectDoneRef = useRef(false);
  const paletteDetectingRef = useRef(false);

  // THE SCALE LOCK (utils/scaleLock.ts; the capture app's padlock on its scale strip). Open, every frame
  // is coloured over its own range. Closed, the range is the viewer's and holds for the whole recording:
  // the Infrared picture, and the infrared half of a Blended picture that is made here, are painted from
  // each frame's temperatures over it, through the palette the frame was recorded in (fetchPicture) — one
  // range for the two views. The visible frame and the camera's own Blended picture (mix_N.jpg: a
  // recording from before 2026-10-08, a photo that kept no visible picture) are renders no temperature
  // grid reproduces: on those the lock is kept but not in force — the bar shows each frame's own numbers,
  // never a legend for colours that do not follow it, and the padlock is dimmed and says why.
  // It is the experiment's (chartSettings.scaleLock): the owner's is saved with the rest of the view and
  // is there for everyone who opens it; a visitor's lasts the visit. Read through a ref by the loaders,
  // which outlive renders.
  const savedScaleLock = experiment.chartSettings?.scaleLock;
  const scaleLock = useMemo(() => scaleLockOf(savedScaleLock), [savedScaleLock]);
  const scaleLockRef = useRef(scaleLock);
  scaleLockRef.current = scaleLock;
  // THE PALETTE PICK (utils/palettePick.ts; the capture app's Palette…, here the toolbar's Palette key and
  // a click on the scale bar's ramp) is the lock's other half: the same two views are painted from the
  // temperatures through the picked palette instead of the one the capture was recorded in, over the
  // locked range when there is one and each frame's own otherwise. Kept the same way
  // (chartSettings.palette), one for a whole photo set; a pick of the palette a frame was recorded in is
  // no pick, and that frame is shown as recorded.
  const palettePick = useMemo(
    () => palettePickOf(experiment.chartSettings?.palette),
    [experiment.chartSettings?.palette],
  );
  const palettePickRef = useRef(palettePick);
  palettePickRef.current = palettePick;
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The palette a frame was RECORDED in: the one its picture was made in — a photo's own in a mixed set,
  // the experiment's, or (a legacy upload that names none) the one read off its pictures. A camera-timed
  // take is painted here anyway, through the painter's fallback where its document names none. Null: not
  // known (yet) — under the lock alone such a frame is not repainted (in another palette it would be
  // another picture); a pick paints it whatever it was recorded in.
  const recordedPaletteOf = (index: number): string | null =>
    normalizePaletteName(isPhotoSet ? experiment.photoPalettes?.[index] : null) ??
    normalizePaletteName(experiment.palette) ??
    (cameraTimed ? FALLBACK_PAINT_PALETTE : detectedPaletteRef.current);
  // What frame `index` is painted with here — the pick, the lock, or both: null where it is shown as
  // recorded (neither, or a frame that cannot be painted from its temperatures: a picture-only photo, a
  // locked frame whose palette is not known).
  const paintOf = (index: number): FramePaint | null =>
    framePaint(palettePickRef.current, recordedPaletteOf(index), scaleLockRef.current, hasThermal(index));
  // The lock as frame `index` is painted: null while it is open, and where the frame cannot be painted.
  const lockOf = (index: number): ScaleRange | null => paintOf(index)?.range ?? null;

  // Hand the AI the frame the way the student sees it. A Q&A moment carries a capture of the player box —
  // the frame PLUS the probe markers, annotation callouts and transect lines drawn over it — so the model
  // reads the picture the question is about instead of the bare stored render it would otherwise load.
  // Fired after the moment is attached rather than before: html2canvas takes a beat and the chip must not
  // wait on it (the store swaps the capture in when it lands).
  //
  // It WAITS for the displayed frame to be the moment's frame instead of giving up on it, because the two
  // frames a student most wants to attach are exactly the two least likely to be decoded already: nothing
  // preloads backwards, and preloadFrame stops one short of the last frame — so attaching at 0:00 or at
  // the end used to race the download and silently produce an overlay-less capture. Nothing is blocked on
  // the wait; the chip is already up.
  const captureMomentOverlay = async (recordingIndex: number, playerIndex: number) => {
    const el = imageWrapperRef.current;
    if (!el) return;
    const mode = viewModeRef.current;
    for (
      let waited = 0;
      imgFrameIdxRef.current !== playerIndex && waited < CAPTURE_WAIT_MS;
      waited += CAPTURE_POLL_MS
    ) {
      await new Promise((resolve) => setTimeout(resolve, CAPTURE_POLL_MS));
    }
    // Still not this frame (a failed fetch, or the playhead moved on): a composite of some other instant
    // would be worse than none, since the moment's numbers come from THIS frame.
    if (imgFrameIdxRef.current !== playerIndex || viewModeRef.current !== mode) return;
    try {
      // Charts laid over the player are left out, and so is the 3D surface when it's up in place: the model
      // is being handed the frame with its probes, not what covers it.
      const overlay = await captureElementImage(el, {
        ignoreSelector: `${PLAYER_CHART_OVERLAY_SELECTOR}, ${SURFACE3D_INLINE_SELECTOR}`,
      });
      if (imgFrameIdxRef.current !== playerIndex || viewModeRef.current !== mode) return;
      useCommonStore.getState().setAttachedMomentOverlay(recordingIndex, overlay, mode);
    } catch (e) {
      // Not worth telling the user about: the moment still works, the server just falls back to the bare
      // stored render, and the lightbox draws the markers live anyway.
      console.error('failed to capture the attached moment with its overlays', e);
    }
  };

  // Snapshot the current playhead into the store — a Q&A "moment" (purpose 'qa', staff, capped at 3), a
  // single-frame key moment ('keyMoment', owner), the start / end of a key-moment span ('spanStart' /
  // 'spanEnd', owner), or re-anchoring an existing moment ('reanchor', owner; `target` is its old
  // recordingIndex). Only the player can build this: it owns the frame index, the on-screen image, and
  // the live probe readings. Frozen at call time so later playback doesn't drift it.
  const snapshotCurrentMoment = (purpose: SnapshotPurpose = 'qa', target?: number) => {
    if (purpose === 'qa') {
      // Attaching is allowed whatever the selected Q&A model is: a text-only model can't see the frame,
      // but the server still feeds it that moment's readings + frame stats (the panel says so).
      if (!canAskMoment) return;
    } else if (!isOwner) {
      return; // key moments / spans are the owner's to curate
    }
    const playerIndex = currFrameIdxRef.current;
    const recordingIndex = getRecordingIndex(playerIndex);
    const tSeconds = Number(clock.timeOf(playerIndex).toFixed(1));
    const store = useCommonStore.getState();
    const readings = thermometersId
      .map((id, i) => {
        const t = store.thermometerMap.get(id);
        return t ? { label: t.name?.trim() || `T${i + 1}`, value: t.value } : null;
      })
      .filter((r): r is { label: string; value: number } => r !== null);

    // Finalize a span: pair the current frame (the end) with the pending start marked earlier.
    if (purpose === 'spanEnd') {
      const start = store.pendingSpanStart;
      if (!start) return;
      if (recordingIndex <= start.recordingIndex) {
        message.info('The end of a range must come after its start.');
        return;
      }
      store.addKeyMoment({ ...start, endRecordingIndex: recordingIndex, endTSeconds: tSeconds });
      store.setPendingSpanStart(null);
      return;
    }

    // Re-anchor an existing moment's start to the current frame (keeps its caption / span end).
    if (purpose === 'reanchor') {
      if (target === undefined) return;
      const marked = store.keyMoments;
      const m = marked.find((k) => k.recordingIndex === target);
      if (!m) return;
      if (marked.some((k) => k.recordingIndex !== target && k.recordingIndex === recordingIndex)) {
        message.info('There’s already a key moment on this frame.');
        return;
      }
      if (m.endRecordingIndex !== undefined && recordingIndex >= m.endRecordingIndex) {
        message.info('Move the start before the end of the range.');
        return;
      }
      store.reanchorKeyMoment(target, { recordingIndex, tSeconds, thumbnail: currFrameImg ?? '', readings });
      return;
    }

    // Move a span's end to the current frame (start unchanged).
    if (purpose === 'reanchorEnd') {
      if (target === undefined) return;
      const m = store.keyMoments.find((k) => k.recordingIndex === target);
      if (!m) return;
      if (recordingIndex <= m.recordingIndex) {
        message.info('The end of a range must come after its start.');
        return;
      }
      store.reanchorKeyMomentEnd(target, recordingIndex, tSeconds);
      return;
    }

    // qa / keyMoment / spanStart all snapshot the current frame; check the destination's cap first.
    if (purpose === 'qa') {
      const attached = store.attachedMoments;
      if (attached.length >= 3 && !attached.some((m) => m.recordingIndex === recordingIndex)) {
        message.info('You can attach up to 3 moments — remove one first.');
        return;
      }
    } else {
      const marked = store.keyMoments;
      if (marked.length >= MAX_KEY_MOMENTS && !marked.some((m) => m.recordingIndex === recordingIndex)) {
        message.info(`You can mark up to ${MAX_KEY_MOMENTS} key moments — remove one first.`);
        return;
      }
    }
    const moment = { recordingIndex, tSeconds, thumbnail: currFrameImg ?? '', readings };
    if (purpose === 'qa') {
      store.addAttachedMoment(moment);
      // The bare frame is on the chip now; the composite (frame + probes + notes) replaces it when the
      // capture lands, and is what the question carries to the model. Key moments keep the bare frame:
      // their thumbnail is rebuilt from the stored render on every reload, and would not match.
      captureMomentOverlay(recordingIndex, playerIndex);
    } else if (purpose === 'spanStart') store.setPendingSpanStart(moment);
    else store.addKeyMoment(moment);
  };
  const snapshotRef = useRef(snapshotCurrentMoment);
  snapshotRef.current = snapshotCurrentMoment;

  const fetchThermalData = async (index: number): Promise<ArrayBuffer> => {
    const cached = cacheThermoArrayBufferRef.current[index];
    if (cached) return cached;
    if (!hasThermal(index)) throw new Error('This photo has no temperature data.');
    // In-flight dedupe: concurrent callers for the same frame (the line-plot loader, the current-frame
    // isotherm load, a prefetch) share one getBytes and one resulting buffer — so the identity-keyed
    // decode cache never sees two distinct objects for the same frame.
    const inFlight = pendingThermoRef.current.get(index);
    if (inFlight) return inFlight;
    const mappedIndex = getRecordingIndex(index);
    const load = getBytes(ref(firebaseStorage, `recordings/${recordingId}/data_${mappedIndex}.dat`))
      .then((buf) => {
        cacheThermoArrayBufferRef.current[index] = buf;
        return buf;
      })
      .finally(() => pendingThermoRef.current.delete(index));
    pendingThermoRef.current.set(index, load);
    return load;
  };

  const loadThermoDataForPlot = async () => {
    const sampled = sampleFrameIndices(lastFrameIndex + 1, LINEPLOT_POINTS_RECORDING);
    // Picture-only photos have no frame to sample; the per-frame charts a set can show (T(r), N(T))
    // only need the fixed temperature axis this set feeds, so leaving them out changes nothing.
    const indices = photoThermal ? sampled.indices.filter(hasThermal) : sampled.indices;
    const { step } = sampled;
    if (indices.length === 0) return;
    // Each sample is a Storage getBytes (fetchThermalData dedupes + caches). Bound concurrency so we don't
    // open ~50 requests at once, and so early samples aren't gated on the slowest of the whole batch.
    const CONCURRENCY = 8;
    const arrayBuffer: ArrayBuffer[] = new Array(indices.length);
    let next = 0;
    const worker = async () => {
      let i = next++;
      while (i < indices.length) {
        arrayBuffer[i] = await fetchThermalData(indices[i]);
        i = next++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, indices.length) }, worker));

    // fetchThermalData already caches each sampled frame under its player index, so no extra cache-set here.
    // A camera-timed take's samples are not evenly spaced in time: the chart asks the take's clock
    // (LineplotData.timeOf / indexAt). Built from the frame index as read HERE — this can run before the
    // render that carries it — so the chart's times never start out on the mean-rate fallback.
    if (cameraTimed && recordingId) {
      const times = (await loadFrameIndex(recordingId))?.captureMs ?? null;
      const live = playerClock(experiment, lastFrameIndex, getRecordingIndex, times);
      setLineplotThermoData({
        arrayBuffer,
        step,
        secondPerFrame: live.secondsPerFrame,
        timeOf: live.timeOf,
        indexAt: live.indexAt,
      });
      return;
    }
    setLineplotThermoData({ arrayBuffer, step, secondPerFrame: spf, captureTimeOf });
  };

  const loadThermalDataOnFrame = async (index: number): Promise<void> => {
    // Early-out on a cache hit WITHOUT ticking: a hit means the overlay already has this frame, and an
    // extra tick would double-render every frame during isotherm playback. Fetch dedupe + caching now
    // live in fetchThermalData. A picture-only photo has nothing to load — and nothing to tick for.
    if (cacheThermoArrayBufferRef.current[index] || !hasThermal(index)) return;
    await fetchThermalData(index);
    // Checked at arrival, not at request: a prefetch issued for a future frame may land after the
    // playhead has moved onto it. Matched against the DISPLAYED frame (not the playhead) so a
    // buffer for a seeked-to frame whose image is still decoding doesn't repaint the overlay
    // against the old image — the image's own arrival render pairs them up instead.
    if (
      (showIsothermsRef.current ||
        showScaleBarRef.current ||
        hasProfileLinesRef.current ||
        hasSensorsRef.current ||
        showHistogramRef.current ||
        showDiffRef.current) &&
      index === imgFrameIdxRef.current
    )
      setThermoFrameTick((v) => v + 1);
  };

  const updateThermometersByFrame = (index: number) => {
    // This frame's thermal buffer may not be cached (yet): a seek mid-download, a failed .dat fetch, or
    // the thermo-refresh nonce firing asynchronously (undo/redo, a finished AI report injecting probes)
    // while the playhead moves. Keep the previous readings rather than decode undefined and crash — the
    // next frame tick recomputes them anyway.
    const arrayBuffer = cacheThermoArrayBufferRef.current[index];
    if (!arrayBuffer) return;
    useCommonStore.getState().setStore((state) => {
      for (const thermometerId of thermometersId) {
        const thermometer = state.thermometerMap.get(thermometerId);
        if (thermometer) {
          thermometer.value = getThermometerValue(arrayBuffer, thermometer);
        }
      }
    });
  };

  /** x,y is [0,1] */
  const updateThermoemterByPosition = (id: string, x: number, y: number) => {
    useCommonStore.getState().setStore((state) => {
      const thermometer = state.thermometerMap.get(id);
      if (thermometer) {
        thermometer.x = x;
        thermometer.y = y;
        // Called on every move of a drag, so it can land on a frame whose thermal data hasn't arrived
        // (dragging while the recording plays): the probe still moves and keeps its last reading until
        // the next frame tick re-reads it.
        const arrayBuffer = cacheThermoArrayBufferRef.current[currFrameIdxRef.current];
        if (arrayBuffer) thermometer.value = getThermometerValue(arrayBuffer, thermometer);
      }
    });
  };

  /** Add a thermometer at [0,1] image coords (default centre) — `overArea`: with a rectangle to measure
   *  in — reading its value from the current frame.
   *  `aiPlaced` marks a probe the Lab Assistant dropped, so it displays distinctly from the user's own. */
  const addThermometerAt = async (x = 0.5, y = 0.5, aiPlaced = false, overArea = false) => {
    const id = crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.round(performance.now())}`;
    await loadThermalDataOnFrame(currFrameIdxRef.current);
    const arrayBuffer = cacheThermoArrayBufferRef.current[currFrameIdxRef.current];
    // (Over an area: a rectangle about the point, of the size a measuring area starts at.)
    const spot = overArea
      ? { x, y, measuringAreaType: MeasuringAreaType.Rectangle, measuringAreaWidth: 0.15, measuringAreaHeight: 0.15 }
      : { x, y };
    const value = arrayBuffer ? getThermometerValue(arrayBuffer, spot) : 0;
    const store = useCommonStore.getState();
    store.addThermometer(experiment.id, { id, ...spot, value, unit: TemperatureUnit.celsius, aiPlaced });
    store.selectFrameItem('thermometers', id);
    return id;
  };

  // Set the selected thermometer's measuring-area type, then refresh its reading from the current
  // frame (the player holds the thermal buffer that updateThermoemterByPosition reads).
  const onPickMeasuringArea = (type: MeasuringAreaType) => {
    if (!menuTarget) return;
    const { id: tId, x, y, measuringAreaWidth, measuringAreaHeight } = menuTarget;
    useCommonStore.getState().updateThermometer(tId, {
      measuringAreaType: type,
      measuringAreaWidth: measuringAreaWidth ?? 0.15,
      measuringAreaHeight: measuringAreaHeight ?? 0.15,
    });
    updateThermoemterByPosition(tId, x, y);
  };

  // The thermometer's Type: turned into a sensor that reads the same place, it is a thermometer no longer
  // and this menu, which was its own, goes with it.
  const onPickThermometerType = (kind: InstrumentKind) => {
    const instrument = menuTarget && instrumentOf(experiment.id, 'thermometers', menuTarget.id);
    if (!instrument) return;
    if (pickType(experiment.id, instrument, kind, cacheThermoArrayBufferRef.current[currFrameIdxRef.current]))
      setMenuOpen(false);
  };

  // Menu "Add …": drop at the recorded right-click position (falling back to the centre).
  const onAddThermometerFromMenu = () => {
    const p =
      lastContextPos.current &&
      clickFraction('thermometers-wrapper', lastContextPos.current.x, lastContextPos.current.y);
    if (p) addThermometerAt(p.x, p.y);
    else addThermometerAt();
  };
  const onAddAnnotationFromMenu = () => {
    const p =
      lastContextPos.current &&
      clickFraction('annotations-wrapper', lastContextPos.current.x, lastContextPos.current.y);
    annotationsRef.current?.add(p ?? undefined);
  };

  // Every right-click that can open the player menu (blank or a thermometer — annotation callouts
  // stop propagation) records the cursor (for "Add … here") and freezes the menu's target.
  const onWrapperContextMenu = (e: React.MouseEvent) => {
    lastContextPos.current = { x: e.clientX, y: e.clientY };
    const sel = useCommonStore.getState().frameSelection;
    const several = frameSelectionSize(sel) > 1;
    setMenuSelection(several ? sel : null);
    setMenuTargetId(several ? null : (sel.thermometers[0] ?? null));
    setMenuProfileLineId(several ? null : (sel.profileLines[0] ?? null));
  };

  // "Add a line" from the right-click menu — same as the toolbar button: drop a transect on the frame and
  // nothing else. The overlay is independent of the T(r) chart, so this works even when the grid is full.
  const onAddProfileLineFromMenu = () => useCommonStore.getState().addProfileLine(experiment.id);
  // A thermoprotractor, where the menu was opened.
  const onAddProtractorFromMenu = () => addShapedLine(experiment.id, 'arc', lastContextPos.current);
  // A thermometer over an area, where the menu was opened — as the toolbar's Area key puts one down at the
  // center (user, 2026-12-20: "右键菜单的 Add 里把 Heat flow 换成area"; a heat flow arrow is a Type of it now).
  const onAddAreaFromMenu = () => {
    const p =
      lastContextPos.current &&
      clickFraction('thermometers-wrapper', lastContextPos.current.x, lastContextPos.current.y);
    if (p) addThermometerAt(p.x, p.y, false, true);
    else addThermometerAt(0.5, 0.5, false, true);
  };
  // A thermoruler's Add Point / Delete Point: at, or nearest, where its menu was opened.
  const onAddRulerPointFromMenu = (lineId: string) => addRulerPoint(experiment.id, lineId, lastContextPos.current);
  const onDeleteRulerPointFromMenu = (lineId: string) =>
    deleteRulerPoint(experiment.id, lineId, lastContextPos.current);

  // The thermometer the T(t) chart plots the others against (chartSettings.line.referenceId), null while
  // none is chosen — and undefined on a photo set, which has no T(t) chart: nothing about it is offered.
  const timeReferenceId = isPhotoSet ? undefined : (experiment.chartSettings?.line?.referenceId ?? null);

  // Right-click menu: a selected thermometer gets Measuring Area + delete it; the empty image gets
  // add thermometer / add annotation / delete all. Every delete confirms first.
  // (What the menu's radios show — a line's Reading, the recording's Time Unit — is kept on the experiment,
  // so the menu is built again when one is picked.)
  const contextMenuItems: MenuProps['items'] = buildPlayerContextMenu({
    expId: experiment.id,
    multiSelect: menuSelection
      ? {
          count: frameSelectionSize(menuSelection),
          onDelete: () => confirmDeleteFrameItems(experiment.id, menuSelection, removeAnnotations),
        }
      : undefined,
    selectedThermometer: menuTarget,
    thermometersId,
    annotationCount,
    selectedProfileLine: menuProfileLine,
    profileLines: experiment.profileLines,
    onAddProfileLine: onAddProfileLineFromMenu,
    onAddProtractor: onAddProtractorFromMenu,
    onAddArea: onAddAreaFromMenu,
    onAddRulerPoint: onAddRulerPointFromMenu,
    onDeleteRulerPoint: onDeleteRulerPointFromMenu,
    canAddAnnotation: canAnnotate,
    onAdd: onAddThermometerFromMenu,
    onAddAnnotation: onAddAnnotationFromMenu,
    onPickMeasuringArea,
    onPickThermometerType,
    onCloseMenu: () => setMenuOpen(false),
    frame: {
      expId: experiment.id,
      buffer: cacheThermoArrayBufferRef.current[imgFrameIdxRef.current],
      thermalData: isPhotoSet ? null : lineplotThermoData,
      currFrameIndex: currFrameIdxRef.current,
      still: isPhotoSet,
    },
    noClock: isPhotoSet,
    hiddenOnFrame,
    onDeleteEverything: () =>
      confirmDeleteAllFrameItems(experiment.id, annotationsRef.current?.ids() ?? [], removeAnnotations),
    // Only offered while the Δ overlay is on: make the displayed frame the difference reference.
    onSetDiffReference: showDiff ? () => setDiffRefIndex(imgFrameIdxRef.current) : undefined,
    onScreenshot: saveScreenshot,
    onSetThumbnail: isOwner ? setAsThumbnail : undefined,
    surface3D: surface3DInPlace,
    canAskMoment,
    onAskMoment: () => {
      snapshotCurrentMoment('qa');
      // Surface the freshly attached chip: jump to the Analysis tab where the Q&A panel lives.
      useCommonStore.getState().requestOpenAnalysisTab();
    },
  });

  // PROCESSED VIEWS. A capture processed in the app (its Adjust panel: sliders and effects, a set for
  // each view) comes up with those settings on its document, never in its files (pictureAdjust/doc.ts).
  // A view that has them is drawn with them here: every frame's picture goes through the app's own
  // recipe after it is fetched or made (loadImage; pictureAdjust/adjustFrame.ts, in a worker) and is
  // cached, shown, captured and made a thumbnail of as the frame it stands in for. A recording's views
  // are processed whole; a photo set's photo by photo (frame k is capture slot k).
  const adjusts = useMemo(
    () => experimentAdjusts(experiment, photoCount),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [experiment.pictureAdjust, experiment.photoPictureAdjust, photoCount],
  );
  const adjustsRef = useRef(adjusts);
  adjustsRef.current = adjusts;
  // THE PROCESS PANEL (pictureAdjust/processPanel.tsx; the toolbar's Process key opens it). While it is
  // open the settings every picture is drawn with are its working copy — the experiment's, as the panel
  // has changed them — and nothing is kept until Done (the panel's, or a second click on the toolbar's
  // key). `peeking`: its compare key is held, and the frame on screen is shown as made meanwhile
  // (`peekSrc`, laid in the picture's place: the processed picture is not touched, so letting go has it
  // back at once — made again, it came back a moment late; user, 2026-11-23).
  const [working, setWorking] = useState<ExperimentAdjusts | null>(null);
  const workingRef = useRef<ExperimentAdjusts | null>(null);
  const [peeking, setPeeking] = useState(false);
  const peekingRef = useRef(false);
  const [peekSrc, setPeekSrc] = useState<string | null>(null);
  const peekUrlRef = useRef<string | null>(null);
  const peekSeqRef = useRef(0);
  const [savingProcess, setSavingProcess] = useState(false);
  // Whether this browser turned out unable to draw a processed picture at all (no WebGL): then they are
  // shown as made, and the Process key says why.
  const [adjustUnavailable, setAdjustUnavailable] = useState(false);
  const adjustUnavailableRef = useRef(false);
  // The settings frame `index` is drawn with in `mode` right now; null = as made.
  const adjustOf = (index: number, mode: ViewMode): PictureAdjust | null =>
    adjustUnavailableRef.current ? null : frameAdjust(workingRef.current ?? adjustsRef.current, mode, index);
  // Bumped when what the cached pictures are changes under them (the toggle): a picture still being
  // made for the old state is dropped when it lands.
  const pictureEpochRef = useRef(0);
  // The cached Infrared picture of a frame AS MADE — what the Blended synthesis and the palette detection
  // read. Not the cache's entry while that is a processed picture, or one painted over the scale lock or
  // through a picked palette.
  const madeInfraredCached = (index: number): ImageSrc =>
    adjustOf(index, 'ir') || cacheLockRef.current.ir[index]?.applied || cacheLockRef.current.ir[index]?.palette
      ? undefined
      : cacheImageRef.current.ir[index];

  // Whether this recording's upload carries mix_N.jpg: null until the first Blended frame is asked for,
  // then what Storage said. A recording made with the app since 2026-10-08 has none, and after the one
  // 404 that tells us so every Blended frame is synthesized straight away instead of asking again.
  // (A camera-timed take never uploads one: no first 404 to learn it from.)
  const mixFramesRef = useRef<boolean | null>(cameraTimed ? false : null);

  // A camera-timed take's infrared picture of one frame, painted from its data_N.dat (the take uploads
  // no data_N.png): the frame's temperatures over the range the camera coloured it over (the frame index;
  // its own coldest to warmest when the index has none), through the doc's palette — the capture app's
  // recipe (utils/thermalPaint). Waits for the frame index, so the first frames are not painted over
  // another range than the rest.
  // Asks for one frame while it is being painted (the preloader and the playhead) share the one painting.
  // Under the scale lock or a palette pick (`paint`, paintOf) ANY recording's frame is painted this way,
  // one that has a data_N.png too: through the paint's palette — the pick, else the one its picture was
  // made in — over the locked range, or with none the range its own picture is in (the camera's for a
  // camera-timed frame; the frame's own coldest to warmest for a baked render, which is how it was gained).
  const pendingPaintRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const paintInfrared = (index: number, paint: FramePaint | null = null): Promise<Blob> => {
    const key = `${index}:${paintSig(paint)}`;
    const pending = pendingPaintRef.current.get(key);
    if (pending) return pending;
    const range = paint?.range ?? null;
    const painting = (async () => {
      const [buffer, frames] = await Promise.all([
        fetchThermalData(index),
        !range && cameraTimed && recordingId ? loadFrameIndex(recordingId) : null,
      ]);
      return paintedFrameBlob(
        getDecodedFrame(buffer),
        paint ? paint.palette : experiment.palette,
        range ?? frameScaleOf(frames, getRecordingIndex(index)),
      );
    })().finally(() => pendingPaintRef.current.delete(key));
    pendingPaintRef.current.set(key, painting);
    return painting;
  };

  const blendHalvesRef = useRef<Map<string, Promise<Blob>>>(new Map());
  // One frame's render in the given mode. Blended is mix_N.jpg where the upload has it (photo sets,
  // recordings before 2026-10-08, street takes); otherwise it is synthesized from the infrared render and
  // vis_N.jpg with the app's own recipe (utils/msxSynth) — the app no longer stores FLIR's blend. Rejects
  // when the frame has no visible-light still either; loadImage then shows infrared.
  // Under the scale lock or a palette pick (paintOf) the Infrared picture, and the infrared half of a
  // Blended picture made here, are painted from the frame's temperatures — over the locked range, through
  // the picked palette; the picture says so (`lock`, `palette`).
  // `locked` false: the picture as recorded, whatever the lock and the pick.
  const fetchPicture = async (index: number, mode: ViewMode, locked = true): Promise<FramePicture> => {
    const mappedIndex = getRecordingIndex(index);
    const at = (file: string) => getBlob(ref(firebaseStorage, `recordings/${recordingId}/${file}`));
    const asRecorded = (blob: Blob): FramePicture => ({ blob, lock: null, palette: null });
    if (mode === 'visible') return asRecorded(await at(VIEW_MODE_FILE.visible(mappedIndex)));
    const paint = locked ? paintOf(index) : null;
    const painted = (blob: Blob, by: FramePaint): FramePicture => ({
      blob,
      lock: by.range,
      palette: by.picked ? by.palette : null,
    });
    if (mode === 'ir') {
      if (paint) return painted(await paintInfrared(index, paint), paint);
      return asRecorded(await (cameraTimed ? paintInfrared(index) : at(VIEW_MODE_FILE.ir(mappedIndex))));
    }
    // The two pictures a Blended frame is made from. While the Process panel is open they are held: its
    // Align sliders make the frame on screen again at every move, and must not download them each time.
    // And while the scale is locked, for the same reason: an end being set makes it again at every step.
    // (A palette is picked once, not stepped through: its frames are fetched as any other's.)
    const half = (file: string): Promise<Blob> => {
      if (!workingRef.current && !scaleLockRef.current) return at(file);
      const held = blendHalvesRef.current;
      const had = held.get(file);
      if (had) return had;
      const fetched = at(file);
      held.set(file, fetched);
      fetched.catch(() => held.delete(file));
      while (held.size > BLEND_HALVES_KEPT) held.delete(held.keys().next().value as string);
      return fetched;
    };
    // A photo whose visible picture was aligned (in the app, or with the Process panel's Align here): the
    // stored blend has its outlines where the camera put them, so this one is made here, with the outlines
    // moved — as the app shows it. And a photo under the scale lock or a palette pick: the stored blend
    // has the camera's colours printed in it, so this one is made here from the photo's temperatures,
    // over the locked range and through the picked palette (the app's rule for a still that kept its
    // visible picture). One that cannot be made (no visible picture after all) falls back to the stored
    // blend below.
    const shift = shiftOfFrame(index);
    if (isPhotoSet && (shift || paint)) {
      try {
        const visible = half(VIEW_MODE_FILE.visible(mappedIndex));
        if (paint) {
          const [dat, visBlob] = await Promise.all([fetchThermalData(index), visible]);
          const blob = await blendedFrameBlob({
            ir: { kind: 'temps', dat, palette: paint.palette, scale: paint.range },
            vis: visBlob,
            shift,
          });
          return painted(blob, paint);
        }
        const [ir, visBlob] = await Promise.all([
          madeInfraredCached(index) ?? half(VIEW_MODE_FILE.ir(mappedIndex)),
          visible,
        ]);
        return asRecorded(await blendedFrameBlob({ ir: { kind: 'picture', picture: ir }, vis: visBlob, shift }));
      } catch {
        // The stored blend, then.
      }
    }
    if (mixFramesRef.current !== false) {
      try {
        const mix = await at(VIEW_MODE_FILE.blended(mappedIndex));
        mixFramesRef.current = true;
        return asRecorded(mix);
      } catch {
        // A recording with mix frames can still miss one (the recorder skipped a still): synthesize
        // that frame and keep asking for the rest.
        if (mixFramesRef.current === null) mixFramesRef.current = false;
      }
    }
    // Made in a worker (utils/blendedFrame): on this thread the decodes, the blend and the encode of one
    // frame took longer than a camera-timed take's frame lasts, and Blended playback stuttered.
    const vis = half(VIEW_MODE_FILE.visible(mappedIndex));
    // The lock and the pick reach a recording whose every Blended frame is made here. One that plays the
    // camera's own keeps it throughout: a frame it happens to miss is made as its neighbours look, not
    // re-coloured.
    const synthPaint = !isPhotoSet && mixFramesRef.current === false ? paint : null;
    if (cameraTimed || synthPaint) {
      // Its infrared half is painted there too, from the frame's temperatures — never made a picture
      // (a PNG) of its own on the way.
      const synthRange = synthPaint?.range ?? null;
      const [dat, frames, visBlob] = await Promise.all([
        fetchThermalData(index),
        !synthRange && cameraTimed && recordingId ? loadFrameIndex(recordingId) : null,
        vis,
      ]);
      const blob = await blendedFrameBlob({
        ir: {
          kind: 'temps',
          dat,
          palette: synthPaint ? synthPaint.palette : experiment.palette,
          scale: synthRange ?? frameScaleOf(frames, mappedIndex),
        },
        vis: visBlob,
        shift,
      });
      return synthPaint ? painted(blob, synthPaint) : asRecorded(blob);
    }
    const [ir, visBlob] = await Promise.all([madeInfraredCached(index) ?? half(VIEW_MODE_FILE.ir(mappedIndex)), vis]);
    return asRecorded(await blendedFrameBlob({ ir: { kind: 'picture', picture: ir }, vis: visBlob, shift }));
  };
  // The frame's picture AS RECORDED, whatever the scale lock and the palette pick: for what reads the
  // picture for itself — the palette detection (which pairs the baked colours with the temperatures), the
  // colour chart.
  const fetchImage = (index: number, mode: ViewMode): Promise<Blob> =>
    fetchPicture(index, mode, false).then((picture) => picture.blob);

  // The painted infrared frames kept as pictures, oldest first (PAINTED_FRAMES_KEPT). The frame on screen
  // and the one the playhead wants are never dropped; a dropped frame is painted again when next shown.
  const paintedKeptRef = useRef<number[]>([]);
  const keepPainted = (index: number) => {
    const kept = paintedKeptRef.current;
    kept.push(index);
    for (let guard = kept.length; kept.length > PAINTED_FRAMES_KEPT && guard > 0; guard--) {
      const oldest = kept.shift() as number;
      if (oldest === imgFrameIdxRef.current || oldest === wantedFrameIdxRef.current || oldest === index) {
        kept.push(oldest);
      } else if (!kept.includes(oldest)) {
        delete cacheImageRef.current.ir[oldest];
      }
    }
  };

  // A frame's picture AS MADE in `mode`, and the view it is of: `mode`, or infrared where the frame has
  // no picture in it. The last few are held (MADE_PICTURES_KEPT), which is what lets the Process panel
  // make the frame on screen again at every move of a slider, and read it for Auto and its thumbnails.
  // (`lock`: what it was painted over, and the lock asked of it — FramePicture, PictureLock.)
  type MadePicture = { blob: Blob; made: ViewMode; lock: PictureLock };
  const madePicturesRef = useRef<Map<string, MadePicture>>(new Map());
  const fetchMade = async (index: number, mode: ViewMode): Promise<MadePicture> => {
    // (A Blended picture is of where the frame's visible picture stood when it was made: moved since, it
    // is another picture. And any picture is of the scale lock and the palette pick it was asked for under.)
    const wanted = mode === 'visible' ? '' : paintSig(paintOf(index));
    const key = mode === 'blended' ? `${mode}:${index}:${wanted}:${shiftSig(index)}` : `${mode}:${index}:${wanted}`;
    const held = madePicturesRef.current.get(key);
    if (held) return held;
    let picture: FramePicture;
    let made = mode;
    try {
      picture = await fetchPicture(index, mode);
    } catch (e) {
      // vis/mix can be missing per-frame (the app skips a still its recorder
      // failed to write). Degrade that frame to the IR render so playback
      // never sticks; a truly missing IR frame keeps the old behavior (throw).
      // (In the Visible view's place it is the render as recorded: that view is never the lock's.)
      if (mode === 'ir') throw e;
      picture = await fetchPicture(index, 'ir', mode !== 'visible');
      made = 'ir';
    }
    const entry: MadePicture = {
      blob: picture.blob,
      made,
      lock: { applied: picture.lock, palette: picture.palette, wanted },
    };
    const kept = madePicturesRef.current;
    kept.set(key, entry);
    while (kept.size > MADE_PICTURES_KEPT) kept.delete(kept.keys().next().value as string);
    return entry;
  };

  const loadImage = async (index: number, onloadend?: () => void) => {
    // Capture the mode at request time: a fetch that resolves after a mode
    // switch must cache under the mode it belongs to, not the new one.
    const mode = viewModeRef.current;
    const epoch = pictureEpochRef.current;
    // Not the place of a picture made for what the cache held before (the Process panel's remake starts
    // over the cache, and says so by the epoch). NOT "the Align sliders have moved since": a drag moves
    // them faster than a Blended frame is made, and every picture the drag made was dropped as it landed —
    // the frame stood still until the slider did (user, 2026-12-07). The remake puts each one up, as it
    // does for the other sliders, and the next it makes is of where the slider is then.
    const stale = () => epoch !== pictureEpochRef.current;
    const fetched = await fetchMade(index, mode);
    let blob = fetched.blob;
    const made = fetched.made;
    // The frame's picture goes into the cache and up. (`puts`: a picture put after another replaces it,
    // whichever is read first. `stale`: what the cache holds may have changed while this one was being
    // made — the Process panel started its frame over — and then it is not this one's place.)
    // Resolves once the picture is up (or was not this one's to put): the Process panel's remake waits for
    // that before it starts the next, or a drag would drop every picture it made on the way.
    let puts = 0;
    const put = (picture: Blob) =>
      new Promise<void>((resolve) => {
        const mine = ++puts;
        if (stale()) {
          resolve();
          return;
        }
        const fileReader = new FileReader();
        fileReader.onloadend = () => {
          const res = fileReader.result;
          if (res && mine === puts && !stale()) {
            cacheImageRef.current[mode][index] = res as string;
            cacheLockRef.current[mode][index] = fetched.lock;
            // (A frame painted under the scale lock or in a picked palette is a picture made here too,
            // like a camera-timed take's.)
            if (mode === 'ir' && (cameraTimed || fetched.lock.applied || fetched.lock.palette)) keepPainted(index);
            onloadend && onloadend();
          }
          resolve();
        };
        fileReader.readAsDataURL(picture);
      });
    // A processed view: the picture with the view's settings on it. One that cannot be made (a picture
    // the recipe's decoder will not read, no WebGL) goes up as it is.
    const adjust = adjustOf(index, made);
    if (adjust) {
      // The first processed picture of a session waits for the recipe's engine to be fetched and started
      // (CanvasKit, megabytes of it): past a moment's wait the picture as made goes up meanwhile, rather
      // than the player staying empty, and the processed one takes its place when it is ready.
      const asMade = blob;
      const meanwhile = adjustedFramesYet() ? null : setTimeout(() => put(asMade), AS_MADE_MEANWHILE_MS);
      try {
        blob = await adjustedFrameBlob(blob, adjust);
      } catch (e) {
        if (!canAdjustFrames()) giveUpOnProcessed();
      } finally {
        if (meanwhile != null) clearTimeout(meanwhile);
      }
    }
    await put(blob);
  };

  // THE SCRUB PICTURES: what the control bar shows over its slider under the pointer (scrubThumbnails.ts
  // — a few dozen of them at most over the recording, asked for only once the pointer is on the bar). Each
  // is the frame as the player would show it — the view that is on, the scale lock, the view's Process
  // settings, the way up — made small, and never one of the player's own cached pictures: those are the
  // playhead's, and a camera-timed take keeps only the last few of them.
  const makeScrubThumb = async (index: number) =>
    scrubThumbOf(await makeShownPicture(index, viewModeRef.current), frameRotationRef.current);
  // Frame `index`'s picture in `mode` as the player would show it — the palette pick, the scale lock, the
  // view's Process settings — at its full size and in the stored frame (not yet stood upright). Made for
  // the asking and cached nowhere: the scrub pictures above, and the frames of a video (below).
  const makeShownPicture = async (index: number, mode: ViewMode): Promise<Blob> => {
    let picture: FramePicture;
    let made = mode;
    try {
      picture = await fetchPicture(index, mode);
    } catch (e) {
      // (A frame with no picture in this view is shown in infrared, as loadImage shows it.)
      if (mode === 'ir') throw e;
      picture = await fetchPicture(index, 'ir', mode !== 'visible');
      made = 'ir';
    }
    const asMade = picture.blob;
    const adjust = adjustOf(index, made);
    return adjust ? await adjustedFrameBlob(asMade, adjust).catch(() => asMade) : asMade;
  };
  const makeScrubThumbRef = useRef(makeScrubThumb);
  makeScrubThumbRef.current = makeScrubThumb;
  const scrubThumbsRef = useRef<ScrubThumbs | null>(null);
  if (!scrubThumbsRef.current) scrubThumbsRef.current = new ScrubThumbs((frame) => makeScrubThumbRef.current(frame));
  const scrubThumbs = scrubThumbsRef.current;
  useEffect(() => () => scrubThumbs.dispose(), [scrubThumbs]);

  // EXPORT VIDEO (the title row's ⋮ menu, which asks through the store; saveVideoDialog.tsx asks which
  // views, utils/videoExport writes the file): the recording as it plays here — the clip's frames in their
  // order, each held as long as the player holds it at 1× (a fifth of a second on a grid take, a time-lapse
  // included; its own span on a camera-timed take) — in one view, every frame made as the player would
  // show it (makeShownPicture) and stood upright. By default the picture alone, as in the app: no sensors,
  // notes, scale bar or charts; with the overlays, see further down.
  const [saveVideoOpen, setSaveVideoOpen] = useState(false);
  // Each request is taken once, and the one in the store at mount counts as taken (another recording's).
  const saveVideoRequest = useCommonStore((state) => state.saveVideoRequest);
  const takenSaveVideoNonce = useRef(useCommonStore.getState().saveVideoRequest?.nonce ?? 0);
  useEffect(() => {
    if (!saveVideoRequest || saveVideoRequest.nonce <= takenSaveVideoNonce.current) return;
    takenSaveVideoNonce.current = saveVideoRequest.nonce;
    if (!recordingId || isPhotoSet) return;
    if (isPlayingRef.current) stop();
    setSaveVideoOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveVideoRequest]);
  const videoTimeOf = (index: number) => (cameraTimed ? clockRef.current.timeOf(index) : index / FPS);
  // The video last made of each view is kept while the recording is open, with everything its pictures
  // came of (`videoSig`): exporting the same view again with nothing changed hands the same file back at
  // once instead of making it a second time. Anything that changes the pictures — another palette, the
  // scale lock or its ends, the view's Process settings, Align, the way up, the clip — changes the
  // signature, and the video is made again. (A recording's frames all share these; a photo set's would
  // not, and a set is not exported.)
  const madeVideosRef = useRef<Partial<Record<ViewMode, { sig: string; blob: Blob }>>>({});
  const videoSig = (mode: ViewMode): string =>
    JSON.stringify([
      recordingId,
      mode,
      frameRotationRef.current,
      lastFrameIndex,
      segments ?? null,
      paintSig(paintOf(0)),
      adjustOf(0, mode),
      // (A frame with no picture in this view is shown in infrared.)
      mode === 'ir' ? null : adjustOf(0, 'ir'),
      mode === 'blended' ? shiftSig(0) : '',
    ]);
  // What the dialog shows beside a view's tick: the size of the video held from an earlier export of the
  // same thing; else what it is likely to weigh, told from the videos held of the other views (each came
  // out at some part of its ceiling: videoBytesAbout); else, with none made yet, the most one is expected
  // to weigh — from the size of the view's first picture, or with the overlays from the size the player
  // box is captured at (no video with the overlays is held to go by, but its encoder spends the bitrate
  // asked for, so that is about its size).
  const videoCeilingsRef = useRef<Partial<Record<ViewMode, { sig: string; bytes: number }>>>({});
  const videoCeilingOf = async (mode: ViewMode): Promise<number> => {
    const sig = videoSig(mode);
    const had = videoCeilingsRef.current[mode];
    if (had?.sig === sig) return had.bytes;
    const frames = lastFrameIndex + 1;
    const bitmap = await createImageBitmap(await makeShownPicture(0, mode));
    const { width, height } = bitmap;
    bitmap.close();
    const bytes = videoBytesCeiling(width, height, frameRotationRef.current, frames, videoTimeOf(frames));
    videoCeilingsRef.current[mode] = { sig, bytes };
    return bytes;
  };
  const videoSizeOfView = async (mode: ViewMode, overlays: boolean): Promise<VideoSize> => {
    const frames = lastFrameIndex + 1;
    if (overlays) {
      const el = imageWrapperRef.current;
      if (!el) throw new Error('The player is not on screen.');
      const scale = videoCaptureScale(el.clientWidth, el.clientHeight);
      return {
        bytes: videoBytesCeiling(el.clientWidth * scale, el.clientHeight * scale, 0, frames, videoTimeOf(frames)),
        // (The whole bitrate is spent on a video with the overlays, give or take: about that, not at most.)
        kind: 'about',
      };
    }
    const kept = madeVideosRef.current[mode];
    if (kept?.sig === videoSig(mode)) return { bytes: kept.blob.size, kind: 'made' };
    const ceiling = await videoCeilingOf(mode);
    const others = await Promise.all(
      (['blended', 'ir', 'visible'] as ViewMode[]).map(async (other) => {
        const held = madeVideosRef.current[other];
        if (other === mode || !held || held.sig !== videoSig(other)) return null;
        // (One whose first picture cannot be had again is not gone by.)
        const itsCeiling = await videoCeilingOf(other).catch(() => 0);
        return { bytes: held.blob.size, ceiling: itsCeiling };
      }),
    );
    const about = videoBytesAbout(
      ceiling,
      others.filter((video): video is { bytes: number; ceiling: number } => !!video),
    );
    return about != null ? { bytes: about, kind: 'about' } : { bytes: ceiling, kind: 'ceiling' };
  };

  // WITH THE OVERLAYS (the dialog's option; the app has none for a video): every frame is the player box
  // as its screenshot saves it — the picture with the thermometers and their readings, the lines, the
  // notes, the isotherms, the scale bar and the charts laid over the player, whatever is showing. Nothing
  // draws those but the player itself, so the player steps through the recording in that view, one frame
  // at a time, and each is captured once it is up (the picture, then the readings and what is drawn from
  // the frame's temperatures). Its picture is the size of the box on screen, not of the stored frames. The
  // view and the playhead go back to where they were when it ends. The 3D surface, up in place, is left
  // out: it has its own clock.
  // Its speed (2026-12-09: it had been some 0.4 s a frame, and was found too slow). The capture is
  // utils/exporters' createElementCapturer — in Chromium the box copied into an SVG the browser draws
  // itself, some 20 ms of copying where html2canvas took 400 — and only the copying needs the frame up:
  // the next frame comes up while the last one's picture is drawn (VIDEO_CAPTURE_AHEAD at once, each
  // waiting its turn at the player). What is left is mostly the player's own work on a frame: fetching
  // it, a Blended picture's making, the isotherms' contours.
  const shownSrcRef = useRef<ImageSrc>(undefined);
  shownSrcRef.current = currFrameImg;
  const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const showForCapture = async (index: number, mode: ViewMode) => {
    // (A frame whose temperatures cannot be fetched is captured with the readings it has.)
    await updateFrame(index).catch(() => {});
    const up = () => {
      const src = cacheImageRef.current[mode][index];
      return viewModeRef.current === mode && imgFrameIdxRef.current === index && !!src && shownSrcRef.current === src;
    };
    for (let waited = 0; !up(); waited += VIDEO_CAPTURE_POLL_MS) {
      if (waited >= VIDEO_CAPTURE_WAIT_MS) throw new Error('The frame did not come up.');
      await later(VIDEO_CAPTURE_POLL_MS);
    }
    // The readings and the overlays follow the picture by a render: two turns of the event loop.
    await later(0);
    await later(0);
  };
  const exportViewWithOverlays = async (
    mode: ViewMode,
    options: { onProgress: (done: number, total: number) => void; signal: AbortSignal },
  ): Promise<Blob> => {
    const el = imageWrapperRef.current;
    if (!el) throw new Error('The player is not on screen.');
    const before = { mode: viewModeRef.current, index: wantedFrameIdxRef.current };
    if (isPlayingRef.current) stop();
    // The view, for the length of the export only: not changeViewMode, which keeps it on the experiment.
    const showView = (view: ViewMode) => {
      viewModeRef.current = view;
      setViewMode(view);
    };
    const scale = videoCaptureScale(el.clientWidth, el.clientHeight);
    const capturer = await createElementCapturer(el, { scale, ignoreSelector: SURFACE3D_INLINE_SELECTOR });
    // The frames come up one after another, in the order they are asked for; once the export is over
    // (done, cancelled, failed) the ones still waiting their turn are not shown at all.
    let over = false;
    let turn: Promise<unknown> = Promise.resolve();
    const inTurn = <T,>(step: () => Promise<T>): Promise<T> => {
      const mine = turn.then(() => {
        if (over) throw new Error('The export is over.');
        return step();
      });
      turn = mine.catch(() => {});
      return mine;
    };
    try {
      if (mode !== before.mode) showView(mode);
      return await exportVideo({
        frameCount: lastFrameIndex + 1,
        timeOf: videoTimeOf,
        makeFrame: async (index) => {
          const taken = await inTurn(async () => {
            await showForCapture(index, mode);
            // (The frames ahead are fetched while this one is read.)
            preloadFrame(placeOfFrame(index) + 1, VIDEO_CAPTURE_PRELOAD);
            return capturer.take();
          });
          return taken.canvas;
        },
        // The box is upright already. Only one frame can be up at a time, but its picture is still being
        // drawn while the next ones come up.
        rotation: 0,
        ahead: VIDEO_CAPTURE_AHEAD,
        // (Text and thin lines: the encoder spends the whole bitrate on them.)
        fine: true,
        ...options,
      });
    } finally {
      over = true;
      await turn;
      capturer.dispose();
      if (viewModeRef.current !== before.mode) showView(before.mode);
      void updateFrame(before.index).catch(() => {});
    }
  };
  const exportView = async (
    mode: ViewMode,
    options: { overlays: boolean; onProgress: (done: number, total: number) => void; signal: AbortSignal },
  ): Promise<Blob> => {
    if (options.overlays) return exportViewWithOverlays(mode, options);
    const sig = videoSig(mode);
    const kept = madeVideosRef.current[mode];
    if (kept?.sig === sig) {
      options.onProgress(lastFrameIndex + 1, lastFrameIndex + 1);
      return kept.blob;
    }
    delete madeVideosRef.current[mode];
    const blob = await exportVideo({
      frameCount: lastFrameIndex + 1,
      timeOf: videoTimeOf,
      makeFrame: (index) => makeShownPicture(index, mode),
      rotation: frameRotationRef.current,
      onProgress: options.onProgress,
      signal: options.signal,
    });
    // Kept only if nothing it came of changed while it was being made.
    if (blob.size <= VIDEO_KEEP_MAX_BYTES && videoSig(mode) === sig) madeVideosRef.current[mode] = { sig, blob };
    return blob;
  };

  // `start` is a PLACE (see frameAtPlace): a recording's next frames in time, a set's next photos in its
  // order — so callers pass placeOfFrame(shown) + 1.
  const preloadAhead = cameraTimed ? PRELOAD_AHEAD_CAMERA_TIMED : PRELOAD_AHEAD;
  const preloadFrame = async (start: number, length = preloadAhead) => {
    for (let place = start; place < start + length && place < lastFrameIndex; place++) {
      const i = frameAtPlace(place);
      if (!cacheImageRef.current[viewModeRef.current][i]) {
        loadImage(i);
      }
      if (needCurrFrameThermoData) {
        loadThermalDataOnFrame(i);
      }
    }
  };

  const updateImage = (index: number) => {
    const src = cacheImageRef.current[viewModeRef.current][index];
    if (src) {
      imgFrameIdxRef.current = index;
      shownLockRef.current = cacheLockRef.current[viewModeRef.current][index] ?? null;
      setCurrFrameImg(src);
    }
  };

  // Whether a frame that has just landed still belongs on screen: it's the frame the playhead wants, or
  // one on the way from the picture to it (playback running a tick behind, a drag's preview). A frame
  // behind the picture would pull it back — after a drag, every frame the drag passed used to land in
  // turn and replay it from where it started, which the Δ view makes plain to see.
  const leadsToPlayhead = (index: number) => {
    const wanted = wantedFrameIdxRef.current;
    if (index === wanted) return true;
    const shown = placeOfFrame(imgFrameIdxRef.current);
    const at = placeOfFrame(index);
    const to = placeOfFrame(wanted);
    return (shown < at && at < to) || (to < at && at < shown);
  };

  // Put a frame's picture up once it has landed, if it still belongs there. In the Δ view it also waits
  // for the frame's .dat: the Δ image covers the whole picture and is drawn from that data, so a picture
  // that went up first showed bare, the Δ gone and every Δ reading still the old frame's, until the data
  // landed. updateFrame calls this again when it does.
  const showFrame = (index: number) => {
    if (!leadsToPlayhead(index)) return;
    if (showDiffRef.current && pendingThermoRef.current.has(index)) return;
    updateImage(index);
  };

  const updateFrame = async (index: number) => {
    currFrameIdxRef.current = index;
    wantedFrameIdxRef.current = index;
    // Publish the playhead in recording-frame space for the digital twin (a no-op write when unchanged).
    useCommonStore.getState().setPlayerRecordingIndex(getRecordingIndex(index));
    // Every move of the playhead goes through here: remember it as the frame the experiment opens on.
    playhead.remember(index);
    // has thermometer. Asked for before the picture goes up, so the Δ view's wait (showFrame) sees it.
    const thermalLoad = needCurrFrameThermoData ? loadThermalDataOnFrame(index) : null;
    if (cacheImageRef.current[viewModeRef.current][index]) {
      showFrame(index);
    } else {
      loadImage(index, () => showFrame(index));
    }
    if (thermalLoad) {
      try {
        await thermalLoad;
      } finally {
        // Landed, or failed (the Δ view then shows the picture without it). The readings follow the same
        // rule as the picture, so a late frame can't take them back either.
        if (leadsToPlayhead(index)) updateThermometersByFrame(index);
        showFrame(index);
      }
    }
  };

  // Every cached picture is of the other kind now (processed ⇄ as made): start over from the frame on
  // screen. The picture up stays until its replacement lands, as on a view switch.
  // (The frame on screen is wantedFrameIdxRef's, not currFrameIdxRef's: playback leaves that one on the
  // frame its next tick will show, so after a pause it is the frame AFTER the picture.)
  const restartPictures = () => {
    pictureEpochRef.current += 1;
    cacheImageRef.current = { ir: [], visible: [], blended: [] };
    paintedKeptRef.current = [];
    const index = wantedFrameIdxRef.current;
    loadImage(index, () => showFrame(index)).catch(() => {
      // The frame has no picture; the one up stays.
    });
    preloadFrame(placeOfFrame(index) + 1);
  };

  // The Process panel changed what the view on screen is drawn with (a slider moved, an effect):
  // every cached picture of the view is stale, and the frame on screen is made again NOW, from its picture
  // as made (held: fetchMade). One at a time, the latest settings winning — a drag asks faster than a
  // frame is made, and each picture that is made is shown, so the frame follows the pointer. The frames
  // after it wait until the settings have rested.
  // The frame on screen is the one the playhead last asked for (wantedFrameIdxRef) — NOT currFrameIdxRef,
  // which playback leaves one frame on (its next tick's): made from that, a recording that had been played
  // and paused got the frame after the picture made again, which showFrame rightly would not put up, and
  // the sliders moved nothing (user, 2026-11-30).
  const remakeRef = useRef({ running: false, again: false });
  const processSettledRef = useRef<number | null>(null);
  const remakeShown = () => {
    if (processSettledRef.current != null) window.clearTimeout(processSettledRef.current);
    processSettledRef.current = window.setTimeout(() => {
      processSettledRef.current = null;
      preloadFrame(placeOfFrame(wantedFrameIdxRef.current) + 1);
    }, PROCESS_SETTLED_MS);
    const state = remakeRef.current;
    if (state.running) {
      state.again = true;
      return;
    }
    state.running = true;
    (async () => {
      do {
        state.again = false;
        pictureEpochRef.current += 1;
        cacheImageRef.current[viewModeRef.current] = [];
        if (viewModeRef.current === 'ir') paintedKeptRef.current = [];
        const index = wantedFrameIdxRef.current;
        try {
          await loadImage(index, () => showFrame(index));
        } catch {
          // The frame has no picture; the one up stays.
        }
      } while (state.again);
    })().finally(() => {
      state.running = false;
    });
  };
  useEffect(
    () => () => {
      if (processSettledRef.current != null) window.clearTimeout(processSettledRef.current);
    },
    [],
  );

  // The scale lock changed what the Infrared and Blended pictures are painted over — the padlock, an end
  // being set (every step of it), or the palette of a legacy upload being read off its pictures while a
  // lock was waiting for it: every cached picture of the two views is stale. On one of them the frame on
  // screen is made again now and the rest once the range has rested, as for the Process panel's sliders
  // (remakeShown), so the picture follows an end while it is stepped — the app's, under a rolling wheel.
  // On Visible nothing on screen changes; the other two views start over for when they are next shown.
  // (A palette picked, or taken off, is the same to the cache: another paint.)
  const lockPaintSig =
    scaleLock || palettePick ? `${scaleSig(scaleLock)}|${palettePick ?? ''}|${detectedPalette ?? ''}` : '';
  const lockPaintSigRef = useRef(lockPaintSig);
  useEffect(() => {
    if (lockPaintSigRef.current === lockPaintSig) return;
    lockPaintSigRef.current = lockPaintSig;
    paintedKeptRef.current = [];
    if (viewModeRef.current !== 'visible') {
      cacheImageRef.current[viewModeRef.current === 'ir' ? 'blended' : 'ir'] = [];
      remakeShown();
      return;
    }
    // (The epoch: a picture of either view still being made for the old range is dropped as it lands —
    // and so would the visible frame the playhead is waiting for be, so that one is asked for again.)
    pictureEpochRef.current += 1;
    cacheImageRef.current.ir = [];
    cacheImageRef.current.blended = [];
    const index = wantedFrameIdxRef.current;
    if (!cacheImageRef.current.visible[index]) {
      loadImage(index, () => showFrame(index)).catch(() => {
        // The frame has no picture; the one up stays.
      });
    }
    preloadFrame(placeOfFrame(index) + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockPaintSig]);

  // The scrub pictures are of the recording as it is shown now: when the view, the clip, the scale lock,
  // the Process settings, where the visible picture stands or the way up changes, they are made again
  // (the next time the pointer is on the bar — nothing is fetched meanwhile).
  const scrubAdjustKey = useMemo(
    () => (isPhotoSet || adjustUnavailable ? '' : JSON.stringify(working ?? adjusts)),
    [isPhotoSet, adjustUnavailable, working, adjusts],
  );
  const scrubClipKey = useMemo(() => JSON.stringify(segments ?? null), [segments]);
  const scrubPictureKey = [viewMode, lockPaintSig, scrubAdjustKey, shiftSig(0), frameRotation].join('|');
  const scrubSig = `${recordingId}|${scrubClipKey}|${scrubPictureKey}`;
  useEffect(() => {
    scrubThumbs.reset(lastFrameIndex);
  }, [scrubThumbs, scrubSig, lastFrameIndex]);

  const openProcess = () => {
    if (workingRef.current || adjustUnavailableRef.current) return;
    workingRef.current = adjustsRef.current;
    setWorking(adjustsRef.current);
  };

  // The panel's settings for one picture changed: `mode` of the recording, or of the photo in capture
  // slot `slot` of a set.
  const editProcess = (mode: ViewMode, slot: number, next: PictureAdjust) => {
    const from = workingRef.current;
    if (!from) return;
    const edited = withFrameAdjust(from, mode, next, photoCount, slot);
    workingRef.current = edited;
    setWorking(edited);
    remakeShown();
  };

  // ALIGN (the panel's Transform sliders; pictureAdjust/align.ts — the app's Process ▸ Transform ▸ Align):
  // where the capture's visible picture stands against its infrared one, moved while the panel is open.
  // Every Blended picture made before is of another place, and the one on screen is made again as the
  // panel's settings are (remakeShown). No other view changes: the Visible view is not moved.
  // `slot`: 0 for a recording — all of its frames move as one — or the photo of a set the panel is on.
  // (The cache is started over by the remake, which bumps the epoch: a Blended frame still being made
  // for the old place — a preload — is dropped as it lands, and the one the remake has in hand goes up.)
  const moveShift = (slot: number, next: VisibleShift) => {
    if (!workingRef.current) return;
    shiftDraftsRef.current = { ...shiftDraftsRef.current, [slot]: { x: next.x, y: next.y } };
    setShiftDraftTick((v) => v + 1);
    if (viewModeRef.current === 'blended') remakeShown();
    else cacheImageRef.current.blended = [];
  };
  // The sliders are always on the panel; they can be MOVED on the Blended view only (user's call,
  // 2026-12-07 — the app moves them on Visible too), and only where Blended can be made here with the
  // outlines moved — a recording whose upload has no mix_N.jpg (every app recording since 2026-10-08;
  // one that has them plays the camera's own blend, which nothing moves), or a photo that has
  // temperature data and kept its visible picture. Asked once for each picture the panel opens on.
  // Anywhere else they are greyed and say why under the pointer (`alignBlocked`).
  const alignKey =
    working && viewModesAvailable && recordingId ? (isPhotoSet ? `photo:${draftSlot}` : 'recording') : null;
  const [alignOk, setAlignOk] = useState<{ key: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (alignKey == null) return;
    let alive = true;
    const can: Promise<boolean> = isPhotoSet
      ? hasThermal(draftSlot)
        ? fetchMade(draftSlot, 'visible').then((picture) => picture.made === 'visible')
        : Promise.resolve(false)
      : mixFramesRef.current !== null
        ? Promise.resolve(mixFramesRef.current === false)
        : getMetadata(
            ref(firebaseStorage, `recordings/${recordingId}/${VIEW_MODE_FILE.blended(getRecordingIndex(0))}`),
          ).then(
            () => false,
            () => true,
          );
    can
      .then((ok) => {
        if (alive) setAlignOk({ key: alignKey, ok });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alignKey]);
  // (null: still being asked.)
  const alignCan = alignKey != null && alignOk?.key === alignKey ? alignOk.ok : null;
  const alignable = viewMode === 'blended' && alignCan === true;
  const alignBlocked = alignable
    ? undefined
    : !viewModesAvailable
      ? `This ${isPhotoSet ? 'photo set' : 'recording'} has no visible-light picture to align.`
      : alignCan === false
        ? isPhotoSet
          ? hasThermal(draftSlot)
            ? 'This photo has no visible-light picture to align.'
            : 'This photo has no temperature data, so there is no infrared picture to align with.'
          : 'This recording plays the camera’s own Blended picture, whose outlines cannot be moved.'
        : viewMode !== 'blended'
          ? 'Align works on the Blended view. Switch to Blended to use it.'
          : undefined;

  // The compare key: the frame on screen AS MADE (held: fetchMade), in the picture's place while the key
  // is down. Nothing cached is touched and nothing is made, either way.
  const putPeek = (url: string | null) => {
    if (peekUrlRef.current) URL.revokeObjectURL(peekUrlRef.current);
    peekUrlRef.current = url;
    setPeekSrc(url);
  };
  const showPeek = () => {
    const seq = ++peekSeqRef.current;
    fetchMade(imgFrameIdxRef.current, viewModeRef.current)
      .then((picture) => {
        if (seq === peekSeqRef.current && peekingRef.current) putPeek(URL.createObjectURL(picture.blob));
      })
      .catch(() => {});
  };
  const peekProcess = (on: boolean) => {
    if (peekingRef.current === on) return;
    peekingRef.current = on;
    setPeeking(on);
    if (on) {
      showPeek();
    } else {
      peekSeqRef.current += 1;
      putPeek(null);
    }
  };
  // Held while the recording plays, or as another frame lands: the frame now on screen, as made.
  useEffect(() => {
    if (peekingRef.current) showPeek();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currFrameImg]);
  useEffect(
    () => () => {
      if (peekUrlRef.current) URL.revokeObjectURL(peekUrlRef.current);
    },
    [],
  );

  const closeProcess = () => {
    workingRef.current = null;
    setWorking(null);
    setRotationDraft(null);
    shiftDraftsRef.current = {};
    blendHalvesRef.current.clear();
    peekProcess(false);
  };

  // Cancel: nothing is kept, and the pictures are the experiment's again — its visible picture back where
  // the document has it, and the Blended pictures made while it stood elsewhere let go.
  const cancelProcess = () => {
    const was = workingRef.current;
    if (!was) return;
    const moved = shiftFieldsOf(experiment, shiftDraftsRef.current, photoCount) != null;
    closeProcess();
    if (moved) cacheImageRef.current.blended = [];
    if (!sameAdjusts(was, adjustsRef.current) || (moved && viewModeRef.current === 'blended')) restartPictures();
  };

  // Done: the working copy becomes the experiment's settings. The owner's are saved on the document, where
  // everyone who opens the experiment (and the capture app, on a download) reads them; a visitor's go no
  // further than this page's copy of the experiment — their sandbox, like the thermometers they place —
  // and the toolbar's Reset takes them off with the rest.
  const doneProcess = async () => {
    const next = workingRef.current;
    if (!next || savingProcess) return;
    // The way up, when Rotate changed it: the capture's own, beside the settings (ExperimentDoc.rotation).
    const turn =
      rotationDraft &&
      rotationDraft.rotation !==
        (isPhotoSet
          ? cleanRotation(experiment.photoRotations?.[rotationDraft.slot])
          : cleanRotation(experiment.rotation))
        ? rotationDraft
        : null;
    let turnFields: { rotation?: number | null; photoRotations?: number[] | null } | null = null;
    if (turn) {
      if (isPhotoSet) {
        const all = Array.from({ length: photoCount }, (_, i) =>
          i === turn.slot ? turn.rotation : cleanRotation(experiment.photoRotations?.[i]),
        );
        turnFields = { photoRotations: all.some((r) => r !== 0) ? all : null };
      } else {
        turnFields = { rotation: turn.rotation !== 0 ? turn.rotation : null };
      }
    }
    // Where its visible picture stands, when Align moved it: the capture's own too
    // (ExperimentDoc.visibleShift).
    const shiftFields = shiftFieldsOf(experiment, shiftDraftsRef.current, photoCount);
    const adjusted = !sameAdjusts(next, adjustsRef.current);
    if (!adjusted && !turnFields && !shiftFields) {
      cancelProcess();
      return;
    }
    const fields = adjustDocFields(next, photoCount);
    if (isOwner) {
      setSavingProcess(true);
      try {
        if (turnFields) {
          await saveRotation(experiment.id, turnFields);
          // The AI's opened copy of this recording stood it the old way up (cloudTake keeps one for
          // a few minutes): dropped, so the next question reads the new one.
          void import('../ai/recordingAiRunner').then((m) => m.forgetRecording(experiment.id)).catch(() => {});
        }
        if (shiftFields) await saveVisibleShift(experiment.id, shiftFields);
        if (adjusted) await savePictureAdjust(experiment.id, fields);
      } catch (e) {
        console.error('failed to save the Process settings', e);
        message.error('Couldn’t save the Process settings. Check your connection and try again.');
        return;
      } finally {
        setSavingProcess(false);
      }
    }
    useCommonStore.getState().setStore((s) => {
      const exp = s.experimentMap.get(experiment.id);
      if (!exp) return;
      const kept = { ...exp };
      delete kept.pictureAdjust;
      delete kept.photoPictureAdjust;
      if (fields.pictureAdjust) kept.pictureAdjust = fields.pictureAdjust;
      if (fields.photoPictureAdjust) kept.photoPictureAdjust = fields.photoPictureAdjust;
      if (turnFields) {
        if ('rotation' in turnFields) {
          if (turnFields.rotation) kept.rotation = turnFields.rotation;
          else delete kept.rotation;
        }
        if ('photoRotations' in turnFields) {
          if (turnFields.photoRotations) kept.photoRotations = turnFields.photoRotations;
          else delete kept.photoRotations;
        }
      }
      if (shiftFields) {
        if ('visibleShift' in shiftFields) {
          if (shiftFields.visibleShift) kept.visibleShift = shiftFields.visibleShift;
          else delete kept.visibleShift;
        }
        if ('photoVisibleShifts' in shiftFields) {
          if (shiftFields.photoVisibleShifts) kept.photoVisibleShifts = shiftFields.photoVisibleShifts;
          else delete kept.photoVisibleShifts;
        }
      }
      s.experimentMap.set(experiment.id, kept);
    });
    // (The cached pictures were made with these very settings: nothing is made again.)
    adjustsRef.current = next;
    // (Nor with the visible picture anywhere else: what the drafts said is what the document says from
    // here on — told to the frames still being made now, ahead of the render that reads it off the
    // experiment.)
    if (shiftFields) {
      storedShiftOfRef.current = (index: number) =>
        visibleShiftOf(
          'photoVisibleShifts' in shiftFields ? shiftFields.photoVisibleShifts?.[index] : shiftFields.visibleShift,
        );
    }
    closeProcess();
  };

  // This browser cannot draw a processed picture (pictureAdjust/adjustFrame gave up): from here on the
  // pictures are as made — the ones already processed too, so a view is one or the other throughout —
  // and the Process panel, if it is open, has nothing to show its changes with.
  const giveUpOnProcessed = () => {
    if (adjustUnavailableRef.current) return;
    adjustUnavailableRef.current = true;
    setAdjustUnavailable(true);
    closeProcess();
    restartPictures();
  };

  // Switch the per-frame render. The current frame re-renders immediately
  // (cache hit is instant; otherwise the old-mode image stays up until the
  // new one decodes — no flash); during playback the interval's next tick
  // reads viewModeRef and continues in the new mode.
  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    viewModeRef.current = mode;
    // Onto the experiment, so the view is still this one after a reload (owner auto-save).
    useCommonStore.getState().setPlayerViewMode(experiment.id, mode);
    updateFrame(currFrameIdxRef.current);
    preloadFrame(placeOfFrame(currFrameIdxRef.current) + 1);
  };

  const init = async () => {
    // The playhead goes up for the digital twin here too (updateFrame publishes it on every later move):
    // opened on a saved position and never moved, the twin would otherwise wait for the player (§44.9).
    useCommonStore.getState().setPlayerRecordingIndex(getRecordingIndex(currFrameIdxRef.current));
    loadImage(currFrameIdxRef.current, () => updateImage(currFrameIdxRef.current));
    // has thermometer (seeding the readings is handled by the thermometersReady effect below, which
    // also covers thermometers that load into the store after this runs)
    if (needCurrFrameThermoData) {
      await loadThermalDataOnFrame(currFrameIdxRef.current);
    }
    // The line-plot data is loaded by the [showLineplotThremoData] effect (which fires on mount and on
    // toggle-on); loading it here too would double-fetch the ~25 sampled frames at mount.
    preloadFrame(placeOfFrame(currFrameIdxRef.current) + 1);
  };

  // init
  useEffect(() => {
    if (!recordingId) return;
    init();
  }, [recordingId]);

  // One-shot probe for the vis/mix companions (frame numbers are recording
  // indices, so use the clip's first mapped frame). Metadata read is public
  // on recordings/**; a 404 means a legacy recording — the toggle stays off.
  useEffect(() => {
    if (!recordingId) {
      setViewModesAvailable(false);
      return;
    }
    let cancelled = false;
    const firstFrame = getRecordingIndex(0);
    getMetadata(ref(firebaseStorage, `recordings/${recordingId}/vis_${firstFrame}.jpg`))
      .then(() => !cancelled && setViewModesAvailable(true))
      .catch(() => !cancelled && setViewModesAvailable(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingId]);

  // Seed each thermometer's reading from the current frame once the thermometers are in the store.
  // init() can run before they finish loading (a cached experiment renders the player before
  // fetchExperiment repopulates the thermometerMap), so a one-shot seed there isn't enough — without
  // this the overlays and X/Y plots sit at the default 0 until the playhead first moves.
  useEffect(() => {
    if (!thermometersReady) return;
    let cancelled = false;
    (async () => {
      await loadThermalDataOnFrame(currFrameIdxRef.current);
      if (!cancelled) updateThermometersByFrame(currFrameIdxRef.current);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermometersReady]);

  // toggle plot. The ≤25-frame downsample feeds T(t)'s series AND the fixed temperature axis of the T(r)
  // profile and the N(T) histogram (both use it to keep their axes from rescaling every frame), so load it
  // when ANY is on — otherwise those charts leave their axes jumping frame-to-frame. Fetches are deduped/cached.
  useEffect(() => {
    if (showLineplotThremoData || showProfile || showHistogram || sensorsNeedRun) {
      loadThermoDataForPlot();
    }
  }, [showLineplotThremoData, showProfile, showHistogram, sensorsNeedRun]);

  // A frame overlay (isotherms / scale bar) toggled on mid-session: init() only
  // fetched the current frame's .dat when a thermometer (or the saved option) already demanded it at
  // mount, so a later toggle-on must fetch it now — otherwise the overlay stays empty until playback
  // pulls the frame. Already-cached hit is a no-op (the toggle itself re-rendered, and the render reads
  // the cache directly); on a miss the arrival bump in loadThermalDataOnFrame repaints the overlay.
  useEffect(() => {
    if (showIsotherms || showScaleBar || hasProfileLines || hasSensors || showHistogram || showDiff)
      loadThermalDataOnFrame(currFrameIdxRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showIsotherms, showScaleBar, hasProfileLines, hasSensors, showHistogram, showDiff]);

  // Toggling the Δ overlay ON defaults its reference to the CURRENT frame (not frame 0) — you almost always
  // want "how has it changed from here on". A right-click can still repoint it; toggling off→on re-defaults
  // to wherever the playhead is then. (On a reload with Δ already saved on, this pins to the mount frame.)
  useEffect(() => {
    if (showDiff) setDiffRefIndex(currFrameIdxRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDiff]);

  // The Δ overlay also needs its REFERENCE frame's .dat (a different frame from the playhead). Fetch it
  // when the overlay turns on or the reference changes; a tick bump repaints the overlay once it lands.
  // Already-cached is a no-op. The current frame is handled by the effect above / normal playback.
  useEffect(() => {
    if (!showDiff) return;
    if (cacheThermoArrayBufferRef.current[diffRefIndex]) return;
    let cancelled = false;
    fetchThermalData(diffRefIndex)
      .then(() => {
        if (!cancelled) setThermoFrameTick((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDiff, diffRefIndex]);

  // One-shot palette detection off the IR render (see the detectedPalette state above). Runs when the bar
  // is shown, no palette is stored, and the current frame's .dat is loaded; retries on later frames if a
  // frame can't be matched (e.g. a flat all-one-temperature frame), never concurrently, stops after the
  // first success. Detection MUST use the IR (palette) render, not the displayed Visible/Blended image — it
  // prefers the cached IR image but fetches data_N.png directly when it isn't cached (so it works in any
  // view mode, not just while the IR frame happens to be cached). `currFrameImg` re-fires it as frames land.
  useEffect(() => {
    if (paletteDetectDoneRef.current || paletteDetectingRef.current) return;
    // (A camera-timed take's picture is painted here, through the doc's palette or the painter's
    // fallback: there is no baked render to read one from.)
    // (A scale lock kept with the experiment needs the palette as the bar does, whether the bar is shown
    // or not: the frames are painted through it. So does a palette pick — a pick of the palette the
    // capture was recorded in is no pick — and the picker, which says which tile that is. With the bar
    // hidden nothing else has asked for the frame's temperatures, so they are fetched here.)
    const paintNeedsIt = !!scaleLock || !!palettePick || paletteOpen;
    if (experiment.palette || (!showScaleBar && !paintNeedsIt) || cameraTimed) return;
    const idx = imgFrameIdxRef.current;
    const cachedBuffer = cacheThermoArrayBufferRef.current[idx];
    // need the frame's thermal data to pair with the render
    if (!cachedBuffer && (!paintNeedsIt || !hasThermal(idx))) return;
    paletteDetectingRef.current = true;
    let cancelled = false;
    (async () => {
      let buffer = cachedBuffer;
      if (!buffer) {
        try {
          buffer = await fetchThermalData(idx);
        } catch {
          return; // couldn't fetch the frame's data; a later frame retries
        }
      }
      let irSrc = madeInfraredCached(idx);
      let objectUrl: string | null = null;
      if (!irSrc) {
        try {
          objectUrl = URL.createObjectURL(await fetchImage(idx, 'ir'));
          irSrc = objectUrl;
        } catch {
          return; // couldn't fetch the IR render; a later frame retries
        }
      }
      const key = await detectPaletteFromImageSource(irSrc, buffer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (!cancelled && key) {
        paletteDetectDoneRef.current = true;
        setDetectedPalette(key);
      }
    })().finally(() => {
      paletteDetectingRef.current = false;
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showScaleBar, !!scaleLock, !!palettePick, paletteOpen, currFrameImg, experiment.palette]);

  // The palette picker's tiles are the frame on screen, painted from its temperatures: with nothing else
  // on that reads them (no scale bar, no isotherms) they are fetched for it, frame by frame while it is up.
  useEffect(() => {
    if (!paletteOpen) return;
    const idx = imgFrameIdxRef.current;
    if (cacheThermoArrayBufferRef.current[idx] || !hasThermal(idx)) return;
    let gone = false;
    fetchThermalData(idx)
      .then(() => {
        if (!gone) setThermoFrameTick((v) => v + 1);
      })
      .catch(() => {
        // The tiles keep their ramps.
      });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteOpen, currFrameImg]);

  // Owner edits auto-persist (debounced, flushed on leave); a non-owner / signed-out viewer's edits
  // stay in the local sandbox and instead raise `sandboxDirty` so the workspace can offer to save a
  // copy. `analysisLoaded` gates the baseline so a cached revisit's async thermometer reload isn't
  // mistaken for an edit. Recordings persist to the subcollection unconditionally (no customThermometers
  // flag needed). See useAnalysisPersistence.
  const sandboxDirty = useAnalysisPersistence(experiment, analysisLoaded);

  // Ctrl+Z undo / redo for the spatial edits (thermometers / profile lines / annotations). Gated on the
  // same `analysisLoaded` baseline as the persistence hook.
  useAnalyzerHistory(experiment, analysisLoaded);

  // Undo/redo moves thermometers without re-reading the frame, so re-derive their readings at the
  // restored positions from the current frame whenever the history layer bumps this nonce. The ref skips
  // the mount run (nothing restored yet) so we never read a frame before the thermal cache has loaded.
  const thermoRefreshNonce = useCommonStore((s) => s.thermoRefreshNonce);
  // Armed hand-draw for a transect: mount the profile-line overlay (which hosts the crosshair capture
  // surface) even before the first line exists, so the user can draw the very first one.
  const profileLineDrawMode = useCommonStore((s) => s.profileLineDrawMode);
  const lastThermoRefreshRef = useRef(thermoRefreshNonce);
  useEffect(() => {
    if (lastThermoRefreshRef.current === thermoRefreshNonce) return;
    lastThermoRefreshRef.current = thermoRefreshNonce;
    updateThermometersByFrame(currFrameIdxRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermoRefreshNonce]);

  const intervalIdRef = useRef<NodeJS.Timeout | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  // Latest isPlaying for effects/handlers that must read it without re-subscribing (the speed-restart
  // effect keys only on `delay`, and would otherwise recreate the interval play() just started).
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  // When set (a key-moment span is playing), the frame loop pauses once the playhead passes this frame.
  // Cleared by any manual play / seek so ordinary playback is never bounded.
  const spanEndRef = useRef<number | null>(null);

  // One frame tick, extracted so both play() and the speed-restart effect drive the SAME loop body. Kept
  // in a ref (refreshed every render) so the interval always runs the latest closures without re-arming.
  const advanceFrame = () => {
    // A photo set plays as a slideshow in its chosen order (only the 3D surface / Lab Assistant start
    // it): each tick moves on one place, and it stops on the last photo rather than wrapping.
    if (isPhotoSet) {
      const place = placeOfFrame(currFrameIdxRef.current) + 1;
      if (place > lastFrameIndex) {
        stop();
        return;
      }
      currFrameIdxRef.current = frameAtPlace(place);
      updateFrame(currFrameIdxRef.current);
      preloadFrame(place + 1, 1);
      return;
    }
    if (currFrameIdxRef.current > lastFrameIndex) {
      currFrameIdxRef.current = 0;
      // Played to the end: the next play starts over from the top, and so does the next open.
      playhead.remember(0);
      stop();
      return;
    }
    // Span playback: stop once the end frame has been shown (it plays inclusive, then pauses).
    if (spanEndRef.current !== null && currFrameIdxRef.current > spanEndRef.current) {
      spanEndRef.current = null;
      stop();
      return;
    }

    updateFrame(currFrameIdxRef.current);
    if (cacheImageRef.current) {
      preloadFrame(currFrameIdxRef.current + preloadAhead, 1);
      currFrameIdxRef.current++;
    } else {
      preloadFrame(currFrameIdxRef.current + 1);
    }
  };
  const advanceFrameRef = useRef(advanceFrame);
  advanceFrameRef.current = advanceFrame;

  // The playback timer. A grid take (an ordinary recording, a time-lapse, a photo set's slideshow) ticks
  // at a fixed period, as it always has. A camera-timed take runs in REAL TIME: each tick is due when the
  // frame it shows was taken (the clock's time for it, divided by the speed), counted from where playback
  // started — so one late tick does not push every later frame back — and armed one at a time, because no
  // two gaps are alike. intervalIdRef holds whichever timer is running (an id either clear* takes).
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const playAnchorRef = useRef<{ wall: number; time: number; armed: number } | null>(null);
  const armCameraTick = (justShown?: number) => {
    const live = clockRef.current;
    const next = currFrameIdxRef.current; // the index the tick will show
    const now = performance.now();
    let anchor = playAnchorRef.current;
    // Counting starts from here at Play, and starts again when the tick showed another frame than the one
    // it was armed for — the playhead was moved meanwhile (a drag along the bar while playing).
    if (!anchor || justShown === undefined) anchor = { wall: now, time: live.timeOf(next), armed: next };
    else if (justShown !== anchor.armed) anchor = { wall: now, time: live.timeOf(justShown), armed: next };
    const speed = playbackSpeedRef.current > 0 ? playbackSpeedRef.current : 1;
    let wait = anchor.wall + ((live.timeOf(next) - anchor.time) * 1000) / speed - now;
    if (wait < -PLAY_CATCH_UP_MAX_MS) {
      anchor = { wall: now, time: live.timeOf(next), armed: next };
      wait = 0;
    }
    anchor.armed = next;
    playAnchorRef.current = anchor;
    const id = setTimeout(
      () => {
        const showing = currFrameIdxRef.current;
        advanceFrameRef.current();
        // Still this timer's turn (the tick did not end playback, nothing else re-armed it): on to the next.
        if (intervalIdRef.current === id) armCameraTick(showing);
      },
      Math.max(0, wait),
    );
    intervalIdRef.current = id;
  };
  const startTicking = () => {
    if (cameraTimed) armCameraTick();
    else intervalIdRef.current = setInterval(() => advanceFrameRef.current(), delay);
  };
  const play = () => {
    // A set played from its last photo starts over from its first.
    if (isPhotoSet && placeOfFrame(currFrameIdxRef.current) >= lastFrameIndex) {
      currFrameIdxRef.current = frameAtPlace(0);
      updateFrame(currFrameIdxRef.current);
    }
    setIsPlaying(true);
    useCommonStore.getState().setPlayerPlaying(true);
    startTicking();
  };

  const stop = () => {
    setIsPlaying(false);
    useCommonStore.getState().setPlayerPlaying(false);
    if (intervalIdRef.current) {
      clearInterval(intervalIdRef.current);
      intervalIdRef.current = null;
    }
  };

  // A speed change mid-play must swap the running interval to the new period. Keys on `delay` only and
  // reads isPlaying via the ref — depending on isPlaying would refire when play() flips it and spawn a
  // second timer. No-op unless a timer is currently running.
  useEffect(() => {
    if (!isPlayingRef.current || !intervalIdRef.current) return;
    clearInterval(intervalIdRef.current);
    startTicking();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delay]);

  // Step one frame without playing: pause, drop any span bound, and paint the neighbour directly
  // (handleSlide would skip the paint since isPlaying is still true in this render tick).
  const stepFrame = (deltaFrames: number) => {
    spanEndRef.current = null;
    if (intervalIdRef.current) {
      clearInterval(intervalIdRef.current);
      intervalIdRef.current = null;
    }
    if (isPlaying) {
      setIsPlaying(false);
      useCommonStore.getState().setPlayerPlaying(false);
    }
    // Steps count places, so a set's ← / → walk its chosen order.
    const place = Math.max(0, Math.min(placeOfFrame(currFrameIdxRef.current) + deltaFrames, lastFrameIndex));
    const next = frameAtPlace(place);
    currFrameIdxRef.current = next;
    updateFrame(next);
    preloadFrame(place + 1);
  };
  const stepFrameRef = useRef(stepFrame);
  stepFrameRef.current = stepFrame;

  const cycleSpeed = () => {
    setPlaybackSpeed((prev) => PLAYBACK_SPEEDS[(PLAYBACK_SPEEDS.indexOf(prev) + 1) % PLAYBACK_SPEEDS.length] ?? 1);
  };

  // ← / → step one frame. Defers to a selected annotation's arrow-nudge (its overlay is a child, so its
  // keydown runs first and preventDefault()s the arrow) and to a focused slider/input.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (el && el.closest('.ant-slider')) return; // a focused slider handles its own arrow keys
      e.preventDefault();
      stepFrameRef.current(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // stop when close
  useEffect(() => {
    return () => {
      stop();
    };
  }, []);

  const handleClickPlayButton = () => {
    if (isPlaying) {
      stop();
    } else {
      spanEndRef.current = null; // a manual play is unbounded
      play();
    }
  };

  // Play a key-moment span: jump to the start frame and play until the end frame, then pause. Reuses the
  // frame interval; spanEndRef bounds it (checked each tick). Both indices are player-frame space.
  const playSpan = (startPlayerIndex: number, endPlayerIndex: number) => {
    if (intervalIdRef.current) clearInterval(intervalIdRef.current);
    currFrameIdxRef.current = startPlayerIndex;
    updateFrame(startPlayerIndex);
    spanEndRef.current = endPlayerIndex;
    play();
  };
  const playSpanRef = useRef(playSpan);
  playSpanRef.current = playSpan;

  const handleSlide = (n: number) => {
    currFrameIdxRef.current = n;
    if (!isPlaying) {
      updateFrame(n);
      preloadFrame(placeOfFrame(n) + 1);
    }
  };
  // The control bar's slider. The playhead moves at once; fetching the frame is throttled. One throttle
  // for the player's life, calling the latest handleSlide: a fresh one each render (the player renders
  // whenever a frame goes up) left the old ones' trailing calls to fire after newer moves, taking the
  // playhead back to a spot the drag had already left.
  const handleSlideRef = useRef(handleSlide);
  handleSlideRef.current = handleSlide;
  const throttledSlide = useMemo(() => throttle((n: number) => handleSlideRef.current(n), 100), []);
  useEffect(() => () => throttledSlide.cancel(), [throttledSlide]);
  const slideTo = (n: number) => {
    currFrameIdxRef.current = n;
    throttledSlide(n);
  };

  // Switch toolbar pages via the mode switcher. Entering the clip page (re)inits the selection to the
  // whole timeline (telelab parity).
  const goToPage = (page: ToolPage) => {
    if (page === 'clip' && toolPage !== 'clip') {
      segmentIds.current = [freshSegmentId()];
      setEditedSegments([0, lastFrameIndex]);
    }
    setToolPage(page);
  };

  const onAddAnnotation = () => annotationsRef.current?.add();

  // Add a kept pair in the free space at/ahead of the playhead (telelab couples the new edit thumb
  // to the playhead). Unlike telelab's tail-only append, this fills any gap — so a clip whose last
  // segment already reaches the end can still gain a segment in a hole earlier in the timeline.
  const onAddSegment = () => {
    // Current pairs tagged with their add-order id (sorted alongside editedSegments by start).
    const tagged = [];
    for (let i = 0; i + 1 < editedSegments.length; i += 2) {
      tagged.push({
        start: editedSegments[i],
        end: editedSegments[i + 1],
        id: segmentIds.current[i / 2] ?? freshSegmentId(),
      });
    }
    tagged.sort((a, b) => a.start - b.start);

    // Complement within [0, lastFrameIndex] -> free gaps; keep only gaps wide enough for two thumbs.
    const gaps: number[][] = [];
    let cursor = 0;
    for (const { start, end } of tagged) {
      if (start - 1 > cursor) gaps.push([cursor, start - 1]);
      cursor = Math.max(cursor, end + 1);
    }
    if (lastFrameIndex > cursor) gaps.push([cursor, lastFrameIndex]);

    // Prefer the gap that holds free space ahead of the playhead (start the new pair there); if the
    // playhead sits past every gap, fall back to the nearest gap behind it and fill it whole.
    const playhead = currFrameIdxRef.current;
    const aheadGap = gaps.find(([, e]) => e > playhead);
    const gap = aheadGap ?? gaps[gaps.length - 1];
    if (!gap) {
      message.info({
        content: 'No space to add a segment',
        style: { marginTop: '20vh' },
        onClick: () => message.destroy(),
      });
      return;
    }

    // Mint a fresh (largest) id for the new pair so undo removes it first; re-sort so the slider
    // stays ordered while the id list keeps tracking add-order alongside it.
    const start = aheadGap ? Math.max(gap[0], playhead) : gap[0];
    tagged.push({ start, end: gap[1], id: freshSegmentId() });
    tagged.sort((a, b) => a.start - b.start);
    segmentIds.current = tagged.map((t) => t.id);
    setEditedSegments(tagged.flatMap((t) => [t.start, t.end]));
  };

  // Drop the most recently added pair — the one carrying the largest add-order id. (telelab dropped
  // the tail pair, which only coincides with "last added" when pairs are appended at the end; ours
  // can be inserted mid-timeline.) No-op when a single pair remains.
  const onUndoLastSegment = () => {
    const pairCount = editedSegments.length / 2;
    if (pairCount <= 1) return;
    const ids = segmentIds.current;
    let removeIdx = pairCount - 1;
    let maxId = -Infinity;
    for (let k = 0; k < pairCount; k++) {
      if (ids[k] > maxId) {
        maxId = ids[k];
        removeIdx = k;
      }
    }
    segmentIds.current = ids.filter((_, k) => k !== removeIdx);
    const next = [...editedSegments];
    next.splice(removeIdx * 2, 2);
    setEditedSegments(next);
  };

  // Collapse back to a single full-range pair (telelab onResetSegments).
  const onResetSegments = () => {
    segmentIds.current = [freshSegmentId()];
    setEditedSegments([0, lastFrameIndex]);
  };

  // Edit-slider change: clamp each pair to start < end (telelab minDistance={1}) and preview the
  // moved boundary on the playhead (telelab's edit-thumb-follows-playhead coupling).
  const handleEditRangeChange = (next: number[]) => {
    const clamped = [...next];
    for (let i = 0; i + 1 < clamped.length; i += 2) {
      if (clamped[i + 1] <= clamped[i]) clamped[i + 1] = clamped[i] + 1;
    }
    const changedIdx = clamped.findIndex((v, i) => v !== editedSegments[i]);
    if (changedIdx >= 0) handleSlide(clamped[changedIdx]);
    setEditedSegments(clamped);
  };

  // Save button opens the "Save as" dialog to name the new clip (telelab parity).
  const openSaveModal = () => {
    setClipTitle('');
    setSaveModalOpen(true);
  };

  // Expand every kept pair into player indices, map each to a recording frame number, then
  // re-coalesce contiguous recording frames into Segment[] (telelab "expand -> map -> split gap>1"),
  // and save a new clip under the entered title.
  const doSaveClip = async () => {
    if (!user || savingClip) return;

    const recFrames: number[] = [];
    for (let i = 0; i + 1 < editedSegments.length; i += 2) {
      for (let p = editedSegments[i]; p <= editedSegments[i + 1]; p++) {
        recFrames.push(getRecordingIndex(p));
      }
    }
    if (recFrames.length === 0) return;

    const segments: Segment[] = [];
    let startF = recFrames[0];
    if (recFrames.length === 1) {
      segments.push({ start: startF, end: startF });
    } else {
      for (let i = 1; i < recFrames.length; i++) {
        if (recFrames[i] - recFrames[i - 1] > 1) {
          segments.push({ start: startF, end: recFrames[i - 1] });
          startF = recFrames[i];
        }
        if (i === recFrames.length - 1) segments.push({ start: startF, end: recFrames[i] });
      }
    }

    setSavingClip(true);
    try {
      const newId = await cloneExperiment(experiment, user, segments, clipTitle);
      setSaveModalOpen(false);
      navigate(`/experiments/${newId}`);
    } catch (e) {
      console.error('failed to save clip', e);
    } finally {
      setSavingClip(false);
    }
  };

  // Seek the playhead to a frame (Q&A moment-chip clicks post a store seek request the player consumes).
  const seekToPlayer = (playerIndex: number) => {
    if (intervalIdRef.current) clearInterval(intervalIdRef.current);
    spanEndRef.current = null; // a direct seek cancels any span in progress
    setIsPlaying(false);
    useCommonStore.getState().setPlayerPlaying(false);
    currFrameIdxRef.current = playerIndex;
    updateFrame(playerIndex);
    preloadFrame(placeOfFrame(playerIndex) + 1);
  };
  const seekToPlayerRef = useRef(seekToPlayer);
  seekToPlayerRef.current = seekToPlayer;

  // Publish an imperative controller for the Lab Assistant (the global AI widget) so its tools can place
  // a thermometer (needs the current frame's thermal buffer to seed the reading) and drive playback (the
  // playhead is a local ref, not in the store). Route through a latest-ref — like seekToPlayerRef above —
  // so the once-registered controller always calls the current closures; clear it on unmount.
  const playerOpsRef = useRef({
    addThermometerAt,
    updateThermoemterByPosition,
    seekToPlayer,
    play,
    stop,
    lastFrameIndex,
    frameAtPlace,
    placeOfFrame,
    photoSet: isPhotoSet,
  });
  playerOpsRef.current = {
    addThermometerAt,
    updateThermoemterByPosition,
    seekToPlayer,
    play,
    stop,
    lastFrameIndex,
    frameAtPlace,
    placeOfFrame,
    photoSet: isPhotoSet,
  };
  useEffect(() => {
    const controller: PlayerController = {
      addThermometer: async (x, y, areaType) => {
        // addThermometerAt reads the current frame for the value, selects the new probe and resolves to its
        // id. Apply the optional measuring area on top. This path is only ever driven by the Lab Assistant,
        // so the probe is marked AI-placed.
        const id = await playerOpsRef.current.addThermometerAt(x, y, true);
        const store = useCommonStore.getState();
        if (id && areaType && areaType !== 'point') {
          store.updateThermometer(id, {
            measuringAreaType: areaType as MeasuringAreaType,
            measuringAreaWidth: 0.15,
            measuringAreaHeight: 0.15,
          });
          playerOpsRef.current.updateThermoemterByPosition(id, x, y);
        }
        return id;
      },
      // Time counts places: a set's "second k" is its k-th photo in the chosen order.
      seekToTime: (seconds) => {
        const ops = playerOpsRef.current;
        const place = ops.photoSet
          ? Math.max(0, Math.min(Math.round(seconds / secondsPerIndex), ops.lastFrameIndex))
          : clockRef.current.indexAt(seconds);
        ops.seekToPlayer(ops.frameAtPlace(place));
      },
      setPlaying: (playing) => {
        if (playing) {
          if (!intervalIdRef.current) playerOpsRef.current.play();
        } else {
          playerOpsRef.current.stop();
        }
      },
      getPlayhead: () => {
        const place = playerOpsRef.current.placeOfFrame(currFrameIdxRef.current);
        // A photo has no clock (a "second" is one photo); a recording's index is read off its clock.
        const secondsAt = (i: number) =>
          playerOpsRef.current.photoSet ? i * secondsPerIndex : clockRef.current.timeOf(i);
        return {
          playerIndex: place,
          seconds: Number(secondsAt(place).toFixed(2)),
          lastFrameIndex: playerOpsRef.current.lastFrameIndex,
          totalSeconds: Number(secondsAt(playerOpsRef.current.lastFrameIndex).toFixed(2)),
        };
      },
    };
    playerRegistry.controller = controller;
    return () => {
      if (playerRegistry.controller === controller) playerRegistry.controller = null;
    };
    // Registered once; the controller reads the latest closures through playerOpsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Player <- panel bridges. We subscribe imperatively (outside render) and route through refs so the
  // Publish the frame timing so the key-moment time editor can convert a typed time to a frame. A
  // recording's clock is its seconds-per-frame (1/FPS, or a time-lapse's interval); lastFrameIndex
  // bounds the clip.
  useEffect(() => {
    useCommonStore.getState().setPlayerFrameRate({
      secondsPerFrame: spf,
      lastFrame: lastFrameIndex,
      // A camera-timed take's frames are unevenly spaced: the editor asks the clock instead of dividing.
      ...(cameraTimed ? { timeOf: clock.timeOf, indexAt: clock.indexAt } : {}),
    });
    // (The clock is a dependency for a camera-timed take alone: a grid take publishes what it always did,
    // when it always did.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastFrameIndex, spf, cameraTimed, cameraTimed ? clock : null]);

  // per-frame store churn never triggers these, and so the mount-time subscription always runs the
  // latest handler. The nonce on each request makes a repeat for the same target still fire.
  useEffect(() => {
    let prevSeek = useCommonStore.getState().keyframeSeek;
    let prevSnapshot = useCommonStore.getState().snapshotMomentRequest;
    let prevPlaySpan = useCommonStore.getState().playSpanRequest;
    let prevPause = useCommonStore.getState().pauseRequest;
    return useCommonStore.subscribe((state) => {
      if (state.keyframeSeek !== prevSeek) {
        prevSeek = state.keyframeSeek;
        if (prevSeek) seekToPlayerRef.current(prevSeek.playerIndex);
      }
      if (state.playSpanRequest !== prevPlaySpan) {
        prevPlaySpan = state.playSpanRequest;
        if (prevPlaySpan) playSpanRef.current(prevPlaySpan.startPlayerIndex, prevPlaySpan.endPlayerIndex);
      }
      if (state.pauseRequest !== prevPause) {
        prevPause = state.pauseRequest;
        if (prevPause) playerOpsRef.current.stop();
      }
      if (state.snapshotMomentRequest !== prevSnapshot) {
        prevSnapshot = state.snapshotMomentRequest;
        if (prevSnapshot) snapshotRef.current(prevSnapshot.purpose, prevSnapshot.target);
      }
    });
  }, []);

  // Close the right-click menu if the page scrolls under it: the analyzer now scrolls, and the menu's
  // recorded cursor position (lastContextPos, consumed on "Add … here") would otherwise go stale.
  useEffect(() => {
    if (!menuOpen) return;
    const content = document.querySelector('.content');
    if (!content) return;
    const onScroll = () => setMenuOpen(false);
    content.addEventListener('scroll', onScroll, { passive: true });
    return () => content.removeEventListener('scroll', onScroll);
  }, [menuOpen]);

  // The owner dropped a thumbnail at a new place. Like a rename: patch the cached experiment so the strip
  // shows the new order at once, then write it. The set's cover follows its first photo. The shown photo
  // stays the shown photo (the frame index is its capture slot) — only its place changes.
  const reorderPhotos = (next: number[]) => {
    const store = useCommonStore.getState();
    const before = store.experimentMap.get(experiment.id);
    if (!before || !recordingId) return;
    const cover = coverAfterReorder(before.thumbnailURL, recordingId, photoOrder[0], next[0]);
    store.setExperiment(experiment.id, { ...before, photoOrder: next, ...(cover ? { thumbnailURL: cover } : {}) });
    savePhotoOrder(experiment.id, next, cover).catch((e) => {
      console.error('failed to save the photo order', e);
      message.error('Couldn’t save the new photo order.');
      // Put the saved order back — unless a later drag has already replaced this one.
      const now = useCommonStore.getState().experimentMap.get(experiment.id);
      if (now && now.photoOrder === next) {
        useCommonStore
          .getState()
          .setExperiment(experiment.id, { ...now, photoOrder: before.photoOrder, thumbnailURL: before.thumbnailURL });
      }
    });
  };

  // The vis/mix probe is a tiny metadata GET racing the (much heavier) first-frame
  // download, so waiting for it too is imperceptible — and the toolbar renders with
  // its final set of buttons from the start.
  // A camera-timed take also waits for its frame index (read or failed), so its clock is the final one.
  if (!currFrameImg || viewModesAvailable === null || !frameIndex.settled) return null;
  // A mixed photo set names each photo's palette; a uniform one (or a recording) has the single
  // experiment-level key, and a legacy doc falls back to the client-side detection.
  const framePalette = isPhotoSet ? (experiment.photoPalettes?.[imgFrameIdxRef.current] ?? null) : null;
  // The settings the view on screen is drawn with, if it has any (the capture app's, the Process panel's
  // here, or the panel's working copy while it is open), and whether the processed picture is what is up.
  // Over a processed Infrared or Blended picture the scale bar is not drawn — its colours are no longer
  // the scale's (the app's rule, hidesScale); the sensors, isotherms and charts read the temperatures and
  // stay as they are.
  const viewSettings = frameAdjust(working ?? adjusts, viewMode, imgFrameIdxRef.current);
  const processedShown = !!viewSettings && !peeking && !adjustUnavailable;
  // The picture the Process panel is on: the photo on screen (a set's photos are processed one by one, by
  // capture slot — the player's frame index); a recording's view is processed whole.
  const processSlot = isPhotoSet ? imgFrameIdxRef.current : 0;
  const scaleBarHidden = processedShown && hidesScale(viewMode, viewSettings);
  const scaleBarDrawn = showScaleBar && !showDiff && !scaleBarHidden;
  // THE SCALE LOCK as the picture on screen has it (see scaleLock above). In force: the picture is painted
  // over the locked range — which the picture itself says once it has been made under the lock as it now
  // stands (shownLockRef); until then (the padlock just closed, an end just stepped) it is taken to be
  // on a view the lock reaches, so the padlock does not blink while the frame is painted.
  const shownFrame = imgFrameIdxRef.current;
  const paintNow = paintOf(shownFrame);
  const lockNow = paintNow?.range ?? null;
  const shownLock = shownLockRef.current;
  const mixFrames = mixFramesRef.current;
  // (Whether the picture on screen is of the paint as it now stands; and, until it is, whether the view is
  // one a paint reaches.)
  const shownPaintSettled = !!shownLock && shownLock.wanted === paintSig(paintNow);
  const paintReaches = viewMode === 'ir' || isPhotoSet || mixFrames !== true;
  const lockInForce =
    !!lockNow && viewMode !== 'visible' && (shownPaintSettled ? shownLock?.applied != null : paintReaches);
  // THE PALETTE PICK as the picture on screen has it, the same way: in force where the picture is painted
  // through it — and then the scale bar's ramp is the pick's.
  const recordedPalette = recordedPaletteOf(shownFrame);
  const pickNow = paintNow?.picked ? paintNow.palette : null;
  const pickInForce =
    !!pickNow && viewMode !== 'visible' && (shownPaintSettled ? shownLock?.palette != null : paintReaches);
  // Why the padlock cannot act here (null: it can). It is dimmed then, and a click says this.
  const lockBlocked: string | null = lockInForce
    ? null
    : !hasThermal(shownFrame)
      ? 'This photo has no temperature data, so its colors cannot be painted over a locked scale.'
      : !(palettePick ?? recordedPalette)
        ? // (A lock kept from when the palette was known has no view to be opened on: the padlock opens it here.)
          scaleLock
          ? null
          : `The palette this ${isPhotoSet ? 'photo' : 'recording'} was made in is not known, so it cannot be painted over a locked scale.`
        : viewMode === 'visible'
          ? scaleLock
            ? 'The locked scale colors the Infrared and Blended views. Switch to one of them to change or unlock it.'
            : 'Switch to Infrared or Blended to lock the color scale.'
          : viewMode === 'blended' && (isPhotoSet ? !!scaleLock : mixFrames === true)
            ? `This ${isPhotoSet ? 'photo' : 'recording'} shows the camera’s own Blended picture, whose colors cannot be painted again. Switch to Infrared to ${scaleLock ? 'change or unlock the scale' : 'lock the color scale'}.`
            : null;
  // Why the Palette key cannot act on the view on screen (null: it can). The key is greyed then and says
  // this under the pointer; a click on the scale bar's ramp says it too.
  const paletteBlocked: string | null = !hasThermal(shownFrame)
    ? 'This photo has no temperature data, so it cannot be painted in another palette.'
    : viewMode === 'visible'
      ? 'The palette colors the Infrared and Blended views. Switch to one of them to change it.'
      : viewMode === 'blended' && (isPhotoSet ? !!pickNow && !pickInForce : mixFrames === true)
        ? `This ${isPhotoSet ? 'photo' : 'recording'} shows the camera’s own Blended picture, whose colors cannot be painted again. Switch to Infrared to change the palette.`
        : null;
  const openPalette = () => {
    if (paletteBlocked) {
      message.info(paletteBlocked);
      return;
    }
    setPaletteOpen(true);
  };
  // The picker is up over the picture until it is closed — and goes for good when the picture is no longer
  // the palette's to colour (a view it cannot paint, the Δ view, the 3D surface, the Process panel), not to
  // come back by itself when it is again. (State set while rendering: React renders again at once.)
  const paletteShown = paletteOpen && !paletteBlocked && !showDiff && !surface3DInPlace && !working;
  if (paletteOpen && !paletteShown) setPaletteOpen(false);
  const toggleScaleLock = (shown: ScaleRange) => {
    if (lockBlocked) {
      message.info(lockBlocked);
      return;
    }
    // Closing it pins what is showing, out to whole degrees (the app's rule); the ends are set from there.
    useCommonStore.getState().setScaleLock(experiment.id, scaleLock ? null : pinnedScale(shown));
  };
  // The 3D surface's timeline is indexed by place, so a set's surface steps through its chosen order.
  const loadSurfaceFrame = async (place: number) => {
    const i = frameAtPlace(place);
    await loadThermalDataOnFrame(i);
    return cacheThermoArrayBufferRef.current[i];
  };
  // Which frame the per-frame charts are drawn from — the one whose buffer they get — named as the control
  // bar names it: on its clock (a time-lapse's chosen one; a time of day on a take without a start reads as
  // real time), or a photo's place in the set's order.
  const chartFrame = imgFrameIdxRef.current;
  const chartFrameLabel = isPhotoSet
    ? `Photo ${placeOfFrame(chartFrame) + 1} of ${photoCount}`
    : frameInstantLabel(
        chartFrame,
        clock.timeOf,
        isTimelapse(experiment)
          ? {
              clock: transportClock === 'capture' && !captureTimeOf ? 'recording' : transportClock,
              captureTimeOf,
            }
          : undefined,
      );
  // The live props the charts plot from — the same for the Charts tab's grid and for the charts laid over
  // the frame (PlayerChartOverlay); each chart is rendered by exactly one of the two.
  const chartProps = {
    expId: experiment.id,
    thermometersId,
    thermalData: lineplotThermoData,
    currFrameIndex: currFrameIdxRef.current,
    updateFrame,
    graphsOptions,
    buffer: cacheThermoArrayBufferRef.current[imgFrameIdxRef.current],
    hideTime: isPhotoSet,
    // The colour–temperature chart reads the frame's visible-light picture (vis_N.jpg), where the capture
    // kept them — the same probe that offers the Visible view.
    visibleFrame: viewModesAvailable ? (index: number) => fetchImage(index, 'visible').catch(() => null) : undefined,
    frameLabel: chartFrameLabel,
  };
  return (
    <>
      {/* The Process panel stands where the workspace card is, beside the picture (under it on a phone) and
          never over it; the card waits behind it, mounted, with whatever it was showing. */}
      <div className={working ? 'chart-manager-wrapper processing' : 'chart-manager-wrapper'}>
        {working && (
          <ProcessPanel
            // One picture's settings at a time: another view, or another photo of a set, is another panel
            // (its steps start over; the working copy keeps what the last one did).
            key={`${viewMode}:${processSlot}`}
            initial={frameAdjust(working, viewMode, processSlot) ?? NO_ADJUST}
            onRotate={() => setRotationDraft({ slot: draftSlot, rotation: nextRotation(frameRotation) })}
            // Align: the sliders are the picture's as it stands on screen; the shift is the stored frame's.
            rotation={frameRotation}
            shift={visibleShift}
            onShift={alignable ? (next) => moveShift(processSlot, next) : undefined}
            shiftBlocked={alignBlocked}
            subject={
              isPhotoSet
                ? `Photo ${placeOfFrame(processSlot) + 1} · ${VIEW_MODE_LABEL[viewMode]}`
                : VIEW_MODE_LABEL[viewMode]
            }
            onChange={(next) => editProcess(viewMode, processSlot, next)}
            onPeek={peekProcess}
            onAuto={() =>
              fetchMade(isPhotoSet ? processSlot : imgFrameIdxRef.current, viewMode)
                .then((picture) => autoFor(picture.blob))
                .catch(() => null)
            }
            onEffectPreviews={(sliders) =>
              fetchMade(isPhotoSet ? processSlot : imgFrameIdxRef.current, viewMode)
                .then((picture) => effectPreviews(picture.blob, sliders))
                .catch(() => null)
            }
            // The owner is told nothing under the keys: Done saves, as it reads. Only a visitor is, whose
            // Done does not.
            note={isOwner ? undefined : 'Done keeps this for your visit only. The owner’s copy is not changed.'}
            saving={savingProcess}
            onCancel={cancelProcess}
            onDone={doneProcess}
          />
        )}
        <WorkspacePanel experiment={experiment} sandboxDirty={sandboxDirty} chart={<ChartManager {...chartProps} />} />
      </div>

      <div
        className={isPhotoSet ? 'image-player-wrapper photo-set' : 'image-player-wrapper'}
        style={frameAspect ? ({ '--frame-aspect': `${frameAspect}` } as CSSProperties) : undefined}
      >
        <div className="image-player">
          <Dropdown
            menu={{ items: contextMenuItems }}
            trigger={['contextMenu']}
            rootClassName="player-context-menu"
            open={menuOpen}
            onOpenChange={setMenuOpen}
          >
            <div
              className={`image-wrapper${frameRotation !== 0 ? ' is-turned' : ''}`}
              ref={imageWrapperRef}
              onContextMenu={onWrapperContextMenu}
            >
              {/* A capture filed turned (measure/core/pictureRotation.ts) is shown upright: the layers that are
                  OF the stored frame — the picture, the Δ view, the isotherms, and further down the sensors,
                  notes and lines — sit in a box turned as one (FrameTurn), letterboxed in the frame box, which
                  keeps its shape. They are worked with the pointer as on any frame: each reads a press in its
                  own box, the frame as stored (measure/framePointer.ts). The box in the flow is then gone, so a hidden copy of the picture keeps the
                  frame box's width. Upright as stored, FrameTurn is nothing and the layers are as they were. */}
              {frameRotation !== 0 && (
                <img
                  className="current-frame-image frame-turn-sizer"
                  src={peekSrc ?? currFrameImg}
                  alt=""
                  aria-hidden
                />
              )}
              <FrameTurn rotation={frameRotation}>
                {/* (The Process panel's compare key lays the frame as made in the picture's place.) */}
                <img className="current-frame-image" src={peekSrc ?? currFrameImg} onLoad={onFrameLoad} />

                {showDiff && (
                  <DiffView
                    buffer={cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]}
                    refBuffer={cacheThermoArrayBufferRef.current[diffRefIndex]}
                    refLabel={
                      isPhotoSet
                        ? `photo ${placeOfFrame(diffRefIndex) + 1}`
                        : isTimelapse(experiment)
                          ? formatDuration(clock.timeOf(diffRefIndex))
                          : `${clock.timeOf(diffRefIndex).toFixed(1)}s`
                    }
                    onSetReference={() => setDiffRefIndex(imgFrameIdxRef.current)}
                  />
                )}

                {/* Isotherms / the scale bar describe the ABSOLUTE image; the Δ view replaces it with a
                  difference image, so they're suppressed while Δ is on (their saved toggles are untouched —
                  they reappear when Δ is turned off). The toolbar greys these buttons too. */}
                {showIsotherms && !showDiff && (
                  <Isotherms buffer={cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]} expId={experiment.id} />
                )}
              </FrameTurn>

              {/* A picture-only photo: the thermal tools have nothing to read here, and a probe placed on
                  it would read 0 — say why up front instead of leaving the readouts to look broken. */}
              {isPhotoSet && !hasThermal(imgFrameIdxRef.current) && (
                <div className="photo-nodata-pill" role="status">
                  No temperature data for this photo
                </div>
              )}

              {scaleBarDrawn && (
                <ScaleBar
                  buffer={cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]}
                  // The ramp the picture is in: the pick where the picture is painted through it, else the
                  // palette it was recorded in.
                  paletteName={
                    (pickInForce ? pickNow : null) ??
                    framePalette ??
                    experiment.palette ??
                    (cameraTimed ? FALLBACK_PAINT_PALETTE : detectedPalette)
                  }
                  // A camera-timed take's infrared picture (and the Blended one made from it) is painted
                  // over the camera's range for the frame, which the bar then reads.
                  paintedRange={
                    cameraTimed ? frameScaleOf(frameIndex.index, getRecordingIndex(imgFrameIdxRef.current)) : null
                  }
                  // The padlock: locked and in force, the bar's ends are the lock's, and can be set.
                  lock={{
                    range: scaleLock,
                    inForce: lockInForce,
                    blocked: lockBlocked,
                    onToggle: toggleScaleLock,
                    onChange: (next) => useCommonStore.getState().setScaleLock(experiment.id, next),
                  }}
                  onPalette={recordingId ? openPalette : undefined}
                />
              )}

              {/* When the SHOWN frame was really taken: the take's start plus the frame's recording time
                  plus the pauses before it. Through the clip mapping (a trimmed take's player index is
                  not its recording frame), so a clip of a time-lapse reads right. Captured in
                  screenshots like the other overlays. */}
              {showCaptureTime && captureStartMs != null && (
                <div
                  className={`capture-time-pill${showDiff ? ' in-diff' : ''}`}
                  aria-label="Capture time"
                  title={
                    captureTimeExact
                      ? 'When this frame was taken'
                      : `Approximate: the take was paused for ${capturePausedSec.toFixed(1)} s, so a frame after the pause was taken up to that much later than shown`
                  }
                >
                  {dayjs(
                    frameCaptureTimeMs(experiment, getRecordingIndex(imgFrameIdxRef.current)) ?? captureStartMs,
                  ).format('MMM D, YYYY HH:mm:ss')}
                </div>
              )}

              <Spotmeter
                containerRef={imageWrapperRef}
                // (A frame shown turned: the cursor is read in the turned picture, back in the stored frame.)
                frameRef={frameRotation !== 0 ? frameTurnRef : undefined}
                rotation={frameRotation}
                getBuffer={() => cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]}
                // In Δ mode the spotmeter reads the reference frame too and shows the difference.
                showDiff={showDiff}
                getRefBuffer={() => cacheThermoArrayBufferRef.current[diffRefIndex]}
                // Swallow a failed .dat fetch: the spotmeter fires this on hover-move, and a frame whose
                // data_N.dat 404s would otherwise raise one unhandled rejection per move (the in-flight
                // dedupe already caps the actual network requests).
                ensureBuffer={() => {
                  loadThermalDataOnFrame(imgFrameIdxRef.current).catch(() => {});
                }}
              />

              <FrameTurn rotation={frameRotation} boxRef={frameTurnRef}>
                <Thermometers
                  thermometersId={hiddenOnFrame?.includes('thermometers') ? NO_IDS : thermometersId}
                  onUpdate={updateThermoemterByPosition}
                  onAdd={addThermometerAt}
                  showDiff={showDiff}
                  refBuffer={cacheThermoArrayBufferRef.current[diffRefIndex]}
                  referenceId={timeReferenceId}
                  frame={{
                    expId: experiment.id,
                    buffer: cacheThermoArrayBufferRef.current[imgFrameIdxRef.current],
                    thermalData: isPhotoSet ? null : lineplotThermoData,
                    currFrameIndex: currFrameIdxRef.current,
                  }}
                />
                <Annotations
                  ref={annotationsRef}
                  expId={experiment.id}
                  ownerId={experiment.ownerId}
                  visibility={experiment.visibility}
                  pinned={isOwner ? undefined : experiment.presentation?.annotations}
                  // A photo set's note window counts photos (1-based capture numbers, so a note stays on its
                  // photo when the set is reordered), not seconds; the dialog shows them as strip places.
                  currentTime={isPhotoSet ? currFrameIdxRef.current + 1 : clock.timeOf(currFrameIdxRef.current)}
                  duration={isPhotoSet ? photoCount : clock.timeOf(lastFrameIndex)}
                  timeUnit={isPhotoSet ? 'photos' : 'seconds'}
                  photoOrder={isPhotoSet ? photoOrder : undefined}
                  onCountChange={setAnnotationCount}
                  onCloseContextMenu={() => setMenuOpen(false)}
                  rotation={frameRotation}
                />

                {/* Topmost so its endpoint/line hit-shapes win over the full-frame #thermometers-wrapper (a
                  desktop pointer-events:auto drop target). The rest of the layer is pointer-events:none, so
                  clicks fall through to the thermometers/annotations below except on the handles. */}
                {(hasProfileLines || profileLineDrawMode) && (
                  <ProfileLineOverlay
                    expId={experiment.id}
                    buffer={cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]}
                  />
                )}
                {/* The virtual sensors (sensors/sensorLayer.tsx), over the lines. Always mounted: it also
                  holds the windows a sensor is picked and set up in. A photo set has no clock, so it is given
                  no sampled frames: a rate or a speed has no reading there. */}
                <SensorLayer
                  expId={experiment.id}
                  buffer={cacheThermoArrayBufferRef.current[imgFrameIdxRef.current]}
                  thermalData={isPhotoSet ? null : lineplotThermoData}
                  currFrameIndex={currFrameIdxRef.current}
                  onAddThermometer={(overArea) => addThermometerAt(0.5, 0.5, false, overArea)}
                  still={isPhotoSet}
                  onCloseContextMenu={() => setMenuOpen(false)}
                />
              </FrameTurn>

              {/* Charts sent to the player, over everything else on the frame. Starts under the scale bar
                  whenever that is drawn. */}
              <PlayerChartOverlay {...chartProps} belowScaleBar={scaleBarDrawn} />

              {/* The palette picker (the toolbar's Palette key, a click on the scale bar's ramp): over the
                  picture and the charts on it, inside the frame box and never past it. */}
              {paletteShown && (
                <PalettePicker
                  buffer={cacheThermoArrayBufferRef.current[shownFrame]}
                  // What the tiles are painted over is what the picture is: the locked range, else the
                  // camera's for this frame (a camera-timed take), else the frame's own.
                  scale={
                    lockNow ?? (cameraTimed ? frameScaleOf(frameIndex.index, getRecordingIndex(shownFrame)) : null)
                  }
                  rotation={frameRotation}
                  recorded={recordedPalette}
                  picked={pickNow}
                  onPick={(next) => useCommonStore.getState().setPlayerPalette(experiment.id, next)}
                  onClose={() => setPaletteOpen(false)}
                />
              )}

              {/* The 3D surface in place: last, over the frame and every overlay above, filling the box; the
                  control bar / photo strip below stays. A screenshot / thumbnail of the box captures the
                  surface; the Ask AI moment capture leaves it out (SURFACE3D_INLINE_SELECTOR). */}
              <ThermalSurface3D
                open={surface3DInPlace}
                onClose={() => setSurface3DOpen(false)}
                frameCount={lastFrameIndex + 1}
                loadFrame={loadSurfaceFrame}
                // A photo set's surface labels its frames by photo number (no fps → the index label). fps
                // is the play pacing; secondsPerFrame the clock its labels read (a time-lapse's interval).
                fps={isPhotoSet ? undefined : cameraTimed ? 1 / spf : FPS}
                secondsPerFrame={isPhotoSet ? undefined : spf}
                timeOf={cameraTimed ? clock.timeOf : undefined}
                currentIndex={placeOfFrame(currFrameIdxRef.current)}
                playing={isPlaying}
                onSeek={(place) => handleSlide(frameAtPlace(place))}
                onTogglePlay={handleClickPlayButton}
                onSwap={() => setSurface3DView('window')}
                // The surface is drawn over the player's locked colour scale, when there is one.
                scaleLock={scaleLock}
                // The control bar / photo strip under the frame stays the one transport.
                hostTransport
              />
            </div>
          </Dropdown>

          {isPhotoSet ? (
            // The photo browser's transport: a filmstrip + prev / next, no play, no scrubber.
            <PhotoStrip
              recordingId={recordingId ?? ''}
              photoCount={photoCount}
              order={photoOrder}
              index={currFrameIdxRef.current}
              onSelect={seekToPlayer}
              // The order is how the owner presents the set, like its title: only they rearrange it.
              onReorder={isOwner ? reorderPhotos : undefined}
              capturedAt={experiment.photoCapturedAt}
              titles={experiment.photoTitles}
              thermal={photoThermal}
            />
          ) : (
            // Opens on the FILM's clock, a time-lapse included: the slider and readout go by the video's
            // length (frames at FPS). A time-lapse's readout is a switch to its real elapsed time or (start
            // known) each frame's time of day — the capture-time overlay's answer, through the clip mapping
            // so a trimmed take reads right. The recording's real span is on the Info tab.
            <ControlBar
              isPlaying={isPlaying}
              currFrameIndex={currFrameIdxRef.current}
              lastFrameIndex={lastFrameIndex}
              onClickPlayButton={handleClickPlayButton}
              onSlide={slideTo}
              onStep={stepFrame}
              playbackSpeed={playbackSpeed}
              onCycleSpeed={cycleSpeed}
              editMode={editMode}
              editedSegments={editedSegments}
              onEditRangeChange={handleEditRangeChange}
              timelapseClocks={isTimelapse(experiment) ? { secondsPerFrame: spf, captureTimeOf } : undefined}
              // A camera-timed take's one clock is its frames' real time, not frames at 5 fps.
              realTimeOf={cameraTimed ? clock.timeOf : undefined}
              thumbnails={scrubThumbs}
            />
          )}
        </div>

        <div className="tool-bar">
          <ToolBar
            expId={experiment.id}
            graphsOptions={graphsOptions}
            page={toolPage}
            availablePages={availablePages}
            onChangePage={goToPage}
            onAddThermometer={(overArea) => addThermometerAt(0.5, 0.5, false, overArea)}
            viewMode={viewModesAvailable ? viewMode : undefined}
            onSetViewMode={changeViewMode}
            process={adjustUnavailable ? 'unavailable' : working ? 'open' : viewSettings ? 'on' : 'off'}
            // A second click on the key ends Process and keeps what was done — the panel's Done.
            onToggleProcess={recordingId ? (working ? doneProcess : openProcess) : undefined}
            scaleBarHidden={scaleBarHidden}
            palette={
              recordingId
                ? {
                    open: paletteShown,
                    onToggle: () => (paletteShown ? setPaletteOpen(false) : openPalette()),
                    picked: !!pickNow,
                    blocked: paletteBlocked,
                  }
                : undefined
            }
            captureTimeAvailable={captureStartMs != null}
            // A toggle, like the other overlay buttons: while a 3D view is up — in place OR the miniplayer —
            // the button is lit and clicking it closes that view instead of opening another.
            onShow3D={() => setSurface3DOpen((o) => !o)}
            surface3DOpen={surface3DOpen}
            surface3DInPlace={surface3DInPlace}
            // Owner edits persist to the source, so there's nothing local to reset — non-owners only.
            // Wait for authReady so the owner never flashes the button during auth hydration.
            onResetView={authReady && !isOwner ? onReset : undefined}
            onAddSegment={onAddSegment}
            onUndoClip={onUndoLastSegment}
            onResetClip={onResetSegments}
            onSaveClip={openSaveModal}
            savingClip={savingClip}
            onAddAnnotation={onAddAnnotation}
          />
        </div>
      </div>

      {/* The surface popped out to the miniplayer (the in-place presentation is inside the image wrapper). */}
      <ThermalSurface3D
        floating
        open={surface3DOpen && surface3DView === 'window'}
        onClose={() => setSurface3DOpen(false)}
        frameCount={lastFrameIndex + 1}
        loadFrame={loadSurfaceFrame}
        // A photo set's surface labels its frames by photo number (no fps → the index label). fps is the
        // play pacing; secondsPerFrame the clock its labels read (a time-lapse's interval).
        fps={isPhotoSet ? undefined : cameraTimed ? 1 / spf : FPS}
        secondsPerFrame={isPhotoSet ? undefined : spf}
        timeOf={cameraTimed ? clock.timeOf : undefined}
        currentIndex={placeOfFrame(currFrameIdxRef.current)}
        playing={isPlaying}
        onSeek={(place) => handleSlide(frameAtPlace(place))}
        onTogglePlay={handleClickPlayButton}
        onSwap={() => setSurface3DView('modal')}
        scaleLock={scaleLock}
      />

      {saveVideoOpen && (
        <SaveVideoDialog
          views={viewModesAvailable ? ['blended', 'ir', 'visible'] : ['ir']}
          shown={viewModesAvailable ? viewMode : 'ir'}
          title={experiment.displayName}
          frameCount={lastFrameIndex + 1}
          seconds={videoTimeOf(lastFrameIndex + 1)}
          exportView={exportView}
          sizeOf={videoSizeOfView}
          onClose={() => setSaveVideoOpen(false)}
        />
      )}

      <Modal
        title="Save as"
        open={saveModalOpen}
        onOk={doSaveClip}
        onCancel={() => setSaveModalOpen(false)}
        okText="OK"
        confirmLoading={savingClip}
        destroyOnHidden
      >
        <RenameInput
          placeholder="Title"
          value={clipTitle}
          onChange={(e) => setClipTitle(e.target.value)}
          onPressEnter={doSaveClip}
        />
      </Modal>
    </>
  );
};

export default ImagePlayer;
