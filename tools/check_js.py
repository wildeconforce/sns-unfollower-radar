"""JS 구문 검사기 — node 가 없는 환경에서 `node --check` 대체.

1) esprima 로 ES 파싱 (표준 파서)
2) quickjs 로 Function 컴파일 (실제 JS 엔진)
두 검사를 모두 통과해야 OK.

사용: python3 tools/check_js.py <file.js> [...]
"""
import json
import sys

import esprima
import quickjs

COMPILE_JS = """
(function (src) {
  try { new Function(src); return JSON.stringify({ ok: true }); }
  catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message || e) }); }
})
"""


def check(path):
    src = open(path, encoding="utf-8").read()
    errs = []

    # 1) esprima
    try:
        esprima.parseScript(src, {"tolerant": False, "loc": False})
    except Exception as exc:  # esprima.Error
        errs.append("esprima: %s" % exc)

    # 2) quickjs compile
    ctx = quickjs.Context()
    fn = ctx.eval(COMPILE_JS)
    res = json.loads(fn(src))
    if not res.get("ok"):
        errs.append("quickjs: %s" % res.get("error"))

    if errs:
        return False, errs
    return True, []


def main():
    files = sys.argv[1:]
    if not files:
        print(__doc__)
        return 2
    failed = 0
    for path in files:
        ok, errs = check(path)
        if ok:
            print("OK   %s" % path)
        else:
            failed += 1
            print("FAIL %s" % path)
            for e in errs:
                print("     " + e)
    print("\n%d/%d passed" % (len(files) - failed, len(files)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
