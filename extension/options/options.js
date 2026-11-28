/* options.js — 설정 페이지 */
(function () {
  'use strict';
  const DEFAULTS = {
    reportUrl: 'https://www.wildeconforce.com/unfollower-report',
    delayMin: 800,
    delayMax: 1500,
    ghostPosts: 12
  };
  const GHOST_POSTS_MIN = 6;
  const GHOST_POSTS_MAX = 30;

  const $ = (id) => document.getElementById(id);

  /** L6: https 주소만 허용합니다. http:// 는 https:// 로 올리고, 그 외 스킴/빈 값은 거부(빈 문자열)합니다. */
  function normalizeReportUrl(raw) {
    let url = String(raw || '').trim();
    if (!url) return '';
    if (/^http:\/\//i.test(url)) url = 'https://' + url.slice('http://'.length);
    else if (!/^https:\/\//i.test(url)) url = 'https://' + url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : '';
  }

  function load() {
    chrome.storage.local.get(['settings'], (data) => {
      const s = Object.assign({}, DEFAULTS, (data && data.settings) || {});
      if (/^https?:\/\/(www\.)?wildeconforce\.kr\//i.test(String(s.reportUrl || ''))) s.reportUrl = DEFAULTS.reportUrl;
      $('reportUrl').value = s.reportUrl || '';
      $('delayMin').value = s.delayMin;
      $('delayMax').value = s.delayMax;
      $('ghostPosts').value = s.ghostPosts || DEFAULTS.ghostPosts;
    });
  }

  function save() {
    const rawReportUrl = $('reportUrl').value.trim();
    const reportUrl = normalizeReportUrl(rawReportUrl);
    if (rawReportUrl && !reportUrl) {
      $('saveMsg').textContent = 'https 로 시작하는 주소만 저장할 수 있습니다.';
      setTimeout(() => { $('saveMsg').textContent = ''; }, 3000);
      return;
    }
    const delayMin = Math.max(300, parseInt($('delayMin').value, 10) || DEFAULTS.delayMin);
    const delayMax = Math.max(delayMin + 100, parseInt($('delayMax').value, 10) || DEFAULTS.delayMax);
    const ghostPostsRaw = parseInt($('ghostPosts').value, 10) || DEFAULTS.ghostPosts;
    const ghostPosts = Math.min(GHOST_POSTS_MAX, Math.max(GHOST_POSTS_MIN, ghostPostsRaw));
    chrome.storage.local.set({ settings: { reportUrl: reportUrl, delayMin: delayMin, delayMax: delayMax, ghostPosts: ghostPosts } }, () => {
      $('reportUrl').value = reportUrl;
      $('saveMsg').textContent = '저장했습니다.';
      setTimeout(() => { $('saveMsg').textContent = ''; }, 2500);
    });
  }

  // L7/M6: 삭제는 백그라운드 메시지 하나로 모읍니다. unf:(언팔 횟수·간격)는 개인정보가 아니라 지우지 않고,
  // 스캔/유령 찾기가 진행 중이면 백그라운드가 거절합니다.
  function clearSnapshots() {
    chrome.runtime.sendMessage({ type: 'clearAll' }, (res) => {
      void chrome.runtime.lastError;
      if (res && res.ok) {
        $('clearMsg').textContent = res.count + '개 항목을 삭제했습니다. (언팔 횟수·간격은 개인정보가 아니라 유지됩니다)';
      } else {
        $('clearMsg').textContent = (res && res.error) || '삭제하지 못했습니다.';
      }
      setTimeout(() => { $('clearMsg').textContent = ''; }, 3500);
    });
  }

  $('saveBtn').addEventListener('click', save);
  $('clearSnapshots').addEventListener('click', clearSnapshots);
  load();
})();
