/* ZIP 리더 단위 테스트 (python3 tools/run_tests.py 가 실행)
   전제: b64decode, TextDecoder, Blob, DecompressionStream, Response 셰임 + 전역 ZIP_B64 가 주입됨 */
(async function () {
  var fails = 0;
  function eq(name, actual, expected) {
    var ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) { fails++; console.log('FAIL ' + name + '  got=' + JSON.stringify(actual) + ' want=' + JSON.stringify(expected)); }
    else console.log('ok  ' + name);
  }

  var bytes = b64decode(ZIP_B64);
  var file = {
    name: 'meta-export.zip',
    size: bytes.length,
    arrayBuffer: function () { return Promise.resolve(bytes.buffer); },
    slice: function () { return { arrayBuffer: function () { return Promise.resolve(bytes.slice(0, 2).buffer); } }; }
  };

  var zip = await SURZip.open(file);
  var names = zip.list();
  console.log('entries: ' + names.join(' | '));
  eq('entry count', names.length, 4);
  eq('has followers', names.indexOf('followers_and_following/followers_1.json') !== -1, true);
  eq('has following', names.indexOf('followers_and_following/following.json') !== -1, true);

  var wanted = zip.match(/(follower|following|account|profile_information)/i);
  eq('match count', wanted.length, 3); // media 파일 제외

  // stored(무압축) 엔트리는 그대로 읽기
  var stored = wanted.filter(function (e) { return /followers_1\.json$/.test(e.name); })[0];
  eq('stored method', stored.method, 0);
  var storedText = await zip.readText(stored);
  eq('stored text ok', storedText.indexOf('alice') !== -1, true);

  // deflate 엔트리
  var deflated = wanted.filter(function (e) { return /following\.json$/.test(e.name); })[0];
  eq('deflated method', deflated.method, 8);
  eq('deflated size < raw', deflated.compSize < deflated.uncompSize, true);
  var deflatedText = await zip.readText(deflated);
  eq('deflated text ok', deflatedText.indexOf('carol') !== -1, true);

  // parseFiles 전체 경로 (ZIP → 파서)
  var parsed = await SURParsers.parseFiles([file]);
  eq('zip followers', parsed.followers.length, 2);
  eq('zip following', parsed.following.length, 2);
  eq('zip me', parsed.me, 'jack.ai.lab');
  eq('zip platform', parsed.platform, 'meta');

  // 크기 제한: 60MB 초과 항목은 건너뛰고 경고
  console.log(fails === 0 ? 'ALL ZIP TESTS PASSED' : fails + ' FAILURES');
})().catch(function (e) { console.log('ASYNC ERROR: ' + (e && e.message ? e.message : e)); });
