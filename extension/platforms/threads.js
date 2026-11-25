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

    /** 팔로워/팔로잉 모달 열기 */
    prepare: async function (kind, ctx) {
      var D = root.SURDOM;
      var existing = D.pickScrollContainer(['[role="dialog"] div']);
      if (existing && existing !== document.scrollingElement && countLinks(existing) > 3) {
        return true; // 이미 목록이 열려 있음
      }
      var words = kind === 'followers'
        ? ['followers', '팔로워', 'follower']
        : ['following', '팔로잉', '팔로우 중'];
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
      var accounts = [];
      var maxId = null;
      var pages = 0;
      var complete = false;

      while (pages < 40) {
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
          if (!handle) continue;
          accounts.push({ u: handle, n: u.full_name || (u.user && u.user.full_name) || '', id: String(u.pk || (u.user && u.user.pk) || '') || undefined });
        }
        ctx.progress(kind, accounts.length, 'API');
        pages++;
        maxId = json.next_max_id || null;
        if (!maxId || users.length === 0) { complete = true; break; }
        await ctx.delay();
      }
      return { accounts: accounts, complete: complete, pageCount: pages };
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
        maxRounds: 600,
        settleRounds: 5
      });
      return { accounts: accounts, complete: !!container, rounds: res.rounds };
    }
  };

  function countLinks(el) {
    try { return el.querySelectorAll('a[href]').length; } catch (e) { return 0; }
  }

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.threads = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
