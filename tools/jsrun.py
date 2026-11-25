"""Minimal quickjs test runner used during development of sns-unfollower-radar.

Usage: python3 tools/jsrun.py <lib.js> [more-libs...] <test.js>
Evaluates the files in order in one shared global scope (quickjs has no CommonJS,
so `require(...)`/`module.exports` lines are stripped and libs attach themselves
to the global object), drains the promise job queue, then prints console output.
Exits non-zero if a script threw or if the test printed FAIL.
"""
import json
import re
import sys
import time

import quickjs

files = sys.argv[1:]
if not files:
    raise SystemExit(__doc__)

REQUIRE_RE = re.compile(r"^\s*(?:const|let|var)\s+[^=\n]+=\s*require\([^)]*\);?\s*$", re.M)
MODULE_RE = re.compile(r"^\s*if \(typeof module.*$", re.M)

PRELUDE = """
var __out = [];
var console = {
  log: function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
    __out.push(parts.join(' '));
  },
  error: function () { __out.push(Array.prototype.join.call(arguments, ' ')); },
  warn: function () { __out.push(Array.prototype.join.call(arguments, ' ')); }
};
// quickjs 에는 타이머가 없으므로 즉시 실행 큐로 대체 (테스트 전용)
var __timers = [];
var setTimeout = function (fn, ms) { __timers.push(fn); return __timers.length; };
var clearTimeout = function () {};
"""

ctx = quickjs.Context()
ctx.eval(PRELUDE)
status = 0
for path in files:
    src = open(path, encoding="utf-8").read()
    src = REQUIRE_RE.sub("", src)
    src = MODULE_RE.sub("", src)
    try:
        ctx.eval(src)
    except Exception as exc:
        print("SCRIPT ERROR in %s: %s" % (path, exc))
        status = 1
        break

# promise job queue + 타이머 큐를 비웁니다
deadline = time.time() + 20
while time.time() < deadline:
    try:
        ran_job = ctx.execute_pending_job()
    except Exception as exc:
        print("JOB ERROR:", exc)
        status = 1
        break
    pending_timers = ctx.eval("__timers.length")
    if pending_timers:
        ctx.eval("(function(){var t=__timers;__timers=[];for(var i=0;i<t.length;i++){t[i]();}})()")
        ran_job = True
    if not ran_job and not ctx.eval("__timers.length"):
        break

try:
    lines = json.loads(ctx.eval("JSON.stringify(__out)"))
    for line in lines:
        print(line)
    if any(line.startswith("FAIL") or "FAILURES" in line for line in lines):
        status = 1
except Exception as exc:
    print("OUTPUT ERROR:", exc)
    status = 1
sys.exit(status)
