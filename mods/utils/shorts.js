const isShort = ({ tileRenderer, lockupViewModel }) =>
  tileRenderer?.contentType === 'TILE_CONTENT_TYPE_SHORTS'
  || !!tileRenderer?.onSelectCommand?.reelWatchEndpoint
  || lockupViewModel?.contentType === 'LOCKUP_CONTENT_TYPE_SHORT';

export const withoutShorts = items => items.filter(item => !isShort(item));

export function removeShorts(shelves) {
  // Go backwards so that removing a shelf never skips the next one.
  for (let i = shelves.length - 1; i >= 0; i--) {
    const shelf = shelves[i].shelfRenderer;
    const list = shelf?.content?.horizontalListRenderer;
    if (!list?.items) continue;
    const items = withoutShorts(list.items);
    if (shelf.tvhtml5ShelfRendererType === 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS' || (list.items.length && !items.length)) {
      shelves.splice(i, 1);
    } else {
      list.items = items;
    }
  }
}
