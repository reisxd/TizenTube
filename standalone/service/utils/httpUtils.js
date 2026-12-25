"use strict";

const { getHttpsModule } = require('./httpsModule.js');

function decompressBuffer(buffer, contentEncoding) {
    const encoding = String(contentEncoding || 'identity').toLowerCase();
    try {
        if (encoding === 'gzip' || encoding === 'x-gzip') {
            return require('zlib').gunzipSync(buffer);
        }
        if (encoding === 'deflate') {
            return require('zlib').inflateSync(buffer);
        }
        if (encoding === 'br') {
            const zlib = require('zlib');
            if (zlib.brotliDecompressSync) return zlib.brotliDecompressSync(buffer);
        }
    } catch (error) {
        // Fall back to the raw body; the caller can still pass it through.
    }
    return buffer;
}

function requestBuffer(options) {
    return new Promise((resolve, reject) => {
        const httpsModule = getHttpsModule();
        const request = httpsModule.request({
            hostname: options.hostname,
            port: options.port || 443,
            method: options.method || 'POST',
            path: options.path,
            headers: options.headers,
            servername: options.hostname,
            rejectUnauthorized: true,
            maxHeaderSize: 1024 * 1024
        }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => {
                const raw = Buffer.concat(chunks);
                resolve({
                    statusCode: response.statusCode,
                    headers: response.headers,
                    raw,
                    text: decompressBuffer(raw, response.headers['content-encoding']).toString('utf8')
                });
            });
            response.on('error', reject);
        });
        request.on('error', reject);
        if (options.timeoutMs) {
            request.setTimeout(options.timeoutMs, () => {
                request.destroy(new Error('Request timed out'));
            });
        }
        if (options.body !== undefined && options.body !== null) {
            request.end(options.body);
        } else {
            request.end();
        }
    });
}

function forwardRequest(request, response, hostname, port, bodyBuffer, headersOverride) {
    const httpsModule = getHttpsModule();
    const headers = Object.assign({}, request.headers, headersOverride || {});
    if (bodyBuffer !== undefined && bodyBuffer !== null) {
        delete headers['transfer-encoding'];
        headers['content-length'] = bodyBuffer.length;
    }
    const targetRequest = httpsModule.request({
        hostname,
        port,
        method: request.method,
        path: request.url,
        headers,
        servername: hostname,
        rejectUnauthorized: true,
        maxHeaderSize: 1024 * 1024
    }, targetResponse => {
        response.writeHead(targetResponse.statusCode, targetResponse.headers);
        targetResponse.pipe(response);
    });
    targetRequest.on('error', () => response.destroy());
    if (bodyBuffer !== undefined && bodyBuffer !== null) {
        targetRequest.end(bodyBuffer);
    } else {
        targetRequest.end();
    }
}

function sendBufferedResponse(response, result) {
    const headers = Object.assign({}, result.headers);
    delete headers['transfer-encoding'];
    headers['content-length'] = result.raw.length;
    headers['connection'] = 'close';
    response.writeHead(result.statusCode, headers);
    response.end(result.raw);
}

function sendJsonResponse(response, statusCode, jsonText) {
    const body = Buffer.from(jsonText, 'utf8');
    response.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'no-store',
        'connection': 'close'
    });
    response.end(body);
}

module.exports = {
    decompressBuffer,
    requestBuffer,
    forwardRequest,
    sendBufferedResponse,
    sendJsonResponse
};
