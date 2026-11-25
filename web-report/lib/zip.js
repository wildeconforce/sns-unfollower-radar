/*!
 * lib/zip.js — 브라우저 네이티브 ZIP 리더 (외부 라이브러리 없음)
 * -----------------------------------------------------------------------------
 * Meta/Instagram/X 의 "내 정보 다운로드" ZIP 에서 필요한 파일만 꺼냅니다.
 *  - 중앙 디렉터리(central directory)만 읽고, 이름이 맞는 엔트리만 압축 해제
 *  - 압축 방식 0(stored) / 8(deflate) 지원 — DecompressionStream('deflate-raw')
 *  - ZIP64 / 암호화 ZIP 은 명확한 오류 메시지로 안내
 */
(function (root) {
  'use strict';

  var EOCD_SIG = 0x06054b50;
  var CEN_SIG = 0x02014b50;
  var LOC_SIG = 0x04034b50;

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function decodeName(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }

  function findEOCD(buf) {
    var max = Math.min(buf.length - 22, 65557);
    for (var i = buf.length - 22; i >= buf.length - 22 - max; i--) {
      if (i < 0) break;
      if (u32(buf, i) === EOCD_SIG) return i;
    }
    return -1;
  }

  function ZipFile(buffer) {
    this.buf = new Uint8Array(buffer);
    this.entries = [];
    this.parse();
  }

  ZipFile.prototype.parse = function () {
    var buf = this.buf;
    if (buf.length < 22) throw new Error('ZIP 파일이 너무 작습니다.');
    var eocd = findEOCD(buf);
    if (eocd < 0) throw new Error('ZIP 형식이 아닙니다(중앙 디렉터리를 찾지 못했습니다). 압축을 풀어 JSON을 그대로 올려도 됩니다.');
    var count = u16(buf, eocd + 10);
    var cdOffset = u32(buf, eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) {
      throw new Error('ZIP64 형식입니다. 압축을 푼 뒤 followers/following JSON 파일만 올려 주세요.');
    }
    var p = cdOffset;
    for (var i = 0; i < count; i++) {
      if (p + 46 > buf.length || u32(buf, p) !== CEN_SIG) break;
      var method = u16(buf, p + 10);
      var flags = u16(buf, p + 8);
      var compSize = u32(buf, p + 20);
      var uncompSize = u32(buf, p + 24);
      var nameLen = u16(buf, p + 28);
      var extraLen = u16(buf, p + 30);
      var commentLen = u16(buf, p + 32);
      var localOffset = u32(buf, p + 42);
      var name = decodeName(buf.subarray(p + 46, p + 46 + nameLen));
      this.entries.push({
        name: name,
        method: method,
        encrypted: !!(flags & 1),
        compSize: compSize,
        uncompSize: uncompSize,
        localOffset: localOffset
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
  };

  ZipFile.prototype.list = function () {
    return this.entries.map(function (e) { return e.name; });
  };

  ZipFile.prototype.match = function (regex) {
    return this.entries.filter(function (e) { return regex.test(e.name) && !/\/$/.test(e.name); });
  };

  /** 엔트리 하나를 텍스트로 반환 */
  ZipFile.prototype.readText = async function (entry) {
    var buf = this.buf;
    if (entry.encrypted) throw new Error('암호가 걸린 ZIP 항목입니다: ' + entry.name);
    var lh = entry.localOffset;
    if (u32(buf, lh) !== LOC_SIG) throw new Error('ZIP 항목 헤더가 올바르지 않습니다: ' + entry.name);
    var nameLen = u16(buf, lh + 26);
    var extraLen = u16(buf, lh + 28);
    var start = lh + 30 + nameLen + extraLen;
    var data = buf.subarray(start, start + entry.compSize);

    if (entry.method === 0) {
      return new TextDecoder('utf-8').decode(data);
    }
    if (entry.method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('이 브라우저는 ZIP 압축 해제를 지원하지 않습니다. Chrome/Edge/Safari 최신 버전을 사용해 주세요.');
      }
      var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      var ab = await new Response(stream).arrayBuffer();
      return new TextDecoder('utf-8').decode(new Uint8Array(ab));
    }
    throw new Error('지원하지 않는 압축 방식(' + entry.method + '): ' + entry.name);
  };

  async function openZip(file) {
    var ab = await file.arrayBuffer();
    return new ZipFile(ab);
  }

  root.SURZip = { open: openZip, ZipFile: ZipFile };
})(typeof self !== 'undefined' ? self : this);
