import CardListWrapper from './cardListWrapper';

/**
 * The grid's footprint while a page's first list is on its way: `count` cards with the picture's
 * shimmer (`.card-media-wait`, the same one a real card shows until its thumbnail lands) and two bars
 * where the title and byline will be. It stands in the grid's own wrapper, so the real cards arrive
 * into the places these held — a page used to show one spinner in the middle and then jump.
 */
const CardGridSkeleton = ({ count = 12 }: { count?: number }) => (
  <div role="status" aria-label="Loading">
    <CardListWrapper>
      {Array.from({ length: count }, (_, i) => (
        <div className="card card-ghost" key={i} aria-hidden>
          <div className="card-media">
            <span className="card-media-wait" />
          </div>
          <div className="card-info">
            <div className="card-ghost-line" />
            <div className="card-ghost-line short" />
          </div>
        </div>
      ))}
    </CardListWrapper>
  </div>
);

export default CardGridSkeleton;
