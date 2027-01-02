"use strict";

const fs = require('fs');
const http = require('http');
const ogHttps = require('https');
const https = require('./https.js');
const net = require('net');
const tls = require('tls');
const forge = require('node-forge');
const url = require('url');

const proxyPort = 8101;
const CERT_RENEW_MARGIN_MS = 7 * 24 * 60 * 60 * 1000;

function startServer() {
    const caCertificate = forge.pki.certificateFromPem(
        fs.readFileSync('/home/owner/share/tizentube-ca.crt', 'utf8')
    );

    const caPrivateKey = forge.pki.privateKeyFromPem(
        fs.readFileSync('/home/owner/share/tizentube-ca.key', 'utf8')
    );

    function createHostCertificate(hostname) {
        const cachePath = `/home/owner/share/tizentube-host-${hostname}.json`;
        try {
            if (fs.existsSync(cachePath)) {
                const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                if (
                    cached &&
                    typeof cached.key === 'string' &&
                    typeof cached.cert === 'string' &&
                    cached.caSerial === caCertificate.serialNumber &&
                    typeof cached.expiresAt === 'number' &&
                    cached.expiresAt > Date.now() + CERT_RENEW_MARGIN_MS
                ) {
                    return { key: cached.key, cert: cached.cert };
                }
            }
        } catch (e) {}

        const keys = forge.pki.rsa.generateKeyPair(2048);
        const certificate = forge.pki.createCertificate();

        certificate.publicKey = keys.publicKey;
        certificate.serialNumber = Date.now().toString(16);
        certificate.validity.notBefore = new Date();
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

        const result = {
            key: forge.pki.privateKeyToPem(keys.privateKey),
            cert: forge.pki.certificateToPem(certificate) + forge.pki.certificateToPem(caCertificate)
        };

        try {
            fs.writeFileSync(
                cachePath,
                JSON.stringify({
                    caSerial: caCertificate.serialNumber,
                    expiresAt: certificate.validity.notAfter.getTime(),
                    key: result.key,
                    cert: result.cert
                })
            );
        } catch (e) {}

        return result;
    }

    function tunnel(hostname, port, clientSocket, initialData) {
        try { clientSocket.setNoDelay(true); } catch (e) {}
        const targetSocket = net.connect(port, hostname, () => {
            try { targetSocket.setNoDelay(true); } catch (e) {}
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

    const ytCertWWW = createHostCertificate('www.youtube.com');
    const ytCert = createHostCertificate('youtube.com');

    const httpsModule = parseInt(process.version.split('.')[0].replace('v', ''), 10) >= 13 ? ogHttps : https;
    const ytAgent = httpsModule.Agent
        ? new httpsModule.Agent({ keepAlive: true, maxSockets: 16, keepAliveMsecs: 30000 })
        : undefined;

    const secureContextWWW = tls.createSecureContext(ytCertWWW);
    const secureContextRoot = tls.createSecureContext(ytCert);

    const mitmHttpServer = http.createServer(
        (request, response) => {
            const hostname = request.socket.__ttHostname || 'www.youtube.com';
            const port = request.socket.__ttPort || 443;
            const isTvPath =
                request.url === '/tv' ||
                request.url.startsWith('/tv?');

            const reqHeaders = Object.assign({}, request.headers);

            if (isTvPath) reqHeaders['accept-encoding'] = 'identity';

            const reqOpts = {
                hostname,
                port,
                method: request.method,
                path: request.url,
                headers: reqHeaders,
                servername: hostname,
                rejectUnauthorized: true,
                maxHeaderSize: 1024 * 1024
            };
            if (ytAgent) reqOpts.agent = ytAgent;

            const targetRequest = httpsModule.request(reqOpts, targetResponse => {
                const headers = Object.assign({}, targetResponse.headers);

                if (!isTvPath) {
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

                    body = body.replace(
                        /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy(?:-Report-Only)?["'][^>]*>/gi,
                        ''
                    );

                    body = body.replace('</body>', `<script src="https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js?ver=${Date.now()}"></script></body>`);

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

            targetRequest.on('error', () => {
                response.destroy();
            });

            // The TV left before the end: give the connection back to the agent.
            response.on('close', () => {
                if (ytAgent && !response.writableFinished) targetRequest.destroy();
            });

            request.pipe(targetRequest);
        }
    );

    const mitmTlsServer = new tls.Server({
        key: ytCertWWW.key,
        cert: ytCertWWW.cert,
        SNICallback(servername, cb) {
            cb(null, servername === 'www.youtube.com' ? secureContextWWW : secureContextRoot);
        }
    });

    mitmTlsServer.on('secureConnection', clientTlsSocket => {
        try { clientTlsSocket.setNoDelay(true); } catch (e) {}
        const raw = clientTlsSocket._parent || clientTlsSocket;
        clientTlsSocket.__ttHostname = clientTlsSocket.servername || raw.__ttHost || 'www.youtube.com';
        clientTlsSocket.__ttPort = raw.__ttPort || 443;
        mitmHttpServer.emit('connection', clientTlsSocket);
    });

    mitmTlsServer.on('tlsClientError', (_err, clientSocket) => {
        try { clientSocket.destroy(); } catch (e) {}
    });

    function mitm(hostname, port, clientSocket, initialData) {
        try { clientSocket.setNoDelay(true); } catch (e) {}
        clientSocket.__ttHost = hostname;
        clientSocket.__ttPort = port;
        clientSocket.write(
            'HTTP/1.1 200 Connection Established\r\n\r\n'
        );

        if (initialData && initialData.length) {
            clientSocket.unshift(initialData);
        }

        mitmTlsServer.emit('connection', clientSocket);
    }

    const proxyServer = http.createServer((request, response) => {
        if (request.url === '/tizentube/ready' && request.method === 'GET') {
            response.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
            response.end('TizenTube proxy ready');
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

    proxyServer.on('connect', (request, clientSocket, initialData) => {
        const reqUrl = request.url.split(':');
        const hostname = reqUrl[0];
        const port = reqUrl[1] || 443;

        if (hostname !== 'youtube.com' && hostname !== 'www.youtube.com') {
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

    return proxyServer.listen(proxyPort, '0.0.0.0');
}

module.exports = startServer;
