/*!
 * platforms/facebook.js — Facebook 수집기 (베스트 에포트)
 * -----------------------------------------------------------------------------
 * Facebook 은 공개 API 가 없어 DOM 스크롤 수집만 지원합니다.
 *  - followers: https://www.facebook.com/<me>/followers
 *  - following: https://www.facebook.com/<me>/following
 * 개인정보 설정상 목록이 비공개면 수집되지 않습니다(그 자체가 정상 동작).
 */
(function (root) {
  'use strict';

  var BLOCKED = {
    home: 1, watch: 1, marketplace: 1, groups: 1, gaming: 1, friends: 1, followers: 1,
    following: 1, photos: 1, videos: 1, reels: 1, about: 1, settings: 1, help: 1,
    login: 1, logout: 1, signup: 1, search: 1, notifications: 1, messages: 1,
    bookmarks: 1, saved: 1, memories: 1, events: 1, pages: 1, ads: 1, business: 1,
    fundraisers: 1, 'profile.php': 1, 'story.php': 1, reel: 1, l: 1, share: 1,
    privacy: 1, policies: 1, terms: 1, legal: 1, plugins: 1, dialog: 1
  };

  var P = {
    id: 'facebook',
    label: 'Facebook',
    hosts: ['facebook.com'],
    profileUrl: function (me) { return 'https://www.facebook.com/' + me; },
    listUrl: function (kind, me) { return 'https://www.facebook.com/' + me + '/' + kind; },

    detectMe: function () {
      var p = /^\/([A-Za-z0-9._-]{3,50})\/?(?:followers|following)?\/?$/.exec(location.pathname);
      if (p && !BLOCKED[p[1].toLowerCase()]) return p[1];
      var og = document.querySelector('meta[property="og:url"]');
      if (og) {
        var m = /facebook\.com\/([A-Za-z0-9._-]{3,50})/.exec(og.getAttribute('content') || '');
        if (m && !BLOCKED[m[1].toLowerCase()]) return m[1];
      }
      var bar = document.querySelector('a[data-testid="blue_bar_profile_link"], a[href*="/me/"]');
      if (bar) {
        var h = /facebook\.com\/([A-Za-z0-9._-]{3,50})\/?$/.exec(bar.getAttribute('href') || '');
        if (h) return h[1];
      }
      var title = document.title || '';
      var t = /^(.+?)\s*[|｜]/.exec(title);
      if (t) return '';
      return '';
    },

    prepare: async function (kind, ctx) {
      var D = root.SURDOM;
      // 목록 페이지나 프로필 안의 탭으로 진입
      await D.waitFor(function () {
        var links = document.querySelectorAll('a[href*="/followers"], a[href*="/following"]');
        return links.length > 0 ? true : null;
      }, 5000, 250);
      return true;
    },

    domCollect: async function (kind, ctx) {
      var D = root.SURDOM;
      var accounts = [];

      function collect() {
        var out = [];
        var seen = Object.create(null);
        var scope = document.querySelector('[role="main"]') || document.body;
        if (!scope) return out;
        var links = scope.querySelectorAll('a[href]');
        for (var i = 0; i < links.length; i++) {
          var a = links[i];
          var href = (a.getAttribute('href') || '').split('?')[0].split('#')[0];
          var path = href.replace(/^https?:\/\/[^\/]+/, '');
          var m = /^\/([A-Za-z0-9._-]{3,50})\/?$/.exec(path);
          if (!m) continue;
          var handle = m[1].toLowerCase();
          if (BLOCKED[handle] || seen[handle]) continue;
          if (/^\d+$/.test(handle)) continue;
          seen[handle] = true;
          out.push({ u: handle, n: D.guessDisplayName(a, handle) });
        }
        return out;
      }

      var res = await D.scrollToEnd({
        root: document.scrollingElement || document.documentElement,
        collect: collect,
        onBatch: function (added, total) { ctx.progress(kind, total, 'DOM'); accounts = accounts.concat(added); },
        shouldStop: ctx.shouldStop,
        onHidden: ctx.onHidden,
        maxRounds: 900,
        settleRounds: 6
      });

      if (accounts.length === 0) {
        throw new Error('목록을 읽지 못했습니다. 프로필의 팔로워/팔로잉 목록이 공개되어 있는지 확인해 주세요.');
      }
      return { accounts: accounts, complete: !res.hitMax, rounds: res.rounds, hidden: res.hidden };
    }
  };

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.facebook = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
