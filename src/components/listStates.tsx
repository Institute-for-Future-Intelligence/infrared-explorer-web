import { Spin } from 'antd';
import EmptyState from './emptyState';
import useCommonStore from '../stores/common';
import { signIn } from '../services/auth';

/*
 * What a page of the signed-in user's own things (My Recordings, History, Trash, Account, the classes,
 * the admin pages) shows in place of its content while there is none to show: the list is on its way,
 * or nobody is signed in. One family with EmptyState, which the pages use themselves for the rest —
 * nothing yet, nothing matching, could not load.
 */

/** A spinner standing where the list will be. */
export const ListLoading = () => (
  <div className="list-loading" role="status" aria-label="Loading">
    <Spin />
  </div>
);

/**
 * A signed-in-only page while nobody is signed in — what a page returns for `!user`. Until the session
 * has been restored that is not yet known (a reload of the page starts with no user either way), so it
 * waits as a spinner; then it says what is here and offers the way in.
 */
export const SignedOutState = ({ title, hint }: { title: string; hint?: string }) => {
  const authReady = useCommonStore((state) => state.authReady);
  if (!authReady) return <ListLoading />;
  return (
    <EmptyState
      title={title}
      hint={hint}
      // A dismissed chooser is not an error: the page stays as it is.
      action={{ label: 'Sign In', onClick: () => signIn().catch(() => undefined) }}
    />
  );
};

/** A staff page for anyone else — what it returns for `!isStaff(user)`: the way in for a visitor, and
 *  for a signed-in member a plain word that the page is not theirs. */
export const StaffOnlyState = () => {
  const user = useCommonStore((state) => state.user);
  if (!user) return <SignedOutState title="Sign in to continue" hint="This page is for staff." />;
  return <EmptyState title="Staff only" hint="This page is for the Infrared Explorer team." />;
};
