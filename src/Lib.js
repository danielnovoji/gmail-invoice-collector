/**
 * Lib.gs — הלוגיקה הטהורה של אוסף החשבוניות. אין צורך לערוך את הקובץ הזה.
 *
 * Pure logic for the invoice collector: classification, file naming, search
 * queries, dates, the summary email. Nothing here touches Gmail, Drive or any
 * other Google service, so the same file runs in Apps Script and in Node
 * (see test/). Everything is exposed through a single global, InvoiceLib, so
 * these helpers don't show up in the Apps Script editor's "Run" dropdown.
 */
var InvoiceLib = (function () {
  'use strict';

  var SUPPORTED_TYPES = ['pdf', 'jpg', 'png'];
  var MIME_BY_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' };
  var EXT_BY_MIME = {
    'application/pdf': 'pdf',
    'application/x-pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/pjpeg': 'jpg',
    'image/png': 'png',
  };
  // One-letter Hebrew prefixes (ו, ה, ב, ל, מ, ש, כ) that can be glued to a keyword.
  var HEBREW_PREFIXES = 'והבלמשכ';
  var EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
  var DOMAIN_RE = /^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
  // Control characters and invisible bidi marks (common in Hebrew sender names).
  var INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g;
  // Characters Windows/macOS won't accept in file names (the accountant downloads these).
  var ILLEGAL_RE = /[\\/:*?"<>|]/g;

  // ------------------------------------------------------------------ text

  function truncate(value, max) {
    var chars = Array.from(String(value == null ? '' : value));
    return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Makes any string safe to use as (part of) a file name. */
  function sanitizeName(value, maxLen) {
    var s = value == null ? '' : String(value);
    try {
      s = s.normalize('NFC');
    } catch (e) {
      // normalize() unavailable: keep the string as is
    }
    s = s
      .replace(INVISIBLE_RE, '')
      // בע"מ -> בע״מ : keep Hebrew abbreviations readable instead of dropping the quote
      .replace(/([א-ת])"([א-ת])/g, '$1״$2')
      .replace(ILLEGAL_RE, ' ')
      .replace(/\s+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^[\s.\-_]+|[\s.\-_]+$/g, '');
    if (maxLen) {
      var chars = Array.from(s);
      if (chars.length > maxLen) s = chars.slice(0, maxLen).join('').replace(/[\s.\-_]+$/, '');
    }
    return s;
  }

  function normalizeForMatch(s) {
    return ' ' + String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
  }

  /**
   * True if `text` contains one of `keywords` as a whole word or phrase.
   * Allows a Hebrew prefix (לחשבונית, והקבלה) and an English plural (invoices),
   * but not a keyword buried inside another word (קבלה inside התקבלה).
   */
  function textHasKeyword(text, keywords) {
    var hay = normalizeForMatch(text);
    if (!hay.trim()) return false;
    return (keywords || []).some(function (k) {
      var kw = normalizeForMatch(k).trim();
      if (!kw) return false;
      var re = new RegExp(' (?:[' + HEBREW_PREFIXES + ']{1,2})?' + escapeRegExp(kw) + '(?:s|es)? ', 'u');
      return re.test(hay);
    });
  }

  function hasLink(text) {
    return /https?:\/\/[^\s"'<>]+/i.test(String(text || ''));
  }

  // ------------------------------------------------------------- addresses

  function normalizeEmail(s) {
    return String(s || '').trim().toLowerCase();
  }

  function isEmail(s) {
    return EMAIL_RE.test(String(s || '').trim());
  }

  function unquote(s) {
    var t = String(s || '').trim();
    if (t.length >= 2 && t.charAt(0) === '"' && t.charAt(t.length - 1) === '"') t = t.slice(1, -1);
    return t.replace(/\\(.)/g, '$1').trim();
  }

  /** "Name" <a@b.com> | Name <a@b.com> | a@b.com | a@b.com (Name) -> {name, email} */
  function parseAddress(raw) {
    var s = String(raw || '').trim();
    var m = s.match(/^(.*?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/);
    if (m) return { name: unquote(m[1]), email: m[2].toLowerCase() };
    var e = s.match(/[^\s<>"',;()]+@[^\s<>"',;()]+/);
    if (e) {
      var rest = s.replace(e[0], '').replace(/[<>()]/g, ' ');
      return { name: unquote(rest), email: e[0].toLowerCase() };
    }
    return { name: unquote(s), email: '' };
  }

  /** Splits an address header on commas that are not inside quotes or <>. */
  function splitAddressList(header) {
    var out = [];
    var cur = '';
    var inQuote = false;
    var inAngle = false;
    var escaped = false;
    Array.from(String(header || '')).forEach(function (ch) {
      if (escaped) {
        cur += ch;
        escaped = false;
        return;
      }
      if (ch === '\\' && inQuote) escaped = true;
      else if (ch === '"') inQuote = !inQuote;
      else if (ch === '<' && !inQuote) inAngle = true;
      else if (ch === '>' && !inQuote) inAngle = false;
      if (ch === ',' && !inQuote && !inAngle) {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
        return;
      }
      cur += ch;
    });
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function parseAddressList(header) {
    return splitAddressList(header)
      .map(parseAddress)
      .filter(function (a) {
        return a.email;
      });
  }

  /** 'a@x.com, b@y.com' -> ['a@x.com', 'b@y.com'] */
  function parseEmailList(value) {
    return String(value || '')
      .split(/[,;\s]+/)
      .map(function (s) {
        return s.trim();
      })
      .filter(Boolean);
  }

  /**
   * Does `email` match one of `patterns`? A pattern is either a full address
   * ('noreply@x.co.il', exact match) or a domain ('@x.co.il' or 'x.co.il',
   * matching that domain and its subdomains, but not 'evilx.co.il').
   */
  function senderMatches(email, patterns) {
    var e = normalizeEmail(email);
    if (!e || e.indexOf('@') < 0) return false;
    var domain = e.split('@').pop();
    return (patterns || []).some(function (p) {
      var pat = normalizeEmail(p);
      if (!pat) return false;
      if (pat.indexOf('@') > 0) return e === pat;
      var d = pat.replace(/^@/, '');
      return domain === d || domain.slice(-(d.length + 1)) === '.' + d;
    });
  }

  // ----------------------------------------------------------- attachments

  function normalizeExt(ext) {
    var e = String(ext || '').trim().toLowerCase().replace(/^\./, '');
    return e === 'jpeg' ? 'jpg' : e;
  }

  function extFromName(name) {
    var m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || '').trim());
    return m ? normalizeExt(m[1]) : '';
  }

  /** Real file type of an attachment, trusting a known extension first, then the MIME type. */
  function attachmentExt(filename, mimeType) {
    var fromName = extFromName(filename);
    if (SUPPORTED_TYPES.indexOf(fromName) >= 0) return fromName;
    return EXT_BY_MIME[String(mimeType || '').toLowerCase()] || fromName;
  }

  function mimeForExt(ext) {
    return MIME_BY_EXT[normalizeExt(ext)] || 'application/octet-stream';
  }

  function isInlinePart(disposition, contentId) {
    var d = String(disposition || '').trim().toLowerCase();
    if (d.indexOf('attachment') === 0) return false;
    if (d.indexOf('inline') === 0) return true;
    return !!contentId;
  }

  /**
   * Keeps only attachments worth saving. PDFs are always kept; images (when
   * enabled) are dropped if inline or smaller than minImageBytes, which is how
   * logos and signature images look.
   * parts: [{filename, mimeType, size, isInline, ...}]
   */
  function selectAttachments(parts, o) {
    var types = ((o && o.fileTypes) || ['pdf']).map(normalizeExt);
    var minImage = (o && o.minImageBytes) || 0;
    var out = [];
    (parts || []).forEach(function (p) {
      var ext = attachmentExt(p.filename, p.mimeType);
      if (types.indexOf(ext) < 0) return;
      if (ext !== 'pdf' && (p.isInline || (p.size || 0) < minImage)) return;
      out.push(Object.assign({}, p, { ext: ext }));
    });
    return out;
  }

  /** DD.MM.YYYY_sender_original-name.ext (dateStr is YYYY-MM-DD) */
  function buildFileName(p) {
    var ext = normalizeExt(p.ext) || extFromName(p.originalName) || 'pdf';
    var stem = String(p.originalName || '').trim().replace(/\.[A-Za-z0-9]{1,5}$/, '');
    var sender = sanitizeName(p.senderName, 40) || sanitizeName(p.senderEmail, 40) || 'unknown';
    var file = sanitizeName(stem, 80) || 'document';
    return fileDate(p.dateStr) + '_' + sender + '_' + file + '.' + ext;
  }

  /** name.pdf -> name_2.pdf, name_3.pdf ... until it is not in `taken`. */
  function uniqueName(name, taken) {
    var list = taken || [];
    if (list.indexOf(name) < 0) return name;
    var dot = name.lastIndexOf('.');
    var stem = dot > 0 ? name.slice(0, dot) : name;
    var ext = dot > 0 ? name.slice(dot) : '';
    for (var i = 2; ; i++) {
      var candidate = stem + '_' + i + ext;
      if (list.indexOf(candidate) < 0) return candidate;
    }
  }

  // -------------------------------------------------------- classification

  /**
   * msg: {fromEmail, replyToEmails, isManual}
   * o:   {outgoingSenders, myAddresses, requireSelfReplyTo}
   * -> {category: 'outgoing' | 'incoming' | null, reason}
   *
   * Invoicing services (Morning etc.) send for every business from the same
   * address, so a message from them is only "outgoing" when its Reply-To is
   * one of the owner's addresses. Otherwise it's a supplier who also uses the
   * service (or the service billing us), i.e. incoming.
   */
  function classifyMessage(msg, o) {
    var mine = ((o && o.myAddresses) || []).map(normalizeEmail).filter(Boolean);
    var from = normalizeEmail(msg.fromEmail);
    if (senderMatches(from, o && o.outgoingSenders)) {
      if (o.requireSelfReplyTo === false) return { category: 'outgoing', reason: 'outgoing-sender' };
      var replyTo = (msg.replyToEmails || []).map(normalizeEmail);
      var isMine = replyTo.some(function (e) {
        return mine.indexOf(e) >= 0;
      });
      return isMine
        ? { category: 'outgoing', reason: 'outgoing-sender' }
        : { category: 'incoming', reason: 'outgoing-sender-not-mine' };
    }
    if (from && mine.indexOf(from) >= 0) {
      return msg.isManual
        ? { category: 'incoming', reason: 'manual-from-me' }
        : { category: null, reason: 'from-me' };
    }
    return { category: 'incoming', reason: 'default' };
  }

  /**
   * Decides what to do with one message.
   * info: {dateStr, from: {name, email}, replyTo: [], subject, bodyText, parts: [], isManual}
   * o:    classifyMessage options + {fileTypes, minImageBytes, keywords, excludeSubjectKeywords}
   * -> {action: 'save' | 'link' | 'skip', category, reason, monthKey, files: [{part, name}], skip}
   */
  function planMessage(info, o) {
    var from = info.from || {};
    var cls = classifyMessage({ fromEmail: from.email, replyToEmails: info.replyTo, isManual: info.isManual }, o);
    var plan = {
      action: 'skip',
      category: cls.category,
      reason: cls.reason,
      monthKey: monthKey(info.dateStr),
      files: [],
      skip: null,
    };
    if (!cls.category) {
      plan.skip = 'from-me';
      return plan;
    }
    if (!info.isManual && textHasKeyword(info.subject, o.excludeSubjectKeywords)) {
      plan.skip = 'excluded-subject';
      return plan;
    }
    var attachments = selectAttachments(info.parts, o);
    // Mail from an invoicing service on behalf of someone else reaches us without
    // the keyword search, so require a keyword here (filters out newsletters).
    if (!info.isManual && cls.reason === 'outgoing-sender-not-mine') {
      var hay = [info.subject]
        .concat(
          attachments.map(function (a) {
            return a.filename;
          })
        )
        .join(' \n ');
      if (!textHasKeyword(hay, o.keywords)) {
        plan.skip = 'no-keyword';
        return plan;
      }
    }
    if (attachments.length) {
      var used = [];
      plan.action = 'save';
      plan.files = attachments.map(function (a) {
        var name = uniqueName(
          buildFileName({
            dateStr: info.dateStr,
            senderName: from.name,
            senderEmail: from.email,
            originalName: a.filename,
            ext: a.ext,
          }),
          used
        );
        used.push(name);
        return { part: a, name: name };
      });
      return plan;
    }
    if (info.isManual || (hasLink(info.bodyText) && textHasKeyword(info.subject, o.keywords))) {
      plan.action = 'link';
      return plan;
    }
    plan.skip = 'no-attachment';
    return plan;
  }

  // ---------------------------------------------------------------- search

  function quoteTerm(t) {
    var s = String(t || '')
      .replace(/["{}()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    return /\s/.test(s) ? '"' + s + '"' : s;
  }

  /** Gmail's search syntax for a label name: spaces and slashes become dashes. */
  function labelToSearch(name) {
    return String(name).trim().replace(/[\s/]+/g, '-');
  }

  /**
   * Builds the Gmail search strings.
   * o: {keywords, outgoingSenders, excludeLabels, afterSec, beforeSec, newerThanDays}
   * -> {outgoing, incoming, manual}
   *   outgoing: everything from the invoicing services (classified later by Reply-To)
   *   incoming: keyword matches from anyone else, excluding mail the owner sent
   *   manual:   label filter for the manually labelled query (used with labelIds)
   * The date-window queries deliberately don't exclude the "done" labels: Gmail
   * may apply label filters per thread, which would hide a new invoice that
   * arrives in an already-labelled thread. The caller checks labels per message.
   */
  function buildSearchQueries(o) {
    var senders = (o.outgoingSenders || [])
      .map(function (s) {
        return String(s).trim().replace(/^@/, '');
      })
      .filter(Boolean)
      .map(function (s) {
        return 'from:' + s;
      });
    var terms = (o.keywords || []).map(quoteTerm).filter(Boolean);
    var labels = (o.excludeLabels || []).filter(Boolean).map(function (l) {
      return '-label:' + labelToSearch(l);
    });
    var common = ['-from:me'];
    if (o.afterSec) common.push('after:' + o.afterSec);
    if (o.beforeSec) common.push('before:' + o.beforeSec);
    if (o.newerThanDays) common.push('newer_than:' + o.newerThanDays + 'd');
    var tail = common.join(' ');
    return {
      outgoing: senders.length ? '{' + senders.join(' ') + '} ' + tail : '',
      incoming: terms.length
        ? ['{' + terms.join(' ') + '}']
            .concat(
              senders.map(function (s) {
                return '-' + s;
              })
            )
            .concat([tail])
            .join(' ')
        : '',
      manual: labels.join(' '),
    };
  }

  // ----------------------------------------------------------------- dates

  /** '2026-11-14' -> '2026-11' */
  function monthKey(dateStr) {
    return String(dateStr || '').slice(0, 7);
  }

  /** addMonths('2026-01', -1) -> '2025-12' */
  function addMonths(key, delta) {
    var parts = String(key).split('-');
    var total = Number(parts[0]) * 12 + (Number(parts[1]) - 1) + delta;
    var y = Math.floor(total / 12);
    var m = total - y * 12 + 1;
    return y + '-' + (m < 10 ? '0' : '') + m;
  }

  // Dates are kept as YYYY-MM-DD inside (they compare and sort as text) and shown day first.

  /** '2026-11-30' -> '30/11/2026' */
  function displayDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
  }

  /** '2026-11-30' -> '30.11.2026' (file names can't contain "/") */
  function fileDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? m[3] + '.' + m[2] + '.' + m[1] : String(iso || '');
  }

  /** A date typed in CONFIG: '01/01/2026', '1.1.2026' or '2026-01-01' -> '2026-01-01', or null. */
  function parseUserDate(value) {
    var s = String(value == null ? '' : value).trim();
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (m) return (calendarDate(+m[1], +m[2], +m[3]) || {}).iso || null;
    m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
    return m ? (calendarDate(+m[3], +m[2], +m[1]) || {}).iso || null : null;
  }

  /** A file name in the old year-first format, '2026-11-30_x.pdf' -> '30.11.2026_x.pdf'; otherwise null. */
  function dayFirstFileName(name) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(_.*)$/.exec(String(name || ''));
    return m ? m[3] + '.' + m[2] + '.' + m[1] + m[4] : null;
  }

  /** The month before the month of `dateStr`. */
  function previousMonthKey(dateStr) {
    return addMonths(monthKey(dateStr), -1);
  }

  function monthLabel(key, lang) {
    var parts = String(key).split('-');
    return strings(lang).months[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  // ---------------------------------------------------------- invoice date

  var DAY_MS = 24 * 3600 * 1000;
  var BIDI_RE = /[​-‏‪-‮⁠-⁩﻿]/g;
  var EN_MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  var HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  var HE_MONTH = '(' + HE_MONTHS.join('|') + '|מרס)';
  // Words just before a date that say what it is. Words that disqualify the date come
  // first, so "due date" or "order date" is read as one phrase, not as "date".
  var DATE_WORD_RE = new RegExp(
    '(' +
      [
        '\\b(?:due|order|delivery|deliver(?:ed)?|ship(?:ped|ping)?|print(?:ed)?|expir\\w*|valid\\w*|period|pay\\s+by)\\b(?:\\s+date\\b)?',
        'פירעון', 'פרעון', 'לתשלום', 'תשלום\\s+עד', 'תוקף', 'ערך', 'אספקה', 'משלוח', 'הזמנה', 'הודפס', 'הדפסה', 'תקופ',
      ].join('|') +
      ')|(' +
      ['תאריך', 'הופק', 'הונפק', '\\bdated?\\b', '\\bissued\\b'].join('|') +
      ')',
    'gi'
  );
  var DATE_PATTERNS = [
    // 30/11/2026, 30.11.26, 30-11-2026; 11/30/2026 only when 30 can't be the month
    {
      re: /(?<![\d./])(?<!\d-)(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g,
      parse: function (m) {
        var short = m[4].length === 2;
        var y = Number(m[4]) + (short ? 2000 : 0);
        return calendarDate(y, +m[3], +m[1], short) || calendarDate(y, +m[1], +m[3], short);
      },
    },
    // 2026-11-30
    {
      re: /(?<![\d./])(?<!\d-)(\d{4})([./-])(\d{1,2})\2(\d{1,2})(?!\d)/g,
      parse: function (m) {
        return calendarDate(+m[1], +m[3], +m[4]);
      },
    },
    // 30 November 2026, 30 Nov. 2026
    {
      re: new RegExp('(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+' + EN_MONTH + '\\.?,?\\s+(\\d{4})(?!\\d)', 'gi'),
      parse: function (m) {
        return calendarDate(+m[3], enMonth(m[2]), +m[1]);
      },
    },
    // November 30, 2026
    {
      re: new RegExp('\\b' + EN_MONTH + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)', 'gi'),
      parse: function (m) {
        return calendarDate(+m[3], enMonth(m[1]), +m[2]);
      },
    },
    // 30 בנובמבר 2026
    {
      re: new RegExp('(?<!\\d)(\\d{1,2})\\s+[בל]?-?' + HE_MONTH + '\\s*,?\\s*(\\d{4})(?!\\d)', 'g'),
      parse: function (m) {
        return calendarDate(+m[3], m[2] === 'מרס' ? 3 : HE_MONTHS.indexOf(m[2]) + 1, +m[1]);
      },
    },
  ];

  function enMonth(word) {
    return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(String(word).slice(0, 3).toLowerCase()) + 1;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** -> {day (days since 1970), iso: 'YYYY-MM-DD', short} or null if there is no such day. */
  function calendarDate(y, m, d, short) {
    if (!(y >= 2000 && y <= 2099 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    var t = Date.UTC(y, m - 1, d);
    if (new Date(t).getUTCDate() !== d) return null; // 31/11
    return { day: t / DAY_MS, iso: y + '-' + pad2(m) + '-' + pad2(d), short: !!short };
  }

  /**
   * Finds the invoice's own date in the text read from the invoice file.
   * receivedStr is the day the email arrived ('YYYY-MM-DD'). Only dates from maxDaysBefore
   * days before it up to one day after it count: later dates are due dates or cheque dates.
   * A date right after "תאריך", "Date" and the like wins; dates after "לתשלום עד", "Due",
   * "הזמנה" and the like are ignored. Without such a label, all the dates found must be in
   * one month, otherwise there is no answer. A two-digit year (30/11/26) needs a label.
   * -> {date: 'YYYY-MM-DD', how: 'label' | 'only'} or null
   */
  function findInvoiceDate(text, receivedStr, maxDaysBefore) {
    var s = String(text || '').replace(BIDI_RE, '').replace(/\r\n?/g, '\n');
    var r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(receivedStr || ''));
    var received = r && calendarDate(+r[1], +r[2], +r[3]);
    if (!received || !s.trim()) return null;
    var maxBefore = maxDaysBefore == null ? 180 : maxDaysBefore;

    var found = [];
    DATE_PATTERNS.forEach(function (p) {
      p.re.lastIndex = 0;
      var m;
      while ((m = p.re.exec(s))) {
        var d = p.parse(m);
        if (d) found.push({ start: m.index, end: m.index + m[0].length, d: d });
      }
    });
    found.sort(function (a, b) {
      return a.start - b.start;
    });

    var prevEnd = 0;
    var labelled = null;
    var kept = [];
    found.forEach(function (f) {
      if (f.start < prevEnd) return; // part of a date already read
      // What it is depends on the last telling word between the previous date (or the line start) and this one.
      var lineStart = s.lastIndexOf('\n', f.start - 1) + 1;
      var before = s.slice(Math.max(lineStart, prevEnd, f.start - 40), f.start);
      prevEnd = f.end;
      if (f.d.day > received.day + 1 || f.d.day < received.day - maxBefore) return;
      var kind = null;
      var w;
      DATE_WORD_RE.lastIndex = 0;
      while ((w = DATE_WORD_RE.exec(before))) kind = w[1] ? 'skip' : 'label';
      if (kind === 'skip') return;
      if (f.d.short && kind !== 'label') return; // 3.11.26 alone is as likely a code as a date
      if (kind === 'label' && !labelled) labelled = f.d;
      kept.push(f.d);
    });
    if (labelled) return { date: labelled.iso, how: 'label' };
    var oneMonth =
      kept.length &&
      kept.every(function (d) {
        return d.iso.slice(0, 7) === kept[0].iso.slice(0, 7);
      });
    return oneMonth ? { date: kept[0].iso, how: 'only' } : null;
  }

  // --------------------------------------------------------- document type

  var DOC_TYPES = ['taxInvoice', 'taxInvoiceReceipt', 'receipt', 'creditNote', 'other'];
  // The title of the document, after normalizeForMatch. Longer phrases come first, so at the
  // same spot "חשבונית מס קבלה" wins over "חשבונית מס", and "חשבונית מס זיכוי" over both.
  var DOC_TYPE_RE = new RegExp(
    ' (?:[' + HEBREW_PREFIXES + ']{1,2})?(?:' +
      '(חשבונית מס ו?קבלה|tax invoice (?:and )?receipt|invoice (?:and )?receipt)' +
      '|(חשבונית (?:מס )?זיכוי|credit (?:note|memo))' +
      '|(חשבונית מס|tax invoice)' +
      '|(קבלה|receipt)' +
      ')(?= )',
    'u'
  );
  var DOC_TYPE_BY_GROUP = [null, 'taxInvoiceReceipt', 'creditNote', 'taxInvoice', 'receipt'];

  /**
   * What kind of document this is: 'taxInvoice' (חשבונית מס), 'taxInvoiceReceipt'
   * (חשבונית מס קבלה), 'receipt' (קבלה), 'creditNote' (חשבונית זיכוי) or 'other'.
   * sources: texts to look in, most reliable first (the file's own text, its name, the
   * email subject). The first one that names a type decides, by the type it names first.
   * A bare "חשבונית" or "invoice" doesn't say which kind, so it doesn't decide anything.
   */
  function documentType(sources) {
    var list = sources || [];
    for (var i = 0; i < list.length; i++) {
      // "חשבונית מס' 77" is "invoice no. 77", not a tax invoice
      var text = String(list[i] || '').replace(/מס\s*['׳]/g, 'מספר');
      var m = DOC_TYPE_RE.exec(normalizeForMatch(text));
      if (!m) continue;
      for (var g = 1; g < DOC_TYPE_BY_GROUP.length; g++) if (m[g]) return DOC_TYPE_BY_GROUP[g];
    }
    return 'other';
  }

  // -------------------------------------------------------------- encoding

  /** base64url (as Gmail returns it) -> standard padded base64. */
  function normalizeBase64(s) {
    var t = String(s || '')
      .replace(/[\s=]/g, '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    while (t.length % 4) t += '=';
    return t;
  }

  /** Signed byte array (as Apps Script returns digests) -> lowercase hex. */
  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i] & 0xff;
      out += (b < 16 ? '0' : '') + b.toString(16);
    }
    return out;
  }

  function utf8Length(str) {
    var n = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }

  /** Splits an array into JSON strings of at most maxBytes each (Script Properties allow ~9KB per value). */
  function chunkJsonArray(items, maxBytes) {
    var chunks = [];
    var cur = [];
    (items || []).forEach(function (item) {
      var next = cur.concat([item]);
      if (cur.length && utf8Length(JSON.stringify(next)) > maxBytes) {
        chunks.push(JSON.stringify(cur));
        cur = [item];
      } else {
        cur = next;
      }
    });
    if (cur.length) chunks.push(JSON.stringify(cur));
    return chunks;
  }

  // ----------------------------------------------------------------- links

  function gmailLink(messageId, account) {
    return (
      'https://mail.google.com/mail/' +
      (account ? '?authuser=' + encodeURIComponent(account) : '') +
      '#all/' +
      encodeURIComponent(messageId)
    );
  }

  function driveFolderLink(id) {
    return 'https://drive.google.com/drive/folders/' + encodeURIComponent(id);
  }

  /** Escapes a value for use inside '...' in a Drive API query. */
  function driveQueryEscape(s) {
    return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  // ---------------------------------------------------------------- config

  function isHour(v) {
    return typeof v === 'number' && v % 1 === 0 && v >= 0 && v <= 23;
  }

  function isStringArray(v) {
    return (
      Array.isArray(v) &&
      v.every(function (x) {
        return typeof x === 'string';
      })
    );
  }

  /** Returns a list of problems (empty when the config is fine). Messages are bilingual on purpose. */
  function validateConfig(c) {
    var p = [];
    if (!c || typeof c !== 'object') return ['CONFIG חסר / CONFIG is missing'];
    if (['he', 'en'].indexOf(c.LANGUAGE) < 0) p.push("LANGUAGE: 'he' או/or 'en'");
    if (!isHour(c.DAILY_HOUR)) p.push('DAILY_HOUR: מספר שלם 0-23 / integer 0-23');
    if (!isHour(c.SUMMARY_HOUR)) p.push('SUMMARY_HOUR: מספר שלם 0-23 / integer 0-23');
    if (!(typeof c.SUMMARY_DAY === 'number' && c.SUMMARY_DAY % 1 === 0 && c.SUMMARY_DAY >= 1 && c.SUMMARY_DAY <= 28)) {
      p.push('SUMMARY_DAY: מספר שלם 1-28 / integer 1-28');
    }
    if (typeof c.DATE_FROM_FILE !== 'boolean') p.push('DATE_FROM_FILE: true/false');
    if (typeof c.SPLIT_BY_TYPE !== 'boolean') p.push('SPLIT_BY_TYPE: true/false');
    var cf = c.COLLECT_FROM;
    if (cf != null && cf !== '') {
      if (!parseUserDate(cf)) p.push("COLLECT_FROM: תאריך כמו '01/01/2026', או ריק / a date like '01/01/2026', or ''");
    }
    var tf = c.DOC_TYPE_FOLDERS || {};
    var typeNames = {};
    DOC_TYPES.forEach(function (k) {
      var v = tf[k];
      if (typeof v !== 'string' || !v.trim() || /[/\\]/.test(v)) {
        p.push('DOC_TYPE_FOLDERS.' + k + ': שם תיקייה בלי / / folder name without /');
      } else if (typeNames[v.trim()]) {
        p.push('DOC_TYPE_FOLDERS.' + k + ': כל סוג צריך שם אחר / each type needs a different name');
      } else {
        typeNames[v.trim()] = true;
      }
    });
    if (!(typeof c.FIRST_RUN_DAYS === 'number' && c.FIRST_RUN_DAYS % 1 === 0 && c.FIRST_RUN_DAYS >= 1 && c.FIRST_RUN_DAYS <= 365)) {
      p.push('FIRST_RUN_DAYS: מספר שלם 1-365 / integer 1-365');
    }
    if (!(typeof c.MIN_IMAGE_KB === 'number' && c.MIN_IMAGE_KB >= 0)) p.push('MIN_IMAGE_KB: מספר 0 ומעלה / number >= 0');
    if (!isStringArray(c.SEARCH_KEYWORDS) || !c.SEARCH_KEYWORDS.some(Boolean)) {
      p.push('SEARCH_KEYWORDS: רשימה של לפחות מילה אחת / list with at least one word');
    }
    if (!isStringArray(c.EXCLUDE_SUBJECT_KEYWORDS)) p.push('EXCLUDE_SUBJECT_KEYWORDS: רשימה / must be a list');
    if (!isStringArray(c.OUTGOING_SENDERS)) {
      p.push('OUTGOING_SENDERS: רשימה / must be a list');
    } else {
      c.OUTGOING_SENDERS.forEach(function (s) {
        if (!isEmail(s) && !DOMAIN_RE.test(String(s).trim())) {
          p.push('OUTGOING_SENDERS: "' + s + '" אינו כתובת או דומיין / is not an address or @domain');
        }
      });
    }
    if (typeof c.OUTGOING_REQUIRE_SELF_REPLY_TO !== 'boolean') p.push('OUTGOING_REQUIRE_SELF_REPLY_TO: true/false');
    if (!isStringArray(c.MY_ADDRESSES)) {
      p.push('MY_ADDRESSES: רשימה / must be a list');
    } else {
      c.MY_ADDRESSES.forEach(function (s) {
        if (!isEmail(s)) p.push('MY_ADDRESSES: "' + s + '" אינה כתובת מייל / is not an email address');
      });
    }
    var acct = c.EXPECTED_ACCOUNT;
    if (acct != null && (typeof acct !== 'string' || (acct.trim() && !isEmail(acct)))) {
      p.push("EXPECTED_ACCOUNT: כתובת מייל אחת, אפשר ריקה / one email address, may be ''");
    }
    if (typeof c.ACCOUNTANT_EMAIL !== 'string') {
      p.push("ACCOUNTANT_EMAIL: מחרוזת, אפשר ריקה / string, may be ''");
    } else {
      parseEmailList(c.ACCOUNTANT_EMAIL).forEach(function (s) {
        if (!isEmail(s)) p.push('ACCOUNTANT_EMAIL: "' + s + '" אינה כתובת מייל / is not an email address');
      });
    }
    if (!isStringArray(c.FILE_TYPES) || !c.FILE_TYPES.length) {
      p.push("FILE_TYPES: לפחות סוג אחד / at least one of 'pdf', 'jpg', 'png'");
    } else {
      c.FILE_TYPES.forEach(function (t) {
        if (SUPPORTED_TYPES.indexOf(normalizeExt(t)) < 0) p.push('FILE_TYPES: "' + t + '" לא נתמך / not supported');
      });
    }
    var f = c.FOLDERS || {};
    ['ROOT', 'INCOMING', 'OUTGOING'].forEach(function (k) {
      if (typeof f[k] !== 'string' || !f[k].trim() || /[/\\]/.test(f[k])) {
        p.push('FOLDERS.' + k + ': שם תיקייה בלי / / folder name without /');
      }
    });
    if (f.INCOMING && f.INCOMING === f.OUTGOING) p.push('FOLDERS: INCOMING ו-OUTGOING חייבים להיות שונים / must differ');
    var l = c.LABELS || {};
    var labelNames = [];
    ['PROCESSED', 'MANUAL', 'LINK_ONLY'].forEach(function (k) {
      if (typeof l[k] !== 'string' || !l[k].trim()) p.push('LABELS.' + k + ': חסר / missing');
      else labelNames.push(l[k].trim().toLowerCase());
    });
    if (labelNames.length === 3 && (labelNames[0] === labelNames[1] || labelNames[0] === labelNames[2] || labelNames[1] === labelNames[2])) {
      p.push('LABELS: שלוש התוויות חייבות להיות שונות / the three labels must differ');
    }
    return p;
  }

  // --------------------------------------------------------------- strings

  var STRINGS = {
    he: {
      dir: 'rtl',
      months: ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'],
      category: { incoming: 'נכנסת', outgoing: 'יוצאת' },
      summarySubject: function (m) {
        return 'סיכום חשבוניות: ' + m;
      },
      summaryTitle: function (m) {
        return 'סיכום חשבוניות לחודש ' + m;
      },
      docTypes: { taxInvoice: 'חשבונית מס', taxInvoiceReceipt: 'חשבונית מס קבלה', receipt: 'קבלה', creditNote: 'חשבונית זיכוי', other: 'אחר' },
      colIncoming: 'נכנסות',
      colOutgoing: 'יוצאות',
      total: 'סה״כ',
      incomingCount: 'חשבוניות נכנסות שנשמרו',
      outgoingCount: 'חשבוניות יוצאות שנשמרו',
      openFolder: 'פתיחת תיקיית החודש ב-Drive',
      lateTitle: 'חשבוניות שהגיעו באיחור לחודשים קודמים',
      lateHint: 'החשבוניות האלה הגיעו אחרי שהסיכום של החודש שלהן כבר נשלח. הן נשמרו בתיקייה של החודש שכתוב בחשבונית.',
      noDateTitle: 'חשבוניות שלא נמצא בהן תאריך',
      noDateHint: 'הסקריפט לא מצא תאריך בקבצים האלה, ולכן שמר אותם לפי היום שבו הגיע המייל. כדאי לבדוק שהן בחודש הנכון.',
      linkOnlyTitle: 'מיילים עם קישור בלבד',
      linkOnlyHint:
        'במיילים האלה אין קובץ מצורף, רק קישור לחשבונית. צריך להיכנס לקישור, להוריד את החשבונית ולהוסיף אותה לתיקייה.',
      errorsTitle: 'שגיאות',
      errorsHint: 'הקבצים מהמיילים האלה לא נשמרו. הסקריפט מנסה שוב עד 3 פעמים. אם השגיאה נשארת, כדאי לשמור אותם ידנית.',
      none: 'אין.',
      incomplete: 'עיבוד המיילים של החודש עוד לא הסתיים, ולכן ייתכן שהמספרים חלקיים. העיבוד ממשיך אוטומטית.',
      testRun: 'זו הרצה ידנית, לכן הסיכום נשלח רק אליך ולא לרואה החשבון.',
      col: { date: 'תאריך', invoiceDate: 'תאריך החשבונית', month: 'נשמרה בחודש', category: 'סוג', from: 'שולח', subject: 'נושא', error: 'שגיאה' },
      openEmail: 'פתיחה ב-Gmail',
      footer: 'המייל נשלח אוטומטית מסקריפט איסוף החשבוניות.',
      mailerName: 'איסוף חשבוניות',
      collectDoneSubject: 'איסוף החשבוניות מהמיילים הישנים הסתיים',
      runErrorSubject: '(שגיאה כללית בריצה)',
      log: {
        servicesMissing:
          'שירותי Gmail ו-Drive של Apps Script לא מופעלים. ודא שהחלפת את התוכן של appsscript.json בגרסה שמגיעה עם הסקריפט (README.he.md, סעיף 1).',
        configInvalid: 'יש בעיות ב-CONFIG שבראש Code.gs:',
        wrongAccount: function (expected, actual) {
          return (
            'הסקריפט מוגדר לרוץ בחשבון ' + expected + ', אבל הוא רץ עכשיו בחשבון ' + (actual || 'לא ידוע') +
            '. פתחו את script.google.com כשאתם מחוברים לחשבון הנכון (README.he.md, סעיף 1), או עדכנו את EXPECTED_ACCOUNT ב-CONFIG. שום דבר לא שונה.'
          );
        },
        locked: 'ריצה אחרת עדיין פעילה, הריצה הזו מדלגת.',
        myAddresses: function (list) {
          return 'הכתובות שלך (לבדיקת Reply-To): ' + list;
        },
        setupLabels: function (created) {
          return created.length ? 'נוצרו תוויות: ' + created.join(', ') : 'התוויות כבר קיימות.';
        },
        setupFolder: function (url) {
          return 'תיקיית החשבוניות: ' + url;
        },
        setupTriggers: function (d, s, day) {
          return 'נוצרו triggers: ריצה יומית בשעה ' + d + ':00, וסיכום של החודש הקודם ב-' + day + ' לכל חודש בשעה ' + s + ':00.';
        },
        setupDone: 'ההתקנה הסתיימה. אפשר להריץ עכשיו runDaily() כדי להתחיל בלי לחכות לריצה של מחר.',
        dryHeader: function (days) {
          return 'בדיקה יבשה של ' + days + ' הימים האחרונים. שום קובץ לא נשמר ושום מייל לא מתויג.';
        },
        queryOutgoing: 'יוצאות',
        queryIncoming: 'נכנסות',
        dryQuery: function (kind, q) {
          return 'חיפוש ' + kind + ': ' + q;
        },
        dryNoManualLabel: function (name) {
          return 'התווית "' + name + '" עוד לא קיימת (setup ייצור אותה), לכן אין מיילים שסומנו ידנית.';
        },
        dryFound: function (n) {
          return 'נמצאו ' + n + ' מיילים לבדיקה.';
        },
        manual: 'סומן ידנית',
        save: 'שמירה',
        link: 'קישור בלבד',
        skip: 'דילוג',
        error: 'שגיאה',
        dateFromFile: function (date) {
          return 'תאריך החשבונית: ' + date + ' (מתוך הקובץ)';
        },
        dateNotFound: 'לא נמצא תאריך בקובץ, לכן לפי היום שבו הגיע המייל',
        dateError: function (msg) {
          return 'לא הצלחתי לקרוא את הקובץ (' + msg + '), לכן לפי היום שבו הגיע המייל';
        },
        tempNotDeleted: function (id) {
          return 'לא הצלחתי למחוק עותק זמני ב-Drive (' + id + '). אפשר למחוק אותו ידנית.';
        },
        nameExists: '(כבר יש קובץ בשם הזה. בריצה אמיתית ייבדק התוכן: אם הוא זהה, הקובץ לא יישמר שוב, ואם לא, יתווסף לשם _2)',
        skipReason: {
          'from-me': 'נשלח ממך',
          'excluded-subject': 'הנושא מכיל מילה מ-EXCLUDE_SUBJECT_KEYWORDS',
          'no-keyword': 'נשלח מתוכנת חשבוניות בשם עסק אחר, ואין מילת חיפוש בנושא או בשם הקובץ',
          'no-attachment': 'אין קובץ מתאים, וגם אין קישור עם מילת חיפוש בנושא',
        },
        foreignReplyTo: function (list) {
          return 'השולח הוא תוכנת חשבוניות, אבל ה-Reply-To (' + (list || 'אין') + ') אינו אחת הכתובות שלך, לכן נכנסת.';
        },
        dryTimeout: function (done, total) {
          return 'נעצר בגלל מגבלת הזמן אחרי ' + done + ' מתוך ' + total + ' מיילים.';
        },
        dryTotals: function (s) {
          return (
            'סיכום: ' + s.files + ' קבצים היו נשמרים (' + s.incoming + ' נכנסות, ' + s.outgoing + ' יוצאות), ' +
            s.linkOnly + ' מיילים עם קישור בלבד, ' + s.skipped + ' דילוגים, ' + s.already + ' שכבר טופלו בעבר, ' +
            s.errors + ' שגיאות.' +
            (s.noDate ? ' ב-' + s.noDate + ' קבצים לא נמצא תאריך, והם לפי היום שבו הגיע המייל.' : '')
          );
        },
        dryEnd: 'אם התוצאה נראית נכונה, הרץ setup(). אם לא, עדכן את CONFIG והרץ שוב dryRun().',
        saved: function (path) {
          return 'נשמר: ' + path;
        },
        duplicate: function (path) {
          return 'הקובץ כבר קיים, לא נשמר שוב: ' + path;
        },
        logged: function (subject) {
          return 'נרשם כקישור בלבד: ' + subject;
        },
        runStats: function (s) {
          return (
            'סיום ריצה: ' + s.files + ' קבצים נשמרו (' + s.incoming + ' נכנסות, ' + s.outgoing + ' יוצאות), ' +
            s.duplicates + ' כפילויות, ' + s.linkOnly + ' קישורים, ' + s.errors + ' שגיאות.'
          );
        },
        continuation: 'לא הספקתי לסיים בריצה הזו. ההמשך ירוץ אוטומטית בעוד דקה.',
        continuationLimit: 'הגעתי למספר ההמשכים המרבי להיום. העיבוד ימשיך בריצה של מחר.',
        failed: function (subject, msg) {
          return 'שגיאה במייל "' + subject + '": ' + msg;
        },
        uninstallDone: function (n) {
          return 'נמחקו ' + n + ' triggers. הקבצים ב-Drive והתוויות ב-Gmail נשארו.';
        },
        collectFromMissing: "כתבו ב-COLLECT_FROM שב-CONFIG מאיזה תאריך לאסוף, למשל '01/01/2026', שמרו והריצו שוב.",
        collectNeedsSetup: 'הריצו קודם setup().',
        collectStarted: function (from) {
          return (
            'אוסף מיילים מ-' + from + ' ועד היום. הריצה הזו עובדת כמה דקות, ואחריה העבודה ממשיכה לבד, ריצה כל דקה. ' +
            'אם יש הרבה מיילים, היא ממשיכה גם בימים הבאים. כשהיא תסתיים יגיע אליך מייל.'
          );
        },
        collectDone: function (from, n) {
          return 'סיימתי לאסוף את המיילים מ-' + from + ' ועד היום. נשמרו ' + n + ' קבצים חדשים.';
        },
        tidyNoFolder: 'תיקיית החשבוניות עוד לא קיימת. הריצו קודם setup().',
        tidyMoved: function (path) {
          return 'הועבר: ' + path;
        },
        tidyRenamed: function (path) {
          return 'שם חדש: ' + path;
        },
        tidyFailed: function (name, msg) {
          return 'לא הצלחתי לסדר את ' + name + ' (' + msg + '). הקובץ נשאר כמו שהיה.';
        },
        tidyMore: function (s) {
          return 'עד עכשיו הועברו ' + s.moved + ' קבצים ושונה השם של ' + s.renamed + '. נשארו עוד ' + s.left + ', הריצו שוב את tidyOldFiles.';
        },
        tidyDone: function (s) {
          return (
            'הסידור הסתיים: הועברו ' + s.moved + ' קבצים לתיקיות לפי סוג, ושונה השם של ' + s.renamed + ' קבצים לתאריך יום.חודש.שנה.' +
            (s.other ? ' ' + s.other + ' מהקבצים שהועברו הם ב"אחר", כי לא כתוב בהם איזה סוג מסמך הם. כדאי להציץ בהם.' : '') +
            (s.failed ? ' ' + s.failed + ' קבצים לא סודרו ונשארו כמו שהיו (פרטים למעלה).' : '')
          );
        },
        summarySent: function (m, to) {
          return 'הסיכום של ' + m + ' נשלח אל ' + to;
        },
        summaryAlready: function (m) {
          return 'הסיכום של ' + m + ' כבר נשלח.';
        },
        summaryNoLock: 'ריצה אחרת פעילה, לכן הסיכום נשלח בלי להשלים קודם את העיבוד.',
      },
    },
    en: {
      dir: 'ltr',
      months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
      category: { incoming: 'Incoming', outgoing: 'Outgoing' },
      summarySubject: function (m) {
        return 'Invoice summary: ' + m;
      },
      summaryTitle: function (m) {
        return 'Invoice summary for ' + m;
      },
      docTypes: { taxInvoice: 'Tax invoice', taxInvoiceReceipt: 'Tax invoice/receipt', receipt: 'Receipt', creditNote: 'Credit note', other: 'Other' },
      colIncoming: 'Incoming',
      colOutgoing: 'Outgoing',
      total: 'Total',
      incomingCount: 'Incoming invoices saved',
      outgoingCount: 'Outgoing invoices saved',
      openFolder: "Open this month's Drive folder",
      lateTitle: 'Late invoices for earlier months',
      lateHint: "These invoices arrived after their month's summary was sent. They were saved in the folder of the month written on the invoice.",
      noDateTitle: 'Invoices with no date found',
      noDateHint: 'No date was found in these files, so they were filed by the day the email arrived. Check that they are in the right month.',
      linkOnlyTitle: 'Emails with a link only',
      linkOnlyHint:
        'These emails have no attachment, only a link to the invoice. Open the link, download the invoice and add it to the folder.',
      errorsTitle: 'Errors',
      errorsHint: 'Files from these emails were not saved. The script retries up to 3 times; if the error stays, save them by hand.',
      none: 'None.',
      incomplete: "This month's emails haven't all been processed yet, so the numbers may be partial. Processing continues automatically.",
      testRun: 'This is a manual run, so the summary went only to you and not to the accountant.',
      col: { date: 'Date', invoiceDate: 'Invoice date', month: 'Filed in', category: 'Type', from: 'From', subject: 'Subject', error: 'Error' },
      openEmail: 'Open in Gmail',
      footer: 'Sent automatically by the invoice collector script.',
      mailerName: 'Invoice collector',
      collectDoneSubject: 'Finished collecting invoices from older emails',
      runErrorSubject: '(general run error)',
      log: {
        servicesMissing:
          "The Gmail and Drive advanced services aren't enabled. Replace appsscript.json with the one that ships with the script (README.md, Setting it up).",
        configInvalid: 'CONFIG at the top of Code.gs has problems:',
        wrongAccount: function (expected, actual) {
          return (
            'This script is set to run in ' + expected + ', but it is running in ' + (actual || 'an unknown account') +
            '. Open script.google.com signed in to the right account (README.md, Setting it up), or change EXPECTED_ACCOUNT in CONFIG. Nothing was changed.'
          );
        },
        locked: 'Another run is still active; skipping this one.',
        myAddresses: function (list) {
          return 'Your addresses (for the Reply-To check): ' + list;
        },
        setupLabels: function (created) {
          return created.length ? 'Created labels: ' + created.join(', ') : 'Labels already exist.';
        },
        setupFolder: function (url) {
          return 'Invoice folder: ' + url;
        },
        setupTriggers: function (d, s, day) {
          return 'Created triggers: daily run at ' + d + ':00, summary of the previous month on day ' + day + ' of each month at ' + s + ':00.';
        },
        setupDone: "Setup finished. Run runDaily() now if you don't want to wait for tomorrow's run.",
        dryHeader: function (days) {
          return 'Dry run over the last ' + days + ' days. Nothing is saved and no email is labelled.';
        },
        queryOutgoing: 'outgoing',
        queryIncoming: 'incoming',
        dryQuery: function (kind, q) {
          return 'Search (' + kind + '): ' + q;
        },
        dryNoManualLabel: function (name) {
          return 'Label "' + name + '" does not exist yet (setup creates it), so there are no manually labelled emails.';
        },
        dryFound: function (n) {
          return 'Found ' + n + ' emails to check.';
        },
        manual: 'manual',
        save: 'save',
        link: 'link only',
        skip: 'skip',
        error: 'error',
        dateFromFile: function (date) {
          return 'invoice date: ' + date + ' (from the file)';
        },
        dateNotFound: 'no date found in the file, so filed by the day the email arrived',
        dateError: function (msg) {
          return "couldn't read the file (" + msg + '), so filed by the day the email arrived';
        },
        tempNotDeleted: function (id) {
          return "Couldn't delete a temporary copy in Drive (" + id + '). You can delete it by hand.';
        },
        nameExists: '(a file with this name already exists; a real run compares contents: identical is skipped, different gets _2)',
        skipReason: {
          'from-me': 'sent by you',
          'excluded-subject': 'subject contains a word from EXCLUDE_SUBJECT_KEYWORDS',
          'no-keyword': 'sent by an invoicing service for another business, with no keyword in the subject or file name',
          'no-attachment': 'no matching attachment and no link with a keyword in the subject',
        },
        foreignReplyTo: function (list) {
          return 'Sender is an invoicing service, but Reply-To (' + (list || 'none') + ') is not one of your addresses, so: incoming.';
        },
        dryTimeout: function (done, total) {
          return 'Stopped at the time limit after ' + done + ' of ' + total + ' emails.';
        },
        dryTotals: function (s) {
          return (
            'Totals: ' + s.files + ' files would be saved (' + s.incoming + ' incoming, ' + s.outgoing + ' outgoing), ' +
            s.linkOnly + ' link-only emails, ' + s.skipped + ' skipped, ' + s.already + ' already handled, ' +
            s.errors + ' errors.' +
            (s.noDate ? ' ' + s.noDate + ' files had no date and are filed by the day the email arrived.' : '')
          );
        },
        dryEnd: 'If this looks right, run setup(). If not, adjust CONFIG and run dryRun() again.',
        saved: function (path) {
          return 'Saved: ' + path;
        },
        duplicate: function (path) {
          return 'Already saved, skipped: ' + path;
        },
        logged: function (subject) {
          return 'Logged as link-only: ' + subject;
        },
        runStats: function (s) {
          return (
            'Run finished: ' + s.files + ' files saved (' + s.incoming + ' incoming, ' + s.outgoing + ' outgoing), ' +
            s.duplicates + ' duplicates, ' + s.linkOnly + ' link-only, ' + s.errors + ' errors.'
          );
        },
        continuation: "Didn't finish in this run; continuing automatically in a minute.",
        continuationLimit: "Reached today's continuation limit; processing resumes with tomorrow's run.",
        failed: function (subject, msg) {
          return 'Error in email "' + subject + '": ' + msg;
        },
        uninstallDone: function (n) {
          return 'Deleted ' + n + ' triggers. Drive files and Gmail labels were kept.';
        },
        collectFromMissing: "Set COLLECT_FROM in CONFIG to the date to collect from, e.g. '01/01/2026', save, and run this again.",
        collectNeedsSetup: 'Run setup() first.',
        collectStarted: function (from) {
          return (
            'Collecting emails from ' + from + ' until today. This run works for a few minutes, then the work continues by itself, a run every minute. ' +
            "If there's a lot of mail it carries on over the next days. You'll get an email when it's done."
          );
        },
        collectDone: function (from, n) {
          return 'Finished collecting emails from ' + from + ' until today. ' + n + ' new files were saved.';
        },
        tidyNoFolder: "The invoice folder doesn't exist yet. Run setup() first.",
        tidyMoved: function (path) {
          return 'Moved: ' + path;
        },
        tidyRenamed: function (path) {
          return 'Renamed: ' + path;
        },
        tidyFailed: function (name, msg) {
          return "Couldn't tidy " + name + ' (' + msg + '). It was left as it was.';
        },
        tidyMore: function (s) {
          return 'So far ' + s.moved + ' files moved and ' + s.renamed + ' renamed; ' + s.left + ' are left. Run tidyOldFiles again.';
        },
        tidyDone: function (s) {
          return (
            'Tidy-up finished: ' + s.moved + ' files moved into type folders and ' + s.renamed + ' renamed to day-first dates.' +
            (s.other ? ' ' + s.other + ' of the moved files went to "other" because they don\'t say what kind of document they are. Worth a look.' : '') +
            (s.failed ? ' ' + s.failed + " files couldn't be tidied and were left as they were (details above)." : '')
          );
        },
        summarySent: function (m, to) {
          return 'Summary for ' + m + ' sent to ' + to;
        },
        summaryAlready: function (m) {
          return 'Summary for ' + m + ' was already sent.';
        },
        summaryNoLock: 'Another run is active, so the summary is sent without finishing processing first.',
      },
    },
  };

  function strings(lang) {
    return STRINGS[lang] || STRINGS.he;
  }

  // --------------------------------------------------------------- summary

  /**
   * d: {monthKey, incomingCount, outgoingCount, folderUrl, incomplete, testRun,
   *     byType:   {taxInvoice: {incoming, outgoing}, ...} or null (counts per document type),
   *     linkOnly: [{category, date, from, subject, link}],
   *     late:     [{date, month, category, from, subject, link}]  (date = invoice date, month = folder)
   *     noDate:   [{date, category, from, subject, link}]         (date = day the email arrived)
   *     errors:   [{date, from, subject, error, link}]}
   * -> {subject, html, text}
   */
  function buildSummary(d, lang) {
    var T = strings(lang);
    var month = monthLabel(d.monthKey, lang);
    var align = T.dir === 'rtl' ? 'right' : 'left';
    var linkOnly = d.linkOnly || [];
    var late = d.late || [];
    var noDate = d.noDate || [];
    var errors = d.errors || [];
    var cell = 'padding:6px 8px;border:1px solid #dadce0;text-align:' + align + ';vertical-align:top';
    var note = function (text, bg) {
      return '<p style="background:' + bg + ';padding:8px 12px;border-radius:6px">' + escapeHtml(text) + '</p>';
    };
    var table = function (headers, rows) {
      return (
        '<table style="border-collapse:collapse;margin:8px 0 16px">' +
        (headers.length
          ? '<tr>' +
            headers
              .map(function (h) {
                return '<th style="' + cell + ';background:#f1f3f4">' + escapeHtml(h) + '</th>';
              })
              .join('') +
            '</tr>'
          : '') +
        rows
          .map(function (r) {
            return (
              '<tr>' +
              r
                .map(function (c) {
                  return '<td style="' + cell + '">' + c + '</td>';
                })
                .join('') +
              '</tr>'
            );
          })
          .join('') +
        '</table>'
      );
    };
    var openLink = function (url) {
      return url ? '<a href="' + escapeHtml(url) + '">' + escapeHtml(T.openEmail) + '</a>' : '';
    };

    var h = [];
    var t = [];
    h.push('<div dir="' + T.dir + '" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#202124;text-align:' + align + '">');
    h.push('<h2 style="margin:0 0 12px">' + escapeHtml(T.summaryTitle(month)) + '</h2>');
    t.push(T.summaryTitle(month), '');
    if (d.testRun) {
      h.push(note(T.testRun, '#e8f0fe'));
      t.push(T.testRun, '');
    }
    if (d.incomplete) {
      h.push(note(T.incomplete, '#fef7e0'));
      t.push(T.incomplete, '');
    }
    var nIn = Number(d.incomingCount || 0);
    var nOut = Number(d.outgoingCount || 0);
    if (d.byType) {
      var rows = [];
      DOC_TYPES.forEach(function (k) {
        var c = d.byType[k] || {};
        var a = Number(c.incoming || 0);
        var b = Number(c.outgoing || 0);
        if (!a && !b) return;
        rows.push([escapeHtml(T.docTypes[k]), String(a), String(b)]);
        t.push(T.docTypes[k] + ': ' + a + ' ' + T.colIncoming + ', ' + b + ' ' + T.colOutgoing);
      });
      rows.push(['<b>' + escapeHtml(T.total) + '</b>', '<b>' + nIn + '</b>', '<b>' + nOut + '</b>']);
      h.push(table(['', T.colIncoming, T.colOutgoing], rows));
    } else {
      h.push(
        table(
          [],
          [
            [escapeHtml(T.incomingCount), '<b>' + nIn + '</b>'],
            [escapeHtml(T.outgoingCount), '<b>' + nOut + '</b>'],
          ]
        )
      );
    }
    t.push(T.incomingCount + ': ' + nIn, T.outgoingCount + ': ' + nOut);
    if (d.folderUrl) {
      h.push('<p><a href="' + escapeHtml(d.folderUrl) + '">' + escapeHtml(T.openFolder) + '</a></p>');
      t.push(T.openFolder + ': ' + d.folderUrl);
    }

    h.push('<h3 style="margin:20px 0 4px">' + escapeHtml(T.linkOnlyTitle) + ' (' + linkOnly.length + ')</h3>');
    t.push('', T.linkOnlyTitle + ' (' + linkOnly.length + ')');
    if (!linkOnly.length) {
      h.push('<p>' + escapeHtml(T.none) + '</p>');
      t.push(T.none);
    } else {
      h.push('<p style="color:#5f6368;margin:0">' + escapeHtml(T.linkOnlyHint) + '</p>');
      h.push(
        table(
          [T.col.date, T.col.category, T.col.from, T.col.subject, ''],
          linkOnly.map(function (e) {
            return [escapeHtml(displayDate(e.date)), escapeHtml(T.category[e.category] || ''), escapeHtml(e.from), escapeHtml(e.subject), openLink(e.link)];
          })
        )
      );
      linkOnly.forEach(function (e) {
        t.push('- ' + [displayDate(e.date), T.category[e.category] || '', e.from, e.subject].join(' | ') + (e.link ? '\n  ' + e.link : ''));
      });
    }

    if (late.length) {
      h.push('<h3 style="margin:20px 0 4px">' + escapeHtml(T.lateTitle) + ' (' + late.length + ')</h3>');
      h.push('<p style="color:#5f6368;margin:0">' + escapeHtml(T.lateHint) + '</p>');
      h.push(
        table(
          [T.col.invoiceDate, T.col.month, T.col.category, T.col.from, T.col.subject, ''],
          late.map(function (e) {
            return [
              escapeHtml(displayDate(e.date)), escapeHtml(monthLabel(e.month, lang)), escapeHtml(T.category[e.category] || ''),
              escapeHtml(e.from), escapeHtml(e.subject), openLink(e.link),
            ];
          })
        )
      );
      t.push('', T.lateTitle + ' (' + late.length + ')');
      late.forEach(function (e) {
        t.push('- ' + [displayDate(e.date), monthLabel(e.month, lang), T.category[e.category] || '', e.from, e.subject].join(' | ') + (e.link ? '\n  ' + e.link : ''));
      });
    }

    if (noDate.length) {
      h.push('<h3 style="margin:20px 0 4px">' + escapeHtml(T.noDateTitle) + ' (' + noDate.length + ')</h3>');
      h.push('<p style="color:#5f6368;margin:0">' + escapeHtml(T.noDateHint) + '</p>');
      h.push(
        table(
          [T.col.date, T.col.category, T.col.from, T.col.subject, ''],
          noDate.map(function (e) {
            return [escapeHtml(displayDate(e.date)), escapeHtml(T.category[e.category] || ''), escapeHtml(e.from), escapeHtml(e.subject), openLink(e.link)];
          })
        )
      );
      t.push('', T.noDateTitle + ' (' + noDate.length + ')');
      noDate.forEach(function (e) {
        t.push('- ' + [displayDate(e.date), T.category[e.category] || '', e.from, e.subject].join(' | ') + (e.link ? '\n  ' + e.link : ''));
      });
    }

    if (errors.length) {
      h.push('<h3 style="margin:20px 0 4px">' + escapeHtml(T.errorsTitle) + ' (' + errors.length + ')</h3>');
      h.push('<p style="color:#5f6368;margin:0">' + escapeHtml(T.errorsHint) + '</p>');
      h.push(
        table(
          [T.col.date, T.col.from, T.col.subject, T.col.error, ''],
          errors.map(function (e) {
            return [escapeHtml(displayDate(e.date)), escapeHtml(e.from), escapeHtml(e.subject), escapeHtml(e.error), openLink(e.link)];
          })
        )
      );
      t.push('', T.errorsTitle + ' (' + errors.length + ')');
      errors.forEach(function (e) {
        t.push('- ' + [displayDate(e.date), e.from, e.subject, e.error].join(' | ') + (e.link ? '\n  ' + e.link : ''));
      });
    }

    h.push('<p style="color:#80868b;font-size:12px;margin-top:24px">' + escapeHtml(T.footer) + '</p>');
    h.push('</div>');
    t.push('', T.footer);
    return { subject: T.summarySubject(month), html: h.join('\n'), text: t.join('\n') };
  }

  return {
    // text & names
    truncate: truncate,
    escapeHtml: escapeHtml,
    sanitizeName: sanitizeName,
    textHasKeyword: textHasKeyword,
    hasLink: hasLink,
    // addresses
    isEmail: isEmail,
    parseAddress: parseAddress,
    parseAddressList: parseAddressList,
    parseEmailList: parseEmailList,
    senderMatches: senderMatches,
    // attachments & files
    attachmentExt: attachmentExt,
    mimeForExt: mimeForExt,
    isInlinePart: isInlinePart,
    selectAttachments: selectAttachments,
    buildFileName: buildFileName,
    uniqueName: uniqueName,
    // decisions
    classifyMessage: classifyMessage,
    planMessage: planMessage,
    buildSearchQueries: buildSearchQueries,
    // dates
    monthKey: monthKey,
    addMonths: addMonths,
    previousMonthKey: previousMonthKey,
    monthLabel: monthLabel,
    displayDate: displayDate,
    fileDate: fileDate,
    parseUserDate: parseUserDate,
    dayFirstFileName: dayFirstFileName,
    findInvoiceDate: findInvoiceDate,
    // document types
    DOC_TYPES: DOC_TYPES,
    documentType: documentType,
    // encoding & storage
    normalizeBase64: normalizeBase64,
    bytesToHex: bytesToHex,
    utf8Length: utf8Length,
    chunkJsonArray: chunkJsonArray,
    // links
    gmailLink: gmailLink,
    driveFolderLink: driveFolderLink,
    driveQueryEscape: driveQueryEscape,
    // config, strings, summary
    validateConfig: validateConfig,
    strings: strings,
    buildSummary: buildSummary,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = InvoiceLib;
