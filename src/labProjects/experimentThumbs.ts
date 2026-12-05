/*
 * What a project's capture looks like on the website: a take with a copy in
 * the cloud (`cloud.expId`) is an experiment, and its tile is that
 * experiment's thumbnail and title, read once from `experiments/{expId}` and
 * kept for the session. A take without a copy has nothing here: it is on the
 * owner's phone only.
 *
 * A capture made with the camera turned is stored as the sensor saw it
 * (ExperimentDoc.rotation), so one of its own stored pictures — a data_N.png
 * that is its cover, or the photo the Lightbox shows — lies on its side as a
 * file. Those are stood upright here, once, before any tile or the Lightbox
 * gets them (uprightPictureUrl): the URLs an ExperimentThumb carries are of
 * pictures the right way up.
 */

import { doc, getDoc } from 'firebase/firestore';
import { firebaseDatabase, firebaseStorage } from '../services/firebase';
import { isPictureOnly, photoPictureUrl, storedPictureTurn } from './capturePictures';

export interface ExperimentThumb {
  expId: string;
  /** The experiment's displayName; empty when it has none. */
  title: string;
  /** An https URL an <img> loads, or null when the experiment has no thumbnail. */
  thumbnailUrl: string | null;
  /**
   * A photo's own picture where the thumbnail is a small copy and not it
   * (capturePictures.ts photoPictureUrl); null or absent when the thumbnail is
   * the picture.
   */
  pictureUrl?: string | null;
  /**
   * The experiment is one picture without temperature data (capturePictures.ts
   * isPictureOnly): the thumbnail is the picture itself, and its tile opens in
   * the Lightbox instead of the analyzer.
   */
  pictureOnly: boolean;
}

const cache = new Map<string, Promise<ExperimentThumb | null>>();

/**
 * The thumbnail as an https URL: the app writes one; the web's own uploads
 * may hold a bare Storage path or a gs:// URL, which live in our bucket
 * (whose thumbnail prefixes are public-read). Mirrors experimentThumbnail in
 * the app repository's functions/src/store.ts.
 */
export function thumbnailHttps(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) {
    return null;
  }
  if (/^https?:\/\//i.test(s)) {
    return s;
  }
  const gs = /^gs:\/\/([^/]+)\/(.+)$/i.exec(s);
  const bucket = gs ? gs[1] : firebaseStorage.app.options.storageBucket;
  if (!bucket) {
    return null;
  }
  const path = gs ? gs[2] : s.replace(/^\/+/, '');
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media`;
}

/**
 * The picture at `url` turned `turn` degrees clockwise, as a URL an <img>
 * loads: an object URL of the turned picture, kept for the session (the
 * thumbs are). `url` itself at 0, and when the picture cannot be fetched or
 * drawn — it is then shown as stored, as it was before.
 */
export async function uprightPictureUrl(url: string, turn: 0 | 90 | 180 | 270): Promise<string> {
  if (turn === 0) {
    return url;
  }
  try {
    const res = await fetch(url);
    if (!res.ok) {
      return url;
    }
    const source = await res.blob();
    const bitmap = await createImageBitmap(source);
    const quarter = turn !== 180;
    const canvas = document.createElement('canvas');
    canvas.width = quarter ? bitmap.height : bitmap.width;
    canvas.height = quarter ? bitmap.width : bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return url;
    }
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((turn * Math.PI) / 180);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();
    // a render stays a PNG (its pixels are the palette's); a photograph a JPEG
    const jpeg = /jpe?g/i.test(source.type);
    const turned = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, jpeg ? 'image/jpeg' : 'image/png', jpeg ? 0.92 : undefined),
    );
    return turned ? URL.createObjectURL(turned) : url;
  } catch {
    return url;
  }
}

/** The experiment's thumbnail and title; null when it is gone or cannot be read. Read once per session. */
export function readExperimentThumb(expId: string): Promise<ExperimentThumb | null> {
  const hit = cache.get(expId);
  if (hit) {
    return hit;
  }
  const p = (async (): Promise<ExperimentThumb | null> => {
    try {
      const snap = await getDoc(doc(firebaseDatabase, 'experiments', expId));
      if (!snap.exists()) {
        return null;
      }
      const data = snap.data();
      const title = typeof data.displayName === 'string' ? data.displayName : '';
      const thumbnailUrl = thumbnailHttps(data.thumbnailURL);
      const pictureUrl = photoPictureUrl(data, thumbnailUrl);
      // (each stood upright when it is one of the capture's stored pictures and the capture is turned)
      const [thumbUpright, pictureUpright] = await Promise.all([
        thumbnailUrl ? uprightPictureUrl(thumbnailUrl, storedPictureTurn(data, thumbnailUrl)) : null,
        pictureUrl ? uprightPictureUrl(pictureUrl, storedPictureTurn(data, pictureUrl)) : null,
      ]);
      return {
        expId,
        title,
        thumbnailUrl: thumbUpright,
        pictureUrl: pictureUpright,
        pictureOnly: isPictureOnly(data),
      };
    } catch {
      return null;
    }
  })();
  cache.set(expId, p);
  // a failed read is not kept: the next look asks again
  p.then((v) => {
    if (v === null) {
      cache.delete(expId);
    }
  });
  return p;
}
