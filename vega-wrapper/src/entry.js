// vega-wrapper/src/entry.js
// React Native entry point for the vega-wrapper (Amazon Fire TV).
// Renders the TizenTubeWebView which loads https://www.youtube.com/tv and
// injects the TizenTube SponsorBlock/DeArrow/adblock patches.

import { AppRegistry } from 'react-native';
import TizenTubeWebView from './webview-host';

AppRegistry.registerComponent('TizenTubeVegaWrapper', () => TizenTubeWebView);

export default TizenTubeWebView;
