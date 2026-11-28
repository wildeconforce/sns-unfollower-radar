/*!
 * dom.js — DOM 스크롤 폴백 수집기 (플랫폼 공용)
 * -----------------------------------------------------------------------------
 * API 가 막히거나 응답 구조가 바뀌었을 때, 실제로 화면에 그려진 목록을
 * 끝까지 스크롤하며 읽어 계정을 모읍니다. (플랫폼 DOM 변경에도 비교적 강함)
 *
 * window.SURDOM 으로 노출되며, 플랫폼 파일 뒤 / runner 앞에 주입됩니다.
 */
(function (root) {
  'use strict';

  function isVisible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 40) return false;
    var st = window.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  }

  function scrollableScore(el) {
    if (!el || !isVisible(el)) return 0;
    var st = window.getComputedStyle(el);
    var canScroll = /(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 40;
    if (!canScroll) return 0;
    // 링크가 많이 들어 있을수록 목록일 확률이 높음
    var links = el.querySelectorAll('a[href]').length;
    return links * 10 + Math.min(el.scrollHeight, 20000) / 100;
  }

  /**
   * 목록이 들어 있는 스크롤 컨테이너를 찾습니다.
   * 1) 명시 셀렉터 → 2) 다이얼로그 내부 → 3) 문서 전체
   */
  function pickScrollContainer(selectors) {
    for (var i = 0; i < (selectors || []).length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        if (scrollableScore(nodes[j]) > 0) return nodes[j];
      }
    }
    var best = null;
    var bestScore = 0;
    var candidates = document.querySelectorAll('[role="dialog"], [role="dialog"] div, main div, div');
    for (var k = 0; k < candidates.length && k < 3000; k++) {
      var s = scrollableScore(candidates[k]);
      if (s > bestScore) { bestScore = s; best = candidates[k]; }
    }
    if (best && bestScore > 40) return best;
    return document.scrollingElement || document.documentElement;
  }

  function normText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  /** 링크 주변에서 표시 이름을 추정 (행 컨테이너의 텍스트에서 핸들을 제거) */
  function guessDisplayName(link, handle) {
    var el = link;
    for (var depth = 0; depth < 5 && el; depth++) {
      el = el.parentElement;
      if (!el) break;
      var txt = normText(el.textContent);
      if (txt.length > 2 && txt.length < 160) {
        var cleaned = txt.replace('@' + handle, '').replace(handle, '').replace(/\s+/g, ' ').trim();
        // "Follow", "팔로우" 같은 버튼 텍스트 제거
        cleaned = cleaned.replace(/\b(Follow|Following|Unfollow|팔로우|팔로잉|언팔로우|맞팔로우)\b/gi, '').trim();
        if (cleaned.length > 0 && cleaned.length < 80) return cleaned;
      }
    }
    return '';
  }

  /**
   * 루트 안의 프로필 링크를 계정으로 변환
   * @param {Element} root
   * @param {{linkPattern:RegExp, blocked:Object, buildHandle?:Function}} opts
   */
  function collectLinks(root, opts) {
    var out = [];
    var seen = Object.create(null);
    var links = (root || document).querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.getAttribute('href') || '';
      var path = href;
      var m = /^https?:\/\/[^\/]+(\/.*)$/.exec(href);
      if (m) path = m[1];
      path = path.split('?')[0].split('#')[0];
      var match = opts.linkPattern.exec(path);
      if (!match) continue;
      var handle = opts.buildHandle ? opts.buildHandle(match, a) : match[1];
      if (!handle) continue;
      handle = String(handle).toLowerCase().replace(/^@+/, '').replace(/\/+$/, '');
      if (!handle || handle.length > 60) continue;
      if (opts.blocked && opts.blocked[handle]) continue;
      if (seen[handle]) continue;
      seen[handle] = true;
      out.push({ u: handle, n: isVisible(a) ? guessDisplayName(a, handle) : '' });
    }
    return out;
  }

  /**
   * 목록 끝까지 스크롤하며 새로 나타난 계정을 콜백합니다.
   * @param {{root:Element, onBatch:Function, shouldStop:Function, onHidden?:Function, maxRounds?:number, settleRounds?:number, minIdleMs?:number, maxHiddenMs?:number, delayMin?:number, delayMax?:number}} o
   * @returns {{rounds:number, total:number, hitMax:boolean, stopped:boolean, hidden:boolean}}
   *   hitMax 가 true 면 목록 끝을 확인하지 못하고 멈춘 것입니다(= 미완료).
   *   hidden 은 탭이 화면에 보이지 않아(백그라운드·최소화) 목록이 더 로드되지 않은 경우입니다.
   */
  async function scrollToEnd(o) {
    var root = o.root || document.scrollingElement || document.documentElement;
    var isDoc = root === document.scrollingElement || root === document.documentElement || root === document.body;
    var maxRounds = o.maxRounds || 400;
    var settleRounds = o.settleRounds || 4;
    var dMin = o.delayMin || 600;
    var dMax = o.delayMax || 1100;
    var known = Object.create(null);
    var stable = 0;
    var rounds = 0;
    var lastHeight = 0;
    // 변화가 없는 라운드 수뿐 아니라 "마지막 변화 이후 경과 시간"도 함께 봅니다.
    // (네트워크가 몇 초 멈춘 것을 목록의 끝으로 오인하지 않도록)
    var minIdleMs = typeof o.minIdleMs === 'number' ? o.minIdleMs : 8000;
    var lastChange = Date.now();
    var settled = false;
    var stopped = false;
    // 탭이 가려져 있으면 브라우저가 지연 로딩을 멈춥니다. 그동안은 "끝"으로 세지 않고,
    // 너무 오래 가려져 있으면 미완료로 끝냅니다.
    var maxHiddenMs = typeof o.maxHiddenMs === 'number' ? o.maxHiddenMs : 90000;
    var hiddenSince = 0;
    var hiddenOut = false;
    function scrollHeightNow() {
      if (!isDoc) return root.scrollHeight;
      var se = document.scrollingElement || document.documentElement;
      return Math.max(se ? se.scrollHeight : 0, document.body ? document.body.scrollHeight : 0);
    }

    function push(items) {
      var added = [];
      for (var i = 0; i < items.length; i++) {
        if (!known[items[i].u]) {
          known[items[i].u] = true;
          added.push(items[i]);
        }
      }
      if (added.length && o.onBatch) o.onBatch(added, Object.keys(known).length);
      return added.length;
    }

    // 첫 화면 수집
    push(o.collect());

    while (rounds < maxRounds) {
      if (o.shouldStop && o.shouldStop()) { stopped = true; break; }
      rounds++;

      var before = isDoc ? window.scrollY : root.scrollTop;
      var heightBefore = scrollHeightNow();
      // 창 높이가 0으로 잡히는 경우(가려진 창)에도 실제로 내려가도록 최소 이동량을 둡니다.
      var viewH = window.innerHeight || document.documentElement.clientHeight || 800;
      var step = isDoc ? Math.max(300, viewH * 0.85) : Math.max(200, root.clientHeight * 0.85);
      if (isDoc) {
        window.scrollBy(0, step);
      } else {
        root.scrollTop = Math.min(root.scrollTop + step, root.scrollHeight);
      }
      await new Promise(function (r) { setTimeout(r, dMin + Math.random() * (dMax - dMin)); });
      if (o.shouldStop && o.shouldStop()) { stopped = true; break; }

      var added = push(o.collect());
      var heightAfter = scrollHeightNow();
      var moved = isDoc ? (window.scrollY > before + 10) : (root.scrollTop > before + 10);
      // 스크롤 이동 · 새 계정 · 높이 변화 중 하나라도 있으면 아직 로딩 중일 수 있습니다.
      var grew = heightAfter > heightBefore + 10 || moved || heightAfter > lastHeight + 10;

      if (document.hidden && !added) {
        if (!hiddenSince) { hiddenSince = Date.now(); if (o.onHidden) o.onHidden(); }
        if (Date.now() - hiddenSince >= maxHiddenMs) { hiddenOut = true; break; }
        stable = 0;
        lastChange = Date.now();
        lastHeight = heightAfter;
        continue;
      }
      hiddenSince = 0;
      if (!added && !grew) {
        stable++;
        // 멈춘 지연 로딩을 다시 깨우기 위해 살짝 올렸다가 끝으로 내립니다.
        if (stable % 2 === 0) {
          if (isDoc) { window.scrollBy(0, -200); window.scrollTo(0, scrollHeightNow()); }
          else { root.scrollTop = Math.max(0, root.scrollTop - 200); root.scrollTop = root.scrollHeight; }
        }
      } else {
        stable = 0;
        lastChange = Date.now();
      }
      lastHeight = heightAfter;
      // settleRounds 만큼 변화가 없고, 그 상태가 minIdleMs 이상 이어졌을 때만 종료
      if (stable >= settleRounds && Date.now() - lastChange >= minIdleMs) { settled = true; break; }
    }
    return {
      rounds: rounds,
      total: Object.keys(known).length,
      hitMax: !settled && !stopped,
      stopped: stopped,
      hidden: hiddenOut
    };
  }

  /** 조건이 참이 될 때까지 대기 (타임아웃 시 null) */
  async function waitFor(fn, timeoutMs, intervalMs) {
    var t0 = Date.now();
    var step = intervalMs || 200;
    while (Date.now() - t0 < (timeoutMs || 5000)) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await new Promise(function (r) { setTimeout(r, step); });
    }
    return null;
  }

  root.SURDOM = {
    isVisible: isVisible,
    pickScrollContainer: pickScrollContainer,
    collectLinks: collectLinks,
    scrollToEnd: scrollToEnd,
    waitFor: waitFor,
    guessDisplayName: guessDisplayName,
    normText: normText
  };
})(typeof self !== 'undefined' ? self : this);
