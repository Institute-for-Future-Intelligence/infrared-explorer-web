import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useCommonStore from '../stores/common';
import ExperimentGrid from '../components/card/experimentGrid';
import RecencyFilter, { RecencyValue } from '../components/recencyFilter';
import ListSearch, { matchesSearch } from '../components/listSearch';
import BackToTop from '../components/backToTop';
import EmptyState from '../components/emptyState';
import { ListLoading, SignedOutState } from '../components/listStates';
import { usePersistentState } from '../hooks/usePersistentState';
import { useViewHistory } from '../hooks/useExperimentLists';

const Recent = () => {
  const navigate = useNavigate();
  const user = useCommonStore((state) => state.user);
  // Pull a deeper slice than we show so the recency filter has rows to work over, not just the last 24.
  const { items, loading, error, reload } = useViewHistory(user, 200);
  // The recency filter persists across visits (localStorage); the search term stays transient.
  // "Viewed within the last N days" window; 'all' = no bound.
  const [within, setWithin] = usePersistentState<RecencyValue>('recent.within', 'all');
  // Free-text search over the loaded history (title / author / description / subject).
  const [term, setTerm] = useState('');

  // Earliest view time to keep: "viewed within N days" → now − N days. 'all' leaves it open.
  const sinceMs = within === 'all' ? null : Date.now() - within * 24 * 60 * 60 * 1000;
  const shown = useMemo(
    () => items.filter((it) => sinceMs === null || it.viewedMs >= sinceMs).filter((it) => matchesSearch(it, term)),
    [items, sinceMs, term],
  );

  if (!user) {
    return (
      <SignedOutState
        title="Sign in to see your history"
        hint="The recordings you open while signed in are listed here."
      />
    );
  }

  // What stands in the list's place while there are no cards to show (as on My Recordings).
  const placeholder = loading ? (
    <ListLoading />
  ) : error ? (
    <EmptyState
      title="Could not load your history"
      hint="Check your connection and try again."
      action={{ label: 'Try Again', onClick: reload }}
    />
  ) : items.length === 0 ? (
    <EmptyState
      title="Nothing viewed yet"
      hint="The recordings you open are listed here, newest first."
      action={{ label: 'Browse Community', onClick: () => navigate('/community') }}
    />
  ) : shown.length === 0 ? (
    <EmptyState
      title="No recordings match"
      hint="Try a longer time window, or clear the search."
      action={{
        label: 'Clear filters',
        onClick: () => {
          setWithin('all');
          setTerm('');
        },
      }}
    />
  ) : null;

  return (
    <div>
      {/* Recency filter + search aligned with the card grid's inset, matching All Experiments. */}
      <div className="experiment-filters">
        <RecencyFilter value={within} onChange={setWithin} />
        <ListSearch value={term} onChange={setTerm} />
      </div>
      {placeholder ?? <ExperimentGrid items={shown} showUpdated />}
      <BackToTop />
    </div>
  );
};

export default Recent;
