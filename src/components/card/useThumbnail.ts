import { getBlob, ref } from 'firebase/storage';
import { useEffect, useState } from 'react';
import { firebaseStorage } from '../../services/firebase';
import useCommonStore from '../../stores/common';

/** A thumbnail as far as it has got: its data URL once read, or `failed` when there is none to wait for. */
export interface ThumbnailState {
  dataURL: string | null;
  /** No path was given, or the file could not be fetched or read: the placeholder is all there will be. */
  failed: boolean;
}

const cachedThumbnail = (url: string): string | null =>
  // Thumbnails are always read as data URLs (strings); the shared imageCache is typed to allow
  // ArrayBuffer, so the cast narrows it back to the string a caller's <img src> expects.
  (url ? (useCommonStore.getState().imageCache.get(url) as string | undefined) : undefined) ?? null;

/**
 * Load a thumbnail from its Firebase Storage path into a data URL, memoised in the shared
 * imageCache so a given thumbnail is fetched once across every card and list that shows it.
 * Tells "still on its way" (neither) from "there is none" (`failed`), so a caller can stop waiting.
 */
export const useThumbnailState = (url: string): ThumbnailState => {
  const [state, setState] = useState<ThumbnailState>(() => ({ dataURL: cachedThumbnail(url), failed: !url }));

  useEffect(() => {
    const cached = cachedThumbnail(url);
    if (cached || !url) {
      setState((prev) => (prev.dataURL === cached && prev.failed === !url ? prev : { dataURL: cached, failed: !url }));
      return;
    }
    let cancelled = false;
    const fail = () => {
      if (!cancelled) setState({ dataURL: null, failed: true });
    };
    setState((prev) => (prev.dataURL === null && !prev.failed ? prev : { dataURL: null, failed: false }));
    (async () => {
      try {
        const blob = await getBlob(ref(firebaseStorage, url));
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = reader.result;
          if (!res) return fail();
          if (cancelled) return;
          setState({ dataURL: res as string, failed: false });
          useCommonStore.getState().setImageCache(url, res);
        };
        reader.readAsDataURL(blob);
      } catch (e) {
        // A missing/unreadable thumbnail leaves the placeholder; nothing to recover.
        fail();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  return state;
};

/** The thumbnail's data URL alone: null until the blob has been read (and for good when there is none). */
const useThumbnail = (url: string): string | null => useThumbnailState(url).dataURL;

export default useThumbnail;
