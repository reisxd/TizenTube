import {WebView} from '@amazon-devices/webview';
import * as React from 'react';
import {useRef} from 'react';
import {View, StyleSheet} from 'react-native';
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen,
} from '@amazon-devices/react-native-kepler';
import {
  SslErrorData,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigationEvent,
} from '@amazon-devices/webview/dist/types/WebViewTypes';

export const App = () => {
  const webRef = useRef<any>(null);
  const injectTizenTube = () => {
    const label = (expr: string) =>
      "var d=document.getElementById('ttd')||document.body.appendChild(document.createElement('div'));d.id='ttd';d.style.cssText='position:fixed;top:40px;left:40px;z-index:2147483647;background:red;color:white;font-size:24px';d.textContent=" + expr + ";";
    const run = (js: string) => webRef.current?.injectJavaScript(js + ' true;');
    run(label("'TT: downloading'"));
    fetch('https://cdn.jsdelivr.net/npm/@foxreis/tizentube@1.15.2/dist/userScript.js')
      .then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(code => {
        run(label("'TT: injecting'"));
        run("window.__ttc='';");
        for (let i = 0; i < code.length; i += 50000) {
          run('window.__ttc+=' + JSON.stringify(code.slice(i, i + 50000)) + ';');
        }
        run('try {var r={createHTML:function(x){return x},createScript:function(x){return x},createScriptURL:function(x){return x}},c=window.__ttc;if(window.trustedTypes){var t;try{t=trustedTypes.createPolicy(\'default\',r)}catch(e){t=trustedTypes.createPolicy(\'tt\',r)}c=t.createScript(c)}(0,eval)(c);' + label("'TT: ran ' + window.__ttc.length") + '} catch (e) {' + label("'TT error: ' + e.message") + '}');
      })
      .catch(e => run(label(JSON.stringify('TT download failed: ' + e.message))));
  };
  // By default splash screen is shown in app launch, as the splash
  // screen images are bundled in this app (assets/raw/ folder)
  // Declare that application wants to extend splash screen lifecycle
  usePreventHideSplashScreen();
  const hideSplashScreenCallback = useHideSplashScreenCallback();
  return (
    <View style={styles.container}>
      <WebView
        ref={webRef}
        style={styles.webview}
        allowSystemKeyEvents
        allowsDefaultMediaControl
        domStorageEnabled
        hasTVPreferredFocus
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        mixedContentMode="compatibility"
        // thirdPartyCookiesEnabled
        userAgent="Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36"
        source={{
          // headers: {},
          uri: "https://www.youtube.com/tv",
        }}
        onLoad={(_event: WebViewNavigationEvent) => {
          console.info('Page loading completed...');
          // Hide the splash screen
          hideSplashScreenCallback();
          injectTizenTube();
          injectTizenTube();
        }}
        onLoadStart={(_event: WebViewNavigationEvent) => {
          console.info('Page loading started...');
        }}
        onError={({
          nativeEvent: {code, url, description},
        }: WebViewErrorEvent) => {
          console.error(`[onError]: (${code}: ${url}) ${description}`);
        }}
        onHttpError={({
          nativeEvent: {url, statusCode: code, description, isMainFrame},
        }: WebViewHttpErrorEvent) => {
          console.error(`[onHttpError]: (${code}: ${url}) ${description}`);
          console.error(`[onHttpError]: isMainFrame: ${isMainFrame}`);
        }}
        onSslError={({code, url, description}: SslErrorData) => {
          console.error(`[onSslError]: (${code}: ${url}) ${description}`);
        }}
      />
    </View>
  );
};

// Styles for layout, which are necessary for proper focus behavior
const styles = StyleSheet.create({
  container: {flex: 1},
  webview: {backgroundColor: '#000000'},
});
