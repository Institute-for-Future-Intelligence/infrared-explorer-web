import { useParams } from 'react-router-dom';
import { Modal } from 'antd';
import EmptyState from '../../components/emptyState';
import VideoPlayer from './videoPlayer/videoPlayer';
import ImagePlayer from './imagePlayer/imagePlayer';
import Spinner from '../../components/spinner';
import {
  Experiment,
  ExperimentDoc,
  ExperimentType,
  ShowcasePreset,
  TComment,
  Thermometer,
  Visibility,
} from '../../types';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { firebaseDatabase, firebaseStorage } from '../../services/firebase';
import useCommonStore from '../../stores/common';
import { getBlob, ref } from 'firebase/storage';
import { parsePresetThermometer } from '../../utils/showcaseReader';
import { settleThermometers } from '../../utils/sensorIdentity';
import { thermometersOfRetiredSensors, withoutRetiredSensors } from '../../utils/thermometerSpot';
import { chartSetupAsRead } from '../../utils/chartOptions';
import InfoSection from './infoSection/infoSection';
import Breadcrumbs from '../../components/breadcrumbs';
import BackToTop from '../../components/backToTop';
import Header from '../../layouts/header/header';
import { useIsMobile } from '../../hooks/useIsMobile';
import { adoptRetiredSensors, recordHistory } from '../../services/experiments';
import { recordView } from '../../services/stats';
import { isStaff } from '../../utils/staff';
import { EMBEDDED } from '../../utils/embedded';

const fakeThermometers: Thermometer[] = [];

const ExperimentAnalyzer = () => {
  const { expId } = useParams();

  const experiment = useCommonStore((state) => (expId ? state.experimentMap.get(expId) : undefined));
  const user = useCommonStore((state) => state.user);
  const isMobile = useIsMobile();
  const [notFound, setNotFound] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  // Bumped by the toolbar's Reset button; folded into the player's key so a reset remounts it (reloading
  // annotations from source and resetting each player's local view state — view mode, playhead, tool page).
  const [resetKey, setResetKey] = useState(0);
  // Whether the loaded experiment is the pinned opening view (a visitor's) rather than the working state
  // (the owner's) — see fetchExperiment and the sign-in effect below.
  const openedOnPinnedRef = useRef(false);

  /** comments live at experiments/{expId}/comments (same path for showcases and user clips) */
  const fetchComments = async (expId: string) => {
    const comments: TComment[] = [];
    const querySnapshot = await getDocs(collection(firebaseDatabase, `experiments/${expId}/comments`));
    querySnapshot.forEach((d) => {
      // id comes from the doc id; it is not stored in the document (rules whitelist excludes it).
      const comment = { ...d.data(), id: d.id } as TComment;
      useCommonStore.getState().setComment(comment.id, comment);
      comments.push(comment);
    });
    return comments;
  };

  /** recording-sourced: thermometers live in experiments/{expId}/thermometers */
  const fetchThermometers = async (expId: string, expOwnerId: string) => {
    // "Rules are not filters": an unfiltered list of a subcollection whose read rule depends on
    // per-doc data (visibility/ownerId) is rejected. Filter to match the rule (own docs, or public).
    const coll = collection(firebaseDatabase, `experiments/${expId}/thermometers`);
    const me = useCommonStore.getState().user?.id;
    const q =
      me && me === expOwnerId
        ? query(coll, where('ownerId', '==', me))
        : query(coll, where('visibility', 'in', [Visibility.Public, Visibility.Unlisted]));
    const querySnapshot = await getDocs(q);
    const thermometers: Thermometer[] = [];
    querySnapshot.forEach((d) => {
      thermometers.push(d.data() as Thermometer);
    });
    thermometers.push(...fakeThermometers);
    return storeThermometers(thermometers);
  };

  /**
   * Loaded thermometers into the store, each under a name. One saved without a name is named by its place
   * here, before the players see it (so it is part of what they take as the saved state, not an edit), and
   * keeps that label when another is deleted (utils/sensorIdentity). The owner's next save writes it.
   */
  const storeThermometers = (thermometers: Thermometer[]) => {
    const named = settleThermometers(thermometers);
    named.forEach((t) => useCommonStore.getState().setThermometer(t.id, t));
    return named.map((t) => t.id);
  };

  /**
   * A visitor's thermometers on an experiment with a pinned opening view: the placements the owner pinned
   * (ExperimentDoc.presentation), seeded straight into the store — the subcollection holds the owner's
   * working set, which is theirs. `value` is frame-dependent; the player reads it from its frame.
   */
  const seedPinnedThermometers = (thermometers: Omit<Thermometer, 'value'>[]) =>
    storeThermometers(thermometers.map((t) => ({ ...t, value: 0 })));

  /** video-sourced: thermometers come from the .wrk preset in Storage */
  const fetchPresetThermometers = async (expId: string, name: string) => {
    const presetBlob = await getBlob(ref(firebaseStorage, `videostore/${name}.wrk`));
    const preset = JSON.parse(await presetBlob.text()) as ShowcasePreset;
    const { thermometers } = parsePresetThermometer(expId, preset);
    return storeThermometers(thermometers);
  };

  /** fetch the merged experiment doc, hydrate with thermometer/comment ids, cache it */
  const fetchExperiment = async (expId: string) => {
    try {
      const docSnap = await getDoc(doc(firebaseDatabase, `experiments/${expId}`));
      if (!docSnap.exists()) {
        console.warn('cannot find experiment', expId);
        setNotFound(true);
        return;
      }
      const data = docSnap.data() as ExperimentDoc;
      const comments = await fetchComments(expId);
      // Everyone but the owner opens on the view the owner pinned with "Set as thumbnail", when there is
      // one (ExperimentDoc.presentation): its frame / surface / unit, charts and overlays, transects, sensors and
      // thermometers stand in for the owner's working state here, so every reader of the experiment —
      // the players, the charts, the saved-view hooks — sees the pinned view without knowing. The notes
      // are the one part read elsewhere (<Annotations>, off experiment.presentation). The owner opens on
      // their working state. Decided once auth has settled (the effect below waits for it), so the owner
      // on a fresh load is never served the visitor's view.
      const me = useCommonStore.getState().user?.id;
      const pinned = me !== data.ownerId ? data.presentation : undefined;
      openedOnPinnedRef.current = !!pinned;
      // Video defaults come from the .wrk preset; a clone saved with edited thermometers carries
      // them in the subcollection instead (flagged customThermometers). Recordings always use it.
      const loadedIds = pinned
        ? seedPinnedThermometers(pinned.thermometers ?? [])
        : data.sourceType === ExperimentType.Video
          ? data.customThermometers
            ? await fetchThermometers(expId, data.ownerId)
            : await fetchPresetThermometers(expId, data.name ?? '')
          : await fetchThermometers(expId, data.ownerId);

      // A list of sensors from before 2026-12-18 may hold a rate sensor or an area sensor: both are the
      // thermometer now, so each is opened as the thermometer it is (utils/thermometerSpot.ts) and the
      // list goes on without it. For the owner that is written at once — the thermometers and the list
      // together — so the recording holds each once; anyone else only sees it so.
      const rawSensors: unknown = pinned?.sensors ?? data.sensors;
      const loaded = loadedIds
        .map((id) => useCommonStore.getState().thermometerMap.get(id))
        .filter((t): t is Thermometer => !!t);
      const adopted = thermometersOfRetiredSensors(rawSensors, loaded);
      adopted.forEach((t) => useCommonStore.getState().setThermometer(t.id, t));
      const thermometersId = [...loadedIds, ...adopted.map((t) => t.id)];
      const owner = useCommonStore.getState().user;
      if (adopted.length && !pinned && owner && owner.id === data.ownerId) {
        // (A video's thermometers are its preset's until its document says they are its own: all of them
        // are written then, the preset's with the new ones.)
        const fromPreset = data.sourceType === ExperimentType.Video && !data.customThermometers;
        await adoptRetiredSensors(
          expId,
          owner,
          fromPreset ? [...loaded, ...adopted] : adopted,
          data.sensors,
          data.visibility,
          fromPreset,
        ).catch((e) => console.error('failed to save the thermometers that were sensors', e));
      }

      const opened: Experiment = {
        ...(data as unknown as Experiment),
        ...(pinned
          ? {
              graphsOptions: pinned.graphsOptions ?? [],
              chartSettings: pinned.chartSettings,
              profileLines: pinned.profileLines ?? [],
              // (A view pinned before the sensors were part of it shows the experiment's own, as it did.)
              ...(pinned.sensors ? { sensors: pinned.sensors } : {}),
              savedView: { frame: pinned.frame, surface3d: pinned.surface3d, unit: pinned.unit },
            }
          : {}),
        // (Without the sensors that were opened as thermometers, above.)
        ...(adopted.length ? { sensors: withoutRetiredSensors(rawSensors) as Experiment['sensors'] } : {}),
        id: expId,
        segments: data.segments ?? [],
        thermometersId,
        commentsId: comments.map((c) => c.id),
      };
      // (A recording that kept the Sensor log as a chart opens with T(t) on: the sensors' rows are part of
      // it now — utils/chartOptions.)
      useCommonStore.getState().setExperiment(expId, {
        ...opened,
        ...chartSetupAsRead(opened, data.sourceType === ExperimentType.Photos),
      });
    } catch (e) {
      // A private experiment read by a non-owner is rejected by the Firestore rules
      // (code 'permission-denied'): show a sign-in hint rather than let the rejection go
      // uncaught and the page hang on the spinner. Anything else is a genuine load failure.
      if ((e as { code?: string })?.code === 'permission-denied') {
        setAccessDenied(true);
      } else {
        console.error('failed to load experiment', expId, e);
        setNotFound(true);
      }
    }
  };

  // Always refetch on navigation so edits / new comments / rating changes show on revisit
  // (rather than serving a stale cached experiment). Not before the session has resolved: who is opening
  // decides what is loaded (the owner's working state or the pinned opening view, see fetchExperiment),
  // and `user` is null until auth hydrates — the owner would be served the visitor's view on a fresh load.
  const authReady = useCommonStore((state) => state.authReady);
  useEffect(() => {
    if (!expId || !authReady) return;
    setNotFound(false);
    setAccessDenied(false);
    fetchExperiment(expId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expId, authReady]);

  // The owner signing in on their own experiment, opened signed-out: the page holds the pinned opening
  // view, and from here on their edits would be auto-saved — the pinned placements and charts over the
  // working state. Reload as the owner (the working state) and remount the player, as Reset does. A
  // visitor signing in keeps their sandbox (the "Save as" flow signs in and then saves it), so this is the
  // one identity change that reloads.
  useEffect(() => {
    if (!expId || !experiment || !user || !openedOnPinnedRef.current || user.id !== experiment.ownerId) return;
    useCommonStore.getState().setStore((s) => {
      s.analyzerAnnotations.delete(expId);
    });
    fetchExperiment(expId).then(() => setResetKey((k) => k + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, experiment?.id]);

  // Every recording opens on real time: the control bar's clock (and the T(t) axis that counts in it) goes
  // back to it whenever another recording is opened, whatever the last one was turned to. Before paint,
  // so the bar never shows the last recording's clock first.
  useLayoutEffect(() => {
    useCommonStore.getState().setTransportClock('recording');
  }, [expId]);

  // Clear per-clip thermometer/comment caches when leaving the analyzer.
  useEffect(() => {
    return () => useCommonStore.getState().clearAnalysisCaches();
  }, []);

  // Record the view into the user's history (deduped by expId) for the Recent page.
  useEffect(() => {
    if (experiment && user) {
      recordHistory(user, experiment).catch((e) => console.error('failed to record history', e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experiment?.id, user?.id]);

  // Bump the experiment's view count. Separate from recordHistory: anonymous visitors count
  // too. The server re-checks everything, but skip the call for the cases the client already
  // knows won't count (own clip / staff viewer / not public-or-unlisted) — those are the most
  // common analyzer loads, and each skipped call saves a function invocation + a Firestore read.
  // Nor does an embedded window count: it loads with every reading of the article around it, whether
  // or not the reader looks at the recording.
  useEffect(() => {
    if (!experiment?.id || EMBEDDED) return;
    const isOwner = !!user && experiment.ownerId === user.id;
    const countable = experiment.visibility === Visibility.Public || experiment.visibility === Visibility.Unlisted;
    if (!isOwner && !isStaff(user) && countable) recordView(experiment.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experiment?.id]);

  // Toolbar "Reset" (non-owner only): the analyzer is a local sandbox — a viewer's thermometer /
  // annotation placements, isotherm & chart toggles and view changes live only on this page and are
  // never written back. Reset discards them by reloading the experiment from source (re-seeds the
  // author's thermometers and resets graphsOptions) and remounting the player via a bumped key (which
  // reloads annotations from source and resets each player's local view state). Confirm first: it
  // throws away hand-placed thermometers and notes the viewer may not want to lose.
  const resetAnalysis = () => {
    if (!expId) return;
    Modal.confirm({
      title: 'Reset all your changes?',
      content:
        'This discards the thermometers, annotations and view changes you made here and restores the original recording. It never affects the owner’s copy.',
      okText: 'Reset',
      okButtonProps: { danger: true },
      onOk: async () => {
        const store = useCommonStore.getState();
        store.clearFrameSelection(); // so a post-reset Delete has no stale target
        store.setMaximizedChart(null); // transient "look closer" view — drop it so reset opens the normal layout
        // Drop the two per-experiment store slices that fetchExperiment doesn't re-derive and that are
        // otherwise cleared only on LEAVING the analyzer (clearAnalysisCaches): the viewer's mirrored
        // annotation edits and any attached Q&A frames. Leaving analyzerAnnotations behind would let the
        // remounted persistence hook baseline the stale edited notes, then falsely re-raise the "unsaved
        // changes" banner the moment <Annotations> reloads the source notes; leaving attachedMoments would
        // keep stale moment chips in the Ask AI composer.
        store.setStore((s) => {
          s.analyzerAnnotations.delete(expId);
        });
        store.clearAttachedMoments();
        await fetchExperiment(expId);
        setResetKey((k) => k + 1);
      },
    });
  };

  const showPlayer = () => {
    if (!experiment) return;
    // Key on the experiment id so navigating between experiments remounts the player instead of
    // reusing the instance. Reuse would keep init() from re-running (it's keyed on recordingId,
    // which two clips of the same recording share) so the new thermometers stay at value 0, and
    // would carry over the previous clip's player-index-keyed frame caches (wrong frames per clip).
    // resetKey is folded in so the toolbar's Reset also forces a fresh remount (see resetAnalysis).
    const playerKey = `${experiment.id}:${resetKey}`;
    return experiment.sourceType === ExperimentType.Video ? (
      <VideoPlayer key={playerKey} experiment={experiment} onReset={resetAnalysis} />
    ) : (
      <ImagePlayer key={playerKey} experiment={experiment} onReset={resetAnalysis} />
    );
  };

  if (accessDenied) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
        <EmptyState
          title="This recording isn't available"
          hint="It is private, or it has been deleted. If it is yours, sign in with the account that owns it."
          action={{ label: 'Back to Home', to: '/' }}
        />
      </div>
    );
  }
  if (notFound) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100%' }}>
        <EmptyState
          title="Recording not found"
          hint="It may have been deleted, or the link may be wrong."
          action={{ label: 'Back to Home', to: '/' }}
        />
      </div>
    );
  }
  if (!experiment) {
    // On desktop the header already sits where the loaded page puts it (see below), so it doesn't jump
    // out to full width and back each time an experiment loads.
    return isMobile || EMBEDDED ? (
      <Spinner tip="Loading recording…" />
    ) : (
      <div className="experiment-analyzer">
        <div className="analyzer-top">
          <Header inPage />
          <div className="analyzer-loading">
            <Spinner tip="Loading recording…" />
          </div>
        </div>
      </div>
    );
  }

  // Vertical layout: the player + workspace fill the first screen (analyzer-top). The workspace carries
  // the experiment's identity (title / subject / rating-share) as a fixed header plus the Info / Charts /
  // Ask AI / AI Report tabs, so the title and description are visible without scrolling. Only the comments
  // and related list ride the page scroll below the fold. The page scrolls inside `.content`. On desktop
  // the site header comes down into the page, with a breadcrumb line under it, over the player, so the
  // workspace card runs the full window height beside them; phones keep the full-width header above the
  // stacked page. An embedded window (utils/embedded.ts) is the first screen alone: the player and the
  // workspace, with no header, no breadcrumbs and nothing below the fold.
  if (EMBEDDED) {
    return (
      <div className="experiment-analyzer">
        <div className="analyzer-top">{showPlayer()}</div>
      </div>
    );
  }
  return (
    <div className="experiment-analyzer">
      <div className="analyzer-top">
        {!isMobile && <Header inPage />}
        {!isMobile && (
          <Breadcrumbs className="analyzer-crumbs" ownerId={experiment.ownerId} author={experiment.author} />
        )}
        {showPlayer()}
      </div>
      <div className="analyzer-below-fold">
        <InfoSection experiment={experiment} />
      </div>
      <BackToTop />
    </div>
  );
};

export default ExperimentAnalyzer;
