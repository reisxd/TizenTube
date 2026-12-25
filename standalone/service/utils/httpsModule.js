"use strict";

let cachedHttpsModule = null;

function getHttpsModule() {
    if (!cachedHttpsModule) {
        const major = parseInt(process.version.split('.')[0].replace('v', ''), 10);
        cachedHttpsModule = major >= 13 ? require('https') : require('./https.js');
    }
    return cachedHttpsModule;
}

module.exports = { getHttpsModule };
