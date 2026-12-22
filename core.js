// Messenger Chat Export — Shared Core Engine v2.0
// Zero-build compatible: attaches to globalThis.MessengerExportCore in Chrome MV3
// and exports via module.exports in Node.js for automated testing.

(function (root) {
  'use strict';

  // ---- String, URL & Security helpers ----

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUrl(url, allowDataImage = false) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i.test(trimmed)) {
      return trimmed;
    }
    return '';
  }

  function unwrapFacebookRedirect(url) {
    const safe = sanitizeUrl(url, false);
    if (!safe) return '';
    try {
      const parsed = new URL(safe);
      if (
        (parsed.hostname === 'l.facebook.com' || parsed.hostname === 'lm.facebook.com' || parsed.hostname === 'l.messenger.com') &&
        parsed.pathname === '/l.php'
      ) {
        const target = parsed.searchParams.get('u');
        const unwrapped = sanitizeUrl(target || '', false);
        if (unwrapped) return unwrapped;
      }
    } catch (_) {
      // ignore malformed URL
    }
    return safe;
  }

  function normalizeSlug(str) {
    const cleaned = String(str || 'chat')
      .replace(/[đĐ]/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
    return cleaned || 'chat';
  }

  function normalizeWhitespace(str) {
    return String(str || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // ---- Bilingual UI Noise, Divider & System Notice Classification ----

  const NOISE_PATTERNS = [
    // Delivery / read / typing status (EN + VI)
    /^(seen|sent|delivered|sending|failed to send|unsent|typing\.\.\.)$/i,
    /^(đã xem|đã gửi|đã chuyển|đang gửi|gửi không thành công|đang nhập\.\.\.|đang soạn\.\.\.)$/i,
    /^seen by /i,
    /^đã xem bởi /i,
    /^sent \d+/i,
    /^đã gửi \d+/i,

    // Active status (EN + VI)
    /^active(\s+now|\s+\d+\s*[smhd](\s+ago)?)?$/i,
    /^(đang hoạt động|hoạt động\s+\d+\s*(giây|phút|giờ|ngày)(\s+trước)?)$/i,
    /^\d+\s*[smhd]$/i,
    /^\d+\s*(giây|phút|giờ|ngày)(\s+trước)?$/i,

    // Screen-reader / action chrome (EN + VI)
    /^enter,\s*/i,
    /^(you sent|you sent a photo|you sent an attachment|you sent a sticker|you sent a video|you sent a voice message|you sent \d+ photos)$/i,
    /^(bạn đã gửi|bạn đã gửi một ảnh|bạn đã gửi một tệp đính kèm|bạn đã gửi một nhãn dán|bạn đã gửi một video|bạn đã gửi một tin nhắn thoại|bạn đã gửi \d+ ảnh)$/i,
    /^message sent /i,
    /^tin nhắn (được |đã )?gửi /i,
    /^(react|reply|more|forward|remove|unsend|pin|copy|download|close|open|play|pause|mute|unmute)$/i,
    /^(bày tỏ cảm xúc|trả lời|xem thêm|chuyển tiếp|gỡ|thu hồi|ghim|sao chép|tải xuống|đóng|mở|phát|tạm dừng)$/i,
    /^(unread messages|new messages|click to view|view more|load more messages)$/i,
    /^(tin nhắn chưa đọc|tin nhắn mới|nhấn để xem|xem thêm|tải thêm tin nhắn)$/i,

    // Encryption / static banners
    /^messages and calls are secured with end-to-end encryption/i,
    /^end-to-end encrypted$/i,
    /^tin nhắn và cuộc gọi được bảo mật bằng tính năng mã hóa đầu cuối/i,
    /^được mã hóa đầu cuối$/i,
    /^learn more$/i,
    /^tìm hiểu thêm$/i,
  ];

  const SYSTEM_NOTICE_PATTERNS = [
    /^(missed\s+(audio|video)\s+call|audio call|video call|you (called|missed a call)|.+ called you|the (audio|video) call ended)/i,
    /^(cuộc gọi (thoại|video) nhỡ|cuộc gọi thoại|cuộc gọi video|bạn đã gọi|bạn đã bỏ lỡ cuộc gọi|.+ đã gọi cho bạn|cuộc gọi (thoại|video) đã kết thúc)/i,
    /^(you unsent a message|.+ unsent a message|this message was unsent)$/i,
    /^(bạn đã thu hồi một tin nhắn|.+ đã thu hồi một tin nhắn|tin nhắn này đã bị thu hồi)$/i,
    /^(conversation started|you're friends on facebook|you're connected on messenger)/i,
    /^(cuộc trò chuyện đã bắt đầu|các bạn là bạn bè trên facebook|các bạn đã kết nối trên messenger)/i,
    /^.+ (changed the theme|set the nickname|named the group|added .+ to the group|left the group|changed the group photo)/i,
    /^.+ (đã đổi chủ đề|đã đặt biệt danh|đã đặt tên nhóm|đã thêm .+ vào nhóm|đã rời khỏi nhóm|đã đổi ảnh nhóm)/i,
  ];

  const REPLY_HEADER_PATTERNS = [
    /^you replied to (.+)$/i,
    /^(.+?) replied to you$/i,
    /^(.+?) replied to (.+)$/i,
    /^bạn đã trả lời (.+)$/i,
    /^(.+?) đã trả lời bạn$/i,
    /^(.+?) đã trả lời (.+)$/i,
  ];

  const MONTHS_MAP = {
    january: 0, jan: 0,
    february: 1, feb: 1,
    march: 2, mar: 2,
    april: 3, apr: 3,
    may: 4,
    june: 5, jun: 5,
    july: 6, jul: 6,
    august: 7, aug: 7,
    september: 8, sep: 8, sept: 8,
    october: 9, oct: 9,
    november: 10, nov: 10,
    december: 11, dec: 11,
  };

  const WEEKDAYS_MAP = {
    sun: 0, sunday: 0, cn: 0, 'chủ nhật': 0, 'chu nhat': 0,
    mon: 1, monday: 1, t2: 1, 'th 2': 1, 'thứ 2': 1, 'thu 2': 1, 'thứ hai': 1, 'thu hai': 1,
    tue: 2, tues: 2, tuesday: 2, t3: 2, 'th 3': 2, 'thứ 3': 2, 'thu 3': 2, 'thứ ba': 2, 'thu ba': 2,
    wed: 3, wednesday: 3, t4: 3, 'th 4': 3, 'thứ 4': 3, 'thu 4': 3, 'thứ tư': 3, 'thu tu': 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4, t5: 4, 'th 5': 4, 'thứ 5': 4, 'thu 5': 4, 'thứ năm': 4, 'thu nam': 4,
    fri: 5, friday: 5, t6: 5, 'th 6': 5, 'thứ 6': 5, 'thu 6': 5, 'thứ sáu': 5, 'thu sau': 5,
    sat: 6, saturday: 6, t7: 6, 'th 7': 6, 'thứ 7': 6, 'thu 7': 6, 'thứ bảy': 6, 'thu bay': 6,
  };

  function isNoiseText(text) {
    const clean = normalizeWhitespace(text);
    if (!clean) return true;
    return NOISE_PATTERNS.some((p) => p.test(clean));
  }

  function isSystemNotice(text) {
    const clean = normalizeWhitespace(text);
    if (!clean || clean.length > 220) return false;
    return SYSTEM_NOTICE_PATTERNS.some((p) => p.test(clean));
  }

  function parseReplyHeader(text) {
    const clean = normalizeWhitespace(text);
    if (!clean || clean.length > 140) return null;
    for (const pattern of REPLY_HEADER_PATTERNS) {
      const m = clean.match(pattern);
      if (m) {
        return {
          raw: clean,
          target: (m[2] || m[1] || '').trim(),
        };
      }
    }
    return null;
  }

  // ---- Bilingual Timestamp Detection & Parsing ----

  const TIME_RE = /(?:^|[\s,])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm|sa|ch)?(?=$|[\s,])/i;

  function extractTimeParts(str) {
    const m = str.match(TIME_RE);
    if (!m) return null;
    let hours = parseInt(m[1], 10);
    const minutes = parseInt(m[2], 10);
    const seconds = m[3] ? parseInt(m[3], 10) : 0;
    const meridiem = m[4] ? m[4].toLowerCase() : '';

    if (minutes > 59 || seconds > 59) return null;
    if (meridiem) {
      if (hours < 1 || hours > 12) return null;
      if ((meridiem === 'pm' || meridiem === 'ch') && hours < 12) hours += 12;
      if ((meridiem === 'am' || meridiem === 'sa') && hours === 12) hours = 0;
    } else if (hours > 23) {
      return null;
    }
    return { hours, minutes, seconds, hasMeridiem: Boolean(meridiem) };
  }

  function isTimestampDivider(text) {
    const clean = normalizeWhitespace(text);
    if (!clean || clean.length > 64) return false;
    // Must not contain sentence punctuation typical of normal chat messages
    if (/[!?]/.test(clean)) return false;

    // Pure time: "14:30", "4:11 PM", "09:15 SA"
    if (/^\d{1,2}:\d{2}(?::\d{2})?\s*(am|pm|sa|ch)?$/i.test(clean)) return true;

    // Relative EN / VI
    if (/^(today|yesterday|hôm nay|hôm qua)(\s*(at|lúc|,)?\s*\d{1,2}:\d{2}(\s*(am|pm|sa|ch))?)?$/i.test(clean)) {
      return true;
    }
    if (/^\d{1,2}:\d{2}(\s*(am|pm|sa|ch))?\s*,?\s*(today|yesterday|hôm nay|hôm qua)$/i.test(clean)) {
      return true;
    }

    // Weekday EN / VI
    if (/^(mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday|cn|chủ nhật|t[2-7]|th\s*[2-7]|thứ\s*([2-7]|hai|ba|tư|năm|sáu|bảy))(\s*(at|lúc|,)?\s*\d{1,2}:\d{2}(\s*(am|pm|sa|ch))?)?$/i.test(clean)) {
      return true;
    }
    if (/^\d{1,2}:\d{2}(\s*(am|pm|sa|ch))?\s*,?\s*(mon|tue|wed|thu|fri|sat|sun|cn|chủ nhật|t[2-7]|th\s*[2-7]|thứ\s*([2-7]|hai|ba|tư|năm|sáu|bảy))$/i.test(clean)) {
      return true;
    }

    const weekdayPrefix = '(?:(?:mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday|cn|chủ nhật|t[2-7]|th\\s*[2-7]|thứ\\s*(?:[2-7]|hai|ba|tư|năm|sáu|bảy))\\s*,?\\s*)?';

    // Vietnamese month name dates: "27 Tháng 2, 2026, 12:56", "T6, 27 Thg 2, 2026 lúc 14:30", "14:30 27 Thg 2, 2026"
    if (new RegExp(`^${weekdayPrefix}(?:\\d{1,2}:\\d{2}(?:\\s*(?:am|pm|sa|ch))?\\s*,?\\s*)?(?:ngày\\s+)?\\d{1,2}\\s+(?:tháng|thg\\.?)\\s+\\d{1,2}(?:(?:\\s*,\\s*|\\s+năm\\s+|\\s+)\\d{4})?(?:\\s*(?:lúc|,)?\\s*\\d{1,2}:\\d{2}(?:\\s*(?:am|pm|sa|ch))?)?$`, 'i').test(clean)) {
      return true;
    }

    // Numeric slash/dash dates: "27/02/2026 14:30", "CN, 27/02/2026 14:30", "14:30 27/02/2026", "2026-02-27 14:30"
    if (new RegExp(`^${weekdayPrefix}(?:\\d{1,2}:\\d{2}(?:\\s*(?:am|pm|sa|ch))?\\s*,?\\s*)?(?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|\\d{4}-\\d{1,2}-\\d{1,2})(?:\\s*(?:at|lúc|,|t)?\\s*\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*(?:am|pm|sa|ch))?)?$`, 'i').test(clean)) {
      return true;
    }

    // English Month DD (, YYYY) (at|,) TIME (with optional weekday prefix)
    if (new RegExp(`^${weekdayPrefix}(?:\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?\\s*,?\\s*)?(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\\s+\\d{1,2}(?:,?\\s+\\d{4})?(?:\\s*(?:at|,)?\\s*\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?)?$`, 'i').test(clean)) {
      return true;
    }

    // English DD Month (YYYY) (at|,) TIME (with optional weekday prefix)
    if (new RegExp(`^${weekdayPrefix}(?:\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?\\s*,?\\s*)?\\d{1,2}\\s+(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)(?:,?\\s+\\d{4})?(?:\\s*(?:at|,)?\\s*\\d{1,2}:\\d{2}(?:\\s*(?:am|pm))?)?$`, 'i').test(clean)) {
      return true;
    }

    return false;
  }

  function applyTimeToDate(date, timeParts) {
    if (timeParts) {
      date.setHours(timeParts.hours, timeParts.minutes, timeParts.seconds, 0);
    } else {
      date.setHours(0, 0, 0, 0);
    }
    return date;
  }

  function adjustOmittedYear(date, ref) {
    // If no explicit year was provided and resulting date is >24h in the future,
    // it belongs to the previous calendar year (e.g., Dec 28 viewed on Jan 3).
    if (date.getTime() > ref.getTime() + 24 * 60 * 60 * 1000) {
      date.setFullYear(date.getFullYear() - 1);
    }
    return date;
  }

  function parseTimestamp(ts, referenceDate) {
    if (!ts) return 0;
    const ref = referenceDate instanceof Date ? new Date(referenceDate.getTime()) : new Date();
    const raw = normalizeWhitespace(ts)
      .replace(/^(?:at|lúc|vào)\s+/i, '')
      .trim();
    if (!raw) return 0;

    const lower = raw.toLowerCase();
    const timeParts = extractTimeParts(lower);

    // 1. ISO date: 2026-02-27 (optionally with time)
    const isoMatch = lower.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[\st,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (isoMatch) {
      const d = new Date(
        parseInt(isoMatch[1], 10),
        parseInt(isoMatch[2], 10) - 1,
        parseInt(isoMatch[3], 10),
        isoMatch[4] ? parseInt(isoMatch[4], 10) : 0,
        isoMatch[5] ? parseInt(isoMatch[5], 10) : 0,
        isoMatch[6] ? parseInt(isoMatch[6], 10) : 0,
        0
      );
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    }

    // 2. Relative: Today / Hôm nay / Yesterday / Hôm qua
    if (/(?:^|[\s,])(today|hôm nay)(?:$|[\s,])/.test(lower)) {
      const d = new Date(ref);
      return applyTimeToDate(d, timeParts).getTime();
    }
    if (/(?:^|[\s,])(yesterday|hôm qua)(?:$|[\s,])/.test(lower)) {
      const d = new Date(ref);
      d.setDate(d.getDate() - 1);
      return applyTimeToDate(d, timeParts).getTime();
    }

    // 3. Vietnamese month-name date: "27 Tháng 2, 2026 lúc 14:30", "14:30 27 thg 2, 2026", "Ngày 27 tháng 2 năm 2026"
    const viDateMatch = lower.match(/(?:ngày\s+)?(\d{1,2})\s+(?:tháng|thg\.?)\s+(\d{1,2})(?:(?:\s*,\s*|\s+năm\s+|\s+)(\d{4}))?/);
    if (viDateMatch) {
      const day = parseInt(viDateMatch[1], 10);
      const month = parseInt(viDateMatch[2], 10) - 1;
      const hasYear = Boolean(viDateMatch[3]);
      const year = hasYear ? parseInt(viDateMatch[3], 10) : ref.getFullYear();
      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        const d = applyTimeToDate(new Date(year, month, day), timeParts);
        return (hasYear ? d : adjustOmittedYear(d, ref)).getTime();
      }
    }

    // 4. English Month DD (, YYYY)
    const enMonthFirst = lower.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:,?\s+(\d{4}))?/);
    if (enMonthFirst) {
      const month = MONTHS_MAP[enMonthFirst[1]];
      const day = parseInt(enMonthFirst[2], 10);
      const hasYear = Boolean(enMonthFirst[3]);
      const year = hasYear ? parseInt(enMonthFirst[3], 10) : ref.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        const d = applyTimeToDate(new Date(year, month, day), timeParts);
        return (hasYear ? d : adjustOmittedYear(d, ref)).getTime();
      }
    }

    // 5. English DD Month (YYYY)
    const enDayFirst = lower.match(/\b(\d{1,2})\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)(?:,?\s+(\d{4}))?/);
    if (enDayFirst) {
      const day = parseInt(enDayFirst[1], 10);
      const month = MONTHS_MAP[enDayFirst[2]];
      const hasYear = Boolean(enDayFirst[3]);
      const year = hasYear ? parseInt(enDayFirst[3], 10) : ref.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        const d = applyTimeToDate(new Date(year, month, day), timeParts);
        return (hasYear ? d : adjustOmittedYear(d, ref)).getTime();
      }
    }

    // 6. Numeric slash date: DD/MM/YYYY or DD/MM (or MM/DD/YYYY when second part > 12)
    const slashMatch = lower.match(/(?:^|[\s,])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=$|[\s,])/);
    if (slashMatch) {
      const p1 = parseInt(slashMatch[1], 10);
      const p2 = parseInt(slashMatch[2], 10);
      const hasYear = Boolean(slashMatch[3]);
      let year = hasYear ? parseInt(slashMatch[3], 10) : ref.getFullYear();
      if (hasYear && year < 100) year += 2000;

      let day = p1;
      let month = p2;
      if (p2 > 12 && p1 <= 12) {
        month = p1;
        day = p2;
      } else if (p1 <= 12 && p2 <= 12 && /\b(am|pm)\b/i.test(lower) && !/(lúc|thứ|hôm|ngày|sa|ch)/i.test(lower)) {
        // Explicit US AM/PM numeric format like "2/27/2026 4:11 PM"
        month = p1;
        day = p2;
      }

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const d = applyTimeToDate(new Date(year, month - 1, day), timeParts);
        return (hasYear ? d : adjustOmittedYear(d, ref)).getTime();
      }
    }

    // 7. Weekday (EN + VI): "Mon 4:11 PM", "T2 14:30", "Thứ 5 lúc 20:10", "Chủ nhật 9:00"
    const weekdayMatch = lower.match(
      /(?:^|[\s,])(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|chủ nhật|chu nhat|cn|thứ hai|thu hai|thứ ba|thu ba|thứ tư|thu tu|thứ năm|thu nam|thứ sáu|thu sau|thứ bảy|thu bay|thứ\s*[2-7]|thu\s*[2-7]|th\s*[2-7]|t[2-7])(?=$|[\s,])/
    );
    if (weekdayMatch) {
      const normalizedDay = weekdayMatch[1].replace(/\s+/g, ' ').trim();
      const targetDay = WEEKDAYS_MAP[normalizedDay];
      if (targetDay !== undefined) {
        const d = new Date(ref);
        let diff = (d.getDay() - targetDay + 7) % 7;
        d.setDate(d.getDate() - diff);
        applyTimeToDate(d, timeParts);
        // If same day of week and time is in the future, it refers to last week
        if (diff === 0 && d.getTime() > ref.getTime() + 5 * 60 * 1000) {
          d.setDate(d.getDate() - 7);
        }
        return d.getTime();
      }
    }

    // 8. Pure time only: "14:30", "4:11 PM" -> today at that time
    if (/^\d{1,2}:\d{2}(?::\d{2})?\s*(am|pm|sa|ch)?$/i.test(lower) && timeParts) {
      const d = new Date(ref);
      return applyTimeToDate(d, timeParts).getTime();
    }

    // 9. Fallback native Date.parse for standard formats without "at"
    const fallbackParsed = Date.parse(raw.replace(/\s+at\s+/i, ' '));
    return Number.isNaN(fallbackParsed) ? 0 : fallbackParsed;
  }

  function isTimeOnlyString(ts) {
    if (!ts) return false;
    return /^\d{1,2}:\d{2}(?::\d{2})?\s*(am|pm|sa|ch)?$/i.test(normalizeWhitespace(ts));
  }

  function combineDateAndTime(dateContext, timeLabel, referenceDate) {
    if (!timeLabel) return { timestamp: dateContext || null, timestampMs: parseTimestamp(dateContext, referenceDate) };
    if (!isTimeOnlyString(timeLabel) || !dateContext) {
      return { timestamp: timeLabel, timestampMs: parseTimestamp(timeLabel, referenceDate) };
    }
    const baseMs = parseTimestamp(dateContext, referenceDate);
    const t = extractTimeParts(timeLabel.toLowerCase());
    if (baseMs > 0 && t) {
      const d = new Date(baseMs);
      d.setHours(t.hours, t.minutes, t.seconds, 0);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, '0');
      const mi = String(d.getMinutes()).padStart(2, '0');
      return {
        timestamp: `${dd}/${mm}/${yyyy} ${hh}:${mi}`,
        timestampMs: d.getTime(),
      };
    }
    return { timestamp: `${dateContext} ${timeLabel}`, timestampMs: parseTimestamp(`${dateContext} ${timeLabel}`, referenceDate) };
  }

  // ---- Parse Messenger aria-label metadata (EN + VI) ----

  function parseAriaMetadata(label) {
    const clean = normalizeWhitespace(label).replace(/^Enter,\s*/i, '');
    if (!clean) return { sender: null, timestamp: null, isMe: null };

    // EN: "Message sent Feb 27, 2026, 12:56 PM by Alice"
    let m = clean.match(/^message sent (.+?) by (.+)$/i);
    if (m) {
      const sender = m[2].trim();
      return {
        timestamp: m[1].trim(),
        sender,
        isMe: /^(you|bạn)$/i.test(sender) ? true : false,
      };
    }

    // VI: "Tin nhắn được gửi vào 27 Tháng 2, 2026 lúc 14:30 bởi Minh" / "của Minh"
    m = clean.match(/^tin nhắn (?:được |đã )?gửi(?:\s+vào)?\s+(.+?)\s+(?:bởi|của)\s+(.+)$/i);
    if (m) {
      const sender = m[2].trim();
      return {
        timestamp: m[1].trim(),
        sender,
        isMe: /^(you|bạn)$/i.test(sender) ? true : false,
      };
    }

    // EN: "You sent at 4:11 PM" / "Alice sent at 4:11 PM"
    m = clean.match(/^(.+?)\s+sent\s+(?:at\s+)?(.+)$/i);
    if (m && isTimestampDivider(m[2].trim())) {
      const sender = m[1].trim();
      return {
        sender,
        timestamp: m[2].trim(),
        isMe: /^(you|bạn)$/i.test(sender) ? true : false,
      };
    }

    // VI: "Bạn đã gửi lúc 14:30" / "Minh đã gửi vào 27/02/2026 14:30"
    m = clean.match(/^(.+?)\s+đã gửi(?:\s+(?:lúc|vào))?\s+(.+)$/i);
    if (m && isTimestampDivider(m[2].trim())) {
      const sender = m[1].trim();
      return {
        sender,
        timestamp: m[2].trim(),
        isMe: /^(you|bạn)$/i.test(sender) ? true : false,
      };
    }

    // Generic "Message sent <ts>" or "Sent at <ts>" or "Tin nhắn đã gửi <ts>"
    m = clean.match(/^(?:message sent|sent at|sent|tin nhắn (?:được |đã )?gửi(?:\s+vào)?|đã gửi(?:\s+(?:lúc|vào))?)\s+(.+)$/i);
    if (m) {
      const tsCandidate = m[1].trim();
      if (isTimestampDivider(tsCandidate) || parseTimestamp(tsCandidate) > 0) {
        return { sender: null, timestamp: tsCandidate, isMe: null };
      }
    }

    // Pure timestamp in aria-label
    if (isTimestampDivider(clean)) {
      return { sender: null, timestamp: clean, isMe: null };
    }

    return { sender: null, timestamp: null, isMe: null };
  }

  // ---- Date Formatting Helpers for Exports ----

  const VI_DAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateKey(ms, fallbackTs) {
    if (ms && ms > 0) {
      const d = new Date(ms);
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
    if (fallbackTs) {
      const stripped = normalizeWhitespace(fallbackTs)
        .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(am|pm|sa|ch)?\b/gi, '')
        .replace(/\b(at|lúc)\b/gi, '')
        .replace(/,\s*$/, '')
        .trim();
      if (stripped) return `raw:${stripped}`;
    }
    return 'unknown';
  }

  function formatDateHeading(ms, fallbackTs) {
    if (ms && ms > 0) {
      const d = new Date(ms);
      const dayName = VI_DAYS[d.getDay()];
      return `${dayName}, ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
    }
    if (fallbackTs) {
      return normalizeWhitespace(fallbackTs);
    }
    return 'Không rõ thời gian';
  }

  function formatShortTime(ms, fallbackTs) {
    if (ms && ms > 0) {
      const d = new Date(ms);
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    if (fallbackTs) {
      const t = extractTimeParts(String(fallbackTs).toLowerCase());
      if (t) return `${pad2(t.hours)}:${pad2(t.minutes)}`;
      return normalizeWhitespace(fallbackTs);
    }
    return '';
  }

  function formatFullDateTime(ms, fallbackTs) {
    if (ms && ms > 0) {
      const d = new Date(ms);
      return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
    return fallbackTs ? normalizeWhitespace(fallbackTs) : '';
  }

  function formatMonthKey(ms) {
    if (!ms || ms <= 0) return '';
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }

  function formatMonthLabel(monthKey) {
    const parts = monthKey.split('-');
    if (parts.length !== 2) return monthKey;
    return `Tháng ${parseInt(parts[1], 10)}/${parts[0]}`;
  }

  // ---- Message Normalization & Order-Preserving Batch Stitcher ----

  function dedupeStrings(arr) {
    const seen = new Set();
    const out = [];
    for (const item of arr || []) {
      if (!item || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  }

  function dedupeAttachments(arr) {
    const seen = new Set();
    const out = [];
    for (const att of arr || []) {
      if (!att || (!att.url && !att.label)) continue;
      const key = `${att.type || 'link'}|${att.url || ''}|${att.label || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        type: att.type || 'link',
        label: att.label || '',
        url: att.url ? unwrapFacebookRedirect(att.url) : '',
      });
    }
    return out;
  }

  function normalizeMessage(raw, referenceDate) {
    const text = String(raw.text || '').trim();
    const images = dedupeStrings(raw.images || []);
    const attachments = dedupeAttachments(raw.attachments || []);
    const reactions = dedupeStrings(raw.reactions || []);
    const timestamp = raw.timestamp ? normalizeWhitespace(raw.timestamp) : null;
    const timestampMs =
      typeof raw.timestampMs === 'number' && raw.timestampMs > 0
        ? raw.timestampMs
        : parseTimestamp(timestamp, referenceDate);

    const isMe = typeof raw.isMe === 'boolean'
      ? raw.isMe
      : Boolean(raw.sender && /^(you|bạn)$/i.test(raw.sender));

    const sender = raw.sender ? normalizeWhitespace(raw.sender) : (isMe ? 'You' : null);

    let replyTo = null;
    if (raw.replyTo && (raw.replyTo.text || raw.replyTo.sender)) {
      replyTo = {
        sender: raw.replyTo.sender ? normalizeWhitespace(raw.replyTo.sender) : '',
        text: String(raw.replyTo.text || '').trim(),
      };
    }

    const type = raw.type || (
      isSystemNotice(text) && images.length === 0 && attachments.length === 0
        ? 'system'
        : 'message'
    );

    return {
      id: raw.id || null,
      sender,
      isMe,
      timestamp,
      timestampMs,
      text,
      images,
      attachments,
      reactions,
      replyTo,
      type,
    };
  }

  function mediaSignature(m) {
    const imgs = (m.images || []).map((u) => {
      try {
        const p = new URL(u);
        return p.pathname;
      } catch (_) {
        return u;
      }
    });
    const atts = (m.attachments || []).map((a) => `${a.type}:${a.label}:${a.url}`);
    return imgs.join('|') + '||' + atts.join('|');
  }

  function contentSignature(m) {
    return JSON.stringify([
      m.type || 'message',
      m.isMe ? 1 : 0,
      m.text || '',
      mediaSignature(m),
      m.replyTo ? m.replyTo.text : '',
    ]);
  }

  function messagesMatch(a, b) {
    if (a.id && b.id && a.id === b.id) return true;
    if ((a.type || 'message') !== (b.type || 'message')) return false;
    if (Boolean(a.isMe) !== Boolean(b.isMe)) return false;
    if ((a.text || '') !== (b.text || '')) return false;

    // Media compatibility: equal or one side lacks images/attachments (late lazy-load)
    const aImg = mediaSignature(a);
    const bImg = mediaSignature(b);
    if (aImg !== bImg) {
      const aHasMedia = (a.images && a.images.length > 0) || (a.attachments && a.attachments.length > 0);
      const bHasMedia = (b.images && b.images.length > 0) || (b.attachments && b.attachments.length > 0);
      // Only allow mismatch if text is non-empty and one side simply hadn't loaded images yet
      if (!(a.text && (!aHasMedia || !bHasMedia))) return false;
    }

    // Sender compatibility
    if (a.sender && b.sender && a.sender.toLowerCase() !== b.sender.toLowerCase()) {
      const bothSelf = /^(you|bạn)$/i.test(a.sender) && /^(you|bạn)$/i.test(b.sender);
      if (!bothSelf) return false;
    }

    // Timestamp compatibility: equal, within 90s, or at least one side missing timestamp
    if (a.timestamp && b.timestamp && a.timestamp !== b.timestamp) {
      if (a.timestampMs > 0 && b.timestampMs > 0) {
        if (Math.abs(a.timestampMs - b.timestampMs) > 90 * 1000) return false;
      } else {
        return false;
      }
    }

    return true;
  }

  function mergeMessage(existing, incoming) {
    const pickTimestamp = () => {
      if (incoming.timestampMs > 0 && existing.timestampMs === 0) {
        return { timestamp: incoming.timestamp, timestampMs: incoming.timestampMs };
      }
      if (existing.timestampMs > 0 && incoming.timestampMs === 0) {
        return { timestamp: existing.timestamp, timestampMs: existing.timestampMs };
      }
      if (incoming.timestamp && !existing.timestamp) {
        return { timestamp: incoming.timestamp, timestampMs: incoming.timestampMs };
      }
      // Prefer full date+time over time-only
      if (existing.timestamp && incoming.timestamp && isTimeOnlyString(existing.timestamp) && !isTimeOnlyString(incoming.timestamp)) {
        return { timestamp: incoming.timestamp, timestampMs: incoming.timestampMs };
      }
      return { timestamp: existing.timestamp || incoming.timestamp, timestampMs: existing.timestampMs || incoming.timestampMs };
    };

    const ts = pickTimestamp();
    return {
      id: existing.id || incoming.id || null,
      sender: existing.sender || incoming.sender || (existing.isMe ? 'You' : null),
      isMe: existing.isMe,
      timestamp: ts.timestamp,
      timestampMs: ts.timestampMs,
      text: existing.text.length >= incoming.text.length ? existing.text : incoming.text,
      images: dedupeStrings([...(existing.images || []), ...(incoming.images || [])]),
      attachments: dedupeAttachments([...(existing.attachments || []), ...(incoming.attachments || [])]),
      reactions: dedupeStrings([...(existing.reactions || []), ...(incoming.reactions || [])]),
      replyTo: existing.replyTo || incoming.replyTo || null,
      type: existing.type === 'system' ? 'system' : (incoming.type || existing.type || 'message'),
    };
  }

  /**
   * Finds the best contiguous overlap alignment between a new chronological DOM batch
   * and the accumulated chronological timeline.
   * Returns { bStart, tStart, length } or null if no reliable overlap is found.
   */
  function findBestAlignment(timeline, batch) {
    if (!timeline.length || !batch.length) return null;

    // Build index from contentSignature -> timeline positions for O(n) candidate lookup
    const sigIndex = new Map();
    for (let t = 0; t < timeline.length; t++) {
      const sig = contentSignature(timeline[t]);
      if (!sigIndex.has(sig)) sigIndex.set(sig, []);
      sigIndex.get(sig).push(t);
    }

    // Track best diagonal offset d = t - b
    // A real overlap aligns consecutive messages along the same diagonal d.
    let best = null;
    const checkedDiagonals = new Set();

    for (let b = 0; b < batch.length; b++) {
      const candidates = sigIndex.get(contentSignature(batch[b]));
      if (!candidates) continue;

      for (const t of candidates) {
        const diag = t - b;
        if (checkedDiagonals.has(diag)) continue;
        checkedDiagonals.add(diag);

        // Compute match span along this diagonal
        let runLen = 0;
        let firstB = -1;
        let lastB = -1;
        let matchedCount = 0;
        let timestampedMatches = 0;

        const minB = Math.max(0, -diag);
        const maxB = Math.min(batch.length - 1, timeline.length - 1 - diag);
        const overlapSpan = maxB - minB + 1;

        for (let bi = minB; bi <= maxB; bi++) {
          const ti = bi + diag;
          if (messagesMatch(timeline[ti], batch[bi])) {
            if (firstB === -1) firstB = bi;
            lastB = bi;
            matchedCount++;
            if (timeline[ti].timestamp && batch[bi].timestamp) timestampedMatches++;
          }
        }

        if (matchedCount === 0) continue;

        // Require high agreement ratio across the overlapping window so a lone "ok"
        // in the middle of two unrelated stretches doesn't trigger a false alignment.
        const agreement = matchedCount / overlapSpan;
        if (matchedCount === 1 && overlapSpan > 2) {
          // Single-message overlap is only trusted if it sits right at a boundary
          // AND has either an id, a non-trivial text (>10 chars), media, or matching timestamp.
          const bItem = batch[firstB];
          const tItem = timeline[firstB + diag];
          const atEdge = (firstB === batch.length - 1 && firstB + diag === 0) ||
            (firstB === 0 && firstB + diag === timeline.length - 1);
          const strongSingle = Boolean(
            (bItem.id && tItem.id && bItem.id === tItem.id) ||
            (bItem.timestamp && tItem.timestamp && bItem.text.length >= 8) ||
            (bItem.images && bItem.images.length > 0)
          );
          if (!(atEdge || strongSingle)) continue;
        } else if (agreement < 0.5) {
          continue;
        }

        runLen = lastB - firstB + 1;
        // Prefer larger matchedCount, then higher agreement, then timestamped matches, then smaller |diag|
        const score = matchedCount * 1000 + Math.round(agreement * 200) + timestampedMatches * 50;
        if (!best || score > best.score || (score === best.score && runLen > best.runLen)) {
          best = {
            diag,
            bStart: firstB,
            bEnd: lastB,
            tStart: firstB + diag,
            tEnd: lastB + diag,
            matchedCount,
            runLen,
            score,
          };
        }
      }
    }

    return best;
  }

  function createMessageCollector(referenceDate) {
    let timeline = [];

    function addBatch(rawBatch, direction = 'up') {
      const batch = (rawBatch || [])
        .map((m) => normalizeMessage(m, referenceDate))
        .filter((m) => m.text || m.images.length > 0 || m.attachments.length > 0);

      if (batch.length === 0) {
        return { added: 0, total: timeline.length };
      }

      if (timeline.length === 0) {
        timeline = batch.slice();
        return { added: batch.length, total: timeline.length };
      }

      const beforeCount = timeline.length;
      const alignment = findBestAlignment(timeline, batch);

      if (alignment) {
        const { diag, bStart, bEnd } = alignment;

        // 1. Enrich overlapping matched items in-place
        for (let bi = bStart; bi <= bEnd; bi++) {
          const ti = bi + diag;
          if (ti >= 0 && ti < timeline.length && messagesMatch(timeline[ti], batch[bi])) {
            timeline[ti] = mergeMessage(timeline[ti], batch[bi]);
          }
        }

        // 2. Prepend older messages from batch[0 .. bStart - 1]
        if (bStart > 0) {
          const olderChunk = batch.slice(0, bStart);
          const insertPos = Math.max(0, bStart + diag);
          if (insertPos === 0) {
            timeline = olderChunk.concat(timeline);
          } else {
            // Filter out items already present before insertPos
            const existingPrefix = timeline.slice(0, insertPos);
            const toInsert = olderChunk.filter(
              (cand) => !existingPrefix.some((ex) => messagesMatch(ex, cand))
            );
            if (toInsert.length > 0) {
              timeline.splice(insertPos, 0, ...toInsert);
            }
          }
        }

        // 3. Append newer messages from batch[bEnd + 1 .. end]
        const shiftedTEnd = bEnd + diag + (bStart > 0 && bStart + diag <= 0 ? bStart : 0);
        if (bEnd < batch.length - 1) {
          const newerChunk = batch.slice(bEnd + 1);
          const tailStart = Math.min(timeline.length, Math.max(0, shiftedTEnd + 1));
          const existingTail = timeline.slice(tailStart);
          const toAppend = newerChunk.filter(
            (cand) => !existingTail.some((ex) => messagesMatch(ex, cand))
          );
          if (toAppend.length > 0) {
            timeline.splice(tailStart, 0, ...toAppend);
          }
        }
      } else {
        // Zero overlap (e.g., fast jump across virtualized window).
        // Decide placement using valid timestamps or scroll direction.
        const batchTimed = batch.filter((m) => m.timestampMs > 0);
        const timelineTimed = timeline.filter((m) => m.timestampMs > 0);

        if (batchTimed.length > 0 && timelineTimed.length > 0) {
          const bMax = batchTimed[batchTimed.length - 1].timestampMs;
          const bMin = batchTimed[0].timestampMs;
          const tMin = timelineTimed[0].timestampMs;
          const tMax = timelineTimed[timelineTimed.length - 1].timestampMs;

          if (bMax <= tMin) {
            timeline = batch.concat(timeline);
          } else if (bMin >= tMax) {
            timeline = timeline.concat(batch);
          } else {
            // Insert at first timeline item newer than bMax
            const idx = timeline.findIndex((m) => m.timestampMs > 0 && m.timestampMs > bMax);
            if (idx === -1) timeline = timeline.concat(batch);
            else timeline.splice(idx, 0, ...batch);
          }
        } else if (direction === 'down') {
          timeline = timeline.concat(batch);
        } else {
          // Default upward scroll: newly loaded un-overlapped batch is older -> prepend
          timeline = batch.concat(timeline);
        }
      }

      return {
        added: Math.max(0, timeline.length - beforeCount),
        total: timeline.length,
      };
    }

    function getMessages(options = {}) {
      // Forward-propagate timestamp context ONLY to messages that still lack any timestamp
      // (e.g., messages originally at the top of the initial viewport whose date header was
      // discovered after scrolling up).
      let lastTs = null;
      let lastTsMs = 0;
      let result = timeline.map((m) => {
        if (m.timestamp) {
          lastTs = m.timestamp;
          lastTsMs = m.timestampMs;
          return m;
        }
        if (lastTs) {
          return { ...m, timestamp: lastTs, timestampMs: lastTsMs };
        }
        return m;
      });

      const ref = options.referenceDate instanceof Date
        ? options.referenceDate
        : (referenceDate instanceof Date ? referenceDate : new Date());

      if (options.sinceDays && options.sinceDays > 0) {
        const cutoff = ref.getTime() - options.sinceDays * 24 * 60 * 60 * 1000;
        result = result.filter((m) => !m.timestampMs || m.timestampMs >= cutoff);
      }

      if (options.maxMessages && options.maxMessages > 0 && result.length > options.maxMessages) {
        result = result.slice(result.length - options.maxMessages);
      }

      return result;
    }

    function getStats() {
      let oldestTimestamp = '';
      let oldestTimestampMs = 0;
      let newestTimestamp = '';
      let newestTimestampMs = 0;

      for (const m of timeline) {
        if (m.timestamp && !oldestTimestamp) oldestTimestamp = m.timestamp;
        if (m.timestampMs > 0 && (oldestTimestampMs === 0 || m.timestampMs < oldestTimestampMs)) {
          oldestTimestampMs = m.timestampMs;
          oldestTimestamp = m.timestamp || formatFullDateTime(m.timestampMs);
        }
        if (m.timestamp) newestTimestamp = m.timestamp;
        if (m.timestampMs > 0 && m.timestampMs > newestTimestampMs) {
          newestTimestampMs = m.timestampMs;
          newestTimestamp = m.timestamp || formatFullDateTime(m.timestampMs);
        }
      }

      return {
        count: timeline.length,
        oldestTimestamp,
        oldestTimestampMs,
        newestTimestamp,
        newestTimestampMs,
        headSignature: timeline.length > 0 ? contentSignature(timeline[0]) : '',
      };
    }

    return {
      addBatch,
      getMessages,
      getStats,
      count: () => timeline.length,
    };
  }

  // ---- Export Stats Helper ----

  function computeConversationStats(messages) {
    let myMessages = 0;
    let theirMessages = 0;
    let systemMessages = 0;
    let imageCount = 0;
    let attachmentCount = 0;
    let firstTs = '';
    let lastTs = '';
    let firstMs = 0;
    let lastMs = 0;

    for (const m of messages) {
      if (m.type === 'system') {
        systemMessages++;
      } else if (m.isMe) {
        myMessages++;
      } else {
        theirMessages++;
      }
      imageCount += (m.images || []).length;
      attachmentCount += (m.attachments || []).length;

      if (m.timestampMs > 0) {
        if (!firstMs || m.timestampMs < firstMs) {
          firstMs = m.timestampMs;
          firstTs = formatFullDateTime(m.timestampMs, m.timestamp);
        }
        if (m.timestampMs > lastMs) {
          lastMs = m.timestampMs;
          lastTs = formatFullDateTime(m.timestampMs, m.timestamp);
        }
      } else if (m.timestamp) {
        if (!firstTs) firstTs = m.timestamp;
        lastTs = m.timestamp;
      }
    }

    return {
      total: messages.length,
      myMessages,
      theirMessages,
      systemMessages,
      imageCount,
      attachmentCount,
      firstTimestamp: firstTs,
      lastTimestamp: lastTs,
      firstMs,
      lastMs,
    };
  }

  // ---- 1. JSON Export (100% backward compatible with v1.11 + enriched fields) ----

  function buildJsonExport(messages, meta = {}) {
    const stats = computeConversationStats(messages);
    return JSON.stringify(
      {
        conversation: meta.conversation || 'chat',
        exported_at: meta.exportedAt || new Date().toISOString(),
        version: '2.0',
        total: messages.length,
        stats,
        messages: messages.map((m) => ({
          sender: m.sender || (m.isMe ? 'You' : meta.conversation || 'Unknown'),
          isMe: Boolean(m.isMe),
          timestamp: m.timestamp || null,
          timestampMs: m.timestampMs || 0,
          type: m.type || 'message',
          text: m.text || '',
          images: m.images || [],
          attachments: m.attachments || [],
          replyTo: m.replyTo || null,
          reactions: m.reactions || [],
        })),
      },
      null,
      2
    );
  }

  // ---- 2. Plain Text Export (.txt) ----

  function displaySenderName(m, conversationName) {
    if (m.type === 'system') return 'Hệ thống';
    if (m.isMe) return 'Bạn';
    return m.sender || conversationName || 'Đối phương';
  }

  function buildTextExport(messages, meta = {}) {
    const name = meta.conversation || 'Cuộc trò chuyện';
    const exportedStr = meta.exportedAtDisplay || new Date().toLocaleString('vi-VN');
    const stats = computeConversationStats(messages);
    const lines = [
      '============================================================',
      `CUỘC TRÒ CHUYỆN: ${name}`,
      `Xuất lúc: ${exportedStr}`,
      `Tổng số: ${stats.total} tin nhắn (${stats.myMessages} của bạn, ${stats.theirMessages} của đối phương, ${stats.imageCount} ảnh)`,
    ];
    if (stats.firstTimestamp && stats.lastTimestamp) {
      lines.push(`Khoảng thời gian: ${stats.firstTimestamp}  →  ${stats.lastTimestamp}`);
    }
    lines.push('============================================================', '');

    let currentDateKey = null;

    for (const m of messages) {
      const dateKey = formatDateKey(m.timestampMs, m.timestamp);
      if (dateKey !== currentDateKey) {
        currentDateKey = dateKey;
        const heading = formatDateHeading(m.timestampMs, m.timestamp);
        lines.push(`---------- ${heading} ----------`, '');
      }

      const timeStr = formatShortTime(m.timestampMs, m.timestamp);
      const timePrefix = timeStr ? `[${timeStr}] ` : '';

      if (m.type === 'system') {
        lines.push(`${timePrefix}* ${m.text} *`, '');
        continue;
      }

      const sender = displaySenderName(m, name);
      if (m.replyTo && m.replyTo.text) {
        const qSender = m.replyTo.sender ? `${m.replyTo.sender}: ` : '';
        lines.push(`${timePrefix}${sender}:`);
        lines.push(`  ↳ Trả lời ${qSender}"${m.replyTo.text}"`);
        if (m.text) {
          m.text.split('\n').forEach((ln) => lines.push(`  ${ln}`));
        }
      } else if (m.text) {
        const textLines = m.text.split('\n');
        lines.push(`${timePrefix}${sender}: ${textLines[0]}`);
        for (let i = 1; i < textLines.length; i++) {
          lines.push(`  ${textLines[i]}`);
        }
      } else {
        lines.push(`${timePrefix}${sender}:`);
      }

      if (m.images && m.images.length > 0) {
        lines.push(`  [Hình ảnh: ${m.images.length}]`);
      }
      for (const att of m.attachments || []) {
        const typeLabel = att.type === 'video' ? 'Video'
          : att.type === 'audio' ? 'Tin nhắn thoại'
          : att.type === 'file' ? 'Tệp'
          : 'Liên kết';
        const detail = [att.label, att.url].filter(Boolean).join(' — ');
        lines.push(`  [${typeLabel}${detail ? ': ' + detail : ''}]`);
      }
      if (m.reactions && m.reactions.length > 0) {
        lines.push(`  (Cảm xúc: ${m.reactions.join(' ')})`);
      }

      lines.push('');
    }

    return lines.join('\n').trimEnd() + '\n';
  }

  // ---- 3. Markdown Export (.md) ----

  function buildMarkdownExport(messages, meta = {}) {
    const name = meta.conversation || 'Cuộc trò chuyện';
    const exportedStr = meta.exportedAtDisplay || new Date().toLocaleString('vi-VN');
    const stats = computeConversationStats(messages);

    const lines = [
      `# 💬 ${name}`,
      '',
      `| Thông tin | Chi tiết |`,
      `| :--- | :--- |`,
      `| Xuất lúc | ${exportedStr} |`,
      `| Tổng tin nhắn | **${stats.total}** (Bạn: ${stats.myMessages} · Đối phương: ${stats.theirMessages}) |`,
      `| Hình ảnh / Tệp | ${stats.imageCount} ảnh · ${stats.attachmentCount} tệp/liên kết |`,
    ];
    if (stats.firstTimestamp && stats.lastTimestamp) {
      lines.push(`| Khoảng thời gian | ${stats.firstTimestamp} → ${stats.lastTimestamp} |`);
    }
    lines.push('', '---', '');

    let currentDateKey = null;
    for (const m of messages) {
      const dateKey = formatDateKey(m.timestampMs, m.timestamp);
      if (dateKey !== currentDateKey) {
        currentDateKey = dateKey;
        lines.push(`## ${formatDateHeading(m.timestampMs, m.timestamp)}`, '');
      }

      const timeStr = formatShortTime(m.timestampMs, m.timestamp);
      const timeBadge = timeStr ? ` \`${timeStr}\`` : '';

      if (m.type === 'system') {
        lines.push(`> *${m.text}*${timeBadge}`, '');
        continue;
      }

      const sender = displaySenderName(m, name);
      lines.push(`**${sender}**${timeBadge}`);

      if (m.replyTo && m.replyTo.text) {
        const qSender = m.replyTo.sender ? `**${m.replyTo.sender}**: ` : '';
        lines.push(`> ↳ ${qSender}${m.replyTo.text.replace(/\n/g, ' ')}`);
      }
      if (m.text) {
        lines.push(m.text);
      }
      for (const img of m.images || []) {
        const safe = sanitizeUrl(img, false);
        if (safe) lines.push(`![Ảnh đính kèm](${safe})`);
      }
      for (const att of m.attachments || []) {
        const label = att.label || att.url || att.type;
        const safe = sanitizeUrl(att.url || '', false);
        if (safe) lines.push(`- 📎 [${label}](${safe})`);
        else lines.push(`- 📎 ${label}`);
      }
      if (m.reactions && m.reactions.length > 0) {
        lines.push(`*Cảm xúc: ${m.reactions.join(' ')}*`);
      }
      lines.push('');
    }

    return lines.join('\n').trimEnd() + '\n';
  }

  // ---- 4. Interactive Offline HTML Export (.html) ----

  function formatTextWithLinksHtml(text) {
    const raw = String(text || '');
    const urlRegex = /(https?:\/\/[^\s<>"']+)/gi;
    let out = '';
    let lastIndex = 0;
    let match;

    while ((match = urlRegex.exec(raw)) !== null) {
      if (match.index > lastIndex) {
        out += escapeHtml(raw.slice(lastIndex, match.index));
      }
      let url = match[0];
      let trailing = '';
      while (/[.,;:!?)]$/.test(url)) {
        if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) {
          break;
        }
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
      const safeUrl = sanitizeUrl(url, false);
      if (safeUrl) {
        const escapedUrl = escapeHtml(safeUrl);
        out += `<a href="${escapedUrl}" target="_blank" rel="noopener noreferrer" class="msg-link">${escapedUrl}</a>${escapeHtml(trailing)}`;
      } else {
        out += escapeHtml(match[0]);
      }
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < raw.length) {
      out += escapeHtml(raw.slice(lastIndex));
    }

    return out.replace(/\n/g, '<br>');
  }

  function getInitials(name) {
    const parts = normalizeWhitespace(name || '?').split(' ').filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function buildHtmlExport(messages, meta = {}, imgMap = new Map()) {
    const name = meta.conversation || 'Cuộc trò chuyện';
    const exportedStr = meta.exportedAtDisplay || new Date().toLocaleString('vi-VN');
    const stats = computeConversationStats(messages);

    // Build month jump index & grouped rows
    const months = [];
    const seenMonths = new Set();
    const htmlParts = [];

    let currentDateKey = null;
    const GROUP_WINDOW_MS = 5 * 60 * 1000;

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      const prev = i > 0 ? messages[i - 1] : null;
      const next = i < messages.length - 1 ? messages[i + 1] : null;

      const dateKey = formatDateKey(m.timestampMs, m.timestamp);
      const prevDateKey = prev ? formatDateKey(prev.timestampMs, prev.timestamp) : null;
      const nextDateKey = next ? formatDateKey(next.timestampMs, next.timestamp) : null;

      if (dateKey !== currentDateKey) {
        currentDateKey = dateKey;
        const mKey = formatMonthKey(m.timestampMs);
        let anchorAttr = '';
        if (mKey && !seenMonths.has(mKey)) {
          seenMonths.add(mKey);
          months.push({ key: mKey, label: formatMonthLabel(mKey) });
          anchorAttr = ` id="month-${escapeHtml(mKey)}"`;
        }
        htmlParts.push(
          `<div class="date-divider"${anchorAttr} data-date="${escapeHtml(dateKey)}">` +
          `<span>${escapeHtml(formatDateHeading(m.timestampMs, m.timestamp))}</span></div>`
        );
      }

      if (m.type === 'system') {
        const timeStr = formatShortTime(m.timestampMs, m.timestamp);
        htmlParts.push(
          `<div class="sys-row" data-role="system" data-search="${escapeHtml((m.text || '').toLowerCase())}">` +
          `<span class="sys-pill">${escapeHtml(m.text)}${timeStr ? ` · ${escapeHtml(timeStr)}` : ''}</span></div>`
        );
        continue;
      }

      const senderLabel = displaySenderName(m, name);
      const isSameClusterPrev = Boolean(
        prev &&
        prev.type !== 'system' &&
        prevDateKey === dateKey &&
        prev.isMe === m.isMe &&
        displaySenderName(prev, name) === senderLabel &&
        (!m.timestampMs || !prev.timestampMs || Math.abs(m.timestampMs - prev.timestampMs) <= GROUP_WINDOW_MS)
      );
      const isSameClusterNext = Boolean(
        next &&
        next.type !== 'system' &&
        nextDateKey === dateKey &&
        next.isMe === m.isMe &&
        displaySenderName(next, name) === senderLabel &&
        (!m.timestampMs || !next.timestampMs || Math.abs(next.timestampMs - m.timestampMs) <= GROUP_WINDOW_MS)
      );

      const posClass = isSameClusterPrev && isSameClusterNext
        ? 'pos-mid'
        : isSameClusterPrev
        ? 'pos-last'
        : isSameClusterNext
        ? 'pos-first'
        : 'pos-single';

      const sideClass = m.isMe ? 'me' : 'them';
      const hasMedia = (m.images && m.images.length > 0) || (m.attachments && m.attachments.length > 0);
      const fullTs = formatFullDateTime(m.timestampMs, m.timestamp);
      const shortTime = formatShortTime(m.timestampMs, m.timestamp);

      // Reply quote block
      let replyHtml = '';
      if (m.replyTo && m.replyTo.text) {
        const qSender = m.replyTo.sender ? `<span class="reply-sender">${escapeHtml(m.replyTo.sender)}</span>` : '';
        replyHtml =
          `<div class="reply-box">` +
          `<div class="reply-label">↳ Trả lời ${qSender}</div>` +
          `<div class="reply-text">${escapeHtml(m.replyTo.text)}</div>` +
          `</div>`;
      }

      // Text body
      const textHtml = m.text
        ? `<div class="msg-text">${formatTextWithLinksHtml(m.text)}</div>`
        : '';

      // Images grid
      let imgsHtml = '';
      if (m.images && m.images.length > 0) {
        const validImgs = m.images
          .map((origUrl) => {
            const resolved = imgMap && imgMap.get ? imgMap.get(origUrl) : null;
            return sanitizeUrl(resolved || origUrl, true);
          })
          .filter(Boolean);

        if (validImgs.length > 0) {
          const gridClass = validImgs.length === 1 ? 'img-grid single' : validImgs.length === 2 ? 'img-grid two' : 'img-grid multi';
          const caption = `${senderLabel}${fullTs ? ' · ' + fullTs : ''}`;
          imgsHtml =
            `<div class="${gridClass}">` +
            validImgs
              .map(
                (src) =>
                  `<img src="${escapeHtml(src)}" alt="Ảnh đính kèm" loading="lazy" class="msg-img" data-caption="${escapeHtml(caption)}">`
              )
              .join('') +
            `</div>`;
        }
      }

      // Attachments (video, audio, file, link)
      let attsHtml = '';
      if (m.attachments && m.attachments.length > 0) {
        attsHtml =
          `<div class="att-list">` +
          m.attachments
            .map((att) => {
              const icon = att.type === 'video' ? '🎬'
                : att.type === 'audio' ? '🎤'
                : att.type === 'file' ? '📄'
                : '🔗';
              const safeHref = sanitizeUrl(att.url || '', false);
              const label = escapeHtml(att.label || (att.type === 'video' ? 'Video' : att.type === 'audio' ? 'Tin nhắn thoại' : safeHref || 'Tệp đính kèm'));
              if (safeHref) {
                return `<a class="att-chip" href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer"><span>${icon}</span><span>${label}</span></a>`;
              }
              return `<div class="att-chip"><span>${icon}</span><span>${label}</span></div>`;
            })
            .join('') +
          `</div>`;
      }

      if (!textHtml && !imgsHtml && !attsHtml && !replyHtml) continue;

      const bubbleClass = (!textHtml && !attsHtml && !replyHtml && imgsHtml) ? 'bubble media-only' : 'bubble';

      const reactionsHtml = (m.reactions && m.reactions.length > 0)
        ? `<div class="reactions">${escapeHtml(m.reactions.join(' '))}</div>`
        : '';

      const senderRowHtml = (!m.isMe && !isSameClusterPrev)
        ? `<div class="sender-name">${escapeHtml(senderLabel)}</div>`
        : '';

      const avatarHtml = !m.isMe
        ? (!isSameClusterNext
          ? `<div class="avatar" title="${escapeHtml(senderLabel)}">${escapeHtml(getInitials(senderLabel))}</div>`
          : `<div class="avatar spacer" aria-hidden="true"></div>`)
        : '';

      const metaHtml = (!isSameClusterNext && shortTime)
        ? `<div class="msg-time" title="${escapeHtml(fullTs)}">${escapeHtml(shortTime)}</div>`
        : '';

      const searchHaystack = [
        senderLabel,
        m.text || '',
        m.replyTo ? m.replyTo.text : '',
        ...(m.attachments || []).map((a) => a.label || ''),
      ].join(' ').toLowerCase();

      htmlParts.push(
        `<div class="msg-row ${sideClass} ${posClass}" data-role="${sideClass}" data-media="${hasMedia ? '1' : '0'}" data-search="${escapeHtml(searchHaystack)}" title="${escapeHtml(fullTs)}">` +
        avatarHtml +
        `<div class="msg-col">` +
        senderRowHtml +
        `<div class="bubble-wrap">` +
        `<div class="${bubbleClass}">${replyHtml}${textHtml}${imgsHtml}${attsHtml}</div>` +
        reactionsHtml +
        `</div>` +
        metaHtml +
        `</div></div>`
      );
    }

    const monthOptionsHtml = months.length > 1
      ? `<select id="jump-month" class="ctrl-select" title="Nhảy nhanh tới tháng">` +
        `<option value="">📅 Nhảy tới tháng...</option>` +
        months.map((mo) => `<option value="month-${escapeHtml(mo.key)}">${escapeHtml(mo.label)}</option>`).join('') +
        `</select>`
      : '';

    const rangeText = stats.firstTimestamp && stats.lastTimestamp
      ? `${stats.firstTimestamp} → ${stats.lastTimestamp}`
      : `Xuất lúc ${exportedStr}`;

    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(name)} — Lịch sử Messenger</title>
<style>
:root{
  --bg:#f0f2f5;--surface:#ffffff;--surface-2:#f7f8fa;--border:#e4e6eb;
  --text:#050505;--text-muted:#65676b;--accent:#0084ff;--accent-hover:#0070db;
  --me-bg:linear-gradient(135deg,#0099ff 0%,#0068ff 100%);--me-text:#ffffff;
  --them-bg:#ffffff;--them-text:#050505;--them-shadow:0 1px 2px rgba(0,0,0,.08);
  --pill-bg:#e4e6eb;--reply-bg:rgba(0,0,0,.06);--me-reply-bg:rgba(255,255,255,.18);
  --highlight:#ffe58f;--highlight-text:#111;
}
[data-theme="dark"]{
  --bg:#0e1013;--surface:#18191a;--surface-2:#242526;--border:#323436;
  --text:#e4e6eb;--text-muted:#a8abaf;--accent:#2d88ff;--accent-hover:#4599ff;
  --me-bg:linear-gradient(135deg,#0084ff 0%,#005ce6 100%);--me-text:#ffffff;
  --them-bg:#242526;--them-text:#e4e6eb;--them-shadow:0 1px 2px rgba(0,0,0,.35);
  --pill-bg:#2c2d2e;--reply-bg:rgba(255,255,255,.07);--me-reply-bg:rgba(255,255,255,.16);
  --highlight:#966d00;--highlight-text:#fff;
}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{
  background:var(--bg);color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
  font-size:14.5px;line-height:1.45;min-height:100vh;
}
.topbar{
  position:sticky;top:0;z-index:50;
  background:var(--surface);border-bottom:1px solid var(--border);
  backdrop-filter:blur(10px);
}
.topbar-inner{
  max-width:860px;margin:0 auto;padding:12px 16px;
  display:flex;flex-direction:column;gap:10px;
}
.header-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.title-wrap{display:flex;align-items:center;gap:12px;min-width:0}
.hero-avatar{
  width:42px;height:42px;border-radius:50%;flex-shrink:0;
  background:var(--me-bg);color:#fff;font-weight:700;font-size:15px;
  display:flex;align-items:center;justify-content:center;
  box-shadow:0 2px 8px rgba(0,132,255,.28);
}
.title-meta{min-width:0}
.title-meta h1{font-size:17px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.title-meta .sub{font-size:12px;color:var(--text-muted);margin-top:1px}
.header-actions{display:flex;align-items:center;gap:6px}
.icon-btn{
  border:1px solid var(--border);background:var(--surface-2);color:var(--text);
  border-radius:8px;padding:6px 10px;font-size:12.5px;font-weight:600;
  cursor:pointer;display:inline-flex;align-items:center;gap:5px;
  transition:background .15s,border-color .15s;
}
.icon-btn:hover{border-color:var(--accent);color:var(--accent)}
.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.search-box{position:relative;flex:1;min-width:180px}
.search-box input{
  width:100%;padding:7px 72px 7px 32px;border-radius:20px;
  border:1px solid var(--border);background:var(--surface-2);color:var(--text);
  font-size:13px;outline:none;transition:border-color .15s;
}
.search-box input:focus{border-color:var(--accent)}
.search-icon{position:absolute;left:11px;top:50%;transform:translateY(-50%);font-size:13px;opacity:.6;pointer-events:none}
.search-count{position:absolute;right:12px;top:50%;transform:translateY(-50%);font-size:11.5px;color:var(--text-muted)}
.filter-group{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.chip{
  border:1px solid var(--border);background:transparent;color:var(--text-muted);
  border-radius:16px;padding:5px 11px;font-size:12px;font-weight:600;cursor:pointer;
  transition:all .15s;
}
.chip:hover{border-color:var(--accent);color:var(--text)}
.chip.active{background:var(--accent);border-color:var(--accent);color:#fff}
.ctrl-select{
  border:1px solid var(--border);background:var(--surface-2);color:var(--text);
  border-radius:16px;padding:5px 10px;font-size:12px;outline:none;cursor:pointer;
}
.stats-strip{
  max-width:860px;margin:14px auto 0;padding:0 16px;
}
.stats-card{
  background:var(--surface);border:1px solid var(--border);border-radius:12px;
  padding:10px 14px;display:flex;align-items:center;justify-content:space-between;
  flex-wrap:wrap;gap:10px;font-size:12.5px;color:var(--text-muted);
}
.stats-items{display:flex;gap:14px;flex-wrap:wrap}
.stats-items b{color:var(--text)}
.chat-wrap{
  max-width:860px;margin:0 auto;padding:14px 16px 64px;
  display:flex;flex-direction:column;
}
.date-divider{
  display:flex;justify-content:center;margin:18px 0 12px;
}
.date-divider span{
  background:var(--pill-bg);color:var(--text-muted);
  font-size:11.5px;font-weight:600;padding:4px 12px;border-radius:999px;
}
.sys-row{display:flex;justify-content:center;margin:8px 0}
.sys-pill{
  font-size:12px;color:var(--text-muted);background:var(--surface);
  border:1px solid var(--border);padding:4px 12px;border-radius:999px;
  text-align:center;max-width:85%;
}
.msg-row{
  display:flex;align-items:flex-end;gap:8px;margin-top:2px;
}
.msg-row.pos-single,.msg-row.pos-first{margin-top:10px}
.msg-row.me{justify-content:flex-end}
.msg-row.them{justify-content:flex-start}
.msg-row.hidden,.date-divider.hidden,.sys-row.hidden{display:none!important}
.avatar{
  width:28px;height:28px;border-radius:50%;flex-shrink:0;
  background:#6c757d;color:#fff;font-size:11px;font-weight:700;
  display:flex;align-items:center;justify-content:center;margin-bottom:2px;
}
.avatar.spacer{visibility:hidden}
.msg-col{display:flex;flex-direction:column;max-width:min(74%,560px);min-width:0}
.msg-row.me .msg-col{align-items:flex-end}
.msg-row.them .msg-col{align-items:flex-start}
.sender-name{
  font-size:11.5px;font-weight:600;color:var(--text-muted);
  margin:0 0 3px 10px;
}
.bubble-wrap{position:relative;display:flex;flex-direction:column;max-width:100%}
.msg-row.me .bubble-wrap{align-items:flex-end}
.bubble{
  padding:9px 13px;border-radius:18px;word-break:break-word;
  overflow-wrap:anywhere;max-width:100%;
}
.msg-row.me .bubble{background:var(--me-bg);color:var(--me-text)}
.msg-row.them .bubble{background:var(--them-bg);color:var(--them-text);box-shadow:var(--them-shadow)}
.bubble.media-only{background:transparent!important;box-shadow:none!important;padding:0!important}
.msg-row.me.pos-first .bubble{border-bottom-right-radius:5px}
.msg-row.me.pos-mid .bubble{border-top-right-radius:5px;border-bottom-right-radius:5px}
.msg-row.me.pos-last .bubble{border-top-right-radius:5px}
.msg-row.them.pos-first .bubble{border-bottom-left-radius:5px}
.msg-row.them.pos-mid .bubble{border-top-left-radius:5px;border-bottom-left-radius:5px}
.msg-row.them.pos-last .bubble{border-top-left-radius:5px}
.reply-box{
  font-size:12px;padding:6px 9px;border-radius:10px;margin-bottom:6px;
  border-left:3px solid currentColor;background:var(--reply-bg);opacity:.92;
}
.msg-row.me .reply-box{background:var(--me-reply-bg)}
.reply-label{font-weight:600;font-size:11px;opacity:.85;margin-bottom:2px}
.reply-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.msg-text{white-space:pre-wrap}
.msg-link{color:inherit;text-decoration:underline;text-underline-offset:2px;word-break:break-all}
.msg-row.them .msg-link{color:var(--accent)}
.img-grid{display:grid;gap:4px;margin-top:6px}
.bubble.media-only .img-grid{margin-top:0}
.img-grid.single{grid-template-columns:1fr}
.img-grid.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.img-grid.multi{grid-template-columns:repeat(3,minmax(0,1fr))}
.msg-img{
  width:100%;max-height:360px;object-fit:cover;border-radius:14px;
  display:block;cursor:zoom-in;background:var(--surface-2);
  transition:transform .15s,opacity .15s;
}
.img-grid.two .msg-img,.img-grid.multi .msg-img{aspect-ratio:1/1;max-height:190px}
.msg-img:hover{opacity:.93}
.att-list{display:flex;flex-direction:column;gap:5px;margin-top:6px}
.msg-text:empty+.att-list{margin-top:0}
.att-chip{
  display:inline-flex;align-items:center;gap:6px;padding:6px 10px;
  border-radius:10px;background:var(--reply-bg);color:inherit;
  text-decoration:none;font-size:12.5px;font-weight:500;
}
.msg-row.me .att-chip{background:var(--me-reply-bg)}
.att-chip:hover{text-decoration:underline}
.reactions{
  display:inline-flex;align-items:center;gap:2px;margin-top:-7px;
  padding:2px 7px;border-radius:999px;font-size:12px;
  background:var(--surface);color:var(--text);
  border:1px solid var(--border);box-shadow:0 1px 3px rgba(0,0,0,.12);
  align-self:flex-end;position:relative;z-index:2;
}
.msg-row.them .reactions{align-self:flex-start}
.msg-time{
  font-size:11px;color:var(--text-muted);margin-top:3px;padding:0 6px;
}
mark.hl{background:var(--highlight);color:var(--highlight-text);border-radius:3px;padding:0 2px}
.empty-state{
  display:none;text-align:center;padding:48px 16px;color:var(--text-muted);font-size:14px;
}
.empty-state.show{display:block}
.lightbox{
  position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.88);
  display:none;flex-direction:column;align-items:center;justify-content:center;padding:24px;
}
.lightbox.open{display:flex}
.lightbox img{max-width:92vw;max-height:80vh;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
.lb-caption{color:#e4e6eb;font-size:13px;margin-top:12px;text-align:center}
.lb-btn{
  position:fixed;background:rgba(255,255,255,.14);color:#fff;border:none;
  width:42px;height:42px;border-radius:50%;font-size:20px;cursor:pointer;
  display:flex;align-items:center;justify-content:center;
}
.lb-btn:hover{background:rgba(255,255,255,.28)}
.lb-close{top:18px;right:20px}
.lb-prev{left:18px;top:50%;transform:translateY(-50%)}
.lb-next{right:18px;top:50%;transform:translateY(-50%)}
@media (max-width:600px){
  .msg-col{max-width:84%}
  .topbar-inner{padding:10px 12px}
  .chat-wrap{padding:10px 10px 48px}
}
@media print{
  body{background:#fff;color:#000}
  .topbar .toolbar,.header-actions,.lightbox{display:none!important}
  .topbar{position:static;border-bottom:1px solid #ccc}
  .msg-row{break-inside:avoid}
  .msg-row.me .bubble{background:#0084ff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="header-row">
      <div class="title-wrap">
        <div class="hero-avatar">${escapeHtml(getInitials(name))}</div>
        <div class="title-meta">
          <h1>${escapeHtml(name)}</h1>
          <div class="sub">${escapeHtml(rangeText)}</div>
        </div>
      </div>
      <div class="header-actions">
        <button class="icon-btn" id="btn-theme" type="button" title="Đổi giao diện Sáng/Tối">🌙 Tối</button>
        <button class="icon-btn" id="btn-print" type="button" title="In hoặc Lưu thành PDF">🖨️ In / PDF</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="search-box">
        <span class="search-icon">🔍</span>
        <input id="search-input" type="search" placeholder="Tìm kiếm trong cuộc trò chuyện..." autocomplete="off">
        <span class="search-count" id="search-count"></span>
      </div>
      <div class="filter-group" role="tablist">
        <button class="chip active" data-filter="all" type="button">Tất cả</button>
        <button class="chip" data-filter="me" type="button">Của tôi</button>
        <button class="chip" data-filter="them" type="button">Đối phương</button>
        <button class="chip" data-filter="media" type="button">Ảnh &amp; Tệp</button>
      </div>
      ${monthOptionsHtml}
    </div>
  </div>
</header>

<section class="stats-strip">
  <div class="stats-card">
    <div class="stats-items">
      <span>Tổng: <b>${stats.total.toLocaleString('vi-VN')}</b> tin nhắn</span>
      <span>Bạn: <b>${stats.myMessages.toLocaleString('vi-VN')}</b></span>
      <span>Đối phương: <b>${stats.theirMessages.toLocaleString('vi-VN')}</b></span>
      <span>Ảnh: <b>${stats.imageCount.toLocaleString('vi-VN')}</b></span>
    </div>
    <span>Xuất ngày ${escapeHtml(exportedStr)}</span>
  </div>
</section>

<main class="chat-wrap" id="chat-list">
${htmlParts.join('\n')}
  <div class="empty-state" id="empty-state">Không tìm thấy tin nhắn nào phù hợp với bộ lọc hiện tại.</div>
</main>

<div class="lightbox" id="lightbox" role="dialog" aria-modal="true">
  <button class="lb-btn lb-close" id="lb-close" type="button" aria-label="Đóng">✕</button>
  <button class="lb-btn lb-prev" id="lb-prev" type="button" aria-label="Ảnh trước">‹</button>
  <img id="lb-img" src="" alt="Xem ảnh lớn">
  <div class="lb-caption" id="lb-caption"></div>
  <button class="lb-btn lb-next" id="lb-next" type="button" aria-label="Ảnh tiếp theo">›</button>
</div>

<script>
(function(){
  const root = document.documentElement;
  const btnTheme = document.getElementById('btn-theme');
  const btnPrint = document.getElementById('btn-print');
  const searchInput = document.getElementById('search-input');
  const searchCount = document.getElementById('search-count');
  const emptyState = document.getElementById('empty-state');
  const jumpMonth = document.getElementById('jump-month');
  const chips = Array.from(document.querySelectorAll('.chip'));
  const rows = Array.from(document.querySelectorAll('.msg-row, .sys-row'));
  const dividers = Array.from(document.querySelectorAll('.date-divider'));
  let activeFilter = 'all';

  function applyTheme(theme){
    root.setAttribute('data-theme', theme);
    btnTheme.textContent = theme === 'dark' ? '☀️ Sáng' : '🌙 Tối';
    try{ localStorage.setItem('msgr_export_theme', theme); }catch(_){}
  }
  try{
    const saved = localStorage.getItem('msgr_export_theme');
    if(saved === 'dark' || saved === 'light') applyTheme(saved);
    else if(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) applyTheme('dark');
  }catch(_){}

  btnTheme.addEventListener('click', () => {
    applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
  btnPrint.addEventListener('click', () => window.print());

  if(jumpMonth){
    jumpMonth.addEventListener('change', () => {
      if(!jumpMonth.value) return;
      const el = document.getElementById(jumpMonth.value);
      if(el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function applyFilters(){
    const q = (searchInput.value || '').trim().toLowerCase();
    let visible = 0;

    for(const row of rows){
      const role = row.getAttribute('data-role');
      const hasMedia = row.getAttribute('data-media') === '1';
      const hay = row.getAttribute('data-search') || '';

      let ok = true;
      if(activeFilter === 'me') ok = role === 'me';
      else if(activeFilter === 'them') ok = role === 'them';
      else if(activeFilter === 'media') ok = hasMedia;

      if(ok && q) ok = hay.includes(q);
      row.classList.toggle('hidden', !ok);
      if(ok) visible++;
    }

    // Hide date dividers with no visible rows beneath them
    const children = Array.from(document.getElementById('chat-list').children);
    let lastDivider = null;
    let dividerHasVisible = false;
    for(const child of children){
      if(child.classList.contains('date-divider')){
        if(lastDivider) lastDivider.classList.toggle('hidden', !dividerHasVisible);
        lastDivider = child;
        dividerHasVisible = false;
      }else if((child.classList.contains('msg-row') || child.classList.contains('sys-row')) && !child.classList.contains('hidden')){
        dividerHasVisible = true;
      }
    }
    if(lastDivider) lastDivider.classList.toggle('hidden', !dividerHasVisible);

    searchCount.textContent = (q || activeFilter !== 'all') ? (visible + ' kết quả') : '';
    emptyState.classList.toggle('show', visible === 0);
  }

  chips.forEach(c => c.addEventListener('click', () => {
    chips.forEach(x => x.classList.remove('active'));
    c.classList.add('active');
    activeFilter = c.getAttribute('data-filter') || 'all';
    applyFilters();
  }));

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 140);
  });

  // Lightbox
  const imgs = Array.from(document.querySelectorAll('.msg-img'));
  const lb = document.getElementById('lightbox');
  const lbImg = document.getElementById('lb-img');
  const lbCaption = document.getElementById('lb-caption');
  const lbPrev = document.getElementById('lb-prev');
  const lbNext = document.getElementById('lb-next');
  let curIdx = -1;

  function showLightbox(idx){
    if(idx < 0 || idx >= imgs.length) return;
    curIdx = idx;
    lbImg.src = imgs[idx].src;
    lbCaption.textContent = (imgs[idx].getAttribute('data-caption') || '') + ' (' + (idx + 1) + '/' + imgs.length + ')';
    lb.classList.add('open');
    lbPrev.style.display = imgs.length > 1 ? 'flex' : 'none';
    lbNext.style.display = imgs.length > 1 ? 'flex' : 'none';
  }
  function closeLightbox(){ lb.classList.remove('open'); curIdx = -1; }

  imgs.forEach((img, idx) => img.addEventListener('click', () => showLightbox(idx)));
  document.getElementById('lb-close').addEventListener('click', closeLightbox);
  lb.addEventListener('click', (e) => { if(e.target === lb) closeLightbox(); });
  lbPrev.addEventListener('click', () => showLightbox((curIdx - 1 + imgs.length) % imgs.length));
  lbNext.addEventListener('click', () => showLightbox((curIdx + 1) % imgs.length));
  document.addEventListener('keydown', (e) => {
    if(!lb.classList.contains('open')) return;
    if(e.key === 'Escape') closeLightbox();
    else if(e.key === 'ArrowLeft') showLightbox((curIdx - 1 + imgs.length) % imgs.length);
    else if(e.key === 'ArrowRight') showLightbox((curIdx + 1) % imgs.length);
  });
})();
</script>
</body>
</html>`;
  }

  const exported = {
    escapeHtml,
    sanitizeUrl,
    unwrapFacebookRedirect,
    normalizeSlug,
    normalizeWhitespace,
    isNoiseText,
    isSystemNotice,
    parseReplyHeader,
    isTimestampDivider,
    isTimeOnlyString,
    combineDateAndTime,
    parseTimestamp,
    parseAriaMetadata,
    formatDateKey,
    formatDateHeading,
    formatShortTime,
    formatFullDateTime,
    normalizeMessage,
    messagesMatch,
    mergeMessage,
    createMessageCollector,
    computeConversationStats,
    buildJsonExport,
    buildTextExport,
    buildMarkdownExport,
    buildHtmlExport,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.MessengerExportCore = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
