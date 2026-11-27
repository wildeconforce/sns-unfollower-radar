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
const mock = { followers: X_FOLLOWERS, following: X_FOLLOWING, stallAt: 0, stallMs: 0, profile: null };

// 남의 프로필: 헤더의 "팔로잉" 버튼 → 확인 창 → "팔로우" 버튼으로 바뀜. 아래 추천 칸에도 팔로우 버튼이 있음.
function xOtherProfile(handle) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <a data-testid="AppTabBar_Profile_Link" href="/testme">me</a>
  <div data-testid="primaryColumn">
    <div data-testid="placementTracking"><button data-testid="777-unfollow" id="hb">팔로잉</button></div>
    <div data-testid="UserCell"><button data-testid="888-follow">팔로우</button></div>
  </div>
  <script>
    window.__unfollowed = 0;
    document.getElementById('hb').onclick = function () {
      var c = document.createElement('button'); c.setAttribute('data-testid', 'confirmationSheetConfirm'); c.textContent = '언팔로우';
      c.onclick = function () {
        window.__unfollowed++;
        var b = document.getElementById('hb'); b.setAttribute('data-testid', '777-follow'); b.textContent = '팔로우'; c.remove();
      };
      document.body.appendChild(c);
    };
  </script></body></html>`;
}

function xProfile() {
  if (mock.profile === 'none') return '<html><body><main>profile</main></body></html>';
  const p = mock.profile || { followers: mock.followers.length, following: mock.following.length };
  return `<!doctype html><html><head><meta charset="utf-8"><title>X</title></head><body>
  <div data-testid="primaryColumn">
    <a href="/testme/following"><span>${p.following}</span> <span>Following</span></a>
    <a href="/testme/verified_followers"><span>${p.followers}</span> <span>Followers</span></a>
  </div>
  <script>
    // 실제 X 처럼 왼쪽 메뉴(내 프로필 링크)를 늦게 그립니다.
    setTimeout(function () { var a = document.createElement('a'); a.setAttribute('data-testid', 'AppTabBar_Profile_Link'); a.href = '/testme'; a.textContent = 'me'; document.body.appendChild(a); }, 1500);
  </script></body></html>`;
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
  <main><h1>testme</h1><div role="button" id="openFollowers">팔로워 30명</div></main>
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

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT]
  });
  await ctx.route('https://x.com/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/testme/followers') return route.fulfill({ contentType: HTML, body: xPage(mock.followers, mock.stallAt, mock.stallMs) });
    if (p === '/testme/following') return route.fulfill({ contentType: HTML, body: xPage(mock.following, 0, 0) });
    if (p === '/testme') return route.fulfill({ contentType: HTML, body: xProfile() });
    if (/^\/g\d{3}$/.test(p)) return route.fulfill({ contentType: HTML, body: xOtherProfile(p.slice(1)) });
    return route.fulfill({ contentType: HTML, body: '<html><body>x</body></html>' });
  });
  await ctx.route('https://www.threads.com/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.indexOf('/api/') === 0) return route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' });
    return route.fulfill({ contentType: HTML, body: threadsPage() });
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

  await ctx.close();
  console.log('\n통과 ' + pass + ' · 실패 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('E2E 실패', e); process.exit(1); });
