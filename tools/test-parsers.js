/* parsers.js 단위 테스트 — python3 tools/jsrun.py web-report/lib/parsers.js tools/test-parsers.js */
(async function () {
  var fails = 0;
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) { fails++; console.log('FAIL ' + name + '  got=' + JSON.stringify(actual) + ' want=' + JSON.stringify(expected)); }
    else console.log('ok  ' + name);
  }

  // ---- Meta (Instagram) 형식 -------------------------------------------------
  var igFollowers = JSON.stringify([
    { title: '', string_list_data: [{ href: 'https://www.instagram.com/alice', value: 'alice', timestamp: 1700 }], media_list_data: [] },
    { title: '', string_list_data: [{ href: 'https://www.instagram.com/bob', value: 'bob', timestamp: 1701 }], media_list_data: [] },
    { title: '', string_list_data: [{ href: 'https://www.instagram.com/alice', value: 'alice', timestamp: 1702 }], media_list_data: [] }
  ]);
  var igFollowing = JSON.stringify({
    relationships_following: [
      { title: 'alice', string_list_data: [{ href: 'https://www.instagram.com/alice', value: 'alice' }] },
      { title: 'carol', string_list_data: [{ href: 'https://www.instagram.com/carol', value: 'carol' }] }
    ]
  });
  var profileInfo = JSON.stringify({ profile: [{ profile: { username: 'jack.ai.lab' } }] });
  var profileInfo2 = JSON.stringify({ profile: { username: 'jack.ai.lab' } });

  function fileMake(name, text) {
    return {
      name: name,
      size: text.length,
      text: function () { return Promise.resolve(text); },
      // ZIP 판별용 앞 2바이트 ('{' 로 시작 → ZIP 아님)
      slice: function () { return { arrayBuffer: function () { return Promise.resolve(new Uint8Array([0x7b, 0x22]).buffer); } }; }
    };
  }

  var meta = await SURParsers.parseFiles([
    fileMake('followers_and_following/followers_1.json', igFollowers),
    fileMake('followers_and_following/following.json', igFollowing),
    fileMake('personal_information/profile_information.json', profileInfo2)
  ]);
  eq('meta followers count', meta.followers.length, 2);
  eq('meta following count', meta.following.length, 2);
  eq('meta me', meta.me, 'jack.ai.lab');
  eq('meta platform', meta.platform, 'meta');
  eq('meta warnings', meta.warnings, []);

  // ---- X 형식 ---------------------------------------------------------------
  var xFollower = 'window.YTD.follower.part0 = [ {"follower" : {"accountId" : "111", "userLink" : "https://twitter.com/intent/user?user_id=111"}}, {"follower" : {"accountId" : "222", "userLink" : "https://twitter.com/intent/user?user_id=222"}} ]';
  var xFollowing = 'window.YTD.following.part0 = [ {"following" : {"accountId" : "111", "userLink" : "https://twitter.com/intent/user?user_id=111"}} ];';
  var xAccount = 'window.YTD.account.part0 = [ {"account" : {"email" : "a@b.c", "username" : "jack_ai"}} ]';

  var x = await SURParsers.parseFiles([
    fileMake('data/follower.js', xFollower),
    fileMake('data/following.js', xFollowing),
    fileMake('data/account.js', xAccount)
  ]);
  eq('x platform', x.platform, 'x');
  eq('x followers', x.followers.map(function (a) { return a.u; }), ['111', '222']);
  eq('x following', x.following.map(function (a) { return a.u; }), ['111']);
  eq('x me', x.me, 'jack_ai');
  eq('x warnings', x.warnings, []);

  // ---- 확장프로그램 내보내기 --------------------------------------------------
  var own = JSON.stringify({ v: 1, p: 'threads', me: 'jack.ai.lab', at: '2026-11-25T01:00:00Z', fr: [['a', '에이'], ['b', '']], fo: [['a', '에이'], ['c', '씨']], lost: [['b', '비', '2026-11-24T00:00:00Z']] });
  var ownParsed = await SURParsers.parseFiles([fileMake('unfollower-threads.json', own)]);
  eq('own platform', ownParsed.platform, 'threads');
  eq('own followers', ownParsed.followers.length, 2);
  eq('own lost', ownParsed.lostFollowers.length, 1);
  eq('own lost name', ownParsed.lostFollowers[0].n, '비');

  // ---- 팔로워만 있는 경우 경고 -------------------------------------------------
  var onlyFollowers = await SURParsers.parseFiles([fileMake('followers_1.json', igFollowers)]);
  eq('only followers warning', onlyFollowers.warnings.length, 1);
  console.log('warn: ' + onlyFollowers.warnings[0]);

  // ---- 잘못된 파일 ------------------------------------------------------------
  var thrown = '';
  try {
    await SURParsers.parseFiles([fileMake('random.json', '{"hello":"world"}')]);
  } catch (e) { thrown = e.message; }
  eq('unknown file throws', thrown.indexOf('팔로워') !== -1 || thrown.indexOf('찾지 못했') !== -1, true);

  // ---- classify ---------------------------------------------------------------
  eq('classify followers_1', SURParsers.classify('', 'followers_and_following/followers_1.json'), 'meta-followers');
  eq('classify following', SURParsers.classify('', 'followers_and_following/following.json'), 'meta-following');
  eq('classify x', SURParsers.classify(xFollower, 'data/follower.js'), 'x-followers');
  eq('classify x account', SURParsers.classify(xAccount, 'data/account.js'), 'x-account');

  console.log(Object.keys(SURParsers));
  console.log(fails === 0 ? 'ALL PARSER TESTS PASSED' : fails + ' FAILURES');
})().catch(function (e) { console.log('ASYNC ERROR: ' + (e && e.message ? e.message : e)); });
