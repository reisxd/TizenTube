// Search and Shorts open without a browse ID, so each needs a key of its own.
export default function guideKey(item) {
    const entry = item?.guideEntryRenderer;
    const endpoint = entry?.navigationEndpoint;
    return endpoint?.browseEndpoint?.browseId
        || (endpoint?.searchEndpoint && 'search')
        || (endpoint?.reelWatchEndpoint && 'shorts')
        || entry?.icon?.iconType;
}
