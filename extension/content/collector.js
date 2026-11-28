/*!
 * content/collector.js — MAIN world 수집 러너
 * -----------------------------------------------------------------------------
 * 주입 순서: platforms/<platform>.js → content/dom.js → content/collector.js
 * 설정은 주입 직후 window.__SUR_CFG__ 로 들어옵니다.
 *
 * 결과/진행 상황은 window.postMessage 로 올리고,
 * content/bridge.js(ISOLATED world)가 이를 chrome.runtime 으로 중계합니다.
 * (MAIN world 에서는 chrome.runtime 을 쓸 수 없기 때문)
 */
(function (root) {
  'use strict';

  var CFG = root.__SUR_CFG__ || {};
  var SOURCE = 'sns-unfollower-radar';
  var stopped = false;

  function post(type, payload) {
    try {
      window.postMessage(Object.assign({ source: SOURCE, dir: 'up', type: type, runId: CFG.runId || '' }, payload || {}), '*');
    } catch (e) { /* noop */ }
  }

  window.addEventListener('message', function (ev) {
    if (!ev || !ev.data || ev.data.source !== SOURCE || ev.data.dir !== 'down') return;
    if (ev.data.type === 'stop') stopped = true;
  });

  function shouldStop() {
    return stopped;
  }

  var lastPost = 0;
  function progress(kind, count, method) {
    var now = Date.now();
    if (now - lastPost < 350 && count > 0) return;
    lastPost = now;
    post('progress', { kind: kind, count: count, method: method || '' });
  }

  var U = root.SURUtil;
  var D = root.SURDOM;

  // 서비스 워커의 무응답 워치독(2분)을 피하기 위한 하트비트
  var heartbeat = setInterval(function () {
    if (!stopped) post('heartbeat', { kind: CFG.kind || '' });
  }, 10000);

  (async function main() {
    try {
      if (/^ghost-/.test(CFG.kind || '')) await runGhostCollect();
      else await runCollect();
    } finally {
      clearInterval(heartbeat);
    }
  })();

  // 페이지가 겹쳐 같은 계정이 두 번 올 수 있어, 비교는 중복을 뺀 수로 합니다.
  function uniqueCount(list) {
    var seen = Object.create(null);
    var n = 0;
    for (var i = 0; i < (list || []).length; i++) {
      var u = String((list[i] && list[i].u) || '').toLowerCase();
      if (u && !seen[u]) { seen[u] = true; n++; }
    }
    return n;
  }

  async function runCollect() {
    var platformId = CFG.platform;
    var platform = (root.__SUR_PLATFORMS__ || {})[platformId];
    if (!platform) {
      post('error', { message: '플랫폼 모듈(' + platformId + ')을 불러오지 못했습니다.' });
      return;
    }
    if (!U || !D) {
      post('error', { message: '수집기 초기화에 실패했습니다. 페이지를 새로고침 후 다시 시도해 주세요.' });
      return;
    }

    var ctx = {
      me: CFG.me || '',
      loginVerified: CFG.loginVerified === true,
      ownerId: typeof CFG.ownerId === 'string' ? CFG.ownerId : '',
      platform: platformId,
      shouldStop: shouldStop,
      progress: progress,
      fetchJson: U.fetchJson,
      readCookie: U.readCookie,
      delay: function () { return U.safeDelay(CFG.delayMin || 800, CFG.delayMax || 1500); },
      expected: CFG.expected || null,
      meetsExpected: function (n) { return U.meetsExpected(n, CFG.expected || null); },
      onHidden: function () {
        post('phase', { kind: kind, phase: 'dom', message: '탭이 화면에 보이지 않아 목록 로딩이 멈췄습니다. 이 탭을 앞에 띄워 두세요.' });
      },
      log: function (msg) { post('note', { message: msg }); }
    };

    var kind = CFG.kind || 'followers';
    var notes = [];
    var expected = CFG.expected || null;   // 프로필에 표시된 수 { n, exact } (모르면 null)

    try {
      if (!platform.listUrl && !platform.domCollect) throw new Error('이 플랫폼은 수집을 지원하지 않습니다.');

      // 1) API 시도
      var apiResult = null;
      if (typeof platform.apiCollect === 'function') {
        try {
          post('phase', { kind: kind, phase: 'api', message: 'API로 목록을 불러오는 중…' });
          apiResult = await platform.apiCollect(kind, ctx);
          if (apiResult && apiResult.accounts && apiResult.accounts.length > 0 &&
              !U.meetsExpected(uniqueCount(apiResult.accounts), expected)) {
            // API 가 프로필 숫자보다 한참 적게 줬습니다. 화면 수집으로 한 번 더 시도합니다.
            notes.push('API가 ' + uniqueCount(apiResult.accounts) + '명만 돌려줬습니다(프로필 ' + expected.n + '명). 화면(DOM) 수집으로 다시 시도합니다.');
            post('note', { message: notes[notes.length - 1] });
          } else if (apiResult && apiResult.accounts && apiResult.accounts.length > 0) {
            post('done', {
              kind: kind,
              method: 'api',
              accounts: apiResult.accounts,
              complete: !!apiResult.complete,
              notes: notes
            });
            return;
          } else {
            notes.push('API 응답이 비어 있어 화면(DOM) 수집으로 전환합니다.');
          }
        } catch (e) {
          if (e && e.message === 'STOPPED') {
            post('stopped', { kind: kind, message: '사용자가 중단했습니다.' });
            return;
          }
          if (e && e.fatal) throw e;
          notes.push('API 사용 불가 → DOM 수집으로 전환 (' + (e && e.message ? e.message : e) + ')');
          post('note', { message: notes[notes.length - 1] });
        }
      }

      if (shouldStop()) { post('stopped', { kind: kind, message: '사용자가 중단했습니다.' }); return; }

      // 2) DOM 폴백
      post('phase', { kind: kind, phase: 'dom', message: '화면 목록을 스크롤하며 수집하는 중…' });
      if (typeof platform.prepare === 'function') {
        var ready = false;
        try { ready = await platform.prepare(kind, ctx); } catch (e) { notes.push('목록 열기 실패: ' + e.message); }
        if (!ready && apiResult && apiResult.accounts && apiResult.accounts.length) {
          post('done', { kind: kind, method: 'api', accounts: apiResult.accounts, complete: false, notes: notes });
          return;
        }
        if (!ready) {
          throw new Error('팔로워/팔로잉 목록을 열지 못했습니다. 프로필 페이지에서 다시 시도해 주세요.');
        }
      }

      var domResult;
      try {
        domResult = await platform.domCollect(kind, ctx);
      } catch (e) {
        if (e && e.message === 'STOPPED') throw e;
        if (!apiResult || !apiResult.accounts || !apiResult.accounts.length) throw e;
        notes.push('화면 수집 실패: ' + (e && e.message ? e.message : e));
        domResult = { accounts: [], complete: false };
      }
      if (domResult.hidden) notes.push('탭이 오래 가려져 있어 목록을 끝까지 불러오지 못했습니다. 탭을 앞에 띄운 채로 다시 스캔해 주세요.');
      var domAccounts = domResult.accounts || [];
      // API 가 짧게 끝난 뒤 화면 수집도 더 적으면, 더 많이 모은 쪽을 미완료로 넘깁니다.
      if (apiResult && apiResult.accounts && uniqueCount(apiResult.accounts) > uniqueCount(domAccounts)) {
        post('done', { kind: kind, method: 'api', accounts: apiResult.accounts, complete: false, notes: notes });
        return;
      }
      post('done', {
        kind: kind,
        method: 'dom',
        accounts: domAccounts,
        complete: !!domResult.complete && !domResult.hidden,
        notes: notes
      });
    } catch (e) {
      if (e && e.message === 'STOPPED') {
        post('stopped', { kind: kind, message: '사용자가 중단했습니다.' });
        return;
      }
      post('error', {
        kind: kind,
        message: (e && e.message) ? e.message : String(e),
        notes: notes
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 유령 팔로워 — kind: 'ghost-ig' | 'ghost-list' | 'ghost-post'
  // ---------------------------------------------------------------------------
  async function runGhostCollect() {
    var platformId = CFG.platform;
    var platform = (root.__SUR_PLATFORMS__ || {})[platformId];
    var kind = CFG.kind || '';
    if (!platform) {
      post('error', { kind: kind, message: '플랫폼 모듈(' + platformId + ')을 불러오지 못했습니다.' });
      return;
    }
    if (!U || !D) {
      post('error', { kind: kind, message: '수집기 초기화에 실패했습니다. 페이지를 새로고침 후 다시 시도해 주세요.' });
      return;
    }

    var ctx = {
      me: CFG.me || '',
      loginVerified: CFG.loginVerified === true,
      ownerId: typeof CFG.ownerId === 'string' ? CFG.ownerId : '',
      postPage: CFG.postPage || '',
      shouldStop: shouldStop,
      progress: progress,
      fetchJson: U.fetchJson,
      readCookie: U.readCookie,
      delay: function () { return U.safeDelay(CFG.delayMin || 800, CFG.delayMax || 1500); },
      log: function (msg) { post('note', { message: msg }); }
    };

    // H3: 배경이 이미 6~30 으로 자르지만, 페이지 쪽에서도 다시 한 번 자릅니다(주입 설정을 신뢰하지 않음).
    var n = Math.max(6, Math.min(30, Math.floor(Number(CFG.n)) || 12));

    try {
      if (kind === 'ghost-ig') {
        if (typeof platform.ghostCollect !== 'function') throw new Error('이 플랫폼은 유령 팔로워 찾기를 지원하지 않습니다.');
        var res = await platform.ghostCollect(n, ctx);
        post('done', { kind: kind, posts: res.posts, failed: res.failed || 0, accounts: res.accounts, notes: res.notes || [] });
        return;
      }
      if (kind === 'ghost-list') {
        if (typeof platform.ghostListPosts !== 'function') throw new Error('이 플랫폼은 유령 팔로워 찾기를 지원하지 않습니다.');
        var listResult = await platform.ghostListPosts(n, ctx);
        post('done', { kind: kind, codes: listResult.codes, notes: listResult.notes || [] });
        return;
      }
      if (kind === 'ghost-post') {
        if (typeof platform.ghostPostReactions !== 'function') throw new Error('이 플랫폼은 유령 팔로워 찾기를 지원하지 않습니다.');
        var postResult = await platform.ghostPostReactions(CFG.postCode, ctx);
        post('done', { kind: kind, accounts: postResult.accounts, notes: postResult.notes || [], ok: postResult.ok !== false });
        return;
      }
      post('error', { kind: kind, message: '알 수 없는 수집 종류입니다 (' + kind + ')' });
    } catch (e) {
      if (e && e.message === 'STOPPED') {
        post('stopped', { kind: kind, message: '사용자가 중단했습니다.' });
        return;
      }
      post('error', { kind: kind, message: (e && e.message) ? e.message : String(e) });
    }
  }
})(typeof self !== 'undefined' ? self : this);
