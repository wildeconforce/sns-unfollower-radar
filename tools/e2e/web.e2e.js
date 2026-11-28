/*
 * 웹 리포트 E2E — 실제 Chromium 에서 web-report/ 를 그대로 띄워 검증합니다.
 * 실행: node tools/e2e/web.e2e.js      (playwright + chromium 필요)
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../../web-report');
const LZ = require('../../extension/lib/lz.js');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const BASE = 'https://report.test/unfollower-report';   // 배포와 같은 경로(끝에 슬래시 없음)

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); }
}

// 무압축(stored) 방식의 최소 ZIP 생성기
function zip(files) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const parts = [], cen = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, n, d); cen.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(cen), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cen.length / 2, 8); e.writeUInt16LE(cen.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const ig = (h) => ({ title: '', string_list_data: [{ href: 'https://www.instagram.com/' + h, value: h, timestamp: 1 }] });
const IG_ZIP = {
  'connections/followers_and_following/followers_1.json': JSON.stringify(['alice', 'bob', 'carol'].map(ig)),
  'connections/followers_and_following/following.json': JSON.stringify({ relationships_following: ['alice', 'dave'].map(ig) })
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const errors = [];
  // 실제 구글 광고·분석 스크립트는 받지 않습니다(테스트 주소에서는 오류를 냄). 태그가 붙는지만 봅니다.
  await ctx.route(/googlesyndication|googletagmanager/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await ctx.route('https://report.test/**', (route) => {
    let p = new URL(route.request().url()).pathname.replace(/^\/unfollower-report/, '');
    if (p === '' || p === '/') p = '/index.html';
    const f = path.join(ROOT, p);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: 'not found' });
    route.fulfill({ contentType: TYPES[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) });
  });
  const open = async (hash) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss(); });
    await p.goto(BASE + (hash || ''));
    await p.waitForTimeout(400);
    return p;
  };
  const text = (p, id) => p.$eval('#' + id, (e) => e.textContent.trim());
  const upload = async (files, prepare) => {
    const p = await open('');
    if (prepare) await p.evaluate(prepare);
    await p.setInputFiles('#fileInput', { name: 'instagram-export.zip', mimeType: 'application/zip', buffer: zip(files) });
    await p.waitForTimeout(700);
    const hidden = await p.$eval('#results', (e) => e.hidden);
    const out = {
      status: await text(p, 'dzStatus'), shown: !hidden,
      badge: hidden ? '' : await text(p, 'platformBadge'),
      followers: hidden ? '' : await text(p, 'numFollowers'),
      notBack: hidden ? '' : await text(p, 'numNot'),
      link: hidden ? '' : await p.$eval('#tableBody a', (a) => a.href).catch(() => '')
    };
    await p.close();
    return out;
  };

  console.log('\n[1] 배포 경로(슬래시 없는 주소)에서 정상 로드');
  let p = await open('');
  ok('스크립트·스타일 로드', await p.evaluate(() => !!(window.LZ && window.Compare && window.SURZip && window.SURParsers)));
  ok('스타일 적용', await p.evaluate(() => getComputedStyle(document.body).fontFamily.length > 0 && document.styleSheets.length > 0));
  await p.close();

  console.log('\n[2] 확장이 넘긴 #report 링크');
  const payload = { v: 1, p: 'instagram', me: 'me.account', at: '2026-11-25T00:00:00Z',
    fr: [['alice', 'A'], ['bob', 'B']], fo: [['alice', 'A'], ['dave', 'D']], lost: [['gone', 'G', '']] };
  p = await open('#report=' + LZ.compressToJSON(payload));
  ok('결과 렌더', (await text(p, 'numFollowers')) === '2' && (await text(p, 'numLost')) === '1');
  ok('렌더 후 주소창에서 결과 데이터 제거', (await p.evaluate(() => location.hash)) === '', await p.evaluate(() => location.href));
  ok('안내 문구', (await text(p, 'dzStatus')).indexOf('주소창의 결과 데이터는 지웠습니다') !== -1);
  const thirdParty = (pg) => pg.evaluate(() => document.querySelectorAll('script[src*="googlesyndication"], script[src*="googletagmanager"]').length);
  ok('확장 결과를 볼 때는 광고·분석 스크립트를 안 불러옴', (await thirdParty(p)) === 0, await thirdParty(p));
  ok('확장 결과 화면에서는 광고 자리도 숨김', await p.evaluate(() => Array.prototype.every.call(document.querySelectorAll('.ad-slot'), (s) => s.hidden)));
  await p.close();
  p = await open('');
  ok('일반 방문에는 광고·분석 스크립트를 불러옴', (await thirdParty(p)) >= 2, await thirdParty(p));
  ok('일반 방문에는 광고 자리 3곳 표시', await p.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('.ad-slot'), (s) => !s.hidden && s.querySelector('ins[data-ad-slot]')).length) === 3);
  await p.close();

  console.log('\n[3] 악성 #report 링크');
  const evil = { v: 1, p: '"><img src=x onerror=alert(1)>', me: '<script>alert(2)</script>',
    fr: [['<img src=x onerror=alert(3)>', '<svg onload=alert(4)>'], ['javascript:alert(5)', 'n']], fo: [['ok', 'n']],
    lost: [['"onmouseover="alert(6)', 'x', '']] };
  p = await open('#report=' + LZ.compressToJSON(evil));
  ok('요소 주입 없음', (await p.evaluate(() => document.querySelectorAll('#results img, #results svg, #results script').length)) === 0);
  ok('스크립트 실행·오류 없음', errors.length === 0, errors);
  await p.close();

  console.log('\n[4] 대용량 링크 (팔로워·팔로잉 각 5,000명)');
  const many = (pre, n) => Array.from({ length: n }, (_, i) => [pre + '_user.name' + i, '표시 이름 ' + i]);
  p = await open('#report=' + LZ.compressToJSON({ v: 1, p: 'instagram', me: 'big', fr: many('a', 5000), fo: many('b', 5000), lost: [] }));
  ok('5,000명 렌더', (await text(p, 'numFollowers')) === '5,000');
  await p.close();

  console.log('\n[5] Instagram 내보내기 ZIP');
  let r = await upload(IG_ZIP);
  ok('분석 성공', r.shown && r.followers === '3' && r.notBack === '1', r);
  r = await upload(Object.assign({}, IG_ZIP, { 'your_instagram_activity/threads/threads_and_replies.json': '{}' }));
  ok('threads 폴더가 있어도 Threads 로 오분류하지 않음', r.badge.indexOf('Threads') === -1 && r.link.indexOf('instagram.com/dave') !== -1, r);
  r = await upload(IG_ZIP, () => { window.SURZip.LAZY_MIN_BYTES = 0; });
  ok('구간 읽기 방식(큰 파일 경로)도 같은 결과', r.shown && r.followers === '3' && r.notBack === '1', r);
  r = await upload({
    'connections/followers_and_following/followers_1.html': '<html>alice</html>',
    'connections/followers_and_following/following.html': '<html>dave</html>'
  });
  ok('HTML 형식 ZIP 은 JSON 으로 다시 받으라고 안내', !r.shown && r.status.indexOf('JSON') !== -1, r);

  ok('전체 페이지 오류 없음', errors.length === 0, errors);
  await browser.close();
  console.log('\n통과 ' + pass + ' · 실패 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('E2E 실패', e); process.exit(1); });
