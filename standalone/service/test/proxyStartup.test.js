// Proves port 8101 accepts connections while the host certificate is still being generated.
// Run: node test/proxyStartup.test.js (needs port 8101 free). Keygen is slowed to mimic a TV CPU.
const assert = require('assert');
const { spawn } = require('child_process');
const net = require('net');
const tls = require('tls');
const forge = require('node-forge');

const KEYGEN_DELAY_MS = 2000;

function runServer() {
    const fs = require('fs');
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const ca = forge.pki.createCertificate();
    ca.publicKey = keys.publicKey;
    ca.serialNumber = '01';
    ca.validity.notBefore = new Date();
    ca.validity.notAfter = new Date(Date.now() + 86400000);
    ca.setSubject([{ name: 'commonName', value: 'TizenTube Proxy CA' }]);
    ca.setIssuer([{ name: 'commonName', value: 'TizenTube Proxy CA' }]);
    ca.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectKeyIdentifier' }]);
    ca.sign(keys.privateKey, forge.md.sha256.create());
    const caFiles = {
        '/home/owner/share/tizentube-ca.crt': forge.pki.certificateToPem(ca),
        '/home/owner/share/tizentube-ca.key': forge.pki.privateKeyToPem(keys.privateKey)
    };
    const readFileSync = fs.readFileSync;
    fs.readFileSync = (file, ...rest) => caFiles[file] || readFileSync(file, ...rest);

    const generateKeyPair = forge.pki.rsa.generateKeyPair;
    forge.pki.rsa.generateKeyPair = (...args) => {
        const end = Date.now() + KEYGEN_DELAY_MS;
        while (Date.now() < end);
        return generateKeyPair(...args);
    };

    process.send({ ca: caFiles['/home/owner/share/tizentube-ca.crt'] });
    require('../utils/cobaltProxyServer.js')();
}

function waitForPort(started) {
    return new Promise(resolve => {
        const attempt = () => {
            const socket = net.connect(8101, '127.0.0.1', () => {
                socket.destroy();
                resolve(Date.now() - started);
            });
            socket.on('error', () => setTimeout(attempt, 20));
        };
        attempt();
    });
}

function mitmHandshake(caPem) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(8101, '127.0.0.1', () => {
            socket.write('CONNECT www.youtube.com:443 HTTP/1.1\r\nHost: www.youtube.com:443\r\n\r\n');
        });
        socket.once('data', reply => {
            assert.match(reply.toString(), /^HTTP\/1\.1 200/);
            const secure = tls.connect({ socket, servername: 'www.youtube.com', ca: caPem }, () => {
                const subject = secure.getPeerCertificate().subject.CN;
                secure.destroy();
                resolve(subject);
            });
            secure.on('error', reject);
        });
        socket.on('error', reject);
    });
}

async function runTest() {
    const server = spawn(process.execPath, [__filename, 'server'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    try {
        const { ca } = await new Promise(resolve => server.once('message', resolve));
        const started = Date.now();
        const portOpenMs = await waitForPort(started);
        const subject = await mitmHandshake(ca);
        const handshakeMs = Date.now() - started;
        console.log(`port open after ${portOpenMs} ms, www.youtube.com handshake after ${handshakeMs} ms`);
        assert.ok(portOpenMs < KEYGEN_DELAY_MS, `port opened after ${portOpenMs} ms, expected before keygen finishes (${KEYGEN_DELAY_MS} ms)`);
        assert.strictEqual(subject, 'www.youtube.com');
        console.log('PASS');
    } finally {
        server.kill();
    }
}

if (process.argv[2] === 'server') {
    runServer();
} else {
    runTest().catch(error => {
        console.error('FAIL:', error.message);
        process.exitCode = 1;
    });
}
