'use strict';

import * as service from 'wrt:service';

const options = window.cobaltLaunchOptions;
const app = tizen.application.getCurrentApplication();
const status = document.createElement('p');
status.style.color = '#fff';
document.body.appendChild(status);

function launchApp(operation, appId, data) {
    return new Promise((resolve, reject) => {
        const control = new tizen.ApplicationControl(
            'http://tizen.org/appcontrol/operation/' + operation, null, null, null, data, 'SINGLE'
        );
        tizen.application.launchAppControl(control, appId, resolve, reject);
    });
}

function launchService(appId) {
    return new Promise(async (resolve, reject) => {
        try {
            if (!service.Service) {
                await service.startService(appId);
            } else new service.Service(appId).start();
            resolve();
        } catch (error) {
            reject(error);
        }
    });
}

async function readWifiAddress() {
    const network = await new Promise(resolve => {
        tizen.systeminfo.getPropertyValue('WIFI_NETWORK', resolve, () => resolve(null));
    }).catch(() => null);
    const address = String(network && network.ipAddress);
    const parts = address.split('.');
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255) ||
        /^(0\.|127\.|169\.254\.)/.test(address)) {
        return null;
    }
    return address;
}

async function proxyIsReady(proxy) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 750);
    try {
        const response = await fetch(proxy + '/tizentube/ready', { signal: controller.signal, cache: 'no-store' });
        return response.ok && await response.text() === 'TizenTube proxy ready';
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

async function selectProxy(wifiProxy) {
    const deadline = Date.now() + 15000;
    const preferred = wifiProxy || options.proxy;
    while (Date.now() < deadline) {
        if (await proxyIsReady(preferred)) return preferred;
        await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (wifiProxy && await proxyIsReady(options.proxy)) return options.proxy;
    throw new Error('The TizenTube proxy did not start. Reopen TizenTube to retry.');
}

async function restartPlayerIfProxyChanged(proxy) {
    const previousProxy = localStorage.getItem('raj:lastProxy');
    if (previousProxy === proxy) return;

    const contexts = await new Promise((resolve, reject) => {
        tizen.application.getAppsContext(resolve, reject);
    });
    const player = contexts.find(context => context.appId === options.player);
    if (!player) return;

    status.textContent = 'Restarting YouTube for ' + proxy + '…';
    await new Promise((resolve, reject) => {
        tizen.application.kill(player.id, resolve, error => {
            if (error.name === 'NotFoundError') resolve();
            else reject(new Error('Could not restart YouTube: ' + error.message));
        });
    });
}

async function start() {
    try {
        const address = await readWifiAddress();
        const wifiProxy = address && 'http://' + address + ':' + new URL(options.proxy).port;
        status.textContent = 'Starting the TizenTube proxy…';
        await launchService(app.appInfo.packageId + '.StandaloneService');
        const proxy = await selectProxy(wifiProxy);
        await restartPlayerIfProxyChanged(proxy);
        const flags = ' ' + options.flags.replace(/(^| )--proxy=\S+/, '$1--proxy=' + proxy);
        status.textContent = 'Opening YouTube…';
        await launchApp('default', options.player, [new tizen.ApplicationControlData('USERDATA', [flags])]);
        localStorage.setItem('raj:lastProxy', proxy);
        setTimeout(() => app.exit(), 1000);
    } catch (error) {
        status.textContent = error.message || String(error);
    }
}

start();
