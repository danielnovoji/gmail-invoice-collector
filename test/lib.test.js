'use strict';
// Unit tests for the pure logic in src/Lib.js. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/Lib.js');
const { CONFIG } = require('../src/Code.js');

const ME = 'owner@gmail.com';
const OPTS = {
  outgoingSenders: ['@greeninvoice.co.il'],
  myAddresses: [ME, 'office@mybiz.co.il'],
  requireSelfReplyTo: true,
  fileTypes: ['pdf'],
  minImageBytes: 30 * 1024,
  keywords: ['חשבונית', 'חשבונית מס', 'חשבונית מס קבלה', 'קבלה', 'invoice', 'receipt'],
  excludeSubjectKeywords: ['הצעת מחיר', 'חשבון עסקה', 'quote'],
};
const pdf = (filename, extra) => Object.assign({ filename, mimeType: 'application/pdf', size: 50000, isInline: false }, extra);

// ----------------------------------------------------------------- names

test('sanitizeName removes characters that are illegal in file names', () => {
  assert.equal(L.sanitizeName('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j');
});

test('sanitizeName strips bidi marks and control characters', () => {
  assert.equal(L.sanitizeName('‏חברת‎ החשמל\u0007'), 'חברת-החשמל');
});

test('sanitizeName collapses whitespace and trims dots and dashes at the ends', () => {
  assert.equal(L.sanitizeName('  --Bezeq   Int.  '), 'Bezeq-Int');
});

test('sanitizeName keeps Hebrew abbreviations readable', () => {
  assert.equal(L.sanitizeName('נגריית כהן בע"מ'), 'נגריית-כהן-בע״מ');
});

test('sanitizeName truncates without splitting emoji', () => {
  const out = L.sanitizeName('🙂🙂🙂🙂', 3);
  assert.equal(Array.from(out).length, 3);
  assert.equal(out, '🙂🙂🙂');
});

test('sanitizeName handles empty and null input', () => {
  assert.equal(L.sanitizeName(''), '');
  assert.equal(L.sanitizeName(null), '');
  assert.equal(L.sanitizeName('///'), '');
});

test('buildFileName follows DD.MM.YYYY_sender_original.pdf', () => {
  assert.equal(
    L.buildFileName({ dateStr: '2026-11-03', senderName: 'חברת החשמל', senderEmail: 'x@iec.co.il', originalName: 'חשבון 11/2026.pdf', ext: 'pdf' }),
    '03.11.2026_חברת-החשמל_חשבון-11-2026.pdf'
  );
});

test('buildFileName falls back to the email address and to "document"', () => {
  assert.equal(
    L.buildFileName({ dateStr: '2026-11-03', senderName: '', senderEmail: 'billing@supplier.co.il', originalName: '', ext: 'pdf' }),
    '03.11.2026_billing@supplier.co.il_document.pdf'
  );
});

test('buildFileName normalises the extension', () => {
  assert.equal(L.buildFileName({ dateStr: '2026-01-01', senderName: 'A', originalName: 'scan.JPEG', ext: 'jpg' }), '01.01.2026_A_scan.jpg');
  assert.equal(L.buildFileName({ dateStr: '2026-01-01', senderName: 'A', originalName: 'INV-7.PDF', ext: 'pdf' }), '01.01.2026_A_INV-7.pdf');
});

test('buildFileName keeps names to a sane length', () => {
  const name = L.buildFileName({ dateStr: '2026-01-01', senderName: 'S'.repeat(200), originalName: 'F'.repeat(300) + '.pdf', ext: 'pdf' });
  assert.ok(name.length <= 10 + 1 + 40 + 1 + 80 + 4, name.length);
});

test('uniqueName appends _2, _3 before the extension', () => {
  assert.equal(L.uniqueName('a.pdf', []), 'a.pdf');
  assert.equal(L.uniqueName('a.pdf', ['a.pdf']), 'a_2.pdf');
  assert.equal(L.uniqueName('a.pdf', ['a.pdf', 'a_2.pdf']), 'a_3.pdf');
  assert.equal(L.uniqueName('noext', ['noext']), 'noext_2');
});

// -------------------------------------------------------------- keywords

test('textHasKeyword matches whole words, with Hebrew prefixes', () => {
  assert.ok(L.textHasKeyword('מצורפת חשבונית מס 123', ['חשבונית']));
  assert.ok(L.textHasKeyword('לחשבונית שלך', ['חשבונית']));
  assert.ok(L.textHasKeyword('והקבלה מצורפת', ['קבלה']));
  assert.ok(L.textHasKeyword('Your Invoices for May', ['invoice']));
  assert.ok(L.textHasKeyword('חשבונית מס/קבלה 55', ['חשבונית מס קבלה']));
});

test('textHasKeyword does not match a keyword inside another word', () => {
  assert.ok(!L.textHasKeyword('ההזמנה שלך התקבלה', ['קבלה']));
  assert.ok(!L.textHasKeyword('invoicing platform news', ['invoice']));
  assert.ok(!L.textHasKeyword('', ['invoice']));
  assert.ok(!L.textHasKeyword('anything', []));
});

test('hasLink finds http(s) links', () => {
  assert.ok(L.hasLink('<a href="https://pay.example.com/i/1">צפייה</a>'));
  assert.ok(!L.hasLink('no links here, just www dot example'));
});

// ------------------------------------------------------------- addresses

test('parseAddress handles the common header shapes', () => {
  assert.deepEqual(L.parseAddress('"Morning" <NoReply@GreenInvoice.co.il>'), { name: 'Morning', email: 'noreply@greeninvoice.co.il' });
  assert.deepEqual(L.parseAddress('נגריית כהן <a@b.co.il>'), { name: 'נגריית כהן', email: 'a@b.co.il' });
  assert.deepEqual(L.parseAddress('a@b.co.il'), { name: '', email: 'a@b.co.il' });
  assert.deepEqual(L.parseAddress('a@b.co.il (Bob)'), { name: 'Bob', email: 'a@b.co.il' });
});

test('parseAddressList splits on commas outside quotes', () => {
  const list = L.parseAddressList('"Cohen, Dan" <dan@x.com>, office@mybiz.co.il');
  assert.deepEqual(list.map((a) => a.email), ['dan@x.com', 'office@mybiz.co.il']);
  assert.equal(list[0].name, 'Cohen, Dan');
  assert.deepEqual(L.parseAddressList(''), []);
});

test('senderMatches supports full addresses, domains and subdomains', () => {
  assert.ok(L.senderMatches('noreply@greeninvoice.co.il', ['@greeninvoice.co.il']));
  assert.ok(L.senderMatches('noreply@mail.greeninvoice.co.il', ['greeninvoice.co.il']));
  assert.ok(L.senderMatches('Docs@X.co.il', ['docs@x.co.il']));
  assert.ok(!L.senderMatches('other@x.co.il', ['docs@x.co.il']));
  assert.ok(!L.senderMatches('a@evilgreeninvoice.co.il', ['@greeninvoice.co.il']));
  assert.ok(!L.senderMatches('', ['@greeninvoice.co.il']));
});

// -------------------------------------------------------- classification

const classify = (from, replyTo, extra) =>
  L.classifyMessage(Object.assign({ fromEmail: from, replyToEmails: replyTo, isManual: false }, extra), OPTS);

test('Morning copy with my Reply-To is outgoing', () => {
  assert.equal(classify('noreply@greeninvoice.co.il', [ME]).category, 'outgoing');
  assert.equal(classify('noreply@greeninvoice.co.il', ['Office@MyBiz.co.il']).category, 'outgoing');
});

test('Morning mail on behalf of a supplier is incoming', () => {
  const c = classify('noreply@greeninvoice.co.il', ['supplier@wood.co.il']);
  assert.equal(c.category, 'incoming');
  assert.equal(c.reason, 'outgoing-sender-not-mine');
  assert.equal(classify('noreply@greeninvoice.co.il', []).category, 'incoming');
});

test('requireSelfReplyTo=false makes every Morning email outgoing', () => {
  const c = L.classifyMessage({ fromEmail: 'noreply@greeninvoice.co.il', replyToEmails: ['supplier@wood.co.il'] }, Object.assign({}, OPTS, { requireSelfReplyTo: false }));
  assert.equal(c.category, 'outgoing');
});

test('mail I sent is ignored unless I labelled it by hand', () => {
  assert.equal(classify(ME, []).category, null);
  assert.equal(classify(ME, [], { isManual: true }).category, 'incoming');
  assert.equal(classify('supplier@wood.co.il', []).category, 'incoming');
});

// ----------------------------------------------------------- attachments

test('selectAttachments keeps PDFs, including octet-stream ones named .pdf', () => {
  const out = L.selectAttachments(
    [pdf('a.pdf'), { filename: 'b.pdf', mimeType: 'application/octet-stream', size: 10, isInline: false }, { filename: 'c.docx', mimeType: 'application/msword', size: 9e4 }],
    OPTS
  );
  assert.deepEqual(out.map((a) => a.filename), ['a.pdf', 'b.pdf']);
  assert.ok(out.every((a) => a.ext === 'pdf'));
});

test('selectAttachments ignores images unless enabled, and then drops logos', () => {
  const parts = [
    { filename: 'logo.png', mimeType: 'image/png', size: 4000, isInline: true },
    { filename: 'sig.jpg', mimeType: 'image/jpeg', size: 9000, isInline: false },
    { filename: 'receipt.jpeg', mimeType: 'image/jpeg', size: 400000, isInline: false },
    { filename: 'big-inline.png', mimeType: 'image/png', size: 400000, isInline: true },
  ];
  assert.deepEqual(L.selectAttachments(parts, OPTS), []);
  const withImages = L.selectAttachments(parts, Object.assign({}, OPTS, { fileTypes: ['pdf', 'jpg', 'png'] }));
  assert.deepEqual(withImages.map((a) => [a.filename, a.ext]), [['receipt.jpeg', 'jpg']]);
});

test('isInlinePart reads Content-Disposition and Content-ID', () => {
  assert.equal(L.isInlinePart('inline; filename="x.png"', ''), true);
  assert.equal(L.isInlinePart('attachment; filename="x.pdf"', '<abc>'), false);
  assert.equal(L.isInlinePart('', '<abc>'), true);
  assert.equal(L.isInlinePart('', ''), false);
});

// ---------------------------------------------------------------- planning

const info = (over) =>
  Object.assign(
    {
      dateStr: '2026-11-03',
      from: { name: 'Wood Supplier', email: 'billing@wood.co.il' },
      replyTo: [],
      subject: 'חשבונית מס 1001',
      bodyText: '',
      parts: [pdf('INV 1001.pdf')],
      isManual: false,
    },
    over
  );

test('planMessage saves a supplier PDF as incoming with the right name and month', () => {
  const p = L.planMessage(info(), OPTS);
  assert.equal(p.action, 'save');
  assert.equal(p.category, 'incoming');
  assert.equal(p.monthKey, '2026-11');
  assert.deepEqual(p.files.map((f) => f.name), ['03.11.2026_Wood-Supplier_INV-1001.pdf']);
});

test('planMessage gives two attachments with the same name distinct names', () => {
  const p = L.planMessage(info({ parts: [pdf('a.pdf'), pdf('a.pdf')] }), OPTS);
  assert.deepEqual(p.files.map((f) => f.name), ['03.11.2026_Wood-Supplier_a.pdf', '03.11.2026_Wood-Supplier_a_2.pdf']);
});

test('planMessage files a Morning copy as outgoing', () => {
  const p = L.planMessage(
    info({ from: { name: 'נגריית כהן', email: 'noreply@greeninvoice.co.il' }, replyTo: [ME], subject: 'חשבונית מס קבלה 55', parts: [pdf('doc.pdf')] }),
    OPTS
  );
  assert.equal(p.action, 'save');
  assert.equal(p.category, 'outgoing');
});

test('planMessage skips quotes and other excluded subjects, unless labelled by hand', () => {
  assert.equal(L.planMessage(info({ subject: 'הצעת מחיר 12' }), OPTS).skip, 'excluded-subject');
  assert.equal(L.planMessage(info({ subject: 'הצעת מחיר 12', isManual: true }), OPTS).action, 'save');
});

test('planMessage skips Morning newsletters sent on behalf of nobody in particular', () => {
  const p = L.planMessage(
    info({ from: { name: 'Morning', email: 'news@greeninvoice.co.il' }, replyTo: ['support@greeninvoice.co.il'], subject: 'מה חדש במורנינג', parts: [pdf('guide.pdf')] }),
    OPTS
  );
  assert.equal(p.action, 'skip');
  assert.equal(p.skip, 'no-keyword');
});

test('planMessage keeps a supplier invoice that came through Morning', () => {
  const p = L.planMessage(
    info({ from: { name: 'Wood', email: 'noreply@greeninvoice.co.il' }, replyTo: ['wood@wood.co.il'], subject: 'קבלה 77 מאת Wood', parts: [pdf('77.pdf')] }),
    OPTS
  );
  assert.equal(p.action, 'save');
  assert.equal(p.category, 'incoming');
});

test('planMessage logs link-only invoices, but only with a keyword in the subject', () => {
  const linkOnly = info({ parts: [], subject: 'החשבונית שלך מוכנה', bodyText: 'לצפייה: https://bill.example.co.il/x' });
  assert.equal(L.planMessage(linkOnly, OPTS).action, 'link');
  const newsletter = info({ parts: [], subject: 'מבצעים השבוע', bodyText: 'קבלה חינם! https://shop.example.com' });
  assert.equal(L.planMessage(newsletter, OPTS).skip, 'no-attachment');
  const noLink = info({ parts: [], subject: 'חשבונית', bodyText: 'תודה' });
  assert.equal(L.planMessage(noLink, OPTS).skip, 'no-attachment');
});

test('planMessage records a manually labelled email without attachment as link-only', () => {
  assert.equal(L.planMessage(info({ parts: [], subject: 'משהו', isManual: true }), OPTS).action, 'link');
});

test('planMessage ignores mail I sent', () => {
  assert.equal(L.planMessage(info({ from: { name: '', email: ME } }), OPTS).skip, 'from-me');
});

// ------------------------------------------------------------------ search

test('buildSearchQueries builds outgoing, incoming and manual queries', () => {
  const q = L.buildSearchQueries({
    keywords: ['חשבונית', 'חשבונית מס', 'invoice'],
    outgoingSenders: ['@greeninvoice.co.il', 'docs@icount.co.il'],
    excludeLabels: ['חשבונית-נשמרה', 'חשבונית-קישור'],
    afterSec: 100,
    beforeSec: 200,
  });
  assert.equal(q.outgoing, '{from:greeninvoice.co.il from:docs@icount.co.il} -from:me after:100 before:200');
  assert.equal(q.incoming, '{חשבונית "חשבונית מס" invoice} -from:greeninvoice.co.il -from:docs@icount.co.il -from:me after:100 before:200');
  assert.equal(q.manual, '-label:חשבונית-נשמרה -label:חשבונית-קישור');
});

test('buildSearchQueries supports newer_than and no outgoing senders', () => {
  const q = L.buildSearchQueries({ keywords: ['receipt'], outgoingSenders: [], excludeLabels: [], newerThanDays: 30 });
  assert.equal(q.outgoing, '');
  assert.equal(q.incoming, '{receipt} -from:me newer_than:30d');
});

// ------------------------------------------------------------------- dates

test('dates are shown and named day first, and typed either way', () => {
  assert.equal(L.displayDate('2026-11-30'), '30/11/2026');
  assert.equal(L.fileDate('2026-11-30'), '30.11.2026');
  assert.equal(L.parseUserDate('01/01/2026'), '2026-01-01');
  assert.equal(L.parseUserDate(' 1.1.2026 '), '2026-01-01');
  assert.equal(L.parseUserDate('2026-01-01'), '2026-01-01');
  assert.equal(L.parseUserDate('31/02/2026'), null);
  assert.equal(L.parseUserDate('Jan 1'), null);
  assert.equal(L.dayFirstFileName('2026-11-30_עצים_INV-5.pdf'), '30.11.2026_עצים_INV-5.pdf');
  assert.equal(L.dayFirstFileName('30.11.2026_עצים_INV-5.pdf'), null, 'already day first');
  assert.equal(L.dayFirstFileName('2026-11-30.pdf'), null, 'not one of ours');
});

test('month helpers', () => {
  assert.equal(L.monthKey('2026-11-14'), '2026-11');
  assert.equal(L.previousMonthKey('2026-11-01'), '2026-10');
  assert.equal(L.previousMonthKey('2026-01-01'), '2025-12');
  assert.equal(L.addMonths('2026-12', 1), '2027-01');
  assert.equal(L.addMonths('2026-03', -14), '2025-01');
  assert.equal(L.monthLabel('2026-11', 'he'), 'נובמבר 2026');
  assert.equal(L.monthLabel('2026-02', 'en'), 'February 2026');
});

// ---------------------------------------------------------------- encoding

test('normalizeBase64 converts base64url and restores padding', () => {
  const raw = Buffer.from([0xfb, 0xff, 0xfe, 0x41]);
  const url = raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.deepEqual(Buffer.from(L.normalizeBase64(url), 'base64'), raw);
});

test('bytesToHex handles the signed bytes Apps Script returns', () => {
  assert.equal(L.bytesToHex([0, 15, 16, -1, -128, 127]), '000f10ff807f');
});

test('chunkJsonArray keeps every chunk under the byte limit and loses nothing', () => {
  const items = Array.from({ length: 300 }, (_, i) => ({ type: 'link', id: 'id' + i, subject: 'חשבונית מס קבלה מספר ' + i }));
  const chunks = L.chunkJsonArray(items, 2000);
  assert.ok(chunks.length > 1);
  chunks.forEach((c) => assert.ok(L.utf8Length(c) <= 2000));
  assert.deepEqual(chunks.flatMap((c) => JSON.parse(c)), items);
  assert.equal(L.utf8Length('aא🙂'), 1 + 2 + 4);
});

// ------------------------------------------------------------------- links

test('links and Drive query escaping', () => {
  assert.equal(L.gmailLink('18c2a', 'me@gmail.com'), 'https://mail.google.com/mail/?authuser=me%40gmail.com#all/18c2a');
  assert.equal(L.driveFolderLink('abc'), 'https://drive.google.com/drive/folders/abc');
  assert.equal(L.driveQueryEscape("it's a\\b"), "it\\'s a\\\\b");
});

// ------------------------------------------------------------------ config

test('the shipped CONFIG is valid', () => {
  assert.deepEqual(L.validateConfig(CONFIG), []);
});

test('validateConfig reports bad values', () => {
  const bad = JSON.parse(JSON.stringify(CONFIG));
  bad.DAILY_HOUR = 24;
  bad.FILE_TYPES = ['pdf', 'gif'];
  bad.ACCOUNTANT_EMAIL = 'not-an-email';
  bad.OUTGOING_SENDERS = ['morning'];
  bad.LABELS.MANUAL = bad.LABELS.PROCESSED;
  bad.FOLDERS.ROOT = 'a/b';
  bad.EXPECTED_ACCOUNT = 'mybusiness';
  bad.SUMMARY_DAY = 31;
  bad.DATE_FROM_FILE = 'yes';
  bad.SPLIT_BY_TYPE = 1;
  bad.COLLECT_FROM = '31/02/2026';
  bad.DOC_TYPE_FOLDERS.receipt = bad.DOC_TYPE_FOLDERS.taxInvoice;
  const problems = L.validateConfig(bad);
  ['DAILY_HOUR', 'FILE_TYPES', 'ACCOUNTANT_EMAIL', 'OUTGOING_SENDERS', 'LABELS', 'FOLDERS.ROOT', 'EXPECTED_ACCOUNT', 'SUMMARY_DAY', 'DATE_FROM_FILE', 'SPLIT_BY_TYPE', 'DOC_TYPE_FOLDERS.receipt', 'COLLECT_FROM'].forEach((key) =>
    assert.ok(problems.some((p) => p.indexOf(key) === 0), key + ' not reported in ' + JSON.stringify(problems))
  );
});

// ------------------------------------------------------------ invoice date

test('findInvoiceDate reads the date next to "תאריך" and ignores due dates', () => {
  const f = (text, recv = '2026-12-03') => L.findInvoiceDate(text, recv);
  assert.deepEqual(f('חשבונית מס 1023\nתאריך: 30/11/2026\nלתשלום עד: 30/12/2026'), { date: '2026-11-30', how: 'label' });
  assert.deepEqual(f('תאריך פירעון: 02/12/2026\nתאריך: 28/11/2026'), { date: '2026-11-28', how: 'label' });
  assert.deepEqual(f('מס׳ הזמנה: 4512 תאריך: 30.11.2026'), { date: '2026-11-30', how: 'label' }, 'the word nearest the date decides');
  assert.deepEqual(f('תאריך הזמנה: 01/10/2026\nתאריך: 30/11/2026'), { date: '2026-11-30', how: 'label' });
  assert.deepEqual(f('תאריך:\u200f 30/11/26'), { date: '2026-11-30', how: 'label' }, 'bidi marks, two-digit year');
  assert.deepEqual(f('הופק ב-1/12/2026'), { date: '2026-12-01', how: 'label' });
});

test('findInvoiceDate understands English and month names', () => {
  const f = (text, recv = '2026-12-03') => L.findInvoiceDate(text, recv);
  assert.deepEqual(f('Due date: 01/12/2026  Invoice date: 2026-11-30'), { date: '2026-11-30', how: 'label' });
  assert.deepEqual(f('Date: 11/30/2026'), { date: '2026-11-30', how: 'label' }, 'US order when the day cannot be a month');
  assert.deepEqual(f('Date paid Nov 30, 2026'), { date: '2026-11-30', how: 'label' });
  assert.deepEqual(f('Receipt #123\n30 November 2026\nTotal 50.00'), { date: '2026-11-30', how: 'only' });
  assert.deepEqual(f('קבלה\n30 בנובמבר 2026'), { date: '2026-11-30', how: 'only' });
});

test('findInvoiceDate gives up rather than guess', () => {
  const f = (text, recv = '2026-12-03') => L.findInvoiceDate(text, recv);
  assert.equal(f('%PDF-1.7 binary'), null, 'no date at all');
  assert.equal(f('04/11/2026 ... 01/12/2026'), null, 'unlabelled dates in two different months');
  assert.equal(f('תאריך: 15/01/2027'), null, 'after the email arrived');
  assert.equal(f('תאריך: 15/01/2026'), null, 'more than 180 days before the email');
  assert.equal(f('מק"ט 3.11.26'), null, 'a two-digit year without a label is probably a code');
  assert.equal(f('תאריך: 31/11/2026'), null, 'no such day');
  assert.equal(f('תאריך: 30/11/2026', 'not-a-date'), null);
});

// ----------------------------------------------------------- document type

test('documentType tells a tax invoice, a tax invoice/receipt, a receipt and a credit note apart', () => {
  const t = (...sources) => L.documentType(sources);
  assert.equal(t('חשבונית מס / קבלה 20931'), 'taxInvoiceReceipt');
  assert.equal(t('חשבונית מס-קבלה'), 'taxInvoiceReceipt');
  assert.equal(t('חשבונית מס וקבלה'), 'taxInvoiceReceipt');
  assert.equal(t('Tax Invoice/Receipt #4'), 'taxInvoiceReceipt');
  assert.equal(t('חשבונית מס 555'), 'taxInvoice');
  assert.equal(t('חשבונית מס מס׳ 77'), 'taxInvoice');
  assert.equal(t('קבלה 901\nעבור חשבונית מס 555'), 'receipt', 'the title comes first');
  assert.equal(t('חשבונית מס 555\nמסמך זה לא ישמש כקבלה'), 'taxInvoice');
  assert.equal(t('חשבונית מס זיכוי 12'), 'creditNote');
  assert.equal(t('Credit note CN-3'), 'creditNote');
  assert.equal(t('Receipt from Stripe'), 'receipt');
});

test('documentType does not guess from a bare "invoice", and falls back to the next source', () => {
  const t = (...sources) => L.documentType(sources);
  assert.equal(t("חשבונית מס' 77"), 'other', "מס' is short for number");
  assert.equal(t('Invoice #123'), 'other');
  assert.equal(t('ההזמנה התקבלה'), 'other', 'קבלה inside another word');
  assert.equal(t('%PDF', 'inv.pdf', 'חשבונית מס קבלה 1023'), 'taxInvoiceReceipt', 'file says nothing, subject decides');
  assert.equal(t('קבלה 77', 'doc.pdf', 'חשבונית מס 77'), 'receipt', 'the file wins over the subject');
  assert.equal(t('', '', ''), 'other');
});

// ----------------------------------------------------------------- summary

test('buildSummary counts each document type and skips types with nothing', () => {
  const byType = {
    taxInvoice: { incoming: 3, outgoing: 0 },
    taxInvoiceReceipt: { incoming: 1, outgoing: 5 },
    receipt: { incoming: 0, outgoing: 0 },
    creditNote: { incoming: 0, outgoing: 1 },
    other: { incoming: 0, outgoing: 0 },
  };
  const s = L.buildSummary({ monthKey: '2026-11', incomingCount: 4, outgoingCount: 6, byType }, 'he');
  assert.ok(s.html.includes('<th style="padding:6px 8px;border:1px solid #dadce0;text-align:right;vertical-align:top;background:#f1f3f4">נכנסות</th>'));
  assert.ok(s.html.includes('>חשבונית מס קבלה</td>'));
  assert.ok(s.html.includes('>חשבונית זיכוי</td>'));
  assert.ok(!s.html.includes('>קבלה</td>') && !s.html.includes('>אחר</td>'), 'empty types left out');
  assert.ok(s.html.includes('<b>סה״כ</b>') && s.html.includes('<b>4</b>') && s.html.includes('<b>6</b>'));
  assert.ok(s.text.includes('חשבונית מס: 3 נכנסות, 0 יוצאות'));
});

test('buildSummary lists late invoices and invoices with no date', () => {
  const s = L.buildSummary(
    {
      monthKey: '2026-12',
      incomingCount: 1,
      outgoingCount: 0,
      late: [{ date: '2026-11-28', month: '2026-11', category: 'incoming', from: 'עצים <a@b.co.il>', subject: 'חשבונית 9', link: 'https://mail/x' }],
      noDate: [{ date: '2026-12-04', category: 'outgoing', from: 'Morning', subject: 'קבלה 3', link: '' }],
    },
    'he'
  );
  assert.ok(s.html.includes('חשבוניות שהגיעו באיחור לחודשים קודמים (1)'));
  assert.ok(s.html.includes('נובמבר 2026'));
  assert.ok(s.html.includes('עצים &lt;a@b.co.il&gt;'));
  assert.ok(s.html.includes('חשבוניות שלא נמצא בהן תאריך (1)'));
  assert.ok(s.text.includes('28/11/2026 | נובמבר 2026 | נכנסת'));
  const empty = L.buildSummary({ monthKey: '2026-12' }, 'he');
  assert.ok(!empty.html.includes('באיחור') && !empty.html.includes('לא נמצא בהן תאריך'), 'sections only when needed');
});

test('buildSummary (Hebrew) is RTL, escapes HTML and lists link-only emails', () => {
  const s = L.buildSummary(
    {
      monthKey: '2026-10',
      incomingCount: 7,
      outgoingCount: 3,
      folderUrl: 'https://drive.google.com/drive/folders/x',
      linkOnly: [{ category: 'incoming', date: '2026-10-05', from: 'חברת החשמל', subject: '<b>חשבון</b>', link: 'https://mail.google.com/x' }],
      errors: [],
    },
    'he'
  );
  assert.equal(s.subject, 'סיכום חשבוניות: אוקטובר 2026');
  assert.ok(s.html.includes('dir="rtl"'));
  assert.ok(s.html.includes('<b>7</b>') && s.html.includes('<b>3</b>'));
  assert.ok(s.html.includes('&lt;b&gt;חשבון&lt;/b&gt;'));
  assert.ok(!s.html.includes('<b>חשבון</b>'));
  assert.ok(!s.html.includes('שגיאות'), 'errors section only when there are errors');
  assert.ok(s.text.includes('https://mail.google.com/x'));
});

test('buildSummary (English) shows errors, incomplete and test-run notes', () => {
  const s = L.buildSummary(
    {
      monthKey: '2026-10',
      incomingCount: 0,
      outgoingCount: 0,
      linkOnly: [],
      errors: [{ date: '2026-10-09', from: 'x', subject: 'y', error: 'Drive quota (1/3)', link: '' }],
      incomplete: true,
      testRun: true,
    },
    'en'
  );
  assert.equal(s.subject, 'Invoice summary: October 2026');
  assert.ok(s.html.includes('dir="ltr"'));
  assert.ok(s.html.includes('Errors (1)'));
  assert.ok(s.html.includes('Drive quota (1/3)'));
  assert.ok(s.text.includes("haven't all been processed"));
  assert.ok(s.text.includes('manual run'));
  assert.ok(s.text.includes('None.'));
});
