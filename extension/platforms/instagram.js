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
  var ORIGIN = 'https://www.instagram.com';
  var APP_ID = '936619743392459';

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

    /**
     * 프로필에 표시된 팔로워/팔로잉 수 — 수집이 끝까지 됐는지 대조하는 기준입니다.
     * 1순위 로그인 계정 정보 API, 2순위 프로필 화면의 숫자.
     */
    profileCounts: async function (me) {
      var U = root.SURUtil;
      var out = { followers: null, following: null };
      var uid = U.readCookie('ds_user_id');
      var info = await profileInfo(me);
      // 프로필 주인과 로그인 계정이 다르면 목록 API 는 로그인 계정의 목록을 돌려줍니다 → 스캔하면 안 됩니다.
      if (info.id && uid && info.id !== String(uid)) out.mismatch = true;
      // API 로 확인하지 못하면 화면으로: 남의 프로필이면 헤더에 "팔로우/메시지 보내기"만 있고 "프로필 편집"이 없습니다.
      if (!info.id) {
        for (var w = 0; w < 20; w++) {
          var own = headerOwnership();
          if (own === 'other') out.mismatch = true;
          if (own) break;
          await U.sleep(250);
        }
      }
      if (typeof info.followers === 'number') out.followers = { n: info.followers, exact: true };
      if (typeof info.following === 'number') out.following = { n: info.following, exact: true };
      if (uid && (!out.followers || !out.following)) {
        var user = await U.loggedInUser(ORIGIN, uid, { 'x-ig-app-id': APP_ID, 'x-csrftoken': U.readCookie('csrftoken') || '' });
        if (user && String(user.username || '').toLowerCase() === String(me || '').toLowerCase()) {
          if (!out.followers && typeof user.follower_count === 'number') out.followers = { n: user.follower_count, exact: true };
          if (!out.following && typeof user.following_count === 'number') out.following = { n: user.following_count, exact: true };
        }
      }
      for (var t = 0; t < 20 && (!out.followers || !out.following); t++) {
        if (!out.followers) out.followers = domCount(me, 'followers') || U.labeledCount(['팔로워', 'followers', 'follower']);
        if (!out.following) out.following = domCount(me, 'following') || U.labeledCount(['팔로우', '팔로잉', 'following']);
        if (!out.followers || !out.following) await U.sleep(250);
      }
      return out;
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
      var info = await profileInfo(ctx.me);
      if (info.id && info.id !== String(uid)) {
        var err = new Error(loginMismatch(ctx.me));
        err.fatal = true;
        throw err;
      }
      await root.SURUtil.assertLoginMatches('https://www.instagram.com', uid,
        { 'x-ig-app-id': APP_ID, 'x-csrftoken': csrf }, ctx.me);
      var accounts = [];
      var maxId = null;
      var pages = 0;
      var complete = false;

      while (pages < MAX_PAGES) {
        if (ctx.shouldStop()) throw new Error('STOPPED');
        // 웹 클라이언트와 같은 search_surface 를 붙입니다. (없으면 팔로워 첫 페이지만 짧게 오는 경우가 있음)
        var url = ORIGIN + '/api/v1/friendships/' + encodeURIComponent(uid) + '/' + kind + '/?count=50' +
          (kind === 'followers' ? '&search_surface=follow_list_page' : '');
        if (maxId) url += '&max_id=' + encodeURIComponent(maxId);
        var json = await ctx.fetchJson(url, {
          headers: {
            'x-ig-app-id': APP_ID,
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
        // big_list 인데 다음 페이지 표시가 없으면 목록이 잘린 것입니다.
        if (!maxId) { complete = json.big_list !== true; break; }
        await ctx.delay();
      }
      return { accounts: accounts, complete: complete, pageCount: pages };
    },

    /**
     * 한 명 언팔. 사용자가 팝업에서 그 계정을 직접 눌렀을 때만 불립니다(일괄 언팔 없음).
     * @returns {Promise<{ok:boolean, error?:string}>}
     */
    /** 지금 로그인된 계정의 식별값 (스캔 때 저장해 두고 언팔 때 같은지 확인) */
    loginId: function () { return root.SURUtil.readCookie('ds_user_id') || ''; },

    unfollow: async function (acc, me, owner) {
      var U = root.SURUtil;
      var uid = P.loginId();
      if (!uid || !owner || String(uid) !== String(owner)) return { ok: false, error: '스캔할 때와 지금 로그인된 계정이 다르거나 확인할 수 없습니다. 다시 스캔한 뒤 시도해 주세요.' };
      // 언팔 요청 주소(api/v1 destroy, web/friendships)는 웹 세션에서 HTML 을 돌려줘 막혀 있습니다(11-28 실계정 확인).
      // 그래서 그 사람 프로필의 "팔로잉" → "팔로우 취소" 를 사람처럼 누릅니다. 백그라운드가 탭을 그 프로필로 옮긴 뒤 부릅니다.
      var D = root.SURDOM;
      if (location.pathname.replace(/\/+$/, '').toLowerCase() !== '/' + String(acc.u).toLowerCase()) {
        return { ok: false, error: '@' + acc.u + ' 프로필로 이동하지 못했습니다.' };
      }
      var FOLLOWING = { '팔로잉': 1, 'following': 1 };
      var FOLLOW = { '팔로우': 1, 'follow': 1, '맞팔로우하기': 1, 'follow back': 1 };
      var UNFOLLOW = { '팔로우 취소': 1, 'unfollow': 1 };
      // 화면에 보이는 글자만 비교합니다. (버튼 속 화살표 아이콘의 숨은 제목이 textContent 에 섞임)
      var text = function (el) { return String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase(); };
      var headerButton = function (labels) {
        // 프로필 머리 부분(header)의 버튼만 봅니다. 못 찾으면 누르지 않고 멈춥니다.
        var header = document.querySelector('main header') || document.querySelector('header');
        if (!header) return null;
        var nodes = header.querySelectorAll('button, [role="button"]');
        for (var i = 0; i < nodes.length; i++) if (labels[text(nodes[i])]) return nodes[i];
        return null;
      };
      var dialogButton = function (labels) {
        var dlgs = document.querySelectorAll('[role="dialog"]');
        for (var d = dlgs.length - 1; d >= 0; d--) {
          var nodes = dlgs[d].querySelectorAll('button, [role="button"], div[tabindex]');
          for (var i = 0; i < nodes.length; i++) if (labels[text(nodes[i])]) return nodes[i];
        }
        return null;
      };
      var btn = await D.waitFor(function () { return headerButton(FOLLOWING) || headerButton(FOLLOW); }, 10000, 250);
      if (!btn) return { ok: false, error: '@' + acc.u + ' 프로필에서 팔로잉 버튼을 찾지 못했습니다.' };
      if (FOLLOW[text(btn)]) return { ok: true, already: true };
      btn.click();
      var item = await D.waitFor(function () { return dialogButton(UNFOLLOW); }, 5000, 200);
      if (!item) return { ok: false, error: '팔로우 취소 메뉴가 뜨지 않았습니다.' };
      item.click();
      // 여기부터는 요청이 나갔을 수 있으므로 실패여도 하루 횟수에 넣습니다(attempted).
      // 비공개 계정은 한 번 더 확인을 묻습니다.
      await U.sleep(800);
      var again = dialogButton(UNFOLLOW);
      if (again) again.click();
      var done = await D.waitFor(function () { return headerButton(FOLLOW); }, 6000, 250);
      return done ? { ok: true } : { ok: false, attempted: true, error: '언팔이 반영됐는지 확인하지 못했습니다. 프로필을 확인해 주세요.' };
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
        onHidden: ctx.onHidden,
        maxRounds: 800,
        settleRounds: 5
      });
      return { accounts: accounts, complete: !!container && !res.hitMax, rounds: res.rounds, hidden: res.hidden };
    },

    /**
     * 유령 팔로워: 프로필 페이지 그대로, 최근 n개 글의 좋아요·댓글 작성자를 모읍니다.
     * 페이지 이동 없이 fetch() 로 글 상세 HTML(미디어 id)과 좋아요/댓글 API 를 직접 불러옵니다.
     * @returns {Promise<{posts:number, accounts:Array<{u,n,c}>, notes:string[]}>}
     *   accounts[].c = 그 사람이 반응한(좋아요 또는 댓글) 글의 개수(이번에 읽은 n개 중).
     */
    ghostCollect: async function (n, ctx) {
      var D = root.SURDOM;
      var me = String(ctx.me || '').toLowerCase();
      var notes = [];

      // 1) 그리드에서 최근 글 코드 모으기. 핸들이 붙은 /<handle>/p/CODE/ 와 /p/CODE/ 모두 대비.
      var codes = [];
      var kindByCode = Object.create(null);
      // ponytail: 바로 다음이 await 문이라 function 선언식 대신 함수 표현식으로 둡니다
      // (quickjs 테스트 러너가 "선언식 함수 바로 뒤 await 문" 조합에서 구문 오류를 내는 버그가 있음).
      var collectPosts = function () {
        var out = [];
        var links = document.querySelectorAll('a[href]');
        for (var i = 0; i < links.length; i++) {
          var href = links[i].getAttribute('href') || '';
          var m = /^\/(?:[A-Za-z0-9._]+\/)?(p|reel)\/([A-Za-z0-9_-]+)\/?$/.exec(href);
          if (!m) continue;
          out.push({ u: m[2], n: m[1] });
        }
        return out;
      };
      await D.scrollToEnd({
        root: document.scrollingElement || document.documentElement,
        collect: collectPosts,
        onBatch: function (added) {
          for (var i = 0; i < added.length && codes.length < n; i++) {
            codes.push(added[i].u);
            kindByCode[added[i].u] = added[i].n;
          }
        },
        shouldStop: function () { return ctx.shouldStop() || codes.length >= n; },
        maxRounds: 200,
        settleRounds: 3
      });
      if (codes.length === 0) {
        throw new Error('최근 글을 찾지 못했습니다. 프로필에 올린 글이 있는지 확인해 주세요.');
      }

      // 2) 글마다 미디어 id → 좋아요 → 댓글(대댓글 포함, 베스트 에포트)
      var csrf = ctx.readCookie('csrftoken') || '';
      var headers = { 'x-ig-app-id': APP_ID, 'x-csrftoken': csrf };
      var postCount = Object.create(null); // handle(소문자) -> {n, c}
      var postsRead = 0;

      for (var p = 0; p < codes.length; p++) {
        if (ctx.shouldStop()) throw new Error('STOPPED');
        var code = codes[p];
        var slug = kindByCode[code] === 'reel' ? 'reel' : 'p';
        var reactors = Object.create(null); // 이번 글의 반응자 (handle -> name)

        try {
          var html = await (await fetch('/' + slug + '/' + code + '/', { credentials: 'include' })).text();
          var idm = /al:ios:url"\s+content="instagram:\/\/media\?id=(\d+)"/.exec(html) ||
            /"media_id"\s*:\s*"(\d+)"/.exec(html);
          var mediaId = idm ? idm[1] : null;
          if (!mediaId) {
            notes.push('글 ' + code + ': 글 번호를 읽지 못해 건너뜁니다.');
          } else {
            try {
              var likersJson = await ctx.fetchJson(ORIGIN + '/api/v1/media/' + mediaId + '/likers/', { headers: headers, retries: 1 });
              (likersJson.users || []).forEach(function (u) {
                if (!u || !u.username) return;
                var h = String(u.username).toLowerCase();
                if (h === me) return;
                reactors[h] = u.full_name || '';
              });
            } catch (e) {
              notes.push('글 ' + code + ': 좋아요를 읽지 못했습니다 (' + (e && e.message ? e.message : e) + ')');
            }

            await ctx.delay();

            try {
              var minId = null;
              var commentPages = 0;
              while (commentPages < 40) {
                if (ctx.shouldStop()) throw new Error('STOPPED');
                var curl = ORIGIN + '/api/v1/media/' + mediaId + '/comments/?can_support_threading=true&permalink_enabled=false' +
                  (minId ? '&min_id=' + encodeURIComponent(minId) : '');
                var cjson = await ctx.fetchJson(curl, { headers: headers, retries: 1 });
                var comments = cjson.comments || [];
                for (var ci = 0; ci < comments.length; ci++) {
                  var cm = comments[ci] || {};
                  var cu = cm.user || {};
                  if (cu.username) {
                    var ch = String(cu.username).toLowerCase();
                    if (ch !== me && !reactors[ch]) reactors[ch] = cu.full_name || '';
                  }
                  if (cm.child_comment_count > 0 && cm.pk) {
                    try {
                      var childJson = await ctx.fetchJson(
                        ORIGIN + '/api/v1/media/' + mediaId + '/comments/' + cm.pk + '/child_comments/',
                        { headers: headers, retries: 0 }
                      );
                      (childJson.child_comments || []).forEach(function (cc) {
                        var ccu = (cc && cc.user) || {};
                        if (!ccu.username) return;
                        var cch = String(ccu.username).toLowerCase();
                        if (cch !== me && !reactors[cch]) reactors[cch] = ccu.full_name || '';
                      });
                    } catch (e) {
                      notes.push('글 ' + code + ': 일부 대댓글(답글)을 읽지 못했습니다.');
                    }
                  }
                }
                commentPages++;
                if (!cjson.has_more_comments || !cjson.next_min_id) break;
                minId = cjson.next_min_id;
                await ctx.delay();
              }
            } catch (e) {
              if (e && e.message === 'STOPPED') throw e;
              notes.push('글 ' + code + ': 댓글을 읽지 못했습니다 (' + (e && e.message ? e.message : e) + ')');
            }
          }
        } catch (e) {
          if (e && e.message === 'STOPPED') throw e;
          notes.push('글 ' + code + ': 글 정보를 읽지 못해 건너뜁니다 (' + (e && e.message ? e.message : e) + ')');
        }

        Object.keys(reactors).forEach(function (h) {
          if (!postCount[h]) postCount[h] = { n: reactors[h] || '', c: 0 };
          postCount[h].c += 1;
          if (reactors[h] && !postCount[h].n) postCount[h].n = reactors[h];
        });
        postsRead = p + 1;
        ctx.progress('ghost-ig', postsRead, 'ig');
        if (p < codes.length - 1) await ctx.delay();
      }

      var accounts = Object.keys(postCount).map(function (h) { return { u: h, n: postCount[h].n, c: postCount[h].c }; });
      return { posts: postsRead, accounts: accounts, notes: notes };
    }
  };

  function loginMismatch(me) {
    return '지금 로그인된 인스타그램 계정이 @' + me + ' 가 아닙니다. @' + me + ' 로 로그인한 뒤 다시 스캔해 주세요.';
  }

  /** 프로필 공개 정보(주인 ID·팔로워/팔로잉 수). 실패하면 빈 객체. 페이지당 한 번만 부릅니다. */
  async function profileInfo(me) {
    var key = '__SUR_IGPROFILE_' + String(me || '').toLowerCase();
    if (root[key] && typeof root[key] === 'object') return root[key];
    var info = {};
    try {
      var json = await root.SURUtil.fetchJson(ORIGIN + '/api/v1/users/web_profile_info/?username=' + encodeURIComponent(me),
        { headers: { 'x-ig-app-id': APP_ID }, retries: 0 });
      var u = json && json.data && json.data.user;
      if (u) {
        info = {
          id: String(u.id || ''),
          followers: u.edge_followed_by ? u.edge_followed_by.count : undefined,
          following: u.edge_follow ? u.edge_follow.count : undefined
        };
      }
    } catch (e) { info = {}; }
    root[key] = info;
    return info;
  }

  /** 프로필 헤더 버튼으로 본 주인: 'own' | 'other' | '' (판단 불가) */
  function headerOwnership() {
    var header = document.querySelector('main header') || document.querySelector('header');
    if (!header) return '';
    if (header.querySelector('a[href*="/accounts/edit"]')) return 'own';
    var OWN = { '프로필 편집': 1, 'edit profile': 1 };
    var OTHER = { '팔로우': 1, 'follow': 1, '맞팔로우하기': 1, 'follow back': 1, '팔로잉': 1, 'following': 1,
      '요청됨': 1, 'requested': 1, '메시지 보내기': 1, 'message': 1 };
    var other = false;
    var nodes = header.querySelectorAll('a, button, [role="button"]');
    for (var i = 0; i < nodes.length; i++) {
      var t = String(nodes[i].textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (OWN[t]) return 'own';
      if (OTHER[t]) other = true;
    }
    return other ? 'other' : '';
  }

  /** 프로필 헤더의 팔로워/팔로잉 링크 숫자. span[title] 에는 줄이지 않은 정확한 수가 들어 있습니다. */
  function domCount(me, kind) {
    var U = root.SURUtil;
    var a = document.querySelector('a[href="/' + me + '/' + kind + '/"]') ||
      document.querySelector('a[href$="/' + kind + '/"]');
    if (!a) return null;
    var titled = a.querySelector('span[title]');
    if (titled) {
      var exact = U.parseCount(titled.getAttribute('title'));
      if (exact) return exact;
    }
    return U.parseCount(a.textContent);
  }

  root.__SUR_PLATFORMS__ = root.__SUR_PLATFORMS__ || {};
  root.__SUR_PLATFORMS__.instagram = P;
  root.__SUR_PLATFORM__ = P;
})(typeof self !== 'undefined' ? self : this);
