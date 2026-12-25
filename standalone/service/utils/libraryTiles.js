"use strict";

const {
    requestBuffer,
    forwardRequest,
    sendBufferedResponse,
    sendJsonResponse
} = require('./httpUtils.js');

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const CACHE_KEY_RE = /^[A-Za-z0-9_-]{22}$/;
const MAX_CONTINUATIONS = 300;
const CONTINUATION_MAX_AGE_MS = 60 * 60 * 1000;
const MAX_TITLE_CACHE = 500;

function safeDecode(value) {
    try {
        return decodeURIComponent(value);
    } catch (error) {
        return value;
    }
}

function createLibraryIntegration(session) {
    let uploadsInfo = null; // { channelId, browseId }
    let uploadsInfoPromise = null;
    const continuations = Object.create(null);
    const titleCache = Object.create(null);

    function buildInnerTubeHeaders(extra) {
        const sessionHeaders = session.getHeaders();
        const headers = {
            'content-type': 'application/json',
            'accept': '*/*',
            'accept-encoding': 'identity',
            'origin': 'https://www.youtube.com',
            'referer': 'https://www.youtube.com/tv',
            'x-goog-api-format-version': '2'
        };
        if (sessionHeaders['user-agent']) headers['user-agent'] = sessionHeaders['user-agent'];
        headers['x-youtube-client-name'] = sessionHeaders['x-youtube-client-name'] || '7';
        if (sessionHeaders['x-youtube-client-version']) {
            headers['x-youtube-client-version'] = sessionHeaders['x-youtube-client-version'];
        }
        const authHeaders = [
            'authorization',
            'cookie',
            'x-goog-authuser',
            'x-youtube-bootstrap-logged-in',
            'x-youtube-lava-device-context',
            'x-youtube-identity-token',
            'x-goog-visitor-id'
        ];
        for (const name of authHeaders) {
            if (sessionHeaders[name]) headers[name] = sessionHeaders[name];
        }
        return Object.assign(headers, extra || {});
    }

    function contextFromRequest(parsed) {
        if (parsed && parsed.context && parsed.context.client) return parsed.context;
        const saved = session.getClientContext();
        if (saved) return saved;
        const sessionHeaders = session.getHeaders();
        return {
            client: {
                clientName: 'TVHTML5',
                clientVersion: sessionHeaders['x-youtube-client-version'] || '7.0',
                hl: 'en',
                gl: 'US',
                visitorData: sessionHeaders['x-goog-visitor-id'] || ''
            }
        };
    }

    function channelIdFromAccountItem(accountItem) {
        if (!accountItem || typeof accountItem !== 'object') return '';
        try {
            const endpoint = accountItem.serviceEndpoint &&
                accountItem.serviceEndpoint.selectActiveIdentityEndpoint;
            const tokens = endpoint && endpoint.supportedTokens;
            if (!Array.isArray(tokens)) return '';
            let hasChannel = true;
            for (const token of tokens) {
                if (token && token.accountStateToken && token.accountStateToken.hasChannel === false) {
                    hasChannel = false;
                }
            }
            if (!hasChannel) return '';
            for (const token of tokens) {
                const key = token && token.offlineCacheKeyToken && token.offlineCacheKeyToken.clientCacheKey;
                if (typeof key !== 'string') continue;
                if (CHANNEL_ID_RE.test(key)) return key;
                if (CACHE_KEY_RE.test(key)) return 'UC' + key;
            }
        } catch (error) {
            // Ignore malformed account entries.
        }
        return '';
    }

    function parseChannelIdFromAccountsList(json) {
        let selected = '';
        let first = '';
        function walk(node) {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
                node.forEach(walk);
                return;
            }
            if (node.accountItem) {
                const channelId = channelIdFromAccountItem(node.accountItem);
                if (channelId) {
                    if (!first) first = channelId;
                    if (node.accountItem.isSelected) selected = channelId;
                }
            }
            const keys = Object.keys(node);
            for (const key of keys) walk(node[key]);
        }
        walk(json);
        return selected || first;
    }

    function setUploadsInfoFromChannel(channelId) {
        if (!CHANNEL_ID_RE.test(channelId)) return;
        const playlistId = 'UU' + channelId.slice(2);
        uploadsInfo = { channelId, browseId: 'VL' + playlistId };
    }

    function acceptAccountsList(json) {
        const channelId = parseChannelIdFromAccountsList(json);
        if (channelId) setUploadsInfoFromChannel(channelId);
    }

    function resolveUploadsInfo() {
        if (uploadsInfo) return Promise.resolve(uploadsInfo);
        if (uploadsInfoPromise) return uploadsInfoPromise;

        const sessionHeaders = session.getHeaders();
        if (!sessionHeaders.authorization && !sessionHeaders.cookie) {
            return Promise.resolve(null);
        }

        const headers = buildInnerTubeHeaders();
        const body = Buffer.from(JSON.stringify({ context: contextFromRequest(null) }), 'utf8');
        headers['content-length'] = body.length;

        uploadsInfoPromise = requestBuffer({
            hostname: 'www.youtube.com',
            port: 443,
            method: 'POST',
            path: '/youtubei/v1/account/accounts_list?prettyPrint=false',
            headers,
            body,
            timeoutMs: 10000
        }).then(result => {
            uploadsInfoPromise = null;
            if (result.statusCode === 200) {
                try {
                    acceptAccountsList(JSON.parse(result.text));
                } catch (error) {
                    // No channel information available.
                }
            }
            return uploadsInfo;
        }, () => {
            uploadsInfoPromise = null;
            return null;
        });

        return uploadsInfoPromise;
    }

    function handleAccountsListRequest({ request, response, hostname, port, bodyBuffer }) {
        const headers = Object.assign({}, request.headers, {
            'accept-encoding': 'identity',
            'content-length': bodyBuffer.length
        });
        requestBuffer({
            hostname,
            port,
            method: 'POST',
            path: request.url,
            headers,
            body: bodyBuffer,
            timeoutMs: 15000
        }).then(result => {
            if (result.statusCode === 200) {
                try {
                    acceptAccountsList(JSON.parse(result.text));
                } catch (error) {
                    // Not an accounts list response; forward unchanged.
                }
            }
            sendBufferedResponse(response, result);
        }, () => response.destroy());
    }

    function getTileVideoId(tile) {
        const contentId = tile && tile.contentId;
        if (!contentId || !VIDEO_ID_RE.test(contentId)) return '';
        let isVideoTile = tile.contentType === 'TILE_CONTENT_TYPE_VIDEO';
        try {
            if (tile.onSelectCommand && tile.onSelectCommand.watchEndpoint &&
                tile.onSelectCommand.watchEndpoint.videoId === contentId) {
                isVideoTile = true;
            }
        } catch (error) {
            // Ignore malformed tiles.
        }
        return isVideoTile ? contentId : '';
    }

    function applyTileInfo(tile, info) {
        try {
            tile.metadata = tile.metadata || {};
            const metadata = tile.metadata.tileMetadataRenderer = tile.metadata.tileMetadataRenderer || {};
            if (!metadata.title || !metadata.title.simpleText) {
                metadata.title = { simpleText: info.title };
            }
            if (info.badge) {
                let hasBadge = false;
                const lines = metadata.lines || [];
                for (const line of lines) {
                    const items = (line.lineRenderer && line.lineRenderer.items) || [];
                    for (const item of items) {
                        const badge = item.lineItemRenderer && item.lineItemRenderer.badge &&
                            item.lineItemRenderer.badge.metadataBadgeRenderer;
                        if (badge && String(badge.label || '').toLowerCase() === String(info.badge).toLowerCase()) {
                            hasBadge = true;
                        }
                    }
                }
                if (!hasBadge) {
                    metadata.lines = metadata.lines || [];
                    metadata.lines.push({
                        lineRenderer: {
                            items: [{
                                lineItemRenderer: {
                                    badge: {
                                        metadataBadgeRenderer: {
                                            style: 'BADGE_STYLE_TYPE_SIMPLE',
                                            label: info.badge
                                        }
                                    }
                                }
                            }]
                        }
                    });
                }
            }
        } catch (error) {
            // Ignore malformed tile metadata.
        }
    }

    function extractVideoMetadata(json, videoId) {
        let title = '';
        let badge = '';
        function walk(node) {
            if (!node || typeof node !== 'object' || title) return;
            if (Array.isArray(node)) {
                for (const item of node) walk(item);
                return;
            }
            if (node.videoMetadataRenderer && node.videoMetadataRenderer.videoId === videoId) {
                const metadata = node.videoMetadataRenderer;
                try {
                    if (metadata.title) {
                        title = metadata.title.simpleText ||
                            (metadata.title.runs ? metadata.title.runs.map(run => run.text || '').join('') : '');
                    }
                } catch (error) {
                    // Ignore malformed titles.
                }
                try {
                    if (Array.isArray(metadata.badges)) {
                        for (const entry of metadata.badges) {
                            const badgeRenderer = entry && entry.metadataBadgeRenderer;
                            if (badgeRenderer && badgeRenderer.label) {
                                badge = String(badgeRenderer.label);
                                if (badge.toLowerCase().indexOf('private') === 0) break;
                            }
                        }
                    }
                } catch (error) {
                    // Ignore malformed badges.
                }
                return;
            }
            const keys = Object.keys(node);
            for (const key of keys) {
                walk(node[key]);
                if (title) return;
            }
        }
        walk(json);
        return { title, badge };
    }

    function fetchVideoMetadata(videoId, context) {
        const headers = buildInnerTubeHeaders();
        const body = Buffer.from(JSON.stringify({ context: context || contextFromRequest(null), videoId }), 'utf8');
        headers['content-length'] = body.length;
        return requestBuffer({
            hostname: 'www.youtube.com',
            port: 443,
            method: 'POST',
            path: '/youtubei/v1/next?prettyPrint=false',
            headers,
            body,
            timeoutMs: 12000
        }).then(result => {
            let json = null;
            try {
                json = JSON.parse(result.text);
            } catch (error) {
                // Fall back to the generic private title below.
            }
            if (json) {
                const metadata = extractVideoMetadata(json, videoId);
                if (metadata.title) return metadata;
            }
            return { title: 'Private video', badge: 'Private' };
        }, () => ({ title: 'Private video', badge: 'Private' }));
    }

    function enrichVideoTiles(json, requestContext) {
        return new Promise(resolve => {
            const queued = Object.create(null);
            const videoIds = [];

            function walk(node) {
                if (!node || typeof node !== 'object') return;
                if (Array.isArray(node)) {
                    for (const item of node) walk(item);
                    return;
                }
                if (node.tileRenderer) {
                    const tile = node.tileRenderer;
                    const videoId = getTileVideoId(tile);
                    if (videoId) {
                        let hasTitle = false;
                        try {
                            hasTitle = !!(tile.metadata.tileMetadataRenderer.title.simpleText);
                        } catch (error) {
                            hasTitle = false;
                        }
                        if (!hasTitle) {
                            if (titleCache[videoId]) {
                                applyTileInfo(tile, titleCache[videoId]);
                            } else {
                                if (!queued[videoId]) {
                                    queued[videoId] = [];
                                    videoIds.push(videoId);
                                }
                                queued[videoId].push(tile);
                            }
                        }
                    }
                }
                const keys = Object.keys(node);
                for (const key of keys) {
                    if (key !== 'tileRenderer') walk(node[key]);
                }
            }

            walk(json);
            if (!videoIds.length) {
                resolve();
                return;
            }

            const context = requestContext || contextFromRequest(null);
            let index = 0;
            function next() {
                if (index >= videoIds.length) {
                    resolve();
                    return;
                }
                const videoId = videoIds[index++];
                fetchVideoMetadata(videoId, context).then(info => {
                    if (Object.keys(titleCache).length >= MAX_TITLE_CACHE) {
                        delete titleCache[Object.keys(titleCache)[0]];
                    }
                    titleCache[videoId] = info;
                    for (const tile of queued[videoId]) applyTileInfo(tile, info);
                    next();
                }, next);
            }
            next();
        });
    }

    function patchLibraryTiles(json, uploadsBrowseId) {
        function walk(node) {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
                for (const item of node) walk(item);
                return;
            }
            if (node.tileRenderer && node.tileRenderer.contentId === 'FEmy_videos') {
                try {
                    const endpoint = node.tileRenderer.onSelectCommand.browseEndpoint;
                    if (endpoint) {
                        endpoint.browseId = uploadsBrowseId;
                        delete endpoint.params;
                        delete endpoint.continuation;
                    }
                } catch (error) {
                    // Ignore tiles without a browse endpoint.
                }
            }
            const keys = Object.keys(node);
            for (const key of keys) walk(node[key]);
        }
        walk(json);
    }

    function recordContinuations(json) {
        const now = Date.now();
        function addToken(token) {
            if (typeof token !== 'string' || !token) return;
            const decoded = safeDecode(token);
            continuations[token] = now;
            if (decoded !== token) continuations[decoded] = now;
        }
        function walk(node) {
            if (!node || typeof node !== 'object') return;
            if (Array.isArray(node)) {
                for (const item of node) walk(item);
                return;
            }
            if (node.nextContinuationData && node.nextContinuationData.continuation) {
                addToken(node.nextContinuationData.continuation);
            }
            if (node.continuationCommand && node.continuationCommand.token) {
                addToken(node.continuationCommand.token);
            }
            const keys = Object.keys(node);
            for (const key of keys) walk(node[key]);
        }
        walk(json);

        const tokens = Object.keys(continuations);
        for (const token of tokens) {
            if (now - continuations[token] > CONTINUATION_MAX_AGE_MS) {
                delete continuations[token];
            }
        }
        const remaining = Object.keys(continuations);
        if (remaining.length > MAX_CONTINUATIONS) {
            remaining.sort((a, b) => continuations[a] - continuations[b]);
            for (const token of remaining.slice(0, remaining.length - MAX_CONTINUATIONS)) {
                delete continuations[token];
            }
        }
    }

    function isKnownUploadContinuation(token) {
        if (typeof token !== 'string' || !token) return false;
        const now = Date.now();
        const decoded = safeDecode(token);
        return ((continuations[token] && now - continuations[token] < CONTINUATION_MAX_AGE_MS) ||
            (continuations[decoded] && now - continuations[decoded] < CONTINUATION_MAX_AGE_MS));
    }

    function handleBrowseRequest({ request, response, hostname, port, bodyBuffer, parsed }) {
        if (!parsed) {
            forwardRequest(request, response, hostname, port, bodyBuffer);
            return;
        }

        const browseId = parsed.browseId || '';
        const continuation = parsed.continuation || '';
        const isMyVideos = browseId === 'FEmy_videos';
        const isLibrary = browseId === 'FElibrary';
        const continuationKnown = isKnownUploadContinuation(continuation);

        const prepare = (isMyVideos || isLibrary) ? resolveUploadsInfo() : Promise.resolve(uploadsInfo);
        prepare.then(info => {
            const uploadsBrowseId = info && info.browseId;
            let forwardBody = bodyBuffer;
            const forwardHeaders = Object.assign({}, request.headers, {
                'accept-encoding': 'identity',
                'content-length': bodyBuffer.length
            });
            let enrichVideos = false;
            let patchLibraryTile = false;

            if (isMyVideos && uploadsBrowseId) {
                const rewritten = Object.assign({}, parsed, { browseId: uploadsBrowseId });
                delete rewritten.params;
                delete rewritten.continuation;
                forwardBody = Buffer.from(JSON.stringify(rewritten), 'utf8');
                delete forwardHeaders['content-encoding'];
                forwardHeaders['content-length'] = forwardBody.length;
                enrichVideos = true;
            } else if (isLibrary && uploadsBrowseId) {
                patchLibraryTile = true;
            } else if (uploadsBrowseId && browseId === uploadsBrowseId) {
                enrichVideos = true;
            } else if (continuationKnown) {
                enrichVideos = true;
            }

            requestBuffer({
                hostname,
                port,
                method: 'POST',
                path: request.url,
                headers: forwardHeaders,
                body: forwardBody,
                timeoutMs: 20000
            }).then(result => {
                if (result.statusCode !== 200 || (!enrichVideos && !patchLibraryTile)) {
                    sendBufferedResponse(response, result);
                    return;
                }
                let json = null;
                try {
                    json = JSON.parse(result.text);
                } catch (error) {
                    sendBufferedResponse(response, result);
                    return;
                }
                if (patchLibraryTile && uploadsBrowseId) {
                    patchLibraryTiles(json, uploadsBrowseId);
                }
                if (enrichVideos) {
                    recordContinuations(json);
                }
                const sendResult = () => sendJsonResponse(response, result.statusCode, JSON.stringify(json));
                if (!enrichVideos) {
                    sendResult();
                    return;
                }
                enrichVideoTiles(json, parsed.context).then(sendResult, sendResult);
            }, () => response.destroy());
        });
    }

    return {
        acceptAccountsList,
        handleAccountsListRequest,
        handleBrowseRequest
    };
}

module.exports = createLibraryIntegration;
