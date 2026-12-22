'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const content = require('../content.js');

// ---- Minimal DOM Stub for realistic Messenger DOM fixture tests ----

class MockNode {
  constructor(nodeType, textContent = '') {
    this.nodeType = nodeType;
    this.textContent = textContent;
    this.parentElement = null;
    this.childNodes = [];
  }
}

class MockElement extends MockNode {
  constructor(tagName, attrs = {}, options = {}) {
    super(1, '');
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.attrs = { ...attrs };
    this.rect = options.rect || { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    this.styleMap = options.style || {};
    this.scrollHeight = options.scrollHeight || 0;
    this.clientHeight = options.clientHeight || 0;
    this.clientWidth = options.clientWidth || (this.rect.width || 0);
    this.scrollTop = options.scrollTop || 0;
    this.naturalWidth = options.naturalWidth || 0;
    this.naturalHeight = options.naturalHeight || 0;
    this.offsetWidth = options.offsetWidth || this.naturalWidth;
    this.offsetHeight = options.offsetHeight || this.naturalHeight;
    if (attrs.src) this.src = attrs.src;
  }

  append(...children) {
    for (const child of children) {
      if (typeof child === 'string') {
        const textNode = new MockNode(3, child);
        textNode.parentElement = this;
        this.childNodes.push(textNode);
      } else if (child) {
        child.parentElement = this;
        this.childNodes.push(child);
      }
    }
    return this;
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.childNodes = val ? [new MockNode(3, String(val))] : [];
  }

  get innerText() {
    return this.textContent;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name);
  }

  getBoundingClientRect() {
    return this.rect;
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matches(selector) {
    return selector
      .split(',')
      .map((s) => s.trim())
      .some((part) => matchCompoundSelector(this, part));
  }

  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector) {
    const parts = selector.split(',').map((s) => s.trim());
    const results = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (parts.some((p) => matchSelectorChain(child, p, this))) {
            results.push(child);
          }
          walk(child);
        }
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchCompoundSelector(el, compound) {
  if (!compound) return false;
  let rest = compound.trim();

  // Leading tag name
  const tagMatch = rest.match(/^([a-z0-9]+)/i);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  // Attribute selectors: [attr], [attr="val"], [attr*="val" i], [attr^="val"]
  const attrRe = /\[([a-z0-9_-]+)(?:(\*|\^)?=(?:"([^"]*)"|'([^']*)'))?(?:\s+i)?\]/gi;
  let m;
  let matchedLen = 0;
  while ((m = attrRe.exec(rest)) !== null) {
    matchedLen += m[0].length;
    const attrName = m[1];
    const op = m[2];
    const expected = m[3] !== undefined ? m[3] : m[4];
    const caseInsensitive = /\s+i\]$/i.test(m[0]);

    if (!el.hasAttribute(attrName)) return false;
    if (expected !== undefined) {
      let actual = String(el.getAttribute(attrName) || '');
      let exp = expected;
      if (caseInsensitive) {
        actual = actual.toLowerCase();
        exp = exp.toLowerCase();
      }
      if (op === '*') {
        if (!actual.includes(exp)) return false;
      } else if (op === '^') {
        if (!actual.startsWith(exp)) return false;
      } else if (actual !== exp) {
        return false;
      }
    }
  }

  return matchedLen === rest.length;
}

function splitSelectorTokens(chain) {
  const tokens = [];
  let cur = '';
  let bracketDepth = 0;
  let quote = '';

  for (let i = 0; i < chain.length; i++) {
    const ch = chain[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '[') {
      bracketDepth++;
      cur += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      cur += ch;
    } else if (/\s/.test(ch) && bracketDepth === 0) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function matchSelectorChain(el, chain, root) {
  const tokens = splitSelectorTokens(chain.trim());
  if (!matchCompoundSelector(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i--) {
    let found = false;
    while (cur && cur !== root.parentElement) {
      if (matchCompoundSelector(cur, tokens[i])) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

function el(tag, attrs, opts, ...children) {
  return new MockElement(tag, attrs, opts).append(...children);
}

// ---- Integration Tests ----

test('extractMessagesFromContainer parses Vietnamese Messenger DOM with long text, photo-only, reply, reactions, links, and calls', () => {
  const longText = 'A'.repeat(3200);
  const grid = el(
    'div',
    { role: 'grid' },
    { rect: { left: 300, right: 1100, width: 800, height: 600 } },
    // Row 1: Date divider
    el('div', { role: 'row' }, {}, el('span', { dir: 'auto' }, {}, '27 Tháng 2, 2026 lúc 14:30')),

    // Row 2: Incoming message from Minh with avatar + emoji + reaction
    el(
      'div',
      { role: 'row', 'data-mid': 'mid.1001' },
      {},
      el('img', { src: 'https://scontent.fbcdn.net/avatar.jpg', alt: 'Nguyễn Minh' }, { offsetWidth: 28, offsetHeight: 28 }),
      el(
        'div',
        { dir: 'auto' },
        { rect: { left: 340, right: 560, width: 220, height: 34 } },
        'Chào bạn nha ',
        el('img', { src: 'https://static.xx.fbcdn.net/images/emoji.php/v9/t1.png', alt: '😊' }, { offsetWidth: 16, offsetHeight: 16 })
      ),
      el('div', { 'aria-label': 'Nguyễn Minh đã bày tỏ cảm xúc' }, {}, '❤️ 1')
    ),

    // Row 3: Outgoing reply message with long text (>2000 chars!) + unwrapped link
    el(
      'div',
      { role: 'row', 'data-mid': 'mid.1002' },
      {},
      el('h4', {}, {}, 'Bạn đã gửi'),
      el('div', { dir: 'auto' }, {}, 'Bạn đã trả lời Nguyễn Minh'),
      el('div', { dir: 'auto' }, {}, 'Chào bạn nha 😊'),
      el('div', { dir: 'auto' }, { rect: { left: 680, right: 1080, width: 400, height: 80 } }, longText),
      el('a', { href: 'https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2Fdoc' }, {}, 'Tài liệu dự án')
    ),

    // Row 4: Photo-only message (NO text node at all — must NOT be dropped!)
    el(
      'div',
      { role: 'row', 'data-mid': 'mid.1003' },
      {},
      el('h4', {}, {}, 'Bạn đã gửi một ảnh'),
      el(
        'img',
        { src: 'https://scontent.fbcdn.net/v/photo-large.jpg', alt: 'Ảnh chụp màn hình' },
        { naturalWidth: 800, naturalHeight: 600, rect: { left: 720, right: 1080, width: 360, height: 240 } }
      )
    ),

    // Row 5: Incoming video call system notice
    el('div', { role: 'row' }, {}, el('div', { dir: 'auto' }, {}, 'Cuộc gọi video đã kết thúc'))
  );

  const main = el(
    'div',
    { role: 'main' },
    {},
    el('h1', { dir: 'auto' }, {}, 'Nguyễn Minh'),
    grid
  );
  const body = el(
    'body',
    {},
    {},
    // Left sidebar must be completely ignored
    el('nav', { role: 'navigation' }, {}, el('div', { role: 'row' }, {}, el('div', { dir: 'auto' }, {}, 'Sidebar preview'))),
    main
  );
  const doc = {
    body,
    title: '(2) Nguyễn Minh | Messenger',
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  };
  const win = {
    getComputedStyle: (node) => node.styleMap || {},
    innerWidth: 1280,
  };

  const detectedContainer = content.findChatContainer(doc);
  assert.equal(detectedContainer, grid);
  assert.equal(content.getChatName(doc, { pathname: '/messages/t/12345' }), 'Nguyễn Minh');

  const msgs = content.extractMessagesFromContainer(detectedContainer, {
    doc,
    win,
    referenceDate: new Date(2026, 2, 1, 12, 0, 0),
  });

  assert.equal(msgs.length, 4);

  // Message 1: incoming with inline emoji, reaction, and inherited Vietnamese date divider
  assert.equal(msgs[0].isMe, false);
  assert.equal(msgs[0].sender, 'Nguyễn Minh');
  assert.equal(msgs[0].text, 'Chào bạn nha 😊');
  assert.equal(msgs[0].timestamp, '27 Tháng 2, 2026 lúc 14:30');
  assert.ok(msgs[0].timestampMs > 0);
  assert.deepEqual(msgs[0].reactions, ['❤️ 1']);

  // Message 2: outgoing reply with >3000 char text preserved and Facebook redirect unwrapped
  assert.equal(msgs[1].isMe, true);
  assert.equal(msgs[1].text.length, 3200);
  assert.equal(msgs[1].replyTo.sender, 'Nguyễn Minh');
  assert.equal(msgs[1].replyTo.text, 'Chào bạn nha 😊');
  assert.equal(msgs[1].attachments[0].url, 'https://example.com/doc');

  // Message 3: photo-only message preserved!
  assert.equal(msgs[2].isMe, true);
  assert.equal(msgs[2].text, '');
  assert.deepEqual(msgs[2].images, ['https://scontent.fbcdn.net/v/photo-large.jpg']);

  // Message 4: system call notice preserved!
  assert.equal(msgs[3].type, 'system');
  assert.equal(msgs[3].text, 'Cuộc gọi video đã kết thúc');
});

test('findMessageScrollable selects chat scroll container and ignores scrolled sidebar', () => {
  const sidebarScroll = el(
    'div',
    { 'aria-label': 'Đoạn chat' },
    { style: { overflowY: 'auto' }, scrollHeight: 4000, clientHeight: 700, clientWidth: 320, scrollTop: 500 }
  );
  const grid = el('div', { role: 'grid' }, {}, el('div', { role: 'row' }, {}, el('div', { dir: 'auto' }, {}, 'Hello')));
  const chatScroll = el(
    'div',
    {},
    { style: { overflowY: 'auto' }, scrollHeight: 3500, clientHeight: 700, clientWidth: 820, scrollTop: 0 },
    grid
  );
  const main = el('div', { role: 'main' }, {}, chatScroll);
  const body = el('body', {}, {}, sidebarScroll, main);
  const doc = {
    body,
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  };
  const win = {
    getComputedStyle: (node) => node.styleMap || {},
    innerWidth: 1280,
  };

  const scrollable = content.findMessageScrollable(grid, doc, win);
  assert.equal(scrollable, chatScroll, 'Must pick chatScroll ancestor, not sidebarScroll');
});

test('extractMessagesFromContainer resolves side by bubble geometry when aria-label is missing', () => {
  const grid = el(
    'div',
    { role: 'grid' },
    { rect: { left: 200, right: 1000, width: 800, height: 600 } },
    el(
      'div',
      { role: 'row' },
      {},
      el('div', { dir: 'auto' }, { rect: { left: 220, right: 420, width: 200, height: 32 } }, 'Tin từ bên trái')
    ),
    el(
      'div',
      { role: 'row' },
      {},
      el('div', { dir: 'auto' }, { rect: { left: 760, right: 980, width: 220, height: 32 } }, 'Tin từ bên phải')
    )
  );
  const doc = {
    body: grid,
    title: 'Lan Anh | Messenger',
    querySelector: (s) => grid.querySelector(s),
    querySelectorAll: (s) => grid.querySelectorAll(s),
  };
  const win = { getComputedStyle: () => ({}), innerWidth: 1280 };

  const msgs = content.extractMessagesFromContainer(grid, { doc, win, chatName: 'Lan Anh' });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].isMe, false);
  assert.equal(msgs[0].sender, 'Lan Anh');
  assert.equal(msgs[1].isMe, true);
  assert.equal(msgs[1].sender, 'You');
});

test('extractMessagesFromContainer parses English Messenger DOM with aria-label, video, voice, and file attachments', () => {
  const log = el(
    'div',
    { role: 'log' },
    { rect: { left: 250, right: 1050, width: 800, height: 600 } },
    el(
      'div',
      { role: 'row' },
      {},
      el(
        'div',
        { 'aria-label': 'Enter, Message sent Feb 27, 2026, 12:56 PM by Alice' },
        {},
        el('div', { dir: 'auto' }, { rect: { left: 280, right: 500, width: 220, height: 32 } }, 'Check this file'),
        el('a', { href: 'https://cdn.fbsbx.com/v/report.pdf', download: 'report.pdf' }, {}, 'report.pdf')
      )
    ),
    el(
      'div',
      { role: 'row' },
      {},
      el('h4', {}, {}, 'You sent'),
      el('div', { 'aria-label': 'Audio clip' }, {}, ''),
      el('div', { 'aria-label': 'Play video' }, {}, '')
    )
  );
  const doc = {
    body: log,
    title: 'Alice | Messenger',
    querySelector: (s) => log.querySelector(s),
    querySelectorAll: (s) => log.querySelectorAll(s),
  };
  const win = { getComputedStyle: () => ({}), innerWidth: 1280 };

  const msgs = content.extractMessagesFromContainer(log, {
    doc,
    win,
    chatName: 'Alice',
    referenceDate: new Date(2026, 2, 1, 12, 0, 0),
  });

  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].sender, 'Alice');
  assert.equal(msgs[0].isMe, false);
  assert.equal(msgs[0].timestamp, 'Feb 27, 2026, 12:56 PM');
  assert.equal(msgs[0].attachments[0].type, 'file');
  assert.equal(msgs[0].attachments[0].label, 'report.pdf');

  assert.equal(msgs[1].isMe, true);
  assert.deepEqual(
    msgs[1].attachments.map((a) => a.type).sort(),
    ['audio', 'video']
  );
});
