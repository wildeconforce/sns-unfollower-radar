/*!
 * lib/zip.js — 브라우저 네이티브 ZIP 리더 (외부 라이브러리 없음)
 * -----------------------------------------------------------------------------
 * Meta/Instagram/X 의 "내 정보 다운로드" ZIP 에서 필요한 파일만 꺼냅니다.
 *  - 중앙 디렉터리(central directory)만 읽고, 이름이 맞는 엔트리만 압축 해제
 *  - 32MB 이상인 파일은 전체를 메모리에 올리지 않고 필요한 구간만 읽음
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

  /** 중앙 디렉터리 바이트열에서 엔트리 목록을 읽습니다 (p: 시작 위치) */
  function readCentral(buf, p, count) {
    var entries = [];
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
      entries.push({
        name: name,
        method: method,
        encrypted: !!(flags & 1),
        compSize: compSize,
        uncompSize: uncompSize,
        localOffset: localOffset
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /** EOCD 를 읽어 { count, cdOffset, cdSize } 를 돌려줍니다 (ZIP64 는 오류) */
  function readEOCD(buf, eocd) {
    var count = u16(buf, eocd + 10);
    var cdSize = u32(buf, eocd + 12);
    var cdOffset = u32(buf, eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) {
      throw new Error('ZIP64 형식입니다. 압축을 푼 뒤 followers/following JSON 파일만 올려 주세요.');
    }
    return { count: count, cdOffset: cdOffset, cdSize: cdSize };
  }

  /** 압축된 바이트열을 텍스트로 */
  async function decodeEntry(entry, data) {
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
  }

  var NO_EOCD = 'ZIP 형식이 아닙니다(중앙 디렉터리를 찾지 못했습니다). 압축을 풀어 JSON을 그대로 올려도 됩니다.';

  // ------------------------------------------------------------------ 메모리 전체 로드 방식
  function ZipFile(buffer) {
    this.buf = new Uint8Array(buffer);
    this.entries = [];
    this.parse();
  }

  ZipFile.prototype.parse = function () {
    var buf = this.buf;
    if (buf.length < 22) throw new Error('ZIP 파일이 너무 작습니다.');
    var eocd = findEOCD(buf);
    if (eocd < 0) throw new Error(NO_EOCD);
    var info = readEOCD(buf, eocd);
    this.entries = readCentral(buf, info.cdOffset, info.count);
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
    return decodeEntry(entry, buf.subarray(start, start + entry.compSize));
  };

  // ------------------------------------------------------------------ 구간 읽기 방식 (큰 파일)
  /**
   * 파일 전체를 메모리에 올리지 않고 File.slice() 로 필요한 구간만 읽습니다.
   * 사진·영상이 들어 있는 수백 MB~수 GB 내보내기 ZIP 에서도 목록 파일만 꺼낼 수 있습니다.
   */
  function LazyZip(file, entries) {
    this.file = file;
    this.entries = entries;
  }
  LazyZip.prototype.list = ZipFile.prototype.list;
  LazyZip.prototype.match = ZipFile.prototype.match;

  async function readRange(file, start, end) {
    return new Uint8Array(await file.slice(start, end).arrayBuffer());
  }

  LazyZip.prototype.readText = async function (entry) {
    if (entry.encrypted) throw new Error('암호가 걸린 ZIP 항목입니다: ' + entry.name);
    var lh = entry.localOffset;
    var head = await readRange(this.file, lh, lh + 30);
    if (head.length < 30 || u32(head, 0) !== LOC_SIG) throw new Error('ZIP 항목 헤더가 올바르지 않습니다: ' + entry.name);
    var start = lh + 30 + u16(head, 26) + u16(head, 28);
    return decodeEntry(entry, await readRange(this.file, start, start + entry.compSize));
  };

  async function openLazy(file) {
    var size = file.size;
    if (size < 22) throw new Error('ZIP 파일이 너무 작습니다.');
    var tailLen = Math.min(size, 65557 + 22);
    var tail = await readRange(file, size - tailLen, size);
    var eocd = findEOCD(tail);
    if (eocd < 0) throw new Error(NO_EOCD);
    var info = readEOCD(tail, eocd);
    var cd = await readRange(file, info.cdOffset, info.cdOffset + info.cdSize);
    return new LazyZip(file, readCentral(cd, 0, info.count));
  }

  async function openZip(file) {
    if (typeof file.size === 'number' && file.size >= API.LAZY_MIN_BYTES && typeof file.slice === 'function') {
      return openLazy(file);
    }
    var ab = await file.arrayBuffer();
    return new ZipFile(ab);
  }

  // 이 크기 이상이면 구간 읽기 방식으로 엽니다.
  var API = { open: openZip, ZipFile: ZipFile, LAZY_MIN_BYTES: 32 * 1024 * 1024 };
  root.SURZip = API;
})(typeof self !== 'undefined' ? self : this);
