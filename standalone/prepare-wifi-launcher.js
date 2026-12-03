const fs = require('node:fs');
const path = require('node:path');

const configPath = path.join(__dirname, 'config.xml');
const pagePath = path.join(__dirname, 'index.html');
const config = fs.readFileSync(configPath, 'utf8');
const page = fs.readFileSync(pagePath, 'utf8');
const nativeMetadata = /^ *<tizen:metadata key="http:\/\/samsung\.com\/tv\/metadata\/(pkgid|nativeID|native\.userdata)" value="([^"]*)"\/>\r?\n/gm;
const settings = Object.fromEntries(Array.from(config.matchAll(nativeMetadata), match => [match[1], match[2]]));
const bootstrap = /<script>[\s\S]*?<\/script>/;
const proxy = settings['native.userdata']?.match(/(?:^| )--proxy=(http:\/\/[^\s/:]+:\d+)(?= |$)/);
if (!settings.pkgid || !settings.nativeID || !proxy || !bootstrap.test(page)) {
    throw new Error('Prepare the Wi-Fi launcher from an unmodified Cobalt standalone project.');
}

const options = JSON.stringify({ player: settings.nativeID, flags: settings['native.userdata'], proxy: proxy[1] });
const script = '<script>window.cobaltLaunchOptions = ' + options.replace(/</g, '\\u003c') +
    ';</script>\n    <script src="wifi-launcher.js" defer></script>';
fs.writeFileSync(pagePath, page.replace(bootstrap, () => script));
const launchPrivilege = '<tizen:privilege name="http://tizen.org/privilege/application.launch"/>';
const restartPrivilege = '<tizen:privilege name="http://tizen.org/privilege/appmanager.kill"/>';
fs.writeFileSync(configPath, config.replace(nativeMetadata, '').replace(
    launchPrivilege, launchPrivilege + '\n    ' + restartPrivilege
));
