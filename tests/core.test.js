'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('normalizeSlug handles Vietnamese diacritics and special characters', () => {
  assert.equal(core.normalizeSlug('Nguyễn Văn Đạt (Team Dự Án)'), 'nguyen-van-dat-team-du-an');
  assert.equal(core.normalizeSlug('Đỗ Thị Ánh Tuyết 💛'), 'do-thi-anh-tuyet');
  assert.equal(core.normalizeSlug('   !!!   '), 'chat');
  assert.equal(core.normalizeSlug(''), 'chat');
});

test('sanitizeUrl and unwrapFacebookRedirect protect against XSS protocols', () => {
  assert.equal(core.sanitizeUrl('https://example.com/path?a=1'), 'https://example.com/path?a=1');
  assert.equal(core.sanitizeUrl('javascript:alert(1)'), '');
  assert.equal(core.sanitizeUrl('data:image/svg+xml;base64,PHN2Zz4=', true), '');
  assert.equal(core.sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', true), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(core.sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', false), '');

  const wrapped = 'https://l.facebook.com/l.php?u=https%3A%2F%2Fdocs.example.com%2Fguide%3Fx%3D1&h=AT0abc';
  assert.equal(core.unwrapFacebookRedirect(wrapped), 'https://docs.example.com/guide?x=1');

  const maliciousWrapped = 'https://l.facebook.com/l.php?u=javascript%3Aalert(1)';
  assert.equal(core.unwrapFacebookRedirect(maliciousWrapped), maliciousWrapped);
});

test('isTimestampDivider accurately detects Vietnamese and English dividers without false positives', () => {
  const validDividers = [
    '14:30',
    '4:11 PM',
    '09:15 SA',
    '02:30 CH',
    'Today at 4:11 PM',
    'Yesterday at 10:20 AM',
    'Hôm nay lúc 14:30',
    'Hôm qua lúc 09:05',
    'Mon 4:11 PM',
    'T2 14:30',
    'Thứ 6, 27 Tháng 2, 2026 lúc 14:30',
    '27 Thg 2, 2026 14:30',
    '14:30 27/02/2026',
    '27/02/2026 lúc 14:30',
    'Feb 27, 2026, 12:56 PM',
    'Fri, Feb 27, 2026, 12:56 PM',
    '27 Feb 2026, 14:30',
    'Chủ nhật lúc 20:00',
  ];

  for (const s of validDividers) {
    assert.equal(core.isTimestampDivider(s), true, `Expected divider: "${s}"`);
  }

  const nonDividers = [
    'Hôm nay đi ăn không?',
    '27/02 đi chơi nhé!',
    'Tối nay 14:30 gặp ở quán cà phê nha',
    'Ok bạn ơi',
    'Chúc mừng năm mới 2026!',
  ];

  for (const s of nonDividers) {
    assert.equal(core.isTimestampDivider(s), false, `Expected NOT divider: "${s}"`);
  }
});

test('parseTimestamp parses Vietnamese, English, weekday, and year-boundary dates deterministically', () => {
  // Reference: Wednesday, Jan 7, 2026, 15:00 local time
  const ref = new Date(2026, 0, 7, 15, 0, 0, 0);

  const viFull = core.parseTimestamp('Thứ 6, 27 Tháng 2, 2026 lúc 14:30', ref);
  assert.equal(new Date(viFull).getFullYear(), 2026);
  assert.equal(new Date(viFull).getMonth(), 1);
  assert.equal(new Date(viFull).getDate(), 27);
  assert.equal(new Date(viFull).getHours(), 14);
  assert.equal(new Date(viFull).getMinutes(), 30);

  const viSlash = core.parseTimestamp('14:05 27/02/2025', ref);
  assert.equal(new Date(viSlash).getFullYear(), 2025);
  assert.equal(new Date(viSlash).getMonth(), 1);
  assert.equal(new Date(viSlash).getDate(), 27);
  assert.equal(new Date(viSlash).getHours(), 14);
  assert.equal(new Date(viSlash).getMinutes(), 5);

  const viYesterday = core.parseTimestamp('Hôm qua lúc 21:15', ref);
  assert.equal(new Date(viYesterday).getFullYear(), 2026);
  assert.equal(new Date(viYesterday).getMonth(), 0);
  assert.equal(new Date(viYesterday).getDate(), 6);
  assert.equal(new Date(viYesterday).getHours(), 21);
  assert.equal(new Date(viYesterday).getMinutes(), 15);

  // Monday before Wed Jan 7, 2026 -> Mon Jan 5, 2026
  const viWeekday = core.parseTimestamp('T2 08:45', ref);
  assert.equal(new Date(viWeekday).getDate(), 5);
  assert.equal(new Date(viWeekday).getHours(), 8);
  assert.equal(new Date(viWeekday).getMinutes(), 45);

  // English full date with "at" and explicit year
  const enFull = core.parseTimestamp('February 27, 2025 at 1:16 PM', ref);
  assert.equal(new Date(enFull).getFullYear(), 2025);
  assert.equal(new Date(enFull).getMonth(), 1);
  assert.equal(new Date(enFull).getDate(), 27);
  assert.equal(new Date(enFull).getHours(), 13);
  assert.equal(new Date(enFull).getMinutes(), 16);

  // Year wrap-around: "Dec 28 at 9:00 PM" viewed on Jan 7, 2026 must be 2025-12-28
  const rollover = core.parseTimestamp('Dec 28 at 9:00 PM', ref);
  assert.equal(new Date(rollover).getFullYear(), 2025);
  assert.equal(new Date(rollover).getMonth(), 11);
  assert.equal(new Date(rollover).getDate(), 28);
  assert.equal(new Date(rollover).getHours(), 21);

  // Vietnamese SA / CH meridiem
  const viCh = core.parseTimestamp('Hôm nay 03:20 CH', ref);
  assert.equal(new Date(viCh).getHours(), 15);
  assert.equal(new Date(viCh).getMinutes(), 20);
});

test('parseAriaMetadata handles both English and Vietnamese Messenger labels', () => {
  const en = core.parseAriaMetadata('Enter, Message sent Feb 27, 2026, 12:56 PM by Alice');
  assert.equal(en.sender, 'Alice');
  assert.equal(en.timestamp, 'Feb 27, 2026, 12:56 PM');
  assert.equal(en.isMe, false);

  const vi = core.parseAriaMetadata('Enter, Tin nhắn được gửi vào 27 Tháng 2, 2026 lúc 14:30 bởi Minh');
  assert.equal(vi.sender, 'Minh');
  assert.equal(vi.timestamp, '27 Tháng 2, 2026 lúc 14:30');
  assert.equal(vi.isMe, false);

  const viMe = core.parseAriaMetadata('Bạn đã gửi lúc 14:35');
  assert.equal(viMe.sender, 'Bạn');
  assert.equal(viMe.timestamp, '14:35');
  assert.equal(viMe.isMe, true);
});

test('createMessageCollector stitches upward virtualized batches without losing duplicates or order', () => {
  const ref = new Date(2026, 2, 10, 12, 0, 0);
  const collector = core.createMessageCollector(ref);

  // Initial bottom viewport (newest messages; top message m4 initially lacks timestamp!)
  collector.addBatch(
    [
      { sender: 'Minh', isMe: false, timestamp: null, text: 'ok' },
      { sender: 'Minh', isMe: false, timestamp: '10/03/2026 10:05', text: 'ok' },
      { sender: 'You', isMe: true, timestamp: '10/03/2026 10:06', text: 'Chốt nhé' },
    ],
    'up'
  );

  // Scrolled up batch: overlaps m4 & m5, discovers m4's timestamp AND adds older m1, m2, m3
  collector.addBatch(
    [
      { sender: 'You', isMe: true, timestamp: '09/03/2026 09:00', text: 'Chào Minh' },
      { sender: 'Minh', isMe: false, timestamp: '09/03/2026 09:01', text: 'Chào bạn' },
      { sender: 'Minh', isMe: false, timestamp: '10/03/2026 10:05', text: 'ok' },
      { sender: 'Minh', isMe: false, timestamp: '10/03/2026 10:05', text: 'ok' },
    ],
    'up'
  );

  // Another upward batch with unparseable timestamps — must still stay strictly BEFORE older batch
  collector.addBatch(
    [
      { sender: 'You', isMe: true, timestamp: null, text: 'Tin cũ nhất 1' },
      { sender: 'Minh', isMe: false, timestamp: null, text: 'Tin cũ nhất 2' },
    ],
    'up'
  );

  const msgs = collector.getMessages({ referenceDate: ref });
  assert.deepEqual(
    msgs.map((m) => m.text),
    ['Tin cũ nhất 1', 'Tin cũ nhất 2', 'Chào Minh', 'Chào bạn', 'ok', 'ok', 'Chốt nhé']
  );

  // Verify m4 had its timestamp backfilled from the overlapping upward batch
  assert.equal(msgs[4].timestamp, '10/03/2026 10:05');

  // Verify maxMessages limit returns the most recent N messages in chronological order
  const limited = collector.getMessages({ maxMessages: 3, referenceDate: ref });
  assert.deepEqual(
    limited.map((m) => m.text),
    ['ok', 'ok', 'Chốt nhé']
  );
});

test('Export builders produce backward-compatible JSON, clean TXT/MD, and XSS-safe interactive HTML', () => {
  const ref = new Date(2026, 2, 10, 12, 0, 0);
  const messages = [
    core.normalizeMessage(
      {
        sender: 'Minh <script>alert(1)</script>',
        isMe: false,
        timestamp: '09/03/2026 09:00',
        text: 'Xem link "https://example.com/a?x=1&y=2" nhé!',
        images: ['https://scontent.example.com/photo1.jpg'],
        reactions: ['❤️ 2'],
      },
      ref
    ),
    core.normalizeMessage(
      {
        sender: 'You',
        isMe: true,
        timestamp: '10/03/2026 10:06',
        text: 'Đã nhận được ảnh',
        replyTo: { sender: 'Minh', text: 'Xem link...' },
        attachments: [{ type: 'file', label: 'bao-cao.pdf', url: 'https://cdn.fbsbx.com/bao-cao.pdf' }],
      },
      ref
    ),
    core.normalizeMessage(
      {
        sender: 'Minh',
        isMe: false,
        timestamp: '10/03/2026 10:07',
        text: '',
        images: ['javascript:alert(999)'],
      },
      ref
    ),
  ];

  // 1. JSON backward compatibility
  const json = JSON.parse(core.buildJsonExport(messages.slice(0, 2), { conversation: 'Nguyễn Minh' }));
  assert.equal(json.conversation, 'Nguyễn Minh');
  assert.equal(json.total, 2);
  assert.equal(json.messages[0].images[0], 'https://scontent.example.com/photo1.jpg');
  assert.equal(json.messages[1].isMe, true);
  assert.equal(json.messages[1].replyTo.sender, 'Minh');
  assert.equal(json.stats.imageCount, 1);

  // 2. TXT format
  const txt = core.buildTextExport(messages.slice(0, 2), { conversation: 'Nguyễn Minh' });
  assert.match(txt, /CUỘC TRÒ CHUYỆN: Nguyễn Minh/);
  assert.match(txt, /09\/03\/2026/);
  assert.match(txt, /↳ Trả lời Minh:/);
  assert.match(txt, /\[Hình ảnh: 1\]/);
  assert.match(txt, /\[Tệp: bao-cao\.pdf/);

  // 3. Markdown format
  const md = core.buildMarkdownExport(messages.slice(0, 2), { conversation: 'Nguyễn Minh' });
  assert.match(md, /^# 💬 Nguyễn Minh/);
  assert.match(md, /## .*10\/03\/2026/);
  assert.match(md, /\[bao-cao\.pdf\]\(https:\/\/cdn\.fbsbx\.com\/bao-cao\.pdf\)/);

  // 4. HTML format + XSS checks + embedded data URL
  const imgMap = new Map([['https://scontent.example.com/photo1.jpg', 'data:image/png;base64,AAAA']]);
  const html = core.buildHtmlExport(messages, { conversation: 'Nguyễn <b>Minh</b>' }, imgMap);
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Must escape script tags in sender');
  assert.ok(!html.includes('javascript:alert(999)'), 'Must strip javascript: image URLs');
  assert.ok(html.includes('data:image/png;base64,AAAA'), 'Must embed data URL from imgMap');
  assert.ok(
    html.includes('href="https://example.com/a?x=1&amp;y=2"'),
    'Must auto-link URL cleanly without consuming surrounding quotes'
  );
  assert.ok(html.includes('id="lightbox"'), 'Must include interactive lightbox');
  assert.ok(html.includes('id="search-input"'), 'Must include search bar');
  assert.ok(html.includes('class="date-divider"'), 'Must render date dividers');

  // Verify embedded offline viewer <script> has valid JavaScript syntax
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], 'Must include viewer script block');
  assert.doesNotThrow(() => new Function(scriptMatch[1]), 'Embedded viewer script must compile cleanly');
});

test('createMessageCollector handles zero-overlap fast jumps using timestamps and filters sinceDays', () => {
  const ref = new Date(2026, 2, 20, 12, 0, 0);
  const collector = core.createMessageCollector(ref);

  // Recent batch (March 19)
  collector.addBatch(
    [
      { sender: 'You', isMe: true, timestamp: '19/03/2026 10:00', text: 'Tin mới 1' },
      { sender: 'Minh', isMe: false, timestamp: '19/03/2026 10:01', text: 'Tin mới 2' },
    ],
    'up'
  );

  // Non-overlapping older batch (March 1)
  collector.addBatch(
    [
      { sender: 'You', isMe: true, timestamp: '01/03/2026 08:00', text: 'Tin cũ 1' },
      { sender: 'Minh', isMe: false, timestamp: '01/03/2026 08:05', text: 'Tin cũ 2' },
    ],
    'up'
  );

  const all = collector.getMessages({ referenceDate: ref });
  assert.deepEqual(
    all.map((m) => m.text),
    ['Tin cũ 1', 'Tin cũ 2', 'Tin mới 1', 'Tin mới 2']
  );

  // Filter last 7 days -> excludes March 1, keeps March 19
  const last7 = collector.getMessages({ sinceDays: 7, referenceDate: ref });
  assert.deepEqual(
    last7.map((m) => m.text),
    ['Tin mới 1', 'Tin mới 2']
  );
});
