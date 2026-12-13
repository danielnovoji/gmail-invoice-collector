'use strict';
// End-to-end tests: the real src/Code.js + src/Lib.js running against the
// in-memory fakes in gas-fakes.js. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEnv, parseDate, formatDate, TZ, DAY, DOC_MIME, md5 } = require('./gas-fakes.js');

const OWNER = 'owner@gmail.com';
const NOW = Date.now();
const ago = (days) => NOW - days * DAY;
const monthOf = (ms) => formatDate(new Date(ms), TZ, 'yyyy-MM');
const monthStart = (key) => parseDate(key + '-01 00:00:00', TZ).getTime();
const ddmmyyyy = (ms) => formatDate(new Date(ms), TZ, 'dd/MM/yyyy');
const isoDay = (ms) => formatDate(new Date(ms), TZ, 'yyyy-MM-dd');
const fileDay = (ms) => formatDate(new Date(ms), TZ, 'dd.MM.yyyy'); // how dates appear in file names
const tempDocsLeft = (t) => t.env.files.filter((f) => f.mimeType === DOC_MIME).length;
const PROCESSED = 'חשבונית-נשמרה';
const MANUAL = 'להעביר-לרואה-חשבון';
const LINK = 'חשבונית-קישור';

/** A typical month of mail. Returns the message ids by role. */
function seedMailbox(t, base = 0) {
  const at = (d) => ago(base + d);
  return {
    out: t.addMessage({
      id: 'out',
      date: at(2),
      from: '"נגריית כהן" <noreply@greeninvoice.co.il>',
      replyTo: OWNER,
      subject: 'חשבונית מס קבלה 1023',
      attachments: [{ filename: 'חשבונית 1023.pdf', content: '%PDF out-1023' }],
    }),
    supplier: t.addMessage({
      id: 'supplier',
      date: at(3),
      from: 'עצים בע"מ <billing@wood.co.il>',
      subject: 'חשבונית מס 555',
      attachments: [
        { filename: 'INV-555.pdf', content: '%PDF wood-555' },
        { filename: 'logo.png', mimeType: 'image/png', content: 'png', inline: true, size: 3000 },
      ],
    }),
    viaMorning: t.addMessage({
      id: 'viaMorning',
      date: at(4),
      from: '"צבעי השרון" <noreply@greeninvoice.co.il>',
      replyTo: 'shop@paint.co.il',
      subject: 'קבלה 77 מאת צבעי השרון',
      attachments: [{ filename: '77.pdf', content: '%PDF paint-77' }],
    }),
    link: t.addMessage({
      id: 'link',
      date: at(5),
      from: 'חברת החשמל <noreply@iec.co.il>',
      subject: 'החשבונית שלך מוכנה',
      html: '<a href="https://www.iec.co.il/bill/123">לצפייה בחשבון</a>',
    }),
    quote: t.addMessage({
      id: 'quote',
      date: at(2),
      from: '"נגריית כהן" <noreply@greeninvoice.co.il>',
      replyTo: OWNER,
      subject: 'הצעת מחיר 12',
      attachments: [{ filename: 'quote.pdf', content: '%PDF quote' }],
    }),
    newsletter: t.addMessage({
      id: 'newsletter',
      date: at(1),
      from: 'shop@store.com',
      subject: 'מבצעי סוף שבוע',
      html: 'קבלה חינם על כל קנייה https://store.com/sale',
    }),
    mine: t.addMessage({
      id: 'mine',
      date: at(1),
      from: OWNER,
      subject: 'חשבונית לבדיקה',
      attachments: [{ filename: 'mine.pdf', content: '%PDF mine' }],
    }),
  };
}

function freshInstall() {
  const t = createEnv({ owner: OWNER, now: NOW });
  const ids = seedMailbox(t);
  t.run('setup()');
  return { t, ids };
}

// --------------------------------------------------------------------- dryRun

test('dryRun before setup changes nothing and prints what it would save', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const ids = seedMailbox(t);
  t.run('dryRun()');
  const { env } = t;

  assert.equal(env.labels.length, 0, 'no labels created');
  assert.equal(env.files.length, 0, 'nothing created in Drive');
  assert.equal(env.calls.modify, 0, 'no email labelled');
  assert.equal(env.props.size, 0, 'no state saved');
  assert.equal(env.triggers.length, 0);

  const out = env.logs.join('\n');
  const d = (id) => t.dateStr(Number(env.messages.get(id).msg.internalDate));
  const m = (id) => d(id).slice(0, 7);
  const f = (id) => d(id).split('-').reverse().join('.');
  assert.ok(out.includes(`חשבוניות/${m('out')}/יוצאות/חשבונית מס קבלה/${f('out')}_נגריית-כהן_חשבונית-1023.pdf`), out);
  assert.ok(out.includes(`חשבוניות/${m('supplier')}/נכנסות/חשבונית מס/${f('supplier')}_עצים-בע״מ_INV-555.pdf`), out);
  assert.ok(out.includes(`חשבוניות/${m('viaMorning')}/נכנסות/קבלה/${f('viaMorning')}_צבעי-השרון_77.pdf`), out);
  assert.ok(out.includes('shop@paint.co.il'), 'explains the Reply-To decision');
  assert.ok(/\[קישור בלבד · נכנסת\].*חברת החשמל/.test(out), out);
  assert.ok(/\[דילוג\].*הצעת מחיר 12/.test(out), 'quote is skipped');
  assert.ok(!out.includes('logo.png'), 'signature image ignored');
  assert.ok(!out.includes('mine.pdf'), 'mail I sent is not even searched');
  assert.ok(out.includes('3 קבצים היו נשמרים (2 נכנסות, 1 יוצאות)'), out);
  assert.ok(ids.out);
});

// ---------------------------------------------------------------------- setup

test('setup creates labels, one folder and two triggers, and is idempotent', () => {
  const { t } = freshInstall();
  t.run('setup()');
  t.run('setup()');
  const { env } = t;

  assert.deepEqual(env.labels.map((l) => l.name).sort(), [LINK, MANUAL, PROCESSED].sort());
  const roots = env.files.filter((f) => f.name === 'חשבוניות' && f.parents.includes('root'));
  assert.equal(roots.length, 1);
  assert.deepEqual(
    env.triggers.map((x) => [x.handler, x.kind, x.hour, x.day]).sort(),
    [
      ['runDaily', 'daily', 6, null],
      ['sendMonthlySummary', 'monthly', 8, 5],
    ]
  );
  assert.ok(t.state().cursor <= ago(59.9) && t.state().cursor >= ago(60.1), 'first run scans 60 days back');
});

// ------------------------------------------------------------------- runDaily

test('runDaily files invoices by month and category and labels the emails', () => {
  const { t, ids } = freshInstall();
  t.run('runDaily()');
  const { env } = t;
  const d = (id) => t.dateStr(Number(env.messages.get(id).msg.internalDate));
  const m = (id) => d(id).slice(0, 7);
  const f = (id) => d(id).split('-').reverse().join('.');

  assert.deepEqual(t.filesIn(`חשבוניות/${m('out')}/יוצאות/חשבונית מס קבלה`), [`${f('out')}_נגריית-כהן_חשבונית-1023.pdf`]);
  assert.deepEqual(t.filesIn(`חשבוניות/${m('supplier')}/נכנסות/חשבונית מס`), [`${f('supplier')}_עצים-בע״מ_INV-555.pdf`]);
  assert.deepEqual(t.filesIn(`חשבוניות/${m('viaMorning')}/נכנסות/קבלה`), [`${f('viaMorning')}_צבעי-השרון_77.pdf`]);
  const incoming = [...new Set([m('supplier'), m('viaMorning')])].flatMap((mm) => t.filesUnder(`חשבוניות/${mm}/נכנסות`));
  assert.deepEqual(incoming.sort(), [`${f('supplier')}_עצים-בע״מ_INV-555.pdf`, `${f('viaMorning')}_צבעי-השרון_77.pdf`].sort());
  assert.equal(env.files.filter((f) => f.mimeType !== 'application/vnd.google-apps.folder').length, 3);

  const saved = env.files.find((f) => f.name.endsWith('INV-555.pdf'));
  assert.equal(saved.bytes.toString(), '%PDF wood-555', 'attachment bytes survive base64url decoding');
  assert.equal(saved.mimeType, 'application/pdf');

  assert.ok(t.labelsOf(ids.out).includes(PROCESSED));
  assert.ok(t.labelsOf(ids.supplier).includes(PROCESSED));
  assert.ok(t.labelsOf(ids.viaMorning).includes(PROCESSED));
  assert.ok(t.labelsOf(ids.link).includes(LINK));
  assert.ok(!t.labelsOf(ids.link).includes(PROCESSED));
  for (const id of [ids.quote, ids.newsletter, ids.mine]) {
    assert.ok(!t.labelsOf(id).includes(PROCESSED) && !t.labelsOf(id).includes(LINK), id);
  }

  const log = JSON.parse(env.props.get(`LOG_${m('link')}_0`));
  assert.deepEqual(log.filter((e) => e.type === 'link').map((e) => [e.type, e.id, e.cat]), [['link', 'link', 'incoming']]);
  assert.equal(tempDocsLeft(t), 0, 'temporary OCR copies are deleted');
  assert.ok(!env.triggers.some((x) => x.kind === 'once'), 'no continuation needed');
  assert.ok(t.state().cursor > ago(0.1) - 2 * 3600 * 1000 - 1000);
});

test('a second runDaily saves nothing new and skips already-seen mail cheaply', () => {
  const { t } = freshInstall();
  t.run('runDaily()');
  const filesBefore = t.env.files.length;
  const getsBefore = t.env.calls.get;
  t.run('runDaily()');
  assert.equal(t.env.files.length, filesBefore);
  assert.equal(t.env.calls.get - getsBefore, 0, 'labelled mail is excluded by the query, skipped mail by the cache');
});

test('the same invoice sent twice (different file name, same content) is saved once', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const when = ago(3);
  t.addMessage({ id: 'a', date: when, from: 'Wood <billing@wood.co.il>', subject: 'חשבונית 1', attachments: [{ filename: 'inv.pdf', content: 'AAA' }] });
  t.addMessage({ id: 'b', date: when + 1000, from: 'Wood <billing@wood.co.il>', subject: 'חשבונית 1 (שוב)', attachments: [{ filename: 'copy.pdf', content: 'AAA' }] });
  t.run('setup()');
  t.run('runDaily()');
  const pdfs = t.env.files.filter((f) => f.bytes);
  assert.equal(pdfs.length, 1);
  assert.equal(pdfs[0].bytes.toString(), 'AAA');
  for (const id of ['a', 'b']) assert.ok(t.labelsOf(id).includes(PROCESSED), id);
  assert.ok(t.env.logs.some((l) => l.includes('הקובץ כבר קיים')));
});

test('a different invoice that ends up with the same file name gets _2', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const when = ago(3);
  t.addMessage({ id: 'a', date: when, from: 'Wood <billing@wood.co.il>', subject: 'חשבונית 1', attachments: [{ filename: 'inv.pdf', content: 'AAA' }] });
  t.addMessage({ id: 'c', date: when + 2000, from: 'Wood <billing@wood.co.il>', subject: 'חשבונית 2', attachments: [{ filename: 'inv.pdf', content: 'BBB' }] });
  t.run('setup()');
  t.run('runDaily()');
  const d = t.dateStr(when);
  assert.deepEqual(t.filesIn(`חשבוניות/${d.slice(0, 7)}/נכנסות/אחר`), [`${fileDay(when)}_Wood_inv.pdf`, `${fileDay(when)}_Wood_inv_2.pdf`]);
  const contents = t.env.files.filter((f) => f.bytes).map((f) => f.bytes.toString()).sort();
  assert.deepEqual(contents, ['AAA', 'BBB']);
});

test('a new invoice in an already-labelled thread is still collected', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  t.env.threadLevelLabelSearch = true; // worst case: Gmail applies -label: to the whole thread
  const first = ago(3);
  t.addMessage({ id: 'jan', threadId: 'thr', date: first, from: 'Cloud <billing@cloud.com>', subject: 'Your receipt', attachments: [{ filename: 'r1.pdf', content: 'R1' }] });
  t.run('setup()');
  t.run('runDaily()');
  assert.ok(t.labelsOf('jan').includes(PROCESSED));

  // Next receipt lands in the same thread after the first run.
  t.addMessage({ id: 'feb', threadId: 'thr', date: Date.now(), from: 'Cloud <billing@cloud.com>', subject: 'Your receipt', attachments: [{ filename: 'r2.pdf', content: 'R2' }] });
  t.run('runDaily()');
  assert.ok(t.labelsOf('feb').includes(PROCESSED));
  assert.deepEqual(t.env.files.filter((f) => f.bytes).map((f) => f.bytes.toString()).sort(), ['R1', 'R2']);
});

test('a manually labelled old email is collected even though it never matched the search', () => {
  const { t } = freshInstall();
  const old = ago(200);
  t.addMessage({ id: 'old', date: old, from: 'רו"ח <cpa@office.co.il>', subject: 'מסמך', labels: [MANUAL], attachments: [{ filename: 'scan.pdf', content: 'OLD' }] });
  t.run('runDaily()');
  assert.deepEqual(t.filesIn(`חשבוניות/${monthOf(old)}/נכנסות/אחר`), [`${fileDay(old)}_רו״ח_scan.pdf`]);
  assert.ok(t.labelsOf('old').includes(PROCESSED));
});

test('one failing email does not stop the run; it is logged and retried next time', () => {
  const { t, ids } = freshInstall();
  t.env.failCreate = (res) => res.name.includes('INV-555');
  t.run('runDaily()');
  const m = monthOf(Number(t.env.messages.get(ids.supplier).msg.internalDate));

  assert.ok(t.env.files.some((f) => f.name.includes('חשבונית-1023')), 'other emails still processed');
  assert.ok(!t.labelsOf(ids.supplier).includes(PROCESSED));
  assert.equal(t.state().retry[ids.supplier].n, 1);
  let log = JSON.parse(t.env.props.get(`LOG_${m}_0`));
  assert.ok(log.some((e) => e.type === 'error' && e.id === ids.supplier && e.error.includes('rate limit') && e.error.includes('(1/3)')));

  t.env.failCreate = null;
  t.run('runDaily()');
  assert.ok(t.env.files.some((f) => f.name.includes('INV-555')));
  assert.ok(t.labelsOf(ids.supplier).includes(PROCESSED));
  assert.equal(t.state().retry[ids.supplier], undefined);
  log = JSON.parse(t.env.props.get(`LOG_${m}_0`) || '[]');
  assert.ok(!log.some((e) => e.type === 'error'), 'error removed once it succeeded');
});

test('an email that keeps failing is given up on after 3 attempts', () => {
  const { t, ids } = freshInstall();
  t.env.failCreate = (res) => res.name.includes('INV-555');
  for (let i = 0; i < 5; i++) t.run('runDaily()');
  assert.equal(t.state().retry[ids.supplier].n, 3);
  const createAttempts = t.env.logs.filter((l) => l.startsWith('ERROR') && l.includes('חשבונית מס 555')).length;
  assert.equal(createAttempts, 3);
});

test('when time runs out it stops cleanly and schedules a one-off continuation', () => {
  const { t } = freshInstall();
  const cursor = t.state().cursor;
  t.run('RUN_BUDGET_MS = -1');
  t.run('runDaily()');
  assert.equal(t.env.files.filter((f) => f.bytes).length, 0);
  assert.equal(t.state().cursor, cursor, 'cursor not advanced');
  const once = t.env.triggers.filter((x) => x.kind === 'once');
  assert.equal(once.length, 1);
  assert.equal(once[0].handler, 'runDaily');

  t.run('RUN_BUDGET_MS = 270000');
  t.run('runDaily()');
  assert.equal(t.env.files.filter((f) => f.bytes).length, 3);
  assert.equal(t.env.triggers.filter((x) => x.kind === 'once').length, 0, 'continuation trigger removed');
  assert.equal(t.env.triggers.length, 2);
});

test('attachment data returned as a byte array (instead of base64) also works', () => {
  const { t } = freshInstall();
  t.env.attachmentsAsArrays = true;
  t.run('runDaily()');
  const f = t.env.files.find((x) => x.name.endsWith('INV-555.pdf'));
  assert.equal(f.md5, md5(Buffer.from('%PDF wood-555')));
});

test('many link-only emails are stored across several properties under the 9KB limit', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const when = ago(3);
  for (let i = 0; i < 80; i++) {
    t.addMessage({
      id: 'L' + i,
      date: when + i * 1000,
      from: `ספק מספר ${i} עם שם ארוך במיוחד <billing${i}@supplier${i}.co.il>`,
      subject: `החשבונית החודשית שלך מספר ${i} מוכנה לצפייה ולהורדה באתר`,
      html: `<a href="https://pay.example.co.il/${i}">צפייה</a>`,
    });
  }
  t.run('setup()');
  t.run('runDaily()');
  const m = monthOf(when);
  const keys = [...t.env.props.keys()].filter((k) => k.startsWith(`LOG_${m}_`));
  assert.ok(keys.length > 1, 'split into chunks');
  const all = keys.flatMap((k) => JSON.parse(t.env.props.get(k)));
  assert.equal(all.length, 80);
});

// --------------------------------------------------------------- invoice date

test("an invoice dated last month that arrives this month goes to last month's folder", () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const thisStart = monthStart(monthOf(NOW));
  const arrived = thisStart + Math.min(DAY, (NOW - thisStart) / 2); // early this month, never in the future
  const invoiceDay = thisStart - DAY; // last day of last month
  t.addMessage({
    id: 'late-wood',
    date: arrived,
    from: 'Wood <billing@wood.co.il>',
    subject: 'חשבונית מס 77',
    attachments: [{ filename: 'inv-77.pdf', content: `חשבונית מס 77\nתאריך פירעון: ${ddmmyyyy(arrived)}\nתאריך: ${ddmmyyyy(invoiceDay)}` }],
  });
  t.run('dryRun()');
  const prev = monthOf(invoiceDay);
  const name = `${fileDay(invoiceDay)}_Wood_inv-77.pdf`;
  assert.ok(t.env.logs.join('\n').includes(`חשבוניות/${prev}/נכנסות/חשבונית מס/${name}`), t.env.logs.join('\n'));
  assert.ok(t.env.logs.join('\n').includes(`תאריך החשבונית: ${ddmmyyyy(invoiceDay)} (מתוך הקובץ)`));
  assert.equal(t.env.files.length, 0, 'dry run leaves nothing behind in Drive');

  t.run('setup()');
  t.run('runDaily()');
  assert.deepEqual(t.filesIn(`חשבוניות/${prev}/נכנסות/חשבונית מס`), [name]);
  assert.deepEqual(t.filesUnder(`חשבוניות/${monthOf(arrived)}`), []);
  assert.equal(tempDocsLeft(t), 0);
});

test("an invoice that arrives after its month's summary went out is listed as late in the next summary", () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const prev = monthOf(monthStart(monthOf(NOW)) - DAY);
  const prev2 = monthOf(monthStart(prev) - DAY);
  const arrived = monthStart(prev) + 5 * DAY; // during last month
  const invoiceDay = monthStart(prev) - 2 * DAY; // dated the month before, whose summary was already sent
  t.addMessage({
    id: 'slow',
    date: arrived,
    from: 'נגרות השרון <office@sharon.co.il>',
    subject: 'חשבונית 12',
    attachments: [{ filename: '12.pdf', content: `Invoice date: ${ddmmyyyy(invoiceDay)}` }],
  });
  t.run('CONFIG.ACCOUNTANT_EMAIL = "cpa@office.co.il"');
  t.run('setup()');
  const st = t.state();
  st.lastSummaryMonth = prev2;
  st.summarySent = { [prev2]: `${prev}-05` }; // went out on the 5th; the invoice arrived on the 6th
  st.cursor = arrived - DAY;
  t.env.props.set('STATE', JSON.stringify(st));

  t.run('sendMonthlySummary({ triggerUid: "monthly" })');
  assert.deepEqual(t.filesIn(`חשבוניות/${prev2}/נכנסות/אחר`), [`${fileDay(invoiceDay)}_נגרות-השרון_12.pdf`]);
  const mail = t.env.sent[0];
  assert.equal(mail.cc, 'cpa@office.co.il');
  assert.ok(mail.htmlBody.includes('חשבוניות שהגיעו באיחור לחודשים קודמים (1)'), mail.htmlBody);
  assert.ok(mail.htmlBody.includes(t.run(`InvoiceLib.monthLabel(${JSON.stringify(prev2)}, 'he')`)));
  assert.ok(mail.htmlBody.includes('נגרות השרון'));
});

test('a file with no readable date is filed by the email date and listed for checking', () => {
  const { t, ids } = freshInstall(); // the seeded PDFs have no dates in them
  t.env.ocrFails = true; // and reading this one fails outright
  t.run('runDaily()');
  const m = monthOf(Number(t.env.messages.get(ids.supplier).msg.internalDate));
  assert.ok(t.filesUnder(`חשבוניות/${m}/נכנסות`).some((n) => n.endsWith('INV-555.pdf')), 'still saved');
  const log = [...t.env.props.keys()].filter((k) => k.startsWith('LOG_')).flatMap((k) => JSON.parse(t.env.props.get(k)));
  assert.deepEqual(log.filter((e) => e.type === 'nodate').map((e) => e.id).sort(), [ids.out, ids.supplier, ids.viaMorning].sort());
  assert.ok(t.env.logs.some((l) => l.includes('לא הצלחתי לקרוא את הקובץ (Drive: conversion failed)')));
});

test('with DATE_FROM_FILE and SPLIT_BY_TYPE off, files are filed by the email date without being read', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  seedMailbox(t);
  t.run('CONFIG.DATE_FROM_FILE = false');
  t.run('CONFIG.SPLIT_BY_TYPE = false');
  t.run('setup()');
  t.run('runDaily()');
  assert.equal(t.env.calls.ocr, 0);
  assert.equal(t.env.files.filter((f) => f.bytes).length, 3);
  const log = [...t.env.props.keys()].filter((k) => k.startsWith('LOG_')).flatMap((k) => JSON.parse(t.env.props.get(k)));
  assert.ok(!log.some((e) => e.type === 'nodate'));
});

// -------------------------------------------------------------- document type

test('each document goes to the folder of its type, read from the file itself', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const when = ago(3);
  // One email, two documents: the subject only fits one of them.
  t.addMessage({
    id: 'two',
    date: when,
    from: 'עצים בע"מ <billing@wood.co.il>',
    subject: 'חשבונית מס קבלה',
    attachments: [
      { filename: 'doc1.pdf', content: `חשבונית מס 555\nתאריך: ${ddmmyyyy(when)}` },
      { filename: 'doc2.pdf', content: `קבלה 901\nתאריך: ${ddmmyyyy(when)}\nעבור חשבונית מס 555` },
    ],
  });
  t.addMessage({
    id: 'credit',
    date: when + 1000,
    from: 'עצים בע"מ <billing@wood.co.il>',
    subject: 'חשבונית זיכוי 12',
    attachments: [{ filename: 'credit.pdf', content: `חשבונית מס זיכוי 12\nתאריך: ${ddmmyyyy(when)}` }],
  });
  t.run('setup()');
  t.run('runDaily()');
  const base = `חשבוניות/${monthOf(when)}/נכנסות`;
  const d = fileDay(when);
  assert.deepEqual(t.filesIn(`${base}/חשבונית מס`), [`${d}_עצים-בע״מ_doc1.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/קבלה`), [`${d}_עצים-בע״מ_doc2.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/חשבונית זיכוי`), [`${d}_עצים-בע״מ_credit.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/חשבונית מס קבלה`), []);
  assert.equal(t.env.calls.ocr, 3, 'each file is read once, for both its date and its type');
});

test('tidyOldFiles sorts loose files into type folders and renames year-first names', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const when = ago(3);
  const send = (id, filename, content) =>
    t.addMessage({ id, date: when, from: 'עצים בע"מ <billing@wood.co.il>', subject: 'חשבונית ' + id, attachments: [{ filename, content }] });
  send('a', 'a.pdf', 'חשבונית מס 1');
  send('b', 'b.pdf', 'חשבונית מס / קבלה 2');
  send('c', 'קבלה-3.pdf', 'scan 3'); // the type is only in the file name
  send('d', 'd.pdf', 'scan 4'); // nothing says what it is
  t.run('CONFIG.SPLIT_BY_TYPE = false'); // as saved by an earlier version
  t.run('setup()');
  t.run('runDaily()');
  const base = `חשבוניות/${monthOf(when)}/נכנסות`;
  const d = fileDay(when);
  const old = isoDay(when);
  // ...which also named files year first
  t.env.files.filter((x) => x.bytes).forEach((x) => (x.name = x.name.replace(d, old)));
  assert.equal(t.filesIn(base).length, 4);

  // A file already in a type folder, with an old-style name.
  t.run('CONFIG.SPLIT_BY_TYPE = true');
  send('e', 'e.pdf', 'קבלה 5');
  const st = t.state();
  st.cursor = when - DAY; // scan those days again so 'e' is picked up
  t.env.props.set('STATE', JSON.stringify(st));
  t.run('runDaily()');
  t.env.files.find((x) => x.name.endsWith('_e.pdf')).name = `${old}_עצים-בע״מ_e.pdf`;

  t.run('RUN_BUDGET_MS = -1');
  t.run('tidyOldFiles()');
  assert.equal(t.filesIn(base).length, 4, 'out of time: nothing changed');
  assert.ok(t.env.logs.some((l) => l.includes('נשארו עוד 5')));

  t.run('RUN_BUDGET_MS = 270000');
  t.run('tidyOldFiles()');
  assert.deepEqual(t.filesIn(base), []);
  assert.deepEqual(t.filesIn(`${base}/חשבונית מס`), [`${d}_עצים-בע״מ_a.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/חשבונית מס קבלה`), [`${d}_עצים-בע״מ_b.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/קבלה`), [`${d}_עצים-בע״מ_e.pdf`, `${d}_עצים-בע״מ_קבלה-3.pdf`]);
  assert.deepEqual(t.filesIn(`${base}/אחר`), [`${d}_עצים-בע״מ_d.pdf`]);
  const done = t.env.logs[t.env.logs.length - 1];
  assert.ok(done.includes('הועברו 4 קבצים') && done.includes('שונה השם של 5') && done.includes('1 מהקבצים שהועברו הם ב"אחר"'), done);
  assert.equal(tempDocsLeft(t), 0);
  assert.equal(t.env.files.filter((x) => x.bytes && x.mimeType !== DOC_MIME).length, 5, 'nothing copied or lost');

  t.run('tidyOldFiles()');
  assert.ok(t.env.logs[t.env.logs.length - 1].includes('הועברו 0 קבצים לתיקיות לפי סוג, ושונה השם של 0'), 'running it again changes nothing');
});

// ------------------------------------------------------------- older emails

test('collectFromDate collects older emails, continues by itself, and emails when done', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  const send = (id, ms) =>
    t.addMessage({
      id,
      date: ms,
      from: 'עצים בע"מ <billing@wood.co.il>',
      subject: 'חשבונית מס ' + id,
      attachments: [{ filename: id + '.pdf', content: `חשבונית מס ${id}\nתאריך: ${ddmmyyyy(ms)}` }],
    });
  send('recent', ago(3));
  send('old', ago(200));
  send('older', ago(300));
  t.run('setup()');
  t.run('runDaily()');
  assert.equal(t.env.files.filter((f) => f.bytes).length, 1, 'the first run only goes back 60 days');

  // The accountant already got the summary for the old email's month, after it arrived.
  const st = t.state();
  st.lastSummaryMonth = monthOf(ago(35));
  st.summarySent = { [monthOf(ago(200))]: isoDay(ago(190)) };
  t.env.props.set('STATE', JSON.stringify(st));

  assert.throws(() => t.run('collectFromDate()'), /COLLECT_FROM/);
  t.run(`CONFIG.COLLECT_FROM = ${JSON.stringify(ddmmyyyy(ago(250)))}`); // typed day first
  t.run('RUN_BUDGET_MS = -1');
  t.run('collectFromDate()');
  assert.equal(t.env.triggers.filter((x) => x.kind === 'once').length, 1, 'continues by itself');
  assert.equal(t.env.sent.length, 0, 'not done yet');

  t.run('RUN_BUDGET_MS = 270000');
  t.run('runDaily()'); // the continuation
  assert.deepEqual(t.filesUnder(`חשבוניות/${monthOf(ago(200))}`), [`${fileDay(ago(200))}_עצים-בע״מ_old.pdf`]);
  assert.deepEqual(t.filesUnder(`חשבוניות/${monthOf(ago(300))}`), [], 'before COLLECT_FROM');
  assert.equal(t.env.files.filter((f) => f.bytes).length, 2, 'the recent one is not saved twice');
  const log = [...t.env.props.keys()].filter((k) => k.startsWith('LOG_')).flatMap((k) => JSON.parse(t.env.props.get(k)));
  assert.ok(!log.some((e) => e.type === 'late'), 'old mail is not "late"');

  assert.equal(t.env.sent.length, 1);
  assert.equal(t.env.sent[0].to, OWNER);
  assert.ok(t.env.sent[0].body.includes('נשמרו 1 קבצים חדשים'), t.env.sent[0].body);
  assert.equal(t.state().backfill, null);
  t.run('runDaily()');
  assert.equal(t.env.sent.length, 1, 'only one "done" email');
});

// ------------------------------------------------------------------ summary

test('monthly summary: catches up, counts files, lists link-only mail, cc the accountant once', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  // Mail from the middle of last month, never processed yet.
  const thisMonthStart = parseDate(formatDate(new Date(NOW), TZ, 'yyyy-MM') + '-01 00:00:00', TZ).getTime();
  const base = (NOW - thisMonthStart) / DAY + 10; // ~10 days before this month started
  seedMailbox(t, base);
  t.run('CONFIG.ACCOUNTANT_EMAIL = "cpa@office.co.il"');
  t.run('setup()');
  t.run('sendMonthlySummary({ triggerUid: "monthly" })');

  assert.equal(t.env.sent.length, 1);
  const mail = t.env.sent[0];
  const prev = formatDate(new Date(thisMonthStart - DAY), TZ, 'yyyy-MM');
  const label = t.run(`InvoiceLib.monthLabel(${JSON.stringify(prev)}, 'he')`);
  assert.equal(mail.to, OWNER);
  assert.equal(mail.cc, 'cpa@office.co.il');
  assert.equal(mail.subject, 'סיכום חשבוניות: ' + label);
  assert.ok(mail.htmlBody.includes('<td style="padding:6px 8px;border:1px solid #dadce0;text-align:right;vertical-align:top"><b>2</b></td>'), 'incoming = 2');
  assert.ok(mail.htmlBody.includes('<b>1</b>'), 'outgoing = 1');
  assert.ok(mail.htmlBody.includes('חברת החשמל'), 'link-only listed');
  for (const type of ['חשבונית מס', 'חשבונית מס קבלה', 'קבלה']) assert.ok(mail.htmlBody.includes(`>${type}</td>`), type);
  assert.ok(mail.htmlBody.includes('https://mail.google.com/mail/?authuser=owner%40gmail.com#all/link'));
  assert.ok(mail.htmlBody.includes('https://drive.google.com/drive/folders/'));
  assert.ok(!mail.htmlBody.includes('לא הסתיים'), 'not flagged as incomplete');
  assert.ok(!mail.htmlBody.includes('הרצה ידנית'));

  t.run('sendMonthlySummary({ triggerUid: "monthly" })');
  assert.equal(t.env.sent.length, 1, 'trigger does not send the same month twice');

  t.run('sendMonthlySummary()');
  assert.equal(t.env.sent.length, 2, 'manual run always sends');
  assert.equal(t.env.sent[1].cc, undefined, 'manual run goes to the owner only');
  assert.ok(t.env.sent[1].htmlBody.includes('הרצה ידנית'));
});

test('summary in English when LANGUAGE is en', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  t.run('CONFIG.LANGUAGE = "en"');
  t.run('setup()');
  t.run('sendMonthlySummary()');
  assert.ok(t.env.sent[0].subject.startsWith('Invoice summary: '));
  assert.ok(t.env.sent[0].htmlBody.includes('dir="ltr"'));
});

// ---------------------------------------------------------------- uninstall

test('uninstall removes the triggers and keeps files and labels', () => {
  const { t } = freshInstall();
  t.run('runDaily()');
  const files = t.env.files.length;
  t.run('uninstall()');
  assert.equal(t.env.triggers.length, 0);
  assert.equal(t.env.files.length, files);
  assert.equal(t.env.labels.length, 3);
});

test('running in a different Google account than EXPECTED_ACCOUNT stops before touching anything', () => {
  const t = createEnv({ owner: 'someone-else@gmail.com', now: NOW });
  seedMailbox(t);
  t.run('CONFIG.EXPECTED_ACCOUNT = "business@example.com"');
  for (const fn of ['dryRun()', 'setup()', 'runDaily()', 'sendMonthlySummary({ triggerUid: "x" })']) {
    assert.throws(() => t.run(fn), /business@example\.com.*someone-else@gmail\.com/, fn);
  }
  assert.equal(t.env.labels.length, 0);
  assert.equal(t.env.triggers.length, 0);
  assert.equal(t.env.files.length, 0);
  assert.equal(t.env.sent.length, 0);

  // Same account, written with different case and spaces: runs normally.
  const ok = createEnv({ owner: 'business@example.com', now: NOW });
  ok.run('CONFIG.EXPECTED_ACCOUNT = " Business@Example.com "');
  ok.run('setup()');
  assert.equal(ok.env.labels.length, 3);
});

test('a bad CONFIG stops before touching anything', () => {
  const t = createEnv({ owner: OWNER, now: NOW });
  t.run('CONFIG.DAILY_HOUR = 25');
  assert.throws(() => t.run('setup()'), /DAILY_HOUR/);
  assert.equal(t.env.labels.length, 0);
  assert.equal(t.env.triggers.length, 0);
});
