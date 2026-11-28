/*!
 * csv.js — 결과 CSV 생성 (Excel 한글 호환: UTF-8 BOM 포함)
 * 확장프로그램과 웹 리포트가 공유합니다.
 */
(function (root) {
  'use strict';

  /**
   * CSV 수식 삽입 방지 — 스프레드시트가 =/+/-/@ 로 시작하는 셀을 수식으로 실행하지 않도록
   * 앞에 작은따옴표를 붙입니다. (핸들은 '@'로 시작하므로 대상에서 제외)
   */
  function escapeCell(value) {
    if (value === null || value === undefined) return '';
    var s = String(value);
    if (/^[=+\-\t\r]/.test(s) || (/^@/.test(s) && !/^@[A-Za-z0-9._]+$/.test(s))) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /**
   * @param {Array<Array<string|number>>} rows
   */
  function buildCsv(rows) {
    return rows.map(function (row) {
      return row.map(escapeCell).join(',');
    }).join('\r\n');
  }

  /**
   * @param {{platform:string,me:string,scannedAt:string,groups:Array}} report
   *   groups: [{key,label,accounts:[{u,n}]}]
   */
  function reportToCsv(report) {
    var rows = [];
    rows.push(['플랫폼', report.platform || '', '계정', report.me || '', '스캔 시각', report.scannedAt || '']);
    rows.push([]);
    var groups = report.groups || [];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      rows.push(['[' + g.label + ']', (g.accounts || []).length + '명']);
      rows.push(['No', '핸들', '표시 이름']);
      var accs = g.accounts || [];
      for (var j = 0; j < accs.length; j++) {
        rows.push([j + 1, '@' + accs[j].u, accs[j].n || '']);
      }
      rows.push([]);
    }
    return '\ufeff' + buildCsv(rows);
  }

  var API = { escapeCell: escapeCell, buildCsv: buildCsv, reportToCsv: reportToCsv };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CSV = API;
})(typeof self !== 'undefined' ? self : this);
