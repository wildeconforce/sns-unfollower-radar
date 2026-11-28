/* ==========================================================================
   뒷삭 레이더 — 웹 리포트 앱 로직 (빌드 없는 바닐라 JS)
   ========================================================================== */

/* --------------------------------------------------------------------------
   [1] Google AdSense 설정 — 이 두 곳만 바꾸면 됩니다.
   --------------------------------------------------------------------------
   1) ADS_CONFIG.client  : 애드센스 승인 후 발급되는 게시자 ID (ca-pub-로 시작)
   2) ADS_CONFIG.slots   : 광고 단위 ID 3개 (상단 / 인피드 / 사이드)
   ※ 값이 'YOUR_...' 그대로이면 광고를 로드하지 않고 점선 미리보기 박스가 보입니다.
     자세한 절차는 ADSENSE_SETUP.md 참고.
   -------------------------------------------------------------------------- */
const ADS_CONFIG = {
  client: 'ca-pub-1141066737443335',      // wildeconforce.com 게시자 ID (자동 광고는 index.html 에서 로드)
  slots: {
    top: '8149065590',                    // 상단 반응형 배너
    infeed: '1755368436',                 // 결과 중간 인피드 (레이아웃 키는 index.html)
    side: '2932718733'                    // 우측(PC) / 하단(모바일) 반응형
  }
};

/* --------------------------------------------------------------------------
   [2] 쿠팡파트너스(Coupang Partners) 배너 설정 — 아래 세 줄만 바꾸면 됩니다.
   --------------------------------------------------------------------------
   1) linkUrl   : 파트너스 대시보드 '링크 생성'의 짧은 주소 (https://link.coupang.com/a/...)
   2) iframeUrl : 파트너스 '다이나믹 배너' 주소 (https://ads-partners.coupang.com/widgets.html?...)
                  → 값이 있으면 카드 안에 iframe 배너가 뜨고, 비어 있으면 추천 카드만 뜹니다.
   3) title/subtitle/ctaText : 노출할 상품 묶음에 맞게 수정 (enabled:false 면 두 위치 모두 숨김)
   ※ disclosureText(대가성 문구)는 쿠팡파트너스 활동 시 필수 표기입니다. 지우지 마세요.
   -------------------------------------------------------------------------- */
const COUPANG_CONFIG = {
  enabled: true,
  iframeUrl: '',                                           // ← 다이나믹 배너 주소 (없으면 빈 문자열)
  linkUrl: 'https://link.coupang.com/a/YOUR_PARTNERS_ID',  // ← 내 파트너스 짧은 링크
  /* 주소가 아직 플레이스홀더이거나 https가 아니면 방문자에게 카드를 노출하지 않습니다.
     레이아웃 확인은 주소 뒤에 ?coupang=preview (또는 #coupang-preview) 로 합니다. */
  title: 'SNS 운영 장비, 이 조합이면 끝납니다',
  subtitle: '촬영용 삼각대·링라이트·마이크·휴대폰 거치대를 실제로 쓰는 것만 모았습니다.',
  ctaText: '쿠팡에서 보기',
  disclosureText: '이 페이지는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.'
};

/* --------------------------------------------------------------------------
   1,000원 응원 버튼 (딱 1,000원 고정)
   - url: 카카오페이 QR 송금 링크(금액 1,000원으로 만든 QR). 비어 있으면 버튼을 숨깁니다.
     (토스 아이디는 2026-08 종료. toss.me 형식이 오면 끝에 /1000 을 붙입니다)
   - qrImage: 같은 링크로 만든 QR 그림(프로필 사진·이름 없음). PC 에서는 폰으로 찍어 보냅니다.
   -------------------------------------------------------------------------- */
/* --------------------------------------------------------------------------
   크롬 웹스토어 설치 링크 — 심사 통과(공개) 뒤에 url 을 채웁니다. 비어 있으면 기존 안내 링크 그대로.
   항목 ID: bpkelhmppbgoiknelbikejafdjilfkag
   -------------------------------------------------------------------------- */
const STORE_CONFIG = {
  url: ''           // ← 공개 후: 'https://chromewebstore.google.com/detail/bpkelhmppbgoiknelbikejafdjilfkag'
};

const SUPPORT_CONFIG = {
  url: 'https://qr.kakaopay.com/2810060111640922510052211f405900',
  qrImage: '/unfollower-report/support-qr.png',
  amount: 1000
};

(function () {
  'use strict';

  const CMP = window.Compare;
  const LZ = window.LZ;
  const CSVLib = window.CSV;

  const SNAPSHOT_KEY = 'sur:snapshot:v1';
  const PLATFORM_LABEL = {
    threads: 'Threads',
    instagram: 'Instagram',
    facebook: 'Facebook',
    meta: 'Meta (Instagram/Facebook)',
    x: 'X (Twitter)',
    demo: '데모'
  };

  const state = {
    report: null,
    tab: 'lostFollowers',
    query: '',
    sort: 'handle',
    pageSize: 50,
    page: 1,
    demo: false,
    source: '',
    warnings: []
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    dropzone: $('dropzone'),
    fileInput: $('fileInput'),
    pickFile: $('pickFile'),
    demoBtn: $('demoBtn'),
    dzStatus: $('dzStatus'),
    results: $('results'),
    platformBadge: $('platformBadge'),
    resultTitle: $('resultTitle'),
    resultMeta: $('resultMeta'),
    numNot: $('numNot'),
    numLost: $('numLost'),
    numFans: $('numFans'),
    numMutual: $('numMutual'),
    numFollowers: $('numFollowers'),
    numFollowing: $('numFollowing'),
    methodNote: $('methodNote'),
    tabLost: $('tabLost'),
    tabNot: $('tabNot'),
    tabFans: $('tabFans'),
    tabMutual: $('tabMutual'),
    search: $('search'),
    sort: $('sort'),
    pageSize: $('pageSize'),
    tableBody: $('tableBody'),
    emptyRow: $('emptyRow'),
    pager: $('pager'),
    csvBtn: $('csvBtn'),
    resetBtn: $('resetBtn')
  };

  /* ---------------------------------------------------------------- utils */
  const nf = new Intl.NumberFormat('ko-KR');

  function setStatus(message, kind) {
    el.dzStatus.textContent = message || '';
    el.dzStatus.className = 'dz-status' + (kind ? ' ' + kind : '');
  }

  function profileUrl(platform, handle) {
    const h = String(handle || '');
    if (/^\d+$/.test(h)) return 'https://x.com/i/user/' + h;
    switch (platform) {
      case 'threads': return 'https://www.threads.com/@' + h;
      case 'instagram': return 'https://www.instagram.com/' + h + '/';
      case 'x': return 'https://x.com/' + h;
      case 'facebook': return 'https://www.facebook.com/' + h;
      case 'meta': return 'https://www.instagram.com/' + h + '/';
      default: return '#';
    }
  }

  function displayHandle(handle) {
    return /^\d+$/.test(String(handle || '')) ? 'ID ' + handle : '@' + handle;
  }

  function dateLabel(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' +
      String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' +
      String(d.getMinutes()).padStart(2, '0');
  }

  function agoLabel(iso) {
    const t = new Date(iso).getTime();
    if (!t) return '';
    const diff = Date.now() - t;
    const day = Math.floor(diff / 86400000);
    if (day >= 1) return day + '일 전';
    const hour = Math.floor(diff / 3600000);
    if (hour >= 1) return hour + '시간 전';
    return Math.max(1, Math.floor(diff / 60000)) + '분 전';
  }

  /* ---------------------------------------------------------------- ads */
  function hasAdConfig() {
    return ADS_CONFIG.client && !/X{4,}/.test(ADS_CONFIG.client) &&
      Object.values(ADS_CONFIG.slots).every((s) => s && !/^YOUR_/.test(s));
  }

  function initAds() {
    const slots = document.querySelectorAll('.ad-slot');
    if (!hasAdConfig() || window.__SUR_NO_THIRD_PARTY__) {
      // 수동 광고 단위가 없으면 자리를 숨깁니다(자동 광고는 index.html 의 스크립트가 맡음).
      // 배치 확인은 주소 뒤에 ?ads=preview 를 붙여서 합니다.
      const preview = /(?:\?|&)ads=preview\b/.test(location.search);
      if (preview) document.body.classList.add('ads-preview');
      slots.forEach((slot) => {
        const ins = slot.querySelector('ins.adsbygoogle');
        if (ins) ins.remove();
        if (!preview) {
          slot.hidden = true;
          const wrap = slot.parentElement;
          if (wrap && (wrap.classList.contains('ad-top') || wrap.classList.contains('ad-infeed'))) wrap.hidden = true;
        }
      });
      return;
    }
    slots.forEach((slot) => {
      const key = slot.getAttribute('data-slot');
      const ins = slot.querySelector('ins.adsbygoogle');
      if (!ins || !ADS_CONFIG.slots[key]) return;
      ins.setAttribute('data-ad-client', ADS_CONFIG.client);
      ins.setAttribute('data-ad-slot', ADS_CONFIG.slots[key]);
    });
    const loaded = document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
    const push = () => document.querySelectorAll('ins.adsbygoogle').forEach(() => {
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* noop */ }
    });
    if (loaded) { push(); return; }
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(ADS_CONFIG.client);
    document.head.appendChild(script);
    script.addEventListener('load', push);
  }

  /* ---------------------------------------------------------------- coupang */
  /** https 주소만 허용 (javascript:, http:, 상대경로, 개행/공백 혼입 차단) */
  function safeHttpsUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (/[\s"'<>\\`]/.test(raw)) return '';
    if (!/^https:\/\/[^\/]+/i.test(raw)) return '';
    return raw;
  }

  function coupangLinkIsPlaceholder() {
    const link = String(COUPANG_CONFIG.linkUrl || '');
    return !link || /YOUR_PARTNERS_ID/i.test(link) || !safeHttpsUrl(link);
  }

  function coupangPreviewMode() {
    return /(?:\?|&)coupang=preview\b/.test(location.search) || /coupang-preview/.test(location.hash || '');
  }

  /** 방문자에게 노출해도 되는 상태인지 (https 주소 + 플레이스홀더 아님) */
  function coupangIsLive() {
    if (!COUPANG_CONFIG.enabled) return false;
    if (safeHttpsUrl(COUPANG_CONFIG.iframeUrl)) return true;
    return !coupangLinkIsPlaceholder();
  }

  function coupangNode(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function buildCoupangCard() {
    const card = coupangNode('div', 'coupang-card');

    card.appendChild(coupangNode('span', 'coupang-badge', '쿠팡파트너스'));
    card.appendChild(coupangNode('h3', 'coupang-title', COUPANG_CONFIG.title || 'SNS 운영 추천 장비'));
    if (COUPANG_CONFIG.subtitle) {
      card.appendChild(coupangNode('p', 'coupang-sub', COUPANG_CONFIG.subtitle));
    }

    const iframeUrl = safeHttpsUrl(COUPANG_CONFIG.iframeUrl);
    if (iframeUrl) {
      // 다이나믹 배너: 반응형 iframe
      const frame = coupangNode('iframe', 'coupang-frame');
      frame.setAttribute('src', iframeUrl);
      frame.setAttribute('width', '100%');
      frame.setAttribute('height', '200');
      frame.setAttribute('frameborder', '0');
      frame.setAttribute('scrolling', 'no');
      frame.setAttribute('loading', 'lazy');
      frame.setAttribute('allowtransparency', 'true');
      frame.setAttribute('title', '쿠팡파트너스 추천 상품 배너');
      card.appendChild(frame);
    } else if (coupangLinkIsPlaceholder()) {
      // 미리보기 모드에서만: 주소가 아직 'YOUR_PARTNERS_ID' 일 때의 자리 표시
      card.appendChild(coupangNode('p', 'coupang-ph',
        '배너 미리보기 — app.js의 COUPANG_CONFIG.linkUrl(짧은 링크) 또는 iframeUrl(다이나믹 배너)에 파트너스 주소를 넣으면 실제 광고로 바뀝니다.'));
    }

    const cta = coupangNode('a', 'coupang-cta', COUPANG_CONFIG.ctaText || '쿠팡에서 보기');
    cta.setAttribute('href', safeHttpsUrl(COUPANG_CONFIG.linkUrl) || 'https://link.coupang.com/');
    cta.setAttribute('target', '_blank');
    cta.setAttribute('rel', 'sponsored noopener noreferrer');
    card.appendChild(cta);

    // 필수 대가성 문구 — iframe/카드 어느 쪽이든 항상 표시
    card.appendChild(coupangNode('p', 'coupang-disclosure', COUPANG_CONFIG.disclosureText));

    return card;
  }

  function renderCoupang() {
    const slots = document.querySelectorAll('.coupang-slot');
    if (!slots.length) return;
    // L5: 확장이 넘긴 결과(#report=)를 보는 중이면 광고를 아예 불러오지 않습니다(방침과 일치시킴).
    // 꺼져 있거나, 살아 있는 파트너스 주소가 없으면(플레이스홀더/비https) 카드를 노출하지 않습니다.
    if (window.__SUR_NO_THIRD_PARTY__ || !COUPANG_CONFIG.enabled || (!coupangIsLive() && !coupangPreviewMode())) {
      slots.forEach((slot) => { slot.innerHTML = ''; slot.hidden = true; });
      return;
    }
    slots.forEach((slot) => {
      slot.hidden = false;
      slot.innerHTML = '';
      slot.appendChild(buildCoupangCard());
    });
  }

  /* ---------------------------------------------------------------- snapshot */
  function loadSnapshot() {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function saveSnapshot(platform, me, followers, following, scannedAt) {
    try {
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
        platform: platform, me: me || '', scannedAt: scannedAt || new Date().toISOString(),
        followers: followers, following: following
      }));
    } catch (e) { /* 저장 공간 부족 등은 무시 */ }
  }

  /* ---------------------------------------------------------------- analyze */
  /** 같은 계정의 스냅샷인지 — 핸들이 양쪽 다 확인되어 같을 때만 true */
  function sameHandle(a, b) {
    const x = String(a || '').replace(/^@+/, '').toLowerCase();
    const y = String(b || '').replace(/^@+/, '').toLowerCase();
    return !!x && !!y && x === y;
  }

  function normalizeAccounts(list) {
    if (!Array.isArray(list)) return [];
    return list.map((a) => {
      if (Array.isArray(a)) return { u: String(a[0] || '').replace(/^@/, ''), n: String(a[1] || '') };
      if (typeof a === 'string') return { u: a.replace(/^@/, ''), n: '' };
      return { u: String(a.u || a.username || a.handle || '').replace(/^@/, ''), n: a.n || a.name || '' };
    }).filter((a) => a.u);
  }

  /**
   * @param {{platform, me, followers, following, lostFollowers?, scannedAt?, demo?, source?, warnings?}} input
   */
  function analyze(input) {
    const followers = normalizeAccounts(input.followers);
    const following = normalizeAccounts(input.following);
    const scannedAt = input.scannedAt || new Date().toISOString();
    const useSnapshot = input.useSnapshot !== false;
    const prev = useSnapshot ? loadSnapshot() : null;
    const platform = input.platform || 'threads';

    const cmp = CMP.compare({ followers, following });

    // 1) 확장프로그램이 계산해 넘긴 뒷삭 목록이 있으면 그것을 우선 사용
    let lost = normalizeAccounts(input.lostFollowers);
    let prevLabel = '';

    // 2) 없으면 브라우저에 저장된 직전 스냅샷과 비교
    let snapshotNote = '';
    if (!lost.length && useSnapshot && prev && Array.isArray(prev.followers)) {
      // 플랫폼이 같고 계정 핸들도 확인되어 일치할 때만 같은 대상의 비교로 봅니다.
      // (다른 계정 파일을 분석했거나 핸들을 알 수 없을 때 엉뚜한 "새로 뒷삭"을 막기 위함)
      const samePlatform = !prev.platform || prev.platform === platform;
      const sameTarget = samePlatform && sameHandle(prev.me, input.me);
      if (sameTarget) {
        const diff = CMP.diffSnapshots(
          { followers: prev.followers, following: prev.following, scannedAt: prev.scannedAt },
          { followers, following, scannedAt }
        );
        lost = diff.lostFollowers;
        prevLabel = prev.scannedAt || '';
      } else if (samePlatform) {
        snapshotNote = '직전 스냅샷과 계정이 같다는 것을 확인하지 못해 “새로 뒷삭”은 비교하지 않았습니다.';
      }
    }

    const warnings = (input.warnings || []).slice();
    if (snapshotNote) warnings.push(snapshotNote);

    state.report = {
      platform: platform,
      me: input.me || '',
      scannedAt: scannedAt,
      followers: followers,
      following: following,
      lostFollowers: lost,
      counts: cmp.counts,
      groups: {
        lostFollowers: lost,
        notFollowingBack: cmp.notFollowingBack,
        fans: cmp.fans,
        mutual: cmp.mutual
      },
      demo: !!input.demo,
      source: input.source || '',
      warnings: warnings
    };
    state.tab = platform === 'demo' || input.demo ? 'notFollowingBack' : (lost.length ? 'lostFollowers' : 'notFollowingBack');
    state.page = 1;
    state.query = '';
    el.search.value = '';
    if (prevLabel) state.report.prevScannedAt = prevLabel;

    if (!input.demo && useSnapshot && followers.length && following.length) {
      saveSnapshot(platform, input.me, followers, following, scannedAt);
    }
    render();
  }

  /* ---------------------------------------------------------------- render */
  function render() {
    const r = state.report;
    if (!r) return;
    el.results.hidden = false;

    const platformKey = r.demo ? 'demo' : r.platform;
    el.platformBadge.className = 'badge ' + platformKey;
    el.platformBadge.textContent = PLATFORM_LABEL[platformKey] || platformKey;

    el.resultTitle.textContent = r.me ? '@' + r.me + ' 관계 분석' : '관계 분석 결과';
    const parts = [];
    if (r.scannedAt) parts.push('분석 ' + dateLabel(r.scannedAt));
    if (r.prevScannedAt) parts.push('직전 스냅샷 ' + agoLabel(r.prevScannedAt));
    if (r.source) parts.push(r.source);
    el.resultMeta.textContent = parts.join(' · ');

    el.numNot.textContent = nf.format(r.counts.notFollowingBack || 0);
    el.numLost.textContent = nf.format(r.groups.lostFollowers.length || 0);
    el.numFans.textContent = nf.format(r.counts.fans || 0);
    el.numMutual.textContent = nf.format(r.counts.mutual || 0);
    el.numFollowers.textContent = nf.format(r.counts.followers || 0);
    el.numFollowing.textContent = nf.format(r.counts.following || 0);
    el.methodNote.textContent = r.demo ? '데모 데이터 (실제 계정 아님)' : '';

    el.tabLost.textContent = nf.format(r.groups.lostFollowers.length || 0);
    el.tabNot.textContent = nf.format(r.groups.notFollowingBack.length || 0);
    el.tabFans.textContent = nf.format(r.groups.fans.length || 0);
    el.tabMutual.textContent = nf.format(r.groups.mutual.length || 0);

    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.getAttribute('data-tab') === state.tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    renderTable();
  }

  function currentList() {
    const r = state.report;
    if (!r) return [];
    let list = (r.groups[state.tab] || []).slice();
    const q = state.query.trim().toLowerCase().replace(/^@/, '');
    if (q) list = list.filter((a) => a.u.toLowerCase().includes(q) || (a.n || '').toLowerCase().includes(q));
    list.sort((a, b) => {
      if (state.sort === 'name') return (a.n || '').localeCompare(b.n || '', 'ko') || a.u.localeCompare(b.u);
      return a.u.localeCompare(b.u);
    });
    return list;
  }

  const STATE_LABEL = {
    lostFollowers: ['뒷삭', 'lost'],
    notFollowingBack: ['비맞팔', 'notback'],
    fans: ['상대만', 'fan'],
    mutual: ['맞팔', 'mutual']
  };

  function renderTable() {
    const list = currentList();
    const total = list.length;
    const size = state.pageSize;
    const pages = Math.max(1, Math.ceil(total / size));
    if (state.page > pages) state.page = pages;
    const start = (state.page - 1) * size;
    const slice = list.slice(start, start + size);

    el.tableBody.innerHTML = '';
    el.emptyRow.hidden = total !== 0;

    const frag = document.createDocumentFragment();
    const [label, cls] = STATE_LABEL[state.tab] || ['', ''];

    slice.forEach((acc, idx) => {
      const tr = document.createElement('tr');

      const no = document.createElement('td');
      no.className = 'col-no';
      no.textContent = String(start + idx + 1);
      tr.appendChild(no);

      const acct = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'acct';
      const av = document.createElement('span');
      av.className = 'avatar';
      av.textContent = (acc.u || '?').slice(0, 2);
      const a = document.createElement('a');
      a.className = 'acct-name';
      a.href = profileUrl(state.report.platform, acc.u);
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      a.textContent = displayHandle(acc.u);
      wrap.appendChild(av);
      wrap.appendChild(a);
      acct.appendChild(wrap);
      tr.appendChild(acct);

      const name = document.createElement('td');
      name.className = 'col-name';
      name.textContent = acc.n || '—';
      tr.appendChild(name);

      const st = document.createElement('td');
      st.className = 'col-state';
      const tag = document.createElement('span');
      tag.className = 'state-tag ' + cls;
      tag.textContent = label;
      st.appendChild(tag);
      tr.appendChild(st);

      frag.appendChild(tr);
    });
    el.tableBody.appendChild(frag);

    // pagination
    el.pager.innerHTML = '';
    if (pages > 1) {
      const mk = (text, page, disabled, active) => {
        const b = document.createElement('button');
        b.textContent = text;
        if (disabled) b.disabled = true;
        if (active) b.classList.add('active');
        b.addEventListener('click', () => {
          state.page = page;
          renderTable();
          el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        return b;
      };
      el.pager.appendChild(mk('‹', Math.max(1, state.page - 1), state.page === 1, false));
      const windowSize = 5;
      let from = Math.max(1, state.page - Math.floor(windowSize / 2));
      let to = Math.min(pages, from + windowSize - 1);
      from = Math.max(1, to - windowSize + 1);
      for (let p = from; p <= to; p++) el.pager.appendChild(mk(String(p), p, false, p === state.page));
      el.pager.appendChild(mk('›', Math.min(pages, state.page + 1), state.page === pages, false));
      const info = document.createElement('span');
      info.style.cssText = 'align-self:center;font-size:12px;color:#94a3b8;margin-left:6px';
      info.textContent = total + '명 중 ' + (start + 1) + '–' + Math.min(start + size, total);
      el.pager.appendChild(info);
    }
  }

  /* ---------------------------------------------------------------- files */
  async function handleFiles(fileList) {
    const files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setStatus('파일을 읽는 중…');
    el.demoBtn.disabled = true;
    try {
      const parsed = await window.SURParsers.parseFiles(files);
      if (!parsed.followers.length && !parsed.following.length) {
        throw new Error('팔로워/팔로잉 목록이 비어 있습니다. 다른 파일을 선택해 주세요.');
      }
      const source = parsed.sources && parsed.sources.length ? parsed.sources.join(' · ') : '파일 분석';
      analyze({
        platform: parsed.platform,
        me: parsed.me,
        followers: parsed.followers,
        following: parsed.following,
        lostFollowers: parsed.lostFollowers,
        scannedAt: parsed.scannedAt,
        source: source,
        warnings: parsed.warnings
      });
      // 경고(읽지 못한 파일·목록 누락 등)는 성공 문구에 이어서 반드시 보여 줍니다.
      const warn = (parsed.warnings && parsed.warnings.length) ? ' · ' + parsed.warnings.join(' ') : '';
      setStatus('분석 완료 — ' + files.map((f) => f.name).join(', ') + warn, parsed.warnings && parsed.warnings.length ? 'warn' : 'ok');
      el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setStatus(err && err.message ? err.message : '파일을 분석하지 못했습니다.', 'error');
    } finally {
      el.demoBtn.disabled = false;
      el.fileInput.value = '';
    }
  }

  /* ---------------------------------------------------------------- demo */
  function makeDemo() {
    const seeds = [
      'daily_log', 'seoul_walker', 'quiet_morning', 'korean_study', 'night_editor', 'coffee_note',
      'photo_journal', 'slow_travel', 'page_turner', 'film_lover', 'green_thumb', 'city_light',
      'hello_world', 'studio_kim', 'midnight_run', 'bread_lab', 'tiny_garden', 'book_club',
      'sea_breeze', 'paper_plane', 'record_shop', 'warm_tea', 'old_camera', 'street_food',
      'design_daily', 'mountain_air', 'quiet_place', 'letter_box', 'small_habit', 'summer_rain'
    ];
    let seed = 20261125;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const names = ['김민준', '이서연', '박도윤', '최지우', '정하준', '강수아', '윤예준', '임채원', '한지호', '오서윤'];
    const make = (i) => {
      const base = seeds[i % seeds.length];
      const suffix = i < seeds.length ? '' : String(Math.floor(i / seeds.length) + 1);
      return { u: base + suffix + '_' + String(i).padStart(2, '0'), n: names[i % names.length] };
    };

    const following = [];
    for (let i = 0; i < 186; i++) following.push(make(i));
    // 팔로워: following 의 65% + 추가 팬
    const followers = following.filter(() => rnd() < 0.62).slice();
    for (let i = 186; i < 236; i++) if (rnd() < 0.8) followers.push(make(i));

    // 직전 스냅샷에만 있던 계정 7명 = 새로 뒷삭
    const lost = [];
    for (let i = 0; i < 7; i++) lost.push({ u: 'gone_account_' + (i + 1), n: '떠난 계정 ' + (i + 1), lastSeen: new Date(Date.now() - 86400000 * 3).toISOString() });

    analyze({
      platform: 'threads',
      me: 'demo.account',
      followers,
      following,
      lostFollowers: lost,
      scannedAt: new Date().toISOString(),
      demo: true,
      source: '데모 데이터'
    });
    setStatus('데모 데이터로 체험 중입니다. 실제 계정 정보가 아닙니다.', '');
    el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------------------------------------------------------------- csv */
  function downloadCsv() {
    const r = state.report;
    if (!r) return;
    const csv = CSVLib.reportToCsv({
      platform: PLATFORM_LABEL[r.platform] || r.platform,
      me: r.me ? '@' + r.me : '',
      scannedAt: dateLabel(r.scannedAt),
      groups: [
        { label: '새로 뒷삭', accounts: r.groups.lostFollowers },
        { label: '비맞팔', accounts: r.groups.notFollowingBack },
        { label: '상대만 팔로우', accounts: r.groups.fans },
        { label: '맞팔', accounts: r.groups.mutual }
      ]
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unfollower-report-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ---------------------------------------------------------------- hash */
  const HASH_ERROR = '공유 링크의 데이터를 해석하지 못했습니다. 링크가 잘렸는지 확인해 주세요.';

  /** 첫 로드 때는 index.html 이 주소에서 미리 빼 둔 값을, 그 뒤(hashchange)는 현재 주소를 씁니다. */
  function takeHash() {
    if (typeof window.__SUR_HASH__ === 'string') {
      const h = window.__SUR_HASH__;
      window.__SUR_HASH__ = undefined;
      return h;
    }
    return location.hash || '';
  }

  function readHashReport() {
    const hash = takeHash().replace(/^#/, '');
    if (!hash) return null;
    const m = /(?:^|&)report=([^&]*)/.exec(hash);
    if (!m) return null;
    if (!m[1]) throw new Error(HASH_ERROR);
    let payload = null;
    try {
      // 잘못된 % 인코딩(URIError) · 압축 해제 실패 · JSON 파싱 실패를 한 가지 안내로 모읍니다.
      payload = LZ.decompressToJSON(decodeURIComponent(m[1]));
    } catch (e) {
      throw new Error(HASH_ERROR);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error(HASH_ERROR);
    const hasData = (Array.isArray(payload.fr) && payload.fr.length) ||
      (Array.isArray(payload.fo) && payload.fo.length) ||
      (Array.isArray(payload.lost) && payload.lost.length);
    if (!hasData) throw new Error('공유 링크에 계정 목록이 없습니다. 확장프로그램에서 결과를 다시 열어 주세요.');
    return payload;
  }

  /** #report= 링크를 읽어 결과를 렌더합니다. 렌더했으면 true. */
  function applyHashReport() {
    try {
      const payload = readHashReport();
      if (!payload) return false;
      analyze({
        platform: payload.p || 'threads',
        me: payload.me || '',
        followers: payload.fr || [],
        following: payload.fo || [],
        lostFollowers: (payload.lost || []).map((x) => ({ u: x[0], n: x[1] || '', lastSeen: x[2] || '' })),
        scannedAt: payload.at || '',
        source: '확장프로그램 스캔',
        useSnapshot: false   // 남의 결과 링크로 내 스냅샷을 덮어쓰지 않음
      });
      // 결과 데이터(팔로워 목록)가 주소창·방문 기록에 남거나 같은 페이지의 다른 스크립트에
      // 읽히지 않도록, 화면에 그린 뒤 주소에서 지웁니다.
      let cleared = false;
      try {
        if (window.history && typeof window.history.replaceState === 'function') {
          window.history.replaceState(null, '', location.pathname + (location.search || ''));
          cleared = true;
        }
      } catch (e) { /* 일부 환경(file:// 등)에서는 실패할 수 있음 */ }
      setStatus(cleared
        ? '확장프로그램에서 넘어온 결과입니다. 개인정보 보호를 위해 주소창의 결과 데이터는 지웠습니다. 새로고침하면 사라지니 CSV로 보관해 주세요.'
        : '확장프로그램에서 넘어온 결과입니다. 이 페이지의 주소에 결과 데이터가 포함되어 있으니 공유에 주의하세요.', 'ok');
      return true;
    } catch (e) {
      setStatus(e && e.message ? e.message : HASH_ERROR, 'error');
      return false;
    }
  }

  /* ---------------------------------------------------------------- support */
  /** 응원 링크: https 만 허용하고, toss.me 는 금액(1,000원)을 붙입니다. 설정이 없으면 숨김. */
  function supportUrl() {
    const base = safeHttpsUrl(SUPPORT_CONFIG.url);
    if (!base) return '';
    if (/^https:\/\/toss\.me\/[^\/?#]+\/?$/i.test(base)) return base.replace(/\/$/, '') + '/' + SUPPORT_CONFIG.amount;
    return base;
  }

  function renderSupport() {
    const box = $('supportBox');
    if (!box) return;
    const url = supportUrl();
    box.hidden = !url;
    if (!url) return;
    const a = $('supportLink');
    a.href = url;
    a.textContent = '☕ ' + SUPPORT_CONFIG.amount.toLocaleString('ko-KR') + '원으로 응원하기';
    const qr = $('supportQr');
    if (qr && SUPPORT_CONFIG.qrImage) {
      qr.src = SUPPORT_CONFIG.qrImage;
      qr.hidden = false;
    }
  }

  /* ---------------------------------------------------------------- store */
  /** 웹스토어 주소만 허용합니다. 설정되면 상단 안내 링크와 사용법 버튼을 설치 링크로 바꿉니다. */
  function renderStore() {
    const url = safeHttpsUrl(STORE_CONFIG.url);
    if (!/^https:\/\/chromewebstore\.google\.com\/detail\//.test(url)) return;
    const hero = $('heroStoreLink');
    if (hero) {
      hero.href = url;
      hero.target = '_blank';
      hero.rel = 'noopener noreferrer';
      hero.textContent = '크롬 웹스토어에서 무료 설치 →';
    }
    const btn = $('storeLink');
    if (btn) {
      btn.href = url;
      btn.hidden = false;
    }
  }

  /* ---------------------------------------------------------------- boot */
  function boot() {
    initAds();
    renderCoupang();
    renderSupport();
    renderStore();
    $('year').textContent = String(new Date().getFullYear());

    // 확장프로그램이 넘긴 결과 (#report=...)
    const fromHash = applyHashReport();
    // 같은 탭에서 다른 공유 링크로 이동하면(해시만 바뀜) 다시 렌더합니다.
    window.addEventListener('hashchange', () => {
      // 광고·분석이 이미 붙은 뒤에 결과 링크가 들어오면, 그것들 없이 다시 엽니다.
      if (/report=/.test(location.hash || '') && window.__SUR_NO_THIRD_PARTY__ === false) { location.reload(); return; }
      applyHashReport();
    });
    if (fromHash) el.results.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // 파일 선택/드래그
    el.pickFile.addEventListener('click', (e) => { e.stopPropagation(); el.fileInput.click(); });
    el.fileInput.addEventListener('change', (e) => handleFiles(e.target.files));
    el.dropzone.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      el.fileInput.click();
    });
    el.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
    });
    ['dragenter', 'dragover'].forEach((ev) => {
      el.dropzone.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); el.dropzone.classList.add('dragover'); });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      el.dropzone.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); el.dropzone.classList.remove('dragover'); });
    });
    el.dropzone.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleFiles(files);
    });
    el.demoBtn.addEventListener('click', (e) => { e.stopPropagation(); makeDemo(); });
    el.resetBtn.addEventListener('click', () => {
      el.results.hidden = true;
      state.report = null;
      setStatus('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    el.csvBtn.addEventListener('click', downloadCsv);

    // 탭
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.tab = tab.getAttribute('data-tab');
        state.page = 1;
        render();
      });
    });

    // 검색/정렬/페이지
    let timer = null;
    el.search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        state.query = el.search.value;
        state.page = 1;
        renderTable();
      }, 120);
    });
    el.sort.addEventListener('change', () => { state.sort = el.sort.value; renderTable(); });
    el.pageSize.addEventListener('change', () => { state.pageSize = parseInt(el.pageSize.value, 10) || 50; state.page = 1; renderTable(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
