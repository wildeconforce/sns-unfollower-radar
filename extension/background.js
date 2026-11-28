/*!
 * background.js — 서비스 워커 (MV3)
 * -----------------------------------------------------------------------------
 * 역할
 *  1) 팝업의 스캔 요청을 받아 대상 탭을 프로필/목록 페이지로 맞춘 뒤 수집기를 주입
 *  2) 주입된 수집기의 진행 상황/결과를 모아 chrome.storage 에 저장 (팝업이 닫혀도 계속)
 *  3) 직전 스냅샷과 비교해 "새로 뒷삭된 계정" 계산
 *  4) 팝업에 상태 브로드캐스트
 */
importScripts('lib/util.js', 'lib/compare.js');

const U = self.SURUtil;
const CMP = self.Compare;

const DEFAULT_SETTINGS = {
  reportUrl: 'https://www.wildeconforce.com/unfollower-report',
  delayMin: 800,
  delayMax: 1500,
  ghostPosts: 12
};

// 예전 기본값(더 이상 연결되지 않는 주소)이 저장돼 있으면 현재 기본값으로 바꿉니다.
const DEAD_REPORT_URL = /^https?:\/\/(www\.)?wildeconforce\.kr\//i;

const STATE_KEY = 'scanState';
const RESULT_PREFIX = 'result:';
const SNAP_PREFIX = 'snap:';
const PEND_PREFIX = 'pend:';   // 급감이 의심돼 확정을 미룬 스캔의 팔로워 수
const GHOST_PREFIX = 'ghost:';
const GHOST_POSTS_MIN = 6;
const GHOST_POSTS_MAX = 30;

let session = null;        // 현재 스캔 세션 (메모리)
let pending = null;        // { runId, kind, resolve, reject }
let idleTimer = null;

// ---------------------------------------------------------------------------
// 저장소 헬퍼
// ---------------------------------------------------------------------------
function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['settings'], (data) => {
      const s = Object.assign({}, DEFAULT_SETTINGS, (data && data.settings) || {});
      if (DEAD_REPORT_URL.test(String(s.reportUrl || ''))) s.reportUrl = DEFAULT_SETTINGS.reportUrl;
      // L6: https 가 아닌 주소가 저장소에 들어 있으면(이전 버전·수동 조작 등) 기본 주소로 되돌립니다.
      if (!/^https:\/\//i.test(String(s.reportUrl || ''))) s.reportUrl = DEFAULT_SETTINGS.reportUrl;
      resolve(s);
    });
  });
}

function saveSettings(patch) {
  return getSettings().then((s) => new Promise((resolve) => {
    chrome.storage.local.set({ settings: Object.assign({}, s, patch) }, resolve);
  }));
}

function persistSession() {
  if (!session) return;
  // 수집한 계정 배열(data)은 메모리에만 두고 저장하지 않습니다.
  // (진행 상황마다 수 MB 를 chrome.storage.local 에 쓰지 않도록)
  const snapshot = JSON.parse(JSON.stringify({
    runId: session.runId,
    tabId: session.tabId,
    platform: session.platform,
    me: session.me,
    mode: session.mode,
    status: session.status,
    phase: session.phase,
    kindIndex: session.kindIndex,
    kinds: session.kinds,
    collected: session.collected,
    expected: session.expected,
    method: session.method,
    completed: session.completed,
    ghost: session.ghost,
    notes: session.notes,
    message: session.message,
    error: session.error,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt
  }));
  chrome.storage.local.set({ [STATE_KEY]: snapshot }, () => { void chrome.runtime.lastError; });
}

/** chrome.storage.local 저장 — 실패(용량 초과 등)를 삼키지 않고 돌려줍니다 */
function setLocal(obj) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(obj, () => {
        const err = chrome.runtime.lastError;
        resolve(err ? { ok: false, error: String(err.message || err) } : { ok: true });
      });
    } catch (e) {
      resolve({ ok: false, error: String(e && e.message ? e.message : e) });
    }
  });
}

function publicState() {
  if (!session) return { status: 'idle' };
  return {
    runId: session.runId,
    platform: session.platform,
    me: session.me,
    mode: session.mode || 'scan',
    status: session.status,
    phase: session.phase,
    kind: session.kinds ? (session.kinds[session.kindIndex] || '') : '',
    counts: session.collected || {},
    expected: session.expected || {},
    message: session.message || '',
    error: session.error || '',
    notes: session.notes || [],
    method: session.method || {},
    completed: session.completed || {},
    ghost: session.ghost || null,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    storageError: session.storageError || ''
  };
}

function broadcast() {
  const state = publicState();
  chrome.runtime.sendMessage({ type: 'state', state }, () => { void chrome.runtime.lastError; });
}

// ---------------------------------------------------------------------------
// 탭 제어
// ---------------------------------------------------------------------------
function normalizeUrl(u) {
  try {
    const url = new URL(u);
    return (url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '')).toLowerCase();
  } catch (e) {
    return '';
  }
}

function getTab(tabId) {
  return new Promise((resolve) => chrome.tabs.get(tabId, (tab) => resolve(tab || null)));
}

async function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve(ok);
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish(true);
    };
    chrome.tabs.onUpdated.addListener(listener);
    const timer = setTimeout(() => finish(false), timeoutMs || 30000);
    getTab(tabId).then((tab) => {
      if (tab && tab.status === 'complete') finish(true);
    });
  });
}

async function ensurePage(s, kind) {
  await ensureUrl(s, U.listUrl(s.platform, kind, s.me));
}

async function ensureUrl(s, target) {
  if (!target) throw new Error('대상 URL을 만들 수 없습니다. 계정 핸들을 확인해 주세요.');
  const tab = await getTab(s.tabId);
  if (!tab) throw new Error('대상 탭을 찾을 수 없습니다.');
  if (normalizeUrl(tab.url) === normalizeUrl(target)) return;
  s.phase = 'navigate';
  s.message = '프로필 페이지로 이동하는 중…';
  persistSession();
  broadcast();
  await new Promise((resolve) => chrome.tabs.update(s.tabId, { url: target, active: true }, resolve));
  const ok = await waitForTabComplete(s.tabId, 35000);
  if (!ok) throw new Error('페이지 로딩이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.');
  await new Promise((r) => setTimeout(r, 1200));
}

// ---------------------------------------------------------------------------
// 프로필 숫자 읽기 — 수집이 끝까지 됐는지 대조하는 기준
// ---------------------------------------------------------------------------
/** @returns {Promise<{followers:{n:number,exact:boolean}|null, following:{n:number,exact:boolean}|null}>} */
async function probeCounts(s) {
  const none = { followers: null, following: null };
  try {
    s.phase = 'probe';
    s.message = '프로필의 팔로워/팔로잉 수를 확인하는 중…';
    persistSession();
    broadcast();
    await ensureUrl(s, U.profileUrl(s.platform, s.me));
    await chrome.scripting.executeScript({
      target: { tabId: s.tabId },
      world: 'MAIN',
      files: ['lib/util.js', 'platforms/' + s.platform + '.js', 'content/dom.js']
    });
    const out = await chrome.scripting.executeScript({
      target: { tabId: s.tabId },
      world: 'MAIN',
      func: async (platform, me) => {
        const P = (window.__SUR_PLATFORMS__ || {})[platform];
        if (!P || typeof P.profileCounts !== 'function') return null;
        let counts = {};
        try { counts = (await P.profileCounts(me)) || {}; } catch (e) { counts = {}; }
        // 로그인 계정은 화면이 다 그려진 뒤(숫자를 읽은 뒤)에 읽습니다. X 는 왼쪽 메뉴가 늦게 그려집니다.
        let owner = '';
        for (let i = 0; i < 20 && !owner; i++) {
          try { owner = typeof P.loginId === 'function' ? String(P.loginId() || '') : ''; } catch (e) { owner = ''; }
          if (!owner && typeof P.loginId === 'function') await new Promise((r) => setTimeout(r, 250));
          else break;
        }
        return Object.assign({}, counts, { owner: owner });
      },
      args: [s.platform, s.me]
    });
    const r = out && out[0] && out[0].result;
    return r ? { followers: r.followers || null, following: r.following || null, mismatch: !!r.mismatch, verified: !!r.verified, owner: r.owner || '' } : none;
  } catch (e) {
    return none;
  }
}

function kindLabel(kind) {
  return kind === 'followers' ? '팔로워' : '팔로잉';
}

// ---------------------------------------------------------------------------
// 주입
// ---------------------------------------------------------------------------
async function injectCollector(s, kind, extra) {
  const settings = await getSettings();
  const cfg = Object.assign({
    platform: s.platform,
    kind: kind,
    me: s.me,
    runId: s.runId,
    expected: (s.expected && s.expected[kind]) || null,
    loginVerified: !!(s.expected && s.expected.verified),
    ownerId: s.ownerId || '',
    delayMin: Math.max(300, Number(settings.delayMin) || 800),
    delayMax: Math.max(400, Number(settings.delayMax) || 1500)
  }, extra || {});

  // 설정값을 페이지 변수로 주입 (files 주입은 인자를 넘길 수 없음)
  await chrome.scripting.executeScript({
    target: { tabId: s.tabId },
    world: 'MAIN',
    func: (c) => { window.__SUR_CFG__ = c; },
    args: [cfg]
  });

  await chrome.scripting.executeScript({
    target: { tabId: s.tabId },
    world: 'ISOLATED',
    files: ['content/bridge.js']
  });

  await chrome.scripting.executeScript({
    target: { tabId: s.tabId },
    world: 'MAIN',
    files: [
      'lib/util.js',
      'platforms/' + s.platform + '.js',
      'content/dom.js',
      'content/collector.js'
    ]
  });
}

// ---------------------------------------------------------------------------
// 수집 실행
// ---------------------------------------------------------------------------
function armIdleTimer(s, kind) {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pending && pending.runId === s.runId && pending.kind === kind) {
      const p = pending;
      pending = null;
      p.reject(new Error('2분간 응답이 없어 수집을 멈췄습니다. 페이지가 멈췄는지 확인해 주세요.'));
    }
  }, 120000);
}

function collectKind(s, kind) {
  return new Promise((resolve, reject) => {
    pending = { runId: s.runId, kind: kind, resolve: resolve, reject: reject };
    armIdleTimer(s, kind);
  });
}

const SCAN_PLATFORMS = ['instagram', 'threads', 'x'];

// L1: 플랫폼별 핸들 형식. 메시지로 받은 me 를 URL·선택자에 쓰기 전에 거부합니다.
const HANDLE_FORMAT = {
  x: /^[A-Za-z0-9_]{1,15}$/,
  threads: /^[A-Za-z0-9._]{1,30}$/,
  instagram: /^[A-Za-z0-9._]{1,30}$/
};
function validMe(platform, me) {
  const re = HANDLE_FORMAT[platform];
  return !!re && typeof me === 'string' && re.test(me);
}

// L8: 콘텐츠 스크립트가 늘어도 안전하도록, 동작을 일으키는 메시지는 확장 자신(팝업·옵션 페이지)에서 온 것만
// 받습니다. sender.url 이 우리 확장의 chrome-extension:// 주소인지로 판단합니다 — 콘텐츠 스크립트라면
// sender.url 이 그 사이트(https://...) 주소이므로 걸러집니다. (sender.tab 유무만으로는 팝업을 테스트
// 자동화가 탭으로 열 때도 거짓 차단될 수 있어 쓰지 않습니다.)
function isTrustedSender(sender) {
  return !!sender && sender.id === chrome.runtime.id &&
    typeof sender.url === 'string' && sender.url.indexOf('chrome-extension://' + chrome.runtime.id + '/') === 0;
}

async function runScan(tabId, platform, me) {
  if (session && session.status === 'running') {
    throw new Error('이미 스캔이 진행 중입니다. 먼저 중단해 주세요.');
  }
  if (SCAN_PLATFORMS.indexOf(platform) === -1) throw new Error('지원하지 않는 플랫폼입니다.');
  if (unfollowBusy) throw new Error('언팔을 처리하는 중입니다. 잠시 뒤 다시 시도해 주세요.');
  session = {
    runId: 'run_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    tabId: tabId,
    platform: platform,
    me: me,
    kinds: ['followers', 'following'],
    kindIndex: 0,
    status: 'running',
    phase: 'starting',
    collected: { followers: 0, following: 0 },
    expected: { followers: null, following: null },
    method: {},
    completed: {},
    notes: [],
    startedAt: new Date().toISOString()
  };
  persistSession();
  broadcast();

  try {
    session.expected = await probeCounts(session);
    session.ownerId = session.expected.owner || '';
    // H2: "입력 핸들 = 로그인 계정" 확인을 fail-closed 로 — 확인하지 못하면(이전엔 통과) 중단합니다.
    if (session.expected.mismatch) {
      throw new Error('지금 로그인된 계정이 @' + me + ' 가 아닙니다. 브라우저에서 @' + me + ' 로 로그인한 뒤 다시 스캔해 주세요.');
    }
    if (!session.ownerId) {
      throw new Error('로그인 계정을 확인하지 못했습니다. 로그인한 뒤 다시 시도해 주세요.');
    }
    if (platform === 'x' && session.ownerId.toLowerCase() !== me.toLowerCase()) {
      throw new Error('지금 로그인된 계정(@' + session.ownerId + ')이 @' + me + ' 가 아닙니다. @' + me + ' 로 로그인한 뒤 다시 스캔해 주세요.');
    }
    // 인스타·스레드는 ownerId 가 계정 번호(ds_user_id)라 핸들과 직접 비교할 수 없어, probeCounts 가
    // 별도 수단(web_profile_info/헤더 판정, loggedInHandle/내 프로필 링크)으로 확인했는지를 봅니다.
    if ((platform === 'instagram' || platform === 'threads') && !session.expected.verified) {
      throw new Error('로그인 계정을 확인하지 못했습니다. 페이지를 새로고침한 뒤 다시 스캔해 주세요.');
    }
    for (let i = 0; i < session.kinds.length; i++) {
      const kind = session.kinds[i];
      session.kindIndex = i;
      session.phase = 'navigate';
      session.message = (kind === 'followers' ? '팔로워' : '팔로잉') + ' 목록을 준비하는 중…';
      persistSession();
      broadcast();

      await ensurePage(session, kind);
      session.phase = 'inject';
      session.message = '수집기를 실행하는 중…';
      persistSession();
      broadcast();
      await injectCollector(session, kind);

      const res = await collectKind(session, kind);
      if (res && res.stopped) {
        session.status = 'stopped';
        session.message = '사용자가 중단했습니다. 수집된 부분만 표시합니다.';
        break;
      }
      session.data = session.data || {};
      session.data[kind] = res.accounts || [];
      session.method[kind] = res.method || '';
      session.completed[kind] = res.complete !== false;
      if (res.notes && res.notes.length) session.notes = session.notes.concat(res.notes);
      // 프로필 숫자보다 한참 적게 모였으면 목록 끝에 닿지 못한 것입니다. (빠진 계정이 "뒷삭"으로 잡히지 않도록)
      const exp = session.expected[kind];
      const got = CMP.toAccountList(session.data[kind]).length;
      if (exp && !U.meetsExpected(got, exp)) {
        session.completed[kind] = false;
        session.notes = session.notes.concat(['프로필의 ' + kindLabel(kind) + ' ' + (exp.exact ? '' : '약 ') +
          U.formatNumber(exp.n) + '명 중 ' + U.formatNumber(got) + '명만 수집했습니다. 목록을 끝까지 읽지 못해 미완료로 처리합니다.']);
      }
    }

    if (session.status !== 'stopped') session.status = 'done';
    await finalize();
  } catch (err) {
    if (session.status !== 'stopped') {
      session.status = 'error';
      session.error = err && err.message ? err.message : String(err);
    }
    await finalize(true);
  } finally {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    pending = null;
    session.finishedAt = new Date().toISOString();
    persistSession();
    broadcast();
  }
}

// ---------------------------------------------------------------------------
// 유령 팔로워 — 최근 N개 글에 반응(좋아요·댓글)이 한 번도 없는 팔로워
// ---------------------------------------------------------------------------
/** 이번 글에서 반응한 사람들을 전체 집계에 더합니다. c 가 있으면 이미 집계된 글 수로, 없으면 이번 호출 = 1건의 글로 봅니다. */
function mergeEngaged(map, accounts) {
  const seenThisCall = Object.create(null);
  (accounts || []).forEach((a) => {
    const h = String(a.u || '').toLowerCase();
    if (!h || seenThisCall[h]) return;
    seenThisCall[h] = true;
    const c = Number(a.c) > 0 ? Math.round(a.c) : 1;
    if (!map[h]) map[h] = { n: a.n || '', c: 0 };
    map[h].c += c;
    if (a.n && !map[h].n) map[h].n = a.n;
  });
}

/**
 * 팔로워 목록에서 반응이 0회인 "유령"과, 반응이 많은 "찐팬 TOP10"을 가립니다.
 * @param {string} me
 * @param {Array} followers  CMP.toAccountList() 로 정리된 팔로워 목록
 * @param {Object} engaged   handle(소문자) -> {n, c}
 */
function computeGhost(me, followers, engaged) {
  const meLower = String(me || '').toLowerCase();
  const ghosts = [];
  const top = [];
  for (let i = 0; i < followers.length; i++) {
    const f = followers[i];
    if (f.u === meLower) continue;
    const e = engaged[f.u];
    if (!e || !e.c) ghosts.push({ u: f.u, n: f.n || '' });
    else top.push({ u: f.u, n: f.n || e.n || '', c: e.c });
  }
  top.sort((a, b) => b.c - a.c || a.u.localeCompare(b.u));
  return { ghosts: ghosts, top: top.slice(0, 10), engagedCount: top.length };
}

const GHOST_PAGE_URL = {
  threads: (me, code) => 'https://www.threads.com/@' + me + '/post/' + code,
  x: (me, code) => 'https://x.com/' + me + '/status/' + code
};

/** 스레드·X: 글 목록을 모은 뒤 글마다 반응자를 모읍니다 (ensureUrl/injectCollector/collectKind 재사용).
 *  @returns {Promise<number>} 반응을 하나도 읽지 못한(실패한) 글 수 (M4) */
async function collectGhostPosts(s, codes, engaged) {
  let failed = 0;
  for (let i = 0; i < codes.length; i++) {
    if (s.status === 'stopped') return failed;
    s.phase = 'post';
    s.ghost.postsRead = i;
    s.message = '글 ' + (i + 1) + '/' + codes.length + ' 읽는 중…';
    persistSession();
    broadcast();

    let postAccounts = [];
    let postNotes = [];
    let postOk = true;
    if (s.platform === 'threads') {
      await ensureUrl(s, GHOST_PAGE_URL.threads(s.me, codes[i]));
      await injectCollector(s, 'ghost-post', { postCode: codes[i] });
      const r = await collectKind(s, 'ghost-post');
      if (r.stopped) { s.status = 'stopped'; return failed; }
      postAccounts = r.accounts || [];
      postNotes = r.notes || [];
      postOk = r.ok !== false;
    } else {
      // X: 좋아요 페이지와 글 상세(답글) 페이지, 두 번 이동합니다.
      await ensureUrl(s, GHOST_PAGE_URL.x(s.me, codes[i]) + '/likes');
      await injectCollector(s, 'ghost-post', { postCode: codes[i], postPage: 'likes' });
      const rl = await collectKind(s, 'ghost-post');
      if (rl.stopped) { s.status = 'stopped'; return failed; }
      postAccounts = postAccounts.concat(rl.accounts || []);
      postNotes = postNotes.concat(rl.notes || []);

      await ensureUrl(s, GHOST_PAGE_URL.x(s.me, codes[i]));
      await injectCollector(s, 'ghost-post', { postCode: codes[i], postPage: 'replies' });
      const rr = await collectKind(s, 'ghost-post');
      if (rr.stopped) { s.status = 'stopped'; return failed; }
      postAccounts = postAccounts.concat(rr.accounts || []);
      postNotes = postNotes.concat(rr.notes || []);
      // 좋아요·답글 둘 다 읽기 자체가 실패했을 때만 "이 글은 못 읽음"으로 셉니다(반응 0회는 실패가 아님).
      postOk = rl.ok !== false || rr.ok !== false;
    }

    if (!postOk) failed++;
    mergeEngaged(engaged, postAccounts);
    if (postNotes.length) s.notes = s.notes.concat(postNotes);
    s.ghost.postsRead = i + 1;
  }
  return failed;
}

/** 지금 로그인 계정이 스캔 때 기록한 ownerId 와 같은지 확인합니다. 다르거나 확인할 수 없으면 오류. */
async function assertSameLogin(s, platform, ownerId) {
  await chrome.scripting.executeScript({ target: { tabId: s.tabId }, world: 'MAIN', files: ['lib/util.js', 'platforms/' + platform + '.js', 'content/dom.js'] });
  const out = await chrome.scripting.executeScript({
    target: { tabId: s.tabId },
    world: 'MAIN',
    func: async (p) => {
      const P = (window.__SUR_PLATFORMS__ || {})[p];
      if (!P || typeof P.loginId !== 'function') return '';
      for (let i = 0; i < 20; i++) {
        const id = String(P.loginId() || '');
        if (id) return id;
        await new Promise((r) => setTimeout(r, 250));
      }
      return '';
    },
    args: [platform]
  });
  const cur = (out && out[0] && out[0].result) || '';
  if (!ownerId || !cur || String(cur).toLowerCase() !== String(ownerId).toLowerCase()) {
    throw new Error('스캔할 때와 지금 로그인된 계정이 다르거나 확인할 수 없습니다. 다시 스캔한 뒤 시도해 주세요.');
  }
}

async function runGhost(tabId, platform, msgMe, n) {
  if (session && session.status === 'running') throw new Error('이미 스캔 또는 유령 팔로워 찾기가 진행 중입니다. 먼저 중단해 주세요.');
  if (SCAN_PLATFORMS.indexOf(platform) === -1) throw new Error('지원하지 않는 플랫폼입니다.');
  if (unfollowBusy) throw new Error('언팔을 처리하는 중입니다. 잠시 뒤 다시 시도해 주세요.');

  const postsN = Math.max(GHOST_POSTS_MIN, Math.min(GHOST_POSTS_MAX, Number(n) || 12));
  const stored = await new Promise((resolve) => chrome.storage.local.get([RESULT_PREFIX + platform], (d) => resolve(d || {})));
  const scan = stored[RESULT_PREFIX + platform];
  const followers = scan ? CMP.toAccountList(scan.followers) : [];
  if (!scan || followers.length === 0) {
    throw new Error('먼저 스캔해 주세요. ' + ((U.PLATFORMS[platform] || {}).label || platform) + ' 팔로워 스캔 결과가 없습니다.');
  }
  if (scan.partial || (scan.complete && scan.complete.followers === false)) {
    throw new Error('팔로워 스캔이 끝까지 완료되지 않았습니다. 먼저 스캔을 끝까지 마친 뒤 다시 시도해 주세요.');
  }

  // H1: 유령 찾기는 팝업이 보낸 핸들이 아니라 스캔할 때 저장된 계정(scan.me) 기준으로만 실행합니다.
  // (입력 칸의 값은 스캔 뒤에도 바뀔 수 있어, 그대로 쓰면 로그인은 그대로인데 남의 글을 읽게 됩니다.)
  const me = scan.me;
  if (String(msgMe || '').toLowerCase() !== String(me || '').toLowerCase()) {
    throw new Error('스캔한 계정(@' + me + ')과 입력한 핸들이 다릅니다. 다시 스캔해 주세요.');
  }
  if (platform === 'x' && String(scan.ownerId || '').toLowerCase() !== String(me).toLowerCase()) {
    throw new Error('스캔 결과의 로그인 계정 정보가 올바르지 않습니다. 다시 스캔해 주세요.');
  }

  session = {
    runId: 'run_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    tabId: tabId,
    platform: platform,
    me: me,
    mode: 'ghost',
    status: 'running',
    phase: 'starting',
    notes: [],
    message: '유령 팔로워를 찾는 중…',
    ownerId: scan.ownerId || '',
    ghost: { postsTarget: postsN, postsRead: 0, postsTotal: 0 },
    startedAt: new Date().toISOString()
  };
  persistSession();
  broadcast();

  try {
    // 스캔할 때와 같은 계정으로 로그인돼 있어야 합니다. (다른 계정의 글을 읽지 않도록, 확인 안 되면 중단)
    await ensureUrl(session, U.profileUrl(platform, me));
    await assertSameLogin(session, platform, scan.ownerId || '');

    const engaged = Object.create(null);
    let postsRead = 0;
    let postsFailed = 0;

    if (platform === 'instagram') {
      await ensureUrl(session, U.profileUrl(platform, me));
      session.phase = 'inject';
      session.message = '최근 글을 모으는 중…';
      persistSession(); broadcast();
      await injectCollector(session, 'ghost-ig', { n: postsN });
      const res = await collectKind(session, 'ghost-ig');
      if (res.stopped) {
        session.status = 'stopped';
        session.message = '사용자가 중단했습니다.';
      } else {
        postsRead = res.posts || 0;
        postsFailed = res.failed || 0;
        mergeEngaged(engaged, res.accounts);
        if (res.notes && res.notes.length) session.notes = session.notes.concat(res.notes);
      }
    } else {
      await ensureUrl(session, U.profileUrl(platform, me));
      session.phase = 'inject';
      session.message = '글 목록을 모으는 중…';
      persistSession(); broadcast();
      await injectCollector(session, 'ghost-list', { n: postsN });
      const listRes = await collectKind(session, 'ghost-list');
      if (listRes.stopped) {
        session.status = 'stopped';
        session.message = '사용자가 중단했습니다.';
      } else {
        const codes = (listRes.codes || []).slice(0, postsN);
        session.ghost.postsTotal = codes.length;
        if (listRes.notes && listRes.notes.length) session.notes = session.notes.concat(listRes.notes);
        if (codes.length === 0) throw new Error('글이 없어 유령 팔로워를 찾을 수 없습니다.');
        postsFailed = await collectGhostPosts(session, codes, engaged);
        postsRead = session.ghost.postsRead;
      }
    }

    if (session.status === 'stopped') return;

    // M4: 실패 비율이 높으면(30% 이상) 결과를 저장하지 않고 오류로 끝냅니다. 일부 실패는 안내만 남깁니다.
    if (postsRead > 0 && postsFailed / postsRead >= 0.3) {
      throw new Error('글 ' + postsRead + '개 중 ' + postsFailed + '개를 읽지 못해(실패율 ' +
        Math.round((postsFailed / postsRead) * 100) + '%) 결과를 저장하지 않았습니다. 잠시 뒤 다시 시도해 주세요.');
    }
    if (postsFailed > 0) {
      session.notes = session.notes.concat([postsFailed + '개 글은 읽지 못했습니다.']);
    }

    const g = computeGhost(me, followers, engaged);
    const payload = {
      v: 1,
      me: me,
      ownerId: session.ownerId || '',
      at: new Date().toISOString(),
      posts: Math.max(0, Math.min(postsN, Math.round(postsRead) || 0)),
      counts: { followers: followers.length, engaged: g.engagedCount, ghosts: g.ghosts.length },
      ghosts: g.ghosts,
      top: g.top,
      notes: session.notes
    };
    const saved = await setLocal({ [GHOST_PREFIX + platform]: payload });
    if (!saved.ok) {
      session.notes = session.notes.concat(['결과를 저장하지 못했습니다(저장 공간 부족).']);
      session.storageError = saved.error;
    }
    session.status = 'done';
    session.message = '완료';
  } catch (err) {
    if (session.status !== 'stopped') {
      session.status = 'error';
      session.error = err && err.message ? err.message : String(err);
    }
  } finally {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    pending = null;
    session.finishedAt = new Date().toISOString();
    persistSession();
    broadcast();
  }
}

// 직전 대비 팔로워가 이만큼(명·비율 중 큰 쪽) 이상 빠지면 수집 누락을 의심합니다.
const SUSPECT_MIN = 10;
const SUSPECT_RATIO = 0.1;

function sameAccountSet(a, b) {
  const x = CMP.toAccountList(a);
  const y = CMP.toAccountList(b);
  if (x.length < 5 || x.length !== y.length) return false;
  const set = Object.create(null);
  for (let i = 0; i < x.length; i++) set[x[i].u] = true;
  for (let j = 0; j < y.length; j++) if (!set[y[j].u]) return false;
  return true;
}

async function finalize(isError) {
  const s = session;
  if (!s) return;
  const data = {
    followers: (s.data && s.data.followers) || [],
    following: (s.data && s.data.following) || []
  };
  if (data.followers.length === 0 && data.following.length === 0) return;

  const result = CMP.compare(data);
  const snapKey = SNAP_PREFIX + s.platform + ':' + s.me.toLowerCase();
  const pendKey = PEND_PREFIX + s.platform + ':' + s.me.toLowerCase();
  const stored = await new Promise((resolve) => chrome.storage.local.get([snapKey, pendKey], (d) => resolve(d || {})));
  const prev = stored[snapKey] || null;
  const pending = stored[pendKey] || null;

  // 팔로워와 팔로잉이 완전히 같은 목록이면 같은 화면을 두 번 읽은 것입니다(탭 전환 실패 등).
  if (sameAccountSet(data.followers, data.following)) {
    s.completed.followers = false;
    s.completed.following = false;
    s.notes = s.notes.concat(['팔로워와 팔로잉이 똑같은 목록으로 수집되었습니다. 목록 전환에 실패한 것으로 보여 이번 결과는 신뢰할 수 없습니다.']);
  }

  // 부분 수집(오류/중단/미완료) 판정 — 스냅샷 갱신 여부와 UI 안내에 사용
  const allComplete = s.kinds.every((k) => s.completed[k] === true);
  const isPartial = !!isError || s.status === 'stopped' || !allComplete;

  // 부분 수집이면 "빠진 계정"이 실제 뒷삭인지 수집 누락인지 구분할 수 없으므로 비교하지 않습니다.
  const scannedAt = new Date().toISOString();
  const diff = isPartial
    ? { lostFollowers: [], unfollowedByMe: [] }
    : CMP.diffSnapshots(prev, { followers: data.followers, following: data.following, scannedAt: scannedAt });

  // 한 번에 너무 많이 줄었으면 수집 누락일 가능성이 큽니다.
  // 스냅샷을 그대로 두고, 다시 스캔해도 비슷한 수가 나오면 그때 확정합니다.
  const curFollowerCount = result.counts.followers;
  let suspect = false;
  if (!isPartial && prev) {
    const prevCount = CMP.toAccountList(prev.followers).length;
    const bigDrop = diff.lostFollowers.length >= Math.max(SUSPECT_MIN, Math.ceil(prevCount * SUSPECT_RATIO));
    if (bigDrop) {
      const tolerance = Math.max(3, Math.ceil(curFollowerCount * 0.02));
      const confirmed = pending && typeof pending.followers === 'number' &&
        Math.abs(pending.followers - curFollowerCount) <= tolerance;
      suspect = !confirmed;
    }
  }

  const resultPayload = {
    v: 1,
    platform: s.platform,
    me: s.me,
    scannedAt: scannedAt,
    counts: result.counts,
    notFollowingBack: result.notFollowingBack,
    fans: result.fans,
    mutual: result.mutual,
    lostFollowers: diff.lostFollowers,
    unfollowedByMe: diff.unfollowedByMe,
    followers: data.followers,
    following: data.following,
    method: s.method,
    expected: s.expected || {},
    ownerId: s.ownerId || '',
    complete: s.completed,
    notes: s.notes,
    partial: isPartial,
    suspect: suspect,
    prevScannedAt: prev ? prev.scannedAt : ''
  };

  if (isPartial) {
    s.notes = s.notes.concat(['부분 수집이라 뒷삭 비교를 건너뛰고 스냅샷도 갱신하지 않았습니다. 다음 완전 스캔에서 비교됩니다.']);
  } else if (suspect) {
    s.notes = s.notes.concat(['팔로워가 한 번에 ' + diff.lostFollowers.length + '명 줄었습니다. 수집 누락일 수 있어 스냅샷을 유지했습니다. 다시 스캔해 같은 결과가 나오면 확정됩니다.']);
  }
  resultPayload.notes = s.notes;

  const savedResult = await setLocal({ [RESULT_PREFIX + s.platform]: resultPayload });
  if (!savedResult.ok) {
    // 용량 초과 등으로 결과 저장 실패 → 팝업에 명확히 알리고 CSV 보관을 안내
    s.notes = s.notes.concat(['결과를 저장하지 못했습니다(저장 공간 부족). 팝업의 CSV 다운로드로 보관해 주세요.']);
    s.storageError = savedResult.error;
  }

  // 부분 수집·급감 의심일 때는 스냅샷을 덮어쓰지 않습니다. (잘못된 "뒷삭" 방지)
  if (suspect) {
    await setLocal({ [pendKey]: { followers: curFollowerCount, at: scannedAt } });
  } else if (!isPartial) {
    const savedSnap = await setLocal({
      [snapKey]: { scannedAt: scannedAt, followers: data.followers, following: data.following }
    });
    if (!savedSnap.ok) {
      s.notes = s.notes.concat(['저장 공간이 부족해 스냅샷을 갱신하지 못했습니다. 설정 > “저장된 스냅샷 모두 삭제” 후 다시 스캔해 주세요.']);
      s.storageError = savedSnap.error;
    }
    if (pending) await new Promise((resolve) => chrome.storage.local.remove([pendKey], resolve));
  }
  s.result = { counts: result.counts, lost: diff.lostFollowers.length };
}

// ---------------------------------------------------------------------------
// 한 명 언팔 — 사용자가 팝업에서 직접 누른 계정만. 계정 보호를 위해 간격·하루 상한을 둡니다.
// ---------------------------------------------------------------------------
const UNFOLLOW_GAP_MS = 20000;   // 다음 언팔까지 최소 20초
const UNFOLLOW_DAILY_MAX = 30;   // 플랫폼별 최근 24시간 30명
const UNFOLLOW_WINDOW_MS = 24 * 60 * 60 * 1000;
const UNF_PREFIX = 'unf:';
let unfollowBusy = false;

/** M6: 달력상의 "오늘"이 아니라 최근 24시간 사이의 시각만 남깁니다(자정 경계·시계 변경으로 상한을 넘기지 못하도록). */
function pruneWindow(times) {
  const cutoff = Date.now() - UNFOLLOW_WINDOW_MS;
  return (Array.isArray(times) ? times : []).filter((t) => typeof t === 'number' && t > cutoff);
}

async function navigateTab(tabId, url) {
  const tab = await getTab(tabId);
  if (tab && normalizeUrl(tab.url) === normalizeUrl(url)) return;
  await new Promise((resolve) => chrome.tabs.update(tabId, { url: url, active: true }, resolve));
  const ok = await waitForTabComplete(tabId, 30000);
  if (!ok) throw new Error('페이지 로딩이 지연되고 있습니다.');
  await new Promise((r) => setTimeout(r, 1200));
}

async function unfollowOne(msg) {
  if (session && session.status === 'running') return { ok: false, error: '스캔이 끝난 뒤에 언팔할 수 있습니다.' };
  // 잠금은 await 전에 겁니다. (동시에 여러 번 눌러 간격·하루 상한을 건너뛰지 못하도록)
  if (unfollowBusy) return { ok: false, error: '앞의 언팔을 처리하는 중입니다.' };
  unfollowBusy = true;
  try {
    return await unfollowLocked(msg);
  } finally {
    unfollowBusy = false;
  }
}

async function unfollowLocked(msg) {
  const platform = msg.platform;
  const acc = msg.account || {};
  if (!acc.u || ['instagram', 'threads', 'x'].indexOf(platform) === -1) return { ok: false, error: '언팔할 수 없는 계정입니다.' };

  const key = UNF_PREFIX + platform;
  const stored = (await new Promise((resolve) => chrome.storage.local.get([key, RESULT_PREFIX + platform], resolve))) || {};
  const result = stored[RESULT_PREFIX + platform];
  if (!result) return { ok: false, error: '스캔 결과가 없습니다. 먼저 스캔해 주세요.' };
  const following = CMP.toAccountList(result.following);
  const target = following.find((a) => a.u.toLowerCase() === String(acc.u).toLowerCase());
  if (!target) return { ok: false, error: '@' + acc.u + ' 은(는) 팔로잉 목록에 없습니다.' };

  const times = pruneWindow(stored[key] && stored[key].times);
  const last = times.length ? Math.max.apply(null, times) : 0;
  const wait = last + UNFOLLOW_GAP_MS - Date.now();
  if (wait > 0) return { ok: false, waitSec: Math.ceil(wait / 1000), error: '계정 보호를 위해 ' + Math.ceil(wait / 1000) + '초 뒤에 다시 눌러 주세요.' };
  if (times.length >= UNFOLLOW_DAILY_MAX) return { ok: false, error: '최근 24시간 동안 ' + UNFOLLOW_DAILY_MAX + '명까지만 언팔할 수 있습니다(계정 보호). 잠시 뒤 다시 해 주세요.' };

  const tab = msg.tabId ? await getTab(msg.tabId) : null;
  if (!tab || U.detectPlatformFromUrl(tab.url || '') !== platform) {
    return { ok: false, error: (U.PLATFORMS[platform] || {}).label + ' 탭에서 팝업을 열고 눌러 주세요.' };
  }

  // M6: 실제 클릭/요청을 보내기 전에 먼저 횟수(시각)를 기록합니다. 그 뒤로는 무엇이 일어나든
  // (서비스 워커가 중간에 끊기는 경우까지 포함) 계정 보호 상한이 그대로 적용되도록 합니다.
  times.push(Date.now());
  await setLocal({ [key]: { times: times } });
  const left = Math.max(0, UNFOLLOW_DAILY_MAX - times.length);

  try {
    // X·인스타는 그 사람 프로필의 버튼을 누르는 방식이라 먼저 프로필로 이동합니다.
    if (platform === 'x' || platform === 'instagram') await navigateTab(tab.id, U.profileUrl(platform, target.u));
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      files: ['lib/util.js', 'platforms/' + platform + '.js', 'content/dom.js']
    });
    let res;
    try {
      const out = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: async (p, a, me, owner) => {
          const P = (window.__SUR_PLATFORMS__ || {})[p];
          if (!P || typeof P.unfollow !== 'function') return { ok: false, error: '이 플랫폼은 언팔을 지원하지 않습니다.' };
          try { return await P.unfollow(a, me, owner); } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
        },
        args: [platform, { u: target.u, id: target.id || acc.id || '' }, result.me, result.ownerId || '']
      });
      res = (out && out[0] && out[0].result) || { ok: false, error: '응답이 없습니다.' };
    } catch (e) {
      // M6: 클릭을 시도하는 단계까지 간 뒤 실행 자체가 끊기면 반영됐을 가능성이 있어 attempted 로 돌립니다.
      res = { ok: false, attempted: true, error: '언팔 요청 중 연결이 끊겼습니다. 프로필을 확인해 주세요 (' + (e && e.message ? e.message : e) + ').' };
    }
    if (res.ok) {
      // 결과에서도 빼서 목록이 바로 맞게 보이도록 합니다. (스냅샷은 다음 스캔에서 갱신)
      result.following = following.filter((a) => a.u !== target.u);
      const cmp = CMP.compare({ followers: result.followers, following: result.following });
      result.counts = cmp.counts;
      result.notFollowingBack = cmp.notFollowingBack;
      result.fans = cmp.fans;
      result.mutual = cmp.mutual;
      await setLocal({ [RESULT_PREFIX + platform]: result });
    }
    return Object.assign({}, res, { left: left, gapSec: UNFOLLOW_GAP_MS / 1000 });
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

// ---------------------------------------------------------------------------
// 메시지 라우팅
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  // 주입된 수집기에서 올라오는 메시지
  if (msg.from === 'sur-bridge') {
    handleCollectorMessage(msg, sender);
    return;
  }

  if (msg.type === 'start') {
    // L8: 콘텐츠 스크립트가 늘어도 스캔을 함부로 걸지 못하도록 확장 자신(팝업)에서 온 요청만 받습니다.
    if (!isTrustedSender(sender)) { sendResponse({ ok: false, error: '허용되지 않은 요청입니다.' }); return true; }
    // L1: 핸들 형식을 먼저 거부합니다(그대로 URL·선택자에 들어가므로).
    if (!validMe(msg.platform, msg.me)) { sendResponse({ ok: false, error: '계정 핸들 형식이 올바르지 않습니다.' }); return true; }
    runScan(msg.tabId, msg.platform, msg.me)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'stop') {
    stopScan().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'getState') {
    sendResponse({ state: publicState(), result: session && session.result ? session.result : null });
    return true;
  }

  if (msg.type === 'getResult') {
    chrome.storage.local.get([RESULT_PREFIX + msg.platform], (d) => {
      sendResponse({ result: d[RESULT_PREFIX + msg.platform] || null });
    });
    return true;
  }

  if (msg.type === 'unfollow') {
    if (!isTrustedSender(sender)) { sendResponse({ ok: false, error: '허용되지 않은 요청입니다.' }); return true; }
    unfollowOne(msg).then(sendResponse);
    return true;
  }

  if (msg.type === 'startGhost') {
    if (!isTrustedSender(sender)) { sendResponse({ ok: false, error: '허용되지 않은 요청입니다.' }); return true; }
    if (!validMe(msg.platform, msg.me)) { sendResponse({ ok: false, error: '계정 핸들 형식이 올바르지 않습니다.' }); return true; }
    runGhost(msg.tabId, msg.platform, msg.me, msg.n)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === 'getGhost') {
    chrome.storage.local.get([GHOST_PREFIX + msg.platform], (d) => {
      sendResponse({ result: d[GHOST_PREFIX + msg.platform] || null });
    });
    return true;
  }

  // L7: 삭제는 이 메시지 하나로 모읍니다(옵션 페이지가 storage 를 직접 지우지 않음).
  // 스캔/유령 찾기 중에는 거절하고, unf:(언팔 횟수)는 개인정보가 아니라 지우지 않습니다(M6).
  if (msg.type === 'clearAll') {
    if (!isTrustedSender(sender)) { sendResponse({ ok: false, error: '허용되지 않은 요청입니다.' }); return true; }
    clearAllData().then(sendResponse);
    return true;
  }
});

const HANDLE_RE = /^[A-Za-z0-9._]{1,60}$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** 수집기가 올린 계정 목록에서 핸들 형식이 맞는 것만 남깁니다 */
function cleanAccounts(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < 50000; i++) {
    const a = list[i];
    if (!a || typeof a.u !== 'string' || !HANDLE_RE.test(a.u)) continue;
    const acc = { u: a.u, n: typeof a.n === 'string' ? a.n.slice(0, 120) : '' };
    if (a.id !== undefined && a.id !== null && /^\d{1,25}$/.test(String(a.id))) acc.id = String(a.id);
    // 유령 팔로워: 인스타는 한 번의 주입으로 전체 글의 "반응한 글 수" 를 이미 집계해 돌려줍니다.
    if (typeof a.c === 'number' && isFinite(a.c) && a.c > 0) acc.c = Math.min(Math.round(a.c), 1000);
    out.push(acc);
  }
  return out;
}

/** 수집기가 올린 글 코드/ID 목록에서 형식이 맞는 것만, 중복 없이 남깁니다 */
function cleanCodes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = Object.create(null);
  for (let i = 0; i < list.length && out.length < 200; i++) {
    const c = String(list[i] == null ? '' : list[i]);
    if (!CODE_RE.test(c) || seen[c]) continue;
    seen[c] = true;
    out.push(c);
  }
  return out;
}

// L2: 수집기 메시지의 종류·필드 형식을 거릅니다. (허용되지 않은 kind·비정상 타입이 그대로 쓰이지 않도록)
const MSG_TYPES = { progress: 1, heartbeat: 1, phase: 1, note: 1, done: 1, stopped: 1, error: 1 };
const COLLECT_KINDS = { followers: 1, following: 1, 'ghost-ig': 1, 'ghost-list': 1, 'ghost-post': 1 };
function safeStr(v, max) { return typeof v === 'string' ? v.slice(0, max || 300) : ''; }
function safeCount(v) { const n = Math.floor(Number(v)); return isFinite(n) && n >= 0 ? Math.min(n, 999999) : 0; }

function handleCollectorMessage(msg, sender) {
  if (!session || !pending) return;
  if (!sender || !sender.tab || sender.tab.id !== session.tabId || sender.frameId !== 0) return;
  if (!MSG_TYPES[msg.type]) return;
  const p = msg.payload || {};
  if (p.runId !== session.runId) return;
  if (p.kind !== undefined && !COLLECT_KINDS[p.kind]) return;

  if (msg.type === 'progress') {
    const count = safeCount(p.count);
    if (session.mode === 'ghost') {
      session.ghost = session.ghost || {};
      session.ghost.postsRead = count;
      session.message = '글 ' + count + (session.ghost.postsTarget ? '/' + session.ghost.postsTarget : '') + ' 읽는 중…';
    } else {
      session.collected[p.kind] = count;
      session.message = (p.kind === 'followers' ? '팔로워' : '팔로잉') + ' ' + count + '명 수집 중…';
    }
    armIdleTimer(session, pending.kind);
    persistSession();
    broadcast();
    return;
  }

  if (msg.type === 'heartbeat') {
    armIdleTimer(session, pending.kind);
    return;
  }

  if (msg.type === 'phase') {
    const message = safeStr(p.message, 300);
    session.message = message || session.message;
    armIdleTimer(session, pending.kind);
    persistSession();
    broadcast();
    return;
  }

  if (msg.type === 'note') {
    const message = safeStr(p.message, 300);
    if (message) {
      session.notes = (session.notes || []).concat([message]);
      // 세션 동안 쌓이는 notes 는 저장소에 매번 쓰이므로 상한을 둡니다(긴 실행에서 무한 증가 방지).
      if (session.notes.length > 200) session.notes = session.notes.slice(-200);
    }
    persistSession();
    return;
  }

  if (msg.type === 'done') {
    const cur = pending;
    if (!cur || cur.kind !== p.kind) return;
    pending = null;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    const resolved = {
      method: safeStr(p.method, 20),
      complete: !!p.complete,
      notes: Array.isArray(p.notes) ? p.notes.map((n) => safeStr(n, 300)).slice(0, 50) : []
    };
    if (p.accounts !== undefined) resolved.accounts = cleanAccounts(p.accounts);
    if (p.codes !== undefined) resolved.codes = cleanCodes(p.codes);
    if (typeof p.posts === 'number') resolved.posts = safeCount(p.posts);
    if (typeof p.failed === 'number') resolved.failed = safeCount(p.failed);
    if (p.ok !== undefined) resolved.ok = !!p.ok;
    cur.resolve(resolved);
    return;
  }

  if (msg.type === 'stopped') {
    const cur = pending;
    if (!cur) return;
    pending = null;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    cur.resolve({ stopped: true });
    return;
  }

  if (msg.type === 'error') {
    const cur = pending;
    if (!cur) return;
    pending = null;
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    cur.reject(new Error(safeStr(p.message, 300) || '수집 중 오류가 발생했습니다.'));
  }
}

async function stopScan() {
  if (!session) return;
  if (session.status !== 'running') return;
  try {
    await chrome.tabs.sendMessage(session.tabId, { type: 'sur.stop' });
  } catch (e) { /* 브리지가 없을 수 있음 */ }
  const cur = pending;
  pending = null;
  session.status = 'stopped';
  session.message = '사용자가 중단했습니다.';
  persistSession();
  broadcast();
  if (cur) cur.resolve({ stopped: true });
}

/** L7: 옵션의 "모두 삭제" — 스냅샷·결과·유령 결과·저장된 핸들·스캔 상태를 지웁니다.
 *  unf:(언팔 횟수·간격)는 개인정보가 아니라 지우지 않습니다(M6). 실행 중에는 거절합니다. */
async function clearAllData() {
  if (session && session.status === 'running') {
    return { ok: false, error: '스캔이 진행 중일 때는 삭제할 수 없습니다. 먼저 중단해 주세요.' };
  }
  const all = await new Promise((resolve) => chrome.storage.local.get(null, (d) => resolve(d || {})));
  const keys = Object.keys(all).filter((k) =>
    k.indexOf(SNAP_PREFIX) === 0 || k.indexOf(PEND_PREFIX) === 0 || k.indexOf(RESULT_PREFIX) === 0 ||
    k.indexOf('me:') === 0 || k.indexOf(GHOST_PREFIX) === 0 || k === STATE_KEY);
  await new Promise((resolve) => chrome.storage.local.remove(keys, resolve));
  // 서비스 워커 메모리에 남아 있던 수집 배열도 비웁니다.
  if (session) session.data = {};
  return { ok: true, count: keys.length };
}

// 서비스 워커가 재시작되면 진행 중이던 세션은 끊긴 것으로 표시
chrome.runtime.onStartup.addListener(markInterrupted);
chrome.runtime.onInstalled.addListener(() => {
  getSettings().then((s) => chrome.storage.local.set({ settings: s }));
});

function markInterrupted() {
  chrome.storage.local.get([STATE_KEY], (d) => {
    const st = d[STATE_KEY];
    if (st && st.status === 'running') {
      st.status = 'interrupted';
      st.message = '브라우저/확장프로그램이 다시 시작되어 스캔이 중단되었습니다.';
      chrome.storage.local.set({ [STATE_KEY]: st });
    }
  });
}
