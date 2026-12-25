"use strict";

const fs = require('fs');
const http = require('http');
const { getHttpsModule } = require('./httpsModule.js');
const net = require('net');
const tls = require('tls');
const forge = require('node-forge');
const url = require('url');
const createTvSession = require('./tvSession.js');
const createPlayerRewrite = require('./playerRewrite.js');
const createLibraryIntegration = require('./libraryTiles.js');
const tvPagePatch = require('./tvPagePatch.js');
const { decompressBuffer, forwardRequest } = require('./httpUtils.js');

const proxyPort = 8101;

function startServer() {
    let caCertificate = null;
    let caPrivateKey = null;

    function loadCa() {
        if (caCertificate) return;
        caCertificate = forge.pki.certificateFromPem(
            fs.readFileSync('/home/owner/share/tizentube-ca.crt', 'utf8')
        );
        caPrivateKey = forge.pki.privateKeyFromPem(
            fs.readFileSync('/home/owner/share/tizentube-ca.key', 'utf8')
        );
    }

    function createHostCertificate(hostname) {
        loadCa();
        const keys = forge.pki.rsa.generateKeyPair(2048);
        const certificate = forge.pki.createCertificate();

        certificate.publicKey = keys.publicKey;
        certificate.serialNumber = Date.now().toString(16);
        certificate.validity.notBefore = new Date();
        certificate.validity.notAfter = new Date();
        certificate.validity.notAfter = new Date(
            certificate.validity.notBefore.getTime() + 397 * 24 * 60 * 60 * 1000
        );

        certificate.setSubject([{ name: 'commonName', value: hostname }]);
        certificate.setIssuer(caCertificate.subject.attributes);
        certificate.setExtensions([
            { name: 'basicConstraints', cA: false, critical: true },
            {
                name: 'keyUsage',
                digitalSignature: true,
                keyEncipherment: true,
                critical: true
            },
            { name: 'extKeyUsage', serverAuth: true },
            {
                name: 'subjectAltName',
                altNames: [{ type: 2, value: hostname }]
            },
            { name: 'subjectKeyIdentifier' },
            {
                name: 'authorityKeyIdentifier',
                keyIdentifier: caCertificate.generateSubjectKeyIdentifier().getBytes()
            }
        ]);

        certificate.sign(caPrivateKey, forge.md.sha256.create());

        return {
            key: forge.pki.privateKeyToPem(keys.privateKey),
            cert: forge.pki.certificateToPem(certificate) + forge.pki.certificateToPem(caCertificate)
        };
    }

    const hostCertificates = {};
    const CERT_CACHE_MAX_AGE_MS = 300 * 24 * 60 * 60 * 1000;
    const caCertFile = '/home/owner/share/tizentube-ca.crt';

    function loadCachedHostCertificate(hostname) {
        const cacheFile = `/home/owner/share/tizentube-cert-${hostname}.json`;
        try {
            const stat = fs.statSync(cacheFile);
            const fresh = Date.now() - stat.mtimeMs < CERT_CACHE_MAX_AGE_MS;
            const newerThanCa = !fs.existsSync(caCertFile) ||
                stat.mtimeMs >= fs.statSync(caCertFile).mtimeMs;
            if (fresh && newerThanCa) {
                const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
                if (saved.key && saved.cert) return saved;
            }
        } catch (error) {
            // No usable cached certificate.
        }
        return null;
    }

    function getHostCertificate(hostname) {
        if (hostCertificates[hostname]) return hostCertificates[hostname];

        let certificate = loadCachedHostCertificate(hostname);
        if (!certificate) {
            certificate = createHostCertificate(hostname);
            try {
                const cacheFile = `/home/owner/share/tizentube-cert-${hostname}.json`;
                fs.writeFileSync(cacheFile, JSON.stringify(certificate));
            } catch (error) {
                // Caching is best-effort; the in-memory certificate still works.
            }
        }
        hostCertificates[hostname] = certificate;
        return certificate;
    }

    function tunnel(hostname, port, clientSocket, initialData) {
        const targetSocket = net.connect(port, hostname, () => {
            clientSocket.write(
                'HTTP/1.1 200 Connection Established\r\n\r\n'
            );

            if (initialData.length) {
                targetSocket.write(initialData);
            }

            clientSocket.pipe(targetSocket);
            targetSocket.pipe(clientSocket);
        });

        targetSocket.on('error', () => clientSocket.destroy());
        clientSocket.on('error', () => targetSocket.destroy());
    }

    const session = createTvSession();
    const playerRewrite = createPlayerRewrite(session);
    const libraryIntegration = createLibraryIntegration(session);

    function handleInnerTubeRequest(request, response, hostname, port) {
        const chunks = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('error', () => {
            try {
                response.destroy();
            } catch (error) {
                // Ignore.
            }
        });
        request.on('end', () => {
            const bodyBuffer = Buffer.concat(chunks);
            let bodyText = '';
            try {
                bodyText = decompressBuffer(bodyBuffer, request.headers['content-encoding']).toString('utf8');
            } catch (error) {
                // Keep the raw request as-is if the body can't be decoded.
            }
            let parsed = null;
            try {
                parsed = JSON.parse(bodyText);
            } catch (error) {
                // Not JSON; forward unchanged below.
            }
            if (parsed && parsed.context) {
                session.rememberClientContext(parsed.context);
            }

            const requestPath = request.url.split('?')[0];
            if (requestPath === '/youtubei/v1/player') {
                playerRewrite.handlePlayerRequest({
                    request,
                    response,
                    hostname,
                    port,
                    bodyBuffer,
                    bodyText,
                    parsed
                });
            } else if (requestPath === '/youtubei/v1/browse') {
                libraryIntegration.handleBrowseRequest({
                    request,
                    response,
                    hostname,
                    port,
                    bodyBuffer,
                    bodyText,
                    parsed
                });
            } else if (requestPath === '/youtubei/v1/account/accounts_list') {
                libraryIntegration.handleAccountsListRequest({
                    request,
                    response,
                    hostname,
                    port,
                    bodyBuffer
                });
            } else {
                forwardRequest(request, response, hostname, port, bodyBuffer);
            }
        });
    }

    function mitm(hostname, port, clientSocket, initialData) {
        clientSocket.write(
            'HTTP/1.1 200 Connection Established\r\n\r\n'
        );

        const tlsServer = new tls.Server(
            getHostCertificate(hostname === 'www.youtube.com' || hostname === 'youtubei.googleapis.com' ? hostname : 'youtube.com')
        );

        tlsServer.on('secureConnection', clientTlsSocket => {
            const httpServer = http.createServer(
                (request, response) => {
                    session.captureHeaders(request.headers);

                    const requestPath = String(request.url).split('?')[0];
                    if (request.method === 'POST' && requestPath.indexOf('/youtubei/v1/') === 0) {
                        handleInnerTubeRequest(request, response, hostname, port);
                        return;
                    }

                    const isTvPath =
                        request.url === '/tv' ||
                        request.url.startsWith('/tv?');
                    const isTvConfig = request.url.indexOf('/tv_config') === 0;

                    const reqHeaders = Object.assign({}, request.headers);

                    if (isTvPath || isTvConfig) reqHeaders['accept-encoding'] = 'identity';

                    const httpsModule = getHttpsModule();

                    const targetRequest = httpsModule.request({
                        hostname,
                        port,
                        method: request.method,
                        path: request.url,
                        headers: reqHeaders,
                        servername: hostname,
                        rejectUnauthorized: true,
                        maxHeaderSize: 1024 * 1024
                    }, targetResponse => {
                        const headers = Object.assign({}, targetResponse.headers);

                        if (!isTvPath && !isTvConfig) {
                            response.writeHead(
                                targetResponse.statusCode,
                                headers
                            );

                            return targetResponse.pipe(response);
                        }

                        delete headers['content-security-policy'];
                        delete headers['content-security-policy-report-only'];
                        headers['content-security-policy'] = [
                            "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'",
                            'img-src * https://dearrow-thumb.ajay.app data: blob:',
                            'media-src * data: blob:',
                            "script-src * https://cdn.jsdelivr.net https://sponsor.ajay.app data: blob: 'unsafe-inline' 'unsafe-eval'",
                            "style-src * data: blob: 'unsafe-inline'",
                            'connect-src * https://cdn.jsdelivr.net https://sponsor.ajay.app https://dearrow-thumb.ajay.app',
                            'font-src * data:'
                        ].join('; ');

                        const chunks = [];

                        targetResponse.on('data', chunk => chunks.push(chunk));

                        targetResponse.on('end', () => {
                            let body = Buffer.concat(chunks).toString('utf8');

                            delete headers['content-length'];
                            delete headers['transfer-encoding'];
                            delete headers['content-encoding'];
                            delete headers['connection'];

                            // Force the JS player to fetch /youtubei/v1/player through this proxy instead of
                            // Cobalt's native onesie path.
                            body = body.replace(/html5_onesie(=|\\u003d)true/g, 'html5_onesie$1false');
                            if (body.indexOf('html5_disable_onesie=true') < 0) {
                                body = body.replace(/html5_onesie=false/g, 'html5_onesie=false&html5_disable_onesie=true');
                            }
                            if (body.indexOf('html5_disable_onesie\\u003dtrue') < 0) {
                                body = body.replace(/html5_onesie\\u003dfalse/g, 'html5_onesie\\u003dfalse\\u0026html5_disable_onesie\\u003dtrue');
                            }

                            if (isTvPath) {
                                body = body.replace(
                                    /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy(?:-Report-Only)?["'][^>]*>/gi,
                                    ''
                                );

                                body = body.replace('</body>', `<script>${tvPagePatch}</script><script src="https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js?ver=${Date.now()}"></script></body>`);
                            }

                            headers['content-length'] = Buffer.byteLength(body, 'utf8');
                            headers['connection'] = 'close';
                            headers['content-encoding'] = 'identity';

                            response.writeHead(
                                targetResponse.statusCode,
                                headers
                            );

                            response.end(body);
                        });
                    });

                    targetRequest.on('error', error => {
                        response.destroy();
                    });

                    request.pipe(targetRequest);
                }
            );

            httpServer.emit('connection', clientTlsSocket);
        });

        tlsServer.on('tlsClientError', () => {
            clientSocket.destroy();
        });

        if (initialData && initialData.length) {
            clientSocket.unshift(initialData);
        }

        tlsServer.emit('connection', clientSocket);
    }

    const proxyServer = http.createServer((request, response) => {
        const requestPath = String(request.url).split('?')[0];
        if (requestPath === '/__tizentube/ping') {
            response.writeHead(200, {
                'content-type': 'text/plain',
                'content-length': 2,
                'cache-control': 'no-store',
                'connection': 'close'
            });
            response.end('ok');
            return;
        }

        const targetUrl = url.parse(request.url);

        const targetRequest = http.request({
            hostname: targetUrl.hostname,
            port: targetUrl.port || 80,
            method: request.method,
            path: targetUrl.pathname + targetUrl.search,
            headers: request.headers
        }, targetResponse => {
            response.writeHead(
                targetResponse.statusCode,
                targetResponse.headers
            );

            targetResponse.pipe(response);
        });

        targetRequest.on('error', () => response.destroy());
        request.pipe(targetRequest);
    });

    proxyServer.on('error', error => {
        if (error && error.code === 'EADDRINUSE') {
            // Another TizenTube proxy (for example, the TizenTube Starter copy) already owns the port.
            // Stay alive but idle instead of crash-looping.
            setInterval(() => {}, 600000);
            return;
        }
        throw error;
    });

    proxyServer.on('connect', (request, clientSocket, initialData) => {
        const reqUrl = request.url.split(':');
        const hostname = reqUrl[0];
        const port = reqUrl[1] || 443;

        if ((hostname !== 'youtube.com' && !hostname.endsWith('.youtube.com') && hostname !== 'youtubei.googleapis.com') ||
            hostname.endsWith('.c.youtube.com')) {
            return tunnel(
                hostname,
                Number(port),
                clientSocket,
                initialData
            );
        }

        mitm(
            hostname,
            Number(port),
            clientSocket,
            initialData
        );
    });

    proxyServer.listen(proxyPort, '0.0.0.0', () => {
        // Generate (or load from cache) the host certificates after the port is open. Connections that
        // arrive while the first key generation is still running wait in the listen backlog.
        setTimeout(() => {
            try {
                getHostCertificate('www.youtube.com');
                getHostCertificate('youtube.com');
                getHostCertificate('youtubei.googleapis.com');
            } catch (error) {
                console.error('Failed to prepare host certificates:', error);
            }
        }, 0);
    });
}

module.exports = startServer;
