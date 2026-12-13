'use strict';
// In-memory fakes of the Apps Script services the collector uses, so the real
// src/Code.js + src/Lib.js can run end to end in Node. They model the parts
// of each API the script relies on, not the whole API.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TZ = 'Asia/Jerusalem';
const DAY = 24 * 3600 * 1000;
const DOC_MIME = 'application/vnd.google-apps.document';
const SRC = path.join(__dirname, '..', 'src');

const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const toBuffer = (bytes) => Buffer.from(Array.from(bytes, (b) => b & 0xff));
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

function formatDate(date, tz, fmt) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}

function parseDate(str, tz) {
  const re = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
  const toUtc = (m) => Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const wanted = toUtc(re.exec(str));
  let guess = wanted;
  for (let i = 0; i < 3; i++) guess += wanted - toUtc(re.exec(formatDate(new Date(guess), tz, 'yyyy-MM-dd HH:mm:ss')));
  return new Date(guess);
}

function makeBlob(bytes, mime, name) {
  return {
    getBytes: () => bytes,
    getContentType: () => mime,
    getName: () => name,
    getDataAsString: () => toBuffer(bytes).toString('utf8'),
  };
}

/**
 * Creates a fresh fake Google account.
 * opts: {owner, now}
 * Returns {sandbox, env, run(code), config(), ...helpers}
 */
function createEnv(opts = {}) {
  const env = {
    owner: opts.owner || 'owner@gmail.com',
    now: opts.now || Date.now(),
    labels: [], // {id, name}
    messages: new Map(), // id -> {msg, atts: Map(attId -> Buffer), text}
    files: [], // {id, name, mimeType, parents, trashed, bytes, md5}
    props: new Map(),
    cache: new Map(),
    triggers: [],
    sent: [],
    logs: [],
    calls: { get: 0, modify: 0, list: 0, ocr: 0 },
    failCreate: null, // (resource) => boolean
    ocrFails: false, // converting a file to a Google Doc throws
    ocrText: null, // (Buffer) => the text Drive's OCR "reads"; default: the file's bytes as UTF-8
    attachmentsAsArrays: false,
    threadLevelLabelSearch: false, // label: in a query matches if any message in the thread has it
    lockFree: true,
  };
  let seq = 1;

  // ---------------------------------------------------------------- Gmail
  const labelSearchName = (name) => name.trim().replace(/[\s/]+/g, '-').toLowerCase();

  function termMatches(entry, term) {
    const m = entry.msg;
    const colon = term.indexOf(':');
    const op = !term.startsWith('"') && colon > 0 ? term.slice(0, colon) : null;
    const value = op ? term.slice(colon + 1) : term.replace(/"/g, '');
    const secs = Number(m.internalDate) / 1000;
    switch (op) {
      case 'from':
        return value === 'me' ? entry.fromEmail === env.owner : entry.fromHeader.toLowerCase().includes(value.toLowerCase());
      case 'label': {
        const scope = env.threadLevelLabelSearch ? [...env.messages.values()].filter((e) => e.msg.threadId === m.threadId) : [entry];
        return scope.some((e) =>
          e.msg.labelIds.some((id) => {
            const l = env.labels.find((x) => x.id === id);
            return l && labelSearchName(l.name) === value.toLowerCase();
          })
        );
      }
      case 'after':
        return secs > Number(value);
      case 'before':
        return secs < Number(value);
      case 'newer_than':
        return Number(m.internalDate) > env.now - parseInt(value, 10) * DAY;
      default:
        return entry.text.toLowerCase().includes(value.toLowerCase());
    }
  }

  function queryMatches(entry, q) {
    const tokens = String(q || '').match(/-?\{[^}]*\}|"[^"]*"|\S+/g) || [];
    return tokens.every((tok) => {
      const negate = tok.startsWith('-');
      const body = negate ? tok.slice(1) : tok;
      const hit = body.startsWith('{')
        ? (body.slice(1, -1).match(/"[^"]*"|\S+/g) || []).some((t) => termMatches(entry, t))
        : termMatches(entry, body);
      return negate ? !hit : hit;
    });
  }

  const Gmail = {
    Users: {
      getProfile: () => ({ emailAddress: env.owner }),
      Labels: {
        list: () => ({ labels: env.labels.map((l) => Object.assign({}, l)) }),
        create: (resource) => {
          const l = { id: 'Label_' + seq++, name: resource.name };
          env.labels.push(l);
          return Object.assign({}, l);
        },
      },
      Settings: { SendAs: { list: () => ({ sendAs: [{ sendAsEmail: env.owner }] }) } },
      Messages: {
        list: (user, o) => {
          env.calls.list++;
          const all = [...env.messages.values()]
            .filter((e) => !o.labelIds || o.labelIds.every((id) => e.msg.labelIds.includes(id)))
            .filter((e) => queryMatches(e, o.q))
            .sort((a, b) => Number(b.msg.internalDate) - Number(a.msg.internalDate));
          const start = Number(o.pageToken || 0);
          const page = all.slice(start, start + (o.maxResults || 100));
          const res = { messages: page.map((e) => ({ id: e.msg.id, threadId: e.msg.threadId })) };
          if (start + page.length < all.length) res.nextPageToken = String(start + page.length);
          return res;
        },
        get: (user, id) => {
          env.calls.get++;
          const e = env.messages.get(id);
          if (!e) throw new Error('Requested entity was not found.');
          return JSON.parse(JSON.stringify(e.msg));
        },
        modify: (resource, user, id) => {
          env.calls.modify++;
          const e = env.messages.get(id);
          (resource.addLabelIds || []).forEach((l) => {
            if (!e.msg.labelIds.includes(l)) e.msg.labelIds.push(l);
          });
          return { id };
        },
        Attachments: {
          get: (user, messageId, attId) => {
            const buf = env.messages.get(messageId).atts.get(attId);
            return { size: buf.length, data: env.attachmentsAsArrays ? toSigned(buf) : b64url(buf) };
          },
        },
      },
    },
  };

  /**
   * Adds a message to the mailbox.
   * m: {id, date (ms), from, replyTo, subject, html, labels: [names], attachments: [{filename, mimeType, content, inline, size}]}
   */
  function addMessage(m) {
    const id = m.id || 'm' + seq++;
    const html = m.html || '<p>שלום</p>';
    const headers = [
      { name: 'From', value: m.from },
      { name: 'Subject', value: m.subject || '' },
    ];
    if (m.replyTo) headers.push({ name: 'Reply-To', value: m.replyTo });
    const atts = new Map();
    const attParts = (m.attachments || []).map((a, i) => {
      const attId = 'att-' + id + '-' + i;
      const content = Buffer.from(a.content);
      atts.set(attId, content);
      const h = [{ name: 'Content-Disposition', value: (a.inline ? 'inline' : 'attachment') + '; filename="' + a.filename + '"' }];
      if (a.inline) h.push({ name: 'Content-ID', value: '<' + attId + '>' });
      return { mimeType: a.mimeType || 'application/pdf', filename: a.filename, headers: h, body: { size: a.size || content.length, attachmentId: attId } };
    });
    const msg = {
      id,
      threadId: m.threadId || 't-' + id,
      internalDate: String(m.date),
      labelIds: (m.labels || []).map((name) => env.labels.find((l) => l.name === name).id).concat(['INBOX']),
      payload: {
        mimeType: 'multipart/mixed',
        headers,
        parts: [
          {
            mimeType: 'multipart/alternative',
            parts: [{ mimeType: 'text/html', filename: '', headers: [], body: { size: html.length, data: b64url(Buffer.from(html)) } }],
          },
        ].concat(attParts),
      },
    };
    const fromEmail = (/<([^>]+)>/.exec(m.from) || [null, m.from])[1].toLowerCase();
    const text = [m.subject, html].concat((m.attachments || []).map((a) => a.filename)).join(' ');
    env.messages.set(id, { msg, atts, fromHeader: m.from, fromEmail, text });
    return id;
  }

  // ---------------------------------------------------------------- Drive
  const unescape = (s) => s.replace(/\\(.)/g, '$1');
  const Drive = {
    Files: {
      list: (o) => {
        const q = o.q;
        const parent = /'((?:\\.|[^'\\])*)' in parents/.exec(q);
        const name = /name = '((?:\\.|[^'\\])*)'/.exec(q);
        const mimeEq = /mimeType = '([^']+)'/.exec(q);
        const mimeNe = /mimeType != '([^']+)'/.exec(q);
        const files = env.files.filter(
          (f) =>
            (!parent || f.parents.includes(unescape(parent[1]))) &&
            (!name || f.name === unescape(name[1])) &&
            (!mimeEq || f.mimeType === mimeEq[1]) &&
            (!mimeNe || f.mimeType !== mimeNe[1]) &&
            (!/trashed = false/.test(q) || !f.trashed)
        );
        return { files: files.map((f) => ({ id: f.id, name: f.name, md5Checksum: f.md5 })) };
      },
      get: (id) => {
        const f = env.files.find((x) => x.id === id);
        if (!f) throw new Error('File not found: ' + id);
        return { id: f.id, trashed: f.trashed };
      },
      create: (resource, blob) => {
        if (env.failCreate && env.failCreate(resource)) throw new Error('Drive: rate limit exceeded');
        const f = {
          id: 'f' + seq++,
          name: resource.name,
          mimeType: resource.mimeType,
          parents: resource.parents || ['root'],
          trashed: false,
        };
        if (blob) {
          f.bytes = toBuffer(blob.getBytes());
          f.md5 = md5(f.bytes);
        }
        if (blob && resource.mimeType === DOC_MIME) {
          // Uploading a PDF/image as a Google Doc runs OCR on it.
          env.calls.ocr++;
          if (env.ocrFails) throw new Error('Drive: conversion failed');
          f.text = env.ocrText ? env.ocrText(f.bytes) : f.bytes.toString('utf8');
        }
        env.files.push(f);
        return { id: f.id, name: f.name };
      },
      update: (resource, id, blob, o = {}) => {
        const f = env.files.find((x) => x.id === id);
        if (!f) throw new Error('File not found: ' + id);
        if (resource && resource.name) f.name = resource.name;
        if (o.removeParents) f.parents = f.parents.filter((p) => !o.removeParents.split(',').includes(p));
        if (o.addParents) f.parents.push(...o.addParents.split(','));
        return { id: f.id, name: f.name };
      },
      remove: (id) => {
        const i = env.files.findIndex((x) => x.id === id);
        if (i < 0) throw new Error('File not found: ' + id);
        env.files.splice(i, 1);
      },
    },
  };

  // Only the Drive endpoints the script calls: export a temporary Doc as text, download a saved file.
  const UrlFetchApp = {
    fetch: (url, o) => {
      const authed = !!(o && o.headers && o.headers.Authorization === 'Bearer fake-token');
      const media = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\?alt=media$/.exec(url);
      if (media) {
        const f = env.files.find((x) => x.id === decodeURIComponent(media[1]));
        const ok = authed && !!(f && f.bytes);
        return { getResponseCode: () => (ok ? 200 : 404), getContent: () => (ok ? toSigned(f.bytes) : []), getContentText: () => (ok ? '' : 'Not Found') };
      }
      const m = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\/export\?mimeType=text%2Fplain$/.exec(url);
      const f = m && env.files.find((x) => x.id === decodeURIComponent(m[1]));
      const ok = !!(f && f.text != null && o && o.headers && o.headers.Authorization === 'Bearer fake-token');
      return { getResponseCode: () => (ok ? 200 : 404), getContentText: () => (ok ? f.text : 'Not Found') };
    },
  };

  // ------------------------------------------------------- other services
  const Utilities = {
    formatDate,
    parseDate,
    base64Decode: (s) => {
      if (/[-_]/.test(s)) throw new Error('Could not decode string.'); // like Apps Script: not web-safe
      return toSigned(Buffer.from(s, 'base64'));
    },
    newBlob: (bytes, mime, name) => makeBlob(bytes, mime, name),
    computeDigest: (alg, bytes) => toSigned(crypto.createHash('md5').update(toBuffer(bytes)).digest()),
    DigestAlgorithm: { MD5: 'MD5' },
  };

  const scriptProperties = {
    getProperty: (k) => (env.props.has(k) ? env.props.get(k) : null),
    setProperty: (k, v) => {
      if (Buffer.byteLength(String(v)) > 9 * 1024) throw new Error('Argument too large: value');
      env.props.set(k, String(v));
    },
    setProperties: (obj) => Object.keys(obj).forEach((k) => scriptProperties.setProperty(k, obj[k])),
    deleteProperty: (k) => env.props.delete(k),
    getKeys: () => [...env.props.keys()],
    getProperties: () => Object.fromEntries(env.props),
  };

  const ScriptApp = {
    newTrigger: (handler) => {
      const spec = { handler, kind: null, hour: null, day: null, after: null };
      const b = {
        timeBased: () => b,
        everyDays: () => ((spec.kind = 'daily'), b),
        onMonthDay: (d) => ((spec.kind = 'monthly'), (spec.day = d), b),
        atHour: (h) => ((spec.hour = h), b),
        after: (ms) => ((spec.kind = 'once'), (spec.after = ms), b),
        create: () => {
          const id = 'trigger-' + seq++;
          const t = Object.assign({ id, getHandlerFunction: () => handler, getUniqueId: () => id }, spec);
          env.triggers.push(t);
          return t;
        },
      };
      return b;
    },
    getOAuthToken: () => 'fake-token',
    getProjectTriggers: () => env.triggers.slice(),
    deleteTrigger: (t) => {
      const i = env.triggers.findIndex((x) => x.id === t.getUniqueId());
      if (i >= 0) env.triggers.splice(i, 1);
    },
  };

  const sandbox = {
    Gmail,
    Drive,
    UrlFetchApp,
    Utilities,
    ScriptApp,
    PropertiesService: { getScriptProperties: () => scriptProperties },
    CacheService: {
      getScriptCache: () => ({
        put: (k, v) => env.cache.set(k, v),
        get: (k) => (env.cache.has(k) ? env.cache.get(k) : null),
        getAll: (keys) => Object.fromEntries(keys.filter((k) => env.cache.has(k)).map((k) => [k, env.cache.get(k)])),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => env.lockFree, waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => TZ, getEffectiveUser: () => ({ getEmail: () => env.owner }) },
    MailApp: { sendEmail: (o) => env.sent.push(o) },
    console: {
      log: (...a) => env.logs.push(a.join(' ')),
      error: (...a) => env.logs.push('ERROR ' + a.join(' ')),
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'Lib.js'), 'utf8'), sandbox, { filename: 'Lib.js' });
  vm.runInContext(fs.readFileSync(path.join(SRC, 'Code.js'), 'utf8'), sandbox, { filename: 'Code.js' });

  const run = (code) => vm.runInContext(code, sandbox);
  // The fake mailbox's owner is the account the script expects to run in.
  run('CONFIG.EXPECTED_ACCOUNT = ' + JSON.stringify(env.owner));
  const labelId = (name) => (env.labels.find((l) => l.name === name) || {}).id;
  const folderByPath = (p) => {
    let parent = 'root';
    for (const name of p.split('/')) {
      const f = env.files.find((x) => x.parents.includes(parent) && x.name === name && x.mimeType === 'application/vnd.google-apps.folder' && !x.trashed);
      if (!f) return null;
      parent = f.id;
    }
    return parent;
  };
  const filesIn = (p) => {
    const id = folderByPath(p);
    return id ? env.files.filter((f) => f.parents.includes(id) && f.mimeType !== 'application/vnd.google-apps.folder').map((f) => f.name).sort() : [];
  };
  // Every file at any depth below a folder path.
  const filesUnder = (p) => {
    const root = folderByPath(p);
    if (!root) return [];
    const isFolder = (f) => f.mimeType === 'application/vnd.google-apps.folder';
    const out = [];
    const walk = (id) =>
      env.files.filter((f) => f.parents.includes(id) && !f.trashed).forEach((f) => (isFolder(f) ? walk(f.id) : out.push(f.name)));
    walk(root);
    return out.sort();
  };
  const labelsOf = (id) => env.messages.get(id).msg.labelIds.map((l) => (env.labels.find((x) => x.id === l) || { name: l }).name);
  const state = () => JSON.parse(env.props.get('STATE') || 'null');
  const dateStr = (ms) => formatDate(new Date(ms), TZ, 'yyyy-MM-dd');

  return { sandbox, env, run, addMessage, labelId, folderByPath, filesIn, filesUnder, labelsOf, state, dateStr };
}

module.exports = { createEnv, formatDate, parseDate, TZ, DAY, DOC_MIME, md5 };
