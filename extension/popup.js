/* popup.js — 팝업 UI 로직 */
(function () {
  'use strict';

  const U = window.SURUtil;
  const DEFAULT_REPORT_URL = 'https://www.wildeconforce.com/unfollower-report';
  const state = {
    tabId: null,
    platform: null,
    me: '',
    result: null,
    activeTab: 'notFollowingBack',
    query: '',
    sort: 'handle',
    scanning: false,
    settings: { reportUrl: DEFAULT_REPORT_URL, ghostPosts: 12 },
    ghost: null,
    ghostTab: 'ghosts',
    ghostBusy: false
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    platformBadge: $('platformBadge'),
    platformHint: $('platformHint'),
    meInput: $('meInput'),
    scanBtn: $('scanBtn'),
    stopBtn: $('stopBtn'),
    progressWrap: $('progressWrap'),
    progressBar: $('progressBar'),
    progressText: $('progressText'),
    notice: $('notice'),
    results: $('results'),
    numNot: $('numNot'),
    numLost: $('numLost'),
    numFans: $('numFans'),
    resultMeta: $('resultMeta'),
    searchInput: $('searchInput'),
    sortSelect: $('sortSelect'),
    list: $('list'),
    emptyState: $('emptyState'),
    csvBtn: $('csvBtn'),
    reportBtn: $('reportBtn'),
    reportNote: $('reportNote'),
    refreshBtn: $('refreshBtn'),
    reportBtnTop: $('reportBtnTop'),
    settingsBtn: $('settingsBtn'),
    ghostBtn: $('ghostBtn'),
    ghostStopBtn: $('ghostStopBtn'),
    ghostProgressWrap: $('ghostProgressWrap'),
    ghostProgressText: $('ghostProgressText'),
    ghostResult: $('ghostResult'),
    ghostSummary: $('ghostSummary'),
    ghostNotes: $('ghostNotes'),
    ghostList: $('ghostList')
  };

  const PLATFORM_LABEL = {
    threads: 'Threads',
    instagram: 'Instagram',
    x: 'X (Twitter)'
  };

  function profileLink(platform, handle) {
    switch (platform) {
      case 'threads': return 'https://www.threads.com/@' + handle;
      case 'instagram': return 'https://www.instagram.com/' + handle + '/';
      case 'x': return 'https://x.com/' + handle;
      default: return '#';
    }
  }

  function showNotice(message, kind) {
    el.notice.hidden = !message;
    el.notice.textContent = message || '';
    el.notice.className = 'notice' + (kind ? ' ' + kind : '');
  }

  function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, (d) => resolve(d || {})));
  }

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        void chrome.runtime.lastError;
        resolve(res || {});
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 현재 탭 감지
  // ---------------------------------------------------------------------------
  async function initTab() {
    const tabs = await new Promise((resolve) => chrome.tabs.query({ active: true, currentWindow: true }, resolve));
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) {
      setPlatform(null, 'SNS 탭에서 열어 주세요');
      return;
    }
    state.tabId = tab.id;
    const platform = U.detectPlatformFromUrl(tab.url);
    if (!platform) {
      setPlatform(null, '지원하지 않는 페이지입니다 (Threads · Instagram · X)');
      return;
    }
    setPlatform(platform, '로그인된 탭에서 스캔합니다');

    // 저장해 둔 핸들 → 페이지에서 자동 감지 순서
    const saved = await storageGet(['me:' + platform, 'settings']);
    state.settings = Object.assign(state.settings, saved.settings || {});
    state.me = (saved['me:' + platform] || '').trim();
    el.meInput.value = state.me;
    updateGhostButtonLabel();

    const detected = await detectMeOnPage(platform);
    if (detected && !state.me) {
      state.me = detected;
      el.meInput.value = detected;
      el.platformHint.textContent = '계정 자동 감지: @' + detected;
    } else if (detected) {
      el.platformHint.textContent = '자동 감지: @' + detected;
    }
    refreshScanButton();
    await loadResult(platform);
    await loadGhost(platform);
  }

  function updateGhostButtonLabel() {
    const n = state.settings.ghostPosts || 12;
    el.ghostBtn.textContent = '유령 팔로워 찾기 (최근 ' + n + '개 글)';
  }

  function setPlatform(platform, hint) {
    state.platform = platform;
    el.platformBadge.className = 'badge ' + (platform || 'unknown');
    el.platformBadge.textContent = platform ? PLATFORM_LABEL[platform] : '페이지 없음';
    el.platformHint.textContent = hint || '';
    refreshScanButton();
  }

  async function detectMeOnPage(platform) {
    try {
      const frameResults = await chrome.scripting.executeScript({
        target: { tabId: state.tabId },
        world: 'MAIN',
        func: () => {
          const out = {};
          const canon = document.querySelector('link[rel="canonical"]');
          out.canonical = canon ? canon.getAttribute('href') : '';
          const og = document.querySelector('meta[property="og:url"]');
          out.ogUrl = og ? og.getAttribute('content') : '';
          const profile = document.querySelector('[data-testid="AppTabBar_Profile_Link"]');
          out.xProfile = profile ? profile.getAttribute('href') : '';
          out.path = location.pathname;
          out.title = document.title;
          out.host = location.hostname;
          // 좌측 내비게이션의 프로필 링크(이미지 포함) 후보 — 홈 화면에서도 핸들을 찾기 위함
          out.navCandidates = Array.prototype.slice.call(document.querySelectorAll('a[href]'))
            .filter(function (a) { return !!a.querySelector('img'); })
            .map(function (a) { return a.getAttribute('href') || ''; })
            .slice(0, 8);
          return out;
        }
      });
      const info = (frameResults && frameResults[0] && frameResults[0].result) || {};
      return parseHandle(platform, info);
    } catch (e) {
      return '';
    }
  }

  function parseHandle(platform, info) {
    const tryPatterns = (str, patterns) => {
      for (const re of patterns) {
        const m = re.exec(str || '');
        if (m && m[1]) return m[1];
      }
      return '';
    };
    const BLOCK = { home: 1, explore: 1, search: 1, notifications: 1, settings: 1, i: 1, messages: 1, accounts: 1, direct: 1, reels: 1, login: 1, watch: 1, marketplace: 1, groups: 1 };
    let handle = '';
    if (platform === 'x') {
      handle = tryPatterns(info.xProfile, [/^\/([A-Za-z0-9_]{1,15})$/]) ||
        tryPatterns(info.path, [/^\/([A-Za-z0-9_]{1,15})(?:\/(?:followers|following))?\/?$/]) ||
        tryPatterns(info.title, [/\(@([A-Za-z0-9_]{1,15})\)/]);
    } else if (platform === 'threads') {
      handle = tryPatterns(info.path, [/^\/@([A-Za-z0-9._]+)/]) ||
        tryPatterns(info.canonical, [/\/@([A-Za-z0-9._]+)/]) ||
        tryPatterns(info.ogUrl, [/\/@([A-Za-z0-9._]+)/]);
    } else if (platform === 'instagram') {
      handle = tryPatterns(info.canonical, [/instagram\.com\/([A-Za-z0-9._]+)\/?$/]) ||
        tryPatterns(info.ogUrl, [/instagram\.com\/([A-Za-z0-9._]+)\/?$/]) ||
        tryPatterns(info.path, [/^\/([A-Za-z0-9._]+)\/?$/]) ||
        tryPatterns(info.title, [/\(@([A-Za-z0-9._]+)\)/]);
    }
    // 내비게이션 프로필 링크 폴백
    if (!handle && info.navCandidates) {
      for (var i = 0; i < info.navCandidates.length; i++) {
        var href = info.navCandidates[i];
        var m = platform === 'threads'
          ? /^\/@([A-Za-z0-9._]+)/.exec(href)
          : /^\/([A-Za-z0-9._]+)\/?$/.exec(href);
        if (m && !BLOCK[m[1].toLowerCase()]) { handle = m[1]; break; }
      }
    }
    if (handle && BLOCK[handle.toLowerCase()]) return '';
    return handle || '';
  }

  function refreshScanButton() {
    const ready = !!state.platform && !!state.me && state.me.trim().length > 0 && !state.scanning;
    el.scanBtn.disabled = !ready;
    el.scanBtn.textContent = state.scanning ? '스캔 중…' : '스캔 시작';
  }

  // ---------------------------------------------------------------------------
  // 스캔
  // ---------------------------------------------------------------------------
  async function startScan() {
    if (!state.platform) return showNotice('지원하는 SNS 탭에서 열어 주세요.', 'error');
    const me = el.meInput.value.trim().replace(/^@+/, '');
    if (!me) return showNotice('내 계정 핸들을 입력해 주세요.', 'error');
    state.me = me;
    await new Promise((resolve) => chrome.storage.local.set({ ['me:' + state.platform]: me }, resolve));

    state.scanning = true;
    showNotice('');
    el.progressWrap.hidden = false;
    el.progressBar.parentElement.classList.add('indeterminate');
    el.progressText.textContent = '스캔을 준비하는 중…';
    el.stopBtn.hidden = false;
    refreshScanButton();

    const res = await send({ type: 'start', tabId: state.tabId, platform: state.platform, me: me });
    if (res && res.ok === false) {
      state.scanning = false;
      el.progressWrap.hidden = true;
      el.stopBtn.hidden = true;
      refreshScanButton();
      showNotice(res.error || '스캔을 시작하지 못했습니다.', 'error');
    }
  }

  async function stopScan() {
    await send({ type: 'stop' });
    el.progressText.textContent = '중단하는 중…';
  }

  function applyState(s) {
    if (!s || s.status === 'idle') return;
    if (s.mode === 'ghost') { applyGhostState(s); return; }
    if (state.platform && s.platform && s.platform !== state.platform) return;
    state.scanning = s.status === 'running';
    if (s.status === 'running') {
      el.progressWrap.hidden = false;
      el.stopBtn.hidden = false;
      el.progressBar.parentElement.classList.add('indeterminate');
      el.progressText.textContent = s.message || '수집 중…';
      el.scanBtn.disabled = true;
      el.scanBtn.textContent = '스캔 중…';
    } else {
      el.progressWrap.hidden = s.status === 'done';
      el.stopBtn.hidden = true;
      el.progressBar.parentElement.classList.remove('indeterminate');
      if (s.status === 'done') {
        el.progressText.textContent = '완료';
        showNotice('');
        loadResult(s.platform);
      } else if (s.status === 'error') {
        el.progressText.textContent = '중단됨';
        showNotice(s.error || '스캔 중 오류가 발생했습니다.', 'error');
        loadResult(s.platform);
      } else if (s.status === 'stopped') {
        el.progressText.textContent = '중단됨';
        showNotice(s.message || '사용자가 중단했습니다.', '');
        loadResult(s.platform);
      }
      refreshScanButton();
    }
  }

  // ---------------------------------------------------------------------------
  // 유령 팔로워
  // ---------------------------------------------------------------------------
  async function startGhost() {
    if (!state.platform || !state.result || state.ghostBusy) return;
    state.ghostBusy = true;
    el.ghostResult.hidden = true;
    el.ghostProgressWrap.hidden = false;
    el.ghostProgressText.textContent = '준비하는 중…';
    el.ghostBtn.disabled = true;
    const n = state.settings.ghostPosts || 12;
    const res = await send({ type: 'startGhost', tabId: state.tabId, platform: state.platform, me: state.me, n: n });
    if (res && res.ok === false) {
      state.ghostBusy = false;
      el.ghostProgressWrap.hidden = true;
      el.ghostBtn.disabled = !!(state.result && state.result.partial);
      showNotice(res.error || '유령 팔로워를 찾지 못했습니다.', 'error');
    }
  }

  async function stopGhost() {
    await send({ type: 'stop' });
    el.ghostProgressText.textContent = '중단하는 중…';
  }

  function applyGhostState(s) {
    if (state.platform && s.platform && s.platform !== state.platform) return;
    const running = s.status === 'running';
    state.ghostBusy = running;
    el.ghostProgressWrap.hidden = !running;
    el.ghostBtn.disabled = running || !!(state.result && state.result.partial);
    if (running) {
      el.ghostProgressText.textContent = s.message || '유령 팔로워를 찾는 중…';
      return;
    }
    if (s.status === 'done') {
      el.ghostProgressText.textContent = '완료';
      loadGhost(s.platform);
    } else if (s.status === 'error') {
      showNotice(s.error || '유령 팔로워 찾기 중 오류가 발생했습니다.', 'error');
    } else if (s.status === 'stopped') {
      showNotice(s.message || '사용자가 중단했습니다.', '');
    }
  }

  async function loadGhost(platform) {
    if (!platform) return;
    const data = await storageGet(['ghost:' + platform]);
    const g = data['ghost:' + platform];
    if (!g || g.me !== state.me) {
      state.ghost = null;
      el.ghostResult.hidden = true;
      return;
    }
    state.ghost = g;
    el.ghostResult.hidden = false;
    const followersN = (g.counts && g.counts.followers) || 0;
    const ghostsN = (g.counts && g.counts.ghosts) || 0;
    const pct = followersN ? Math.round((ghostsN / followersN) * 100) : 0;
    el.ghostSummary.textContent = '최근 ' + U.formatNumber(g.posts || 0) + '개 글 기준 · 팔로워 ' +
      U.formatNumber(followersN) + '명 중 반응 0회 ' + U.formatNumber(ghostsN) + '명(' + pct + '%)';
    renderGhostList();
    renderGhostNotes();
  }

  // M4: 유령 찾기 중 남은 안내(예: "N개 글은 읽지 못했습니다")를 최대 5개까지 보여 줍니다.
  function renderGhostNotes() {
    const notes = (state.ghost && Array.isArray(state.ghost.notes)) ? state.ghost.notes : [];
    const shown = notes.slice(0, 5);
    el.ghostNotes.hidden = shown.length === 0;
    el.ghostNotes.textContent = shown.length ? ('⚠ ' + shown.join(' · ')) : '';
  }

  function currentGhostAccounts() {
    if (!state.ghost) return [];
    return state.ghostTab === 'top' ? (state.ghost.top || []) : (state.ghost.ghosts || []);
  }

  function renderGhostList() {
    const list = currentGhostAccounts();
    el.ghostList.innerHTML = '';
    const frag = document.createDocumentFragment();
    const MAX_ROWS = 300;
    list.slice(0, MAX_ROWS).forEach((acc) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'listitem');

      const av = document.createElement('span');
      av.className = 'avatar';
      av.textContent = (acc.u || '?').slice(0, 2);

      const main = document.createElement('div');
      main.className = 'row-main';
      const a = document.createElement('a');
      a.className = 'row-handle';
      a.href = profileLink(state.platform, acc.u);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = '@' + acc.u;
      main.appendChild(a);
      if (acc.n) {
        const nm = document.createElement('span');
        nm.className = 'row-name';
        nm.textContent = acc.n;
        main.appendChild(nm);
      }

      row.appendChild(av);
      row.appendChild(main);
      if (state.ghostTab === 'top') {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = (acc.c || 0) + '회';
        row.appendChild(tag);
      }
      frag.appendChild(row);
    });
    el.ghostList.appendChild(frag);
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = state.ghostTab === 'top' ? '아직 반응한 팔로워가 없습니다.' : '유령 팔로워가 없습니다.';
      el.ghostList.appendChild(empty);
    } else if (list.length > MAX_ROWS) {
      const more = document.createElement('p');
      more.className = 'list-more';
      more.textContent = (list.length - MAX_ROWS) + '명이 더 있습니다. CSV 다운로드로 전체를 확인하세요.';
      el.ghostList.appendChild(more);
    }
  }

  // ---------------------------------------------------------------------------
  // 결과 렌더
  // ---------------------------------------------------------------------------
  async function loadResult(platform) {
    if (!platform) return;
    const data = await storageGet(['result:' + platform]);
    const result = data['result:' + platform];
    if (!result) {
      el.results.hidden = true;
      return;
    }
    state.result = result;
    el.results.hidden = false;
    const lostCount = (result.lostFollowers || []).length;
    el.numNot.textContent = U.formatNumber(result.counts.notFollowingBack);
    el.numLost.textContent = U.formatNumber(lostCount);
    el.numFans.textContent = U.formatNumber(result.counts.fans);
    const prev = result.prevScannedAt ? ' · 직전 스캔 ' + U.elapsedLabel(result.prevScannedAt) : ' · 첫 스캔';
    el.resultMeta.textContent = '@' + result.me + ' · ' + U.formatDateTime(result.scannedAt) + prev;
    if (result.partial) {
      const short = ['followers', 'following'].filter((k) => {
        const exp = result.expected && result.expected[k];
        return exp && !U.meetsExpected((result.counts && result.counts[k]) || 0, exp);
      }).map((k) => (k === 'followers' ? '팔로워' : '팔로잉') + ' ' + U.formatNumber(result.counts[k] || 0) + '/' +
        U.formatNumber(result.expected[k].n) + '명');
      showNotice('부분 수집 결과입니다' + (short.length ? '(' + short.join(', ') + ')' : '') +
        '. 일부 계정이 빠졌을 수 있어 비맞팔 수도 정확하지 않을 수 있고, 뒷삭 비교는 건너뛰었으며 스냅샷(비교 기준)도 갱신되지 않았습니다.', '');
    } else if (result.suspect) {
      showNotice('확인 필요: 팔로워가 한 번에 ' + lostCount + '명 줄었습니다. 수집 누락일 수 있으니 다시 스캔해 주세요. 같은 결과가 나오면 확정됩니다.', '');
    } else if (/^(부분 수집|확인 필요)/.test(el.notice.textContent)) {
      showNotice('');
    }
    if (!state.ghostBusy) el.ghostBtn.disabled = !!result.partial;
    renderList();
  }

  function currentAccounts() {
    const r = state.result;
    if (!r) return [];
    let list = [];
    if (state.activeTab === 'notFollowingBack') list = r.notFollowingBack || [];
    else if (state.activeTab === 'lostFollowers') list = r.lostFollowers || [];
    else if (state.activeTab === 'fans') list = r.fans || [];
    else list = r.mutual || [];

    const q = state.query.trim().toLowerCase().replace(/^@/, '');
    if (q) {
      list = list.filter((a) => a.u.toLowerCase().includes(q) || (a.n || '').toLowerCase().includes(q));
    }
    list = list.slice().sort((a, b) => {
      if (state.sort === 'name') return (a.n || '').localeCompare(b.n || '') || a.u.localeCompare(b.u);
      return a.u.localeCompare(b.u);
    });
    return list;
  }

  function renderList() {
    const list = currentAccounts();
    el.list.innerHTML = '';
    el.emptyState.hidden = list.length > 0;
    const frag = document.createDocumentFragment();
    // 계정이 수천 개일 때 팝업 DOM 이 무거워지지 않도록 앞부분만 그립니다.
    const MAX_ROWS = 300;
    list.slice(0, MAX_ROWS).forEach((acc) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'listitem');

      const av = document.createElement('span');
      av.className = 'avatar';
      av.textContent = (acc.u || '?').slice(0, 2);

      const main = document.createElement('div');
      main.className = 'row-main';
      const a = document.createElement('a');
      a.className = 'row-handle';
      a.href = profileLink(state.result.platform, acc.u);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = '@' + acc.u;
      main.appendChild(a);
      if (acc.n) {
        const nm = document.createElement('span');
        nm.className = 'row-name';
        nm.textContent = acc.n;
        main.appendChild(nm);
      }

      row.appendChild(av);
      row.appendChild(main);

      if (canUnfollow(acc)) row.appendChild(unfollowButton(acc));

      if (state.activeTab === 'lostFollowers') {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = '뒷삭';
        row.appendChild(tag);
      }
      frag.appendChild(row);
    });
    el.list.appendChild(frag);
    if (list.length > MAX_ROWS) {
      const more = document.createElement('p');
      more.className = 'list-more';
      more.textContent = (list.length - MAX_ROWS) + '명이 더 있습니다. ‘웹 리포트에서 크게 보기’로 전체를 확인하세요.';
      el.list.appendChild(more);
    }
  }

  // ---------------------------------------------------------------------------
  // 한 명 언팔 — 두 번 눌러야 실행(실수 방지). 간격·하루 상한은 백그라운드가 지킵니다.
  // ---------------------------------------------------------------------------
  const UNFOLLOW_PLATFORMS = { instagram: 1, threads: 1, x: 1 };

  function canUnfollow(acc) {
    const r = state.result;
    if (!r || !UNFOLLOW_PLATFORMS[r.platform] || r.platform !== state.platform) return false;
    if (state.activeTab !== 'notFollowingBack' && state.activeTab !== 'lostFollowers') return false;
    return (r.following || []).some((f) => String(f.u || f).toLowerCase() === acc.u.toLowerCase());
  }

  function unfollowButton(acc) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'unf-btn';
    btn.textContent = '언팔';
    btn.title = '@' + acc.u + ' 언팔로우';
    let armed = null;
    let armedAt = 0;
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      if (!armed) {
        armedAt = Date.now();
        btn.textContent = '정말?';
        btn.classList.add('armed');
        // M3: 버튼이 좁아 "정말?" 에는 핸들을 못 넣으니 알림으로 대상을 보여 줍니다.
        showNotice('@' + acc.u + ' 언팔로우 할까요? 다시 누르면 실행됩니다.', '');
        armed = setTimeout(() => { armed = null; btn.textContent = '언팔'; btn.classList.remove('armed'); }, 4000);
        return;
      }
      // M3: 무장 직후(600ms 안)의 두 번째 클릭은 더블클릭으로 보고 무시합니다.
      if (Date.now() - armedAt < 600) return;
      clearTimeout(armed);
      armed = null;
      btn.disabled = true;
      btn.classList.remove('armed');
      btn.textContent = '…';
      const res = await send({ type: 'unfollow', platform: state.result.platform, tabId: state.tabId, account: { u: acc.u, id: acc.id || '' } });
      if (res && res.ok) {
        btn.textContent = '언팔함';
        btn.classList.add('done');
        showNotice('@' + acc.u + ' 언팔했습니다. 오늘 ' + (PLATFORM_LABEL[state.result.platform] || '') + '에서 ' + res.left + '명 더 할 수 있어요(다음은 ' + res.gapSec + '초 뒤).', '');
        const d = await storageGet(['result:' + state.result.platform]);
        if (d['result:' + state.result.platform]) state.result = d['result:' + state.result.platform];
        return;
      }
      btn.disabled = false;
      btn.textContent = '언팔';
      showNotice((res && res.error) || '언팔하지 못했습니다.', 'error');
    });
    return btn;
  }

  // ---------------------------------------------------------------------------
  // 내보내기
  // ---------------------------------------------------------------------------
  function reportGroups() {
    const r = state.result;
    const groups = [
      { key: 'lostFollowers', label: '새로 뒷삭된 계정', accounts: r.lostFollowers || [] },
      { key: 'notFollowingBack', label: '비맞팔 (내가 팔로우만)', accounts: r.notFollowingBack || [] },
      { key: 'fans', label: '상대만 팔로우', accounts: r.fans || [] },
      { key: 'mutual', label: '맞팔', accounts: r.mutual || [] }
    ];
    if (state.ghost && state.ghost.me === r.me) {
      groups.push({ key: 'ghosts', label: '유령 팔로워 (최근 ' + (state.ghost.posts || 0) + '개 글 기준)', accounts: state.ghost.ghosts || [] });
      groups.push({ key: 'ghostTop', label: '찐팬 TOP10', accounts: state.ghost.top || [] });
    }
    return groups;
  }

  function downloadCsv() {
    if (!state.result) return;
    const csv = window.CSV.reportToCsv({
      platform: PLATFORM_LABEL[state.result.platform] || state.result.platform,
      me: '@' + state.result.me,
      scannedAt: U.formatDateTime(state.result.scannedAt),
      groups: reportGroups()
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unfollower-' + state.result.platform + '-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function buildReportUrl() {
    const r = state.result;
    const pairs = (list) => (list || []).map((a) => [a.u, a.n || '']);
    const payload = {
      v: 1,
      p: r.platform,
      me: r.me,
      at: r.scannedAt,
      fr: pairs(r.followers),
      fo: pairs(r.following),
      lost: (r.lostFollowers || []).map((a) => [a.u, a.n || '', a.lastSeen || ''])
    };
    const hash = window.LZ.compressToJSON(payload);
    let base = (state.settings.reportUrl || '').trim().replace(/#.*$/, '');
    // L6: https 가 아니거나(설정이 비었거나 잘못됨) 예전 죽은 도메인이면 기본 리포트 주소로 대체합니다.
    if (!/^https:\/\//i.test(base) || /^https:\/\/(www\.)?wildeconforce\.kr\//i.test(base)) base = DEFAULT_REPORT_URL;
    return { url: base + '#report=' + hash, length: hash.length };
  }

  function openReport() {
    if (!state.result) return;
    const built = buildReportUrl();
    if (built.length > 30000) {
      el.reportNote.hidden = false;
      el.reportNote.textContent = '계정이 많아 URL이 깁니다(' + Math.round(built.length / 1024) + 'KB). 일부 브라우저에서 잘릴 수 있으니 CSV를 함께 보관해 주세요.';
    }
    chrome.tabs.create({ url: built.url });
  }

  // ---------------------------------------------------------------------------
  // 이벤트 연결
  // ---------------------------------------------------------------------------
  el.scanBtn.addEventListener('click', startScan);
  el.stopBtn.addEventListener('click', stopScan);
  el.meInput.addEventListener('input', () => {
    state.me = el.meInput.value.trim();
    refreshScanButton();
  });
  el.meInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !el.scanBtn.disabled) startScan();
  });
  el.searchInput.addEventListener('input', () => {
    state.query = el.searchInput.value;
    renderList();
  });
  el.sortSelect.addEventListener('change', () => {
    state.sort = el.sortSelect.value;
    renderList();
  });
  el.csvBtn.addEventListener('click', downloadCsv);
  el.reportBtn.addEventListener('click', openReport);
  el.reportBtnTop.addEventListener('click', openReport);
  el.refreshBtn.addEventListener('click', () => loadResult(state.platform));
  el.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

  document.querySelectorAll('.stat').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.getAttribute('data-tab');
      document.querySelectorAll('.stat').forEach((b) => b.classList.toggle('active', b === btn));
      renderList();
    });
  });

  el.ghostBtn.addEventListener('click', startGhost);
  el.ghostStopBtn.addEventListener('click', stopGhost);
  document.querySelectorAll('.gtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ghostTab = btn.getAttribute('data-gtab');
      document.querySelectorAll('.gtab').forEach((b) => b.classList.toggle('active', b === btn));
      renderGhostList();
    });
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'state') applyState(msg.state);
  });

  (async function boot() {
    document.querySelector('.stat[data-tab="notFollowingBack"]').classList.add('active');
    try { $('verLabel').textContent = 'v' + chrome.runtime.getManifest().version; } catch (e) { /* noop */ }
    await initTab();
    const current = await send({ type: 'getState' });
    if (current && current.state) applyState(current.state);
  })();
})();
