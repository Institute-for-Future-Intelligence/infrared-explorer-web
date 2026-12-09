import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VIDEO_MAX_EDGE,
  VIDEO_VIEWS,
  frameTimeline,
  megabytesText,
  videoBytesAbout,
  videoBitrate,
  videoBytesCeiling,
  videoCaptureScale,
  videoFileName,
  videoOutcomeText,
  videoSize,
} from './videoExport';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

describe('frameTimeline', () => {
  it('holds each frame of a grid take for one step, the last one too', () => {
    const t = frameTimeline(4, (i) => i / 5);
    assert.equal(t.timestamps.length, 4);
    [0, 0.2, 0.4, 0.6].forEach((v, i) => near(t.timestamps[i], v));
    t.durations.forEach((d) => near(d, 0.2));
    near(t.duration, 0.8);
  });

  it('starts at zero whatever the clock’s origin', () => {
    const t = frameTimeline(3, (i) => 100 + i * 0.5);
    [0, 0.5, 1].forEach((v, i) => near(t.timestamps[i], v));
    near(t.duration, 1.5);
  });

  it('keeps an unevenly spaced take’s own times, and gives the last frame the median span', () => {
    const times = [0, 0.1, 0.25, 5.25, 5.35];
    const t = frameTimeline(times.length, (i) => times[i]);
    times.forEach((v, i) => near(t.timestamps[i], v));
    [0.1, 0.15, 5, 0.1].forEach((v, i) => near(t.durations[i], v));
    // The spans are 0.1, 0.1, 0.15, 5: the long pause is not what the last frame is held for.
    near(t.durations[4], 0.15);
    near(t.duration, 5.5);
  });

  it('never lets a time stand still or go back', () => {
    const times = [0, 1, 1, 0.5, 2];
    const t = frameTimeline(times.length, (i) => times[i]);
    for (let i = 1; i < t.timestamps.length; i++) assert.ok(t.timestamps[i] > t.timestamps[i - 1]);
    t.durations.forEach((d) => assert.ok(d > 0));
  });

  it('gives a single frame the fallback length', () => {
    const t = frameTimeline(1, () => 7, 0.2);
    assert.deepEqual(t.timestamps, [0]);
    assert.deepEqual(t.durations, [0.2]);
    near(t.duration, 0.2);
  });

  it('is empty for no frames', () => {
    assert.deepEqual(
      frameTimeline(0, () => 0),
      { timestamps: [], durations: [], duration: 0 },
    );
  });

  it('ends each frame where the next begins', () => {
    const t = frameTimeline(50, (i) => Math.sqrt(i) * 3);
    for (let i = 0; i < 49; i++) near(t.timestamps[i] + t.durations[i], t.timestamps[i + 1]);
  });
});

describe('videoSize', () => {
  it('is the picture’s own size when it stands as stored', () => {
    assert.deepEqual(videoSize(720, 960, 0), { width: 720, height: 960 });
    assert.deepEqual(videoSize(1080, 1440, 180), { width: 1080, height: 1440 });
  });

  it('swaps the sides for a quarter turn', () => {
    assert.deepEqual(videoSize(720, 960, 90), { width: 960, height: 720 });
    assert.deepEqual(videoSize(720, 960, 270), { width: 960, height: 720 });
  });

  it('makes each side even', () => {
    assert.deepEqual(videoSize(481, 641, 0), { width: 482, height: 642 });
    assert.deepEqual(videoSize(1, 1, 0), { width: 2, height: 2 });
  });

  it('scales a larger picture down to the longest edge allowed, keeping its shape', () => {
    const s = videoSize(3000, 4000, 0);
    assert.equal(s.height, VIDEO_MAX_EDGE);
    assert.equal(s.width, 1440);
  });
});

describe('videoBitrate', () => {
  it('is 0.4 bit a pixel a frame', () => {
    assert.equal(videoBitrate(1080, 1440, 5), 3_110_400);
  });

  it('is held between its floor and its ceiling', () => {
    assert.equal(videoBitrate(120, 160, 5), 1_500_000);
    assert.equal(videoBitrate(1920, 1920, 30), 12_000_000);
  });

  it('takes five frames a second for a rate that is not one', () => {
    assert.equal(videoBitrate(1080, 1440, 0), videoBitrate(1080, 1440, 5));
    assert.equal(videoBitrate(1080, 1440, NaN), videoBitrate(1080, 1440, 5));
  });
});

describe('videoFileName', () => {
  it('is the title and the view', () => {
    assert.equal(videoFileName('Ice on a plate', 'Infrared'), 'Ice on a plate - Infrared.mp4');
  });

  it('takes out what a filesystem will not have', () => {
    assert.equal(videoFileName('a/b\\c:d*e?f"g<h>i|j', 'Blended'), 'a b c d e f g h i j - Blended.mp4');
    assert.equal(videoFileName('  tabs\tand\nlines  ', 'Visible'), 'tabs and lines - Visible.mp4');
    assert.equal(videoFileName('ends with dots...', 'Visible'), 'ends with dots - Visible.mp4');
  });

  it('falls back to "recording" for no title', () => {
    assert.equal(videoFileName('', 'Infrared'), 'recording - Infrared.mp4');
    assert.equal(videoFileName(null, 'Infrared'), 'recording - Infrared.mp4');
    assert.equal(videoFileName('///', 'Infrared'), 'recording - Infrared.mp4');
  });

  it('says when the overlays are drawn in', () => {
    assert.equal(videoFileName('Ice on a plate', 'Infrared', true), 'Ice on a plate - Infrared (overlays).mp4');
  });

  it('keeps a long title to a length a file name can have', () => {
    const name = videoFileName('x'.repeat(300), 'Infrared');
    assert.ok(name.length <= 80 + ' - Infrared.mp4'.length);
  });
});

describe('VIDEO_VIEWS', () => {
  it('lists the views in the app’s order', () => {
    assert.deepEqual(
      VIDEO_VIEWS.map((v) => v.mode),
      ['blended', 'ir', 'visible'],
    );
  });
});

describe('videoOutcomeText', () => {
  it('counts the videos saved', () => {
    assert.equal(videoOutcomeText({ kind: 'saved', total: 1 }, 1), 'Saved 1 video.');
    assert.equal(videoOutcomeText({ kind: 'saved', total: 3 }, 3), 'Saved 3 videos.');
  });

  it('does not call a video downloaded before saved again', () => {
    assert.equal(videoOutcomeText({ kind: 'saved', total: 1 }, 1, 1), 'This video was already downloaded.');
    assert.equal(videoOutcomeText({ kind: 'saved', total: 2 }, 2, 2), 'These 2 videos were already downloaded.');
    assert.equal(videoOutcomeText({ kind: 'saved', total: 3 }, 3, 2), 'Saved 1 video. 2 were already downloaded.');
    assert.equal(videoOutcomeText({ kind: 'saved', total: 3 }, 3, 1), 'Saved 2 videos. 1 was already downloaded.');
  });

  it('says what a cancelled export kept', () => {
    assert.equal(videoOutcomeText({ kind: 'cancelled', total: 3 }, 1), 'Export cancelled. Saved 1 of 3.');
    assert.equal(videoOutcomeText({ kind: 'cancelled', total: 3 }, 0), 'Export cancelled. Saved 0 of 3.');
    assert.equal(videoOutcomeText({ kind: 'cancelled', total: 1 }, 0), 'Export cancelled.');
  });

  it('gives the reason one could not be made, and what was kept', () => {
    assert.equal(videoOutcomeText({ kind: 'failed', total: 1, error: 'No encoder.' }, 0), 'No encoder.');
    assert.equal(videoOutcomeText({ kind: 'failed', total: 2, error: 'No encoder.' }, 1), 'No encoder. Saved 1 of 2.');
    assert.equal(videoOutcomeText({ kind: 'failed', total: 1 }, 0), 'The video could not be made.');
  });
});

describe('videoBytesCeiling', () => {
  it('is the bitrate asked for, for as long as the video plays', () => {
    // 1440 × 1080 at 5 frames a second: 0.4 bit a pixel a frame.
    const bitrate = videoBitrate(1440, 1080, 5);
    assert.equal(videoBytesCeiling(1440, 1080, 0, 500, 100), Math.round((bitrate * 100) / 8));
  });

  it('is the same whichever way up the picture is stood', () => {
    assert.equal(videoBytesCeiling(640, 480, 90, 100, 20), videoBytesCeiling(640, 480, 0, 100, 20));
  });

  it('counts a small picture at the least bitrate', () => {
    // 1.5 Mbit/s for 220 s.
    assert.equal(videoBytesCeiling(160, 120, 0, 1100, 220), Math.round((1_500_000 * 220) / 8));
  });

  it('is nothing for no frames or no time', () => {
    assert.equal(videoBytesCeiling(640, 480, 0, 0, 10), 0);
    assert.equal(videoBytesCeiling(640, 480, 0, 10, 0), 0);
  });
});

describe('videoBytesAbout', () => {
  it('takes the part of its ceiling another view came out at', () => {
    // A view of the same size came out at 15 MB of 85.
    assert.equal(videoBytesAbout(85_000_000, [{ bytes: 15_000_000, ceiling: 85_000_000 }]), 15_000_000);
    // A larger picture, at the same part of its own ceiling.
    assert.equal(videoBytesAbout(40_000_000, [{ bytes: 2_000_000, ceiling: 10_000_000 }]), 8_000_000);
  });

  it('takes the mean of several', () => {
    assert.equal(
      videoBytesAbout(10_000_000, [
        { bytes: 2_000_000, ceiling: 10_000_000 },
        { bytes: 4_000_000, ceiling: 10_000_000 },
      ]),
      3_000_000,
    );
  });

  it('is null with nothing to go by', () => {
    assert.equal(videoBytesAbout(10_000_000, []), null);
    assert.equal(videoBytesAbout(10_000_000, [{ bytes: 0, ceiling: 10_000_000 }]), null);
    assert.equal(videoBytesAbout(10_000_000, [{ bytes: 5, ceiling: 0 }]), null);
    assert.equal(videoBytesAbout(0, [{ bytes: 5, ceiling: 10 }]), null);
  });
});

describe('megabytesText', () => {
  it('gives a tenth under ten megabytes and whole ones from there', () => {
    assert.equal(megabytesText(0), '0.0 MB');
    assert.equal(megabytesText(1_234_567), '1.2 MB');
    assert.equal(megabytesText(9_960_000), '10 MB');
    assert.equal(megabytesText(41_250_000), '41 MB');
  });
});

describe('videoCaptureScale', () => {
  it('brings a small box up towards 1280, to twice its size at most', () => {
    assert.equal(videoCaptureScale(640, 480), 2);
    assert.equal(videoCaptureScale(400, 300), 2);
    assert.equal(videoCaptureScale(800, 600), 1.6);
  });

  it('leaves a large box at its own size, and keeps to the longest edge a video has', () => {
    assert.equal(videoCaptureScale(1280, 960), 1);
    assert.equal(videoCaptureScale(1600, 1200), 1);
    assert.equal(videoCaptureScale(2400, 1800), 0.8);
  });

  it('is 1 for a box with no size', () => {
    assert.equal(videoCaptureScale(0, 0), 1);
  });
});
