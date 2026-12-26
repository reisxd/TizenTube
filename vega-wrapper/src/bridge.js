// vega-wrapper/src/bridge.js
// Page-to-host message protocol for the vega-wrapper.
//
// The page (injected shim) sends messages to the React Native host via:
//   window.ReactNativeWebView.postMessage(JSON.stringify({...}))
//
// The host receives them on WebView onMessage and dispatches to registered
// handlers via this Bridge class.
//
// Message shape (page → host):
//   { source: 'tizentube', method: 'SetUserAgent', args: ['...'], id: 123, timestamp: ... }
//
// Response shape (host → page, delivered via a second injectedJavaScript call):
//   { id: 123, ok: true, data: ... }  or  { id: 123, ok: false, error: '...' }

export const BRIDGE_SOURCE = 'tizentube';

export function createMessage(method, args = [], id = null) {
  return {
    source: BRIDGE_SOURCE,
    method,
    args,
    id,
    timestamp: Date.now(),
  };
}

export function stringifyMessage(message) {
  return JSON.stringify(message);
}

export function parseMessage(raw) {
  try {
    const msg = JSON.parse(raw);
    if (msg && msg.source === BRIDGE_SOURCE) {
      return msg;
    }
  } catch (e) {
    // Ignore malformed messages.
  }
  return null;
}

// Host-side handler registry.
export class Bridge {
  constructor() {
    this.handlers = new Map();
  }

  register(method, handler) {
    this.handlers.set(method, handler);
  }

  unregister(method) {
    this.handlers.delete(method);
  }

  // Called by the React Native WebView onMessage handler.
  // Returns a response object (or null if no response needed).
  handle(messageRaw) {
    const msg = parseMessage(messageRaw);
    if (!msg) return null;

    const { method, args, id } = msg;
    const handler = this.handlers.get(method);

    if (!handler) {
      // No handler registered — fire-and-forget.
      if (id) {
        return { id, ok: true, handled: false };
      }
      return { ok: true, handled: false };
    }

    let result;
    try {
      result = handler(...args);
    } catch (err) {
      if (id) {
        return { id, ok: false, error: String(err), handled: true };
      }
      return { ok: false, error: String(err), handled: true };
    }

    if (id) {
      if (result && typeof result.then === 'function') {
        // Async handler: respond once the promise resolves.
        result.then(
          (resolved) => ({ id, ok: true, data: resolved, handled: true }),
          (err) => ({ id, ok: false, error: String(err), handled: true })
        );
        return { id, ok: true, handled: true, async: true };
      }
      return { id, ok: true, data: result, handled: true };
    }

    return { ok: true, handled: true };
  }
}

export const defaultBridge = new Bridge();
