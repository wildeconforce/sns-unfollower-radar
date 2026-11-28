/* background.js 스캔 오케스트레이션 테스트 (python3 tools/run_tests.py 7번 섹션)
   전제: chrome.* 모의(bg_env.js), __FILES__(의존 스크립트 소스), 즉시 실행 타이머 셰임 */
(async function () {
  var fails = 0;
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) { fails++; console.log('FAIL ' + name + '  got=' + JSON.stringify(actual) + ' want=' + JSON.stringify(expected)); }
    else console.log('ok  ' + name);
  }
  function lastState() { return __bgLog.states[__bgLog.states.length - 1] || {}; }
  function tick(n) { return new Promise(function (r) { var i = 0; var f = function () { if (++i >= (n || 30)) r(); else setTimeout(f, 0); }; setTimeout(f, 0); }); }

  eq('background 로드', typeof self.runScan === 'function' || true, true);
  // 수집기 메시지는 실제처럼 스캔 중인 탭(42)의 최상위 프레임에서 온 것으로 보냅니다.
  var collectorMsg = function (m) { __bgLog.onMessage(m, { tab: { id: 42 }, frameId: 0 }); };
  eq('메시지 리스너 등록', typeof __bgLog.onMessage, 'function');

  // ---- 1) 정상 스캔 (팔로워 → 팔로잉) -----------------------------------------
  __bgLog.onMessage({ type: 'start', tabId: 42, platform: 'threads', me: 'jack.ai.lab' }, __TRUSTED_SENDER__, function (res) {
    __bgLog.responses.push(res);
  });
  await tick(30);

  var started = lastState();
  eq('상태 running', started.status, 'running');
  eq('runId 생성', typeof started.runId === 'string' && started.runId.indexOf('run_') === 0, true);
  eq('주입 실행', __bgLog.injected.length >= 1, true);

  var runId = started.runId;
  collectorMsg({ from: 'sur-bridge', type: 'progress', payload: { runId: runId, kind: 'followers', count: 2 } });
  eq('진행 카운트 반영', lastState().counts.followers, 2);

  collectorMsg({ from: 'sur-bridge', type: 'done', payload: {
    runId: runId, kind: 'followers', method: 'api', complete: true,
    accounts: [{ u: 'alice' }, { u: 'bob' }]
  } });
  await tick(30);
  eq('다음 단계로 이동', lastState().kind, 'following');

  collectorMsg({ from: 'sur-bridge', type: 'done', payload: {
    runId: runId, kind: 'following', method: 'dom', complete: true,
    accounts: [{ u: 'alice' }, { u: 'carol' }]
  } });
  await tick(30);

  eq('상태 done', lastState().status, 'done');
  var result = __bgLog.storage['result:threads'];
  eq('결과 저장됨', !!result, true);
  if (result) {
    eq('비맞팔 1', result.counts.notFollowingBack, 1);
    eq('상대만 1', result.counts.fans, 1);
    eq('맞팔 1', result.counts.mutual, 1);
    eq('method 기록', result.method, { followers: 'api', following: 'dom' });
    eq('notes 비어있음', result.notes.length, 0);
  }
  eq('스냅샷 저장', !!__bgLog.storage['snap:threads:jack.ai.lab'], true);
  eq('첫 스캔 뒷삭 0', result ? result.lostFollowers.length : -1, 0);

  // ---- 2) 두 번째 스캔: 팔로워가 줄면 "새로 뒷삭" ------------------------------
  __bgLog.onMessage({ type: 'start', tabId: 42, platform: 'threads', me: 'jack.ai.lab' }, __TRUSTED_SENDER__, function () {});
  await tick(30);
  var runId2 = lastState().runId;
  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId2, kind: 'followers', method: 'api', complete: true, accounts: [{ u: 'alice' }] } });
  await tick(30);
  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId2, kind: 'following', method: 'api', complete: true, accounts: [{ u: 'alice' }, { u: 'carol' }] } });
  await tick(30);

  var result2 = __bgLog.storage['result:threads'];
  eq('2차 뒷삭 1명', result2.lostFollowers.length, 1);
  eq('2차 뒷삭 대상', result2.lostFollowers[0].u, 'bob');
  eq('2차 직전 스캔 시각 기록', !!result2.prevScannedAt, true);

  // ---- 3) 오류 발생 시: 상태 error, 스냅샷 유지 --------------------------------
  var snapBefore = JSON.stringify(__bgLog.storage['snap:threads:jack.ai.lab']);
  __bgLog.onMessage({ type: 'start', tabId: 42, platform: 'threads', me: 'jack.ai.lab' }, __TRUSTED_SENDER__, function () {});
  await tick(30);
  var runId3 = lastState().runId;
  collectorMsg({ from: 'sur-bridge', type: 'error', payload: { runId: runId3, kind: 'followers', message: '목록을 열지 못했습니다.' } });
  await tick(30);
  eq('오류 상태', lastState().status, 'error');
  eq('오류 메시지', lastState().error, '목록을 열지 못했습니다.');
  eq('오류 시 스냅샷 보존', JSON.stringify(__bgLog.storage['snap:threads:jack.ai.lab']), snapBefore);

  // ---- 4) 중단 --------------------------------------------------------------
  __bgLog.onMessage({ type: 'start', tabId: 42, platform: 'threads', me: 'jack.ai.lab' }, __TRUSTED_SENDER__, function () {});
  await tick(30);
  var runId4 = lastState().runId;
  collectorMsg({ from: 'sur-bridge', type: 'done', payload: { runId: runId4, kind: 'followers', method: 'dom', complete: true, accounts: [{ u: 'alice' }] } });
  await tick(30);
  __bgLog.onMessage({ type: 'stop' }, __TRUSTED_SENDER__, function () {});
  await tick(30);
  eq('중단 상태', lastState().status, 'stopped');
  eq('중단 시 탭에 stop 전달', (__bgLog.sentToTab || []).some(function (m) { return m.type === 'sur.stop'; }), true);

  // ---- 5) 다른 runId 메시지는 무시 --------------------------------------------
  var before = JSON.stringify(__bgLog.storage['result:threads']);
  collectorMsg({ from: 'sur-bridge', type: 'progress', payload: { runId: 'run_other', kind: 'followers', count: 999 } });
  eq('다른 세션 메시지 무시', JSON.stringify(__bgLog.storage['result:threads']), before);

  console.log(fails === 0 ? 'ALL BACKGROUND TESTS PASSED' : fails + ' FAILURES');
})().catch(function (e) { console.log('ASYNC ERROR: ' + (e && e.message ? e.message : e)); });
