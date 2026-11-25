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

    prepare: async function (kind, ctx) {
      // 목록은 페이지 자체이므로 별도 모달을 열 필요 없음.
      var D = root.SURDOM;
      await D.waitFor(function () {
        return document.querySelectorAll('[data-testid="UserCell"]').length > 0 ? true : null;
      }, 6000, 250);
      return true;
    },

    domCollect: async function (kind, ctx) {
      var D = root.SURDOM;
      var accounts = [];

      function collect() {
        var out = [];
        var seen = Object.create(null);
        var cells = document.querySelectorAll('[data-testid="UserCell"]');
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
      return { accounts: accounts, complete: !res.hitMax, rounds: res.rounds };
    }
  };

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.x = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
