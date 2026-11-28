/* bg_env.js — 서비스 워커 테스트용 chrome.* 모의 (테스트 전용) */
(function () {
  'use strict';

  globalThis.self = globalThis;
  const log = {
    states: [], storage: Object.assign({}, globalThis.__BG_STORAGE__ || {}),
    injected: [], navigations: [], responses: [], errors: [], onMessage: null
  };
  globalThis.__bgLog = log;
  globalThis.__tab = { id: 42, url: globalThis.__TAB_URL__ || 'https://www.threads.com/@jack.ai.lab', status: 'complete' };

  function keysOf(keys) {
    if (keys === null || keys === undefined) return Object.keys(log.storage);
    if (typeof keys === 'string') return [keys];
    if (Array.isArray(keys)) return keys;
    return Object.keys(keys);
  }

  globalThis.importScripts = function () {
    for (let i = 0; i < arguments.length; i++) {
      const name = arguments[i];
      const src = globalThis.__FILES__[name];
      if (!src) throw new Error('missing script ' + name);
      (0, eval)(src);
    }
  };

  globalThis.chrome = {
    tabs: {
      get: function (id, cb) { cb(globalThis.__tab); },
      update: function (id, opts, cb) {
        log.navigations.push(opts.url);
        if (opts && opts.url) globalThis.__tab.url = opts.url;
        if (cb) cb({ id: 42 });
      },
      sendMessage: function (id, msg, cb) { log.sentToTab = log.sentToTab || []; log.sentToTab.push(msg); if (cb) cb({ ok: true }); },
      onUpdated: { addListener: function () {}, removeListener: function () {} }
    },
    scripting: {
      executeScript: function (params) {
        log.injected.push(params);
        // 함수 주입의 반환값을 테스트가 정할 수 있게 합니다(예: 로그인 계정 확인).
        if (params && params.func && typeof log.funcResult === 'function') return Promise.resolve([{ result: log.funcResult(params) }]);
        return Promise.resolve([{ result: true }]);
      }
    },
    storage: {
      local: {
        get: function (keys, cb) {
          const out = {};
          keysOf(keys).forEach(function (k) { if (log.storage[k] !== undefined) out[k] = JSON.parse(JSON.stringify(log.storage[k])); });
          cb(out);
        },
        set: function (obj, cb) {
          Object.keys(obj).forEach(function (k) { log.storage[k] = JSON.parse(JSON.stringify(obj[k])); });
          if (cb) cb();
        },
        remove: function (keys, cb) {
          keysOf(keys).forEach(function (k) { delete log.storage[k]; });
          if (cb) cb();
        }
      }
    },
    runtime: {
      lastError: null,
      sendMessage: function (msg, cb) {
        if (msg && msg.type === 'state') log.states.push(msg.state);
        if (cb) cb();
      },
      onMessage: {
        addListener: function (fn) { log.onMessage = fn; }
      },
      onStartup: { addListener: function () {} },
      onInstalled: { addListener: function () {} }
    }
  };
})();
