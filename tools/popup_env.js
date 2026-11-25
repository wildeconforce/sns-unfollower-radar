/* popup_env.js — 팝업 테스트용 chrome.* 모의 객체 (테스트 전용) */
(function () {
  'use strict';

  const log = { messages: [], created: [], storage: Object.assign({}, globalThis.__STORAGE__ || {}), opened: 0 };
  globalThis.__chromeLog = log;

  function keysOf(keys) {
    if (keys === null || keys === undefined) return Object.keys(log.storage);
    if (typeof keys === 'string') return [keys];
    if (Array.isArray(keys)) return keys;
    return Object.keys(keys);
  }

  globalThis.chrome = {
    tabs: {
      query: function (q, cb) { cb([{ id: 42, url: globalThis.__TAB_URL__ || 'https://www.threads.com/@jack.ai.lab', status: 'complete' }]); },
      create: function (opts) { log.created.push(opts); },
      update: function (opts, cb) { if (cb) cb({ id: 42 }); },
      sendMessage: function () {}
    },
    scripting: {
      executeScript: function () {
        var result = globalThis.__SCRIPTING_RESULT__ || { path: '/@jack.ai.lab', canonical: '', ogUrl: '', xProfile: '', title: 'Jack (@jack.ai.lab)', host: 'www.threads.com', navCandidates: [] };
        return Promise.resolve([{ result: result }]);
      }
    },
    storage: {
      local: {
        get: function (keys, cb) {
          const out = {};
          keysOf(keys).forEach(function (k) { if (log.storage[k] !== undefined) out[k] = log.storage[k]; });
          cb(out);
        },
        set: function (obj, cb) {
          Object.keys(obj).forEach(function (k) { log.storage[k] = obj[k]; });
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
        log.messages.push(msg);
        if (!cb) return;
        if (msg.type === 'getState') cb({ state: { status: 'idle' } });
        else if (msg.type === 'start') cb({ ok: true });
        else cb({ ok: true });
      },
      onMessage: { addListener: function () {}, removeListener: function () {} },
      openOptionsPage: function () { log.opened++; }
    }
  };
})();
