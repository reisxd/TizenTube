// The TizenBrew-way of TizenTube. Uses CDP and SDB to inject the userscript.

const adbhost = require('adbhost');
const CDP = require('chrome-remote-interface');
const fetch = require('node-fetch');


var isConnecting = false;
const isTizen3 = tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version').startsWith('3.0');

function connectToDebugger(host, port, args) {
    fetch(`http://${host}:${port}`).then(_ => {
        CDP({ host, port, local: true }, client => {
            isConnecting = false;
            client.Runtime.enable();
            client.Page.enable();

            client.on('Runtime.executionContextCreated', m => {
                fetch('https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js').then(res => res.text()).then(modFile => {
                    client.Runtime.evaluate({ expression: modFile, contextId: m.context.id });
                }).catch(e => {
                    client.Runtime.evaluate({ expression: 'alert("Failed to request to JSDelivr CDN.")', contextId: m.context.id });
                });
            });

            client.Page.navigate({ url: `https://youtube.com/tv?additionalDataUrl=http%3A%2F%2Flocalhost%3A8085%2Fdial%2Fapps%2FYouTube${args ? `&${args}` : ''}` });

            client.Page.setBypassCSP({ enabled: true });
        })
    }).catch(e => {
        return setTimeout(() => connectToDebugger(host, port, args), 100);
    })
}

function canConnectToDaemon() {
    return fetch('http://127.0.0.1:8001/api/v2/').then(res => res.json())
        .then(json => {
            return { canConnectToDaemon: (json.device.developerIP === '127.0.0.1' || json.device.developerIP === '1.0.0.127') && json.device.developerMode === '1', ip: json.device.ip, isConnecting }
        }).catch(e => {
            return canConnectToDaemon();
        });
}

function startDebugger(args) {
    return canConnectToDaemon().then(res => {
        if (!res.canConnectToDaemon || isConnecting) return false;
        isConnecting = true;

        const client = adbhost.createConnection({ host: '127.0.0.1', port: 26101 });
        const socket = client._stream;
        let shell = null;
        let reply = '';
        let inspectorPort = 0;
        let closing = false;
        let forceClose = null;
        // Bound the SDB session: sdbd accepts one connection at a time, so a
        // session left open blocks every other SDB client (e.g. installers).
        let timeout = setTimeout(closeSdb, 8000);

        function closeSdb() {
            if (closing) return;
            closing = true;
            clearTimeout(timeout);
            if (!inspectorPort) isConnecting = false;
            if (socket.destroyed || !socket.writable) {
                socket.destroy();
                return;
            }
            // Close the logical SDB stream before ending the TCP connection.
            if (shell && shell.remoteId() > 0) {
                const closeCommand = Buffer.from('CLSE').readUInt32LE(0);
                client._writePacket(closeCommand, shell.localId(), shell.remoteId());
            }
            forceClose = setTimeout(() => socket.destroy(), 500);
            socket.end();
        }

        socket.once('error', () => socket.destroy());
        socket.once('close', () => {
            clearTimeout(timeout);
            clearTimeout(forceClose);
            if (!inspectorPort) isConnecting = false;
        });
        socket.once('connect', () => {
            const packageId = tizen.application.getAppInfo().packageId;
            shell = client.createStream(`shell:0 debug ${packageId}.TizenTubeStandalone${isTizen3 ? ' 0' : ''}`);
            shell.once('error', closeSdb);
            shell.on('data', (data) => {
                if (closing || inspectorPort) return;
                // The reply may arrive in pieces; wait for a complete port number.
                reply = (reply + data.toString()).slice(-4096);
                const match = /port\s*:\s*(\d{1,5})\b/i.exec(reply);
                if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return;

                inspectorPort = Number(match[1]);
                connectToDebugger(res.ip, inspectorPort, args);
                clearTimeout(timeout);
                // Give the inspector a moment to attach, then release SDB.
                timeout = setTimeout(closeSdb, 1000);
            });
        });

        return true;
    });
}

module.exports = {
    startDebugger,
    canConnectToDaemon
};