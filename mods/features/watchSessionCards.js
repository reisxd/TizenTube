// Shared by freshly fetched shelves and already-rendered tiles.
export function durationSeconds(text) {
    if (typeof text !== 'string') return Infinity;
    text = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().replace(/\s*:\s*/g, ':');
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
    const length = durationSeconds(badgeText(model.lengthText));
    if (Number.isFinite(length)) return length;
    for (const overlays of [model.header?.tileHeaderRenderer?.thumbnailOverlays, model.thumbnailOverlays,
        model.contentImage?.thumbnailViewModel?.overlays]) {
        for (const overlay of overlays || []) {
            const status = overlay.thumbnailOverlayTimeStatusRenderer;
            const seconds = durationSeconds(badgeText(status?.text));
            if (Number.isFinite(seconds)) return seconds;
            for (const badge of overlay.thumbnailOverlayBadgeViewModel?.thumbnailBadges || []) {
                const duration = durationSeconds(badgeText(badge.thumbnailBadgeViewModel?.text));
                if (Number.isFinite(duration)) return duration;
            }
        }
    }
    return Infinity;
}

function badgeText(value) {
    return value?.simpleText || value?.runs?.map(run => run.text).join('') || value?.content || value;
}

const badgeSelector = [
    'ytlr-thumbnail-overlay-time-status-renderer', 'yt-thumbnail-badge-view-model',
    '[class*="duration"]', '[class*="time-status"]'
].join(',');

export function cardExceedsSession(card, remaining) {
    const model = card.data || card.__data?.data;
    const seconds = modelSeconds(model);
    const badges = card.querySelectorAll(badgeSelector);
    let live = false;
    for (let i = 0; i < badges.length; i++) {
        const label = badges[i].textContent.trim();
        const duration = durationSeconds(label);
        if (Number.isFinite(duration)) return Math.min(duration, seconds ?? Infinity) > remaining;
        if (/^(live|direkte)$/i.test(label)) live = true;
    }
    // A partially rendered tile may have only a quality badge. Recheck on the next refresh.
    if (Number.isFinite(seconds)) return seconds > remaining;
    return live || !!model?.isLive || !!model?.isLiveNow;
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
