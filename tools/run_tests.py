#!/usr/bin/env python3
"""sns-unfollower-radar 통합 테스트 러너.

Node.js 가 없는 환경에서:
  1) 모든 JS 구문 검사 (esprima + quickjs compile)
  2) LZ / compare / CSV / ZIP / 파서 단위 테스트 (quickjs)
  3) index.html 의 실제 id·class 로 만든 DOM 셰임 위에서 app.js 실행
     - 데모 모드, #report= 링크 수신, 파일 드롭, 탭/검색/페이지네이션/CSV
  4) HTML 구조·id 참조 검사, CSS 중괄호 검사

실행: python3 tools/run_tests.py
"""
import base64
import io
import json
import os
import re
import sys
import zipfile
import zlib
from html.parser import HTMLParser

import esprima
import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESULTS = {"pass": 0, "fail": 0, "notes": []}


def ok(name, cond, detail=""):
    if cond:
        RESULTS["pass"] += 1
        print("  ✓ %s" % name)
    else:
        RESULTS["fail"] += 1
        print("  ✗ %s %s" % (name, detail))


def section(title):
    print("\n=== %s ===" % title)


COUPANG_DISCLOSURE = (
    "이 페이지는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다."
)


# ---------------------------------------------------------------------------
# 공통 JS 준비
# ---------------------------------------------------------------------------
PRELUDE = r"""
var __out = [];
var console = {
  log: function () { __out.push(Array.prototype.map.call(arguments, String).join(' ')); },
  error: function () { __out.push(Array.prototype.map.call(arguments, String).join(' ')); },
  warn: function () { __out.push(Array.prototype.map.call(arguments, String).join(' ')); }
};
var __timers = [];
var setTimeout = function (fn) { __timers.push(fn); return __timers.length; };
var clearTimeout = function () {};
"""


def new_ctx():
    ctx = quickjs.Context()
    ctx.eval(PRELUDE)
    return ctx


def drain(ctx, rounds=4000):
    """promise job queue + 즉시 실행 타이머 큐를 비웁니다."""
    for _ in range(rounds):
        try:
            ran = ctx.execute_pending_job()
        except Exception as exc:  # noqa: BLE001
            print("   job error:", exc)
            break
        if ctx.eval("__timers.length"):
            ctx.eval("(function(){var t=__timers;__timers=[];for(var i=0;i<t.length;i++){try{t[i]()}catch(e){console.log('TIMER ERROR '+e.message)}}})()")
            ran = True
        if not ran and not ctx.eval("__timers.length"):
            return
    print("   warning: job queue did not settle")


def eval_file(ctx, rel):
    path = os.path.join(ROOT, rel)
    src = open(path, encoding="utf-8").read()
    ctx.eval(src)


def out(ctx):
    try:
        return json.loads(ctx.eval("JSON.stringify(__out)"))
    except Exception:  # noqa: BLE001
        return []


# ---------------------------------------------------------------------------
# 1) 구문 검사
# ---------------------------------------------------------------------------
JS_FILES = [
    "extension/lib/lz.js", "extension/lib/compare.js", "extension/lib/csv.js", "extension/lib/util.js",
    "extension/platforms/threads.js", "extension/platforms/instagram.js",
    "extension/platforms/x.js", "extension/platforms/facebook.js",
    "extension/content/bridge.js", "extension/content/collector.js", "extension/content/dom.js",
    "extension/background.js", "extension/popup.js", "extension/options/options.js",
    "web-report/lib/lz.js", "web-report/lib/compare.js", "web-report/lib/csv.js",
    "web-report/lib/zip.js", "web-report/lib/parsers.js", "web-report/app.js",
]


def test_syntax():
    section("1. JS 구문 검사 (node --check 대체)")
    for rel in JS_FILES:
        path = os.path.join(ROOT, rel)
        src = open(path, encoding="utf-8").read()
        errs = []
        try:
            esprima.parseScript(src)
        except Exception as exc:  # noqa: BLE001
            errs.append("esprima: %s" % exc)
        ctx = new_ctx()
        fn = ctx.eval("(function(s){try{new Function(s);return 'ok'}catch(e){return 'ERR '+e.message}})")
        res = fn(src)
        if res != "ok":
            errs.append("quickjs: %s" % res)
        ok(rel, not errs, "; ".join(errs))


# ---------------------------------------------------------------------------
# 2) 라이브러리 단위 테스트
# ---------------------------------------------------------------------------
def test_libraries():
    section("2. 라이브러리 단위 테스트")
    for libs, test, name in [
        (["extension/lib/lz.js"], "tools/test-lz.js", "LZ 압축/해제"),
        (["extension/lib/compare.js"], "tools/test-compare.js", "compare/diff"),
    ]:
        ctx = new_ctx()
        for lib in libs:
            eval_file(ctx, lib)
        eval_file(ctx, test)
        drain(ctx)
        lines = out(ctx)
        failed = [l for l in lines if l.startswith("FAIL") or "FAILURES" in l or "ASYNC ERROR" in l]
        ok(name, not failed, " / ".join(failed[:3]))
        if failed:
            for l in lines:
                print("     " + l)

    # CSV
    ctx = new_ctx()
    eval_file(ctx, "extension/lib/csv.js")
    ctx.eval("""
      var csv = CSV.buildCsv([['a', 'b,c'], ['따옴표"x', '줄\\n바꿈']]);
      var rep = CSV.reportToCsv({platform:'Threads', me:'@me', scannedAt:'2026.11.25 10:00',
        groups:[{key:'notFollowingBack', label:'비맞팔', accounts:[{u:'alice', n:'앨리스'}]}]});
    """)
    csv_text = ctx.eval("csv")
    ok("CSV 따옴표 이스케이프", '"b,c"' in csv_text and '""x' in csv_text, csv_text)
    rep_text = ctx.eval("rep")
    ok("CSV BOM 포함", rep_text.startswith("\ufeff"), repr(rep_text[:5]))
    ok("CSV 한글 라벨", "비맞팔" in rep_text and "@alice" in rep_text)


# ---------------------------------------------------------------------------
# 3) ZIP (실제 ZIP 바이트로 end-to-end)
# ---------------------------------------------------------------------------
ZIP_SHIM = r"""
function b64decode(str) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var lookup = {};
  for (var i = 0; i < chars.length; i++) lookup[chars.charAt(i)] = i;
  var clean = String(str).replace(/[^A-Za-z0-9+\/=]/g, '');
  var pad = clean.indexOf('=') >= 0 ? clean.length - clean.indexOf('=') : 0;
  var out = new Uint8Array(Math.floor(clean.length * 3 / 4) - pad);
  var p = 0, buffer = 0, bits = 0;
  for (var j = 0; j < clean.length; j++) {
    var c = clean.charAt(j);
    if (c === '=') break;
    buffer = (buffer << 6) | lookup[c];
    bits += 6;
    if (bits >= 8) { bits -= 8; out[p++] = (buffer >> bits) & 0xFF; }
  }
  return out.subarray(0, p);
}
function b64encode(bytes) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var b1 = bytes[i], b2 = bytes[i + 1], b3 = bytes[i + 2];
    var t = (b1 << 16) | ((b2 || 0) << 8) | (b3 || 0);
    out += chars.charAt((t >> 18) & 63) + chars.charAt((t >> 12) & 63);
    out += (i + 1 < bytes.length) ? chars.charAt((t >> 6) & 63) : '=';
    out += (i + 2 < bytes.length) ? chars.charAt(t & 63) : '=';
  }
  return out;
}
function utf8Decode(bytes) {
  var out = '', i = 0;
  while (i < bytes.length) {
    var b = bytes[i++];
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b < 0xE0) out += String.fromCharCode(((b & 0x1F) << 6) | (bytes[i++] & 0x3F));
    else if (b < 0xF0) out += String.fromCharCode(((b & 0x0F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F));
    else {
      var cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
      cp -= 0x10000;
      out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
    }
  }
  return out;
}
globalThis.TextDecoder = function () {};
TextDecoder.prototype.decode = function (bytes) { return utf8Decode(bytes); };
globalThis.Blob = function (parts) {
  var total = 0, i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var buf = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { buf.set(parts[i], off); off += parts[i].length; }
  this.bytes = buf;
};
Blob.prototype.stream = function () {
  var bytes = this.bytes;
  return {
    pipeThrough: function (ds) {
      if (ds.format !== 'deflate-raw') throw new Error('unexpected format ' + ds.format);
      return { bytes: b64decode(__inflateRawB64(b64encode(bytes))) };
    }
  };
};
globalThis.DecompressionStream = function (format) { this.format = format; };
globalThis.Response = function (stream) { this.bytes = stream.bytes; };
Response.prototype.arrayBuffer = function () {
  var copy = new Uint8Array(this.bytes.length);
  copy.set(this.bytes);
  return Promise.resolve(copy.buffer);
};
"""


def build_fixture_zip():
    followers = json.dumps([
        {"title": "", "string_list_data": [{"href": "https://www.instagram.com/alice", "value": "alice", "timestamp": 1700000000}]},
        {"title": "", "string_list_data": [{"href": "https://www.instagram.com/bob", "value": "bob", "timestamp": 1700000001}]},
    ])
    following = json.dumps({"relationships_following": [
        {"title": "alice", "string_list_data": [{"href": "https://www.instagram.com/alice", "value": "alice"}]},
        {"title": "carol", "string_list_data": [{"href": "https://www.instagram.com/carol", "value": "carol"}]},
    ]})
    profile = json.dumps({"profile": {"username": "jack.ai.lab"}})
    media = os.urandom(120000)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        # 무압축 항목 (ZIP_STORED)
        z.writestr(zipfile.ZipInfo("followers_and_following/followers_1.json"), followers, compress_type=zipfile.ZIP_STORED)
        z.writestr("followers_and_following/following.json", following, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("personal_information/profile_information.json", profile, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("media/photo_1.jpg", media, compress_type=zipfile.ZIP_DEFLATED)
    return buf.getvalue()


def test_zip():
    section("3. ZIP 리더 (실제 ZIP → 파서 end-to-end)")
    data = build_fixture_zip()
    ctx = new_ctx()
    ctx.add_callable("__inflateRawB64", lambda s: base64.b64encode(zlib.decompress(base64.b64decode(s), -15)).decode())
    ctx.eval(ZIP_SHIM)
    ctx.eval("var ZIP_B64 = %s;" % json.dumps(base64.b64encode(data).decode()))
    eval_file(ctx, "web-report/lib/zip.js")
    eval_file(ctx, "web-report/lib/parsers.js")
    eval_file(ctx, "tools/test-zip.js")
    drain(ctx)
    lines = out(ctx)
    failed = [l for l in lines if l.startswith("FAIL") or "FAILURES" in l or "ASYNC ERROR" in l]
    ok("ZIP/파서 통합", not failed, " / ".join(failed[:3]))
    for l in lines:
        if l.startswith("FAIL") or "entries:" in l or "ERROR" in l:
            print("     " + l)


# ---------------------------------------------------------------------------
# 4) app.js — 실제 index.html 구조 위에서
# ---------------------------------------------------------------------------
VOID = {"meta", "link", "input", "br", "hr", "img", "source", "area", "base", "col", "embed", "param", "track", "wbr"}


class TreeParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = {"tag": "root", "children": []}
        self.stack = [self.root]
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.skip += 1
        node = {
            "tag": tag,
            "id": dict(attrs).get("id", ""),
            "cls": dict(attrs).get("class", ""),
            "attrs": {k: (v if v is not None else "") for k, v in attrs if k not in ("id", "class")},
            "text": "",
            "children": [],
        }
        self.stack[-1]["children"].append(node)
        if tag not in VOID and tag not in ("script", "style"):
            self.stack.append(node)

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.skip:
            self.skip -= 1
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i]["tag"] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        if self.skip:
            return
        text = data.strip()
        if text:
            self.stack[-1]["text"] = (self.stack[-1]["text"] + " " + text).strip()[:200]


def html_tree(rel="web-report/index.html"):
    parser = TreeParser()
    parser.feed(open(os.path.join(ROOT, rel), encoding="utf-8").read())
    return parser.root


def app_ctx(hash_value=""):
    ctx = new_ctx()
    ctx.eval("var __DOM_TREE__ = %s;" % json.dumps(html_tree(), ensure_ascii=False))
    ctx.eval("var __HASH__ = %s;" % json.dumps(hash_value))
    eval_file(ctx, "tools/dom_shim.js")
    for lib in ("web-report/lib/lz.js", "web-report/lib/compare.js", "web-report/lib/csv.js",
                "web-report/lib/zip.js", "web-report/lib/parsers.js"):
        eval_file(ctx, lib)
    eval_file(ctx, "web-report/app.js")
    drain(ctx)
    return ctx


def q(ctx, expr):
    return ctx.eval(expr)


def app_ctx_with(app_src, hash_value=""):
    """app.js 소스를 바꿔치기해 설정값(iframe/off)별 렌더링을 검증할 때 사용."""
    ctx = new_ctx()
    ctx.eval("var __DOM_TREE__ = %s;" % json.dumps(html_tree(), ensure_ascii=False))
    ctx.eval("var __HASH__ = %s;" % json.dumps(hash_value))
    eval_file(ctx, "tools/dom_shim.js")
    for lib in ("web-report/lib/lz.js", "web-report/lib/compare.js", "web-report/lib/csv.js",
                "web-report/lib/zip.js", "web-report/lib/parsers.js"):
        eval_file(ctx, lib)
    ctx.eval(app_src)
    drain(ctx)
    return ctx


def test_app():
    section("4. 웹 리포트 app.js (DOM 셰임: 실제 index.html id/class)")

    # 4-1 데모 모드
    ctx = app_ctx()
    errors = [l for l in out(ctx) if "ERROR" in l.upper()]
    ok("로드 시 JS 오류 없음 (데모 전)", not errors, str(errors[:2]))
    ok("광고 미리보기 모드", q(ctx, "document.body.classList.contains('ads-preview')") is True)
    ok("결과 영역 초기 숨김", q(ctx, "document.getElementById('results').hidden") is True)

    q(ctx, "document.getElementById('demoBtn').click()")
    drain(ctx)
    ok("데모 후 결과 표시", q(ctx, "document.getElementById('results').hidden") is False)
    notback = q(ctx, "document.getElementById('numNot').textContent")
    lost = q(ctx, "document.getElementById('numLost').textContent")
    fans = q(ctx, "document.getElementById('numFans').textContent")
    ok("데모 비맞팔 > 0", int(notback.replace(",", "")) > 0, notback)
    ok("데모 새로 뒷삭 = 7", lost == "7", lost)
    ok("데모 상대만 팔로우 >= 0", int(fans.replace(",", "")) >= 0, fans)
    ok("데모 배지 표시", "데모" in q(ctx, "document.getElementById('platformBadge').textContent"))

    rows = q(ctx, "document.getElementById('tableBody').children.length")
    ok("테이블 행 렌더 (<=50)", 0 < rows <= 50, str(rows))
    ok("페이지네이션 표시", q(ctx, "document.getElementById('pager').children.length") > 0)

    # 탭 전환
    q(ctx, "document.querySelectorAll('.tab')[2].click()")
    drain(ctx)
    ok("탭 전환 active", q(ctx, "document.querySelectorAll('.tab')[2].classList.contains('active')") is True)
    ok("탭 상태 라벨", "상대만" in q(ctx, "document.getElementById('tableBody').children.length >= 0 ? (document.querySelectorAll('.tab')[2].textContent) : ''"))

    # 검색 필터
    q(ctx, "document.getElementById('search').value = 'zzzz_no_match'; document.getElementById('search').dispatch('input')")
    drain(ctx)
    ok("검색 필터(무결과)", q(ctx, "document.getElementById('tableBody').children.length") == 0)
    ok("빈 상태 문구 표시", q(ctx, "document.getElementById('emptyRow').hidden") is False)

    # 정렬/페이지 크기
    q(ctx, "document.getElementById('search').value=''; document.getElementById('search').dispatch('input')")
    drain(ctx)
    q(ctx, "document.getElementById('pageSize').value='100'; document.getElementById('pageSize').dispatch('change')")
    drain(ctx)
    ok("페이지 크기 변경", q(ctx, "document.getElementById('tableBody').children.length") <= 100)

    # CSV
    try:
        q(ctx, "document.getElementById('csvBtn').click()")
        drain(ctx)
        csv_ok = True
    except Exception as exc:  # noqa: BLE001
        csv_ok = False
        print("     csv error:", exc)
    ok("CSV 내려받기 동작", csv_ok)

    # 초기화
    q(ctx, "document.getElementById('resetBtn').click()")
    drain(ctx)
    ok("다른 파일 분석(초기화)", q(ctx, "document.getElementById('results').hidden") is True)

    # 4-2 파일 드롭 (Meta JSON)
    ctx = app_ctx()
    q(ctx, """
      var followers = JSON.stringify([{title:'', string_list_data:[{value:'alice'}]},{title:'', string_list_data:[{value:'bob'}]}]);
      var following = JSON.stringify({relationships_following:[{title:'alice', string_list_data:[{value:'alice'}]},{title:'carol', string_list_data:[{value:'carol'}]}]});
      function fakeFile(name, text) {
        return { name: name, size: text.length, text: function(){ return Promise.resolve(text); },
          slice: function(){ return { arrayBuffer: function(){ return Promise.resolve(new Uint8Array([123,34]).buffer); } }; } };
      }
      document.getElementById('dropzone').dispatch('drop', { dataTransfer: { files: [fakeFile('followers_1.json', followers), fakeFile('following.json', following)] } });
    """)
    drain(ctx)
    ok("파일 분석 후 결과 표시", q(ctx, "document.getElementById('results').hidden") is False)
    ok("파일 분석 비맞팔 = 1", q(ctx, "document.getElementById('numNot').textContent") == "1",
       q(ctx, "document.getElementById('numNot').textContent"))
    ok("파일 분석 팔로워 = 2", q(ctx, "document.getElementById('numFollowers').textContent") == "2",
       q(ctx, "document.getElementById('numFollowers').textContent"))
    ok("스냅샷 저장됨", q(ctx, "!!localStorage.getItem('sur:snapshot:v1')") is True)

    # 4-3 #report= 링크 (확장프로그램 → 웹)
    ctx = new_ctx()
    payload_js = json.dumps({"v": 1, "p": "threads", "me": "jack.ai.lab", "at": "2026-11-25T02:00:00Z",
                             "fr": [["alice", "앨리스"], ["bob", ""], ["carol", ""]],
                             "fo": [["alice", "앨리스"], ["dave", ""]],
                             "lost": [["carol", "", "2026-11-24T00:00:00Z"]]}, ensure_ascii=False)
    ctx.eval("var __DOM_TREE__ = %s;" % json.dumps(html_tree(), ensure_ascii=False))
    ctx.eval("var __HASH__ = '';")
    eval_file(ctx, "tools/dom_shim.js")
    eval_file(ctx, "web-report/lib/lz.js")
    hash_val = "#report=" + ctx.eval("LZ.compressToJSON(%s)" % payload_js)
    ctx = new_ctx()
    ctx.eval("var __DOM_TREE__ = %s;" % json.dumps(html_tree(), ensure_ascii=False))
    ctx.eval("var __HASH__ = %s;" % json.dumps(hash_val))
    eval_file(ctx, "tools/dom_shim.js")
    for lib in ("web-report/lib/lz.js", "web-report/lib/compare.js", "web-report/lib/csv.js",
                "web-report/lib/zip.js", "web-report/lib/parsers.js"):
        eval_file(ctx, lib)
    eval_file(ctx, "web-report/app.js")
    drain(ctx)
    ok("공유 링크 렌더", q(ctx, "document.getElementById('results').hidden") is False)
    ok("공유 링크 비맞팔 = 1", q(ctx, "document.getElementById('numNot').textContent") == "1",
       q(ctx, "document.getElementById('numNot').textContent"))
    ok("공유 링크 뒷삭 = 1", q(ctx, "document.getElementById('numLost').textContent") == "1")
    ok("공유 링크 상대만 = 2", q(ctx, "document.getElementById('numFans').textContent") == "2",
       q(ctx, "document.getElementById('numFans').textContent"))
    ok("공유 링크 계정명 표시", "@jack.ai.lab" in q(ctx, "document.getElementById('resultTitle').textContent"),
       q(ctx, "document.getElementById('resultTitle').textContent"))
    ok("Threads 배지", "Threads" in q(ctx, "document.getElementById('platformBadge').textContent"))
    ok("해시 안내 문구", "확장프로그램" in q(ctx, "document.getElementById('dzStatus').textContent"))


def test_coupang():
    section("9. 쿠팡파트너스 배너 슬롯 (기본 카드 · iframe · 끄기)")
    app_src = open(os.path.join(ROOT, "web-report/app.js"), encoding="utf-8").read()
    html = open(os.path.join(ROOT, "web-report/index.html"), encoding="utf-8").read()
    css = open(os.path.join(ROOT, "web-report/styles.css"), encoding="utf-8").read()
    setup = open(os.path.join(ROOT, "ADSENSE_SETUP.md"), encoding="utf-8").read()

    # 정적 검사
    ok("COUPANG_CONFIG 정의", "const COUPANG_CONFIG" in app_src)
    for key in ("enabled", "iframeUrl", "linkUrl", "title", "subtitle", "ctaText", "disclosureText"):
        ok("COUPANG_CONFIG.%s" % key, re.search(r"\b%s\s*:" % key, app_src) is not None)
    ok("대가성 문구 원문 포함", COUPANG_DISCLOSURE in app_src)
    ok("HTML 쿠팡 슬롯 2곳", html.count('class="coupang-slot') == 2, str(html.count('class="coupang-slot')))
    ok("CSS 쿠팡 카드 스타일", ".coupang-card" in css and ".coupang-disclosure" in css)
    ok("ADSENSE_SETUP 쿠팡 안내", "COUPANG_CONFIG" in setup and "iframeUrl" in setup)

    # 9-1 기본(플레이스홀더 카드)
    ctx = app_ctx()
    ok("기본: 카드 강제 렌더(2곳)", q(ctx, "document.querySelectorAll('.coupang-card').length") == 2,
       str(q(ctx, "document.querySelectorAll('.coupang-card').length")))
    ok("기본: 결과 하단 슬롯 표시", q(ctx, "document.getElementById('coupangResult').hidden") is False)
    ok("기본: 우측 사이드 슬롯 표시", q(ctx, "document.getElementById('coupangSide').hidden") is False)
    ok("기본: 슬롯이 결과 영역 안",
       str(q(ctx, "document.getElementById('coupangResult').parentNode.getAttribute('class')")).startswith("results"))
    ok("기본: iframeUrl 비어 있으면 iframe 없음", q(ctx, "document.querySelectorAll('.coupang-frame').length") == 0)
    ok("기본: 배지 문구", "쿠팡파트너스" in q(ctx, "document.querySelectorAll('.coupang-badge')[0].textContent"))
    ok("기본: 제목·부제 표시",
       bool(q(ctx, "document.querySelectorAll('.coupang-title')[0].textContent")) and
       bool(q(ctx, "document.querySelectorAll('.coupang-sub')[0].textContent")))
    ok("기본: CTA 주소(link.coupang.com)",
       str(q(ctx, "document.querySelectorAll('.coupang-cta')[0].getAttribute('href')")).startswith("https://link.coupang.com/a/"))
    ok("기본: CTA 새 창 + sponsored",
       q(ctx, "document.querySelectorAll('.coupang-cta')[0].getAttribute('target')") == "_blank" and
       "sponsored" in str(q(ctx, "document.querySelectorAll('.coupang-cta')[0].getAttribute('rel')")))
    ok("기본: 대가성 문구 2곳", q(ctx, "document.querySelectorAll('.coupang-disclosure').length") == 2)
    ok("기본: 대가성 문구 원문 일치",
       q(ctx, "document.querySelectorAll('.coupang-disclosure')[0].textContent") == COUPANG_DISCLOSURE,
       str(q(ctx, "document.querySelectorAll('.coupang-disclosure')[0].textContent")))
    ok("기본: 플레이스홀더 안내 표시", q(ctx, "document.querySelectorAll('.coupang-ph').length") == 2 and
       "COUPANG_CONFIG" in q(ctx, "document.querySelectorAll('.coupang-ph')[0].textContent"))

    # 9-2 iframeUrl 설정 → 반응형 iframe
    iframe_url = "https://ads-partners.coupang.com/widgets.html?id=1234&template=carousel&trackingCode=AF0000000"
    iframe_src = re.sub(r"iframeUrl:\s*''", "iframeUrl: '%s'" % iframe_url, app_src, count=1)
    ok("iframe 설정 치환 준비", iframe_src != app_src)
    ctx = app_ctx_with(iframe_src)
    ok("iframe 모드: iframe 2개", q(ctx, "document.querySelectorAll('.coupang-frame').length") == 2,
       str(q(ctx, "document.querySelectorAll('.coupang-frame').length")))
    got_src = str(q(ctx, "document.querySelectorAll('.coupang-frame')[0].getAttribute('src')"))
    ok("iframe 모드: src 반영", got_src == iframe_url, got_src[:70])
    ok("iframe 모드: 반응형(100% 폭)",
       q(ctx, "document.querySelectorAll('.coupang-frame')[0].getAttribute('width')") == "100%")
    ok("iframe 모드: 대가성 문구 유지", q(ctx, "document.querySelectorAll('.coupang-disclosure').length") == 2 and
       q(ctx, "document.querySelectorAll('.coupang-disclosure')[0].textContent") == COUPANG_DISCLOSURE)
    ok("iframe 모드: 미리보기 안내 없음", q(ctx, "document.querySelectorAll('.coupang-ph').length") == 0)

    # 9-3 enabled:false → 렌더 안 함
    off_src = re.sub(r"enabled:\s*true", "enabled: false", app_src, count=1)
    ctx = app_ctx_with(off_src)
    ok("끄기: 슬롯 숨김", q(ctx, "document.getElementById('coupangResult').hidden") is True and
       q(ctx, "document.getElementById('coupangSide').hidden") is True)
    ok("끄기: 카드 미렌더", q(ctx, "document.querySelectorAll('.coupang-card').length") == 0,
       str(q(ctx, "document.querySelectorAll('.coupang-card').length")))


# ---------------------------------------------------------------------------
# 5) HTML / CSS 정적 검사
# ---------------------------------------------------------------------------
def test_html_css():
    section("5. HTML/CSS 정적 검사")
    html = open(os.path.join(ROOT, "web-report/index.html"), encoding="utf-8").read()
    app = open(os.path.join(ROOT, "web-report/app.js"), encoding="utf-8").read()

    ids_in_html = set(re.findall(r'\bid="([^"]+)"', html))
    ids_in_app = set(re.findall(r"\$\('([^']+)'\)", app))
    missing = sorted(ids_in_app - ids_in_html)
    ok("app.js 가 참조하는 모든 id 존재", not missing, str(missing))

    # 태그 균형 (대략)
    for tag in ("div", "section", "main", "table", "aside", "details", "p"):
        opens = len(re.findall(r"<%s[\s>]" % tag, html))
        closes = len(re.findall(r"</%s>" % tag, html))
        ok("<%s> 태그 균형 (%d/%d)" % (tag, opens, closes), opens == closes)

    ok("lang=ko", 'lang="ko"' in html)
    ok("viewport 메타", 'name="viewport"' in html)
    ok("canonical", 'rel="canonical"' in html)
    ok("og:image", 'property="og:image"' in html)
    ok("JSON-LD 구조화 데이터", "application/ld+json" in html)
    ok("광고 슬롯 3개", html.count('class="ad-slot') == 3, str(html.count('class="ad-slot')))
    ok("애드센스 ins 3개", html.count("adsbygoogle") >= 3)
    ok("개인정보 섹션", 'id="privacy"' in html)
    ok("FAQ 섹션", 'id="faq"' in html)
    ok("사용법 섹션", 'id="how"' in html)

    css = open(os.path.join(ROOT, "web-report/styles.css"), encoding="utf-8").read()
    ok("CSS 중괄호 균형", css.count("{") == css.count("}"), "%d/%d" % (css.count("{"), css.count("}")))
    ok("반응형 미디어쿼리", css.count("@media") >= 2, str(css.count("@media")))

    # 확장프로그램 매니페스트
    manifest = json.load(open(os.path.join(ROOT, "extension/manifest.json"), encoding="utf-8"))
    ok("manifest v3", manifest.get("manifest_version") == 3)
    for key in ("background", "action", "icons", "permissions", "host_permissions"):
        ok("manifest.%s" % key, key in manifest)
    for icon in manifest["icons"].values():
        ok("아이콘 파일 %s" % icon, os.path.exists(os.path.join(ROOT, "extension", icon)))
    ok("팝업 파일", os.path.exists(os.path.join(ROOT, "extension", manifest["action"]["default_popup"])))
    ok("서비스워커 파일", os.path.exists(os.path.join(ROOT, "extension", manifest["background"]["service_worker"])))

    # 팝업 HTML 의 스크립트/스타일 참조 확인
    popup = open(os.path.join(ROOT, "extension/popup.html"), encoding="utf-8").read()
    for m in re.findall(r'src="([^"]+)"', popup) + re.findall(r'href="([^"]+)"', popup):
        if m.startswith("http"):
            continue
        ok("popup 참조 %s" % m, os.path.exists(os.path.join(ROOT, "extension", m)))


def build_popup_result():
    """팝업 저장 결과 픽스처 — 목록과 카운트가 일치하도록 생성."""
    following = [{"u": "user%03d" % i, "n": ""} for i in range(240)]
    followers = [{"u": "user%03d" % i, "n": ""} for i in range(150)]
    followers += [{"u": "fan%02d" % i, "n": ""} for i in range(60)]
    following[239]["n"] = "데이브"
    return {
        "v": 1, "platform": "threads", "me": "jack.ai.lab",
        "scannedAt": "2026-11-25T01:00:00Z", "prevScannedAt": "2026-11-20T01:00:00Z",
        "counts": {"followers": 210, "following": 240, "mutual": 150, "notFollowingBack": 90, "fans": 60},
        "notFollowingBack": [a for a in following if a["u"] not in set(x["u"] for x in followers)],
        "fans": [a for a in followers if a["u"] not in set(x["u"] for x in following)],
        "mutual": [],
        "lostFollowers": [{"u": "carol", "n": "캐롤", "lastSeen": "2026-11-20T01:00:00Z"}],
        "followers": followers,
        "following": following,
        "method": {"followers": "api", "following": "dom"},
        "complete": {"followers": True, "following": True},
        "notes": [],
    }


POPUP_RESULT = build_popup_result()


def popup_ctx(tab_url='https://www.threads.com/@jack.ai.lab', scripting_result=None, storage=None):
    ctx = new_ctx()
    ctx.eval("var __DOM_TREE__ = %s;" % json.dumps(html_tree("extension/popup.html"), ensure_ascii=False))
    ctx.eval("var __HASH__ = '';")
    store = {
        "settings": {"reportUrl": "https://wildeconforce.kr/unfollower-report/", "delayMin": 800, "delayMax": 1500},
        "result:threads": POPUP_RESULT,
        "me:threads": "jack.ai.lab",
    }
    if storage is not None:
        store = storage
    ctx.eval("var __STORAGE__ = %s;" % json.dumps(store, ensure_ascii=False))
    ctx.eval("var __TAB_URL__ = %s;" % json.dumps(tab_url))
    if scripting_result is not None:
        ctx.eval("var __SCRIPTING_RESULT__ = %s;" % json.dumps(scripting_result, ensure_ascii=False))
    eval_file(ctx, "tools/dom_shim.js")
    eval_file(ctx, "tools/popup_env.js")
    for lib in ("extension/lib/lz.js", "extension/lib/csv.js", "extension/lib/util.js"):
        eval_file(ctx, lib)
    eval_file(ctx, "extension/popup.js")
    drain(ctx)
    return ctx


def test_popup():
    section("6. 확장프로그램 팝업 (chrome.* 모의 + 실제 popup.html)")
    ctx = popup_ctx()
    ok("플랫폼 자동 감지", q(ctx, "document.getElementById('platformBadge').textContent") == "Threads",
       q(ctx, "document.getElementById('platformBadge').textContent"))
    ok("핸들 자동 인식/저장값", q(ctx, "document.getElementById('meInput').value") == "jack.ai.lab")
    ok("저장된 결과 렌더", q(ctx, "document.getElementById('results').hidden") is False)
    ok("비맞팔 카드 90", q(ctx, "document.getElementById('numNot').textContent") == "90",
       q(ctx, "document.getElementById('numNot').textContent"))
    ok("뒷삭 카드 1", q(ctx, "document.getElementById('numLost').textContent") == "1")
    ok("상대만 카드 60", q(ctx, "document.getElementById('numFans').textContent") == "60")
    ok("결과 메타 표시", "@jack.ai.lab" in q(ctx, "document.getElementById('resultMeta').textContent"),
       q(ctx, "document.getElementById('resultMeta').textContent"))
    ok("목록 행 렌더", q(ctx, "document.getElementById('list').children.length") >= 1,
       str(q(ctx, "document.getElementById('list').children.length")))
    ok("스캔 버튼 활성", q(ctx, "document.getElementById('scanBtn').disabled") is False)

    # 스캔 시작 메시지
    q(ctx, "document.getElementById('scanBtn').click()")
    drain(ctx)
    msgs = json.loads(q(ctx, "JSON.stringify(__chromeLog.messages.filter(function(m){return m.type==='start'}))"))
    ok("스캔 시작 메시지", bool(msgs), str(msgs))
    if msgs:
        m = msgs[0]
        ok("시작 메시지 tabId", m.get("tabId") == 42, str(m.get("tabId")))
        ok("시작 메시지 platform", m.get("platform") == "threads")
        ok("시작 메시지 me", m.get("me") == "jack.ai.lab")
    ok("스캔 중 버튼 잠금", q(ctx, "document.getElementById('scanBtn').disabled") is True)
    q(ctx, "document.getElementById('stopBtn').click()")
    drain(ctx)
    ok("중단 메시지", bool(json.loads(q(ctx, "JSON.stringify(__chromeLog.messages.filter(function(m){return m.type==='stop'}))"))))

    # 웹 리포트 링크 생성
    q(ctx, "document.getElementById('reportBtnTop').click()")
    drain(ctx)
    created = json.loads(q(ctx, "JSON.stringify(__chromeLog.created)"))
    ok("리포트 탭 생성", len(created) == 1, str(created))
    url = created[0]["url"] if created else ""
    ok("리포트 도메인", url.startswith("https://wildeconforce.kr/unfollower-report/#report="), url[:80])
    ok("리포트 URL 길이 < 30KB", len(url) < 30000, str(len(url)))

    # CSV
    try:
        q(ctx, "document.getElementById('csvBtn').click()")
        drain(ctx)
        ok("팝업 CSV 동작", True)
    except Exception as exc:  # noqa: BLE001
        ok("팝업 CSV 동작", False, str(exc))

    # 통합: 팝업이 만든 링크 → 웹 리포트가 같은 수치로 렌더
    if url and "#report=" in url:
        hash_part = "#" + url.split("#", 1)[1]
        web = app_ctx(hash_part)
        ok("통합: 웹에서 비맞팔 90", q(web, "document.getElementById('numNot').textContent") == "90",
           q(web, "document.getElementById('numNot').textContent"))
        ok("통합: 웹에서 뒷삭 1", q(web, "document.getElementById('numLost').textContent") == "1")
        ok("통합: 웹에서 상대만 60", q(web, "document.getElementById('numFans').textContent") == "60")
        ok("통합: 웹에서 계정 표시", "@jack.ai.lab" in q(web, "document.getElementById('resultTitle').textContent"))
        rows = q(web, "document.getElementById('tableBody').children.length")
        ok("통합: 뒷삭 목록 렌더", rows >= 1, str(rows))


def test_background():
    section("7. 서비스 워커 스캔 오케스트레이션 (chrome.* 모의)")
    ctx = new_ctx()
    # 워치독(120초) 타이머는 즉시 실행하지 않습니다
    ctx.eval("setTimeout = function (fn, ms) { if (!ms || ms <= 1000) __timers.push(fn); return 0; };")
    ctx.eval("var __FILES__ = {};")
    for rel in ("lib/util.js", "lib/compare.js"):
        src = open(os.path.join(ROOT, "extension", rel), encoding="utf-8").read()
        ctx.eval("__FILES__[%s] = %s;" % (json.dumps(rel), json.dumps(src)))
    ctx.eval("var __BG_STORAGE__ = {};")
    ctx.eval("var __TAB_URL__ = 'https://www.threads.com/@jack.ai.lab';")
    eval_file(ctx, "tools/bg_env.js")
    eval_file(ctx, "extension/background.js")
    eval_file(ctx, "tools/test-background.js")
    drain(ctx)
    lines = out(ctx)
    failed = [l for l in lines if l.startswith("FAIL") or "FAILURES" in l or "ASYNC ERROR" in l]
    ok("백그라운드 스캔 흐름", not failed, " / ".join(failed[:4]))
    for l in lines:
        if not l.startswith("ok "):
            print("     " + l)


def test_popup_detection():
    section("8. 팝업 핸들 자동 감지 (홈 화면 폴백 / 미지원 페이지)")
    ctx = popup_ctx(
        tab_url="https://www.threads.com/",
        scripting_result={"path": "/", "canonical": "", "ogUrl": "", "xProfile": "", "title": "Threads",
                          "host": "www.threads.com", "navCandidates": ["/search", "/@jack.ai.lab"]},
        storage={"settings": {"reportUrl": "https://x.test/r/"}},
    )
    ok("홈 화면에서 내비 링크로 감지", q(ctx, "document.getElementById('meInput').value") == "jack.ai.lab",
       q(ctx, "document.getElementById('meInput').value"))
    ok("감지 후 스캔 가능", q(ctx, "document.getElementById('scanBtn').disabled") is False)

    ctx = popup_ctx(tab_url="https://www.google.com/", storage={})
    ok("미지원 페이지 안내", "지원하지 않는" in q(ctx, "document.getElementById('platformHint').textContent"),
       q(ctx, "document.getElementById('platformHint').textContent"))
    ok("미지원 페이지 스캔 차단", q(ctx, "document.getElementById('scanBtn').disabled") is True)

    ctx = popup_ctx(
        tab_url="https://x.com/home",
        scripting_result={"path": "/home", "canonical": "", "ogUrl": "", "xProfile": "/jack_ai", "title": "X", "host": "x.com", "navCandidates": []},
        storage={},
    )
    ok("X 프로필 탭 링크 감지", q(ctx, "document.getElementById('meInput').value") == "jack_ai",
       q(ctx, "document.getElementById('meInput').value"))
    ok("X 배지", q(ctx, "document.getElementById('platformBadge').textContent") == "X (Twitter)")


def main():
    print("sns-unfollower-radar 테스트 시작")
    test_syntax()
    test_libraries()
    test_zip()
    test_app()
    test_coupang()
    test_popup()
    test_background()
    test_popup_detection()
    test_html_css()
    print("\n" + "=" * 60)
    print("통과 %d · 실패 %d" % (RESULTS["pass"], RESULTS["fail"]))
    return 1 if RESULTS["fail"] else 0


if __name__ == "__main__":
    sys.exit(main())
