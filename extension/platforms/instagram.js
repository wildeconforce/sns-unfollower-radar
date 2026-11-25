/*!
 * platforms/instagram.js — Instagram 수집기
 * -----------------------------------------------------------------------------
 * 1순위: /api/v1/friendships/{uid}/followers|following (로그인 쿠키 + x-ig-app-id)
 * 2순위: 프로필의 팔로워/팔로잉 모달 DOM 스크롤 수집
 */
(function (root) {
  'use strict';

  var BLOCKED = {
    explore: 1, reel: 1, reels: 1, direct: 1, accounts: 1, p: 1, stories: 1,
    about: 1, legal: 1, developer: 1, api: 1, web: 1, challenge: 1, emaillogin: 1,
    directory: 1, your_activity: 1, session: 1, privacy: 1, terms: 1, blog: 1,
    press: 1, jobs: 1, help: 1
  };

  // API 한 페이지 50명 × 400 = 최대 2만 명. 넘으면 미완료로 표시됩니다.
  var MAX_PAGES = 400;

  var P = {
    id: 'instagram',
    label: 'Instagram',
    hosts: ['instagram.com'],
    profileUrl: function (me) { return 'https://www.instagram.com/' + me + '/'; },
    listUrl: function (kind, me) { return 'https://www.instagram.com/' + me + '/'; },

    detectMe: function () {
      var m = /^\/([A-Za-z0-9._]+)\/?$/.exec(location.pathname);
      if (m && !BLOCKED[m[1].toLowerCase()]) return m[1];
      var canon = document.querySelector('link[rel="canonical"]');
      if (canon) {
        var c = /instagram\.com\/([A-Za-z0-9._]+)\/?/.exec(canon.getAttribute('href') || '');
        if (c && c[1] !== '') return c[1];
      }
      var og = document.querySelector('meta[property="og:url"]');
      if (og) {
        var o = /instagram\.com\/([A-Za-z0-9._]+)\/?/.exec(og.getAttribute('content') || '');
        if (o) return o[1];
      }
      var title = document.title || '';
      var t = /\(@([A-Za-z0-9._]+)\)/.exec(title);
      if (t) return t[1];
      var meta = document.querySelector('meta[name="description"]');
      if (meta) {
        var d = /@([A-Za-z0-9._]+)/.exec(meta.getAttribute('content') || '');
        if (d) return d[1];
      }
      return '';
    },

    prepare: async function (kind, ctx) {
      var D = root.SURDOM;
      var words = kind === 'followers'
        ? ['followers', '팔로워']
        : ['following', '팔로잉', '팔로우'];
      // 앞 단계(팔로워)의 모달이 열려 있으면 먼저 닫습니다. 그대로 두면 같은 목록을 다시 읽습니다.
      var open = document.querySelector('[role="dialog"]');
      if (open) {
        var closeIcon = open.querySelector('svg[aria-label="닫기"], svg[aria-label="Close"]');
        var closeBtn = closeIcon ? (closeIcon.closest('button, [role="button"]') || closeIcon) : null;
        if (closeBtn) { try { closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })); } catch (e) { /* noop */ } }
        await D.waitFor(function () { return document.querySelector('[role="dialog"]') ? null : true; }, 2500, 200);
      }
      var el = document.querySelector('a[href$="/' + kind + '/"]');
      if (!el) el = root.SURUtil.findByText(['a', 'button', 'div[role="button"]', 'span[role="link"]'], words);
      if (!el) return false;
      try { el.click(); } catch (e) { return false; }
      var dialog = await D.waitFor(function () {
        var d = document.querySelector('[role="dialog"]');
        return d && d.querySelectorAll('a[href^="/"]').length > 1 ? d : null;
      }, 7000, 250);
      if (!dialog) return false;
      await root.SURUtil.sleep(600 + Math.random() * 500);
      return true;
    },

    apiCollect: async function (kind, ctx) {
      var uid = ctx.readCookie('ds_user_id');
      if (!uid) throw new Error('로그인 세션(ds_user_id)을 찾지 못했습니다.');
      var csrf = ctx.readCookie('csrftoken') || '';
      await root.SURUtil.assertLoginMatches('https://www.instagram.com', uid,
        { 'x-ig-app-id': '936619743392459', 'x-csrftoken': csrf }, ctx.me);
      var accounts = [];
      var maxId = null;
      var pages = 0;
      var complete = false;

      while (pages < MAX_PAGES) {
        if (ctx.shouldStop()) throw new Error('STOPPED');
        var url = 'https://www.instagram.com/api/v1/friendships/' + encodeURIComponent(uid) + '/' + kind + '/?count=50';
        if (maxId) url += '&max_id=' + encodeURIComponent(maxId);
        var json = await ctx.fetchJson(url, {
          headers: {
            'x-ig-app-id': '936619743392459',
            'x-csrftoken': csrf,
            'x-ig-www-claim': ctx.readCookie('ig_did') ? '0' : '0'
          },
          retries: 1
        });
        if (json.message && !json.users) throw new Error('API 응답: ' + json.message);
        var users = json.users || [];
        if (!Array.isArray(users) || users.length === 0) { complete = true; break; }
        for (var i = 0; i < users.length; i++) {
          var u = users[i];
          if (u.username) accounts.push({ u: u.username, n: u.full_name || '', id: u.pk ? String(u.pk) : undefined });
        }
        ctx.progress(kind, accounts.length, 'API');
        pages++;
        maxId = json.next_max_id || null;
        if (!maxId) { complete = true; break; }
        await ctx.delay();
      }
      return { accounts: accounts, complete: complete, pageCount: pages };
    },

    domCollect: async function (kind, ctx) {
      var D = root.SURDOM;
      var container = await D.waitFor(function () {
        var d = document.querySelector('[role="dialog"]');
        if (!d) return null;
        var c = D.pickScrollContainer(['[role="dialog"] div']);
        return c && c !== document.scrollingElement ? c : d;
      }, 8000, 250);

      var accounts = [];
      var collect = function () {
        return D.collectLinks(container || document, {
          linkPattern: /^\/([A-Za-z0-9._]+)\/?$/,
          blocked: BLOCKED
        });
      };
      var res = await D.scrollToEnd({
        root: container || D.pickScrollContainer(['main']),
        collect: collect,
        onBatch: function (added, total) { ctx.progress(kind, total, 'DOM'); accounts = accounts.concat(added); },
        shouldStop: ctx.shouldStop,
        maxRounds: 800,
        settleRounds: 5
      });
      return { accounts: accounts, complete: !!container && !res.hitMax, rounds: res.rounds };
    }
  };

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.instagram = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
