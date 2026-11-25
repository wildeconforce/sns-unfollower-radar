/* compare.js 단위 테스트 — python3 tools/jsrun.py extension/lib/compare.js tools/test-compare.js */
(function () {
  var fails = 0;
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) { fails++; console.log('FAIL ' + name + '  got=' + JSON.stringify(actual) + ' want=' + JSON.stringify(expected)); }
    else console.log('ok  ' + name);
  }

  // handle 정규화
  eq('norm @Jack', Compare.normalizeHandle('@Jack.AI'), 'jack.ai');
  eq('norm url', Compare.normalizeHandle('https://www.threads.com/@jack.ai.lab/'), 'jack.ai.lab');
  eq('norm x url', Compare.normalizeHandle('https://x.com/jack_ai'), 'jack_ai');

  var data = {
    followers: ['@alice', '@bob', 'carol'],
    following: ['alice', 'dave', '@carol', { u: 'Eve', n: '이브' }]
  };
  var r = Compare.compare(data);
  eq('counts', r.counts, { followers: 3, following: 4, mutual: 2, notFollowingBack: 2, fans: 1 });
  eq('notFollowingBack', r.notFollowingBack.map(function (a) { return a.u; }), ['dave', 'eve']);
  eq('fans', r.fans.map(function (a) { return a.u; }), ['bob']);
  eq('mutual', r.mutual.map(function (a) { return a.u; }), ['alice', 'carol']);

  // 중복 제거 + 이름 보존
  var dup = Compare.compare({ followers: ['x'], following: ['x', 'X', { u: 'x', n: '이름' }] });
  eq('dedupe following', dup.counts.following, 1);
  eq('dedupe followers', dup.counts.followers, 1);

  // 스냅샷 diff
  var prev = { scannedAt: '2026-11-20T10:00:00Z', followers: ['a', 'b', 'c'], following: ['a', 'z'] };
  var cur = { followers: ['a', 'c', 'd'], following: ['a', 'y'] };
  var d = Compare.diffSnapshots(prev, cur);
  eq('lost followers', d.lostFollowers.map(function (a) { return a.u; }), ['b']);
  eq('lost lastSeen', d.lostFollowers[0].lastSeen, '2026-11-20T10:00:00Z');
  eq('gained followers', d.gainedFollowers.map(function (a) { return a.u; }), ['d']);
  eq('unfollowedByMe', d.unfollowedByMe.map(function (a) { return a.u; }), ['z']);
  eq('newFollowing', d.newFollowing.map(function (a) { return a.u; }), ['y']);

  var first = Compare.diffSnapshots(null, cur);
  eq('first scan no lost', first.lostFollowers.length, 0);

  // 대용량 (성능/정확성)
  var bigF = [], bigG = [];
  for (var i = 0; i < 5000; i++) bigG.push('user' + i);
  for (var j = 0; j < 4000; j++) bigF.push('user' + j);
  var t0 = Date.now();
  var big = Compare.compare({ followers: bigF, following: bigG });
  eq('big notFollowingBack', big.counts.notFollowingBack, 1000);
  eq('big mutual', big.counts.mutual, 4000);
  console.log('big compare ms=' + (Date.now() - t0));

  console.log(fails === 0 ? 'ALL COMPARE TESTS PASSED' : fails + ' FAILURES');
})();
