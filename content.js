// Messenger Chat Export — Content Script v2.0
// Row-based bilingual extraction, MutationObserver-backed virtualized scrolling,
// concurrency-limited media embedding, and Shadow-DOM floating HUD.

(function (globalScope) {
  'use strict';

  const isNodeEnv = typeof module !== 'undefined' && Boolean(module.exports);

  // Prevent duplicate registration when re-injected via chrome.scripting.executeScript
  if (!isNodeEnv && globalScope.__MESSENGER_EXPORT_V2_LOADED__) {
    return;
  }
  if (!isNodeEnv) {
    globalScope.__MESSENGER_EXPORT_V2_LOADED__ = true;
  }

  const core =
    (globalScope && globalScope.MessengerExportCore) ||
    (isNodeEnv ? require('./core.js') : null);

  if (!core) {
    console.error('[Messenger Export] Missing MessengerExportCore (core.js).');
    return;
  }

  // ---- Generic UI Blacklist for Chat Name & Chrome Exclusion ----

  const CHAT_NAME_BLACKLIST = new Set([
    'notifications',
    'thông báo',
    'messenger',
    'chats',
    'đoạn chat',
    'tin nhắn',
    'facebook',
    'active now',
    'đang hoạt động',
    'end-to-end encrypted',
    'được mã hóa đầu cuối',
    'conversation information',
    'thông tin về đoạn chat',
    'search messenger',
    'tìm kiếm trên messenger',
    'new message',
    'tin nhắn mới',
  ]);

  const EXCLUDED_ANCESTOR_SELECTOR =
    'nav, aside, [role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"], [contenteditable="true"], [role="textbox"]';

  function isInsideExcludedChrome(el) {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return true;
    const threadList = el.closest(
      '[aria-label="Chats"], [aria-label="Đoạn chat"], [aria-label*="Thread list" i], [aria-label*="Danh sách đoạn chat" i]'
    );
    return Boolean(threadList);
  }

  // ---- Find Chat Container & Actual Scrollable Element ----

  function findChatContainer(doc = document) {
    const main = doc.querySelector('[role="main"]');
    const root = main || doc;

    // 1. Modern Messenger renders messages inside [role="grid"] with [role="row"]
    const grids = Array.from(root.querySelectorAll('[role="grid"]')).filter(
      (el) => !isInsideExcludedChrome(el)
    );
    if (grids.length > 0) {
      grids.sort((a, b) => b.querySelectorAll('[role="row"]').length - a.querySelectorAll('[role="row"]').length);
      if (grids[0].querySelectorAll('[role="row"]').length > 0) {
        return grids[0];
      }
    }

    // 2. Classic Messenger message list
    const log = root.querySelector('[role="log"]');
    if (log && !isInsideExcludedChrome(log)) return log;

    // 3. Known Messenger pagelet / scope markers
    const pagelet = root.querySelector('[data-pagelet="MWMessageListScrollingArea"]');
    if (pagelet) return pagelet;

    const msgTable = root.querySelector('[data-scope="messages_table"]');
    if (msgTable && msgTable.parentElement) return msgTable.parentElement;

    // 4. Heuristic inside [role="main"]: largest message-bearing container
    if (main) {
      const candidates = Array.from(main.querySelectorAll('div'))
        .filter((el) => {
          if (isInsideExcludedChrome(el)) return false;
          const rows = el.querySelectorAll('[role="row"]').length;
          const autos = el.querySelectorAll('[dir="auto"]').length;
          return rows >= 2 || autos >= 3;
        })
        .sort((a, b) => {
          const scoreA = a.querySelectorAll('[role="row"]').length * 5 + a.querySelectorAll('[dir="auto"]').length;
          const scoreB = b.querySelectorAll('[role="row"]').length * 5 + b.querySelectorAll('[dir="auto"]').length;
          return scoreB - scoreA;
        });
      if (candidates[0]) return candidates[0];
      return main;
    }

    return doc.body;
  }

  function isScrollableElement(el, win = window) {
    if (!el || el.nodeType !== 1) return false;
    const style = win.getComputedStyle ? win.getComputedStyle(el) : null;
    const oy = style ? style.overflowY : '';
    const canScroll = oy === 'auto' || oy === 'scroll' || oy === 'overlay';
    return canScroll && el.scrollHeight > el.clientHeight + 20;
  }

  function findMessageScrollable(container, doc = document, win = window) {
    const chatContainer = container || findChatContainer(doc);
    const main = doc.querySelector('[role="main"]');

    // Priority 1: container itself or its direct ancestors inside [role="main"]
    let cur = chatContainer;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      if (!isInsideExcludedChrome(cur) && isScrollableElement(cur, win)) {
        return cur;
      }
      if (main && cur === main) break;
      cur = cur.parentElement;
    }

    // Priority 2: scrollable descendants inside chatContainer or [role="main"]
    const searchRoot = main || chatContainer || doc;
    const scored = [];
    const nodes = searchRoot.querySelectorAll('div, section, main');
    for (const el of nodes) {
      if (isInsideExcludedChrome(el)) continue;
      if (!isScrollableElement(el, win)) continue;

      let score = 0;
      if (chatContainer && (el.contains(chatContainer) || chatContainer.contains(el))) score += 2500;
      if (el.querySelector('[role="row"], [data-scope="messages_table"]')) score += 1500;
      if (el.clientWidth >= 300) score += 500;
      if (el.scrollTop > 0) score += 250;
      score += Math.min(1000, (el.scrollHeight - el.clientHeight) / 8);
      scored.push({ el, score });
    }

    if (scored.length > 0) {
      scored.sort((a, b) => b.score - a.score);
      return scored[0].el;
    }

    // Priority 3: last-resort wide scrollable element on page (never narrow sidebars)
    const fallback = [];
    const minWidth = win.innerWidth ? win.innerWidth * 0.35 : 300;
    for (const el of doc.querySelectorAll('div')) {
      if (isInsideExcludedChrome(el)) continue;
      if (el.clientWidth < minWidth) continue;
      if (isScrollableElement(el, win)) {
        fallback.push(el);
      }
    }
    if (fallback.length > 0) {
      fallback.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
      return fallback[0];
    }

    return chatContainer;
  }

  function getChatName(doc = typeof document !== 'undefined' ? document : null, loc = typeof location !== 'undefined' ? location : null) {
    const selectors = [
      '[role="main"] h1[dir="auto"]',
      '[role="main"] h1',
      '[role="main"] h2[dir="auto"]',
      '[role="main"] h2',
      '[role="main"] [role="banner"] a[role="link"] span',
      'h1[dir="auto"]',
    ];

    for (const sel of selectors) {
      const els = doc.querySelectorAll(sel);
      for (const el of els) {
        if (el.closest('[role="navigation"], [role="complementary"]')) continue;
        const text = core.normalizeWhitespace(el.innerText || el.textContent || '');
        if (!text || text.length > 90) continue;
        if (CHAT_NAME_BLACKLIST.has(text.toLowerCase())) continue;
        if (core.isTimestampDivider(text) || core.isNoiseText(text)) continue;
        return text;
      }
    }

    // Fallback: document.title
    const title = core.normalizeWhitespace(doc.title || '')
      .replace(/^\(\d+\)\s*/, '')
      .replace(/\s*[|\-–]\s*(Messenger|Facebook)\s*$/i, '')
      .replace(/^(Messenger|Facebook)\s*[|\-–]\s*/i, '')
      .trim();
    if (title && title.length < 90 && !CHAT_NAME_BLACKLIST.has(title.toLowerCase())) {
      return title;
    }

    // Fallback: thread ID from URL
    if (loc && loc.pathname) {
      const m = loc.pathname.match(/\/messages\/(?:e2ee\/)?t\/([^/?#]+)/);
      if (m) return decodeURIComponent(m[1]);
    }

    return 'chat';
  }

  // ---- DOM Text, Image & Media Helpers ----

  function getTextWithEmoji(el) {
    if (!el) return '';
    let result = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        result += node.textContent || '';
      } else if (node.nodeName === 'BR') {
        result += '\n';
      } else if (node.nodeName === 'IMG') {
        const alt = node.getAttribute('alt') || '';
        // Only inline emoji/pictograph images as text
        if (/\p{Extended_Pictographic}/u.test(alt) || (alt.length <= 4 && /[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u.test(alt))) {
          result += alt;
        }
      } else if (node.nodeType === 1) {
        result += getTextWithEmoji(node);
      }
    }
    return result.trim();
  }

  function isEmojiImg(img) {
    const alt = (img.getAttribute('alt') || '').trim();
    const src = img.getAttribute('src') || img.src || '';
    if (src.includes('/images/emoji') || src.includes('emoji.php')) return true;
    if (alt && /^[\p{Extended_Pictographic}\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\s]+$/u.test(alt)) return true;
    const w = img.naturalWidth || img.offsetWidth || parseInt(img.getAttribute('width') || '0', 10);
    if (w > 0 && w <= 24 && alt) return true;
    return false;
  }

  function isAvatarImg(img, chatName) {
    const src = img.getAttribute('src') || img.src || '';
    if (!src) return false;
    const alt = core.normalizeWhitespace(img.getAttribute('alt') || '');
    const w = img.offsetWidth || img.naturalWidth || parseInt(img.getAttribute('width') || '0', 10);
    const h = img.offsetHeight || img.naturalHeight || parseInt(img.getAttribute('height') || '0', 10);

    // Messenger avatars are small square circles (14px-36px) with the user's name as alt
    if (w > 0 && w <= 42 && h > 0 && h <= 42) {
      return true;
    }
    if (alt && chatName && alt.toLowerCase() === chatName.toLowerCase() && w <= 48) {
      return true;
    }
    if (img.closest('[data-testid*="avatar" i], [aria-label*="profile" i], [aria-label*="trang cá nhân" i]')) {
      return true;
    }
    return false;
  }

  function isPhotoMessage(img, chatName) {
    if (!img) return false;
    if (isEmojiImg(img)) return false;
    if (isAvatarImg(img, chatName)) return false;

    const src = img.getAttribute('src') || img.src || '';
    if (!core.sanitizeUrl(src, true)) return false;
    if (src.includes('/rsrc.php')) return false;

    const w = img.naturalWidth || img.offsetWidth || parseInt(img.getAttribute('width') || '0', 10);
    const h = img.naturalHeight || img.offsetHeight || parseInt(img.getAttribute('height') || '0', 10);
    if ((w > 0 && w < 44) || (h > 0 && h < 44)) return false;

    return true;
  }

  function isReactionElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const label = (el.getAttribute('aria-label') || '').toLowerCase();
    if (
      label.includes('reacted') ||
      label.includes('reaction') ||
      label.includes('đã bày tỏ cảm xúc') ||
      label.includes('cảm xúc')
    ) {
      return true;
    }
    return false;
  }

  function isActionToolbarButton(el) {
    const btn = el.closest ? el.closest('[role="button"], button') : null;
    if (!btn) return false;
    const label = core.normalizeWhitespace(btn.getAttribute('aria-label') || btn.textContent || '');
    if (!label) return false;
    return core.isNoiseText(label) || /^(reply|react|more|forward|remove|trả lời|bày tỏ cảm xúc|xem thêm|chuyển tiếp|gỡ)$/i.test(label);
  }

  function parseRgb(colorStr) {
    if (!colorStr) return null;
    const m = colorStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return null;
    const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
    if (a === 0) return null;
    return { r: parseInt(m[1], 10), g: parseInt(m[2], 10), b: parseInt(m[3], 10), a };
  }

  function detectAccentBackground(el, win = window) {
    if (!el || !win.getComputedStyle) return false;
    let cur = el;
    for (let depth = 0; depth < 5 && cur; depth++) {
      const style = win.getComputedStyle(cur);
      if (style) {
        if (style.backgroundImage && style.backgroundImage.includes('gradient')) {
          return true;
        }
        const rgb = parseRgb(style.backgroundColor);
        if (rgb) {
          const max = Math.max(rgb.r, rgb.g, rgb.b);
          const min = Math.min(rgb.r, rgb.g, rgb.b);
          // Outgoing bubbles have saturated accent colors (blue, purple, pink, teal, etc.)
          // Incoming bubbles are neutral gray/white/dark-gray (max - min <= 25)
          if (max - min >= 42) return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function detectGeometricSide(targetEl, containerRect) {
    if (!targetEl || !containerRect || !targetEl.getBoundingClientRect) return null;
    if (containerRect.width < 120) return null;
    const rect = targetEl.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.width > containerRect.width * 0.85) return null;

    const leftGap = rect.left - containerRect.left;
    const rightGap = containerRect.right - rect.right;
    if (leftGap > rightGap + 36) return true; // right-aligned -> me
    if (rightGap > leftGap + 36) return false; // left-aligned -> them
    return null;
  }

  // ---- Row-Level Message Extractor ----

  function getMessageRows(container) {
    const allRows = Array.from(container.querySelectorAll('[role="row"]')).filter(
      (r) => !isInsideExcludedChrome(r)
    );
    if (allRows.length === 0) return [];

    // Keep outermost message-level rows
    const topRows = allRows.filter((r) => {
      const parentRow = r.parentElement ? r.parentElement.closest('[role="row"]') : null;
      return !parentRow || !container.contains(parentRow);
    });

    // If Messenger wrapped the whole list inside 1-2 structural outer rows, unwrap one level
    if (topRows.length <= 2 && allRows.length > topRows.length * 2) {
      const leafRows = allRows.filter((r) => !r.querySelector('[role="row"]'));
      if (leafRows.length > topRows.length) return leafRows;
    }

    return topRows;
  }

  function extractMediaFromRow(row, chatName) {
    const images = [];
    const seenImgs = new Set();
    const attachments = [];
    let avatarSender = null;
    let firstMediaEl = null;

    for (const img of row.querySelectorAll('img')) {
      if (isEmojiImg(img)) continue;

      if (isAvatarImg(img, chatName)) {
        const alt = core.normalizeWhitespace(img.getAttribute('alt') || '');
        if (alt && alt.length < 70 && !core.isNoiseText(alt) && !/^(you|bạn)$/i.test(alt)) {
          avatarSender = alt;
        }
        continue;
      }

      if (isPhotoMessage(img, chatName)) {
        const src = img.getAttribute('src') || img.src || '';
        if (src && !seenImgs.has(src)) {
          seenImgs.add(src);
          images.push(src);
          if (!firstMediaEl) firstMediaEl = img;
        }
      }
    }

    // Videos
    for (const video of row.querySelectorAll('video')) {
      const src = video.getAttribute('src') || video.currentSrc || '';
      const poster = video.getAttribute('poster') || '';
      if (poster && core.sanitizeUrl(poster, false) && !seenImgs.has(poster)) {
        seenImgs.add(poster);
        images.push(poster);
      }
      attachments.push({ type: 'video', label: 'Video', url: core.sanitizeUrl(src, false) });
      if (!firstMediaEl) firstMediaEl = video;
    }
    if (attachments.every((a) => a.type !== 'video')) {
      const videoTrigger = row.querySelector('[aria-label*="Play video" i], [aria-label*="Phát video" i], [aria-label="Video"]');
      if (videoTrigger) {
        attachments.push({ type: 'video', label: 'Video', url: '' });
        if (!firstMediaEl) firstMediaEl = videoTrigger;
      }
    }

    // Audio / voice messages
    for (const audio of row.querySelectorAll('audio')) {
      const src = audio.getAttribute('src') || audio.currentSrc || '';
      attachments.push({ type: 'audio', label: 'Tin nhắn thoại', url: core.sanitizeUrl(src, false) });
      if (!firstMediaEl) firstMediaEl = audio;
    }
    if (attachments.every((a) => a.type !== 'audio')) {
      const audioEl = row.querySelector(
        '[aria-label*="voice message" i], [aria-label*="audio clip" i], [aria-label*="tin nhắn thoại" i], [aria-label*="clip âm thanh" i]'
      );
      if (audioEl) {
        attachments.push({ type: 'audio', label: 'Tin nhắn thoại', url: '' });
        if (!firstMediaEl) firstMediaEl = audioEl;
      }
    }

    // Files & shared links
    for (const link of row.querySelectorAll('a[href]')) {
      const rawHref = link.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
      if (isActionToolbarButton(link)) continue;

      const resolved = core.unwrapFacebookRedirect(rawHref);
      if (!resolved) continue;

      // Skip internal messenger UI navigation links (profile/thread links)
      const isInternalFb = /^https?:\/\/(www\.|m\.)?(messenger\.com|facebook\.com)\/(messages|profile\.php)/i.test(resolved);
      const isFileHost = link.hasAttribute('download') || /cdn\.fbsbx\.com|fbcdn\.net\/v\/.*dl=1/i.test(resolved);

      if (isFileHost) {
        const label = core.normalizeWhitespace(link.getAttribute('download') || link.textContent || '') || 'Tệp đính kèm';
        attachments.push({ type: 'file', label, url: resolved });
        if (!firstMediaEl) firstMediaEl = link;
      } else if (!isInternalFb) {
        const label = core.normalizeWhitespace(link.textContent || '') || resolved;
        attachments.push({ type: 'link', label: label.slice(0, 120), url: resolved });
        if (!firstMediaEl) firstMediaEl = link;
      }
    }

    return { images, attachments, avatarSender, firstMediaEl };
  }

  function extractReactionsFromRow(row) {
    const reactions = [];
    const ignoredReactionEls = new Set();

    const candidates = row.querySelectorAll(
      '[aria-label*="reacted" i], [aria-label*="reaction" i], [aria-label*="bày tỏ cảm xúc" i], [aria-label*="cảm xúc" i]'
    );
    for (const el of candidates) {
      if (isActionToolbarButton(el)) continue;
      const text = getTextWithEmoji(el);
      if (text && /\p{Extended_Pictographic}/u.test(text) && text.length <= 24) {
        reactions.push(text);
        ignoredReactionEls.add(el);
      }
    }

    return { reactions, ignoredReactionEls };
  }

  function extractRowAriaAndHeadings(row) {
    let sender = null;
    let timestamp = null;
    let explicitIsMe = null;
    let id = null;

    // Message DOM ID if available
    const idHolder = row.hasAttribute('data-mid')
      ? row
      : row.querySelector('[data-mid], [id^="mid."]');
    if (idHolder) {
      id = idHolder.getAttribute('data-mid') || idHolder.getAttribute('id') || null;
    }

    // Check headings / screen-reader markers (Messenger puts <h4>You sent</h4> or <h4>Bạn đã gửi</h4>)
    for (const heading of row.querySelectorAll('h3, h4, h5, span[class], div[role="heading"]')) {
      if (heading.querySelector('[dir="auto"]')) continue;
      const t = core.normalizeWhitespace(heading.textContent || '');
      if (!t || t.length > 80) continue;

      if (/^(you sent|bạn đã gửi)/i.test(t)) {
        explicitIsMe = true;
      } else if (/^you replied to /i.test(t) || /^bạn đã trả lời /i.test(t)) {
        explicitIsMe = true;
      }
    }

    // Check aria-label / abbr[title] / <time>
    const metaNodes = [row, ...row.querySelectorAll('[aria-label], abbr[title], time, [data-tooltip-content]')];
    for (const node of metaNodes) {
      if (isReactionElement(node)) continue;

      const abbrTitle = node.getAttribute && node.getAttribute('title');
      if (node.tagName === 'ABBR' && abbrTitle && !timestamp) {
        timestamp = abbrTitle;
      }

      const dtAttr = node.tagName === 'TIME' ? (node.getAttribute('datetime') || node.textContent) : null;
      if (dtAttr && !timestamp && (core.isTimestampDivider(dtAttr) || core.parseTimestamp(dtAttr) > 0)) {
        timestamp = dtAttr;
      }

      const tooltip = node.getAttribute && node.getAttribute('data-tooltip-content');
      if (tooltip && !timestamp && core.isTimestampDivider(tooltip)) {
        timestamp = tooltip;
      }

      const label = node.getAttribute && node.getAttribute('aria-label');
      if (label) {
        const parsed = core.parseAriaMetadata(label);
        if (parsed.timestamp && !timestamp) timestamp = parsed.timestamp;
        if (parsed.sender && !sender) sender = parsed.sender;
        if (parsed.isMe !== null && explicitIsMe === null) explicitIsMe = parsed.isMe;
      }
    }

    return { sender, timestamp, explicitIsMe, id };
  }

  function extractMessagesFromContainer(container, opts = {}) {
    if (!container) return [];
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || (typeof window !== 'undefined' ? window : {});
    const loc = opts.loc || (typeof location !== 'undefined' ? location : null);
    const refDate = opts.referenceDate || new Date();
    const chatName = opts.chatName || getChatName(doc, loc);
    const containerRect = container.getBoundingClientRect ? container.getBoundingClientRect() : null;

    const rows = getMessageRows(container);
    if (rows.length === 0) {
      return extractFallbackMessages(container, { doc, win, refDate, chatName, containerRect });
    }

    const messages = [];
    let currentDateContext = null;
    let currentTimestamp = null;
    let lastSender = null;
    let lastIsMe = null;

    for (const row of rows) {
      const { images, attachments, avatarSender, firstMediaEl } = extractMediaFromRow(row, chatName);
      const { reactions, ignoredReactionEls } = extractReactionsFromRow(row);
      const rowMeta = extractRowAriaAndHeadings(row);

      // Collect leaf text nodes inside [dir="auto"], or direct text if row is a plain date divider
      const dirAutoEls = Array.from(row.querySelectorAll('[dir="auto"]')).filter((el) => {
        if (el.querySelector('[dir="auto"]')) return false;
        if (isInsideExcludedChrome(el)) return false;
        if (isActionToolbarButton(el)) return false;
        for (const rEl of ignoredReactionEls) {
          if (rEl === el || rEl.contains(el)) return false;
        }
        return true;
      });

      const rawRowText = core.normalizeWhitespace(getTextWithEmoji(row));

      // Standalone Date/Time Divider row (no media, text is a timestamp divider)
      if (images.length === 0 && attachments.length === 0) {
        const dividerCandidate =
          dirAutoEls.length === 1
            ? core.normalizeWhitespace(getTextWithEmoji(dirAutoEls[0]))
            : rawRowText;

        if (dividerCandidate && core.isTimestampDivider(dividerCandidate)) {
          currentTimestamp = dividerCandidate;
          if (!core.isTimeOnlyString(dividerCandidate)) {
            currentDateContext = dividerCandidate;
          }
          continue;
        }
      }

      let rowTimestamp = rowMeta.timestamp;
      let detectedSender = rowMeta.sender;
      let explicitIsMe = rowMeta.explicitIsMe;
      let replyHeader = null;
      let replyTo = null;
      const bodyParts = [];
      let primaryBubbleEl = null;

      // Inspect dir="auto" text fragments in order
      const candidateBlocks = [];
      for (const el of dirAutoEls) {
        const text = getTextWithEmoji(el);
        if (!text) continue;
        candidateBlocks.push({ el, text });
      }

      for (let idx = 0; idx < candidateBlocks.length; idx++) {
        const { el, text } = candidateBlocks[idx];
        const clean = core.normalizeWhitespace(text);

        // Reply indicator line ("You replied to Minh", "Bạn đã trả lời...")
        const parsedReply = core.parseReplyHeader(clean);
        if (parsedReply) {
          replyHeader = parsedReply;
          if (/^(you|bạn)\s/i.test(clean)) explicitIsMe = true;
          continue;
        }

        // Inline timestamp divider inside row
        if (core.isTimestampDivider(clean)) {
          if (!rowTimestamp) rowTimestamp = clean;
          if (!core.isTimeOnlyString(clean)) currentDateContext = clean;
          continue;
        }

        // Pure UI noise
        if (core.isNoiseText(clean)) {
          if (/^(you sent|bạn đã gửi)/i.test(clean)) explicitIsMe = true;
          continue;
        }

        // Standalone sender header above bubble (e.g. in group chat or before message)
        const remainingCount = candidateBlocks.length - idx - 1;
        const hasMoreContent = remainingCount > 0 || images.length > 0 || attachments.length > 0;
        const isHeadingTag = Boolean(el.closest('h1, h2, h3, h4, h5'));
        if (hasMoreContent && clean.length < 60 && !replyHeader) {
          if (isHeadingTag || (avatarSender && clean.toLowerCase() === avatarSender.toLowerCase()) || clean === chatName) {
            if (!detectedSender && !/^(you|bạn)$/i.test(clean)) detectedSender = clean;
            continue;
          }
        }

        // If we just saw a reply header and there is STILL another text or media block after this one,
        // then this block is the quoted original message!
        if (replyHeader && !replyTo && (remainingCount > 0 || images.length > 0 || attachments.length > 0)) {
          replyTo = { sender: replyHeader.target || '', text };
          continue;
        }

        bodyParts.push(text);
        if (!primaryBubbleEl) primaryBubbleEl = el;
      }

      const bodyText = bodyParts.join('\n').trim();

      // Remove link attachments whose URL is already verbatim in bodyText
      const filteredAttachments = attachments.filter((att) => {
        if (att.type !== 'link') return true;
        if (!att.url) return false;
        return !bodyText.includes(att.url);
      });

      // Handle system / call notices
      if (images.length === 0 && filteredAttachments.length === 0 && !replyTo) {
        const sysCandidate = bodyText || rawRowText;
        if (sysCandidate && core.isSystemNotice(sysCandidate)) {
          const resolvedTs = core.combineDateAndTime(currentDateContext, rowTimestamp || currentTimestamp, refDate);
          messages.push(
            core.normalizeMessage(
              {
                id: rowMeta.id,
                type: 'system',
                sender: null,
                isMe: false,
                timestamp: resolvedTs.timestamp,
                timestampMs: resolvedTs.timestampMs,
                text: sysCandidate,
                images: [],
                attachments: [],
                reactions: [],
                replyTo: null,
              },
              refDate
            )
          );
          continue;
        }
      }

      // Skip rows with no actual message content
      if (!bodyText && images.length === 0 && filteredAttachments.length === 0 && !replyTo) {
        continue;
      }

      // Multi-strategy sender / isMe resolution
      let isMe = null;
      if (explicitIsMe !== null) {
        isMe = explicitIsMe;
      } else if (avatarSender) {
        isMe = false;
      } else {
        const targetEl = primaryBubbleEl || firstMediaEl;
        const geoSide = detectGeometricSide(targetEl, containerRect);
        if (geoSide !== null) {
          isMe = geoSide;
        } else if (targetEl && detectAccentBackground(targetEl, win)) {
          isMe = true;
        } else if (detectedSender && !/^(you|bạn)$/i.test(detectedSender)) {
          isMe = false;
        } else if (lastIsMe !== null) {
          isMe = lastIsMe;
        } else {
          isMe = false;
        }
      }

      const sender = isMe
        ? 'You'
        : detectedSender || avatarSender || (lastIsMe === false ? lastSender : null) || chatName;

      lastIsMe = isMe;
      if (!isMe && sender) lastSender = sender;

      const effectiveRawTs = rowTimestamp || currentTimestamp;
      const resolvedTs = core.combineDateAndTime(currentDateContext, effectiveRawTs, refDate);
      if (resolvedTs.timestamp) {
        currentTimestamp = resolvedTs.timestamp;
      }

      messages.push(
        core.normalizeMessage(
          {
            id: rowMeta.id,
            sender,
            isMe,
            timestamp: resolvedTs.timestamp,
            timestampMs: resolvedTs.timestampMs,
            text: bodyText,
            images,
            attachments: filteredAttachments,
            reactions,
            replyTo,
            type: 'message',
          },
          refDate
        )
      );
    }

    return messages;
  }

  // Fallback for DOM structures without [role="row"]
  function extractFallbackMessages(container, { win, refDate, chatName, containerRect }) {
    const allEls = Array.from(container.querySelectorAll('[dir="auto"]')).filter((el) => {
      if (el.querySelector('[dir="auto"]')) return false;
      if (isInsideExcludedChrome(el)) return false;
      if (isActionToolbarButton(el)) return false;
      return true;
    });

    const messages = [];
    let currentDateContext = null;
    let currentTimestamp = null;
    let lastSender = null;

    for (const el of allEls) {
      const text = getTextWithEmoji(el);
      if (!text) continue;

      if (core.isTimestampDivider(text)) {
        currentTimestamp = text;
        if (!core.isTimeOnlyString(text)) currentDateContext = text;
        continue;
      }
      if (core.isNoiseText(text) || text === chatName) continue;

      let sender = null;
      let timestamp = null;
      let explicitIsMe = null;
      let images = [];

      let probe = el.parentElement;
      for (let i = 0; i < 10 && probe && probe !== container; i++) {
        const meta = extractRowAriaAndHeadings(probe);
        if (meta.timestamp && !timestamp) timestamp = meta.timestamp;
        if (meta.sender && !sender) sender = meta.sender;
        if (meta.explicitIsMe !== null && explicitIsMe === null) explicitIsMe = meta.explicitIsMe;
        if (images.length === 0) {
          images = Array.from(probe.querySelectorAll('img'))
            .filter((img) => isPhotoMessage(img, chatName))
            .map((img) => img.getAttribute('src') || img.src || '')
            .filter(Boolean);
        }
        if (timestamp || sender || explicitIsMe !== null) break;
        probe = probe.parentElement;
      }

      const geoSide = detectGeometricSide(el, containerRect);
      const isMe =
        explicitIsMe !== null
          ? explicitIsMe
          : geoSide !== null
          ? geoSide
          : detectAccentBackground(el, win);

      if (!isMe && sender) lastSender = sender;
      const finalSender = isMe ? 'You' : sender || lastSender || chatName;
      const resolvedTs = core.combineDateAndTime(currentDateContext, timestamp || currentTimestamp, refDate);

      messages.push(
        core.normalizeMessage(
          {
            sender: finalSender,
            isMe,
            timestamp: resolvedTs.timestamp,
            timestampMs: resolvedTs.timestampMs,
            text,
            images,
            attachments: [],
            reactions: [],
            replyTo: null,
            type: core.isSystemNotice(text) && images.length === 0 ? 'system' : 'message',
          },
          refDate
        )
      );
    }

    return messages;
  }

  // Export extractor immediately when loaded in Node.js for unit/DOM tests
  if (isNodeEnv) {
    module.exports = {
      findChatContainer,
      findMessageScrollable,
      getChatName,
      extractMessagesFromContainer,
      isPhotoMessage,
      getTextWithEmoji,
    };
    return;
  }

  // ---- Browser Runtime: State, Floating HUD, Smart Scroller, Export & Messaging ----

  const jobState = {
    status: 'idle', // idle | scrolling | downloading_images | exporting | done | cancelled | error
    mode: null,
    format: 'html',
    chatName: '',
    collectedCount: 0,
    scrollSteps: 0,
    oldestTimestamp: '',
    oldestTimestampMs: 0,
    imageDone: 0,
    imageTotal: 0,
    warning: '',
    error: '',
    lastFilename: '',
    startedAt: 0,
  };

  let stopRequested = false;
  let cancelRequested = false;
  let hudAutoHideTimer = null;

  function getPublicStatus() {
    return { ...jobState };
  }

  function broadcastProgress() {
    updateHud();
    try {
      chrome.runtime.sendMessage({
        action: 'job_progress',
        status: getPublicStatus(),
      });
      // Legacy action for backward compatibility
      if (jobState.status === 'scrolling') {
        chrome.runtime.sendMessage({ action: 'scroll_progress' });
      }
    } catch (_) {
      // Popup closed — HUD on page still shows progress
    }
  }

  // ---- Shadow-DOM Floating HUD ----

  let hudHost = null;
  let hudShadow = null;
  let hudMinimized = false;

  function ensureHud() {
    if (hudHost && document.documentElement.contains(hudHost)) return hudShadow;

    hudHost = document.createElement('div');
    hudHost.id = 'msgr-export-hud-host';
    hudHost.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;font-family:initial;';
    hudShadow = hudHost.attachShadow({ mode: 'open' });

    hudShadow.innerHTML = `
      <style>
        *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
        .card{
          width:300px;background:rgba(24,25,26,.95);color:#e4e6eb;
          border:1px solid rgba(255,255,255,.12);border-radius:14px;
          box-shadow:0 12px 32px rgba(0,0,0,.45);backdrop-filter:blur(10px);
          padding:12px 14px;font-size:12.5px;
        }
        .card.mini{width:auto;padding:8px 12px;cursor:pointer;display:flex;align-items:center;gap:8px}
        .head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px}
        .title{display:flex;align-items:center;gap:7px;font-weight:700;font-size:13px}
        .dot{width:8px;height:8px;border-radius:50%;background:#0866ff;flex-shrink:0}
        .dot.pulse{animation:pulse 1.2s infinite}
        .dot.ok{background:#31a24c}
        .dot.err{background:#f02849}
        @keyframes pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.85)}}
        .mini-btn{
          background:transparent;border:none;color:#b0b3b8;cursor:pointer;
          font-size:15px;line-height:1;padding:2px 5px;border-radius:6px;
        }
        .mini-btn:hover{background:rgba(255,255,255,.1);color:#fff}
        .line{color:#b0b3b8;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .line b{color:#fff}
        .bar-track{height:5px;border-radius:99px;background:#3a3b3c;overflow:hidden;margin:8px 0}
        .bar-fill{height:100%;background:linear-gradient(90deg,#0866ff,#45bd62);width:30%;transition:width .25s}
        .bar-fill.indet{width:45%;animation:slide 1.3s ease-in-out infinite}
        @keyframes slide{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
        .warn{color:#f7b928;font-size:11.5px;margin:4px 0 6px;line-height:1.35}
        .actions{display:flex;gap:6px;margin-top:8px}
        button.act{
          flex:1;padding:6px 9px;border:none;border-radius:8px;font-size:12px;
          font-weight:600;cursor:pointer;transition:opacity .15s;
        }
        button.act:hover{opacity:.9}
        .btn-export{background:#0866ff;color:#fff}
        .btn-cancel{background:#3a3b3c;color:#e4e6eb}
        .btn-close{background:#3a3b3c;color:#e4e6eb}
      </style>
      <div class="card" id="hud-card">
        <div class="head">
          <div class="title"><span class="dot pulse" id="hud-dot"></span><span id="hud-title">Messenger Export</span></div>
          <button class="mini-btn" id="hud-toggle" title="Thu gọn / Mở rộng">—</button>
        </div>
        <div id="hud-body">
          <div class="line" id="hud-stat">Đang khởi tạo...</div>
          <div class="line" id="hud-sub"></div>
          <div class="bar-track" id="hud-bar-track"><div class="bar-fill indet" id="hud-bar"></div></div>
          <div class="warn" id="hud-warn" style="display:none"></div>
          <div class="actions" id="hud-actions">
            <button class="act btn-export" id="hud-stop">Dừng &amp; Xuất ngay</button>
            <button class="act btn-cancel" id="hud-cancel">Hủy</button>
          </div>
        </div>
      </div>
    `;

    hudShadow.getElementById('hud-toggle').addEventListener('click', (e) => {
      e.stopPropagation();
      hudMinimized = !hudMinimized;
      updateHud();
    });
    hudShadow.getElementById('hud-card').addEventListener('click', () => {
      if (hudMinimized) {
        hudMinimized = false;
        updateHud();
      }
    });
    hudShadow.getElementById('hud-stop').addEventListener('click', (e) => {
      e.stopPropagation();
      stopRequested = true;
      updateHud();
    });
    hudShadow.getElementById('hud-cancel').addEventListener('click', (e) => {
      e.stopPropagation();
      if (jobState.status === 'error' || jobState.status === 'done') {
        jobState.status = 'idle';
        removeHud();
        return;
      }
      cancelRequested = true;
      stopRequested = true;
      updateHud();
    });

    document.documentElement.appendChild(hudHost);
    return hudShadow;
  }

  function removeHud() {
    clearTimeout(hudAutoHideTimer);
    if (hudHost && hudHost.parentNode) {
      hudHost.parentNode.removeChild(hudHost);
    }
    hudHost = null;
    hudShadow = null;
    hudMinimized = false;
  }

  function updateHud() {
    clearTimeout(hudAutoHideTimer);
    if (jobState.status === 'idle' || jobState.status === 'cancelled') {
      removeHud();
      return;
    }

    const shadow = ensureHud();
    const card = shadow.getElementById('hud-card');
    const body = shadow.getElementById('hud-body');
    const dot = shadow.getElementById('hud-dot');
    const title = shadow.getElementById('hud-title');
    const toggle = shadow.getElementById('hud-toggle');
    const stat = shadow.getElementById('hud-stat');
    const sub = shadow.getElementById('hud-sub');
    const barTrack = shadow.getElementById('hud-bar-track');
    const bar = shadow.getElementById('hud-bar');
    const warn = shadow.getElementById('hud-warn');
    const actions = shadow.getElementById('hud-actions');
    const stopBtn = shadow.getElementById('hud-stop');
    const cancelBtn = shadow.getElementById('hud-cancel');

    card.classList.toggle('mini', hudMinimized);
    body.style.display = hudMinimized ? 'none' : 'block';
    toggle.textContent = hudMinimized ? '+' : '—';

    if (jobState.status === 'scrolling') {
      dot.className = 'dot pulse';
      title.textContent = hudMinimized
        ? `Đang cuộn: ${jobState.collectedCount.toLocaleString('vi-VN')} tin`
        : (stopRequested ? 'Đang hoàn tất để xuất...' : 'Đang tải lịch sử chat...');
      stat.innerHTML = `Đã thu thập: <b>${jobState.collectedCount.toLocaleString('vi-VN')}</b> tin nhắn`;
      sub.textContent = jobState.oldestTimestamp
        ? `Mốc cũ nhất: ${jobState.oldestTimestamp}`
        : `Đang quét lượt ${jobState.scrollSteps}...`;
      barTrack.style.display = 'block';
      bar.className = 'bar-fill indet';
      bar.style.width = '';
      actions.style.display = 'flex';
      stopBtn.style.display = '';
      stopBtn.disabled = stopRequested;
      stopBtn.textContent = stopRequested ? 'Đang dừng...' : 'Dừng & Xuất ngay';
      cancelBtn.textContent = 'Hủy';
    } else if (jobState.status === 'downloading_images') {
      dot.className = 'dot pulse';
      const pct = jobState.imageTotal > 0 ? Math.round((jobState.imageDone / jobState.imageTotal) * 100) : 0;
      title.textContent = hudMinimized ? `Tải ảnh: ${pct}%` : 'Đang nhúng ảnh vào HTML...';
      stat.innerHTML = `Ảnh: <b>${jobState.imageDone}/${jobState.imageTotal}</b> (${pct}%)`;
      sub.textContent = `Tổng ${jobState.collectedCount.toLocaleString('vi-VN')} tin nhắn`;
      barTrack.style.display = 'block';
      bar.className = 'bar-fill';
      bar.style.width = `${pct}%`;
      actions.style.display = 'flex';
      stopBtn.style.display = 'none';
      cancelBtn.textContent = 'Hủy';
    } else if (jobState.status === 'exporting') {
      dot.className = 'dot pulse';
      title.textContent = 'Đang tạo file xuất...';
      stat.innerHTML = `Đang đóng gói <b>${jobState.collectedCount.toLocaleString('vi-VN')}</b> tin nhắn`;
      sub.textContent = '';
      barTrack.style.display = 'block';
      bar.className = 'bar-fill indet';
      actions.style.display = 'none';
    } else if (jobState.status === 'done') {
      dot.className = 'dot ok';
      title.textContent = 'Xuất thành công!';
      stat.innerHTML = `Đã xuất <b>${jobState.collectedCount.toLocaleString('vi-VN')}</b> tin nhắn`;
      sub.textContent = jobState.lastFilename || '';
      barTrack.style.display = 'none';
      actions.style.display = 'none';
      hudAutoHideTimer = setTimeout(() => {
        if (jobState.status === 'done') removeHud();
      }, 6000);
    } else if (jobState.status === 'error') {
      dot.className = 'dot err';
      title.textContent = 'Có lỗi xảy ra';
      stat.textContent = jobState.error || 'Không thể xuất cuộc trò chuyện.';
      sub.textContent = '';
      barTrack.style.display = 'none';
      actions.style.display = 'flex';
      stopBtn.style.display = 'none';
      cancelBtn.textContent = 'Đóng';
    }

    if (jobState.warning) {
      warn.style.display = 'block';
      warn.textContent = jobState.warning;
    } else {
      warn.style.display = 'none';
    }
  }

  // ---- Utilities: Sleep, Spinner & End-of-Chat Detection ----

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function hasLoadingSpinner(container) {
    if (!container) return false;
    const spinner = container.querySelector('[role="progressbar"], [aria-busy="true"]');
    if (!spinner) return false;
    const rect = spinner.getBoundingClientRect ? spinner.getBoundingClientRect() : null;
    return !rect || (rect.width > 0 && rect.height > 0);
  }

  function isBeginningOfChatVisible(container, scrollable) {
    if (!container || !scrollable || scrollable.scrollTop > 20) return false;
    if (hasLoadingSpinner(container)) return false;

    const topText = core.normalizeWhitespace(
      Array.from(container.querySelectorAll('[dir="auto"], h1, h2, h3, span'))
        .slice(0, 12)
        .map((el) => el.textContent || '')
        .join(' ')
    );

    return /(you're friends on facebook|you're connected on messenger|conversation started|các bạn là bạn bè trên facebook|các bạn đã kết nối trên messenger|cuộc trò chuyện đã bắt đầu)/i.test(
      topText
    );
  }

  function detectE2eeWarning(container) {
    if (location.pathname.includes('/e2ee/')) {
      return 'Đoạn chat mã hóa đầu cuối (E2EE): chỉ xuất được lịch sử đã đồng bộ trên trình duyệt này.';
    }
    if (!container) return '';
    const txt = (container.textContent || '').slice(0, 2000);
    if (/(messages and calls are secured with end-to-end encryption|tin nhắn và cuộc gọi được bảo mật bằng tính năng mã hóa đầu cuối)/i.test(txt)) {
      return 'Đoạn chat mã hóa đầu cuối (E2EE): chỉ xuất được lịch sử đã đồng bộ trên trình duyệt này.';
    }
    return '';
  }

  // ---- Concurrency-Limited Image Fetcher & File Download ----

  async function fetchAsDataURL(url, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { credentials: 'include', signal: controller.signal });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchImagesPool(urls, concurrency = 5, onProgress) {
    const unique = Array.from(new Set(urls.filter((u) => core.sanitizeUrl(u, false))));
    const imgMap = new Map();
    if (unique.length === 0) return imgMap;

    let cursor = 0;
    let done = 0;

    async function worker() {
      while (cursor < unique.length && !cancelRequested) {
        const idx = cursor++;
        const url = unique[idx];
        const dataUrl = await fetchAsDataURL(url, 10000);
        if (dataUrl) imgMap.set(url, dataUrl);
        done++;
        if (onProgress) onProgress(done, unique.length);
      }
    }

    const poolSize = Math.min(concurrency, unique.length);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));
    return imgMap;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        document.body.removeChild(a);
      } catch (_) {}
      URL.revokeObjectURL(url);
    }, 1000);
  }

  async function performExport(messages, format, options = {}) {
    const name = getChatName();
    const dateStamp = new Date().toISOString().slice(0, 10);
    const suffix = options.full ? '-full-' : '-';
    const baseName = core.normalizeSlug(name) + suffix + dateStamp;
    const meta = {
      conversation: name,
      exportedAt: new Date().toISOString(),
      exportedAtDisplay: new Date().toLocaleString('vi-VN'),
    };

    const fmt = format || 'html';
    let filename = baseName + '.txt';

    if (fmt === 'json') {
      jobState.status = 'exporting';
      broadcastProgress();
      const jsonStr = core.buildJsonExport(messages, meta);
      filename = baseName + '.json';
      triggerDownload(new Blob([jsonStr], { type: 'application/json;charset=utf-8' }), filename);
    } else if (fmt === 'md') {
      jobState.status = 'exporting';
      broadcastProgress();
      const mdStr = core.buildMarkdownExport(messages, meta);
      filename = baseName + '.md';
      triggerDownload(new Blob([mdStr], { type: 'text/markdown;charset=utf-8' }), filename);
    } else if (fmt === 'html') {
      const embedImages = options.embedImages !== false;
      let imgMap = new Map();

      if (embedImages) {
        const allUrls = messages.flatMap((m) => m.images || []);
        const uniqueCount = new Set(allUrls).size;
        if (uniqueCount > 0) {
          jobState.status = 'downloading_images';
          jobState.imageDone = 0;
          jobState.imageTotal = uniqueCount;
          broadcastProgress();

          imgMap = await fetchImagesPool(allUrls, 5, (done, total) => {
            jobState.imageDone = done;
            jobState.imageTotal = total;
            if (done === total || done % 2 === 0) broadcastProgress();
          });
        }
      }

      if (cancelRequested) return null;

      jobState.status = 'exporting';
      broadcastProgress();
      const htmlStr = core.buildHtmlExport(messages, meta, imgMap);
      filename = baseName + '.html';
      triggerDownload(new Blob([htmlStr], { type: 'text/html;charset=utf-8' }), filename);
    } else {
      jobState.status = 'exporting';
      broadcastProgress();
      const txtStr = core.buildTextExport(messages, meta);
      filename = baseName + '.txt';
      triggerDownload(new Blob([txtStr], { type: 'text/plain;charset=utf-8' }), filename);
    }

    return filename;
  }

  // ---- Smart Virtualization-Safe Auto-Scroll Job ----

  async function runScrollAndExport(msg) {
    if (jobState.status === 'scrolling' || jobState.status === 'downloading_images' || jobState.status === 'exporting') {
      return { alreadyRunning: true, count: jobState.collectedCount };
    }

    stopRequested = false;
    cancelRequested = false;

    const container = findChatContainer();
    const scrollable = findMessageScrollable(container);
    const chatName = getChatName();
    const format = msg.format || 'html';
    const embedImages = msg.embedImages !== false;
    const sinceDays = Number(msg.sinceDays) || 0;
    const maxMessages = Number(msg.maxMessages) || 0;
    const cutoffMs = sinceDays > 0 ? Date.now() - sinceDays * 24 * 60 * 60 * 1000 : 0;

    Object.assign(jobState, {
      status: 'scrolling',
      mode: 'scroll_and_export',
      format,
      chatName,
      collectedCount: 0,
      scrollSteps: 0,
      oldestTimestamp: '',
      oldestTimestampMs: 0,
      imageDone: 0,
      imageTotal: 0,
      warning: detectE2eeWarning(container),
      error: '',
      lastFilename: '',
      startedAt: Date.now(),
    });

    const collector = core.createMessageCollector(new Date());

    const captureNow = () => {
      const batch = extractMessagesFromContainer(findChatContainer(), { chatName });
      const res = collector.addBatch(batch, 'up');
      const stats = collector.getStats();
      jobState.collectedCount = stats.count;
      jobState.oldestTimestamp = stats.oldestTimestamp;
      jobState.oldestTimestampMs = stats.oldestTimestampMs;
      return { ...res, stats };
    };

    // Continuous MutationObserver so virtualized chunks are captured before React unmounts them
    let mutationThrottle = null;
    const observer = new MutationObserver(() => {
      if (mutationThrottle || stopRequested || cancelRequested) return;
      mutationThrottle = setTimeout(() => {
        mutationThrottle = null;
        if (!stopRequested && !cancelRequested) {
          captureNow();
        }
      }, 240);
    });

    try {
      observer.observe(container, { childList: true, subtree: true });
    } catch (_) {
      // Fallback gracefully if container cannot be observed
    }

    try {
      captureNow();
      broadcastProgress();

      let lastH = scrollable.scrollHeight;
      let lastCount = jobState.collectedCount;
      let lastHeadSig = collector.getStats().headSignature;
      let stuck = 0;
      let spinnerWaits = 0;
      let beginConfirm = 0;

      while (!stopRequested && !cancelRequested) {
        jobState.scrollSteps++;

        // Check user limits
        if (maxMessages > 0 && jobState.collectedCount >= maxMessages) {
          break;
        }
        if (cutoffMs > 0 && jobState.oldestTimestampMs > 0 && jobState.oldestTimestampMs < cutoffMs) {
          break;
        }

        if (scrollable.scrollTop > 40) {
          // Glide upwards by ~78% of viewport height so every virtualized window renders & gets captured
          const stride = Math.max(280, Math.floor(scrollable.clientHeight * 0.78));
          scrollable.scrollTop = Math.max(0, scrollable.scrollTop - stride);
          scrollable.dispatchEvent(new Event('scroll', { bubbles: true }));
          await sleep(340);
          captureNow();
          broadcastProgress();
          stuck = 0;
          continue;
        }

        // At top of scroll container: nudge to trigger Messenger's IntersectionObserver fetch
        scrollable.scrollTop = Math.min(24, scrollable.scrollHeight);
        await sleep(60);
        scrollable.scrollTop = 0;
        scrollable.dispatchEvent(new Event('scroll', { bubbles: true }));
        try {
          scrollable.dispatchEvent(new WheelEvent('wheel', { deltaY: -420, bubbles: true, cancelable: true }));
        } catch (_) {}

        // Poll 3x while keeping top sentinel visible (1.2s total per fetch cycle)
        let progressed = false;
        for (let tick = 0; tick < 3; tick++) {
          if (stopRequested || cancelRequested) break;
          await sleep(420);
          const cap = captureNow();
          const curH = scrollable.scrollHeight;
          if (
            cap.added > 0 ||
            curH !== lastH ||
            cap.stats.headSignature !== lastHeadSig ||
            scrollable.scrollTop > 40
          ) {
            progressed = true;
            lastH = curH;
            lastCount = cap.total;
            lastHeadSig = cap.stats.headSignature;
            break;
          }
        }

        broadcastProgress();

        if (progressed) {
          stuck = 0;
          spinnerWaits = 0;
          beginConfirm = 0;
          continue;
        }

        // If Messenger is actively loading older messages, wait patiently
        if (hasLoadingSpinner(container) && spinnerWaits < 14) {
          spinnerWaits++;
          await sleep(700);
          captureNow();
          continue;
        }

        // Explicit start-of-conversation check
        if (isBeginningOfChatVisible(container, scrollable)) {
          beginConfirm++;
          if (beginConfirm >= 2) break;
        }

        stuck++;
        if (stuck >= 6) break;
      }

      // Final capture before export
      captureNow();
    } finally {
      clearTimeout(mutationThrottle);
      observer.disconnect();
    }

    if (cancelRequested) {
      jobState.status = 'cancelled';
      broadcastProgress();
      return { cancelled: true, count: 0 };
    }

    const finalMessages = collector.getMessages({ sinceDays, maxMessages });
    jobState.collectedCount = finalMessages.length;

    if (finalMessages.length === 0) {
      jobState.status = 'error';
      jobState.error = 'Không thu thập được tin nhắn nào. Hãy đảm bảo bạn đang mở một cuộc trò chuyện.';
      broadcastProgress();
      return { count: 0, error: jobState.error };
    }

    const filename = await performExport(finalMessages, format, {
      full: true,
      embedImages,
    });

    if (cancelRequested || !filename) {
      jobState.status = 'cancelled';
      broadcastProgress();
      return { cancelled: true, count: 0 };
    }

    jobState.status = 'done';
    jobState.lastFilename = filename;
    broadcastProgress();
    return { count: finalMessages.length, filename, stoppedEarly: stopRequested };
  }

  // ---- Chrome Runtime Message Listener ----

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (!msg || !msg.action) return false;

    if (msg.action === 'ping') {
      respond({ ok: true, version: '2.0' });
      return false;
    }

    if (msg.action === 'get_status') {
      const container = findChatContainer();
      const visible = extractMessagesFromContainer(container);
      respond({
        status: getPublicStatus(),
        visibleCount: visible.length,
        name: getChatName(),
        warning: detectE2eeWarning(container),
      });
      return false;
    }

    if (msg.action === 'count') {
      const container = findChatContainer();
      const msgs = extractMessagesFromContainer(container);
      respond({
        count: msgs.length,
        name: getChatName(),
        warning: detectE2eeWarning(container),
      });
      return false;
    }

    if (msg.action === 'debug') {
      const container = findChatContainer();
      const scrollable = findMessageScrollable(container);
      respond({
        containerTag: container && container.tagName,
        containerRole: container && container.getAttribute && container.getAttribute('role'),
        containerOverflowY: container ? window.getComputedStyle(container).overflowY : '',
        containerScrollH: container && container.scrollHeight,
        scrollableTag: scrollable && scrollable.tagName,
        scrollableRole: scrollable && scrollable.getAttribute && scrollable.getAttribute('role'),
        scrollableOverflowY: scrollable ? window.getComputedStyle(scrollable).overflowY : '',
        scrollableScrollTop: scrollable && scrollable.scrollTop,
        scrollableScrollH: scrollable && scrollable.scrollHeight,
        scrollableClientH: scrollable && scrollable.clientHeight,
        sameElement: container === scrollable,
        rowCount: container ? getMessageRows(container).length : 0,
        dirAutoCount: container ? container.querySelectorAll('[dir="auto"]').length : 0,
        name: getChatName(),
      });
      return false;
    }

    if (msg.action === 'test_scroll') {
      (async () => {
        try {
          const scrollable = findMessageScrollable();
          const before = { scrollTop: scrollable.scrollTop, scrollH: scrollable.scrollHeight };
          scrollable.scrollTop = 0;
          scrollable.dispatchEvent(new Event('scroll', { bubbles: true }));
          await sleep(1800);
          respond({
            element: scrollable.tagName + '[role=' + scrollable.getAttribute('role') + ']',
            overflowY: window.getComputedStyle(scrollable).overflowY,
            before,
            after: { scrollTop: scrollable.scrollTop, scrollH: scrollable.scrollHeight },
            loaded: scrollable.scrollHeight !== before.scrollH,
          });
        } catch (err) {
          respond({ error: err.message });
        }
      })();
      return true;
    }

    if (msg.action === 'export') {
      (async () => {
        try {
          cancelRequested = false;
          stopRequested = false;
          const container = findChatContainer();
          const msgs = extractMessagesFromContainer(container);
          jobState.chatName = getChatName();
          jobState.collectedCount = msgs.length;
          jobState.warning = detectE2eeWarning(container);
          jobState.error = '';

          if (msgs.length === 0) {
            jobState.status = 'error';
            jobState.error = 'Không tìm thấy tin nhắn nào đang hiển thị. Hãy mở một cuộc trò chuyện cụ thể trước.';
            broadcastProgress();
            respond({ count: 0, error: jobState.error });
            return;
          }

          const filename = await performExport(msgs, msg.format || 'html', {
            full: false,
            embedImages: msg.embedImages !== false,
          });

          if (cancelRequested || !filename) {
            jobState.status = 'cancelled';
            broadcastProgress();
            respond({ cancelled: true, count: 0 });
            return;
          }

          jobState.status = 'done';
          jobState.lastFilename = filename;
          broadcastProgress();
          respond({ count: msgs.length, filename });
        } catch (err) {
          jobState.status = 'error';
          jobState.error = err.message || 'Lỗi khi xuất tin nhắn.';
          broadcastProgress();
          respond({ error: jobState.error, count: 0 });
        }
      })();
      return true;
    }

    if (msg.action === 'scroll_and_export') {
      (async () => {
        try {
          const result = await runScrollAndExport(msg);
          respond(result);
        } catch (err) {
          jobState.status = 'error';
          jobState.error = err.message || 'Lỗi khi cuộn và xuất.';
          broadcastProgress();
          respond({ error: jobState.error, count: jobState.collectedCount });
        }
      })();
      return true;
    }

    if (msg.action === 'stop_scroll') {
      stopRequested = true;
      broadcastProgress();
      respond({ ok: true, count: jobState.collectedCount });
      return false;
    }

    if (msg.action === 'cancel_scroll') {
      cancelRequested = true;
      stopRequested = true;
      broadcastProgress();
      respond({ ok: true });
      return false;
    }

    return false;
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
