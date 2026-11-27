/*!
 * platforms/x.js — X (Twitter) 수집기
 * -----------------------------------------------------------------------------
 * X 는 웹 GraphQL 의 queryId/베어러 토큰이 수시로 바뀌어 API 직접 호출이 취약합니다.
 * 그래서 X 는 "목록 페이지 DOM 스크롤" 이 1순위입니다. (팔로워 목록은 로그인 세션으로 렌더됨)
 *  - followers: https://x.com/<me>/followers
 *  - following: https://x.com/<me>/following
 */
(function (root) {
  'use strict';

  var BLOCKED = {
    home: 1, explore: 1, notifications: 1, messages: 1, i: 1, settings: 1, compose: 1,
    search: 1, bookmarks: 1, jobs: 1, communities: 1, premium: 1, verified: 1, lists: 1,
    grok: 1, tos: 1, privacy: 1, help: 1, about: 1, login: 1, logout: 1, signup: 1,
    account: 1, download: 1, intent: 1, share: 1, hashtag: 1, who_to_follow: 1,
    'i/flow': 1, rules: 1, ads: 1, business: 1, developers: 1, connect_people: 1
  };

  var P = {
    id: 'x',
    label: 'X',
    hosts: ['x.com', 'twitter.com'],
    profileUrl: function (me) { return 'https://x.com/' + me; },
    listUrl: function (kind, me) { return 'https://x.com/' + me + '/' + kind; },

    detectMe: function () {
      var link = document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
      if (link) {
        var h = link.getAttribute('href') || '';
        var m = /^\/([A-Za-z0-9_]{1,15})$/.exec(h);
        if (m && !BLOCKED[m[1]]) return m[1];
      }
      // 현재 URL 이 프로필/목록 페이지면 그 값을 사용
      var p = /^\/([A-Za-z0-9_]{1,15})(?:\/(followers|following|verified_followers))?\/?$/.exec(location.pathname);
      if (p && !BLOCKED[p[1]]) return p[1];
      var title = document.title || '';
      var t = /\(@([A-Za-z0-9_]{1,15})\)/.exec(title);
      if (t) return t[1];
      var acct = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
      if (acct) {
        var txt = (acct.textContent || '');
        var at = /@([A-Za-z0-9_]{1,15})/.exec(txt);
        if (at) return at[1];
      }
      return '';
    },

    /** 프로필 헤더의 팔로워/팔로잉 링크 숫자 (목록 페이지에는 숫자가 없어 프로필에서 읽습니다) */
    profileCounts: async function (me) {
      var U = root.SURUtil;
      var out = { followers: null, following: null };
      var base = '/' + String(me || '');
      for (var t = 0; t < 40 && (!out.followers || !out.following); t++) {
        if (!out.followers) out.followers = linkCount([base + '/verified_followers', base + '/followers']);
        if (!out.following) out.following = linkCount([base + '/following']);
        if (!out.followers || !out.following) await U.sleep(250);
      }
      return out;
    },

    prepare: async function (kind, ctx) {
      // 목록은 페이지 자체이므로 별도 모달을 열 필요 없음.
      var D = root.SURDOM;
      await D.waitFor(function () {
        return document.querySelectorAll('[data-testid="UserCell"]').length > 0 ? true : null;
      }, 6000, 250);
      return true;
    },

    /**
     * 한 명 언팔. X 는 언팔 API 가 자주 바뀌어, 그 사람 프로필의 "팔로잉" 버튼을 눌러 확인까지 누릅니다.
     * 백그라운드가 탭을 그 프로필로 옮긴 뒤 부릅니다.
     */
    /** 지금 로그인된 계정의 핸들 (왼쪽 메뉴의 내 프로필 링크) */
    loginId: function () {
      var mine = document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
      return mine ? String(mine.getAttribute('href') || '').replace(/^\//, '').toLowerCase() : '';
    },

    unfollow: async function (acc, me, owner) {
      var D = root.SURDOM;
      var U = root.SURUtil;
      var cur = await D.waitFor(function () { return P.loginId(); }, 5000, 250);
      if (!cur || !owner || cur !== String(owner).toLowerCase()) return { ok: false, error: '스캔할 때와 지금 로그인된 계정이 다르거나 확인할 수 없습니다. 다시 스캔한 뒤 시도해 주세요.' };
      if (location.pathname.replace(/\/+$/, '').toLowerCase() !== '/' + String(acc.u).toLowerCase()) {
        return { ok: false, error: '@' + acc.u + ' 프로필로 이동하지 못했습니다.' };
      }
      // 프로필 헤더의 버튼만 봅니다. 아래 "추천" 목록의 팔로우 버튼과 섞이지 않도록.
      var header = function () {
        var col = document.querySelector('[data-testid="primaryColumn"]') || document;
        return col.querySelector('[data-testid="placementTracking"]') || col;
      };
      var btn = await D.waitFor(function () { return header().querySelector('[data-testid$="-unfollow"]'); }, 10000, 250);
      if (!btn) {
        if (header().querySelector('[data-testid$="-follow"]')) return { ok: true, already: true };
        return { ok: false, error: '@' + acc.u + ' 프로필에서 팔로잉 버튼을 찾지 못했습니다.' };
      }
      var box = btn.closest('[data-testid="placementTracking"]') || btn.parentElement || header();
      btn.click();
      var confirm = await D.waitFor(function () { return document.querySelector('[data-testid="confirmationSheetConfirm"]'); }, 5000, 200);
      if (!confirm) return { ok: false, error: '언팔 확인 창이 뜨지 않았습니다.' };
      confirm.click();
      // 여기부터는 요청이 나갔을 수 있으므로 실패여도 하루 횟수에 넣습니다(attempted).
      // 반영 신호: 헤더에 "팔로우" 버튼이 생기거나, 확인 창이 닫힌 뒤 "팔로잉" 버튼이 사라짐. X 화면 갱신이 늦을 때가 있어 10초 기다립니다.
      var done = await D.waitFor(function () {
        if (box.querySelector('[data-testid$="-follow"]') || header().querySelector('[data-testid$="-follow"]')) return true;
        return !document.querySelector('[data-testid="confirmationSheetConfirm"]') && !header().querySelector('[data-testid$="-unfollow"]');
      }, 10000, 250);
      // 화면이 잠깐 비었다가 다시 그려지는 경우를 걸러냅니다.
      if (done) {
        await U.sleep(600);
        if (header().querySelector('[data-testid$="-unfollow"]') && !header().querySelector('[data-testid$="-follow"]')) done = false;
      }
      await U.sleep(300);
      return done ? { ok: true } : { ok: false, attempted: true, error: '언팔이 반영됐는지 확인하지 못했습니다. 프로필을 확인해 주세요.' };
    },

    domCollect: async function (kind, ctx) {
      var D = root.SURDOM;
      var accounts = [];

      function collect() {
        var out = [];
        var seen = Object.create(null);
        // 오른쪽 "팔로우 추천" 칸에도 UserCell 이 있으므로 본문 열에서만 읽습니다.
        var scope = document.querySelector('[data-testid="primaryColumn"]') || document;
        var cells = scope.querySelectorAll('[data-testid="UserCell"]');
        for (var i = 0; i < cells.length; i++) {
          var cell = cells[i];
          var link = cell.querySelector('a[href^="/"][role="link"], a[href^="/"]');
          if (!link) continue;
          var href = (link.getAttribute('href') || '').split('?')[0];
          var m = /^\/([A-Za-z0-9_]{1,15})$/.exec(href);
          if (!m) continue;
          var handle = m[1].toLowerCase();
          if (BLOCKED[handle] || seen[handle]) continue;
          seen[handle] = true;
          var nameEl = cell.querySelector('[data-testid="User-Name"] span');
          var name = nameEl ? D.normText(nameEl.textContent) : '';
          out.push({ u: handle, n: name });
        }
        return out;
      }

      var res = await D.scrollToEnd({
        root: document.scrollingElement || document.documentElement,
        collect: collect,
        onBatch: function (added, total) { ctx.progress(kind, total, 'DOM'); accounts = accounts.concat(added); },
        shouldStop: ctx.shouldStop,
        onHidden: ctx.onHidden,
        maxRounds: 1200,
        settleRounds: 6,
        delayMin: 700,
        delayMax: 1300
      });

      // 목록이 아예 비어 있으면 페이지가 막혔을 가능성
      if (accounts.length === 0) {
        var empty = D.normText(document.body ? document.body.innerText : '').slice(0, 120);
        throw new Error('목록을 읽지 못했습니다. 로그인 상태와 페이지를 확인해 주세요. (' + empty + ')');
      }
      return { accounts: accounts, complete: !res.hitMax, rounds: res.rounds, hidden: res.hidden };
    }
  };

  function linkCount(hrefs) {
    for (var i = 0; i < hrefs.length; i++) {
      var links = document.querySelectorAll('a[href]');
      for (var j = 0; j < links.length; j++) {
        if ((links[j].getAttribute('href') || '').toLowerCase() !== hrefs[i].toLowerCase()) continue;
        var c = root.SURUtil.parseCount(links[j].textContent);
        if (c) return c;
      }
    }
    return null;
  }

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.x = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
