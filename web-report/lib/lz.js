/*!
 * lz.js — LZ-string 호환 압축/해제 (URI-safe, UTF-16 안전)
 * -----------------------------------------------------------------------------
 * 확장프로그램 팝업과 웹 리포트가 같은 파일을 공유합니다.
 * (extension/lib/lz.js  ==  web-report/lib/lz.js)
 *
 * 왜 LZ-string 인가:
 *  - 스캔 결과(계정 수백~수천 개)를 URL 해시 하나에 담아야 하므로
 *    서버 전송 없이 텍스트를 60~80% 압축해야 합니다.
 *  - base64보다 URI-safe 알파벳(A-Z a-z 0-9 + - $)을 써서 href 에 그대로 넣을 수 있고,
 *    URL 인코딩으로 길이가 늘어나지 않습니다.
 *  - 16비트 코드 단위를 그대로 다루므로 한글 닉네임/이모지(서로게이트 페어)도 왕복이 깨지지 않습니다.
 *
 * API
 *  LZ.compressToEncodedURIComponent(str) -> string
 *  LZ.decompressFromEncodedURIComponent(str) -> string|null
 *  LZ.compressToJSON(obj) / LZ.decompressToJSON(str) : JSON + 압축 편의 래퍼
 */
(function (root) {
  'use strict';

  var keyStrUriSafe = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
  var reverseKey = null;

  function getReverseKey() {
    if (reverseKey) return reverseKey;
    reverseKey = Object.create(null);
    for (var i = 0; i < keyStrUriSafe.length; i++) reverseKey[keyStrUriSafe.charAt(i)] = i;
    return reverseKey;
  }

  // ---------------------------------------------------------------------------
  // 압축 (6bit per char)
  // ---------------------------------------------------------------------------
  function compress(uncompressed) {
    if (uncompressed == null) return '';
    if (uncompressed === '') return '';

    var bitsPerChar = 6;
    var dictionary = Object.create(null);
    var dictionaryToCreate = Object.create(null);
    var c = '';
    var wc = '';
    var w = '';
    var enlargeIn = 2;
    var dictSize = 3;
    var numBits = 2;
    var data = [];
    var dataVal = 0;
    var dataPosition = 0;
    var i, value;

    function emitBit(bit) {
      dataVal = (dataVal << 1) | bit;
      if (dataPosition === bitsPerChar - 1) {
        dataPosition = 0;
        data.push(keyStrUriSafe.charAt(dataVal));
        dataVal = 0;
      } else {
        dataPosition++;
      }
    }

    function emitValue(v, bitCount) {
      for (var k = 0; k < bitCount; k++) {
        emitBit(v & 1);
        v = v >> 1;
      }
    }

    function emitChar(code) {
      if (code < 256) {
        emitValue(0, numBits);       // 0 = 8bit 문자
        emitValue(code, 8);
      } else {
        emitValue(1, numBits);       // 1 = 16bit 문자
        emitValue(code, 16);
      }
    }

    function shrinkEnlargeIn() {
      enlargeIn--;
      if (enlargeIn === 0) {
        enlargeIn = Math.pow(2, numBits);
        numBits++;
      }
    }

    for (var ii = 0; ii < uncompressed.length; ii++) {
      c = uncompressed.charAt(ii);
      if (!(c in dictionary)) {
        dictionary[c] = dictSize++;
        dictionaryToCreate[c] = true;
      }
      wc = w + c;
      if (wc in dictionary) {
        w = wc;
      } else {
        if (w in dictionaryToCreate) {
          emitChar(w.charCodeAt(0));
          // 문자 하나가 사전에 추가된 것과 같으므로 카운터를 한 번 더 줄입니다.
          shrinkEnlargeIn();
          delete dictionaryToCreate[w];
        } else {
          emitValue(dictionary[w], numBits);
        }
        shrinkEnlargeIn();
        dictionary[wc] = dictSize++;
        w = String(c);
      }
    }

    if (w !== '') {
      if (w in dictionaryToCreate) {
        emitChar(w.charCodeAt(0));
        shrinkEnlargeIn();
        delete dictionaryToCreate[w];
      } else {
        emitValue(dictionary[w], numBits);
      }
      shrinkEnlargeIn();
    }

    // 종료 마커 (값 2)
    emitValue(2, numBits);

    // 마지막 바이트 flush
    while (true) {
      dataVal = dataVal << 1;
      if (dataPosition === bitsPerChar - 1) {
        data.push(keyStrUriSafe.charAt(dataVal));
        break;
      }
      dataPosition++;
    }
    return data.join('');
  }

  // ---------------------------------------------------------------------------
  // 해제
  // ---------------------------------------------------------------------------
  function decompress(compressed) {
    if (compressed == null) return '';
    if (compressed === '') return null;

    var rev = getReverseKey();
    var resetValue = 32; // 6bit 알파벳 → 2^5 자리
    var length = compressed.length;
    var index = 1;
    var val = rev[compressed.charAt(0)];
    if (val === undefined) return null;
    var position = resetValue;

    var dictionary = [];
    var enlargeIn = 4;
    var dictSize = 4;
    var numBits = 3;
    var entry = '';
    var result = [];
    var w, bits, resb, maxpower, power, c, i;

    for (i = 0; i < 3; i++) dictionary[i] = i;

    function readBits(count) {
      var out = 0;
      maxpower = Math.pow(2, count);
      power = 1;
      while (power !== maxpower) {
        resb = val & position;
        position >>= 1;
        if (position === 0) {
          position = resetValue;
          val = rev[compressed.charAt(index++)];
          if (val === undefined) val = 0;
        }
        if (resb > 0) out |= power;
        power <<= 1;
      }
      return out;
    }

    bits = readBits(2);
    if (bits === 0) {
      c = String.fromCharCode(readBits(8));
    } else if (bits === 1) {
      c = String.fromCharCode(readBits(16));
    } else {
      return '';
    }
    dictionary[3] = c;
    w = c;
    result.push(c);

    while (true) {
      if (index > length + 1) return result.join('');  // 데이터가 잘린 경우

      bits = readBits(numBits);

      if (bits === 0) {
        dictionary[dictSize++] = String.fromCharCode(readBits(8));
        bits = dictSize - 1;
        enlargeIn--;
      } else if (bits === 1) {
        dictionary[dictSize++] = String.fromCharCode(readBits(16));
        bits = dictSize - 1;
        enlargeIn--;
      } else if (bits === 2) {
        return result.join('');
      }

      if (enlargeIn === 0) {
        enlargeIn = Math.pow(2, numBits);
        numBits++;
      }

      if (dictionary[bits] !== undefined) {
        entry = dictionary[bits];
      } else if (bits === dictSize) {
        entry = w + w.charAt(0);
      } else {
        return null;
      }
      result.push(entry);

      dictionary[dictSize++] = w + entry.charAt(0);
      enlargeIn--;
      w = entry;

      if (enlargeIn === 0) {
        enlargeIn = Math.pow(2, numBits);
        numBits++;
      }
    }
  }

  function compressToJSON(obj) {
    return compress(JSON.stringify(obj));
  }

  function decompressToJSON(str) {
    var raw = decompress(String(str || '').replace(/ /g, '+'));
    if (!raw) return null;
    return JSON.parse(raw);
  }

  var LZ = {
    compress: compress,
    decompress: decompress,
    compressToEncodedURIComponent: compress,
    decompressFromEncodedURIComponent: function (s) { return decompress(String(s || '').replace(/ /g, '+')); },
    compressToJSON: compressToJSON,
    decompressToJSON: decompressToJSON
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = LZ;
  root.LZ = LZ;
})(typeof self !== 'undefined' ? self : this);
