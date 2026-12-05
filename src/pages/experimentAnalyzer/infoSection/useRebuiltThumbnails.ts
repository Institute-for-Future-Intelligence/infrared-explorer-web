import { useEffect, useState } from 'react';
import { Experiment, ExperimentType } from '../../../types';
import useCommonStore from '../../../stores/common';
import { experimentAdjusts, frameAdjust } from '../../../pictureAdjust/doc';
import { fetchRecordingFrameDataUrl, paintedInfraredOf } from '../../../utils/recordingFrame';
import { renderThermalFrameThumbnail } from '../../../utils/thermalThumbnail';
import { uprightDataUrl } from '../../../utils/uprightPicture';
import { cleanRotation } from '../../../measure/core/pictureRotation';

/**
 * Rebuild thumbnails for persisted moments that hydrate with only a frame index (no image) — the Q&A
 * history turns and the key-moment timeline. Returns a map keyed by recordingIndex; '' means the rebuild
 * was tried and failed, so the caller keeps its flat pill. A moment that already carries its own `thumbnail`
 * is skipped (the caller prefers `m.thumbnail || thumbs[m.recordingIndex]`).
 *
 *  - Recordings fetch the server-rendered data_N.png through the Storage SDK (CORS-safe); a camera-timed
 *    recording has none, and its frame is painted from data_N.dat instead (utils/recordingFrame). Where
 *    the Infrared view was processed in the capture app, the thumbnail is too: it is the frame as the
 *    player shows it — and where the capture is filed turned (`rotation`, a photo set's `photoRotations`),
 *    it is stood upright, as the player's frame box stands it.
 *  - Videos have no per-frame image, but their .vir thermal frames are already in the player's showcase
 *    cache, so the frame is colourised (renderThermalFrameThumbnail) instead of fetched.
 *
 * Resets when experiment.id changes — frame indices are per-clip and another clip reuses them. Shared by
 * KeyMoments and the Q&A panel so both rebuild identically (this is the single source of the logic).
 */
export function useRebuiltThumbnails(
  moments: { recordingIndex: number; thumbnail?: string }[],
  experiment: Experiment,
): Record<number, string> {
  const isVideo = experiment.sourceType === ExperimentType.Video;
  const recordingId = experiment.recordingId;
  const videoThermal = useCommonStore((s) => (isVideo ? s.showcaseThermalCache.get(experiment.id) : undefined));
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  // A navigation to another experiment must not carry this one's thumbnails over (keyed by frame index,
  // which another clip reuses).
  // …nor may a thumbnail outlive the way up it was made for (the Process panel's Rotate, saved).
  const turnKey =
    experiment.sourceType === ExperimentType.Photos
      ? (experiment.photoRotations ?? []).join(',')
      : String(cleanRotation(experiment.rotation));
  useEffect(() => {
    setThumbs({});
  }, [experiment.id, turnKey]);

  // Recordings: fetch the server-rendered data_N.png for each moment still missing a thumbnail.
  const needRec =
    isVideo || !recordingId
      ? []
      : moments.filter((m) => !m.thumbnail && thumbs[m.recordingIndex] === undefined).map((m) => m.recordingIndex);
  const needRecKey = needRec.join(',');
  useEffect(() => {
    if (!recordingId || needRec.length === 0) return;
    let cancelled = false;
    // (A photo set's frame k is capture slot k-1; a recording's views are processed whole.)
    const isPhotoSet = experiment.sourceType === ExperimentType.Photos;
    const adjusts = experimentAdjusts(experiment, isPhotoSet ? Math.max(1, Math.floor(experiment.photoCount ?? 1)) : 0);
    needRec.forEach((ri) => {
      fetchRecordingFrameDataUrl(
        recordingId,
        ri,
        'ir',
        paintedInfraredOf(experiment),
        frameAdjust(adjusts, 'ir', ri - 1),
      )
        .then((url) =>
          uprightDataUrl(
            url,
            isPhotoSet ? cleanRotation(experiment.photoRotations?.[ri - 1]) : cleanRotation(experiment.rotation),
          ),
        )
        .then((url) => !cancelled && setThumbs((t) => ({ ...t, [ri]: url })))
        .catch(() => !cancelled && setThumbs((t) => ({ ...t, [ri]: '' })));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needRecKey, recordingId, turnKey]);

  // Videos: colourise each moment's .vir frame once the thermal data has loaded into the player's cache.
  // Synchronous (a 120×160 canvas), so no cancellation needed; a frame index out of range is skipped.
  const needVid =
    isVideo && videoThermal
      ? moments
          .filter((m) => !m.thumbnail && thumbs[m.recordingIndex] === undefined && !!videoThermal[m.recordingIndex])
          .map((m) => m.recordingIndex)
      : [];
  const needVidKey = needVid.join(',');
  useEffect(() => {
    if (!videoThermal || needVid.length === 0) return;
    const rendered: Record<number, string> = {};
    needVid.forEach((ri) => {
      rendered[ri] = renderThermalFrameThumbnail(videoThermal[ri]);
    });
    setThumbs((t) => ({ ...t, ...rendered }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needVidKey, videoThermal]);

  return thumbs;
}
