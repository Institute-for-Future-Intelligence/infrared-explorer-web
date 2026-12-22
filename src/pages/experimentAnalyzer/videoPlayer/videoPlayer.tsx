import { CSSProperties, useEffect, useRef, useState } from 'react';
import { Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import { firebaseStorage } from '../../../services/firebase';
import {
  captureElementImage,
  captureElementThumbnail,
  exportElementReplacingVideoToPNG,
  exportElementToPNG,
  timestampedName,
} from '../../../utils/exporters';
import { setExperimentThumbnail } from '../setThumbnail';
import { getBytes, getDownloadURL, ref } from 'firebase/storage';
import ReactPlayer from 'react-player';
import ToolBar from '../toolBar';
import {
  Experiment,
  ExperimentGraphOption,
  LineplotData,
  MeasuringAreaType,
  TemperatureUnit,
  ToolPage,
} from '../../../types';
import ChartManager from '../charts/chartManager';
import PlayerChartOverlay, { PLAYER_CHART_OVERLAY_SELECTOR } from '../charts/playerChartOverlay';
import WorkspacePanel from '../workspace/workspacePanel';
import Thermometers from '../thermometers/thermometers';
import { buildPlayerContextMenu, clickFraction, sameMenuTarget } from '../thermometers/playerContextMenu';
import Annotations, { AnnotationsHandle } from '../annotations/annotations';
import Isotherms from '../isotherms/isotherms';
import ScaleBar from '../scaleBar/scaleBar';
import DiffView from '../diffView/diffView';
import Spotmeter from '../spotmeter/spotmeter';
import ProfileLineOverlay from '../profileLine/profileLine';
import SensorLayer from '../sensors/sensorLayer';
import { instrumentOf } from '../instruments/instruments';
import { pickType } from '../instruments/instrumentType';
import type { InstrumentKind } from '../../../measure/core/instruments';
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
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useLongPressContextMenu } from '../../../hooks/useLongPressContextMenu';
import { parseRawThermalData, UNSUPPORTED_THERMAL_RESOLUTION } from '../../../utils/virReader';
import { getThermometerValue } from '../../../utils/temperatureReader';
import { renderThermalFrameThumbnail } from '../../../utils/thermalThumbnail';
import { LINEPLOT_POINTS_VIDEO, VIDEO_PIXEL_CORS_READY } from '../../../utils/constants';
import { sampleFrameIndices } from '../../../utils/sampleFrames';
import { frameInstantLabel } from '../../../utils/frameTime';
import { detectPaletteFromVideo } from '../../../utils/paletteDetect';
import { OnProgressProps } from 'react-player/base';
import { useAnalysisPersistence } from '../useAnalysisPersistence';
import { useAnalyzerHistory } from '../useAnalyzerHistory';
import { usePlayheadMemory } from '../usePlayheadMemory';
import { useTemperatureUnitMemory } from '../useTemperatureUnitMemory';
import { playerRegistry, PlayerController } from '../../../components/aiChat/playerRegistry';

interface Props {
  experiment: Experiment;
  // Toolbar "Reset" (non-owner only): discard local sandbox edits and reload from source. Owned by the
  // analyzer page (it re-fetches + remounts this player); we just surface it on the toolbar.
  onReset?: () => void;
}

const useVideoURL = (expName: string) => {
  const [videoURL, setVideoURL] = useState<string | null>(null);

  // get video URL
  useEffect(() => {
    getDownloadURL(ref(firebaseStorage, `videostore/${expName}.mp4`)).then((url) => {
      setVideoURL(url);
    });
  }, [expName]);

  return videoURL;
};

// The thermometers drawn while they are hidden on the frame (one constant, so the prop doesn't change).
const NO_IDS: string[] = [];

/** Whether the Ask AI tab takes moments from a showcase clip: it does not (the AI cannot read .vir frames). Typed wide so the branches below keep their shape. */
const VIDEO_ASK_AI: boolean = false;

const VideoPlayer = ({ experiment, onReset }: Props) => {
  const { id, name, thermometersId, graphsOptions } = experiment;
  // The on-image line overlay is independent of the T(r) chart — it draws whenever a transect exists, even
  // with the chart off or the Charts grid full (a video keeps every frame in memory, so no extra fetch).
  const hasProfileLines = !!experiment.profileLines?.length;
  const showDiff = !!graphsOptions?.includes(ExperimentGraphOption.diff);

  const videoURL = useVideoURL(name);

  // Staff-only: the Ask AI "+ Add moment" button snapshots the current frame (see the bridge below).
  const user = useCommonStore((state) => state.user);
  // Gate the owner-hidden Reset button on this: `user` is null until auth hydrates, so without it an owner
  // opening their OWN public clip would briefly see the button (isOwner false) until the session resolves.
  const authReady = useCommonStore((state) => state.authReady);
  // Key moments (chapters) are the owner's to curate — independent of the staff Q&A gate.
  const isOwner = !!user && experiment.ownerId === user.id;

  const [thermalData, setThermalData] = useState<ArrayBuffer[] | null>(null);
  // Set when the .vir can't be used (a non-120x160 clip, or a load failure); surfaced as a banner so the
  // missing thermometers/charts don't read as a silent bug. Null on the normal path.
  const [thermalError, setThermalError] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(null); // seconds
  const [lineplotData, setLineplotData] = useState<LineplotData | null>(null);
  // Intrinsic video aspect ratio (w/h), read once metadata loads. On mobile the player box is sized to
  // it so the frame fills the box with no letterboxing — otherwise the native (iOS) video controls,
  // which anchor to the actual frame, sit in the wrong place. These thermal clips are often portrait.
  const isMobile = useIsMobile();
  const [videoAspect, setVideoAspect] = useState<number | null>(null);

  const [currFrameIndex, setCurrFrameIndex] = useState(0);
  // Δ frame-difference overlay: reference frame index (default 0). Video keeps every frame in memory, so
  // the reference buffer is a free array lookup — no fetch plumbing needed (unlike the recording player).
  const [diffRefIndex, setDiffRefIndex] = useState(0);
  // Latest playhead frame, mirrored imperatively (onProgress + optimistic seek) so the Lab Assistant's
  // getPlayhead reads a live value — currFrameIndex state lands async via onProgress, so reading it right
  // after a programmatic seek would be stale.
  const currFrameIndexRef = useRef(0);

  // Toggling the Δ overlay ON defaults its reference to the CURRENT frame (not frame 0) — you almost always
  // want "how has it changed from here on". A right-click can still repoint it; toggling off→on re-defaults.
  useEffect(() => {
    if (showDiff) setDiffRefIndex(currFrameIndexRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDiff]);
  // Controlled play state for the <video>, kept in sync with the native controls (onPlay/onPause).
  // Lets the 3D surface — which covers the native controls when it's up in place — drive play/pause and
  // reflect it.
  const [playing, setPlaying] = useState(false);

  // Palette auto-detected from a video frame — DORMANT until the videostore bucket serves CORS
  // (VIDEO_PIXEL_CORS_READY). Until then the mp4 canvas is tainted (unreadable) and a manual tag / the
  // approximate ramp cover videos. The resolved key feeds ScaleBar so its ramp matches the mp4.
  const [detectedPalette, setDetectedPalette] = useState<string | null>(null);
  const paletteDetectDoneRef = useRef(false);

  const loadLineplotData = async (thermalData: ArrayBuffer[], duration: number) => {
    const totalFrameCount = thermalData.length;
    // Every frame is already in memory (showcaseThermalCache), so sampling is a free re-selection — sample
    // densely for a continuous-looking T(t).
    const { indices, step } = sampleFrameIndices(totalFrameCount, LINEPLOT_POINTS_VIDEO);
    const arrayBuffer = indices.map((idx) => thermalData[idx]);
    setLineplotData({ arrayBuffer, step, secondPerFrame: duration / totalFrameCount });
  };

  const fetchShowcaseRawThermalData = (showcaseName: string) => {
    return getBytes(ref(firebaseStorage, `videostore/${showcaseName}.vir`));
  };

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
  // the Ask AI capture all answer to this). It waits for the frames: a surface restored open before them
  // would load an empty first frame and nothing would ask again.
  const surface3DInPlace = surface3DOpen && surface3DView === 'modal' && !!thermalData;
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
  const [menuProfileLineId, setMenuProfileLineId] = useState<string | null>(null);
  const menuProfileLine = useCommonStore((state) =>
    menuProfileLineId
      ? state.experimentMap.get(experiment.id)?.profileLines?.find((l) => l.id === menuProfileLineId)
      : undefined,
  );
  // True once every thermometer for this experiment is present in the store. Thermometers load
  // asynchronously and the experiment can be served from the (never-cleared) experimentMap cache
  // before they arrive, so reading-seeding must wait for them. Boolean output keeps per-frame value
  // writes from re-rendering the player.
  const thermometersReady = useCommonStore(
    (state) => thermometersId.length > 0 && thermometersId.every((id) => state.thermometerMap.has(id)),
  );
  // Whether the store already reflects this experiment's saved analysis: nothing to load, or every
  // thermometer present. `thermometersReady` requires length > 0 (its seeding job is moot with no
  // thermometers), but the persistence baseline must also treat an empty set as loaded — otherwise
  // deleting every thermometer would stall the save path. Gates the hook below.
  const analysisLoaded = thermometersId.length === 0 || thermometersReady;
  // Owner edits auto-persist (debounced, flushed on leave); a non-owner / signed-out viewer's edits
  // stay in the local sandbox and raise `sandboxDirty` so the workspace can offer to save a copy. Video
  // sources re-derive thermometers from the .wrk preset on load, so the owner's save flags the doc
  // (markCustomThermometers) to read the saved subcollection instead. See useAnalysisPersistence.
  const sandboxDirty = useAnalysisPersistence(experiment, analysisLoaded, { markCustomThermometers: true });

  // Ctrl+Z undo / redo for the spatial edits (thermometers / profile lines / annotations), gated on the
  // same `analysisLoaded` baseline as the persistence hook.
  useAnalyzerHistory(experiment, analysisLoaded);

  // Undo/redo moves thermometers without re-reading the frame, so re-derive their readings at the
  // restored positions from the current frame whenever the history layer bumps this nonce. The ref skips
  // the mount run (nothing restored yet) so we never read before the thermal data has loaded.
  const thermoRefreshNonce = useCommonStore((s) => s.thermoRefreshNonce);
  // Armed hand-draw for a transect: mount the profile-line overlay (crosshair capture surface) even before
  // the first line exists (and before the .dat lands), so the user can draw the very first one.
  const profileLineDrawMode = useCommonStore((s) => s.profileLineDrawMode);
  // Kinds hidden on the frame from the right-click Hide submenu.
  const hiddenOnFrame = useCommonStore((s) => s.hiddenOnFrame[experiment.id]);
  const lastThermoRefreshRef = useRef(thermoRefreshNonce);
  useEffect(() => {
    if (lastThermoRefreshRef.current === thermoRefreshNonce) return;
    lastThermoRefreshRef.current = thermoRefreshNonce;
    if (thermalData) updateThermometersByFrame(thermalData, currFrameIndexRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermoRefreshNonce]);

  // Active toolbar page. Videos have no clip page and annotation now lives on the Analyze page, so
  // "analyze" is the only page — the mode switcher stays hidden. Note tools are available to anyone
  // (the analyzer is a local sandbox).
  const [toolPage, setToolPage] = useState<ToolPage>('analyze');
  const annotationsRef = useRef<AnnotationsHandle>(null);
  // Count of deletable annotations, reported up by <Annotations>, so the background right-click menu
  // only shows "Delete all annotations" when there are some.
  const [annotationCount, setAnnotationCount] = useState(0);
  // Selecting several thermometers / lines / notes and deleting them together; the notes are <Annotations>'.
  const removeAnnotations = (ids: string[]) => annotationsRef.current?.remove(ids);
  useFrameSelectionControls(experiment.id, removeAnnotations);
  // Last right-click position (client coords), captured on the wrapper's onContextMenu, so a menu
  // "Add …" drops the thermometer / annotation at the cursor rather than at the centre.
  const lastContextPos = useRef<{ x: number; y: number } | null>(null);
  // The analyzer is a local sandbox: anyone (signed-out included) can place thermometers/annotations
  // on any experiment; signed-in users keep their work by cloning it (Save to My Experiments). Edits
  // to the source itself persist only for the owner (auto-save + the Firestore rules are owner-gated).
  const canAnnotate = true;
  const availablePages: ToolPage[] = ['analyze'];

  const goToPage = (page: ToolPage) => {
    setToolPage(page);
  };
  const onAddAnnotation = () => annotationsRef.current?.add();

  /** x,y is [0,1] */
  const updateThermoemterByPosition = (id: string, x: number, y: number) => {
    useCommonStore.getState().setStore((state) => {
      if (!thermalData) return;
      const thermometer = state.thermometerMap.get(id);
      if (thermometer) {
        thermometer.x = x;
        thermometer.y = y;
        const arrayBuffer = thermalData[currFrameIndex];
        thermometer.value = getThermometerValue(arrayBuffer, thermometer);
      }
    });
  };

  /** Add a thermometer at [0,1] image coords (default centre) — `overArea`: with a rectangle to measure
   *  in — reading its value from the current frame. */
  const addThermometerAt = (x = 0.5, y = 0.5, aiPlaced = false, overArea = false) => {
    const id = crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}-${Math.round(performance.now())}`;
    const arrayBuffer = thermalData?.[currFrameIndex];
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
    if (pickType(experiment.id, instrument, kind, thermalData?.[currFrameIndex])) setMenuOpen(false);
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
  // none is chosen.
  const timeReferenceId = experiment.chartSettings?.line?.referenceId ?? null;

  // Right-click menu: a selected thermometer gets Measuring Area + delete it; a selected line gets rename +
  // delete; the empty video gets add thermometer / line / annotation / delete all. Every delete confirms.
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
    frame: { expId: experiment.id, buffer: thermalData?.[currFrameIndex], thermalData: lineplotData, currFrameIndex },
    hiddenOnFrame,
    onDeleteEverything: () =>
      confirmDeleteAllFrameItems(experiment.id, annotationsRef.current?.ids() ?? [], removeAnnotations),
    // Only offered while the Δ overlay is on: make the displayed frame the difference reference.
    onSetDiffReference: showDiff ? () => setDiffRefIndex(currFrameIndexRef.current) : undefined,
    // Deferred: saveScreenshot is declared further down (it needs the container ref); the menu only
    // calls it on a click, long after this render has finished.
    onScreenshot: () => saveScreenshot(),
    onSetThumbnail: isOwner ? () => setAsThumbnail() : undefined,
    surface3D: surface3DInPlace,
  });

  const updateThermometersByFrame = (thermalData: ArrayBuffer[], index: number) => {
    useCommonStore.getState().setStore((state) => {
      if (!thermalData) return;
      for (const thermometerId of thermometersId) {
        const thermometer = state.thermometerMap.get(thermometerId);
        if (thermometer) {
          const arrayBuffer = thermalData[index];
          thermometer.value = getThermometerValue(arrayBuffer, thermometer);
        }
      }
    });
  };

  const init = async () => {
    const cachedThermalArrayBuffer = useCommonStore.getState().showcaseThermalCache.get(id);
    if (cachedThermalArrayBuffer) {
      setThermalData(cachedThermalArrayBuffer);
      // Seed readings from the first frame here too; without it a cache hit leaves every
      // thermometer at its default 0 until playback first reports progress.
      updateThermometersByFrame(cachedThermalArrayBuffer, 0);
      return;
    }
    try {
      const rawThermalData = await fetchShowcaseRawThermalData(name);
      const thermalData = parseRawThermalData(rawThermalData);
      setThermalData(thermalData);
      useCommonStore.getState().setShowcaseThermalCache(id, thermalData);
      updateThermometersByFrame(thermalData, 0);
    } catch (e) {
      // A non-120x160 clip (parseRawThermalData throws) would otherwise mis-render every grid view; surface
      // it instead of failing silently. The mp4 still plays — only the thermal overlays/charts are absent.
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.startsWith(UNSUPPORTED_THERMAL_RESOLUTION)) {
        const res = msg.split(':')[1] ?? '';
        setThermalError(
          `This clip was recorded at ${res}. Only 120×160 thermal clips are supported, so measurements and charts are unavailable for it.`,
        );
        message.error('Unsupported thermal resolution — measurements are unavailable for this clip.');
      } else {
        console.error('failed to load video thermal data', e);
        setThermalError(
          'The thermal data for this clip could not be loaded, so measurements and charts are unavailable.',
        );
        message.error('Could not load the thermal data for this clip.');
      }
    }
  };

  // init
  useEffect(() => {
    init();
  }, []);

  // Seed readings once both the thermometers and the thermal data are available. The experiment can
  // render from cache before its thermometers reload into the store, so the one-shot seed in init()
  // isn't enough — without this the overlays and X/Y plots sit at the default 0 until playback.
  useEffect(() => {
    if (!thermometersReady || !thermalData) return;
    updateThermometersByFrame(thermalData, currFrameIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermometersReady, thermalData]);

  // init lineplot
  useEffect(() => {
    if (thermalData == null || videoDuration === null) return;
    loadLineplotData(thermalData, videoDuration);
  }, [videoDuration, thermalData]);

  // Publish the frame timing so the key-moment time editor can convert a typed time to a .vir frame.
  useEffect(() => {
    if (!videoDuration || !thermalData || thermalData.length === 0) return;
    useCommonStore.getState().setPlayerFrameRate({
      secondsPerFrame: videoDuration / thermalData.length,
      lastFrame: thermalData.length - 1,
    });
  }, [videoDuration, thermalData]);

  // When set (a key-moment span is playing), pause once the playhead reaches this .vir frame. Cleared by
  // any manual pause / single-frame seek so ordinary playback is never bounded.
  const spanEndFrameRef = useRef<number | null>(null);

  // Where the owner left the clip (usePlayheadMemory — the experiment's saved view, so it's where it
  // opens for everyone): every progress tick records the frame, and the video seeks back to the saved
  // one once it can — when both its length and the thermal frames are known.
  const playhead = usePlayheadMemory(experiment);
  // And the °C/°F it opens in — the third part of the saved view.
  useTemperatureUnitMemory(experiment);
  const playheadRestoredRef = useRef(false);

  const handlePlayerProgress = (progress: OnProgressProps) => {
    if (thermalData === null) return;
    const totalFrameCount = thermalData.length;
    const index = Math.max(0, Math.floor(progress.played * (totalFrameCount - 1)));
    setCurrFrameIndex(index);
    currFrameIndexRef.current = index;
    updateThermometersByFrame(thermalData, index);
    // Played to the end: forget the spot, so the next open starts from the top (rather than on a video
    // that's already over).
    playhead.remember(index >= totalFrameCount - 1 ? null : index);
    // Span playback: stop at the end frame, then seek back exactly onto it (progressInterval can overshoot).
    if (spanEndFrameRef.current !== null && index >= spanEndFrameRef.current) {
      const end = spanEndFrameRef.current;
      spanEndFrameRef.current = null;
      setPlaying(false);
      updateFrameIndexByPlot(end);
    }
  };

  const updateFrameIndexByPlot = (index: number) => {
    if (thermalData === null || videoDuration === null) return;
    if (playerRef.current && thermalData) {
      // work aroung a bug: if seek to the end of the video by this mothod, then we can't not seek for other time anymore.
      playerRef.current.seekTo(Math.min((index / thermalData.length) * videoDuration, Math.floor(videoDuration - 1)));
    }
  };

  // Open on the saved frame, once: the seek needs the video's length (onReady) and the frame count (the
  // .vir). A seek while paused still reports progress, which moves the overlays and charts.
  useEffect(() => {
    if (playheadRestoredRef.current || thermalData === null || videoDuration === null) return;
    playheadRestoredRef.current = true;
    const saved = playhead.saved;
    if (saved === null || saved <= 0 || saved >= thermalData.length - 1) return;
    currFrameIndexRef.current = saved; // optimistic, like the Lab Assistant's seek; progress confirms it
    updateFrameIndexByPlot(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermalData, videoDuration]);

  // Play a key-moment span: seek to the start frame, play, and pause at the end frame (spanEndFrameRef
  // bounds it in handlePlayerProgress). Both indices are .vir frame indices (the video's player space).
  const playSpan = (startPlayerIndex: number, endPlayerIndex: number) => {
    updateFrameIndexByPlot(startPlayerIndex);
    spanEndFrameRef.current = endPlayerIndex;
    setPlaying(true);
  };
  const playSpanRef = useRef(playSpan);
  playSpanRef.current = playSpan;

  const playerRef = useRef<ReactPlayer>(null!);
  const videoContainerRef = useRef<HTMLDivElement>(null);
  // Mobile: a long press on the player synthesises a contextmenu so the right-click menu opens.
  useLongPressContextMenu(videoContainerRef);

  // One-shot palette detection from a video frame — only once the bucket serves CORS (see detectedPalette
  // above); otherwise the canvas is tainted and this is skipped. Runs when the bar is shown for an
  // experiment with no stored palette; retries as the frame index advances until a frame decodes + matches.
  useEffect(() => {
    if (!VIDEO_PIXEL_CORS_READY || paletteDetectDoneRef.current || experiment.palette || !thermalData) return;
    if (!scaleBarShown(graphsOptions)) return;
    const video = playerRef.current?.getInternalPlayer() as HTMLVideoElement | undefined;
    const buffer = thermalData[currFrameIndex];
    if (!video || !video.videoWidth || !buffer) return;
    const key = detectPaletteFromVideo(video, buffer);
    if (key) {
      paletteDetectDoneRef.current = true;
      setDetectedPalette(key);
    }
  }, [currFrameIndex, thermalData, experiment.palette, graphsOptions]);

  // Composited PNG of the video frame + thermometer / annotation / isotherm overlays (the player's
  // right-click menu). The browser
  // may taint a cross-origin <video>, in which case html2canvas throws — surface that gracefully.
  const saveScreenshot = async () => {
    const el = videoContainerRef.current;
    if (!el) return;
    try {
      await exportElementToPNG(el, timestampedName('frame', 'png'));
      return;
    } catch (e) {
      // Expected while the videostore bucket doesn't serve CORS (VIDEO_PIXEL_CORS_READY false): the <video>
      // is tainted so html2canvas throws. Fall through to the thermal composite below.
      console.error('screenshot: direct capture failed (likely cross-origin video), trying thermal composite', e);
    }
    // Fallback: the <video> pixels are unreadable, but the overlays are plain DOM and the .vir frame is in
    // memory. Swap the tainted video for a false-colour render of the same frame in html2canvas's clone, so
    // the export keeps the frame + all overlays. Lossier than the mp4 (120×160 inferno), but not a hard fail.
    const buf = thermalData?.[currFrameIndex];
    const dataURL = buf ? renderThermalFrameThumbnail(buf) : '';
    if (!dataURL) {
      message.error('Could not capture the video frame (cross-origin video).');
      return;
    }
    try {
      await exportElementReplacingVideoToPNG(el, timestampedName('frame', 'png'), dataURL);
    } catch (e2) {
      console.error('screenshot: thermal composite fallback failed', e2);
      message.error('Could not capture the video frame.');
    }
  };

  // "Set as thumbnail" (the right-click menu, owner only): the player as displayed becomes the picture
  // the experiment's cards show — charts laid over the player included — and this moment (the frame, the
  // surface, the unit, with everything else read off the store) becomes the view visitors open on
  // (setExperimentThumbnail). Same cross-origin dance as the screenshot.
  const setAsThumbnail = () => {
    const el = videoContainerRef.current;
    if (!el) return;
    void setExperimentThumbnail(
      experiment.id,
      async () => {
        try {
          return await captureElementThumbnail(el);
        } catch (e) {
          console.error('thumbnail: direct capture failed (likely cross-origin video), trying composite', e);
          const buf = thermalData?.[currFrameIndexRef.current];
          const replacement = buf ? renderThermalFrameThumbnail(buf) : '';
          if (!replacement) throw e;
          return captureElementThumbnail(el, { replaceVideoWith: replacement });
        }
      },
      {
        frame: currFrameIndexRef.current,
        surface3d: { open: surface3DOpen, view: surface3DView },
        unit: useCommonStore.getState().temperatureUnit,
      },
    );
  };

  // The Q&A twin of saveScreenshot: an attached moment carries a capture of the player as displayed — the
  // frame PLUS the probe markers, annotation callouts and transect lines — so the model reads the picture
  // the question is about instead of a bare render of that instant. Same cross-origin dance as the
  // screenshot (a tainted <video> is swapped for a false-colour render of the same .vir frame in
  // html2canvas's clone). Fired after the moment is attached — the chip must not wait on the capture —
  // and dropped if the playhead moved while it ran, since the composite would then show another instant.
  const captureMomentOverlay = async (frameIndex: number) => {
    const el = videoContainerRef.current;
    if (!el || currFrameIndexRef.current !== frameIndex) return;
    let overlay: string;
    // Charts laid over the player are left out, and so is the 3D surface when it's up in place: the model is
    // being handed the frame with its probes, not what covers it.
    const ignoreSelector = `${PLAYER_CHART_OVERLAY_SELECTOR}, ${SURFACE3D_INLINE_SELECTOR}`;
    try {
      overlay = await captureElementImage(el, { ignoreSelector });
    } catch (e) {
      console.error('moment overlay: direct capture failed (likely cross-origin video), trying composite', e);
      const buf = thermalData?.[frameIndex];
      const replacement = buf ? renderThermalFrameThumbnail(buf) : '';
      if (!replacement) return;
      try {
        overlay = await captureElementImage(el, { replaceVideoWith: replacement, ignoreSelector });
      } catch (e2) {
        console.error('moment overlay: thermal composite fallback failed', e2);
        return;
      }
    }
    if (currFrameIndexRef.current !== frameIndex) return;
    // A video has a single view — the thermal frame — so the capture stands in for the 'ir' render.
    useCommonStore.getState().setAttachedMomentOverlay(frameIndex, overlay, 'ir');
  };

  // Snapshot the current playhead into the store — a Q&A "moment" (purpose 'qa', staff, capped at 3), a
  // single-frame key moment ('keyMoment', owner), the start / end of a key-moment span ('spanStart' /
  // 'spanEnd', owner), or re-anchoring an existing moment ('reanchor', owner; `target` is its old
  // recordingIndex). recordingIndex is the .vir frame index (the server decodes that frame); tSeconds is
  // derived from it. The moment carries a thumbnail colourised from the in-memory .vir frame (a video has no
  // CORS-safe per-frame image to fetch, but its thermal frames are already loaded — see buildThumbnail).
  const snapshotCurrentMoment = (purpose: SnapshotPurpose = 'qa', target?: number) => {
    if (thermalData === null) return;
    if (purpose === 'qa') {
      // Allowed for every Q&A model (mirrors ImagePlayer): a text-only model can't see the frame, but the
      // server still feeds it that moment's readings + frame stats.
      // The showcase clips (.vir) have no Ask AI: the AI's browser tools cannot read that format
      // (RecordingThread says so), so a moment is never attached here.
      if (!VIDEO_ASK_AI) return;
    } else if (!isOwner) {
      return; // key moments / spans are the owner's to curate
    }
    const frameIndex = currFrameIndex;
    const secondPerFrame = videoDuration && thermalData.length ? videoDuration / thermalData.length : 0;
    const tSeconds = Number((frameIndex * secondPerFrame).toFixed(1));
    const store = useCommonStore.getState();
    const readings = thermometersId
      .map((id, i) => {
        const t = store.thermometerMap.get(id);
        return t ? { label: t.name?.trim() || `T${i + 1}`, value: t.value } : null;
      })
      .filter((r): r is { label: string; value: number } => r !== null);

    // Colourise the current .vir frame into a thumbnail. A video has no CORS-safe per-frame image, but its
    // thermal frames are already in memory, so the moment can carry a rendered frame just like a recording's
    // (fixes blank Q&A chips / key-moment cards on video). Lazy: only the branches that keep a thumbnail
    // (qa / keyMoment / spanStart / reanchor) call it, not the span-end paths that return before this.
    const buildThumbnail = () => {
      const buf = thermalData[frameIndex];
      return buf ? renderThermalFrameThumbnail(buf) : '';
    };

    // Finalize a span: pair the current frame (the end) with the pending start marked earlier.
    if (purpose === 'spanEnd') {
      const start = store.pendingSpanStart;
      if (!start) return;
      if (frameIndex <= start.recordingIndex) {
        message.info('The end of a range must come after its start.');
        return;
      }
      store.addKeyMoment({ ...start, endRecordingIndex: frameIndex, endTSeconds: tSeconds });
      store.setPendingSpanStart(null);
      return;
    }

    // Re-anchor an existing moment's start to the current frame (keeps its caption / span end).
    if (purpose === 'reanchor') {
      if (target === undefined) return;
      const marked = store.keyMoments;
      const m = marked.find((k) => k.recordingIndex === target);
      if (!m) return;
      if (marked.some((k) => k.recordingIndex !== target && k.recordingIndex === frameIndex)) {
        message.info('There’s already a key moment on this frame.');
        return;
      }
      if (m.endRecordingIndex !== undefined && frameIndex >= m.endRecordingIndex) {
        message.info('Move the start before the end of the range.');
        return;
      }
      store.reanchorKeyMoment(target, { recordingIndex: frameIndex, tSeconds, thumbnail: buildThumbnail(), readings });
      return;
    }

    // Move a span's end to the current frame (start unchanged).
    if (purpose === 'reanchorEnd') {
      if (target === undefined) return;
      const m = store.keyMoments.find((k) => k.recordingIndex === target);
      if (!m) return;
      if (frameIndex <= m.recordingIndex) {
        message.info('The end of a range must come after its start.');
        return;
      }
      store.reanchorKeyMomentEnd(target, frameIndex, tSeconds);
      return;
    }

    // qa / keyMoment / spanStart all snapshot the current frame; check the destination's cap first.
    if (purpose === 'qa') {
      const attached = store.attachedMoments;
      if (attached.length >= 3 && !attached.some((m) => m.recordingIndex === frameIndex)) {
        message.info('You can attach up to 3 moments — remove one first.');
        return;
      }
    } else {
      const marked = store.keyMoments;
      if (marked.length >= MAX_KEY_MOMENTS && !marked.some((m) => m.recordingIndex === frameIndex)) {
        message.info(`You can mark up to ${MAX_KEY_MOMENTS} key moments — remove one first.`);
        return;
      }
    }
    const moment = { recordingIndex: frameIndex, tSeconds, thumbnail: buildThumbnail(), readings };
    if (purpose === 'qa') {
      store.addAttachedMoment(moment);
      // The plain render is on the chip now; the composite (frame + probes + notes) replaces it when the
      // capture lands, and is what the question carries to the model. Key moments keep the plain render:
      // theirs is rebuilt from the .vir on every reload, and an overlay would not survive that.
      captureMomentOverlay(frameIndex);
    } else if (purpose === 'spanStart') store.setPendingSpanStart(moment);
    else store.addKeyMoment(moment);
  };
  // Route the store bridges through refs so the mount-time subscription always runs the latest handler
  // (closing over the current frame / thermal data) without re-subscribing on every frame.
  const snapshotRef = useRef(snapshotCurrentMoment);
  snapshotRef.current = snapshotCurrentMoment;
  const seekToFrameRef = useRef(updateFrameIndexByPlot);
  seekToFrameRef.current = updateFrameIndexByPlot;

  // Publish an imperative controller for the Lab Assistant (mirrors ImagePlayer) so its tools — add
  // thermometer / seek / play-pause — work on VIDEO experiments too, not just recordings. Route through a
  // latest-ref so the once-registered controller always calls the current closures; clear it on unmount.
  const playerOpsRef = useRef({
    addThermometerAt,
    updateThermoemterByPosition,
    updateFrameIndexByPlot,
    thermalData,
    videoDuration,
  });
  playerOpsRef.current = {
    addThermometerAt,
    updateThermoemterByPosition,
    updateFrameIndexByPlot,
    thermalData,
    videoDuration,
  };
  useEffect(() => {
    const controller: PlayerController = {
      addThermometer: async (x, y, areaType) => {
        // addThermometerAt reads the current frame for the value, selects the new probe and returns its id
        // (thermalData is in-memory for a video, so this is synchronous). Apply the optional measuring area
        // on top. This path is only ever driven by the Lab Assistant, so the probe is marked AI-placed.
        const id = playerOpsRef.current.addThermometerAt(x, y, true);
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
      seekToTime: (seconds) => {
        const { thermalData, videoDuration, updateFrameIndexByPlot } = playerOpsRef.current;
        if (!thermalData || !videoDuration) return; // not loaded yet — nothing to seek
        const frames = thermalData.length;
        const idx = Math.max(0, Math.min(Math.round((seconds / videoDuration) * frames), frames - 1));
        spanEndFrameRef.current = null; // a single-frame seek cancels any span in progress
        setPlaying(false); // interface contract: a seek stops playback
        currFrameIndexRef.current = idx; // optimistic; onProgress confirms it shortly
        updateFrameIndexByPlot(idx);
      },
      setPlaying: (play) => setPlaying(play), // drives <ReactPlayer playing>; onPlay/onPause cascade to the store
      getPlayhead: () => {
        const { thermalData, videoDuration } = playerOpsRef.current;
        const frames = thermalData?.length ?? 0;
        const total = videoDuration ?? 0;
        const spf = frames > 0 && total > 0 ? total / frames : 0;
        const idx = currFrameIndexRef.current;
        return {
          playerIndex: idx,
          seconds: Number((idx * spf).toFixed(2)),
          lastFrameIndex: Math.max(0, frames - 1),
          totalSeconds: Number(total.toFixed(2)),
        };
      },
    };
    playerRegistry.controller = controller;
    return () => {
      if (playerRegistry.controller === controller) playerRegistry.controller = null;
    };
    // Registered once; the controller reads the latest closures through playerOpsRef (all stable refs/
    // setters, so the empty dep array needs no exhaustive-deps suppression).
  }, []);

  // Ask AI panel <- -> player bridges (mirrors ImagePlayer). keyframeSeek carries the .vir frame index
  // for a video (the Q&A panel passes it through unmapped); snapshotMomentRequest fires "+ Add moment".
  // The nonce on each request makes a repeat for the same target still fire.
  useEffect(() => {
    let prevSeek = useCommonStore.getState().keyframeSeek;
    let prevSnapshot = useCommonStore.getState().snapshotMomentRequest;
    let prevPlaySpan = useCommonStore.getState().playSpanRequest;
    let prevPause = useCommonStore.getState().pauseRequest;
    return useCommonStore.subscribe((state) => {
      if (state.keyframeSeek !== prevSeek) {
        prevSeek = state.keyframeSeek;
        if (prevSeek) {
          spanEndFrameRef.current = null; // a single-frame seek cancels any span in progress
          seekToFrameRef.current(prevSeek.playerIndex);
        }
      }
      if (state.playSpanRequest !== prevPlaySpan) {
        prevPlaySpan = state.playSpanRequest;
        if (prevPlaySpan) playSpanRef.current(prevPlaySpan.startPlayerIndex, prevPlaySpan.endPlayerIndex);
      }
      if (state.pauseRequest !== prevPause) {
        prevPause = state.pauseRequest;
        if (prevPause) {
          spanEndFrameRef.current = null;
          setPlaying(false);
        }
      }
      if (state.snapshotMomentRequest !== prevSnapshot) {
        prevSnapshot = state.snapshotMomentRequest;
        if (prevSnapshot) snapshotRef.current(prevSnapshot.purpose, prevSnapshot.target);
      }
    });
  }, []);

  // Close the right-click menu if the page scrolls under it: the analyzer now scrolls, and a menu left
  // open over a moved player reads as detached. (Mirrors ImagePlayer.)
  useEffect(() => {
    if (!menuOpen) return;
    const content = document.querySelector('.content');
    if (!content) return;
    const onScroll = () => setMenuOpen(false);
    content.addEventListener('scroll', onScroll, { passive: true });
    return () => content.removeEventListener('scroll', onScroll);
  }, [menuOpen]);

  // The live props the charts plot from — the same for the Charts tab's grid and for the charts laid over
  // the frame (PlayerChartOverlay); each chart is rendered by exactly one of the two.
  const chartProps = {
    expId: experiment.id,
    thermometersId,
    thermalData: lineplotData,
    currFrameIndex,
    updateFrame: updateFrameIndexByPlot,
    graphsOptions,
    buffer: thermalData?.[currFrameIndex],
    // The instant the per-frame charts are drawn from: the clip's frames spread evenly over its length.
    frameLabel:
      thermalData && thermalData.length > 0 && videoDuration
        ? frameInstantLabel(currFrameIndex, (i) => (i * videoDuration) / thermalData.length)
        : undefined,
  };

  return (
    <>
      <div className="chart-manager-wrapper">
        <WorkspacePanel experiment={experiment} sandboxDirty={sandboxDirty} chart={<ChartManager {...chartProps} />} />
      </div>

      <div className="video-player-wrapper">
        {thermalError && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              marginBottom: 8,
              background: '#fff3cd',
              color: '#664d03',
              border: '1px solid #ffe69c',
              borderRadius: 6,
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            {thermalError}
          </div>
        )}
        <Dropdown
          menu={{ items: contextMenuItems }}
          trigger={['contextMenu']}
          rootClassName="player-context-menu"
          open={menuOpen}
          onOpenChange={setMenuOpen}
        >
          <div
            className="video-player"
            ref={videoContainerRef}
            onContextMenu={onWrapperContextMenu}
            // --frame-aspect drives the desktop width cap (App.css: the media box keeps this ratio so a
            // landscape clip can't crowd out the workspace, and the overlays stay glued to the frame).
            // Mobile also needs a DEFINITE height: iOS Safari treats an aspect-ratio box as indefinite for
            // the percentage-height <video>, so it balloons and the native play button fills the screen —
            // a vw-derived height avoids that. The player width is (100vw - 16px) from .content's padding.
            style={
              {
                ...(videoAspect ? { '--frame-aspect': `${videoAspect}` } : {}),
                ...(isMobile && videoAspect ? { height: `calc((100vw - 16px) / ${videoAspect})` } : {}),
              } as CSSProperties
            }
          >
            {videoURL && (
              <ReactPlayer
                ref={playerRef}
                className={'react-player'}
                width={'100%'}
                height={'100%'}
                url={videoURL}
                controls
                playsinline
                // crossOrigin only once the bucket serves CORS — setting it before that makes the video
                // fail to load. Enables reading a video frame to canvas for palette detection.
                config={VIDEO_PIXEL_CORS_READY ? { file: { attributes: { crossOrigin: 'anonymous' } } } : undefined}
                playing={playing}
                // Tighter than the 1000ms default so span playback pauses near the end frame (the handler
                // seeks back onto it) and the overlay tracks playback closely.
                progressInterval={100}
                onPlay={() => {
                  setPlaying(true);
                  useCommonStore.getState().setPlayerPlaying(true);
                }}
                onPause={() => {
                  spanEndFrameRef.current = null; // a manual pause cancels an in-progress span
                  setPlaying(false);
                  useCommonStore.getState().setPlayerPlaying(false);
                }}
                onEnded={() => {
                  setPlaying(false);
                  useCommonStore.getState().setPlayerPlaying(false);
                }}
                onProgress={handlePlayerProgress}
                onReady={(reactPlayer) => {
                  setVideoDuration(reactPlayer.getDuration());
                  // Size the player box to the clip's real aspect ratio (these are often portrait).
                  const el = reactPlayer.getInternalPlayer() as HTMLVideoElement | undefined;
                  if (el?.videoWidth && el?.videoHeight) setVideoAspect(el.videoWidth / el.videoHeight);
                }}
              />
            )}
            {thermalData && (
              <div className="video-player-thermometers">
                <Thermometers
                  thermometersId={hiddenOnFrame?.includes('thermometers') ? NO_IDS : thermometersId}
                  onUpdate={updateThermoemterByPosition}
                  onAdd={addThermometerAt}
                  showDiff={showDiff}
                  refBuffer={thermalData?.[diffRefIndex]}
                  referenceId={timeReferenceId}
                  frame={{
                    expId: experiment.id,
                    buffer: thermalData?.[currFrameIndex],
                    thermalData: lineplotData,
                    currFrameIndex,
                  }}
                />
              </div>
            )}
            {thermalData && showDiff && (
              <DiffView
                buffer={thermalData[currFrameIndex]}
                refBuffer={thermalData[diffRefIndex]}
                refLabel={
                  videoDuration ? `${((diffRefIndex / thermalData.length) * videoDuration).toFixed(1)}s` : undefined
                }
                onSetReference={() => setDiffRefIndex(currFrameIndexRef.current)}
              />
            )}
            {/* Absolute-image overlays are suppressed while the Δ view owns the image (toolbar greys them). */}
            {thermalData && !showDiff && graphsOptions?.includes(ExperimentGraphOption.isotherm) && (
              <Isotherms buffer={thermalData[currFrameIndex]} expId={experiment.id} />
            )}
            {thermalData && !showDiff && scaleBarShown(graphsOptions) && (
              <ScaleBar buffer={thermalData[currFrameIndex]} paletteName={experiment.palette ?? detectedPalette} />
            )}
            {thermalData && (
              <Spotmeter
                containerRef={videoContainerRef}
                getBuffer={() => thermalData[currFrameIndex]}
                showDiff={showDiff}
                getRefBuffer={() => thermalData[diffRefIndex]}
              />
            )}
            <Annotations
              ref={annotationsRef}
              expId={experiment.id}
              ownerId={experiment.ownerId}
              visibility={experiment.visibility}
              pinned={isOwner ? undefined : experiment.presentation?.annotations}
              currentTime={
                thermalData && thermalData.length > 1
                  ? (currFrameIndex / (thermalData.length - 1)) * (videoDuration ?? 0)
                  : 0
              }
              duration={videoDuration ?? 0}
              onCountChange={setAnnotationCount}
              onCloseContextMenu={() => setMenuOpen(false)}
            />

            {/* Topmost so its hit-shapes win over the thermometer/annotation overlays (see imagePlayer).
                Rendered whenever a line exists (independent of the T(r) chart), like the recording player. */}
            {(hasProfileLines || profileLineDrawMode) && (
              <ProfileLineOverlay expId={experiment.id} buffer={thermalData?.[currFrameIndex]} />
            )}
            {/* The virtual sensors (sensors/sensorLayer.tsx), over the lines; always mounted, as in the
                recording player. */}
            <SensorLayer
              expId={experiment.id}
              buffer={thermalData?.[currFrameIndex]}
              thermalData={lineplotData}
              currFrameIndex={currFrameIndex}
              onAddThermometer={(overArea) => addThermometerAt(0.5, 0.5, false, overArea)}
              onCloseContextMenu={() => setMenuOpen(false)}
            />

            {/* Charts sent to the player, over everything else on the frame (it stops short of the native
                control strip — App.css). Starts under the scale bar whenever that is drawn. */}
            <PlayerChartOverlay
              {...chartProps}
              belowScaleBar={!!thermalData && !showDiff && scaleBarShown(graphsOptions)}
            />

            {/* The 3D surface in place: last, over the <video> and every overlay above, filling the box. The
                <video> keeps playing under it — its onProgress is still the page's clock — and the surface
                mirrors that playhead. A screenshot / thumbnail of the box captures the surface; the Ask AI
                moment capture leaves it out (SURFACE3D_INLINE_SELECTOR). */}
            <ThermalSurface3D
              open={surface3DInPlace}
              onClose={() => setSurface3DOpen(false)}
              frameCount={thermalData?.length ?? 0}
              loadFrame={async (i) => thermalData?.[i]}
              fps={thermalData && videoDuration ? thermalData.length / videoDuration : undefined}
              currentIndex={currFrameIndex}
              playing={playing}
              onSeek={updateFrameIndexByPlot}
              onTogglePlay={() => setPlaying((p) => !p)}
              liveSeek
              onSwap={() => setSurface3DView('window')}
            />
          </div>
        </Dropdown>

        <div className="tool-bar">
          <ToolBar
            expId={experiment.id}
            graphsOptions={graphsOptions}
            page={toolPage}
            availablePages={availablePages}
            onChangePage={goToPage}
            onAddThermometer={(overArea) => addThermometerAt(0.5, 0.5, false, overArea)}
            // A toggle, like the other overlay buttons: while a 3D view is up — in place OR the miniplayer —
            // the button is lit and clicking it closes that view instead of opening another.
            onShow3D={() => setSurface3DOpen((o) => !o)}
            surface3DOpen={surface3DOpen}
            surface3DInPlace={surface3DInPlace}
            // Owner edits persist to the source, so there's nothing local to reset — non-owners only.
            // Wait for authReady so the owner never flashes the button during auth hydration.
            onResetView={authReady && !isOwner ? onReset : undefined}
            onAddAnnotation={onAddAnnotation}
          />
        </div>
      </div>

      {/* The surface popped out to the miniplayer (the in-place presentation is inside the player box). */}
      <ThermalSurface3D
        floating
        open={surface3DOpen && surface3DView === 'window' && !!thermalData}
        onClose={() => setSurface3DOpen(false)}
        frameCount={thermalData?.length ?? 0}
        loadFrame={async (i) => thermalData?.[i]}
        fps={thermalData && videoDuration ? thermalData.length / videoDuration : undefined}
        currentIndex={currFrameIndex}
        playing={playing}
        onSeek={updateFrameIndexByPlot}
        onTogglePlay={() => setPlaying((p) => !p)}
        liveSeek
        onSwap={() => setSurface3DView('modal')}
      />
    </>
  );
};

export default VideoPlayer;
