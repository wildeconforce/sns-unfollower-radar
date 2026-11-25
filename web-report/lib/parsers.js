/*!
 * lib/parsers.js — SNS 정보 다운로드(ZIP/JSON) 파서
 * -----------------------------------------------------------------------------
 * 지원 형식
 *  1) 이 도구의 확장프로그램이 내보낸 JSON ({v:1, fr:[[handle,name],...], fo:[...]})
 *  2) Meta 계정 센터 다운로드 (Instagram / Facebook)
 *       followers_and_following/followers_1.json, following.json
 *       profile_information/profile_information.json
 *  3) X(트위터) 데이터 아카이브
 *       data/follower.js, data/following.js, data/account.js
 *  4) 위 파일들을 담은 ZIP 그대로
 *
 * 모든 파싱은 브라우저 메모리에서만 수행됩니다.
 */
(function (root) {
  'use strict';

  var ZIP_ENTRY_RE = /(follower|following|account|profile_information|personal_information)/i;

  function stripJsonp(text) {
    return String(text || '')
      .replace(/^\uFEFF/, '')
      .replace(/^\s*window\.YTD\.[A-Za-z0-9_.]+\s*=\s*/, '')
      .replace(/;\s*$/, '')
      .trim();
  }

  function parseJsonLoose(text) {
    var t = stripJsonp(text);
    if (!t) return null;
    try {
      return JSON.parse(t);
    } catch (e) {
      // X 아카이브는 파일이 여러 파트로 나뉘며 끝에 세미콜론/줄바꿈이 섞이기도 함
      var start = t.indexOf('[');
      var end = t.lastIndexOf(']');
      if (start >= 0 && end > start) {
        try { return JSON.parse(t.slice(start, end + 1)); } catch (e2) { return null; }
      }
      return null;
    }
  }

  function fromMetaEntry(entry, handleKeys) {
    if (!entry) return null;
    if (typeof entry === 'string') return { u: entry, n: '' };
    if (Array.isArray(entry.string_list_data) && entry.string_list_data.length) {
      var first = entry.string_list_data[0] || {};
      var value = first.value || entry.title;
      if (!value) return null;
      return { u: String(value), n: '' };
    }
    if (handleKeys) {
      for (var i = 0; i < handleKeys.length; i++) {
        if (entry[handleKeys[i]]) return { u: String(entry[handleKeys[i]]), n: entry.name || entry.full_name || '' };
      }
    }
    if (entry.title) return { u: String(entry.title), n: '' };
    if (entry.username) return { u: String(entry.username), n: entry.name || '' };
    return null;
  }

  function isOurExport(obj) {
    return obj && typeof obj === 'object' && (obj.v === 1 || obj.v === 2) &&
      (Array.isArray(obj.fr) || Array.isArray(obj.fo) || Array.isArray(obj.followers) || Array.isArray(obj.following));
  }

  function pairsToAccounts(pairs) {
    if (!Array.isArray(pairs)) return [];
    return pairs.map(function (p) {
      if (Array.isArray(p)) return { u: String(p[0] || ''), n: String(p[1] || '') };
      if (typeof p === 'string') return { u: p, n: '' };
      return p;
    }).filter(function (a) { return a && a.u; });
  }

  /** 이 도구가 만든 JSON */
  function parseOwnExport(obj) {
    var followers = pairsToAccounts(obj.fr || obj.followers);
    var following = pairsToAccounts(obj.fo || obj.following);
    var lost = pairsToAccounts(obj.lost || obj.lostFollowers);
    return {
      platform: obj.p || obj.platform || 'threads',
      me: obj.me || '',
      scannedAt: obj.at || obj.scannedAt || '',
      followers: followers,
      following: following,
      lostFollowers: lost
    };
  }

  function classify(text, name) {
    var n = String(name || '').toLowerCase();
    if (/follower[s]?(_\d+)?\.json$/.test(n)) return 'meta-followers';
    if (/following(_\d+)?\.json$/.test(n)) return 'meta-following';
    if (/\/follower(_\d+)?\.js$/.test(n) || (/follower\.js$/.test(n))) return 'x-followers';
    if (/following(_\d+)?\.js$/.test(n)) return 'x-following';
    if (/account(_\d+)?\.js$/.test(n)) return 'x-account';
    if (/profile_information\.json$/.test(n)) return 'meta-profile';

    var head = String(text || '').slice(0, 400);
    if (/^\uFEFF?\s*window\.YTD\./.test(head)) {
      if (/\.follower\./.test(head)) return 'x-followers';
      if (/\.following\./.test(head)) return 'x-following';
      if (/\.account\./.test(head)) return 'x-account';
      return 'x-unknown';
    }
    var obj = parseJsonLoose(text);
    if (obj && obj.profile && obj.profile.username) return 'meta-profile';
    if (obj && obj.relationships_following) return 'meta-following';
    if (Array.isArray(obj) && obj.length && obj[0] && obj[0].string_list_data) return 'meta-followers';
    if (Array.isArray(obj) && obj.length && obj[0] && obj[0].account) return 'x-account';
    if (isOurExport(obj)) return 'own';
    return 'unknown';
  }

  function parseMetaFile(text) {
    var obj = parseJsonLoose(text);
    if (!obj) return [];
    var arr = Array.isArray(obj) ? obj : (obj.relationships_following || obj.relationships_followers || []);
    if (!Array.isArray(arr)) return [];
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var acc = fromMetaEntry(arr[i], ['username', 'handle']);
      if (acc && acc.u) out.push(acc);
    }
    return out;
  }

  function parseXFile(text) {
    var obj = parseJsonLoose(text);
    if (!Array.isArray(obj)) return [];
    var out = [];
    for (var i = 0; i < obj.length; i++) {
      var item = obj[i] || {};
      var rel = item.follower || item.following || item;
      var id = rel.accountId || rel.id;
      if (!id) continue;
      var link = rel.userLink || '';
      var nameFromLink = /screen_name=([A-Za-z0-9_]+)/.exec(link);
      out.push({ u: nameFromLink ? nameFromLink[1] : String(id), n: '', id: String(id) });
    }
    return out;
  }

  function parseXAccount(text) {
    var obj = parseJsonLoose(text);
    if (!Array.isArray(obj) || !obj[0]) return '';
    var acc = obj[0].account || obj[0];
    return acc.username || '';
  }

  function parseMetaProfile(text) {
    var obj = parseJsonLoose(text);
    if (!obj) return '';
    if (obj.profile && obj.profile.username) return obj.profile.username;
    if (Array.isArray(obj) && obj[0] && obj[0].profile && obj[0].profile.username) return obj[0].profile.username;
    return '';
  }

  function dedupe(list) {
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || !a.u) continue;
      var key = String(a.u).toLowerCase();
      if (seen[key]) continue;
      seen[key] = 1;
      out.push(a);
    }
    return out;
  }

  function platformFromNames(names) {
    var joined = names.join('\n').toLowerCase();
    if (/threads/.test(joined)) return 'threads';
    if (/instagram/.test(joined)) return 'instagram';
    if (/facebook/.test(joined)) return 'facebook';
    if (/\/data\//.test(joined) || /\.js$/.test(joined)) return 'x';
    return 'meta';
  }

  /**
   * 파일 목록(File 객체)을 받아 목록을 파싱합니다.
   * @param {File[]} files
   */
  async function parseFiles(files) {
    var entries = [];   // {name, text}
    var warnings = [];
    var zipNames = [];
    var ownExport = null;

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var lower = (f.name || '').toLowerCase();
      var isZip = /\.zip$/.test(lower);
      if (!isZip && f.size > 4 && /\.(json|js|txt)$/.test(lower)) {
        // 앞 2바이트가 PK 이면 ZIP 으로 취급 (확장자만 다른 경우)
        var head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
        isZip = head[0] === 0x50 && head[1] === 0x4b;
      }

      if (isZip) {
        if (!root.SURZip) throw new Error('ZIP 리더를 불러오지 못했습니다.');
        var zip = await root.SURZip.open(f);
        zipNames = zipNames.concat(zip.list());
        var wanted = zip.match(ZIP_ENTRY_RE);
        // Meta 내보내기의 기본 형식은 HTML 입니다. JSON 으로 다시 받도록 분명히 안내합니다.
        var hasJsonList = wanted.some(function (w) { return /\.(json|js)$/i.test(w.name); });
        var hasHtmlList = wanted.some(function (w) { return /(follower|following)[^\/]*\.html?$/i.test(w.name); });
        if (!hasJsonList && hasHtmlList) {
          throw new Error('HTML 형식으로 받은 파일입니다. “내 정보 다운로드”에서 형식을 JSON으로 바꿔 다시 받아 주세요.');
        }
        if (!wanted.length) {
          warnings.push('ZIP 안에서 팔로워/팔로잉 파일을 찾지 못했습니다. “내 정보 다운로드”에서 팔로워·팔로잉 항목을 포함해 다시 받아 주세요.');
        }
        // 용량이 큰 미디어 파일은 건드리지 않고, 필요한 항목만 읽습니다.
        for (var z = 0; z < wanted.length; z++) {
          if (wanted[z].uncompSize > 60 * 1024 * 1024) {
            warnings.push('너무 큰 항목은 건너뛰었습니다: ' + wanted[z].name);
            continue;
          }
          try {
            entries.push({ name: wanted[z].name, text: await zip.readText(wanted[z]) });
          } catch (err) {
            warnings.push(err.message);
          }
        }
      } else if (/\.(json|js|txt)$/.test(lower)) {
        if (f.size > 60 * 1024 * 1024) throw new Error('파일이 너무 큽니다(60MB 초과).');
        entries.push({ name: f.name, text: await f.text() });
      }
    }

    if (!entries.length) {
      throw new Error('읽을 수 있는 JSON/JS 파일을 찾지 못했습니다. ZIP 또는 followers/following JSON을 올려 주세요.');
    }

    var followers = [];
    var following = [];
    var me = '';
    var platforms = [];
    var metaFollowerFiles = 0;
    var metaFollowingFiles = 0;
    var usedNames = [];   // 실제로 목록을 꺼낸 파일들 — 플랫폼 판별은 이 이름만으로 합니다

    for (var e = 0; e < entries.length; e++) {
      var entry = entries[e];
      var kind = classify(entry.text, entry.name);
      if (kind === 'own') {
        ownExport = parseOwnExport(parseJsonLoose(entry.text));
        continue;
      }
      if (kind === 'meta-followers') {
        var gotFollowers = parseMetaFile(entry.text);
        if (gotFollowers.length) usedNames.push(entry.name);
        followers = followers.concat(gotFollowers); metaFollowerFiles++;
      }
      else if (kind === 'meta-following') {
        var gotFollowing = parseMetaFile(entry.text);
        if (gotFollowing.length) usedNames.push(entry.name);
        following = following.concat(gotFollowing); metaFollowingFiles++;
      }
      else if (kind === 'meta-profile') { me = me || parseMetaProfile(entry.text); }
      else if (kind === 'x-followers') { followers = followers.concat(parseXFile(entry.text)); platforms.push('x'); }
      else if (kind === 'x-following') { following = following.concat(parseXFile(entry.text)); platforms.push('x'); }
      else if (kind === 'x-account') { me = me || parseXAccount(entry.text); platforms.push('x'); }
    }

    if (ownExport) {
      return {
        platform: ownExport.platform,
        me: ownExport.me,
        scannedAt: ownExport.scannedAt,
        followers: dedupe(ownExport.followers),
        following: dedupe(ownExport.following),
        lostFollowers: dedupe(ownExport.lostFollowers),
        warnings: warnings,
        sources: ['확장프로그램 내보내기']
      };
    }

    if (!followers.length && !following.length) {
      throw new Error('팔로워·팔로잉 목록을 찾지 못했습니다. 파일 구성: ' + zipNames.slice(0, 8).join(', '));
    }
    if (!metaFollowerFiles && !metaFollowingFiles && platforms.indexOf('x') === -1) {
      platforms.push('meta');
    }

    // ZIP 안의 다른 폴더 이름(예: Instagram 내보내기 속 threads/)에 끌려가지 않도록
    // 목록을 실제로 읽어낸 파일 경로만 보고 판별합니다.
    var platform = platforms.indexOf('x') !== -1 ? 'x' : platformFromNames(usedNames.length ? usedNames : entries.map(function (x) { return x.name; }));

    if (followers.length && !following.length) {
      warnings.push('팔로잉 목록이 없어 “비맞팔”은 계산할 수 없습니다. following 항목을 포함해 다시 받아 주세요.');
    }
    if (following.length && !followers.length) {
      warnings.push('팔로워 목록이 없어 “뒷삭/상대만 팔로우”는 계산할 수 없습니다.');
    }

    return {
      platform: platform,
      me: me,
      scannedAt: '',
      followers: dedupe(followers),
      following: dedupe(following),
      lostFollowers: [],
      warnings: warnings,
      sources: [entries.length + '개 파일 분석']
    };
  }

  root.SURParsers = { parseFiles: parseFiles, classify: classify, parseJsonLoose: parseJsonLoose };
})(typeof self !== 'undefined' ? self : this);
