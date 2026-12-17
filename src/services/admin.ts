import { collection, collectionGroup, getDocs, query, where, type Timestamp } from 'firebase/firestore';
import { firebaseDatabase } from './firebase';
import { ExperimentDoc } from '../types';
import { parseStoredStamp } from '../utils/when';

// Staff-only data access for the Admin screens (All Users / All Experiments). These reads cut
// across every owner and every visibility, so they are authorized in firestore.rules by the
// `isStaff()` email-domain check — a non-staff caller's queries here are rejected by the rules.
// This is the Firebase analogue of telelab's GET /api/users + /api/recentClips admin endpoints,
// but the per-user clip/comment counts are derived client-side from full-collection reads
// instead of being denormalized + recomputed by a "Force Update" button.

export interface AdminUserRow {
  id: string; // legacy Mongo ObjectId (identity key)
  displayName: string;
  email: string;
  role: string;
  createdAtMillis: number | null;
  lastActivityMillis: number | null; // newest recorded sign-in (web or app), else newest experiment edit/comment; null if unknown
  // Where lastActivityMillis came from: the website's or the app's sign-in stamp, or null when it
  // is the derived fallback (or unknown).
  lastActivityVia: 'web' | 'app' | null;
  lastWebSignInMillis: number | null; // users/{id}.lastSignIn
  lastAppSignInMillis: number | null; // users/{id}.lastAppSignIn
  // users/{id}.lastAppClient: the app build that wrote lastAppSignIn. Null before the app wrote it
  // (builds from before 2026-12-17, or a user who never opened the app).
  lastAppClient: AdminAppClient | null;
  clips: number; // non-trashed experiments the user owns
  comments: number; // comments authored across all experiments
}

export interface AdminAppClient {
  version: string; // "3.2.0"
  build: string | null; // the binary's build number
  platform: string; // "android" | "ios"
}

function readAppClient(raw: unknown): AdminAppClient | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.version !== 'string') return null;
  return {
    version: c.version,
    build: typeof c.build === 'string' ? c.build : null,
    platform: typeof c.platform === 'string' ? c.platform : '',
  };
}

export interface AdminUsersResult {
  users: AdminUserRow[];
  roleCounts: Record<string, number>;
}

/**
 * Load every user with their clip/comment counts, newest-first. Clip and comment totals are
 * joined in memory from a single pass over the `experiments` collection and the `comments`
 * collection group, so this is three reads regardless of user count (vs. telelab's per-user
 * recompute loop).
 */
function lastActivity(
  web: number | null,
  app: number | null,
  derived: number | null,
): Pick<AdminUserRow, 'lastActivityMillis' | 'lastActivityVia' | 'lastWebSignInMillis' | 'lastAppSignInMillis'> {
  const stamps = { lastWebSignInMillis: web, lastAppSignInMillis: app };
  if (web != null && (app == null || web >= app)) return { ...stamps, lastActivityMillis: web, lastActivityVia: 'web' };
  if (app != null) return { ...stamps, lastActivityMillis: app, lastActivityVia: 'app' };
  return { ...stamps, lastActivityMillis: derived, lastActivityVia: null };
}

export async function listAllUsers(): Promise<AdminUsersResult> {
  const [usersSnap, expSnap, commentsSnap] = await Promise.all([
    getDocs(collection(firebaseDatabase, 'users')),
    getDocs(collection(firebaseDatabase, 'experiments')),
    getDocs(collectionGroup(firebaseDatabase, 'comments')),
  ]);

  // Last activity per user: prefer the newest recorded sign-in time — users/{id}.lastSignIn,
  // stamped by the website's auth listener, or users/{id}.lastAppSignIn, stamped by the app on
  // sign-in, startup and every return to the foreground. When a user has neither — they last
  // signed in before the stamps shipped — fall back to the newest signal we can derive: an
  // experiment created/edited or a comment posted.
  const lastActivityByUser = new Map<string, number>();
  const bumpActivity = (id: string, ms: number | null) => {
    if (ms == null) return;
    const prev = lastActivityByUser.get(id);
    if (prev === undefined || ms > prev) lastActivityByUser.set(id, ms);
  };

  // Clips per owner: non-trashed experiments, excluding the 'system' showcase owner. Activity is
  // tracked for trashed experiments too (trashing/editing is itself an action).
  const clipsByOwner = new Map<string, number>();
  expSnap.forEach((d) => {
    const data = d.data();
    const owner = data.ownerId as string | undefined;
    if (!owner || owner === 'system') return;
    bumpActivity(owner, Math.max(data.createdAt?.toMillis?.() ?? 0, data.updatedAt?.toMillis?.() ?? 0) || null);
    if (data.trash === true) return;
    clipsByOwner.set(owner, (clipsByOwner.get(owner) ?? 0) + 1);
  });

  // Comments per author.
  const commentsBySender = new Map<string, number>();
  commentsSnap.forEach((d) => {
    const data = d.data();
    const sender = data.senderId as string | undefined;
    if (!sender) return;
    commentsBySender.set(sender, (commentsBySender.get(sender) ?? 0) + 1);
    bumpActivity(sender, parseStoredStamp(data.date));
  });

  const roleCounts: Record<string, number> = {};
  const users: AdminUserRow[] = usersSnap.docs.map((d) => {
    const data = d.data();
    const id = (data.id as string) ?? d.id;
    // Normalize role casing — legacy docs mix 'Admin'/'admin', which otherwise show up as two
    // separate buckets in the registration tally and the Role column.
    const role = ((data.role as string) ?? 'student').toLowerCase();
    roleCounts[role] = (roleCounts[role] ?? 0) + 1;
    return {
      id,
      displayName: (data.displayName as string) ?? '',
      email: (data.email as string) ?? '',
      role,
      createdAtMillis: data.createdAt?.toMillis?.() ?? null,
      ...lastActivity(
        data.lastSignIn?.toMillis?.() ?? null,
        data.lastAppSignIn?.toMillis?.() ?? null,
        lastActivityByUser.get(id) ?? null,
      ),
      lastAppClient: readAppClient(data.lastAppClient),
      clips: clipsByOwner.get(id) ?? 0,
      comments: commentsBySender.get(id) ?? 0,
    };
  });

  users.sort((a, b) => (b.createdAtMillis ?? 0) - (a.createdAtMillis ?? 0));
  return { users, roleCounts };
}

// `updatedAt` is written by the edit/clone paths (serverTimestamp) but isn't on ExperimentDoc; surface
// it here so admin views can show "last updated".
export type AdminExperimentRow = ExperimentDoc & { id: string; updatedAt?: Timestamp };

/**
 * Every experiment across all owners and visibilities (trash excluded), newest-first by the
 * server-set `createdAt`. Sorted client-side to tolerate legacy docs missing the field.
 */
export async function listAllExperiments(): Promise<AdminExperimentRow[]> {
  const snap = await getDocs(collection(firebaseDatabase, 'experiments'));
  const docs = snap.docs.map((d) => ({ ...(d.data() as ExperimentDoc), id: d.id })).filter((e) => e.trash !== true);
  docs.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  return docs;
}

/** Experiments a staff member has taken down (`trashedByStaff == true`) — the Restore surface, since
 *  these are excluded from every normal listing. Single-field equality, so no composite index. */
export async function listTakenDownExperiments(): Promise<AdminExperimentRow[]> {
  const snap = await getDocs(query(collection(firebaseDatabase, 'experiments'), where('trashedByStaff', '==', true)));
  const docs = snap.docs.map((d) => ({ ...(d.data() as ExperimentDoc), id: d.id }));
  docs.sort((a, b) => (b.takedownAt?.toMillis?.() ?? 0) - (a.takedownAt?.toMillis?.() ?? 0));
  return docs;
}
