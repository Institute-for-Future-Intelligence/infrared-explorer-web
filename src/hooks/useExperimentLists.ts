import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import type { Timestamp } from 'firebase/firestore';
import { firebaseDatabase } from '../services/firebase';
import { ExperimentDoc, ExperimentSubjects, ExperimentType, User } from '../types';
import type { GridItem } from '../components/card/experimentGrid';

/*
 * Shared owner-scoped experiment fetches, extracted from the section pages so the "Me" hub can
 * render the same lists without duplicating query semantics (the Raw filter in particular is subtle
 * and would drift if copied). Each hook owns its fetch + state and returns the setter too — the
 * section pages' grids mutate the list in place (rename / visibility / trash / restore patches).
 * All follow the codebase convention: equality-only queries (no composite index, legacy-doc
 * tolerant), newest-first client-side sort.
 */

export type ExperimentCard = ExperimentDoc & { id: string };

/** The source types the capture app uploads (original captures: a recording or a photo set). */
export const isCaptureSource = (t: ExperimentType | undefined): boolean =>
  t === ExperimentType.Recording || t === ExperimentType.Photos;

type ListState = {
  items: ExperimentCard[];
  setItems: React.Dispatch<React.SetStateAction<ExperimentCard[]>>;
  /** The signed-in user's list has not come back yet. False for a visitor: nothing is fetched. */
  loading: boolean;
  /** The fetch failed: `items` is empty because nothing came back, not because there is nothing. */
  error: boolean;
  /** Fetches again (the Try Again of a failed load). */
  reload: () => void;
};

/** Newest-first by server-set createdAt, tolerant of legacy docs missing it. */
const byCreatedDesc = (a: ExperimentCard, b: ExperimentCard) =>
  (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);

function useExperimentQuery(user: User | null, fetcher: (user: User) => Promise<ExperimentCard[]>): ListState {
  const [items, setItems] = useState<ExperimentCard[]>([]);
  // Whose list has come back (or failed): loading is "a user is signed in and it is not theirs yet",
  // worked out in the render instead of set by the effect — so the render in which the user first
  // appears already says loading, and a page never shows "nothing here" for the frame before the fetch
  // starts.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Keyed on the user id, not the user object: a same-user update (e.g. a display-name change calls
  // setUser with a fresh object) must not refetch, but an account switch (sign out → sign in in the
  // same tab, which keeps this mounted) must — and must first drop the previous account's rows so
  // they can't flash under the new user.
  const uid = user?.id;
  useEffect(() => {
    setItems([]);
    setSettledFor(null);
    setError(false);
    if (!user) return;
    let cancelled = false;
    fetcher(user)
      .then((docs) => {
        if (!cancelled) setItems(docs);
      })
      .catch((e) => {
        console.error('failed to load experiments', e);
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setSettledFor(user.id);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the account (uid) changes or on reload; fetchers are constants and only read user.id
  }, [uid, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { items, setItems, loading: !!uid && settledFor !== uid, error, reload };
}

/**
 * Whether one of the owner's experiments belongs in their own lists. The cloud copy of a photo in an
 * AI experiment (`projectPhoto`, types.ts) does not: it is that experiment's, and shows there only.
 * A query cannot say "not true" of a field most documents lack, so every owner-scoped list drops
 * these after the fetch.
 */
export const inLibrary = (e: Pick<ExperimentDoc, 'projectPhoto'>): boolean => e.projectPhoto !== true;

const fetchOwned = async (user: User): Promise<ExperimentCard[]> => {
  const q = query(
    collection(firebaseDatabase, 'experiments'),
    where('ownerId', '==', user.id),
    where('trash', '==', false),
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ ...(d.data() as ExperimentDoc), id: d.id }))
    .filter(inLibrary)
    .sort(byCreatedDesc);
};

/** All of the user's non-trashed experiments (the My Recordings page), without their AI experiments' photos. */
export const useOwnedExperiments = (user: User | null) => useExperimentQuery(user, fetchOwned);

const fetchTrashed = async (user: User): Promise<ExperimentCard[]> => {
  const q = query(
    collection(firebaseDatabase, 'experiments'),
    where('ownerId', '==', user.id),
    where('trash', '==', true),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ ...(d.data() as ExperimentDoc), id: d.id })).sort(byCreatedDesc);
};

/** The user's trashed experiments (the Trash page). */
export const useTrashedExperiments = (user: User | null) => useExperimentQuery(user, fetchTrashed);

// History rows carry the view time so the Recent page's recency filter can narrow them client-side.
export interface HistoryItem extends GridItem {
  viewedMs: number;
}

/**
 * The user's viewing history (denormalized snapshots at users/{uid}/history, newest view first).
 * `max` bounds the Firestore read: the Recent page pulls a deep slice (200) so its recency filter
 * has rows to work over.
 */
export function useViewHistory(
  user: User | null,
  max: number,
): { items: HistoryItem[]; loading: boolean; error: boolean; reload: () => void } {
  const [items, setItems] = useState<HistoryItem[]>([]);
  // As in useExperimentQuery: loading is worked out from whose history has come back.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const uid = user?.id;
  useEffect(() => {
    setItems([]);
    setSettledFor(null);
    setError(false);
    if (!user) return;
    let cancelled = false;
    const fetchRecent = async () => {
      const q = query(
        collection(firebaseDatabase, `users/${user.id}/history`),
        orderBy('viewedAt', 'desc'),
        limit(max),
      );
      const snap = await getDocs(q);
      if (cancelled) return;
      setItems(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            thumbnailURL: data.thumbnailURL ?? '',
            displayName: data.displayName ?? '',
            subject: (data.subject as ExperimentSubjects | null) ?? null,
            author: data.author ?? '',
            // Absent on snapshots written before the field existed → author renders unlinked.
            ownerId: (data.ownerId as string | undefined) ?? undefined,
            description: data.description ?? '',
            duration: typeof data.duration === 'number' ? data.duration : undefined,
            // A photo set's card shows its photo count in place of the (meaningless) duration.
            sourceType: (data.sourceType as ExperimentType | null) ?? undefined,
            photoCount: typeof data.photoCount === 'number' ? data.photoCount : undefined,
            // A time-lapse's snapshot says so (recordHistory); older snapshots carry nothing.
            timelapse:
              typeof data.timelapse?.intervalSec === 'number' ? { intervalSec: data.timelapse.intervalSec } : undefined,
            createdAt: (data.createdAt as Timestamp | null) ?? null,
            updatedAt: (data.updatedAt as Timestamp | null) ?? null,
            viewedMs: data.viewedAt?.toMillis?.() ?? 0,
          };
        }),
      );
    };
    fetchRecent()
      .catch((e) => {
        console.error('failed to load history', e);
        if (!cancelled) setError(true);
      })
      .finally(() => {
        if (!cancelled) setSettledFor(user.id);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on account (uid) or max change, or on reload; only user.id is read
  }, [uid, max, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { items, loading: !!uid && settledFor !== uid, error, reload };
}
