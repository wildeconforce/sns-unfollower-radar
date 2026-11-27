/*!
 * content/bridge.js — ISOLATED world 릴레이
 * -----------------------------------------------------------------------------
 * MAIN world 수집기(window.postMessage) ↔ 확장프로그램(chrome.runtime) 사이를 잇습니다.
 * */
(function () {
  'use strict';
  var SOURCE = 'sns-unfollower-radar';
  if (window.__SUR_BRIDGE_READY__) return;
  window.__SUR_BRIDGE_READY__ = true;

  window.addEventListener('message', function (ev) {
    if (!ev || ev.source !== window || !ev.data || ev.data.source !== SOURCE || ev.data.dir !== 'up') return;
    var msg = {
      from: 'sur-bridge',
      type: ev.data.type,
      payload: ev.data
    };
    try {
      chrome.runtime.sendMessage(msg, function () { void chrome.runtime.lastError; });
    } catch (e) { /* 확장 리로드 등으로 컨텍스트가 끊긴 경우 무시 */ }
  });

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg && msg.type === 'sur.stop') {
      window.postMessage({ source: SOURCE, dir: 'down', type: 'stop' }, '*');
      sendResponse({ ok: true });
    }
    if (msg && msg.type === 'sur.ping') {
      sendResponse({ ok: true, url: location.href });
    }
    return true;
  });
})();
