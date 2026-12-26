const { string } = require('rollup-plugin-string');
const terser = require('@rollup/plugin-terser');
const getBabelOutputPlugin = require('@rollup/plugin-babel');
const { nodeResolve } = require('@rollup/plugin-node-resolve');
const commonjs = require('@rollup/plugin-commonjs');
const replace = require('@rollup/plugin-replace');
const json = require('@rollup/plugin-json');
const path = require('path');

const modsDir = path.resolve(__dirname, '../mods');

module.exports = {
    // Entry point is the TizenTube userscript entry (mods/ is NOT modified).
    input: path.resolve(modsDir, 'userScript.js'),
    output: {
        file: path.resolve(__dirname, 'userscript/userScript.js'),
        format: 'iife',
        name: 'TizenTubeUserscript',
        // External dependencies that aren't bundled. They must be made
        // available as globals in the WebView before the userscript runs.
        // See src/webview-host.js for the injection order.
        globals: {
            i18next: 'i18next',
            'qrcode-npm': 'qrcode',
            esprima: 'esprima',
            estraverse: 'estraverse',
        },
    },
    plugins: [
        json(),
        string({
            include: /\.css$/,
        }),
        nodeResolve({
            browser: true,
            preferBuiltins: false,
            // Resolve bare imports (e.g. 'i18next') from mods/node_modules if installed,
            // otherwise fall back to the vega-wrapper node_modules.
            modulesOnly: false,
        }),
        commonjs({
            include: [/node_modules/, /mods/],
            transformMixedEsModules: true,
        }),
        getBabelOutputPlugin({
            babelHelpers: 'bundled',
            presets: [
                ['@babel/preset-env', {
                    targets: 'Chrome 47',
                }],
            ],
        }),
        terser({
            ecma: '5',
            mangle: true,
        }),
        replace({
            '\\uFFFF': '\\u0000',
        }),
    ],
};
