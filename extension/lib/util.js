/*!
 * util.js — 공용 유틸 (지연/재시도/포맷/플랫폼 메타)
 * 팝업, 백그라운드, 주입 스크립트에서 모두 사용합니다.
 */
(function (root) {
  'use strict';

  var PLATFORMS = {
    threads: { id: 'threads', label: 'Threads', color: '#000000', accent: '#111827', hosts: ['threads.com', 'threads.net'] },
    instagram: { id: 'instagram', label: 'Instagram', color: '#d62976', accent: '#c13584', hosts: ['instagram.com'] },
    x: { id: 'x', label: 'X (Twitter)', color: '#0f172a', accent: '#0f172a', hosts: ['x.com', 'twitter.com'] }
    // Facebook 수집기(platforms/facebook.js)는 실계정 검증 전이라 출시본에서 뺐습니다.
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

  /** 800~1500ms 사이 랜덤 딜레이. 요청 사이에 사람이 쓰는 정도의 간격을 둡니다(서버 부담·속도 제한을 피하기 위함). */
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
      default: return '';
    }
  }

  function listUrl(platform, kind, me) {
    if (!me) return '';
    switch (platform) {
      case 'threads': return 'https://www.threads.com/@' + me;
      case 'instagram': return 'https://www.instagram.com/' + me + '/';
      case 'x': return 'https://x.com/' + me + '/' + kind;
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

  /**
   * 누르면 팔로우 상태가 바뀌는 버튼의 문구. 목록을 여는 요소를 텍스트로 찾을 때
   * 이런 버튼을 잘못 누르지 않도록 정확히 이 문구뿐인 요소는 건너뜁니다.
   */
  var ACTION_LABELS = {
    'follow': 1, 'follow back': 1, 'unfollow': 1, 'following': 1, 'requested': 1,
    '팔로우': 1, '맞팔로우': 1, '맞팔로우하기': 1, '팔로우하기': 1, '언팔로우': 1,
    '팔로우 취소': 1, '팔로잉': 1, '팔로우 중': 1, '요청됨': 1
  };

  function isActionButton(el) {
    var own = String(el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!ACTION_LABELS[own]) return false;
    // 숫자가 붙은 "팔로잉 120" 같은 카운터나 탭(role=tab)·링크는 동작 버튼이 아닙니다.
    var role = el.getAttribute('role') || '';
    if (role === 'tab') return false;
    if (el.tagName === 'A' && /\/(followers|following)\/?$/.test(el.getAttribute('href') || '')) return false;
    return true;
  }

  /**
   * 텍스트로 클릭 가능한 요소 찾기
   * @param {string[]} selectors
   * @param {string[]} texts
   * @param {Element=} scope  검색 범위 (기본: 문서 전체)
   */
  function findByText(selectors, texts, scope) {
    var wanted = texts.map(function (t) { return String(t).toLowerCase(); });
    var base = scope || document;
    for (var i = 0; i < selectors.length; i++) {
      var nodes = base.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (!scope && isActionButton(el)) continue;
        var label = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '')).toLowerCase();
        for (var k = 0; k < wanted.length; k++) {
          if (label.indexOf(wanted[k]) !== -1) return el;
        }
      }
    }
    return null;
  }

  /**
   * (베스트 에포트) 로그인된 계정의 사용자 정보(핸들·팔로워/팔로잉 수)를 가져옵니다.
   * Instagram/Threads 의 목록 API 는 입력한 핸들이 아니라 "로그인된 계정"의 목록을 돌려주므로,
   * 둘이 다르면 남의 이름표가 붙은 결과가 저장됩니다. 확인에 실패하면 빈 객체를 돌려주고 진행합니다.
   */
  async function loggedInUser(origin, uid, headers) {
    var cacheKey = '__SUR_LOGIN_' + uid;
    if (root[cacheKey] && typeof root[cacheKey] === 'object') return root[cacheKey];
    var user = {};
    try {
      var json = await fetchJson(origin + '/api/v1/users/' + encodeURIComponent(uid) + '/info/', { headers: headers, retries: 0 });
      user = (json && json.user) || {};
    } catch (e) { user = {}; }
    root[cacheKey] = user;
    return user;
  }

  async function loggedInHandle(origin, uid, headers) {
    var user = await loggedInUser(origin, uid, headers);
    return String(user.username || '');
  }

  /**
   * 화면에 표시된 숫자를 읽습니다. "1,234" → 정확, "1.2K"·"1.2만"·"3천" → 근사(하한값).
   * @returns {{n:number, exact:boolean}|null}
   */
  function parseCount(text) {
    var m = /(\d[\d,]*(?:\.\d+)?)\s*(천|만|억|[KkMmBb](?![A-Za-z]))?/.exec(String(text || ''));
    if (!m) return null;
    var num = m[1].replace(/,/g, '');
    var v = parseFloat(num);
    if (isNaN(v)) return null;
    var unit = { '천': 1e3, '만': 1e4, '억': 1e8, k: 1e3, m: 1e6, b: 1e9 }[String(m[2] || '').toLowerCase()];
    if (!unit) return num.indexOf('.') === -1 ? { n: Math.round(v), exact: true } : null;
    // 표시가 반올림됐을 수 있으므로 마지막 자릿수의 절반을 뺀 값을 하한으로 씁니다.
    var dot = num.indexOf('.');
    var half = 0.5 * Math.pow(10, dot === -1 ? 0 : -(num.length - dot - 1));
    return { n: Math.max(0, Math.floor((v - half) * unit)), exact: false };
  }

  /**
   * "팔로워 91"·"974 팔로우 중"·"1.2K followers" 처럼 이름표가 붙은 숫자를 화면에서 찾습니다.
   * 이름표 앞뒤에 숫자만 있는 짧은 요소만 봅니다. (다른 사람 행의 문구를 잘못 읽지 않도록)
   */
  function labeledCount(words, scope) {
    var nodes = (scope || document).querySelectorAll('a, button, span, li, [role="button"], [role="tab"]');
    for (var i = 0; i < nodes.length; i++) {
      var txt = String(nodes[i].textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 30) continue;
      var low = txt.toLowerCase();
      for (var k = 0; k < words.length; k++) {
        var w = String(words[k]).toLowerCase();
        var rest;
        if (low.indexOf(w) === 0) rest = txt.slice(w.length);
        else if (low.length > w.length && low.lastIndexOf(w) === low.length - w.length) rest = txt.slice(0, txt.length - w.length);
        else continue;
        rest = rest.replace(/[명개]/g, '').trim();
        if (!/^\d[\d,.]*\s*(천|만|억|[KkMmBb])?$/.test(rest)) continue;
        var c = parseCount(rest);
        if (c) return c;
      }
    }
    return null;
  }

  // 프로필 숫자 대비 이 비율 이상 모여야 "완료"로 인정합니다.
  var EXPECTED_RATIO = 0.95;

  /** 수집 수가 프로필 숫자의 95% 이상인지. 숫자를 모르면 true(판단 불가 → 다른 검사에 맡김) */
  function meetsExpected(collected, expected) {
    if (!expected || typeof expected.n !== 'number' || expected.n <= 0) return true;
    return collected >= Math.floor(expected.n * EXPECTED_RATIO);
  }

  /**
   * 로그인 계정과 입력 핸들이 다르면, 또는 로그인 계정을 확인조차 못 했으면(H2: fail-closed)
   * fatal 오류(DOM 폴백 없이 중단)를 던집니다.
   */
  /**
   * opts.verified: 스캔 시작 단계(프로필 탐침)에서 이미 로그인 계정을 확인했는지.
   * opts.ownerId: 그때 기록한 로그인 식별값. 지금 쿠키(uid)와 같을 때만 앞선 확인을 믿습니다.
   * (실계정 11-29: users/{uid}/info 가 인스타 429·스레드 404 로 실패해 정상 계정이 막힘)
   */
  async function assertLoginMatches(origin, uid, headers, me, opts) {
    var actual = await loggedInHandle(origin, uid, headers);
    var want = String(me || '').replace(/^@+/, '').toLowerCase();
    if (!actual && opts && opts.verified && opts.ownerId && String(opts.ownerId) === String(uid)) return;
    if (!actual) {
      var err1 = new Error('로그인 계정을 확인하지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.');
      err1.fatal = true;
      throw err1;
    }
    if (want && actual.toLowerCase() !== want) {
      var err2 = new Error('로그인된 계정(@' + actual + ')과 입력한 핸들(@' + want + ')이 다릅니다. 내 계정 핸들을 입력해 주세요.');
      err2.fatal = true;
      throw err2;
    }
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
    isActionButton: isActionButton,
    loggedInUser: loggedInUser,
    loggedInHandle: loggedInHandle,
    parseCount: parseCount,
    labeledCount: labeledCount,
    meetsExpected: meetsExpected,
    assertLoginMatches: assertLoginMatches,
    pick: pick
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Util;
  root.SURUtil = Util;
})(typeof self !== 'undefined' ? self : this);
