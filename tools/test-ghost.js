/* tools/test-ghost.js — 유령 팔로워 집계 함수 + 오케스트레이션 테스트 (python3 tools/run_tests.py)
   전제: chrome.* 모의(bg_env.js), background.js 가 같은 컨텍스트에 로드되어 있음(전역 함수 직접 호출). */
(async function () {
  var fails = 0;
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) { fails++; console.log('FAIL ' + name + '  got=' + JSON.stringify(actual) + ' want=' + JSON.stringify(expected)); }
    else console.log('ok  ' + name);
  }
  function truthy(name, cond, detail) {
    if (!cond) { fails++; console.log('FAIL ' + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : '')); }
    else console.log('ok  ' + name);
  }

  // ---- 1) 순수 집계 함수 (background.js 전역) --------------------------------
  var ca = cleanAccounts([
    { u: 'alice', n: 'Alice', c: 3.7 },
    { u: 'bob', n: '', c: -1 },
    { u: 'bad handle', n: 'x', c: 5 },
    { u: 'carol', c: 5000 }
  ]);
  eq('cleanAccounts: 핸들 형식 아닌 것 제거', ca.length, 3);
  var alice = ca.find(function (a) { return a.u === 'alice'; });
  eq('cleanAccounts: c 반올림(3.7→4)', alice.c, 4);
  var bob = ca.find(function (a) { return a.u === 'bob'; });
  truthy('cleanAccounts: c<=0 이면 필드 없음', bob && !('c' in bob));
  var carol = ca.find(function (a) { return a.u === 'carol'; });
  eq('cleanAccounts: c 상한 1000', carol.c, 1000);

  var codes = cleanCodes(['abc123', 'ABC_123-x', 'bad code', '', null, 'abc123', 'x'.repeat(70)]);
  eq('cleanCodes: 유효 형식 + 중복 제거', codes, ['abc123', 'ABC_123-x']);
  var manyCodes = [];
  for (var i = 0; i < 250; i++) manyCodes.push('code' + i);
  eq('cleanCodes: 200개 상한', cleanCodes(manyCodes).length, 200);

  var engaged = Object.create(null);
  mergeEngaged(engaged, [{ u: 'Alice' }, { u: 'alice' }, { u: 'bob', n: 'Bob' }]);
  eq('mergeEngaged: 같은 글 안 중복(대소문자) 제거', engaged['alice'].c, 1);
  eq('mergeEngaged: 이름 기록', engaged['bob'].n, 'Bob');
  mergeEngaged(engaged, [{ u: 'alice' }]);
  eq('mergeEngaged: 다른 글에서 누적', engaged['alice'].c, 2);
  mergeEngaged(engaged, [{ u: 'carol', c: 5 }]);
  eq('mergeEngaged: c 필드가 있으면 그 값으로 누적(인스타 집계)', engaged['carol'].c, 5);

  var followers1 = CMP.toAccountList([{ u: 'alice' }, { u: 'bob' }, { u: 'carol' }, { u: 'ME' }]);
  var eng2 = Object.create(null);
  eng2.alice = { n: 'Alice', c: 3 };
  eng2.bob = { n: '', c: 1 };
  var g = computeGhost('me', followers1, eng2);
  eq('computeGhost: 유령(반응 0회) = carol', g.ghosts.map(function (x) { return x.u; }), ['carol']);
  eq('computeGhost: 찐팬 반응 많은 순(alice>bob)', g.top.map(function (x) { return x.u; }), ['alice', 'bob']);
  truthy('computeGhost: 내 핸들은 유령·찐팬 어디에도 없음', g.ghosts.concat(g.top).every(function (x) { return x.u !== 'me'; }));
  eq('computeGhost: engagedCount', g.engagedCount, 2);

  var manyFollowers = [];
  var eng3 = Object.create(null);
  for (var j = 0; j < 15; j++) { manyFollowers.push({ u: 'f' + j }); eng3['f' + j] = { n: '', c: j + 1 }; }
  var g2 = computeGhost('me', CMP.toAccountList(manyFollowers), eng3);
  eq('computeGhost: 찐팬 TOP10 상한', g2.top.length, 10);
  eq('computeGhost: TOP10 1위 = 반응 가장 많은 사람', g2.top[0].u, 'f14');

  console.log(fails === 0 ? 'ALL GHOST PURE-FUNCTION TESTS PASSED' : fails + ' PURE-FUNCTION FAILURES');

  // ---- 2) 오케스트레이션 (chrome.* 모의, runGhost 전체 흐름) -------------------
  function collectorMsg(m) { __bgLog.onMessage(m, { tab: { id: 42 }, frameId: 0 }); }
  function tick(n) { return new Promise(function (r) { var i = 0; var f = function () { if (++i >= (n || 30)) r(); else setTimeout(f, 0); }; setTimeout(f, 0); }); }
  function lastState() { return __bgLog.states[__bgLog.states.length - 1] || {}; }
  function setStorage(obj) { return new Promise(function (r) { chrome.storage.local.set(obj, r); }); }
  function lastResponse() { return __bgLog.responses[__bgLog.responses.length - 1]; }

  // 2-1) 스캔 결과 없음 → 거절
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 10 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('스캔 결과 없음: 거절', lastResponse().ok, false);
  truthy('스캔 결과 없음: "먼저 스캔해 주세요" 안내', /먼저 스캔해 주세요/.test(lastResponse().error || ''), lastResponse());

  // 2-2) 부분 스캔 결과 → 거절(다른 문구)
  await setStorage({ 'result:threads': { me: 'jack.ai.lab', ownerId: 'owner1', partial: true, followers: [{ u: 'f1' }] } });
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 10 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('부분 스캔: 거절', lastResponse().ok, false);
  truthy('부분 스캔: "끝까지 완료되지" 안내', /끝까지 완료되지/.test(lastResponse().error || ''), lastResponse());

  // 로그인 계정 확인: assertSameLogin(1개 인자)은 핸들 문자열로, probeCounts(2개 인자, runScan 배타
  // 테스트에서 쓰임)는 확인된 로그인 객체로 응답해야 두 호출 모두 통과합니다.
  __bgLog.funcResult = function (params) {
    const args = (params && params.args) || [];
    if (args.length >= 2) return { owner: 'owner1', verified: true, followers: null, following: null };
    return 'owner1';
  };

  // 2-3) n 범위 clamp (6~30)
  var followersT = [{ u: 'f1' }, { u: 'f2' }, { u: 'f3' }, { u: 'f4' }];
  await setStorage({ 'result:threads': { me: 'jack.ai.lab', ownerId: 'owner1', partial: false, complete: { followers: true }, followers: followersT } });
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 999 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('n 상한 clamp(999→30)', lastState().ghost.postsTarget, 30);
  __bgLog.onMessage({ type: 'stop' }, __TRUSTED_SENDER__, function () {});
  await tick(20);

  // 2-4) 정상 흐름(스레드): 글 3개 → 각 글 반응자 → 집계 (설정 n=6, 실제 글은 3개뿐 → 있는 만큼만)
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 6 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('유령 찾기: 모드 ghost', lastState().mode, 'ghost');
  var runId = lastState().runId;

  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId, kind: 'ghost-list', codes: ['p1', 'p2', 'p3'] } });
  await tick(20);
  eq('글이 설정보다 적으면 있는 만큼만(postsTotal=3)', lastState().ghost.postsTotal, 3);

  collectorMsg({ from: 'sur-bridge', type: 'progress', payload: { runId: runId, kind: 'ghost-post', count: 1 } });
  await tick(5);
  truthy('글 진행 메시지("글 x/y 읽는 중")', /글 \d+\/6 읽는 중/.test(lastState().message || ''), lastState().message);

  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId, kind: 'ghost-post', accounts: [{ u: 'f1' }, { u: 'f2' }] } });
  await tick(20);
  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId, kind: 'ghost-post', accounts: [{ u: 'f1' }] } });
  await tick(20);
  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId, kind: 'ghost-post', accounts: [] } });
  await tick(20);

  eq('유령 찾기 완료', lastState().status, 'done');
  var ghostResult = __bgLog.storage['ghost:threads'];
  truthy('ghost:threads 저장됨', !!ghostResult);
  if (ghostResult) {
    eq('읽은 글 수 = 3', ghostResult.posts, 3);
    eq('팔로워 4명', ghostResult.counts.followers, 4);
    eq('유령 2명(f3,f4, 반응 0회)', ghostResult.ghosts.map(function (a) { return a.u; }).sort(), ['f3', 'f4']);
    eq('찐팬 1위 = f1(반응 2회)', ghostResult.top[0], { u: 'f1', n: '', c: 2 });
    eq('ownerId 는 직전 스캔 값을 유지', ghostResult.ownerId, 'owner1');
  }

  // 2-5) 스캔 중에는 유령 찾기 거절 (session 공유 → 상호 배타)
  __bgLog.onMessage({ type: 'start', tabId: 42, platform: 'threads', me: 'jack.ai.lab' }, __TRUSTED_SENDER__, function () {});
  await tick(20);
  eq('스캔 시작됨(배타 확인용)', lastState().status, 'running');
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 10 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('스캔 진행 중에는 유령 찾기 거절', lastResponse().ok, false);
  __bgLog.onMessage({ type: 'stop' }, __TRUSTED_SENDER__, function () {});
  await tick(20);

  // 2-6) 중단: 글 목록 받기 전에 중단하면 저장 갱신 없음
  var before = JSON.stringify(__bgLog.storage['ghost:threads']);
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 10 }, __TRUSTED_SENDER__, function () {});
  await tick(20);
  __bgLog.onMessage({ type: 'stop' }, __TRUSTED_SENDER__, function () {});
  await tick(20);
  eq('중단 상태', lastState().status, 'stopped');
  eq('중단 시 유령 결과 갱신 없음', JSON.stringify(__bgLog.storage['ghost:threads']), before);

  // 2-7) 스캔 때와 다른 계정으로 로그인돼 있으면 거절
  __bgLog.funcResult = function () { return 'someone_else'; };
  __bgLog.onMessage({ type: 'startGhost', tabId: 42, platform: 'threads', me: 'jack.ai.lab', n: 6 }, __TRUSTED_SENDER__, function (res) { __bgLog.responses.push(res); });
  await tick(20);
  eq('다른 계정 로그인 → 오류', lastState().status, 'error');
  truthy('다른 계정 안내 문구', /로그인된 계정이 다르/.test(lastState().error || ''), lastState());
  __bgLog.funcResult = function () { return 'owner1'; };

  console.log(fails === 0 ? 'ALL GHOST TESTS PASSED' : fails + ' FAILURES');
})().catch(function (e) { console.log('ASYNC ERROR: ' + (e && e.message ? e.message : e)); });
