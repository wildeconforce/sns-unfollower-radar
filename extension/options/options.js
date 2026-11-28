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
    let reportUrl = $('reportUrl').value.trim();
    if (reportUrl && !/^https?:\/\//i.test(reportUrl)) reportUrl = 'https://' + reportUrl;
    const delayMin = Math.max(300, parseInt($('delayMin').value, 10) || DEFAULTS.delayMin);
    const delayMax = Math.max(delayMin + 100, parseInt($('delayMax').value, 10) || DEFAULTS.delayMax);
    const ghostPostsRaw = parseInt($('ghostPosts').value, 10) || DEFAULTS.ghostPosts;
    const ghostPosts = Math.min(GHOST_POSTS_MAX, Math.max(GHOST_POSTS_MIN, ghostPostsRaw));
    chrome.storage.local.set({ settings: { reportUrl: reportUrl, delayMin: delayMin, delayMax: delayMax, ghostPosts: ghostPosts } }, () => {
      $('saveMsg').textContent = '저장했습니다.';
      setTimeout(() => { $('saveMsg').textContent = ''; }, 2500);
    });
  }

  function clearSnapshots() {
    chrome.storage.local.get(null, (all) => {
      const keys = Object.keys(all || {}).filter((k) => k.indexOf('snap:') === 0 || k.indexOf('pend:') === 0 || k.indexOf('result:') === 0 || k.indexOf('me:') === 0 || k.indexOf('unf:') === 0 || k.indexOf('ghost:') === 0 || k === 'scanState');
      chrome.storage.local.remove(keys, () => {
        $('clearMsg').textContent = keys.length + '개 항목을 삭제했습니다.';
        setTimeout(() => { $('clearMsg').textContent = ''; }, 3000);
      });
    });
  }

  $('saveBtn').addEventListener('click', save);
  $('clearSnapshots').addEventListener('click', clearSnapshots);
  load();
})();
