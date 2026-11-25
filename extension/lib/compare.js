/*!
 * compare.js — 팔로우/팔로워 대조 및 스냅샷 diff (순수 로직, DOM 의존 없음)
 * -----------------------------------------------------------------------------
 * 확장프로그램 팝업과 웹 리포트가 같은 파일을 공유합니다.
 * (extension/lib/compare.js  ==  web-report/lib/compare.js)
 *
 * 계정 표준형: { u: 'handle(소문자, @ 없음)', n: '표시 이름(있으면)', id: '플랫폼 내부 id(있으면)' }
 */
(function (root) {
  'use strict';

  function normalizeHandle(input) {
    if (!input) return '';
    var s = String(input).trim().toLowerCase();
    s = s.replace(/^https?:\/\/(www\.)?(threads\.net|threads\.com|instagram\.com|x\.com|twitter\.com|facebook\.com)\//, '');
    s = s.replace(/[?#].*$/, '');
    s = s.replace(/\/+$/, '');
    // /@handle, @handle, handle
    s = s.replace(/^@+/, '');
    // facebook profile.php?id=123 형태는 id 를 그대로 씁니다.
    if (s.indexOf('profile.php') === 0) return s;
    if (s.indexOf('id=') === 0) return s;
    return s;
  }

  function toAccount(raw) {
    if (raw == null) return null;
    if (typeof raw === 'string') {
      var u = normalizeHandle(raw);
      return u ? { u: u, n: '' } : null;
    }
    var handle = normalizeHandle(raw.u || raw.username || raw.handle || raw.screen_name || raw.value || raw.title || '');
    if (!handle && raw.id) handle = String(raw.id);
    if (!handle) return null;
    var acc = { u: handle, n: raw.n || raw.name || raw.full_name || '' };
    if (raw.id) acc.id = String(raw.id);
    return acc;
  }

  function toAccountList(list) {
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < (list || []).length; i++) {
      var acc = toAccount(list[i]);
      if (!acc) continue;
      if (seen[acc.u]) {
        if (!seen[acc.u].n && acc.n) seen[acc.u].n = acc.n;
        continue;
      }
      seen[acc.u] = acc;
      out.push(acc);
    }
    return out;
  }

  /**
   * @param {{followers:Array, following:Array}} data
   * @returns {{notFollowingBack:Array, fans:Array, mutual:Array, counts:Object}}
   *   notFollowingBack : 내가 팔로우하는데 상대는 나를 팔로우하지 않음 (비맞팔)
   *   fans             : 상대는 나를 팔로우하는데 내가 팔로우하지 않음 (상대만 팔로우)
   *   mutual           : 서로 팔로우
   */
  function compare(data) {
    var following = toAccountList(data.following);
    var followers = toAccountList(data.followers);
    var followerSet = Object.create(null);
    for (var i = 0; i < followers.length; i++) followerSet[followers[i].u] = followers[i];

    var mutual = [];
    var notFollowingBack = [];
    var followingSet = Object.create(null);

    for (var j = 0; j < following.length; j++) {
      var acc = following[j];
      followingSet[acc.u] = acc;
      if (followerSet[acc.u]) {
        mutual.push({ u: acc.u, n: acc.n || followerSet[acc.u].n });
      } else {
        notFollowingBack.push({ u: acc.u, n: acc.n });
      }
    }

    var fans = [];
    for (var k = 0; k < followers.length; k++) {
      var f = followers[k];
      if (!followingSet[f.u]) fans.push({ u: f.u, n: f.n });
    }

    var byHandle = function (a, b) { return a.u < b.u ? -1 : a.u > b.u ? 1 : 0; };
    notFollowingBack.sort(byHandle);
    fans.sort(byHandle);
    mutual.sort(byHandle);

    return {
      notFollowingBack: notFollowingBack,
      fans: fans,
      mutual: mutual,
      counts: {
        followers: followers.length,
        following: following.length,
        mutual: mutual.length,
        notFollowingBack: notFollowingBack.length,
        fans: fans.length
      }
    };
  }

  /**
   * 직전 스냅샷과 현재 스캔을 비교해 "이번에 팔로워에서 빠진 계정"을 찾습니다.
   * @param {{followers:Array, following:Array}|null} prev
   * @param {{followers:Array, following:Array}} cur
   */
  function diffSnapshots(prev, cur) {
    if (!prev) {
      return { lostFollowers: [], gainedFollowers: [], unfollowedByMe: [], newFollowing: [] };
    }
    var prevFollowers = toAccountList(prev.followers);
    var curFollowers = toAccountList(cur.followers);
    var prevFollowing = toAccountList(prev.following);
    var curFollowing = toAccountList(cur.following);

    var curF = Object.create(null);
    for (var i = 0; i < curFollowers.length; i++) curF[curFollowers[i].u] = true;
    var prevF = Object.create(null);
    for (var j = 0; j < prevFollowers.length; j++) prevF[prevFollowers[j].u] = true;
    var curG = Object.create(null);
    for (var a = 0; a < curFollowing.length; a++) curG[curFollowing[a].u] = true;
    var prevG = Object.create(null);
    for (var b = 0; b < prevFollowing.length; b++) prevG[prevFollowing[b].u] = true;

    var lostFollowers = [];
    for (var k = 0; k < prevFollowers.length; k++) {
      if (!curF[prevFollowers[k].u]) {
        lostFollowers.push({ u: prevFollowers[k].u, n: prevFollowers[k].n, lastSeen: prev.scannedAt || '' });
      }
    }
    var gainedFollowers = [];
    for (var m = 0; m < curFollowers.length; m++) {
      if (!prevF[curFollowers[m].u]) gainedFollowers.push(curFollowers[m]);
    }
    var unfollowedByMe = [];
    for (var p = 0; p < prevFollowing.length; p++) {
      if (!curG[prevFollowing[p].u]) unfollowedByMe.push(prevFollowing[p]);
    }
    var newFollowing = [];
    for (var q = 0; q < curFollowing.length; q++) {
      if (!prevG[curFollowing[q].u]) newFollowing.push(curFollowing[q]);
    }
    return {
      lostFollowers: lostFollowers,
      gainedFollowers: gainedFollowers,
      unfollowedByMe: unfollowedByMe,
      newFollowing: newFollowing
    };
  }

  var API = {
    normalizeHandle: normalizeHandle,
    toAccount: toAccount,
    toAccountList: toAccountList,
    compare: compare,
    diffSnapshots: diffSnapshots
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Compare = API;
})(typeof self !== 'undefined' ? self : this);
