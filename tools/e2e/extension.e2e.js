/*
 * 확장프로그램 E2E — 실제 Chromium 에 확장을 로드하고 x.com / threads.com 을 목(mock) 페이지로
 * 바꿔 스캔을 끝까지 돌립니다. (로그인이 필요한 실제 사이트 대신 수집 로직·판정 로직을 검증)
 *
 * 실행: node tools/e2e/extension.e2e.js      (playwright + chromium 필요, 약 5분)
 */
const { chromium } = require('playwright');
const path = require('path');
const EXT = path.resolve(__dirname, '../../extension');
const HTML = 'text/html; charset=utf-8';

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); }
}

const mk = (prefix, n) => Array.from({ length: n }, (_, i) => prefix + String(i).padStart(3, '0'));
const X_FOLLOWERS = mk('f', 40);
const X_FOLLOWING = X_FOLLOWERS.slice(0, 20).concat(mk('g', 10));   // 맞팔 20, 비맞팔 10, 상대만 20

// 목 페이지 동작을 바꾸는 스위치
// profile: null 이면 목록 길이대로 프로필 숫자를 보여 주고, 'none' 이면 숫자를 숨깁니다(읽기 실패 상황).
// staleConfirmSheet: true 면 페이지에 confirmationSheetConfirm 버튼이 이미 떠 있는 상태로 시작합니다(M2 테스트용).
const mock = { followers: X_FOLLOWERS, following: X_FOLLOWING, stallAt: 0, stallMs: 0, profile: null, staleConfirmSheet: false };

// 남의 프로필: 헤더의 "팔로잉" 버튼 → 확인 창 → "팔로우" 버튼으로 바뀜. 아래 추천 칸에도 팔로우 버튼이 있음.
// M2: 언팔 버튼의 aria-label 에 대상 핸들을 넣고, 확인 창 문구에도 "언팔로우"가 들어가도록 합니다.
function xOtherProfile(handle) {
  const stale = mock.staleConfirmSheet
    ? `<button data-testid="confirmationSheetConfirm" id="stale">차단하기 확인(다른 동작에서 먼저 열린 창)</button>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>
  <div data-testid="primaryColumn">
    <div data-testid="placementTracking"><button data-testid="777-unfollow" id="hb" aria-label="Following @${handle}">팔로잉</button></div>
    <div data-testid="UserCell"><button data-testid="888-follow">팔로우</button></div>
  </div>
  ${stale}
  <script>
    window.__unfollowed = 0;
    document.getElementById('hb').onclick = function () {
      var c = document.createElement('button'); c.setAttribute('data-testid', 'confirmationSheetConfirm'); c.textContent = '@${handle} 언팔로우';
      c.onclick = function () {
        window.__unfollowed++;
        var b = document.getElementById('hb'); b.setAttribute('data-testid', '777-follow'); b.textContent = '팔로우'; c.remove();
      };
      document.body.appendChild(c);
    };
  </script></body></html>`;
}

// 유령 팔로워(X): 내 글 3개 + 글마다 좋아요/답글 반응자.
// f000 은 세 글 모두 반응(찐팬 1위=3회), f001 은 두 글(2회), f002·f003 은 한 글씩(1회) — 나머지 36명은 유령.
const X_MY_POSTS = {
  9001: { likers: ['f000', 'f001'], repliers: ['f002'] },
  9002: { likers: ['f000'], repliers: [] },
  9003: { likers: ['f001'], repliers: ['f000', 'f003'] }
};

function xProfile() {
  // profile:'none' 은 "팔로워/팔로잉 수를 못 읽음"만 흉내 냅니다. 실제 X 처럼 좌측 내비(로그인 계정 확인용)는
  // 그대로 늦게 그려집니다 — 이것까지 지우면 로그인 계정 확인(H2)도 실패해 다음 스캔까지 영향을 줍니다.
  if (mock.profile === 'none') {
    return `<!doctype html><html><body><main>profile</main>
    <script>
      setTimeout(function () { var a = document.createElement('a'); a.setAttribute('data-testid', 'AppTabBar_Profile_Link'); a.href = '/testme'; a.textContent = 'me'; document.body.appendChild(a); }, 1500);
    </script></body></html>`;
  }
  const p = mock.profile || { followers: mock.followers.length, following: mock.following.length };
  const tweets = Object.keys(X_MY_POSTS).map((id) =>
    `<article data-testid="tweet"><a href="/testme/status/${id}"><time datetime="2026-01-01T00:00:00Z">1h</time></a></article>`
  ).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <div data-testid="primaryColumn">
    <a href="/testme/following"><span>${p.following}</span> <span>Following</span></a>
    <a href="/testme/verified_followers"><span>${p.followers}</span> <span>Followers</span></a>
    ${tweets}
  </div>
  <script>
    // 실제 X 처럼 왼쪽 메뉴(내 프로필 링크)를 늦게 그립니다.
    setTimeout(function () { var a = document.createElement('a'); a.setAttribute('data-testid', 'AppTabBar_Profile_Link'); a.href = '/testme'; a.textContent = 'me'; document.body.appendChild(a); }, 1500);
  </script></body></html>`;
}

function xLikesPage(id) {
  const likers = (X_MY_POSTS[id] || {}).likers || [];
  const cells = likers.map((h) =>
    `<div data-testid="UserCell"><a role="link" href="/${h}">@${h}</a><div data-testid="User-Name"><span>Name ${h}</span></div></div>`
  ).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>
  <div data-testid="primaryColumn">${cells}</div>
  </body></html>`;
}

function xStatusDetail(id) {
  const repliers = (X_MY_POSTS[id] || {}).repliers || [];
  const original = `<article data-testid="tweet"><a href="/testme/status/${id}"><time datetime="2026-01-01T00:00:00Z">1h</time></a>
    <div data-testid="User-Name"><a href="/testme">testme</a><span>Test Me</span></div></article>`;
  const replies = repliers.map((h, i) =>
    `<article data-testid="tweet"><a href="/${h}/status/555${i}"><time datetime="2026-01-01T00:00:00Z">1h</time></a>
      <div data-testid="User-Name"><a href="/${h}">@${h}</a><span>Name ${h}</span></div></article>`
  ).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>
  <div data-testid="primaryColumn">${original}${replies}</div>
  </body></html>`;
}

function xPage(list, stallAt, stallMs) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title><style>
  body{margin:0;font:14px sans-serif} .c{height:70px;border-bottom:1px solid #ddd}</style></head><body>
  <a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>
  <div data-testid="primaryColumn"><div id="list"></div></div>
  <div data-testid="sidebarColumn"><div data-testid="UserCell"><a role="link" href="/sidebarguy">@sidebarguy</a></div></div>
  <script>
    var ALL = ${JSON.stringify(list)}, shown = 0, stallAt = ${stallAt}, stalledUntil = 0;
    function more() {
      if (Date.now() < stalledUntil) return;
      var end = Math.min(ALL.length, shown + 10);
      if (stallAt && shown < stallAt && end >= stallAt) { end = stallAt; stalledUntil = Date.now() + ${stallMs}; stallAt = 0; }
      for (; shown < end; shown++) {
        var d = document.createElement('div'); d.className = 'c'; d.setAttribute('data-testid', 'UserCell');
        d.innerHTML = '<a role="link" href="/' + ALL[shown] + '">@' + ALL[shown] + '</a><div data-testid="User-Name"><span>Name ' + shown + '</span></div>';
        document.getElementById('list').appendChild(d);
      }
    }
    more();
    setInterval(function () {
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 300) more();
    }, 150);
  </script></body></html>`;
}

// Threads: 프로필의 "팔로워" 버튼 → 모달(팔로워/팔로잉 탭, 기본 탭은 팔로워). 각 행에 "팔로잉" 버튼이 있음.
const T_FOLLOWERS = mk('tf', 30);
const T_FOLLOWING = mk('tg', 25);
function threadsPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Threads</title><style>
  #dlg{position:fixed;top:40px;left:40px;width:400px;height:420px;background:#fff;border:1px solid #000}
  #scroll{height:360px;overflow-y:auto} .r{height:60px}</style></head><body>
  <main><h1>testme</h1><div role="button" id="openFollowers">팔로워 30명</div>
    <a href="/@testme/post/tp1">post1</a>
    <a href="/@testme/post/tp2">post2</a>
    <a href="/@testme/post/tp3">post3</a>
  </main>
  <script>
    window.__rowButtonClicks = 0;
    var DATA = { followers: ${JSON.stringify(T_FOLLOWERS)}, following: ${JSON.stringify(T_FOLLOWING)} };
    function show(kind) {
      var s = document.getElementById('scroll'); s.innerHTML = '';
      DATA[kind].forEach(function (h) {
        var row = document.createElement('div'); row.className = 'r';
        row.innerHTML = '<a href="/@' + h + '">' + h + '</a> <div role="button" class="rowbtn">팔로잉</div>';
        row.querySelector('.rowbtn').onclick = function () { window.__rowButtonClicks++; };
        s.appendChild(row);
      });
    }
    document.getElementById('openFollowers').onclick = function () {
      if (document.getElementById('dlg')) return;
      var d = document.createElement('div'); d.id = 'dlg'; d.setAttribute('role', 'dialog');
      d.innerHTML = '<div><span role="tab" id="tabFollowers">팔로워 30</span> <span role="tab" id="tabFollowing">팔로잉 25</span></div><div id="scroll"></div>';
      document.body.appendChild(d);
      document.getElementById('tabFollowers').onclick = function () { show('followers'); };
      document.getElementById('tabFollowing').onclick = function () { show('following'); };
      show('followers');
    };
  </script></body></html>`;
}

// 유령 팔로워(스레드): 글 3개 → 글 상세의 "활동 보기"(좋아요 다이얼로그) + data-pressable-container 답글.
// tf000 은 세 글 모두 반응(찐팬 1위=3회), tf001 은 두 글(2회), tf002·tf003 은 한 글씩(1회) — 나머지 26명은 유령.
const TH_MY_POSTS = {
  tp1: { likers: ['tf000', 'tf001'], repliers: ['tf002'] },
  tp2: { likers: ['tf000'], repliers: [] },
  tp3: { likers: ['tf001'], repliers: ['tf000', 'tf003'] }
};
function threadsPostDetail(code) {
  const data = TH_MY_POSTS[code] || { likers: [], repliers: [] };
  const replies = data.repliers.map((h) =>
    `<div data-pressable-container class="r"><a href="/@${h}">${h}</a><time datetime="2026-01-01T00:00:00Z">1h</time></div>`
  ).join('');
  const likersHtml = data.likers.map((h) => `<a href="/@${h}">${h}</a>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Threads</title><style>
  #actdlg{position:fixed;top:40px;left:40px;width:400px;height:300px;background:#fff;border:1px solid #000;overflow-y:auto}
  </style></head><body>
  <main>
    <div data-pressable-container class="orig"><a href="/@testme">testme</a><time datetime="2026-01-01T00:00:00Z">1h</time></div>
    ${replies}
    <div role="button" id="viewActivity">활동 보기</div>
  </main>
  <script>
    document.getElementById('viewActivity').onclick = function () {
      if (document.getElementById('actdlg')) return;
      var d = document.createElement('div'); d.id = 'actdlg'; d.setAttribute('role', 'dialog');
      d.innerHTML = '<h2>게시물 활동</h2>' + ${JSON.stringify(likersHtml)};
      document.body.appendChild(d);
    };
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { var d = document.getElementById('actdlg'); if (d) d.remove(); }
    });
  </script></body></html>`;
}

// 유령 팔로워(인스타): 글 3개(그리드 링크 → fetch 로 미디어 id → 좋아요/댓글 API).
// if000 은 두 글에 반응(찐팬 1위=2회), if001·if002·if003·if004 는 한 글씩(1003 은 대댓글 경로도 검증) — 나머지 5명은 유령.
const IG_FOLLOWERS = mk('if', 10);
const IG_MEDIA_ID = { CODE1: '1001', CODE2: '1002', CODE3: '1003' };
const IG_LIKERS = { 1001: ['if000', 'if001'], 1002: ['if000'], 1003: [] };
const IG_COMMENTS = {
  1001: [{ user: { username: 'if002' }, pk: '501', child_comment_count: 0 }],
  1002: [],
  1003: [{ user: { username: 'if003' }, pk: '502', child_comment_count: 1 }]
};
const IG_CHILD_COMMENTS = { '502': ['if004'] };

// H3 테스트용: true 면 좋아요·댓글 API 를 전부 403 으로 막습니다(차단 상황 흉내).
// M4 테스트용: 이 집합에 든 글 코드는 미디어 id 를 못 읽은 것으로 흉내 냅니다(실패한 글로 집계되는지 확인).
let igBlocked = false;
let igForceMissingMedia = new Set();

function igProfile() {
  return `<!doctype html><html><body><main>
  <a href="/testme/p/CODE1/">post1</a>
  <a href="/testme/p/CODE2/">post2</a>
  <a href="/testme/reel/CODE3/">reel3</a>
  </main></body></html>`;
}

function igPostHtml(code) {
  if (igForceMissingMedia.has(code)) return '<!doctype html><html><body>no media id here</body></html>';
  const id = IG_MEDIA_ID[code] || '0';
  return `<!doctype html><html><head><meta property="al:ios:url" content="instagram://media?id=${id}"></head><body>post ${code}</body></html>`;
}

function igLikersJson(id) {
  const likers = IG_LIKERS[id] || [];
  return { users: likers.map((u) => ({ username: u, full_name: 'Name ' + u })), user_count: likers.length };
}

function igCommentsJson(id) {
  return { comments: IG_COMMENTS[id] || [], has_more_comments: false };
}

function igChildCommentsJson(pk) {
  return { child_comments: (IG_CHILD_COMMENTS[pk] || []).map((u) => ({ user: { username: u, full_name: 'Name ' + u } })) };
}

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT]
  });
  // 인스타·스레드 목 페이지의 로그인 계정 식별값(실제 사이트의 ds_user_id 쿠키 대신)
  await ctx.addCookies([
    { name: 'ds_user_id', value: '424242', domain: '.threads.com', path: '/' },
    { name: 'ds_user_id', value: '424242', domain: '.instagram.com', path: '/' }
  ]);
  await ctx.route('https://x.com/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    let m;
    if (p === '/testme/followers') return route.fulfill({ contentType: HTML, body: xPage(mock.followers, mock.stallAt, mock.stallMs) });
    if (p === '/testme/following') return route.fulfill({ contentType: HTML, body: xPage(mock.following, 0, 0) });
    if (p === '/testme') return route.fulfill({ contentType: HTML, body: xProfile() });
    if (/^\/g\d{3}$/.test(p)) return route.fulfill({ contentType: HTML, body: xOtherProfile(p.slice(1)) });
    if ((m = /^\/testme\/status\/(\d+)\/likes$/.exec(p))) return route.fulfill({ contentType: HTML, body: xLikesPage(m[1]) });
    if ((m = /^\/testme\/status\/(\d+)$/.exec(p))) return route.fulfill({ contentType: HTML, body: xStatusDetail(m[1]) });
    // 실제 X 처럼 좌측 내비(로그인 계정 확인용)는 어떤 경로를 보고 있어도 그려집니다 — 그래야
    // "입력 핸들과 로그인 계정이 다름"(H2) 을 로그인 계정 자체를 못 읽는 상황과 구분해 테스트할 수 있습니다.
    return route.fulfill({ contentType: HTML, body: '<html><body><a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>x</body></html>' });
  });
  await ctx.route('https://www.threads.com/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    let m;
    // H2: 로그인 계정 확인용 users/{uid}/info 는 실제로 동작한다고 보고 성공시킵니다(실계정 확인 필요).
    // 그 아래 친구관계(목록) API 는 500 으로 막아 화면(DOM) 수집으로 전환되는지 봅니다.
    if ((m = /^\/api\/v1\/users\/(\d+)\/info\/$/.exec(p))) {
      return route.fulfill({ contentType: 'application/json; charset=utf-8', body: JSON.stringify({ user: { username: 'testme', pk: m[1] } }) });
    }
    if (p.indexOf('/api/') === 0) return route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' });
    if ((m = /^\/@testme\/post\/([A-Za-z0-9_-]+)$/.exec(p))) return route.fulfill({ contentType: HTML, body: threadsPostDetail(m[1]) });
    return route.fulfill({ contentType: HTML, body: threadsPage() });
  });
  await ctx.route('https://www.instagram.com/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    const JSON_CT = 'application/json; charset=utf-8';
    let m;
    if (p === '/testme/') return route.fulfill({ contentType: HTML, body: igProfile() });
    if ((m = /^\/(?:p|reel)\/([A-Za-z0-9_-]+)\/$/.exec(p))) return route.fulfill({ contentType: HTML, body: igPostHtml(m[1]) });
    // H3: igBlocked 이면 좋아요·댓글 요청을 전부 403 으로 막아 "연속 실패 중단"을 재현합니다.
    if (igBlocked && /^\/api\/v1\/media\//.test(p)) return route.fulfill({ status: 403, contentType: 'text/plain', body: 'blocked' });
    if ((m = /^\/api\/v1\/media\/(\d+)\/likers\/$/.exec(p))) return route.fulfill({ contentType: JSON_CT, body: JSON.stringify(igLikersJson(m[1])) });
    if ((m = /^\/api\/v1\/media\/(\d+)\/comments\/(\d+)\/child_comments\/$/.exec(p))) return route.fulfill({ contentType: JSON_CT, body: JSON.stringify(igChildCommentsJson(m[2])) });
    if ((m = /^\/api\/v1\/media\/(\d+)\/comments\/$/.exec(p))) return route.fulfill({ contentType: JSON_CT, body: JSON.stringify(igCommentsJson(m[1])) });
    return route.fulfill({ contentType: HTML, body: '<html><body>ig</body></html>' });
  });

  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const extId = new URL(sw.url()).host;
  const ctl = await ctx.newPage();
  await ctl.goto('chrome-extension://' + extId + '/popup.html');

  async function scan(page, platform, me, label) {
    const t0 = Date.now();
    const out = await ctl.evaluate(async ({ host, platform, me }) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => (t.url || '').indexOf(host) !== -1);
      await new Promise((r) => chrome.runtime.sendMessage({ type: 'start', tabId: tab.id, platform, me }, r));
      const st = await new Promise((r) => chrome.runtime.sendMessage({ type: 'getState' }, r));
      const d = await chrome.storage.local.get(['result:' + platform, 'snap:' + platform + ':' + me]);
      return { state: st.state, result: d['result:' + platform] || null, snap: d['snap:' + platform + ':' + me] || null };
    }, { host: new URL(page.url()).host, platform, me });
    console.log('\n[' + label + '] ' + ((Date.now() - t0) / 1000).toFixed(0) + 's, status=' + out.state.status);
    return out;
  }
  const snapN = (o) => (o.snap ? o.snap.followers.length : 0);

  async function ghostScan(page, platform, me, n, label) {
    const t0 = Date.now();
    const out = await ctl.evaluate(async ({ host, platform, me, n }) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => (t.url || '').indexOf(host) !== -1);
      const res = await new Promise((r) => chrome.runtime.sendMessage({ type: 'startGhost', tabId: tab.id, platform, me, n }, r));
      const st = await new Promise((r) => chrome.runtime.sendMessage({ type: 'getState' }, r));
      const d = await chrome.storage.local.get(['ghost:' + platform]);
      return { res, state: st.state, ghost: d['ghost:' + platform] || null };
    }, { host: new URL(page.url()).host, platform, me, n });
    console.log('\n[' + label + '] ' + ((Date.now() - t0) / 1000).toFixed(0) + 's, status=' + out.state.status);
    return out;
  }

  // ------------------------------------------------------------------ X
  const x = await ctx.newPage();
  await x.goto('https://x.com/home');

  let r = await scan(x, 'x', 'testme', 'X-1 정상 스캔');
  const c = r.result.counts;
  ok('집계 정확', c.followers === 40 && c.following === 30 && c.mutual === 20 && c.notFollowingBack === 10 && c.fans === 20, c);
  ok('완료·뒷삭 0·스냅샷 40', r.result.partial === false && r.result.lostFollowers.length === 0 && snapN(r) === 40);
  ok('프로필 숫자 읽음 (40/30)', r.result.expected && r.result.expected.followers && r.result.expected.followers.n === 40 &&
    r.result.expected.following && r.result.expected.following.n === 30, r.result.expected);
  ok('오른쪽 추천 칸 계정은 수집 안 함', !r.result.followers.some((a) => a.u === 'sidebarguy'));

  Object.assign(mock, { stallAt: 20, stallMs: 5000 });
  r = await scan(x, 'x', 'testme', 'X-2 로딩이 5초 멈췄다 재개');
  ok('짧은 멈춤은 기다려서 40명 모두 수집', r.result.counts.followers === 40, r.result.counts);
  ok('가짜 뒷삭 없음', r.result.lostFollowers.length === 0 && !r.result.suspect);

  Object.assign(mock, { stallAt: 20, stallMs: 60000, profile: 'none' });
  r = await scan(x, 'x', 'testme', 'X-3 로딩이 20명에서 완전히 멈춤 (프로필 숫자 모름)');
  ok('급감 의심으로 표시', r.result.suspect === true && r.result.lostFollowers.length === 20, { suspect: r.result.suspect, lost: r.result.lostFollowers.length });
  ok('스냅샷은 그대로 40명', snapN(r) === 40, snapN(r));
  ok('안내 문구', r.state.notes.some((n) => n.indexOf('수집 누락일 수 있어') !== -1), r.state.notes);

  Object.assign(mock, { stallAt: 0, stallMs: 0, profile: null });
  r = await scan(x, 'x', 'testme', 'X-4 다시 정상 스캔');
  ok('정상 복귀: 뒷삭 0, 의심 해제', r.result.lostFollowers.length === 0 && !r.result.suspect && snapN(r) === 40);

  Object.assign(mock, { followers: X_FOLLOWERS.slice(0, 20) });
  r = await scan(x, 'x', 'testme', 'X-5 실제로 20명이 빠짐 (1회차)');
  ok('1회차는 의심으로 보류', r.result.suspect === true && snapN(r) === 40);
  r = await scan(x, 'x', 'testme', 'X-6 실제로 20명이 빠짐 (2회차, 같은 결과)');
  ok('2회차에 확정: 뒷삭 20, 스냅샷 20', r.result.suspect === false && r.result.lostFollowers.length === 20 && snapN(r) === 20,
    { suspect: r.result.suspect, lost: r.result.lostFollowers.length, snap: snapN(r) });

  Object.assign(mock, { followers: X_FOLLOWERS.slice(0, 5), following: [] });
  r = await scan(x, 'x', 'testme', 'X-7 팔로워만 수집되고 팔로잉 실패');
  ok('오류 + 부분 수집', r.state.status === 'error' && r.result.partial === true);
  ok('부분 수집에서는 뒷삭 비교 안 함', r.result.lostFollowers.length === 0, r.result.lostFollowers.length);
  ok('스냅샷 유지', snapN(r) === 20, snapN(r));

  Object.assign(mock, { followers: X_FOLLOWERS, following: X_FOLLOWING, stallAt: 18, stallMs: 600000 });
  r = await scan(x, 'x', 'testme', 'X-8 프로필 40명인데 18명에서 멈춤');
  ok('프로필 숫자 미달 → 부분 수집', r.result.partial === true && r.result.complete.followers === false, { partial: r.result.partial, complete: r.result.complete });
  ok('뒷삭 비교 안 함·스냅샷 유지', r.result.lostFollowers.length === 0 && snapN(r) === 20, { lost: r.result.lostFollowers.length, snap: snapN(r) });
  ok('미달 안내 문구', r.state.notes.some((n) => n.indexOf('40명 중 18명만') !== -1), r.state.notes);

  Object.assign(mock, { stallAt: 0, stallMs: 0 });
  r = await scan(x, 'x', 'testme', 'X-9 끝까지 수집');
  ok('완료로 복귀', r.result.partial === false && r.result.counts.followers === 40, { partial: r.result.partial, counts: r.result.counts });

  // ------------------------------------------------------------------ H2: 로그인 계정과 입력 핸들이 다르면 거절
  const rMismatch = await scan(x, 'x', 'not_testme', 'X-10 H2 로그인 계정과 다른 핸들로 스캔');
  ok('H2: 로그인 계정(@testme)과 다른 핸들로 스캔 시도 → 오류', rMismatch.state.status === 'error' &&
    /로그인된 계정/.test(rMismatch.state.error || ''), rMismatch.state);
  ok('H2: 결과 저장은 건드리지 않음(기존 40명 유지)', rMismatch.result && rMismatch.result.counts.followers === 40,
    rMismatch.result && rMismatch.result.counts);

  // ------------------------------------------------------------------ 한 명 언팔 (X: 프로필 버튼)
  const unfollow = (u) => ctl.evaluate(async ({ u }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => (t.url || '').indexOf('x.com') !== -1);
    const res = await new Promise((r) => chrome.runtime.sendMessage({ type: 'unfollow', platform: 'x', tabId: tab.id, account: { u } }, r));
    const d = await chrome.storage.local.get(['result:x']);
    return { res, notBack: d['result:x'].counts.notFollowingBack, inFollowing: d['result:x'].following.some((a) => a.u === u) };
  }, { u });
  const notBefore = r.result.counts.notFollowingBack;
  let u1 = await unfollow('g000');
  console.log('\n[언팔] ' + JSON.stringify(u1.res));
  ok('언팔 성공 (헤더 버튼 → 확인)', u1.res.ok === true && (await x.evaluate(() => window.__unfollowed)) === 1, u1.res);
  ok('결과에서 바로 빠짐 (비맞팔 -1, 팔로잉 목록에서 제거)', u1.notBack === notBefore - 1 && !u1.inFollowing, u1);
  ok('남은 횟수 안내 (하루 30명)', u1.res.left === 29, u1.res.left);
  const u2 = await unfollow('g001');
  ok('20초 안에 또 누르면 막힘', u2.res.ok === false && u2.res.waitSec > 0, u2.res);
  const u3 = await unfollow('f039');
  ok('팔로잉에 없는 계정은 거절', u3.res.ok === false && /팔로잉 목록에 없습니다/.test(u3.res.error || ''), u3.res);
  ok('스캔한 로그인 계정 기록 (ownerId)', r.result.ownerId === 'testme', r.result.ownerId);

  // 동시에 두 번 눌러도 한 번만 실행 (간격 기록을 지우고 두 요청을 한꺼번에 보냄)
  await ctl.evaluate(() => chrome.storage.local.remove(['unf:x']));
  const both = await Promise.all([unfollow('g001'), unfollow('g002')]);
  const oks = both.filter((b) => b.res.ok).length;
  ok('동시 호출은 하나만 통과', oks === 1 && both.some((b) => /처리하는 중/.test(b.res.error || '')), both.map((b) => b.res));

  // ------------------------------------------------------------------ M2: 이미 열려 있는 확인 창(예: 차단 확인)을 대신 누르지 않음
  await ctl.evaluate(() => chrome.storage.local.remove(['unf:x']));
  Object.assign(mock, { staleConfirmSheet: true });
  const uStale = await unfollow('g005');
  console.log('\n[M2] ' + JSON.stringify(uStale.res));
  ok('M2: 다른 확인 창이 이미 열려 있으면 중단', uStale.res.ok === false && /확인 창이 이미/.test(uStale.res.error || ''), uStale.res);
  ok('M2: 언팔 버튼을 누르지 않음(__unfollowed=0)', (await x.evaluate(() => window.__unfollowed)) === 0,
    await x.evaluate(() => window.__unfollowed));
  Object.assign(mock, { staleConfirmSheet: false });

  // ------------------------------------------------------------------ H1: 스캔한 계정과 다른 핸들로 유령 찾기 시도 → 거절
  // (session 을 만들기도 전에 거절하므로 getState 가 아니라 sendMessage 의 직접 응답을 봅니다)
  const ghostMismatch = await ghostScan(x, 'x', 'not_testme', 12, 'X H1 유령 핸들 불일치');
  ok('H1: 스캔 계정(@testme)과 다른 핸들로 유령 찾기 시도 → 즉시 거절', ghostMismatch.res.ok === false &&
    /스캔한 계정/.test(ghostMismatch.res.error || ''), ghostMismatch.res);
  ok('H1: 핸들 불일치 시 유령 결과 저장 없음', !ghostMismatch.ghost, ghostMismatch.ghost);

  // ------------------------------------------------------------------ 유령 팔로워 (X: 좋아요 페이지 + 글 상세 답글)
  const gx = await ghostScan(x, 'x', 'testme', 12, 'X 유령 팔로워 찾기');
  ok('유령 찾기 완료', gx.state.status === 'done', gx.state);
  if (gx.ghost) {
    ok('내 글 3개를 모두 읽음', gx.ghost.posts === 3, gx.ghost.posts);
    ok('팔로워 40명 중 반응 0회(유령) 36명', gx.ghost.counts.followers === 40 && gx.ghost.counts.ghosts === 36, gx.ghost.counts);
    ok('찐팬 1위 = f000(3개 글에 반응)', gx.ghost.top[0] && gx.ghost.top[0].u === 'f000' && gx.ghost.top[0].c === 3, gx.ghost.top[0]);
    ok('반응한 f000·f001 은 유령 목록에 없음', !gx.ghost.ghosts.some((a) => a.u === 'f000' || a.u === 'f001'));
    ok('반응 없는 f010 은 유령 목록에 있음', gx.ghost.ghosts.some((a) => a.u === 'f010'));
    ok('내 핸들(testme)은 어디에도 없음', !gx.ghost.ghosts.concat(gx.ghost.top).some((a) => a.u === 'testme'));
  }

  // ------------------------------------------------------------------ M6: "모두 삭제" 뒤에도 언팔 횟수·간격(unf:)은 남음
  const beforeClear = await ctl.evaluate(() => chrome.storage.local.get(['unf:x', 'result:x']));
  ok('M6 사전 확인: 삭제 전 언팔 기록 있음', !!beforeClear['unf:x'] && beforeClear['unf:x'].times.length > 0, beforeClear['unf:x']);
  const clearRes = await ctl.evaluate(() => new Promise((r) => chrome.runtime.sendMessage({ type: 'clearAll' }, r)));
  const afterClear = await ctl.evaluate(() => chrome.storage.local.get(['unf:x', 'result:x', 'snap:x:testme']));
  ok('M6: clearAll 성공', clearRes.ok === true, clearRes);
  ok('M6: 언팔 횟수·간격(unf:x)은 삭제 후에도 남음', JSON.stringify(afterClear['unf:x']) === JSON.stringify(beforeClear['unf:x']),
    { before: beforeClear['unf:x'], after: afterClear['unf:x'] });
  ok('M6: 스캔 결과(result:x)는 삭제됨', afterClear['result:x'] === undefined, afterClear['result:x']);
  ok('M6: 스냅샷도 삭제됨', afterClear['snap:x:testme'] === undefined, afterClear['snap:x:testme']);

  await x.close();

  // ------------------------------------------------------------------ Threads (API 500 → 화면 수집)
  const t = await ctx.newPage();
  await t.goto('https://www.threads.com/@testme');
  r = await scan(t, 'threads', 'testme', 'Threads 화면 수집');
  ok('완료', r.state.status === 'done' && r.result && r.result.partial === false, r.state);
  if (r.result) {
    ok('팔로워 30 / 팔로잉 25', r.result.counts.followers === 30 && r.result.counts.following === 25, r.result.counts);
    ok('프로필·창 탭 숫자 읽음 (30/25)', r.result.expected && r.result.expected.followers && r.result.expected.followers.n === 30 &&
      r.result.expected.following && r.result.expected.following.n === 25, r.result.expected);
    ok('팔로잉 탭으로 전환됨', r.result.following.every((a) => a.u.indexOf('tg') === 0), r.result.following.slice(0, 3));
  }
  ok('행의 “팔로잉” 버튼은 누르지 않음', (await t.evaluate(() => window.__rowButtonClicks)) === 0);

  // ------------------------------------------------------------------ 유령 팔로워 (스레드: "활동 보기" 다이얼로그 + 답글 컨테이너)
  const gt = await ghostScan(t, 'threads', 'testme', 12, '스레드 유령 팔로워 찾기');
  ok('스레드 유령 찾기 완료', gt.state.status === 'done', gt.state);
  if (gt.ghost) {
    ok('내 글 3개를 모두 읽음', gt.ghost.posts === 3, gt.ghost.posts);
    ok('팔로워 30명 중 반응 0회(유령) 26명', gt.ghost.counts.followers === 30 && gt.ghost.counts.ghosts === 26, gt.ghost.counts);
    ok('찐팬 1위 = tf000(3개 글에 반응)', gt.ghost.top[0] && gt.ghost.top[0].u === 'tf000' && gt.ghost.top[0].c === 3, gt.ghost.top[0]);
    ok('반응한 tf000·tf001 은 유령 목록에 없음', !gt.ghost.ghosts.some((a) => a.u === 'tf000' || a.u === 'tf001'));
    ok('반응 없는 tf010 은 유령 목록에 있음', gt.ghost.ghosts.some((a) => a.u === 'tf010'));
  }
  ok('활동 보기 다이얼로그를 "조회/인사이트" 버튼 없이 Escape 로 닫음 (좋아요 수집에만 사용)',
    (await t.evaluate(() => !document.getElementById('actdlg'))) === true);
  await t.close();

  // ------------------------------------------------------------------ 유령 팔로워 (인스타: fetch 로 미디어 id → 좋아요/댓글 API)
  // 인스타는 일반 스캔 UI 를 거치지 않고(이 e2e 범위 밖), 완료된 스캔 결과만 바로 심어 둡니다.
  const ig = await ctx.newPage();
  await ig.goto('https://www.instagram.com/testme/');
  await ctl.evaluate(async (followers) => {
    await chrome.storage.local.set({
      'result:instagram': {
        v: 1, platform: 'instagram', me: 'testme', ownerId: '424242', scannedAt: new Date().toISOString(),
        counts: { followers: followers.length, following: 0, mutual: 0, notFollowingBack: 0, fans: followers.length },
        notFollowingBack: [], fans: followers.map((u) => ({ u, n: '' })), mutual: [],
        lostFollowers: [], unfollowedByMe: [],
        followers: followers.map((u) => ({ u, n: '' })), following: [],
        method: { followers: 'api', following: 'api' }, expected: {}, complete: { followers: true, following: true },
        notes: [], partial: false, suspect: false
      }
    });
  }, IG_FOLLOWERS);
  const gi = await ghostScan(ig, 'instagram', 'testme', 12, 'IG 유령 팔로워 찾기');
  ok('IG 유령 찾기 완료', gi.state.status === 'done', gi.state);
  if (gi.ghost) {
    ok('IG 글 3개(그리드 2장 + 릴스 1개)를 모두 읽음', gi.ghost.posts === 3, gi.ghost.posts);
    ok('IG 팔로워 10명 중 유령 5명', gi.ghost.counts.followers === 10 && gi.ghost.counts.ghosts === 5, gi.ghost.counts);
    ok('IG 찐팬 1위 = if000(2개 글에 반응)', gi.ghost.top[0] && gi.ghost.top[0].u === 'if000' && gi.ghost.top[0].c === 2, gi.ghost.top[0]);
    ok('IG 대댓글 작성자(if004)도 반응자로 집계되어 유령이 아님', !gi.ghost.ghosts.some((a) => a.u === 'if004'), gi.ghost.ghosts);
    ok('IG 반응 없는 if009 는 유령 목록에 있음', gi.ghost.ghosts.some((a) => a.u === 'if009'));
  }

  // ------------------------------------------------------------------ M4: 실패율 30% 이상이면 유령 결과를 저장하지 않음
  const ghostBefore = (await ctl.evaluate(() => chrome.storage.local.get(['ghost:instagram'])))['ghost:instagram'];
  igForceMissingMedia = new Set(['CODE1', 'CODE2']); // 글 3개 중 2개(67%) 를 "글 번호를 못 읽음"으로 흉내
  const giFail = await ghostScan(ig, 'instagram', 'testme', 12, 'IG M4 실패율 높음');
  console.log('\n[M4] ' + JSON.stringify(giFail.state.error));
  ok('M4: 실패율 30% 이상이면 오류로 끝남', giFail.state.status === 'error' && /읽지 못해/.test(giFail.state.error || ''), giFail.state);
  const ghostAfter = (await ctl.evaluate(() => chrome.storage.local.get(['ghost:instagram'])))['ghost:instagram'];
  ok('M4: 실패한 결과는 저장하지 않음(이전 결과 유지)', JSON.stringify(ghostAfter) === JSON.stringify(ghostBefore),
    { before: ghostBefore, after: ghostAfter });
  igForceMissingMedia = new Set();

  // ------------------------------------------------------------------ H3: 연속으로 차단(403) 응답을 받으면 전체 중단
  igBlocked = true;
  const giBlocked = await ghostScan(ig, 'instagram', 'testme', 12, 'IG H3 연속 실패(차단) 중단');
  console.log('\n[H3] ' + JSON.stringify(giBlocked.state.error));
  ok('H3: 연속 차단 응답이면 오류로 중단', giBlocked.state.status === 'error' &&
    /차단 가능성|읽지 못해/.test(giBlocked.state.error || ''), giBlocked.state);
  const ghostAfterBlocked = (await ctl.evaluate(() => chrome.storage.local.get(['ghost:instagram'])))['ghost:instagram'];
  ok('H3: 차단 중단 후에도 이전 결과 유지', JSON.stringify(ghostAfterBlocked) === JSON.stringify(ghostBefore),
    { before: ghostBefore, after: ghostAfterBlocked });
  igBlocked = false;

  await ig.close();

  await ctx.close();
  console.log('\n통과 ' + pass + ' · 실패 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('E2E 실패', e); process.exit(1); });
