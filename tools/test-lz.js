/* lz.js 단위 테스트 — python3 tools/jsrun.py extension/lib/lz.js tools/test-lz.js */
var cases = ["", "a", "aaaa", "hello world", "안녕하세요 뒷삭 찾기", "🎉🔥 emoji test 😀", JSON.stringify({ a: 1, b: "한글", list: ["u1", "u2", "u3"] }), "x".repeat(500)];
var ok = true;
for (var ci = 0; ci < cases.length; ci++) {
  var c = cases[ci];
  var z = LZ.compressToEncodedURIComponent(c);
  var back = LZ.decompressFromEncodedURIComponent(z);
  var pass = (back === c) || (c === "" && back === null);
  if (!pass) { ok = false; console.log("FAIL: " + c.slice(0, 30) + " -> " + JSON.stringify(back)); }
  else console.log("ok  len=" + c.length + " -> " + z.length);
}
var alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456789_.가나다라마바사아자차카타파하🎉🙂 ";
for (var i = 0; i < 500; i++) {
  var s = "";
  var L = Math.floor(Math.random() * 400);
  for (var j = 0; j < L; j++) s += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  var zz = LZ.compressToEncodedURIComponent(s);
  var bb = LZ.decompressFromEncodedURIComponent(zz);
  if (bb !== s && !(s === "" && bb === null)) { ok = false; console.log("FUZZ FAIL len=" + s.length + " got " + JSON.stringify(String(bb).slice(0, 40))); break; }
}
var payload = { list: [] };
for (var k = 0; k < 400; k++) payload.list.push("@user_name_" + k);
var zs = LZ.compressToEncodedURIComponent(JSON.stringify(payload));
console.log("uri-safe only: " + /^[A-Za-z0-9+\-$]*$/.test(zs) + " len=" + zs.length + " rawLen=" + JSON.stringify(payload).length + " encodedLen=" + encodeURIComponent(zs).length);
console.log("JSON roundtrip: " + (LZ.decompressToJSON(zs).list.length === 400));
console.log("ALL OK: " + ok);
