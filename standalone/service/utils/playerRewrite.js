"use strict";

const { requestBuffer, forwardRequest } = require('./httpUtils.js');

const VISIONOS_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

function createPlayerRewrite(session) {
    function buildVisionosHeaders(visitorData, withCookie) {
        const headers = {
            'content-type': 'application/json',
            'user-agent': VISIONOS_USER_AGENT,
            'accept': '*/*',
            'accept-language': 'en-US,en;q=0.9',
            'accept-encoding': 'identity',
            'x-youtube-client-name': '101',
            'x-youtube-client-version': '1.02',
            'x-goog-api-format-version': '2',
            'origin': 'https://www.youtube.com',
            'referer': 'https://www.youtube.com/'
        };
        if (visitorData) headers['x-goog-visitor-id'] = visitorData;
        if (withCookie) {
            const cookie = session.getHeaders().cookie;
            if (cookie) headers.cookie = cookie;
        }
        return headers;
    }

    function buildVisionosBody(parsedBody, visitorData) {
        const originalClient = (parsedBody.context && parsedBody.context.client) || {};
        return {
            context: {
                client: {
                    clientName: 'VISIONOS',
                    clientVersion: '1.02',
                    deviceMake: 'Apple',
                    deviceModel: 'RealityDevice17,1',
                    userAgent: VISIONOS_USER_AGENT,
                    osName: 'visionOS',
                    osVersion: '26.5.23O471',
                    hl: originalClient.hl || 'en',
                    gl: originalClient.gl || 'US',
                    visitorData: visitorData || ''
                }
            },
            videoId: parsedBody.videoId,
            contentCheckOk: true,
            racyCheckOk: true
        };
    }

    function buildAuthHeaders(mode, visitorData) {
        const sessionHeaders = session.getHeaders();
        const headers = buildVisionosHeaders(visitorData, false);
        function copyHeader(name) {
            if (sessionHeaders[name]) headers[name] = sessionHeaders[name];
        }
        if (mode === 'bearer' || mode === 'all') copyHeader('authorization');
        if (mode === 'cookie' || mode === 'all') copyHeader('cookie');
        if (mode === 'all') {
            copyHeader('x-goog-authuser');
            copyHeader('x-youtube-bootstrap-logged-in');
            copyHeader('x-youtube-lava-device-context');
            copyHeader('x-youtube-identity-token');
        }
        return headers;
    }

    function runVisionosRequest(headers, body) {
        const payload = Buffer.from(JSON.stringify(body), 'utf8');
        headers['content-length'] = payload.length;
        return requestBuffer({
            hostname: 'www.youtube.com',
            port: 443,
            method: 'POST',
            path: '/youtubei/v1/player?prettyPrint=false',
            headers,
            body: payload,
            timeoutMs: 12000
        }).then(result => {
            let json = null;
            try {
                json = JSON.parse(result.text);
            } catch (error) {
                // Not JSON; treat as a failed attempt.
            }
            const playability = json && json.playabilityStatus ? json.playabilityStatus.status : null;
            const hasFormats = !!(json && json.streamingData && Array.isArray(json.streamingData.adaptiveFormats) &&
                json.streamingData.adaptiveFormats.length > 0);
            const ok = result.statusCode === 200 && hasFormats && (!json.playabilityStatus || playability === 'OK');
            return { ok, playability, json };
        }, () => ({ ok: false, playability: null, json: null }));
    }

    function fetchVisitorData(videoId) {
        return requestBuffer({
            hostname: 'www.youtube.com',
            port: 443,
            method: 'GET',
            path: '/watch?v=' + encodeURIComponent(videoId || '') + '&hl=en&gl=US',
            headers: {
                'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
                'accept': 'text/html,application/xhtml+xml',
                'accept-language': 'en-US,en;q=0.9',
                'accept-encoding': 'identity',
                'cookie': 'CONSENT=YES+cb.20240101-00-p0.en+FX+111; SOCS=CAI'
            },
            timeoutMs: 9000
        }).then(result => {
            const match = result.text.match(/"visitorData":"([^"]+)"/);
            return match ? match[1] : '';
        }, () => '');
    }

    function tryVisionos(originalHeaders, parsedBody) {
        const originalClient = (parsedBody.context && parsedBody.context.client) || {};
        const sessionVisitor = session.getHeaders()['x-goog-visitor-id'] || '';
        const originalVisitor = originalClient.visitorData || sessionVisitor;

        return runVisionosRequest(
            buildVisionosHeaders(originalVisitor, false),
            buildVisionosBody(parsedBody, originalVisitor)
        ).then(firstAttempt => {
            if (firstAttempt.ok) return firstAttempt;
            // Private and other signed-in-only videos are rejected for anonymous clients. The TV's OAuth
            // token is accepted by the TVHTML5 client, so replay the original signed-in request instead.
            if (originalHeaders && originalHeaders.authorization && firstAttempt.playability &&
                firstAttempt.playability !== 'OK') {
                return null;
            }

            return fetchVisitorData(parsedBody.videoId).then(freshVisitor => {
                const authVisitor = freshVisitor || originalVisitor || sessionVisitor;
                const attempts = [
                    () => runVisionosRequest(buildVisionosHeaders(freshVisitor, false), buildVisionosBody(parsedBody, freshVisitor)),
                    () => runVisionosRequest(buildVisionosHeaders(freshVisitor, true), buildVisionosBody(parsedBody, freshVisitor)),
                    () => runVisionosRequest(buildVisionosHeaders(originalVisitor, true), buildVisionosBody(parsedBody, originalVisitor)),
                    () => runVisionosRequest(buildAuthHeaders('bearer', authVisitor), buildVisionosBody(parsedBody, authVisitor)),
                    () => runVisionosRequest(buildAuthHeaders('all', authVisitor), buildVisionosBody(parsedBody, authVisitor)),
                    () => runVisionosRequest(buildAuthHeaders('cookie', authVisitor), buildVisionosBody(parsedBody, authVisitor)),
                    () => {
                        const headers = Object.assign({}, originalHeaders);
                        delete headers['content-length'];
                        delete headers['content-encoding'];
                        headers['content-type'] = 'application/json';
                        headers['x-youtube-client-name'] = '101';
                        headers['x-youtube-client-version'] = '1.02';
                        return runVisionosRequest(headers, buildVisionosBody(parsedBody, authVisitor));
                    }
                ];

                function next(index) {
                    if (index >= attempts.length) return Promise.resolve(null);
                    return attempts[index]().then(result => result.ok ? result : next(index + 1));
                }

                return next(0);
            });
        });
    }

    function transformPlayerResponse(json) {
        if (!json || !json.streamingData) return json;
        // Keep serverAbrStreamingUrl and all formats; only remove the manifest URLs that would make
        // Cobalt bypass the SABR/direct stream selection.
        delete json.streamingData.hlsManifestUrl;
        delete json.streamingData.dashManifestUrl;
        delete json.streamingData.probeUrl;
        return json;
    }

    function handlePlayerRequest({ request, response, hostname, port, bodyBuffer, parsed }) {
        if (!parsed || !parsed.videoId) {
            forwardRequest(request, response, hostname, port, bodyBuffer);
            return;
        }
        tryVisionos(request.headers, parsed).then(result => {
            if (result && result.ok && result.json) {
                const body = Buffer.from(JSON.stringify(transformPlayerResponse(result.json)), 'utf8');
                response.writeHead(200, {
                    'content-type': 'application/json; charset=utf-8',
                    'content-length': body.length,
                    'cache-control': 'no-store',
                    'connection': 'close'
                });
                response.end(body);
            } else {
                forwardRequest(request, response, hostname, port, bodyBuffer);
            }
        });
    }

    return { handlePlayerRequest };
}

module.exports = createPlayerRewrite;
