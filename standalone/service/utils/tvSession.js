"use strict";

// Keeps the signed-in TV session (headers and client context) in memory so the proxy can
// make signed-in InnerTube requests for private videos and the uploads library.
function createTvSession() {
    const headers = {};
    const capturedHeaderNames = [
        'authorization',
        'cookie',
        'x-goog-authuser',
        'x-youtube-bootstrap-logged-in',
        'x-youtube-lava-device-context',
        'x-youtube-identity-token',
        'x-goog-visitor-id',
        'x-youtube-client-name',
        'x-youtube-client-version',
        'user-agent'
    ];
    let clientContext = null;

    function captureHeaders(requestHeaders) {
        if (!requestHeaders) return;
        for (const name of capturedHeaderNames) {
            if (requestHeaders[name]) headers[name] = String(requestHeaders[name]);
        }
    }

    function rememberClientContext(context) {
        if (!context || !context.client || !context.client.clientName) return;
        try {
            clientContext = JSON.parse(JSON.stringify(context));
        } catch (error) {
            // Ignore malformed contexts.
        }
    }

    function getHeaders() {
        return headers;
    }

    function getClientContext() {
        if (!clientContext) return null;
        return JSON.parse(JSON.stringify(clientContext));
    }

    return {
        captureHeaders,
        rememberClientContext,
        getHeaders,
        getClientContext
    };
}

module.exports = createTvSession;
