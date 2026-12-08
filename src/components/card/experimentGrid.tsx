import { useNavigate } from 'react-router-dom';
import type { MenuProps } from 'antd';
import Card, { CardMeta } from './card';
import CardListWrapper from './cardListWrapper';
import { Segment, Visibility } from '../../types';
import { authorProfilePath } from '../../utils/helpers';
import { listedDurationSec } from '../../utils/frameTime';
import type { CaptureTime } from '../../utils/captureTime';

export interface GridItem extends CardMeta {
  id: string;
  thumbnailURL: string;
  displayName: string;
  // Optional identity/visibility ride-alongs: ownerId turns the hover-overlay author line into a
  // profile link; visibility feeds the owner card's badge and Share panel; featured feeds the
  // staff "Feature on homepage" item. Absent on grids whose source rows don't carry them (e.g. the
  // denormalized Recent-page history snapshots).
  ownerId?: string;
  visibility?: Visibility;
  featured?: boolean;
  // What a trimmed clip's own length is counted from (utils/frameTime listedDurationSec): its doc's
  // `duration` is its parent's. Present on rows that are experiment docs; a history snapshot carries the
  // clip's length in `duration` already (recordHistory).
  segments?: Segment[] | null;
  frameCount?: number;
  timing?: 'camera' | null;
  fps?: number;
}

interface Props {
  items: GridItem[];
  onDelete?: (id: string) => void;
  // Build a per-card dropdown menu (rename / open in new tab / move to trash). Takes precedence over onDelete.
  buildMenu?: (item: GridItem) => MenuProps['items'];
  // Surface each card's last-updated date in its hover overlay (My Experiments); off by default.
  showUpdated?: boolean;
  // Show the author line in the hover overlay; on by default. Owners' own grids hide it (redundant).
  showAuthor?: boolean;
  // Show each card's visibility tier as an icon badge (owner grids where tiers are mixed); off by default.
  showVisibility?: boolean;
  // When set, each card's visibility badge becomes a click-to-change dropdown (owner grids).
  onShare?: (id: string) => void;
  // When each card's footage was shot, by id (hooks/useCaptureTimes); set → the card shows it in place of
  // the updated date. Owner grids only.
  captureTimes?: ReadonlyMap<string, CaptureTime | null>;
  // Multi-select mode (Trash / My Recordings): a click toggles the card through onSelect
  // instead of opening it, and the per-card menus and visibility picker are withheld while it lasts.
  // `selectedIds` marks the checked cards.
  selecting?: boolean;
  selectedIds?: ReadonlySet<string>;
  onSelect?: (id: string, range: boolean) => void;
}

/** Shared grid of experiment cards: click a card to open it; optional per-card delete / menu, or multi-select. */
const ExperimentGrid = ({
  items,
  onDelete,
  buildMenu,
  showUpdated,
  showAuthor = true,
  showVisibility,
  onShare,
  captureTimes,
  selecting,
  selectedIds,
  onSelect,
}: Props) => {
  const navigate = useNavigate();

  return (
    <CardListWrapper>
      {items.map((item) => {
        const authorHref = showAuthor ? authorProfilePath(item.ownerId, item.author) : undefined;
        return (
          <Card
            key={item.id}
            id={item.id}
            url={item.thumbnailURL}
            displayName={item.displayName}
            subject={item.subject}
            visibility={item.visibility}
            showVisibility={showVisibility}
            featured={item.featured}
            onShare={onShare && !selecting ? () => onShare(item.id) : undefined}
            author={showAuthor ? item.author : undefined}
            description={item.description}
            ratingSum={item.ratingSum}
            ratingCount={item.ratingCount}
            viewCount={item.viewCount}
            commentCount={item.commentCount}
            createdAt={item.createdAt}
            updatedAt={showUpdated ? item.updatedAt : undefined}
            duration={listedDurationSec(item)}
            sourceType={item.sourceType}
            photoCount={item.photoCount}
            timelapse={item.timelapse}
            captured={captureTimes ? (captureTimes.get(item.id) ?? null) : undefined}
            onOpen={(id) => navigate(`/experiments/${id}`)}
            onAuthorClick={authorHref ? () => navigate(authorHref) : undefined}
            onDelete={selecting ? undefined : onDelete}
            menuItems={selecting ? undefined : buildMenu?.(item)}
            selecting={selecting}
            selected={selecting ? !!selectedIds?.has(item.id) : false}
            onSelect={onSelect}
          />
        );
      })}
    </CardListWrapper>
  );
};

export default ExperimentGrid;
