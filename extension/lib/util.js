/*!
 * util.js — 공용 유틸 (지연/재시도/포맷/플랫폼 메타)
 * 팝업, 백그라운드, 주입 스크립트에서 모두 사용합니다.
 */
(function (root) {
  'use strict';

  var PLATFORMS = {
    threads: { id: 'threads', label: 'Threads', color: '#000000', accent: '#111827', hosts: ['threads.com', 'threads.net'] },
    instagram: { id: 'instagram', label: 'Instagram', color: '#d62976', accent: '#c13584', hosts: ['instagram.com'] },
    x: { id: 'x', label: 'X (Twitter)', color: '#0f172a', accent: '#0f172a', hosts: ['x.com', 'twitter.com'] },
    facebook: { id: 'facebook', label: 'Facebook', color: '#1877f2', accent: '#1877f2', hosts: ['facebook.com'] }
  };

  function detectPlatformFromUrl(url) {
    if (!url) return null;
    var m = /^https?:\/\/([^\/]+)\//i.exec(url);
    if (!m) return null;
    var host = m[1].toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    for (var id in PLATFORMS) {
      if (!Object.prototype.hasOwnProperty.call(PLATFORMS, id)) continue;
      if (PLATFORMS[id].hosts.indexOf(host) !== -1) return id;
    }
    return null;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /** 800~1500ms 사이 랜덤 딜레이 (플랫폼 레이트리밋 회피) */
  function safeDelay(min, max) {
    var lo = typeof min === 'number' ? min : 800;
    var hi = typeof max === 'number' ? max : 1500;
    return sleep(Math.round(lo + Math.random() * (hi - lo)));
  }

  /** 플랫폼별 프로필/목록 URL (platforms/*.js 와 동일 규칙) */
  function profileUrl(platform, me) {
    if (!me) return '';
    switch (platform) {
      case 'threads': return 'https://www.threads.com/@' + me;
      case 'instagram': return 'https://www.instagram.com/' + me + '/';
      case 'x': return 'https://x.com/' + me;
      case 'facebook': return 'https://www.facebook.com/' + me;
      default: return '';
    }
  }

  function listUrl(platform, kind, me) {
    if (!me) return '';
    switch (platform) {
      case 'threads': return 'https://www.threads.com/@' + me;
      case 'instagram': return 'https://www.instagram.com/' + me + '/';
      case 'x': return 'https://x.com/' + me + '/' + kind;
      case 'facebook': return 'https://www.facebook.com/' + me + '/' + kind;
      default: return '';
    }
  }

  function formatNumber(n) {
    if (typeof n !== 'number' || isNaN(n)) return '0';
    return n.toLocaleString('ko-KR');
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (v) { return v < 10 ? '0' + v : String(v); };
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function elapsedLabel(fromIso) {
    var d = new Date(fromIso).getTime();
    if (!d) return '';
    var diff = Date.now() - d;
    var day = Math.floor(diff / 86400000);
    if (day >= 1) return day + '일 전';
    var hour = Math.floor(diff / 3600000);
    if (hour >= 1) return hour + '시간 전';
    var min = Math.max(1, Math.floor(diff / 60000));
    return min + '분 전';
  }

  /**
   * 안전한 fetch JSON — 재시도/레이트리밋/중단 신호 처리
   * @param {string} url
   * @param {{method?:string, body?:any, headers?:Object, retries?:number, signalStop?:Function}} opts
   */
  async function fetchJson(url, opts) {
    opts = opts || {};
    var retries = typeof opts.retries === 'number' ? opts.retries : 2;
    var attempt = 0;
    var lastErr = null;
    while (attempt <= retries) {
      if (opts.signalStop && opts.signalStop()) throw new Error('STOPPED');
      var init = {
        method: opts.method || 'GET',
        credentials: 'include',
        headers: Object.assign({
          'accept': '*/*',
          'x-requested-with': 'XMLHttpRequest'
        }, opts.headers || {})
      };
      if (opts.body) {
        init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
        init.headers['content-type'] = 'application/x-www-form-urlencoded';
        if (typeof opts.body !== 'string') init.headers['content-type'] = 'application/json';
      }
      var res;
      try {
        res = await fetch(url, init);
      } catch (e) {
        lastErr = e;
        attempt++;
        await safeDelay(1200, 2200);
        continue;
      }
      if (res.status === 429) {
        // 레이트리밋: 조금 더 길게 쉬고 재시도
        await safeDelay(4000, 7000);
        attempt++;
        lastErr = new Error('HTTP 429 (rate limited)');
        continue;
      }
      if (!res.ok) {
        var txt = '';
        try { txt = (await res.text()).slice(0, 200); } catch (e2) { /* noop */ }
        throw new Error('HTTP ' + res.status + (txt ? ' — ' + txt : ''));
      }
      var ct = res.headers.get('content-type') || '';
      var text = await res.text();
      // JSONp / 앞머리 쓰레기 방어
      var cleaned = text.replace(/^\s*for\s*\(;;\);/, '').trim();
      try {
        return JSON.parse(cleaned);
      } catch (e3) {
        throw new Error('JSON 파싱 실패 (' + ct + ') — ' + cleaned.slice(0, 80));
      }
    }
    throw lastErr || new Error('요청 실패');
  }

  /** 쿠키 읽기 (페이지 컨텍스트에서만) */
  function readCookie(name) {
    var parts = ('; ' + document.cookie).split('; ' + name + '=');
    if (parts.length === 2) return parts.pop().split(';').shift();
    return null;
  }

  /** 텍스트로 클릭 가능한 요소 찾기 */
  function findByText(selectors, texts) {
    var wanted = texts.map(function (t) { return String(t).toLowerCase(); });
    for (var i = 0; i < selectors.length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        var label = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '')).toLowerCase();
        for (var k = 0; k < wanted.length; k++) {
          if (label.indexOf(wanted[k]) !== -1) return el;
        }
      }
    }
    return null;
  }

  function pick(obj, paths, dflt) {
    for (var i = 0; i < paths.length; i++) {
      var cur = obj;
      var parts = paths[i].split('.');
      var ok = true;
      for (var j = 0; j < parts.length; j++) {
        if (cur == null) { ok = false; break; }
        cur = cur[parts[j]];
      }
      if (ok && cur !== undefined && cur !== null) return cur;
    }
    return dflt;
  }

  var Util = {
    PLATFORMS: PLATFORMS,
    detectPlatformFromUrl: detectPlatformFromUrl,
    profileUrl: profileUrl,
    listUrl: listUrl,
    sleep: sleep,
    safeDelay: safeDelay,
    fetchJson: fetchJson,
    formatNumber: formatNumber,
    formatDateTime: formatDateTime,
    elapsedLabel: elapsedLabel,
    readCookie: readCookie,
    findByText: findByText,
    pick: pick
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Util;
  root.SURUtil = Util;
})(typeof self !== 'undefined' ? self : this);
