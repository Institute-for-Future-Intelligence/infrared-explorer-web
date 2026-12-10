import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Modal, Progress, Spin, Typography } from 'antd';
import { Download, X } from 'lucide-react';
import type { ViewMode } from '../../../types';
import { downloadURL } from '../../../utils/exporters';
import { formatDuration } from '../../../utils/helpers';
import {
  VIDEO_VIEWS,
  VideoExportCancelledError,
  megabytesText,
  videoFileName,
  videoOutcomeText,
} from '../../../utils/videoExport';
import type { VideoExportOutcome } from '../../../utils/videoExport';

/*
 * EXPORT VIDEO — the capture app's Save as ▸ Video (its PlaybackSaveAsDialog; docs/DECISIONS.md, "Save
 * as ▸ Video: the views are ticks, and Blended is made"), in the recording's ⋮ menu here. It is called
 * an export on the website: "Save as…", the row above it, is the copy kept on the site, and this is a
 * file that leaves it (2026-12-09).
 *
 * One thing here the app does not have: "Include overlays" draws what is on the player into the video —
 * thermometers with their readings, lines, notes, the scale bar, charts laid over the player — by having
 * the player step through the recording and capturing its box at every frame. Slower (a few times the
 * clean video's time at worst, since 2026-12-09; it had been ten times), a larger file (the text and lines
 * get the whole bitrate), and the size of the box on screen.
 *
 * The views are ticks, in the app's order — Blended, Infrared, Visible — and it opens with the one on
 * screen ticked; Export is dimmed with none. Each ticked view becomes a file of its own, made one after
 * another and downloaded as it is finished; while they are made each has a progress bar of its own (the
 * app's one bar under "Video 2 of 3" said nothing of how far the whole export was: 2026-12-09). Cancel
 * stops the one being made and keeps the ones already saved. The making itself is the player's
 * (`exportView`: utils/videoExport over the pictures the player shows); this is only the asking, the
 * progress and the files.
 *
 * At the end each file's name PLAYS it — in a new tab, the browser's own player (a page cannot open the
 * file that was downloaded in the system's) — and does not download it a second time (2026-12-09). The
 * small arrow after its size downloads it again, for a browser that held the automatic download back
 * (Chrome asks before a site's second one).
 *
 * A video the player still holds from an earlier export (nothing its pictures come of has changed) was
 * downloaded then, and exporting it again does not download it a second time (2026-12-09): it is listed
 * at once, to be played, with the arrow for whoever does want the file again. Its tick says so beforehand
 * ("15 MB · downloaded").
 */

/*
 * ONE OF SEVERAL CAN BE CANCELLED (2026-12-09): while the videos are made, the × on a view's row drops
 * that one alone — the one being made is stopped and the next begins, one still waiting is passed over —
 * and the others go on. The Cancel under them stops everything that is left, as before.
 */

/** The videos handed to the browser as downloads, while this page lasts (the player hands the same Blob back). */
const downloadedVideos = new WeakSet<Blob>();

interface SavedVideo {
  mode: ViewMode;
  name: string;
  url: string;
  bytes: number;
  /** Downloaded at an earlier export, and not again at this one. */
  before: boolean;
}

interface Running {
  /** The videos of this export, in the order they are made. */
  queue: { mode: ViewMode; label: string }[];
  /** Which of them is being made, from 0: the ones before it are done, the ones after it wait. */
  at: number;
  /** How far the one being made is. */
  percent: number;
}

interface Props {
  /** The views this recording has. */
  views: ViewMode[];
  /** The view on screen: the one ticked to begin with. */
  shown: ViewMode;
  /** The recording's title, for the files' names. */
  title: string | null | undefined;
  frameCount: number;
  /** How long the video plays, in seconds. */
  seconds: number;
  /** Make the video of one view (the player's). Rejects with VideoExportCancelledError when `signal` aborts. */
  exportView: (
    mode: ViewMode,
    options: { overlays: boolean; onProgress: (done: number, total: number) => void; signal: AbortSignal },
  ) => Promise<Blob>;
  /**
   * How large the video of one view is: its size where the player still holds it from an earlier export,
   * else what it is likely or at most expected to weigh. Rejects where that cannot be told (no picture).
   */
  sizeOf: (mode: ViewMode, overlays: boolean) => Promise<VideoSize>;
  onClose: () => void;
}

export interface VideoSize {
  bytes: number;
  /**
   * What `bytes` is. `made`: the size of the video, already made and downloaded (an earlier export of the
   * same thing). `about`: what it is likely to weigh, going by the videos made of the other views.
   * `ceiling`: the most it is expected to weigh, nothing having been made to go by.
   */
  kind: 'made' | 'about' | 'ceiling';
}

const sizeText = ({ bytes, kind }: VideoSize): string =>
  kind === 'made'
    ? `${megabytesText(bytes)} · downloaded`
    : `${kind === 'about' ? 'about' : 'up to'} ${megabytesText(bytes)}`;

/** Mounted while it is open (the player mounts it on the menu's "Export video…"), so it always opens fresh. */
const SaveVideoDialog = ({ views, shown, title, frameCount, seconds, exportView, sizeOf, onClose }: Props) => {
  const offered = VIDEO_VIEWS.filter((v) => views.includes(v.mode));
  const [ticked, setTicked] = useState<ViewMode[]>(() => (views.includes(shown) ? [shown] : views.slice(0, 1)));
  const [overlays, setOverlays] = useState(false);
  const [running, setRunning] = useState<Running | null>(null);
  const [saved, setSaved] = useState<SavedVideo[]>([]);
  const [outcome, setOutcome] = useState<VideoExportOutcome | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // The views dropped one by one from the export going on (the row's ×), and the one being made.
  const [dropped, setDropped] = useState<ViewMode[]>([]);
  const droppedRef = useRef<ViewMode[]>([]);
  const makingRef = useRef<{ mode: ViewMode; controller: AbortController } | null>(null);
  const dropOne = (mode: ViewMode) => {
    if (droppedRef.current.includes(mode)) return;
    droppedRef.current = [...droppedRef.current, mode];
    setDropped(droppedRef.current);
    if (makingRef.current?.mode === mode) makingRef.current.controller.abort();
  };
  const savedRef = useRef<SavedVideo[]>([]);
  const aliveRef = useRef(true);

  // Closed (or the player gone) mid-export: the video being made is dropped. The files' object URLs are
  // let go a minute later — a download the browser is still asking about reads from them. Not one that
  // was opened to be played: the tab playing it reads from it for as long as it is watched (a seek is a
  // new request), so it lasts until this page goes.
  const playedRef = useRef(new Set<string>());
  const letGo = (videos: SavedVideo[], afterMs: number) => {
    const urls = videos.map((video) => video.url).filter((url) => !playedRef.current.has(url));
    if (afterMs === 0) urls.forEach((url) => URL.revokeObjectURL(url));
    else setTimeout(() => urls.forEach((url) => URL.revokeObjectURL(url)), afterMs);
  };
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
      letGo(savedRef.current, 60_000);
    };
  }, []);

  // Each view's size beside its tick, asked for whenever the ticks are on screen (at first, and again on
  // Back: a video just made is then held, and its size is known). While one is being read — its first
  // picture is fetched for it — a spinner stands in its place (2026-12-09); one that cannot be told (null)
  // is left blank.
  const [sizes, setSizes] = useState<Partial<Record<ViewMode, VideoSize | null>>>({});
  const picking = !running && !outcome;
  useEffect(() => {
    if (!picking) return;
    let current = true;
    setSizes({});
    for (const mode of views) {
      sizeOf(mode, overlays)
        .then((size) => {
          if (current) setSizes((was) => ({ ...was, [mode]: size }));
        })
        .catch(() => {
          if (current) setSizes((was) => ({ ...was, [mode]: null }));
        });
    }
    return () => {
      current = false;
    };
    // (`views` and `sizeOf` are the player's, made anew at each of its renders.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking, overlays]);

  const toggle = (mode: ViewMode, on: boolean) =>
    setTicked((was) => (on ? [...was.filter((m) => m !== mode), mode] : was.filter((m) => m !== mode)));

  const save = async () => {
    const queue = offered.filter((v) => ticked.includes(v.mode));
    if (queue.length === 0 || running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    // (A second go after Back: the first one's files are let go.)
    letGo(savedRef.current, 0);
    savedRef.current = [];
    setSaved([]);
    droppedRef.current = [];
    setDropped([]);
    setOutcome(null);
    let end: VideoExportOutcome = { kind: 'saved', total: queue.length };
    for (let k = 0; k < queue.length; k++) {
      const { mode, label } = queue[k];
      // (Dropped while it waited.)
      if (droppedRef.current.includes(mode)) continue;
      const step = { queue, at: k };
      setRunning({ ...step, percent: 0 });
      let lastPercent = 0;
      // This video's own stop: its × — and the Cancel of them all.
      const one = new AbortController();
      const stopOne = () => one.abort();
      controller.signal.addEventListener('abort', stopOne);
      makingRef.current = { mode, controller: one };
      let over = false;
      try {
        const blob = await exportView(mode, {
          overlays,
          signal: one.signal,
          onProgress: (done, total) => {
            const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
            if (percent === lastPercent || !aliveRef.current || one.signal.aborted) return;
            lastPercent = percent;
            setRunning({ ...step, percent });
          },
        });
        if (!aliveRef.current) return;
        const video: SavedVideo = {
          mode,
          name: videoFileName(title, label, overlays),
          url: URL.createObjectURL(blob),
          bytes: blob.size,
          before: downloadedVideos.has(blob),
        };
        savedRef.current = [...savedRef.current, video];
        setSaved(savedRef.current);
        if (!video.before) {
          downloadURL(video.name, video.url);
          downloadedVideos.add(blob);
        }
      } catch (e) {
        if (!aliveRef.current) return;
        if (controller.signal.aborted) {
          end = { kind: 'cancelled', total: queue.length };
          over = true;
        } else if (!(e instanceof VideoExportCancelledError || one.signal.aborted)) {
          console.error('failed to export video', e);
          end = { kind: 'failed', total: queue.length, error: e instanceof Error ? e.message : undefined };
          over = true;
        }
        // (Else this one alone was dropped: on to the next.)
      } finally {
        controller.signal.removeEventListener('abort', stopOne);
        makingRef.current = null;
      }
      if (over) break;
    }
    // (Every one of them dropped one by one: the export was cancelled, all the same.)
    if (end.kind === 'saved' && savedRef.current.length === 0) end = { kind: 'cancelled', total: queue.length };
    abortRef.current = null;
    setRunning(null);
    setOutcome(end);
  };

  const isSaved = (mode: ViewMode) => saved.some((video) => video.mode === mode);
  // (A video that was finished just as its × was pressed is saved, not dropped.)
  const isDropped = (mode: ViewMode) => dropped.includes(mode) && !isSaved(mode);
  const left = running ? running.queue.filter(({ mode }) => !isSaved(mode) && !isDropped(mode)).length : 0;
  const footer = running ? (
    <Button onClick={() => abortRef.current?.abort()}>{left > 1 ? 'Cancel all' : 'Cancel'}</Button>
  ) : outcome ? (
    <>
      {/* (Back to the ticks, for the ones that were not made.) */}
      {(outcome.kind !== 'saved' || dropped.some(isDropped)) && <Button onClick={() => setOutcome(null)}>Back</Button>}
      <Button type="primary" onClick={onClose}>
        Done
      </Button>
    </>
  ) : (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button type="primary" disabled={ticked.length === 0} onClick={() => void save()}>
        Export
      </Button>
    </>
  );

  return (
    <Modal
      open
      title="Export video"
      width={420}
      centered
      footer={footer}
      onCancel={onClose}
      // While a video is being made the only way out is its Cancel.
      closable={!running}
      maskClosable={!running}
      keyboard={!running}
    >
      {!running && !outcome && (
        <>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
            The whole recording as an .mp4, one for each view ticked: the picture as the player shows it.
          </Typography.Paragraph>
          <div style={{ display: 'flex', flexDirection: 'column', rowGap: 8 }}>
            {offered.map(({ mode, label }) => {
              const size = sizes[mode];
              return (
                <div key={mode} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                  <Checkbox checked={ticked.includes(mode)} onChange={(e) => toggle(mode, e.target.checked)}>
                    {label}
                  </Checkbox>
                  {size === undefined ? (
                    <span role="status" aria-label="Reading the size" style={{ alignSelf: 'center', display: 'flex' }}>
                      <Spin size="small" />
                    </span>
                  ) : (
                    size &&
                    size.bytes > 0 && (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {sizeText(size)}
                      </Typography.Text>
                    )
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ borderTop: '1px solid rgba(128, 128, 128, 0.25)', margin: '12px 0', paddingTop: 12 }}>
            <Checkbox checked={overlays} onChange={(e) => setOverlays(e.target.checked)}>
              Include overlays
            </Checkbox>
            <Typography.Paragraph type="secondary" style={{ margin: '4px 0 0 24px', fontSize: 12 }}>
              {overlays
                ? 'Thermometers, lines, notes, the scale bar and charts on the player are drawn into the video, as they show now. Slower, and a larger file: the player steps through every frame — keep this tab in front.'
                : 'Off: the picture alone, without thermometers, notes and charts.'}
            </Typography.Paragraph>
          </div>
          <Typography.Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }}>
            {frameCount} frames · {formatDuration(seconds)}
          </Typography.Paragraph>
        </>
      )}
      {running && (
        <div style={{ display: 'flex', flexDirection: 'column', rowGap: 10 }}>
          {running.queue.map(({ mode, label }, k) => {
            const file = saved.find((video) => video.mode === mode);
            const done = !!file;
            const gone = !done && isDropped(mode);
            const now = !done && !gone && k === running.at;
            return (
              <div key={mode}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 24 }}>
                  <Typography.Text strong={now} type={done || now ? undefined : 'secondary'}>
                    {label}
                  </Typography.Text>
                  {file ? (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {megabytesText(file.bytes)}
                    </Typography.Text>
                  ) : gone ? (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      Cancelled
                    </Typography.Text>
                  ) : (
                    // (With one video there is nothing to tell apart: the Cancel below is its own.)
                    running.queue.length > 1 && (
                      <Button
                        type="text"
                        size="small"
                        icon={<X size={14} />}
                        title="Cancel this video"
                        aria-label={`Cancel ${label}`}
                        onClick={() => dropOne(mode)}
                      />
                    )
                  )}
                </div>
                <Progress
                  percent={done ? 100 : now ? running.percent : 0}
                  status={done ? 'success' : now ? 'active' : 'normal'}
                  format={gone ? () => '—' : undefined}
                />
              </div>
            );
          })}
        </div>
      )}
      {outcome && (
        <Typography.Paragraph strong={outcome.kind === 'saved'} style={{ marginBottom: saved.length > 0 ? 12 : 0 }}>
          {videoOutcomeText(outcome, saved.length, saved.filter((video) => video.before).length)}
        </Typography.Paragraph>
      )}
      {outcome && saved.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', rowGap: 4 }}>
          {saved.map((video) => (
            <div key={video.mode} style={{ display: 'flex', alignItems: 'baseline', columnGap: 8 }}>
              {/* The file was downloaded as it was finished (or at an earlier export): its name plays it. */}
              <a
                href={video.url}
                target="_blank"
                rel="noreferrer"
                title="Play in a new tab"
                onClick={() => playedRef.current.add(video.url)}
                style={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {video.name}
              </a>
              <Typography.Text type="secondary" style={{ flex: 'none', fontSize: 12 }}>
                {megabytesText(video.bytes)}
                {/* (Said per file only where the sentence above cannot: some of them are new.) */}
                {video.before && saved.some((other) => !other.before) && ' · already downloaded'}
              </Typography.Text>
              <a
                href={video.url}
                download={video.name}
                title="Download again"
                aria-label={`Download ${video.name} again`}
                style={{ flex: 'none', alignSelf: 'center', display: 'inline-flex', color: 'inherit', opacity: 0.55 }}
              >
                <Download size={14} />
              </a>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
};

export default SaveVideoDialog;
