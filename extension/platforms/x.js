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
      // M2: 다른 확인 창(예: 차단 확인)이 이미 떠 있으면, 그걸 대신 누르지 않도록 중단합니다.
      if (document.querySelector('[data-testid="confirmationSheetConfirm"]')) {
        return { ok: false, error: '다른 확인 창이 이미 열려 있습니다. 닫고 다시 시도해 주세요.' };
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
      // M2: 버튼의 aria-label 에 대상 핸들이 들어 있는지 확인합니다(다른 사람 버튼을 잘못 누르지 않도록).
      var ariaLabel = String(btn.getAttribute('aria-label') || '').toLowerCase();
      if (ariaLabel.indexOf(String(acc.u).toLowerCase()) === -1) {
        return { ok: false, error: '언팔 버튼이 @' + acc.u + ' 것인지 확인하지 못했습니다.' };
      }
      var box = btn.closest('[data-testid="placementTracking"]') || btn.parentElement || header();
      btn.click();
      var confirm = await D.waitFor(function () { return document.querySelector('[data-testid="confirmationSheetConfirm"]'); }, 5000, 200);
      // 여기부터는 이미 버튼을 눌렀으므로(헤더 클릭) 실패해도 attempted 로 돌립니다(M6).
      if (!confirm) return { ok: false, attempted: true, error: '언팔 확인 창이 뜨지 않았습니다.' };
      // M2: 확인 창 문구에 대상 핸들이나 "언팔로우/unfollow" 가 있는지 확인합니다(다른 확인 창을 누르지 않도록).
      var sheetScope = confirm.closest('[role="dialog"], [role="alertdialog"]') || document.body;
      var sheetText = String(sheetScope.textContent || '').toLowerCase();
      var looksRight = sheetText.indexOf(String(acc.u).toLowerCase()) !== -1 ||
        sheetText.indexOf('unfollow') !== -1 || sheetText.indexOf('언팔로우') !== -1 || sheetText.indexOf('팔로우 취소') !== -1;
      if (!looksRight) {
        return { ok: false, attempted: true, error: '확인 창 내용이 언팔로우로 확인되지 않아 중단했습니다.' };
      }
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
    },

    /** 유령 팔로워 1단계: 내 타임라인에서 최근 n개 "내 글"의 ID를 모읍니다 (재게시는 다른 핸들이라 자연히 제외). */
    ghostListPosts: async function (n, ctx) {
      var D = root.SURDOM;
      var me = String(ctx.me || '').toLowerCase();
      var meRe = escapeRegExp(me);
      var ids = [];
      // ponytail: 바로 다음이 await 문이라 함수 표현식으로 둡니다 (quickjs 구문 검사 버그 회피).
      var collect = function () {
        var out = [];
        var arts = document.querySelectorAll('article[data-testid="tweet"]');
        for (var i = 0; i < arts.length; i++) {
          var t = arts[i].querySelector('time');
          var a = t ? t.closest('a[href*="/status/"]') : null;
          if (!a) continue;
          var href = (a.getAttribute('href') || '').split('?')[0];
          var m = new RegExp('^/' + meRe + '/status/(\\d+)$').exec(href);
          if (!m) continue;
          out.push({ u: m[1] });
        }
        return out;
      };
      await D.scrollToEnd({
        root: document.scrollingElement || document.documentElement,
        collect: collect,
        onBatch: function (added) {
          for (var i = 0; i < added.length && ids.length < n; i++) ids.push(added[i].u);
          ctx.progress('ghost-list', ids.length, 'dom');
        },
        shouldStop: function () { return ctx.shouldStop() || ids.length >= n; },
        maxRounds: 200,
        settleRounds: 4
      });
      if (ids.length === 0) {
        throw new Error('최근 글을 찾지 못했습니다. 프로필에 올린 글이 있는지 확인해 주세요.');
      }
      return { codes: ids };
    },

    /**
     * 유령 팔로워 2단계: 글 하나의 반응자. 좋아요 페이지(.../likes)와 글 상세 페이지를 각각
     * 따로 불러 호출되며, ctx.postPage 로 지금 어느 페이지인지 압니다(배경이 두 번 이동·주입).
     */
    ghostPostReactions: async function (id, ctx) {
      var D = root.SURDOM;
      var me = String(ctx.me || '').toLowerCase();
      if (ctx.postPage === 'replies') return ghostReplies(id, ctx, me, D);
      return ghostLikes(id, ctx, me, D);
    }
  };

  /** X 는 15초까지 느리게 뜰 수 있어 넉넉히 기다립니다 (실계정 확인 필요). */
  async function ghostLikes(id, ctx, me, D) {
    var notes = [];
    var out = [];
    var seen = Object.create(null);
    await D.waitFor(function () {
      return document.querySelector('[data-testid="primaryColumn"] [data-testid="UserCell"]') ? true : null;
    }, 15000, 300);
    // ponytail: 바로 다음이 await 문이라 함수 표현식으로 둡니다 (quickjs 구문 검사 버그 회피).
    var collect = function () {
      var list = [];
      var col = document.querySelector('[data-testid="primaryColumn"]') || document;
      var cells = col.querySelectorAll('[data-testid="UserCell"]');
      for (var i = 0; i < cells.length; i++) {
        var link = cells[i].querySelector('a[href^="/"]');
        if (!link) continue;
        var m = /^\/([A-Za-z0-9_]{1,15})$/.exec((link.getAttribute('href') || '').split('?')[0]);
        if (!m) continue;
        var h = m[1].toLowerCase();
        if (h === me) continue;
        var nameEl = cells[i].querySelector('[data-testid="User-Name"] span');
        list.push({ u: h, n: nameEl ? D.normText(nameEl.textContent) : '' });
      }
      return list;
    };
    await D.scrollToEnd({
      root: document.scrollingElement || document.documentElement,
      collect: collect,
      onBatch: function (added) {
        for (var i = 0; i < added.length; i++) {
          if (!seen[added[i].u]) { seen[added[i].u] = true; out.push(added[i]); }
        }
      },
      shouldStop: ctx.shouldStop,
      maxRounds: 150,
      settleRounds: 4
    });
    var readOk = out.length > 0 || !!document.querySelector('[data-testid="UserCell"]');
    if (!readOk) {
      notes.push('글 ' + id + ': 좋아요 목록을 읽지 못했습니다.');
    }
    return { accounts: out, notes: notes, ok: readOk };
  }

  /** 원글(time 의 href 가 이 글 ID) 다음에 오는 article 들의 작성자를 답글로 봅니다. */
  async function ghostReplies(id, ctx, me, D) {
    var notes = [];
    await D.waitFor(function () { return document.querySelectorAll('article[data-testid="tweet"]').length > 0 ? true : null; }, 15000, 300);
    // 답글이 늦게 붙는 경우를 위해 몇 번 더 기다리며 스크롤합니다.
    await D.scrollToEnd({
      root: document.scrollingElement || document.documentElement,
      collect: function () { return []; },
      onBatch: function () {},
      shouldStop: ctx.shouldStop,
      maxRounds: 6,
      settleRounds: 2,
      minIdleMs: 1200
    });
    var reactors = Object.create(null);
    var arts = document.querySelectorAll('article[data-testid="tweet"]');
    var passedOriginal = false;
    var idRe = new RegExp('/status/' + escapeRegExp(id) + '$');
    for (var i = 0; i < arts.length; i++) {
      var t = arts[i].querySelector('time');
      var link = t ? t.closest('a[href*="/status/"]') : null;
      var isOriginal = link && idRe.test((link.getAttribute('href') || '').split('?')[0]);
      if (isOriginal) { passedOriginal = true; continue; }
      if (!passedOriginal) continue;
      // 참고 항목: 추천·광고로 끼어든 글(소셜 컨텍스트 배지가 있는 article)은 답글이 아니므로 뺍니다.
      if (arts[i].querySelector('[data-testid="socialContext"]')) continue;
      var nameLink = arts[i].querySelector('[data-testid="User-Name"] a[href^="/"]');
      if (!nameLink) continue;
      var hm = /^\/([A-Za-z0-9_]{1,15})$/.exec((nameLink.getAttribute('href') || '').split('?')[0]);
      if (!hm) continue;
      var handle = hm[1].toLowerCase();
      if (handle === me || reactors[handle]) continue;
      var nameEl = arts[i].querySelector('[data-testid="User-Name"] span');
      reactors[handle] = nameEl ? D.normText(nameEl.textContent) : '';
    }
    if (!passedOriginal) notes.push('글 ' + id + ': 원글을 찾지 못해 답글은 세지 못했습니다.');
    var accounts = Object.keys(reactors).map(function (h) { return { u: h, n: reactors[h] || '' }; });
    return { accounts: accounts, notes: notes, ok: passedOriginal };
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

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
