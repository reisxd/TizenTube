// Shared by freshly fetched shelves and already-rendered tiles.
export function durationSeconds(text) {
    if (!/^\d+(:[0-5]\d){1,2}$/.test(text)) return Infinity;
    return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export function modelSeconds(model) {
    if (!model) return null;
    const command = model.onSelectCommand || model.navigationEndpoint;
    if (!command?.watchEndpoint && !command?.reelWatchEndpoint &&
        !['TILE_CONTENT_TYPE_VIDEO', 'LOCKUP_CONTENT_TYPE_VIDEO', 'LOCKUP_CONTENT_TYPE_SHORT'].includes(model.contentType) &&
        !model.videoId) return null;
    if (/^[1-9]\d*$/.test(model.lengthSeconds)) return Number(model.lengthSeconds);
    const overlays = model.header?.tileHeaderRenderer?.thumbnailOverlays || model.thumbnailOverlays || [];
    const status = overlays.find(o => o.thumbnailOverlayTimeStatusRenderer)?.thumbnailOverlayTimeStatusRenderer;
    const length = model.lengthText || status?.text;
    const badges = model.contentImage?.thumbnailViewModel?.overlays || [];
    const badge = badges.find(o => o.thumbnailOverlayBadgeViewModel)?.thumbnailOverlayBadgeViewModel?.thumbnailBadges?.[0];
    return durationSeconds(length?.simpleText || length?.runs?.map(run => run.text).join('') || badge?.thumbnailBadgeViewModel?.text);
}

export function filterSessionCards(node, remaining) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
            const item = node[i];
            const model = item?.tileRenderer || item?.lockupViewModel || item?.videoRenderer || item?.compactVideoRenderer;
            if (model) {
                const seconds = modelSeconds(model);
                if (seconds !== null && seconds > remaining) node.splice(i, 1);
            } else filterSessionCards(item, remaining);
        }
    } else {
        for (const key of Object.keys(node)) filterSessionCards(node[key], remaining);
    }
}
