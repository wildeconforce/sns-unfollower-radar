/*!
 * platforms/threads.js — Threads 수집기
 * -----------------------------------------------------------------------------
 * 1순위: friendships REST API (브라우저 로그인 쿠키 사용, 페이지 컨텍스트)
 * 2순위: 프로필의 팔로워/팔로잉 모달을 끝까지 스크롤하며 DOM 수집
 *
 * 계약(contract) — runner 가 사용하는 인터페이스
 *   id, label, hosts
 *   profileUrl(me) / listUrl(kind, me)
 *   detectMe() -> string
 *   prepare(kind, ctx) -> Promise<boolean>   (모달 열기 등)
 *   apiCollect(kind, ctx) -> Promise<{accounts, complete, pageCount}>
 *   domCollect(kind, ctx) -> Promise<{accounts, complete, rounds}>
 */
(function (root) {
  'use strict';

  var BLOCKED = {
    home: 1, explore: 1, search: 1, notifications: 1, activity: 1, settings: 1,
    login: 1, accounts: 1, direct: 1, 'direct-messages': 1, thread: 1, about: 1,
    privacy: 1, terms: 1, help: 1, legal: 1, api: 1, embed: 1, intl: 1, '?': 1
  };

  // API 한 페이지 50명 × 400 = 최대 2만 명. 넘으면 미완료로 표시됩니다.
  var MAX_PAGES = 400;
  var MAX_PASSES = 4;

  /** 목록을 처음부터 끝까지 한 바퀴 읽어, 처음 보는 계정만 accounts 에 더합니다 */
  async function onePass(kind, ctx, uid, csrf, accounts, seen, maxPages) {
    var maxId = null;
    var pages = 0;
    while (pages < maxPages) {
      if (ctx.shouldStop()) throw new Error('STOPPED');
      var url = 'https://www.threads.com/api/v1/friendships/' + encodeURIComponent(uid) + '/' + kind + '/?count=50';
      if (maxId) url += '&max_id=' + encodeURIComponent(maxId);
      var json = await ctx.fetchJson(url, {
        headers: {
          'x-ig-app-id': '238260118697367',
          'x-csrftoken': csrf,
          'x-fb-lsd': ctx.readCookie('lsd') || '',
          'x-asbd-id': '129477'
        },
        retries: 1
      });
      var users = json.users || json.followers || json.following || [];
      if (!Array.isArray(users)) throw new Error('예상치 못한 API 응답입니다.');
      for (var i = 0; i < users.length; i++) {
        var u = users[i];
        var handle = u.username || (u.user && u.user.username);
        if (!handle || seen[handle.toLowerCase()]) continue;
        seen[handle.toLowerCase()] = true;
        accounts.push({ u: handle, n: u.full_name || (u.user && u.user.full_name) || '', id: String(u.pk || (u.user && u.user.pk) || '') || undefined });
      }
      ctx.progress(kind, accounts.length, 'API');
      pages++;
      maxId = json.next_max_id || null;
      if (!maxId || users.length === 0) return { pages: pages, complete: true };
      await ctx.delay();
    }
    return { pages: pages, complete: false };
  }

  var P = {
    id: 'threads',
    label: 'Threads',
    hosts: ['threads.com', 'threads.net'],
    profileUrl: function (me) { return 'https://www.threads.com/@' + me; },
    listUrl: function (kind, me) { return 'https://www.threads.com/@' + me; },

    detectMe: function () {
      var m = /^\/@([A-Za-z0-9._]+)/.exec(location.pathname);
      if (m) return m[1];
      var canon = document.querySelector('link[rel="canonical"]');
      if (canon) {
        var c = /\/@([A-Za-z0-9._]+)/.exec(canon.getAttribute('href') || '');
        if (c) return c[1];
      }
      var og = document.querySelector('meta[property="og:url"]');
      if (og) {
        var o = /\/@([A-Za-z0-9._]+)/.exec(og.getAttribute('content') || '');
        if (o) return o[1];
      }
      // 좌측 내비게이션의 프로필 링크
      var navLinks = document.querySelectorAll('a[href^="/@"]');
      for (var i = 0; i < navLinks.length; i++) {
        if (navLinks[i].querySelector('img')) {
          var h = /^\/@([A-Za-z0-9._]+)/.exec(navLinks[i].getAttribute('href') || '');
          if (h) return h[1];
        }
      }
      return '';
    },

    /**
     * 팔로워/팔로잉 수. 프로필에는 "팔로워 N명"만 있고, 팔로워를 눌러 뜨는 창의 탭에 두 숫자가 다 나옵니다.
     * 창은 열어 둔 채로 둡니다. (이어지는 prepare 가 열린 창에서 탭만 바꿉니다)
     */
    profileCounts: async function (me) {
      var U = root.SURUtil;
      var FOLLOWERS = ['팔로워', 'followers', 'follower'];
      var FOLLOWING = ['팔로잉', '팔로우 중', 'following'];
      var out = { followers: null, following: null, verified: false };
      for (var t = 0; t < 20 && !out.followers; t++) {
        out.followers = U.labeledCount(FOLLOWERS);
        if (!out.followers) await U.sleep(250);
      }
      try {
        if (await P.prepare('followers', {})) {
          var dialog = document.querySelector('[role="dialog"]');
          for (var k = 0; k < 12 && dialog; k++) {
            var f = U.labeledCount(FOLLOWERS, dialog);
            var g = U.labeledCount(FOLLOWING, dialog);
            if (f) out.followers = f;
            if (g) out.following = g;
            if (g) break;
            await U.sleep(250);
          }
        }
      } catch (e) { /* 창을 못 열면 프로필 숫자만 씁니다 */ }

      // H2: 로그인 계정 확인 — API 로 먼저, 안 되면 좌측 내비게이션의 "내 프로필" 아이콘 링크로.
      var uid = U.readCookie('ds_user_id');
      if (uid) {
        try {
          var actual = await U.loggedInHandle('https://www.threads.com', uid,
            { 'x-ig-app-id': '238260118697367', 'x-csrftoken': U.readCookie('csrftoken') || '' });
          if (actual) {
            out.verified = true;
            if (actual.toLowerCase() !== String(me || '').toLowerCase()) out.mismatch = true;
          }
        } catch (e) { /* noop — 아래 내비게이션 확인으로 넘어감 */ }
      }
      if (!out.verified) {
        var nav = navProfileHandle();
        if (nav) {
          out.verified = true;
          if (nav.toLowerCase() !== String(me || '').toLowerCase()) out.mismatch = true;
        }
      }
      return out;
    },

    /** 팔로워/팔로잉 모달 열기 */
    prepare: async function (kind, ctx) {
      var D = root.SURDOM;
      var words = kind === 'followers'
        ? ['followers', '팔로워', 'follower']
        : ['following', '팔로잉', '팔로우 중'];
      var openDialog = document.querySelector('[role="dialog"]');
      if (openDialog && countLinks(openDialog) > 0) {
        // 목록 모달이 이미 열려 있음 → 원하는 탭(팔로워/팔로잉)으로 전환합니다.
        // 전환하지 않으면 앞 단계에서 읽은 목록을 그대로 한 번 더 읽게 됩니다.
        var tab = findTab(openDialog, words);
        if (tab) {
          var before = firstHandles(openDialog);
          try { tab.click(); } catch (e) { /* noop */ }
          await D.waitFor(function () { return firstHandles(openDialog) !== before ? true : null; }, 3000, 200);
          await root.SURUtil.sleep(500 + Math.random() * 400);
        }
        return true;
      }
      var el = root.SURUtil.findByText(['a', 'button', 'div[role="button"]', 'span[role="link"]', 'div[tabindex]'], words);
      if (!el) return false;
      try { el.click(); } catch (e) { return false; }
      var dialog = await D.waitFor(function () {
        var d = document.querySelector('[role="dialog"]');
        return d ? d : null;
      }, 6000, 250);
      if (!dialog) return false;
      await root.SURUtil.sleep(700 + Math.random() * 500);
      return true;
    },

    apiCollect: async function (kind, ctx) {
      var uid = ctx.readCookie('ds_user_id');
      if (!uid) throw new Error('로그인 세션(ds_user_id)을 찾지 못했습니다.');
      var csrf = ctx.readCookie('csrftoken') || '';
      await root.SURUtil.assertLoginMatches('https://www.threads.com', uid,
        { 'x-ig-app-id': '238260118697367', 'x-csrftoken': csrf }, ctx.me, { verified: ctx.loginVerified, ownerId: ctx.ownerId });
      // 이 API 는 요청마다 순서를 다시 섞어(follow_ranking_token) 페이지끼리 겹치고 그만큼 빠집니다.
      // 한 바퀴 돈 뒤 프로필 숫자에 못 미치면 몇 바퀴 더 돌아 합칩니다.
      var accounts = [];
      var seen = Object.create(null);
      var pages = 0;
      var complete = false;
      for (var pass = 0; pass < MAX_PASSES; pass++) {
        if (pass > 0 && (!complete || !ctx.expected || ctx.meetsExpected(accounts.length))) break;
        var r = await onePass(kind, ctx, uid, csrf, accounts, seen, MAX_PAGES);
        pages += r.pages;
        complete = r.complete;
      }
      return { accounts: accounts, complete: complete, pageCount: pages };
    },

    /** 한 명 언팔 (팝업에서 그 계정을 직접 눌렀을 때만). 계정 번호는 API 수집 때 받아 둔 값을 씁니다. */
    /** 지금 로그인된 계정의 식별값 (스캔 때 저장해 두고 언팔 때 같은지 확인) */
    loginId: function () { return root.SURUtil.readCookie('ds_user_id') || ''; },

    unfollow: async function (acc, me, owner) {
      var U = root.SURUtil;
      var uid = P.loginId();
      if (!uid || !owner || String(uid) !== String(owner)) return { ok: false, error: '스캔할 때와 지금 로그인된 계정이 다르거나 확인할 수 없습니다. 다시 스캔한 뒤 시도해 주세요.' };
      if (!acc.id) return { ok: false, error: '@' + acc.u + ' 의 계정 번호가 없습니다. 다시 스캔한 뒤 시도해 주세요.' };
      var headers = { 'x-ig-app-id': '238260118697367', 'x-csrftoken': U.readCookie('csrftoken') || '', 'x-fb-lsd': U.readCookie('lsd') || '', 'x-asbd-id': '129477' };
      var json;
      try {
        json = await U.fetchJson('https://www.threads.com/api/v1/friendships/destroy/' + encodeURIComponent(acc.id) + '/', {
          method: 'POST',
          body: 'user_id=' + encodeURIComponent(acc.id),
          headers: headers,
          retries: 0
        });
      } catch (e) {
        // 요청은 나갔을 수 있으므로 하루 횟수에 넣습니다(attempted).
        return { ok: false, attempted: true, error: 'Threads 언팔 요청 실패: ' + String(e && e.message ? e.message : e).slice(0, 80) };
      }
      var fs = json && json.friendship_status;
      if (json && json.status === 'ok' && (!fs || fs.following === false)) return { ok: true };
      return { ok: false, attempted: true, error: (json && json.message) || 'Threads 가 언팔 요청을 거절했습니다.' };
    },

    domCollect: async function (kind, ctx) {
      var D = root.SURDOM;
      var container = await D.waitFor(function () {
        var c = D.pickScrollContainer(['[role="dialog"] div', '[role="dialog"]']);
        return c && c !== document.scrollingElement && c.querySelectorAll('a[href^="/@"]').length > 1 ? c : null;
      }, 8000, 250);

      var rootEl = container || D.pickScrollContainer(['main']);
      var accounts = [];
      var collect = function () {
        var list = D.collectLinks(rootEl, { linkPattern: /^\/@([A-Za-z0-9._]+)\/?$/, blocked: BLOCKED });
        return list;
      };
      var res = await D.scrollToEnd({
        root: rootEl,
        collect: collect,
        onBatch: function (added, total) { ctx.progress(kind, total, 'DOM'); accounts = accounts.concat(added); },
        shouldStop: ctx.shouldStop,
        onHidden: ctx.onHidden,
        maxRounds: 600,
        settleRounds: 5
      });
      return { accounts: accounts, complete: !!container && !res.hitMax, rounds: res.rounds, hidden: res.hidden };
    },

    /** 유령 팔로워 1단계: 내 프로필 글 목록에서 최근 n개 글의 코드를 모읍니다. */
    ghostListPosts: async function (n, ctx) {
      var D = root.SURDOM;
      var me = String(ctx.me || '').toLowerCase();
      await closeStrayDialog(D);
      var codes = [];
      var postSel = 'a[href^="/@' + cssEscape(me) + '/post/"]';
      // ponytail: 바로 다음이 await 문이라 함수 표현식으로 둡니다 (quickjs 구문 검사 버그 회피).
      var collect = function () {
        var out = [];
        var links = document.querySelectorAll(postSel);
        for (var i = 0; i < links.length; i++) {
          var m = /^\/@[A-Za-z0-9._]+\/post\/([A-Za-z0-9_-]+)/.exec(links[i].getAttribute('href') || '');
          if (m) out.push({ u: m[1] });
        }
        return out;
      };
      await D.scrollToEnd({
        // 스레드 프로필은 페이지 전체가 스크롤됩니다(안쪽 상자를 고르면 첫 2~3개에서 멈춤, 11-29 실계정).
        root: document.scrollingElement || document.documentElement,
        collect: collect,
        onBatch: function (added) {
          for (var i = 0; i < added.length && codes.length < n; i++) codes.push(added[i].u);
          ctx.progress('ghost-list', codes.length, 'dom');
        },
        shouldStop: function () { return ctx.shouldStop() || codes.length >= n; },
        maxRounds: 200,
        settleRounds: 3
      });
      if (codes.length === 0) {
        throw new Error('최근 글을 찾지 못했습니다. 프로필에 올린 글이 있는지 확인해 주세요.');
      }
      return { codes: codes };
    },

    /**
     * 유령 팔로워 2단계: 글 상세 페이지 하나의 반응자(좋아요 + 답글 작성자).
     * "활동 보기" → 다이얼로그로 좋아요, data-pressable-container(time 있는 것만) 로 답글을 봅니다.
     */
    ghostPostReactions: async function (code, ctx) {
      var D = root.SURDOM;
      var me = String(ctx.me || '').toLowerCase();
      var notes = [];
      var reactors = Object.create(null);

      await closeStrayDialog(D);

      // 1) 답글 — 첫 컨테이너(원글)와 내 핸들은 제외, time 요소가 있는 컨테이너만(추천 카드는 time 없음)
      var containers = document.querySelectorAll('div[data-pressable-container]');
      var sawOriginal = false;
      for (var i = 0; i < containers.length; i++) {
        if (!containers[i].querySelector('time')) continue;
        var link = containers[i].querySelector('a[href^="/@"]');
        if (!link) continue;
        var m = /^\/@([A-Za-z0-9._]+)/.exec(link.getAttribute('href') || '');
        if (!m) continue;
        if (!sawOriginal) { sawOriginal = true; continue; }
        var handle = m[1].toLowerCase();
        if (handle === me || reactors[handle]) continue;
        reactors[handle] = D.normText(link.textContent || '');
      }
      if (!sawOriginal) notes.push('글 ' + code + ': 답글 영역을 찾지 못했습니다(일부 답글만 세었을 수 있습니다).');

      // 2) 좋아요 — "활동 보기"(View activity) 버튼 → 다이얼로그
      var likesOk = false;
      var btn = findActivityButton(D);
      if (!btn) {
        notes.push('글 ' + code + ': "활동 보기" 버튼을 찾지 못해 좋아요는 세지 못했습니다.');
      } else {
        try {
          btn.click();
          var dialog = await D.waitFor(function () {
            var ds = document.querySelectorAll('[role="dialog"]');
            for (var d = ds.length - 1; d >= 0; d--) if (ds[d].querySelector('a[href^="/@"]')) return ds[d];
            return null;
          }, 6000, 200);
          if (!dialog) {
            notes.push('글 ' + code + ': 좋아요 창(게시물 활동)이 열리지 않았습니다.');
          } else {
            likesOk = true;
            await root.SURUtil.sleep(400 + Math.random() * 300);
            var scrollBox = D.pickScrollContainer(['[role="dialog"] div']) || dialog;
            await D.scrollToEnd({
              root: scrollBox,
              collect: function () {
                var out = [];
                var links = dialog.querySelectorAll('a[href^="/@"]');
                for (var j = 0; j < links.length; j++) {
                  var hm = /^\/@([A-Za-z0-9._]+)/.exec(links[j].getAttribute('href') || '');
                  if (!hm) continue;
                  out.push({ u: hm[1].toLowerCase(), n: D.normText(links[j].textContent || '') });
                }
                return out;
              },
              onBatch: function (added) {
                for (var k = 0; k < added.length; k++) {
                  if (added[k].u === me) continue;
                  if (!reactors[added[k].u]) reactors[added[k].u] = added[k].n;
                }
              },
              shouldStop: ctx.shouldStop,
              maxRounds: 100,
              settleRounds: 3,
              minIdleMs: 2000
            });
            await closeStrayDialog(D);
          }
        } catch (e) {
          likesOk = false;
          notes.push('글 ' + code + ': 좋아요 수집 실패 (' + (e && e.message ? e.message : e) + ')');
        }
      }

      var accounts = Object.keys(reactors).map(function (h) { return { u: h, n: reactors[h] || '' }; });
      // M4: 답글·좋아요 둘 다 읽지 못했으면(반응 0회가 아니라 읽기 자체가 실패) 이 글은 "실패"로 셉니다.
      return { accounts: accounts, notes: notes, ok: sawOriginal || likesOk };
    }
  };

  /** 좌측 내비게이션의 "내 프로필" 아이콘 링크 — 항상 로그인 계정의 프로필을 가리킵니다(X 의 AppTabBar_Profile_Link 와 같은 역할).
   *  (주의) 지금 보고 있는 페이지 경로를 읽는 detectMe() 와는 다릅니다 — 로그인 계정 확인에는 이 함수만 씁니다. */
  function navProfileHandle() {
    var links = document.querySelectorAll('a[href^="/@"]');
    for (var i = 0; i < links.length; i++) {
      if (!links[i].querySelector('img')) continue;
      var m = /^\/@([A-Za-z0-9._]+)/.exec(links[i].getAttribute('href') || '');
      if (m) return m[1];
    }
    return '';
  }

  /** 열려 있는 다이얼로그가 있으면 Escape 로 닫습니다(버튼을 누르지 않습니다). */
  async function closeStrayDialog(D) {
    if (!document.querySelector('[role="dialog"]')) return;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    await D.waitFor(function () { return document.querySelector('[role="dialog"]') ? null : true; }, 2000, 150);
  }

  /** "활동 보기"(View activity) — 글자 또는 svg title 로 찾습니다. 조회/인사이트 등 다른 버튼은 누르지 않습니다. */
  function findActivityButton(D) {
    var WORDS = ['활동 보기', 'view activity'];
    var nodes = document.querySelectorAll('[role="button"], button');
    for (var x = 0; x < nodes.length; x++) {
      var el = nodes[x];
      var label = ((el.getAttribute('aria-label') || '') + ' ' + D.normText(el.textContent || '')).toLowerCase();
      var titleEl = el.querySelector('svg title');
      if (titleEl) label += ' ' + String(titleEl.textContent || '').toLowerCase();
      for (var y = 0; y < WORDS.length; y++) if (label.indexOf(WORDS[y]) !== -1) return el;
    }
    return null;
  }

  /** CSS 선택자 문자열에 핸들을 넣기 전에 특수문자를 안전하게 처리합니다. */
  function cssEscape(s) {
    if (root.CSS && typeof root.CSS.escape === 'function') return root.CSS.escape(s);
    return String(s).replace(/["\\]/g, '\\$&');
  }

  /**
   * 모달 상단의 탭(팔로워/팔로잉)을 찾습니다.
   * 목록의 각 행에도 "팔로잉" 버튼이 있으므로, 첫 프로필 링크보다 앞에 있는 요소만 후보로 삼습니다.
   */
  function findTab(dialog, words) {
    var firstLink = dialog.querySelector('a[href^="/@"]');
    var wanted = words.map(function (w) { return String(w).toLowerCase(); });
    var selectors = ['[role="tab"]', '[role="button"]', 'button', 'div[tabindex]', 'span'];
    for (var i = 0; i < selectors.length; i++) {
      var nodes = dialog.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (firstLink && !(el.compareDocumentPosition(firstLink) & 4)) continue; // 4 = FOLLOWING
        if (el.querySelector('a[href^="/@"]')) continue;
        var text = String(el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!text || text.length > 40) continue;
        for (var k = 0; k < wanted.length; k++) {
          if (text.indexOf(wanted[k]) !== -1) return el;
        }
      }
    }
    return null;
  }

  /** 모달 안 첫 몇 개 프로필 링크 — 탭 전환으로 목록이 바뀌었는지 확인하는 용도 */
  function firstHandles(el) {
    try {
      var links = el.querySelectorAll('a[href^="/@"]');
      var out = [];
      for (var i = 0; i < links.length && i < 5; i++) out.push(links[i].getAttribute('href'));
      return out.join('|');
    } catch (e) { return ''; }
  }

  function countLinks(el) {
    try { return el.querySelectorAll('a[href]').length; } catch (e) { return 0; }
  }

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.threads = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
