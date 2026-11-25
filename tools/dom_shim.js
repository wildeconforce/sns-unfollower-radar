/* dom_shim.js — 테스트 전용 최소 DOM 구현
   run_tests.py 가 index.html 을 파싱해 만든 트리(__DOM_TREE__)로 실제 DOM 을 흉내냅니다.
   목적: 브라우저 없이도 app.js 가 실제 HTML id/class 에 맞게 동작하는지 검증 */
(function () {
  'use strict';

  function El(tag) {
    this.tagName = String(tag || 'div').toLowerCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.listeners = {};
    this._text = '';
    this.hidden = false;
    this.className = '';
    this.value = '';
    this.disabled = false;
    this.checked = false;
    this.style = {};
    this.id = '';
    const self = this;
    this.classList = {
      _list: function () { return String(self.className || '').split(/\s+/).filter(Boolean); },
      _set: function (arr) { self.className = arr.join(' '); },
      add: function (c) { const l = this._list(); if (l.indexOf(c) === -1) { l.push(c); this._set(l); } },
      remove: function (c) { this._set(this._list().filter(function (x) { return x !== c; })); },
      toggle: function (c, force) {
        const has = this._list().indexOf(c) !== -1;
        const on = force === undefined ? !has : !!force;
        if (on) this.add(c); else this.remove(c);
        return on;
      },
      contains: function (c) { return this._list().indexOf(c) !== -1; }
    };
  }

  El.prototype.appendChild = function (child) {
    if (child && child.__fragment) {
      const kids = child.children;
      child.children = [];
      for (let i = 0; i < kids.length; i++) this.appendChild(kids[i]);
      return child;
    }
    this.children.push(child);
    if (child) child.parentNode = this;
    return child;
  };
  El.prototype.removeChild = function (child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    return child;
  };
  El.prototype.remove = function () {
    if (this.parentNode) this.parentNode.removeChild(this);
  };
  El.prototype.addEventListener = function (type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  };
  El.prototype.removeEventListener = function () {};
  El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); };
  El.prototype.getAttribute = function (k) { return this.attrs[k] === undefined ? null : this.attrs[k]; };
  El.prototype.hasAttribute = function (k) { return this.attrs[k] !== undefined; };
  El.prototype.scrollIntoView = function () { this.__scrolled = true; };
  El.prototype.focus = function () {};
  El.prototype.click = function () {
    const ev = { type: 'click', target: this, currentTarget: this, stopPropagation: function () {}, preventDefault: function () {} };
    const ls = (this.listeners.click || []).slice();
    for (let i = 0; i < ls.length; i++) ls[i].call(this, ev);
    this.__clicked = true;
  };
  El.prototype.dispatch = function (type, extra) {
    const ev = Object.assign({ type: type, target: this, stopPropagation: function () {}, preventDefault: function () {} }, extra || {});
    const ls = (this.listeners[type] || []).slice();
    for (let i = 0; i < ls.length; i++) ls[i].call(this, ev);
  };

  function matches(el, selector) {
    let sel = String(selector || '').trim();
    if (!sel) return false;
    // [attr="value"] 부분 분리
    const am = /\[([\w-]+)(?:="([^"]*)")?\]/.exec(sel);
    sel = sel.replace(/\[[^\]]+\]/, '');
    if (am) {
      const val = el.attrs[am[1]];
      if (val === undefined) return false;
      if (am[2] !== undefined && String(val) !== am[2]) return false;
    }
    if (!sel) return true;
    const parts = sel.split('.').filter(Boolean);
    if (sel.charAt(0) === '.') {
      return parts.every(function (c) { return el.classList.contains(c); });
    }
    const m = /^([a-z0-9]+)?((?:\.[\w-]+)*)$/i.exec(sel);
    if (!m) return false;
    if (m[1] && el.tagName !== m[1].toLowerCase()) return false;
    const classes = (m[2] || '').split('.').filter(Boolean);
    return classes.every(function (c) { return el.classList.contains(c); });
  }

  function walk(el, fn) {
    fn(el);
    for (let i = 0; i < el.children.length; i++) walk(el.children[i], fn);
  }

  El.prototype.querySelectorAll = function (selector) {
    const out = [];
    for (let i = 0; i < this.children.length; i++) {
      walk(this.children[i], function (n) { if (matches(n, selector)) out.push(n); });
    }
    return out;
  };
  El.prototype.querySelector = function (selector) {
    const all = this.querySelectorAll(selector);
    return all.length ? all[0] : null;
  };
  El.prototype.closest = function (selector) {
    let n = this;
    while (n) { if (matches(n, selector)) return n; n = n.parentNode; }
    return null;
  };

  Object.defineProperty(El.prototype, 'textContent', {
    get: function () {
      let s = this._text;
      for (let i = 0; i < this.children.length; i++) s += this.children[i].textContent;
      return s;
    },
    set: function (v) { this._text = String(v === undefined || v === null ? '' : v); this.children = []; }
  });
  Object.defineProperty(El.prototype, 'innerHTML', {
    get: function () { return this._html || ''; },
    set: function (v) { this._html = String(v || ''); this.children = []; this._text = ''; }
  });
  Object.defineProperty(El.prototype, 'firstChild', { get: function () { return this.children[0] || null; } });
  Object.defineProperty(El.prototype, 'parentElement', { get: function () { return this.parentNode || null; } });

  // ---- 트리 구성 -----------------------------------------------------------
  const byId = Object.create(null);

  function build(node) {
    const el = new El(node.tag);
    if (node.id) { el.id = node.id; el.attrs.id = node.id; byId[node.id] = el; }
    if (node.cls) { el.className = node.cls; el.attrs['class'] = node.cls; }
    if (node.attrs) Object.keys(node.attrs).forEach(function (k) { el.attrs[k] = node.attrs[k]; });
    if (Object.prototype.hasOwnProperty.call(el.attrs, 'hidden')) el.hidden = true;
    if (node.text) el._text = node.text;
    (node.children || []).forEach(function (c) { el.appendChild(build(c)); });
    return el;
  }

  const root = build(__DOM_TREE__);
  const html = root;
  const body = root.querySelector('body') || new El('body');
  const head = root.querySelector('head') || new El('head');

  globalThis.document = {
    documentElement: html,
    body: body,
    head: head,
    readyState: 'complete',
    getElementById: function (id) { return byId[id] || null; },
    querySelector: function (sel) { return html.querySelector(sel); },
    querySelectorAll: function (sel) { return html.querySelectorAll(sel); },
    createElement: function (tag) { return new El(tag); },
    createDocumentFragment: function () { return { __fragment: true, children: [], appendChild: function (c) { this.children.push(c); return c; } }; },
    addEventListener: function () {}
  };

  globalThis.location = { hash: globalThis.__HASH__ || '', search: globalThis.__SEARCH__ || '', href: 'https://example.test/unfollower-report/', pathname: '/unfollower-report/' };
  globalThis.window = globalThis;
  globalThis.__listeners = Object.create(null);
  globalThis.addEventListener = function (type, fn) {
    (globalThis.__listeners[type] = globalThis.__listeners[type] || []).push(fn);
  };
  globalThis.removeEventListener = function (type, fn) {
    const list = globalThis.__listeners[type] || [];
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
  globalThis.__fireEvent = function (type, ev) {
    (globalThis.__listeners[type] || []).forEach(function (fn) { fn(ev || { type: type }); });
  };
  globalThis.scrollTo = function () {};
  globalThis.localStorage = (function () {
    const store = Object.create(null);
    return {
      getItem: function (k) { return store[k] === undefined ? null : store[k]; },
      setItem: function (k, v) { store[k] = String(v); },
      removeItem: function (k) { delete store[k]; },
      clear: function () { Object.keys(store).forEach(function (k) { delete store[k]; }); },
      key: function (i) { return Object.keys(store)[i] || null; },
      get length() { return Object.keys(store).length; }
    };
  })();
  globalThis.Intl = {
    NumberFormat: function () {
      return { format: function (n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); } };
    }
  };
  globalThis.Blob = function (parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; };
  globalThis.URL = { createObjectURL: function () { return 'blob:test'; }, revokeObjectURL: function () {} };
  globalThis.__dom = { byId: byId, El: El };
})();
