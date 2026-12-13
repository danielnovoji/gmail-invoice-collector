/**
 * ============================================================================
 *  איסוף חשבוניות מ-Gmail ל-Google Drive
 * ============================================================================
 *  פונקציות שמריצים מהעורך (בוחרים ברשימה למעלה ולוחצים "הפעלה"):
 *    dryRun()             בדיקה יבשה: מדפיס ללוג מה היה נשמר, בלי לשנות כלום
 *    setup()              יוצר תוויות, תיקייה ו-triggers. בטוח להריץ שוב.
 *    runDaily()           הריצה היומית (רצה לבד מה-trigger)
 *    sendMonthlySummary() הסיכום החודשי (רץ לבד ב-SUMMARY_DAY לחודש)
 *    uninstall()          מוחק את ה-triggers. הקבצים והתוויות נשארים.
 *    collectFromDate()    אוסף גם מיילים ישנים, מהתאריך שב-COLLECT_FROM ועד היום
 *    tidyOldFiles()       חד-פעמי: מסדר קבצים שנשמרו בגרסה קודמת (תיקיות לפי סוג, תאריך יום.חודש.שנה בשם)
 *  הוראות מלאות: README.he.md (עברית), README.md (English)
 */

// ================================= CONFIG =================================
// זה החלק היחיד שצריך לערוך. אחרי שינוי שעות, הריצו שוב setup().
const CONFIG = {
  // ---- חשבון ----
  // חשבון ה-Google שבו הסקריפט אמור לרוץ (המייל שממנו נאספות החשבוניות).
  // אם הסקריפט מותקן או רץ בחשבון אחר, הוא עוצר עם הודעה ולא נוגע בכלום. ריק = בלי בדיקה.
  // דוגמה: 'mybusiness@gmail.com'
  EXPECTED_ACCOUNT: '',

  // ---- סיכום חודשי ----
  // מייל רואה החשבון. ריק = הסיכום נשלח רק אליך. כמה כתובות: 'a@x.co.il, b@y.co.il'
  ACCOUNTANT_EMAIL: '',
  // שפת הסיכום והלוג: 'he' (עברית) או 'en' (English)
  LANGUAGE: 'he',

  // ---- החודש של כל חשבונית ----
  // true = כל חשבונית נשמרת בתיקייה של החודש שכתוב בה, גם אם המייל הגיע בחודש שאחריו.
  //        הסקריפט קורא את התאריך מתוך הקובץ (זיהוי הטקסט של Google Drive). אם לא נמצא תאריך,
  //        הקובץ נשמר לפי היום שבו הגיע המייל ומופיע בסיכום החודשי ברשימה לבדיקה.
  // false = לפי היום שבו הגיע המייל.
  DATE_FROM_FILE: true,

  // ---- סוג המסמך ----
  // true = בתוך נכנסות ויוצאות של כל חודש, כל סוג מסמך נשמר בתיקייה משלו (השמות ב-DOC_TYPE_FOLDERS).
  //        הסוג נקבע לפי הכותרת שבקובץ, ואם אין בה סוג, לפי שם הקובץ ונושא המייל.
  //        מסמך שלא כתוב בו איזה סוג הוא (למשל רק "חשבונית" או "Invoice") נשמר ב"אחר".
  // false = כל המסמכים ישר בתוך נכנסות / יוצאות.
  SPLIT_BY_TYPE: true,

  // ---- חשבוניות נכנסות ----
  // מייל עם קובץ מצורף שמופיעה בו אחת המילים האלה (בנושא, בגוף או בשם הקובץ) נאסף כנכנסת.
  SEARCH_KEYWORDS: ['חשבונית', 'חשבונית מס', 'חשבונית מס קבלה', 'קבלה', 'invoice', 'receipt'],
  // מייל שהנושא שלו מכיל אחת מהמילים האלה לא נאסף (חוץ ממיילים שסימנת ידנית).
  // אם רואה החשבון כן צריך משהו מהרשימה (למשל 'חשבון עסקה'), מחקו אותו מכאן.
  EXCLUDE_SUBJECT_KEYWORDS: ['הצעת מחיר', 'חשבון עסקה', 'תעודת משלוח', 'quote', 'quotation', 'proforma'],

  // ---- חשבוניות יוצאות ----
  // הכתובות שמהן תוכנת החשבוניות שולחת את המסמכים שאתם מפיקים.
  // כתובת מלאה ('noreply@example.co.il') או דומיין שלם ('@example.co.il').
  // !!! חובה לאמת מול מייל אמיתי: פתחו ב-Gmail העתק של חשבונית שהפקתם ב-Morning,
  //     בתפריט ⋮ בחרו "הצגת המקור" (Show original) ובדקו את השורות From ו-Reply-To.
  //     הערך כאן הוא הדומיין של Morning (חשבונית ירוקה) כפי שהיה ידוע בזמן הכתיבה. ראו README.he.md, סעיף 2.
  // תוכנות אחרות (גם אותן צריך לאמת): iCount '@icount.co.il', רווחית '@rivhit.co.il'
  OUTGOING_SENDERS: ['@greeninvoice.co.il'],
  // Morning שולחת מאותה כתובת בשם כל העסקים, גם בשם ספקים שלכם. לכן מייל מהכתובות האלה
  // נחשב "יוצאת" רק אם ה-Reply-To שלו הוא אחת הכתובות שלכם. אחרת הוא נכנסת.
  // false = כל מייל מהכתובות האלה נחשב יוצאת.
  OUTGOING_REQUIRE_SELF_REPLY_TO: true,
  // הכתובות "שלכם" לבדיקת ה-Reply-To. כתובת חשבון ה-Google וכתובות "שליחה בשם" נוספות אוטומטית.
  // אם המייל של העסק ב-Morning שונה מכתובת ה-Gmail, הוסיפו אותו כאן: ['office@mybiz.co.il']
  MY_ADDRESSES: [],

  // ---- קבצים ----
  // סוגי קבצים לשמירה: 'pdf', 'jpg', 'png'
  FILE_TYPES: ['pdf'],
  // תמונות קטנות מזה (בקילובייט) הן בדרך כלל לוגו או חתימה, ולא נשמרות
  MIN_IMAGE_KB: 30,

  // ---- שמות ----
  FOLDERS: {
    ROOT: 'חשבוניות', // התיקייה הראשית ב-Drive
    INCOMING: 'נכנסות',
    OUTGOING: 'יוצאות',
  },
  DOC_TYPE_FOLDERS: {
    taxInvoice: 'חשבונית מס',
    taxInvoiceReceipt: 'חשבונית מס קבלה',
    receipt: 'קבלה',
    creditNote: 'חשבונית זיכוי',
    other: 'אחר',
  },
  LABELS: {
    PROCESSED: 'חשבונית-נשמרה', // מייל שהקבצים שלו נשמרו
    MANUAL: 'להעביר-לרואה-חשבון', // סמנו מייל בתווית הזו כדי שייאסף גם אם לא נמצא בחיפוש
    LINK_ONLY: 'חשבונית-קישור', // מייל עם קישור בלבד, שנרשם לסיכום החודשי
  },

  // ---- תזמון (שעון ישראל) ----
  DAILY_HOUR: 6, // שעת הריצה היומית, 0-23
  // ביום הזה בכל חודש נשלח הסיכום של החודש הקודם, 1-28. כמה ימים של המתנה נותנים לחשבוניות
  // של סוף החודש שמגיעות באיחור להיכנס לסיכום הנכון. חשבונית שמגיעה אחרי שהסיכום כבר נשלח
  // נשמרת בחודש שלה ומופיעה בסיכום הבא ברשימה "חשבוניות שהגיעו באיחור".
  SUMMARY_DAY: 5,
  SUMMARY_HOUR: 8, // שעת שליחת הסיכום, 0-23. עדיף אחרי DAILY_HOUR.
  FIRST_RUN_DAYS: 60, // כמה ימים אחורה לסרוק בריצה הראשונה

  // ---- איסוף מיילים ישנים ----
  // כדי לאסוף גם חשבוניות ממיילים ישנים יותר: כתבו כאן תאריך (יום/חודש/שנה), למשל '01/01/2026', שמרו,
  // והריצו פעם אחת את collectFromDate(). מיילים שכבר נאספו לא נאספים שוב.
  COLLECT_FROM: '',
};
// =============================== סוף CONFIG ===============================

// Internal constants. No need to change these.
var RUN_BUDGET_MS = 270 * 1000; // stop starting new work after 4.5 min (Apps Script kills runs at 6)
var SUMMARY_BUDGET_MS = 180 * 1000; // catch-up processing before the monthly summary
var DRY_RUN_BUDGET_MS = 300 * 1000;
var DRY_RUN_DAYS = 30;
var MAX_ATTEMPTS = 3;
// Gmail accounts get 90 minutes of trigger run time a day: 15 continuations of up to ~4.5 minutes,
// plus the daily run, stay under it. Whatever is left continues with the next day's run.
var MAX_CONTINUATIONS_PER_DAY = 15;
var CONTINUATION_DELAY_MS = 60 * 1000;
var LOG_KEEP_MONTHS = 6;
var MAX_LOG_ENTRIES_PER_MONTH = 400;
var RETRY_KEEP_DAYS = 45;
var SKIP_CACHE_SECONDS = 6 * 3600;
var DAY_MS = 24 * 3600 * 1000;
var CURSOR_SAFETY_MS = 2 * 3600 * 1000; // re-scan the last 2h next time, in case search indexing lags
var MAX_IDS_PER_QUERY = 1000;
var MAX_BODY_CHARS = 200000;
var PROPERTY_CHUNK_BYTES = 8000;
var STATE_KEY = 'STATE';
var LOG_PREFIX = 'LOG_';
var FOLDER_MIME = 'application/vnd.google-apps.folder';
var DOC_MIME = 'application/vnd.google-apps.document';
var TEMP_DOC_NAME = 'זמני - קריאת תאריך חשבונית (אפשר למחוק)';
var MAX_INVOICE_AGE_DAYS = 180; // a date in the file older than this (before the email arrived) is not the invoice date
var HANDLERS = ['runDaily', 'sendMonthlySummary'];

// ========================================================== public functions

/** Creates labels, the Drive folder and the two triggers. Safe to run again. */
function setup() {
  checkEnvironment_();
  var T = texts_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try {
    var state = loadState_();
    var labels = ensureLabels_(true);
    console.log(T.log.setupLabels(labels.created));
    var rootId = rootFolderId_(state, true);
    console.log(T.log.setupFolder(InvoiceLib.driveFolderLink(rootId)));
    installTriggers_(state);
    console.log(T.log.setupTriggers(CONFIG.DAILY_HOUR, CONFIG.SUMMARY_HOUR, CONFIG.SUMMARY_DAY));
    if (!state.cursor) state.cursor = Date.now() - CONFIG.FIRST_RUN_DAYS * DAY_MS;
    saveState_(state);
    console.log(T.log.setupDone);
  } finally {
    lock.releaseLock();
  }
}

/** Scans the last 30 days and prints what would be saved. Changes nothing. */
function dryRun() {
  checkEnvironment_();
  var ctx = baseContext_(loadState_(), { dryRun: true, budgetMs: DRY_RUN_BUDGET_MS });
  var T = ctx.T;
  initContext_(ctx, false);
  console.log(T.log.dryHeader(DRY_RUN_DAYS));
  console.log(T.log.myAddresses(ctx.planOptions.myAddresses.join(', ')));

  var q = searchQueries_({ newerThanDays: DRY_RUN_DAYS });
  if (q.outgoing) console.log(T.log.dryQuery(T.log.queryOutgoing, q.outgoing));
  if (q.incoming) console.log(T.log.dryQuery(T.log.queryIncoming, q.incoming));

  var items = [];
  if (ctx.labelIds.manual) {
    searchIds_(q.manual, [ctx.labelIds.manual]).forEach(function (id) {
      items.push({ id: id, manual: true });
    });
  } else {
    console.log(T.log.dryNoManualLabel(CONFIG.LABELS.MANUAL));
  }
  uniqueIds_([q.outgoing, q.incoming].filter(Boolean).map(function (x) {
    return searchIds_(x);
  })).forEach(function (id) {
    items.push({ id: id, manual: false });
  });
  console.log(T.log.dryFound(items.length));

  for (var i = 0; i < items.length; i++) {
    if (outOfTime_(ctx)) {
      console.log(T.log.dryTimeout(i, items.length));
      break;
    }
    handle_(ctx, items[i].id, items[i].manual);
  }
  console.log(T.log.dryTotals(ctx.stats));
  console.log(T.log.dryEnd);
}

/** Daily trigger handler. Also used for the one-off continuation trigger. */
function runDaily() {
  checkEnvironment_();
  var T = texts_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10 * 1000)) {
    console.log(T.log.locked);
    return;
  }
  var state = loadState_();
  var ctx = baseContext_(state, { dryRun: false, budgetMs: RUN_BUDGET_MS });
  var done = false;
  var failure = null;
  try {
    deleteContinuationTrigger_(state);
    initContext_(ctx, true);
    done = processAll_(ctx);
  } catch (err) {
    failure = err;
    recordRunError_(ctx, err);
  } finally {
    try {
      flushLogs_(ctx);
      if (state.backfill) {
        state.backfill.files += ctx.stats.files;
        if (done) finishBackfill_(ctx);
      }
      // After a general failure, wait for tomorrow instead of retrying every minute.
      if (!done && !failure) scheduleContinuation_(state, ctx);
      saveState_(state);
      console.log(T.log.runStats(ctx.stats));
    } finally {
      lock.releaseLock();
    }
  }
  // Re-throw so Google's "script failed" email reaches the owner.
  if (failure) throw failure;
}

/**
 * Monthly trigger handler (day SUMMARY_DAY of the month). Finishes pending processing,
 * then emails the summary of the previous month. When run by hand from the
 * editor it goes to the owner only, so testing doesn't spam the accountant.
 */
function sendMonthlySummary(e) {
  checkEnvironment_();
  var T = texts_();
  var isTrigger = !!(e && e.triggerUid);
  var lock = LockService.getScriptLock();
  var locked = lock.tryLock(120 * 1000);
  if (!locked) console.log(T.log.summaryNoLock);
  var state = loadState_();
  var ctx = baseContext_(state, { dryRun: false, budgetMs: SUMMARY_BUDGET_MS });
  try {
    initContext_(ctx, locked);
    var done = true;
    var failed = false;
    if (locked) {
      deleteContinuationTrigger_(state);
      try {
        done = processAll_(ctx);
      } catch (err) {
        recordRunError_(ctx, err);
        done = false;
        failed = true;
      }
      flushLogs_(ctx);
    }

    var month = InvoiceLib.previousMonthKey(todayStr_(ctx.tz));
    if (isTrigger && state.lastSummaryMonth === month) {
      console.log(T.log.summaryAlready(month));
      return;
    }
    var data = summaryData_(ctx, month);
    var monthEnd = monthStartMs_(InvoiceLib.addMonths(month, 1), ctx.tz);
    data.incomplete = !done || !state.cursor || state.cursor < monthEnd;
    var accountant = InvoiceLib.parseEmailList(CONFIG.ACCOUNTANT_EMAIL).join(',');
    data.testRun = !isTrigger && !!accountant;

    var mail = InvoiceLib.buildSummary(data, CONFIG.LANGUAGE);
    var options = { to: ctx.owner, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: T.mailerName };
    if (isTrigger && accountant) options.cc = accountant;
    MailApp.sendEmail(options);
    console.log(T.log.summarySent(month, options.cc ? ctx.owner + ', ' + options.cc : ctx.owner));

    if (isTrigger) {
      state.lastSummaryMonth = month;
      // When each month's summary went out, so later arrivals for that month can be listed as late.
      state.summarySent = state.summarySent || {};
      state.summarySent[month] = todayStr_(ctx.tz);
      Object.keys(state.summarySent)
        .sort()
        .slice(0, -24)
        .forEach(function (m) {
          delete state.summarySent[m];
        });
    }
    if (locked) {
      pruneLogs_(month);
      if (!done && !failed) scheduleContinuation_(state, ctx);
    }
  } finally {
    if (locked) {
      saveState_(state);
      lock.releaseLock();
    }
  }
}

/**
 * Collects older emails too. Moves the scan back to CONFIG.COLLECT_FROM and starts right away;
 * the work then continues by itself (a run every minute, then with the daily runs) until it
 * reaches today, and an email says when it's done. Emails already collected are skipped, and
 * invoices found this way are not listed as "late" in the monthly summary.
 */
function collectFromDate() {
  checkEnvironment_();
  var T = texts_();
  var from = String(CONFIG.COLLECT_FROM || '').trim();
  var fromIso = InvoiceLib.parseUserDate(from);
  if (!fromIso) throw new Error(T.log.collectFromMissing);
  var lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try {
    var state = loadState_();
    if (!state.cursor) throw new Error(T.log.collectNeedsSetup);
    var fromMs = Utilities.parseDate(fromIso + ' 00:00:00', Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss').getTime();
    if (fromMs < state.cursor) state.cursor = fromMs;
    state.backfill = { from: from, files: 0 };
    saveState_(state);
  } finally {
    lock.releaseLock();
  }
  console.log(T.log.collectStarted(from));
  runDaily();
}

/** Called when the scan started by collectFromDate() has reached today. */
function finishBackfill_(ctx) {
  var b = ctx.state.backfill;
  ctx.state.backfill = null;
  var T = ctx.T;
  var link = ctx.rootId ? InvoiceLib.driveFolderLink(ctx.rootId) : '';
  console.log(T.log.collectDone(b.from, b.files));
  MailApp.sendEmail({
    to: ctx.owner,
    subject: T.collectDoneSubject,
    body: T.log.collectDone(b.from, b.files) + (link ? '\n\n' + link : ''),
    name: T.mailerName,
  });
}

/**
 * One-time tidy-up of files saved by an earlier version:
 *  - files sitting directly in a month's incoming/outgoing folder (saved before SPLIT_BY_TYPE
 *    existed) are read and moved into the folder for their type. The email subject isn't
 *    available here, so a file whose text and name don't say what it is goes to "other";
 *  - names in the old year-first format (2026-11-30_...) become day first (30.11.2026_...).
 * With many files it stops before the time limit: run it again until the log says it's done.
 * Safe to run any number of times.
 */
function tidyOldFiles() {
  checkEnvironment_();
  var T = texts_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try {
    var rootId = rootFolderId_(loadState_(), false);
    if (!rootId) {
      console.log(T.log.tidyNoFolder);
      return;
    }
    var deadline = Date.now() + RUN_BUDGET_MS;
    var stats = { moved: 0, renamed: 0, other: 0, failed: 0, left: 0 };
    var names = {}; // folder id -> names in it, to keep renamed files unique
    var namesIn = function (folderId) {
      if (!names[folderId]) {
        names[folderId] = listFiles_(folderId).map(function (f) {
          return f.name;
        });
      }
      return names[folderId];
    };
    // Moves the file to toId (if different) with a day-first name; returns the name it ends up with.
    var fix = function (f, fromId, toId) {
      var name = InvoiceLib.uniqueName(InvoiceLib.dayFirstFileName(f.name) || f.name, namesIn(toId));
      var opts = fromId !== toId ? { addParents: toId, removeParents: fromId } : {};
      Drive.Files.update(name !== f.name ? { name: name } : {}, f.id, null, opts);
      namesIn(toId).push(name);
      if (name !== f.name) stats.renamed++;
      return name;
    };

    childFolders_(rootId)
      .filter(function (f) {
        return /^\d{4}-\d{2}$/.test(f.name);
      })
      .forEach(function (month) {
        ['incoming', 'outgoing'].forEach(function (category) {
          var catId = findChildFolder_(month.id, categoryName_(category));
          if (!catId) return;
          var catPath = [CONFIG.FOLDERS.ROOT, month.name, categoryName_(category)].join('/');
          // Files already in a type folder: only the name may need fixing.
          childFolders_(catId).forEach(function (sub) {
            listFiles_(sub.id).forEach(function (f) {
              if (!InvoiceLib.dayFirstFileName(f.name)) return;
              if (Date.now() > deadline) {
                stats.left++;
                return;
              }
              try {
                var name = fix(f, sub.id, sub.id);
                console.log(T.log.tidyRenamed(catPath + '/' + sub.name + '/' + name));
              } catch (err) {
                stats.failed++;
                console.error(T.log.tidyFailed(f.name, errorText_(err)));
              }
            });
          });
          // Files directly in incoming/outgoing: into the folder for their type.
          var typeIds = {};
          listFiles_(catId).forEach(function (f) {
            if (!CONFIG.SPLIT_BY_TYPE && !InvoiceLib.dayFirstFileName(f.name)) return;
            if (Date.now() > deadline) {
              stats.left++;
              return;
            }
            try {
              var toId = catId;
              var path = catPath;
              if (CONFIG.SPLIT_BY_TYPE) {
                var read = readFile_(downloadFile_(f.id), InvoiceLib.attachmentExt(f.name, '') || 'pdf');
                var type = InvoiceLib.documentType([read.text, f.name]);
                if (!typeIds[type]) typeIds[type] = childFolder_(catId, CONFIG.DOC_TYPE_FOLDERS[type], true);
                toId = typeIds[type];
                path += '/' + CONFIG.DOC_TYPE_FOLDERS[type];
                stats.moved++;
                if (type === 'other') stats.other++;
              }
              var name = fix(f, catId, toId);
              console.log((toId === catId ? T.log.tidyRenamed : T.log.tidyMoved)(path + '/' + name));
            } catch (err) {
              stats.failed++;
              console.error(T.log.tidyFailed(f.name, errorText_(err)));
            }
          });
        });
      });
    console.log(stats.left ? T.log.tidyMore(stats) : T.log.tidyDone(stats));
  } finally {
    lock.releaseLock();
  }
}

/** Deletes this script's triggers. Files in Drive and Gmail labels stay. */
function uninstall() {
  var T = texts_();
  var lock = LockService.getScriptLock();
  lock.waitLock(30 * 1000);
  try {
    var state = loadState_();
    var n = deleteOwnTriggers_();
    state.contTriggerId = null;
    saveState_(state);
    console.log(T.log.uninstallDone(n));
  } finally {
    lock.releaseLock();
  }
}

// ================================================================= processing

/** Retries, then manually labelled mail, then day-sized windows from the cursor. Returns false if out of time. */
function processAll_(ctx) {
  var st = ctx.state;
  pruneRetries_(st);

  var retryIds = Object.keys(st.retry).filter(function (id) {
    return st.retry[id].n < MAX_ATTEMPTS;
  });
  for (var i = 0; i < retryIds.length; i++) {
    if (outOfTime_(ctx)) return false;
    handle_(ctx, retryIds[i], st.retry[retryIds[i]].manual);
  }

  if (ctx.labelIds.manual) {
    var manualQuery = searchQueries_({}).manual;
    if (!processIds_(ctx, searchIds_(manualQuery, [ctx.labelIds.manual]), true)) return false;
  }

  var now = Date.now();
  if (!st.cursor) st.cursor = now - CONFIG.FIRST_RUN_DAYS * DAY_MS;
  while (st.cursor < now) {
    if (outOfTime_(ctx)) return false;
    var start = st.cursor;
    var end = Math.min(start + DAY_MS, now);
    var ids = windowIds_({ afterMs: start, beforeMs: end });
    if (!processIds_(ctx, dropCachedSkips_(ids), false)) return false;
    if (end >= now) {
      st.cursor = Math.max(start, now - CURSOR_SAFETY_MS);
      break;
    }
    st.cursor = end;
  }
  return true;
}

function processIds_(ctx, ids, isManual) {
  for (var i = 0; i < ids.length; i++) {
    if (outOfTime_(ctx)) return false;
    handle_(ctx, ids[i], isManual);
  }
  return true;
}

/** Processes one message; a failure is logged and retried later instead of stopping the run. */
function handle_(ctx, id, isManual) {
  if (ctx.seen[id]) return 'seen';
  ctx.seen[id] = true;
  var st = ctx.state;
  var prior = st.retry[id];
  if (!ctx.dryRun && prior && prior.n >= MAX_ATTEMPTS) return 'gave-up';
  ctx.current = null;
  try {
    var result = processMessage_(ctx, id, isManual);
    if (!ctx.dryRun) {
      if (prior) {
        delete st.retry[id];
        if (prior.month) removeLogEntry_(ctx, prior.month, 'error', id);
      }
      if ((result === 'skip' || result === 'already') && !isManual) cacheSkip_(id);
    }
    return result;
  } catch (err) {
    ctx.stats.errors++;
    var info = ctx.current || {};
    var message = errorText_(err);
    if (ctx.dryRun) {
      console.log('[' + ctx.T.log.error + '] ' + (info.subject || id) + ': ' + message);
      return 'error';
    }
    var today = todayStr_(ctx.tz);
    var month = InvoiceLib.monthKey(info.dateStr || today);
    var attempts = (prior ? prior.n : 0) + 1;
    st.retry[id] = { n: attempts, manual: !!isManual, month: month, ts: Date.now() };
    addLogEntry_(ctx, month, {
      type: 'error',
      id: id,
      date: info.dateStr || today,
      from: InvoiceLib.truncate(fromLabel_(info.from), 80),
      subject: InvoiceLib.truncate(info.subject || '', 120),
      error: InvoiceLib.truncate(message, 240) + ' (' + attempts + '/' + MAX_ATTEMPTS + ')',
    });
    console.error(ctx.T.log.failed(info.subject || id, message));
    return 'error';
  }
}

function processMessage_(ctx, id, isManual) {
  var T = ctx.T;
  var msg = Gmail.Users.Messages.get('me', id, { format: 'full' });
  var labelIds = msg.labelIds || [];
  if (
    (ctx.labelIds.processed && labelIds.indexOf(ctx.labelIds.processed) >= 0) ||
    (ctx.labelIds.linkOnly && labelIds.indexOf(ctx.labelIds.linkOnly) >= 0)
  ) {
    ctx.stats.already++;
    return 'already';
  }
  var info = messageInfo_(msg, isManual, ctx.tz);
  ctx.current = info;
  var plan = InvoiceLib.planMessage(info, ctx.planOptions);

  var head = (isManual ? '[' + T.log.manual + '] ' : '') + InvoiceLib.displayDate(info.dateStr) + ' | ' + fromLabel_(info.from) + ' | ' + info.subject;
  var category = plan.category ? T.category[plan.category] : '';
  var note = plan.reason === 'outgoing-sender-not-mine' ? '\n    ' + T.log.foreignReplyTo(info.replyTo.join(', ')) : '';

  if (plan.action === 'skip') {
    ctx.stats.skipped++;
    if (ctx.dryRun) console.log('[' + T.log.skip + '] ' + head + '\n    ' + T.log.skipReason[plan.skip] + note);
    return 'skip';
  }

  if (plan.action === 'link') {
    ctx.stats.linkOnly++;
    if (ctx.dryRun) {
      console.log('[' + T.log.link + ' · ' + category + '] ' + head + note);
      return 'link';
    }
    addLogEntry_(ctx, plan.monthKey, {
      type: 'link',
      id: id,
      cat: plan.category,
      date: info.dateStr,
      from: InvoiceLib.truncate(fromLabel_(info.from), 80),
      subject: InvoiceLib.truncate(info.subject, 120),
    });
    addLabel_(id, ctx.labelIds.linkOnly);
    console.log(T.log.logged(info.subject));
    return 'link';
  }

  // action === 'save': each file goes to the month of the date written on it
  var lines = [];
  var logBase = {
    id: id,
    cat: plan.category,
    from: InvoiceLib.truncate(fromLabel_(info.from), 80),
    subject: InvoiceLib.truncate(info.subject, 120),
  };
  plan.files.forEach(function (f) {
    var bytes = attachmentBytes_(id, f.part);
    var read = readFile_(bytes, f.part.ext);
    var dated = invoiceDate_(read, info.dateStr);
    var month = InvoiceLib.monthKey(dated.date);
    var docType = CONFIG.SPLIT_BY_TYPE ? InvoiceLib.documentType([read.text, f.part.filename, info.subject]) : null;
    var folder = targetFolder_(ctx, month, plan.category, docType);
    var existing = folderFiles_(ctx, folder);
    var wanted = dated.date === info.dateStr
      ? f.name
      : InvoiceLib.buildFileName({ dateStr: dated.date, senderName: info.from.name, senderEmail: info.from.email, originalName: f.part.filename, ext: f.part.ext });
    var dateNote = dateNote_(T, dated);
    if (dated.how === 'none' || dated.how === 'error') ctx.stats.noDate++;
    if (ctx.dryRun) {
      var exists = existing.names.indexOf(wanted) >= 0;
      if (!exists) existing.names.push(wanted);
      lines.push('    → ' + folder.path + '/' + wanted + (exists ? ' ' + T.log.nameExists : '') + (dateNote ? '\n      ' + dateNote : ''));
      ctx.stats.files++;
      ctx.stats[plan.category]++;
      return;
    }
    var md5 = InvoiceLib.bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, bytes));
    if (existing.md5[md5]) {
      ctx.stats.duplicates++;
      console.log(T.log.duplicate(folder.path + '/' + existing.md5[md5]));
      return;
    }
    var name = InvoiceLib.uniqueName(wanted, existing.names);
    var mime = InvoiceLib.mimeForExt(f.part.ext);
    Drive.Files.create({ name: name, parents: [folder.id], mimeType: mime }, Utilities.newBlob(bytes, mime, name));
    existing.names.push(name);
    existing.md5[md5] = name;
    ctx.stats.files++;
    ctx.stats[plan.category]++;
    console.log(T.log.saved(folder.path + '/' + name) + (dateNote ? ' (' + dateNote + ')' : ''));

    if (dated.how === 'none' || dated.how === 'error') {
      addLogEntry_(ctx, month, Object.assign({ type: 'nodate', date: info.dateStr }, logBase));
    }
    // The email came after this month's summary went out: list the file in the next summary.
    // (Not when it was already there before, e.g. when collecting older emails with collectFromDate.)
    var sentOn = (ctx.state.summarySent || {})[month];
    if (sentOn && info.dateStr >= sentOn) {
      addLogEntry_(ctx, InvoiceLib.addMonths(ctx.state.lastSummaryMonth, 1), Object.assign({ type: 'late', date: dated.date, month: month }, logBase));
    }
  });

  if (ctx.dryRun) {
    console.log('[' + T.log.save + ' · ' + category + '] ' + head + note + '\n' + lines.join('\n'));
    return 'save';
  }
  addLabel_(id, ctx.labelIds.processed);
  return 'save';
}

// ====================================================================== Gmail

function searchQueries_(w) {
  return InvoiceLib.buildSearchQueries({
    keywords: CONFIG.SEARCH_KEYWORDS,
    outgoingSenders: CONFIG.OUTGOING_SENDERS,
    excludeLabels: [CONFIG.LABELS.PROCESSED, CONFIG.LABELS.LINK_ONLY],
    afterSec: w.afterMs ? Math.floor(w.afterMs / 1000) - 1 : null,
    beforeSec: w.beforeMs ? Math.ceil(w.beforeMs / 1000) + 1 : null,
    newerThanDays: w.newerThanDays || null,
  });
}

function windowIds_(w) {
  var q = searchQueries_(w);
  return uniqueIds_([q.outgoing, q.incoming].filter(Boolean).map(function (x) {
    return searchIds_(x);
  }));
}

function searchIds_(query, labelIds) {
  var ids = [];
  var pageToken = null;
  do {
    var opts = { maxResults: 100 };
    if (query) opts.q = query;
    if (labelIds) opts.labelIds = labelIds;
    if (pageToken) opts.pageToken = pageToken;
    var res = Gmail.Users.Messages.list('me', opts);
    (res.messages || []).forEach(function (m) {
      ids.push(m.id);
    });
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < MAX_IDS_PER_QUERY);
  return ids;
}

function uniqueIds_(lists) {
  var seen = {};
  var out = [];
  lists.forEach(function (list) {
    list.forEach(function (id) {
      if (!seen[id]) {
        seen[id] = true;
        out.push(id);
      }
    });
  });
  return out;
}

/** Messages that were already looked at and skipped (e.g. no attachment) in the last few hours. */
function dropCachedSkips_(ids) {
  if (!ids.length) return ids;
  var cache = CacheService.getScriptCache();
  var hits = {};
  for (var i = 0; i < ids.length; i += 100) {
    var keys = ids.slice(i, i + 100).map(function (id) {
      return 'skip:' + id;
    });
    var found = cache.getAll(keys) || {};
    Object.keys(found).forEach(function (k) {
      hits[k] = true;
    });
  }
  return ids.filter(function (id) {
    return !hits['skip:' + id];
  });
}

function cacheSkip_(id) {
  CacheService.getScriptCache().put('skip:' + id, '1', SKIP_CACHE_SECONDS);
}

function messageInfo_(msg, isManual, tz) {
  var payload = msg.payload || {};
  var headers = headerMap_(payload.headers);
  var ms = Number(msg.internalDate) || Date.now();
  var parts = [];
  var texts = [];
  walkParts_(payload, parts, texts);
  return {
    id: msg.id,
    dateStr: Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd'),
    from: InvoiceLib.parseAddress(headers['from'] || ''),
    replyTo: InvoiceLib.parseAddressList(headers['reply-to'] || '').map(function (a) {
      return a.email;
    }),
    subject: headers['subject'] || '',
    bodyText: texts.join('\n'),
    parts: parts,
    isManual: !!isManual,
  };
}

function walkParts_(part, parts, texts) {
  if (!part) return;
  var body = part.body || {};
  var mime = String(part.mimeType || '').toLowerCase();
  var filename = part.filename || '';
  if ((filename || mime === 'application/pdf') && (body.attachmentId || body.data)) {
    var h = headerMap_(part.headers);
    parts.push({
      filename: filename,
      mimeType: mime,
      size: body.size || 0,
      attachmentId: body.attachmentId || null,
      data: body.attachmentId ? null : body.data,
      isInline: InvoiceLib.isInlinePart(h['content-disposition'], h['content-id']),
    });
  } else if (/^text\/(plain|html)/.test(mime) && body.data) {
    var used = texts.reduce(function (n, t) {
      return n + t.length;
    }, 0);
    if (used < MAX_BODY_CHARS) texts.push(bytesToText_(decodeBytes_(body.data)).slice(0, MAX_BODY_CHARS - used));
  }
  (part.parts || []).forEach(function (p) {
    walkParts_(p, parts, texts);
  });
}

function headerMap_(headers) {
  var map = {};
  (headers || []).forEach(function (h) {
    var key = String(h.name || '').toLowerCase();
    if (!(key in map)) map[key] = h.value;
  });
  return map;
}

function attachmentBytes_(messageId, part) {
  if (part.attachmentId) {
    var att = Gmail.Users.Messages.Attachments.get('me', messageId, part.attachmentId);
    return decodeBytes_(att.data);
  }
  return decodeBytes_(part.data);
}

/** The Gmail advanced service may return binary fields as base64url strings or as byte arrays. */
function decodeBytes_(data) {
  if (data == null) return [];
  if (typeof data === 'string') return Utilities.base64Decode(InvoiceLib.normalizeBase64(data));
  return data;
}

function bytesToText_(bytes) {
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function addLabel_(messageId, labelId) {
  Gmail.Users.Messages.modify({ addLabelIds: [labelId] }, 'me', messageId);
}

/** Finds (and when `create`, creates) the three labels. -> {ids: {processed, manual, linkOnly}, created: [names]} */
function ensureLabels_(create) {
  var wanted = { processed: CONFIG.LABELS.PROCESSED, manual: CONFIG.LABELS.MANUAL, linkOnly: CONFIG.LABELS.LINK_ONLY };
  var existing = {};
  (Gmail.Users.Labels.list('me').labels || []).forEach(function (l) {
    existing[String(l.name).toLowerCase()] = l.id;
  });
  var ids = {};
  var created = [];
  Object.keys(wanted).forEach(function (key) {
    var name = wanted[key].trim();
    var id = existing[name.toLowerCase()] || null;
    if (!id && create) {
      id = Gmail.Users.Labels.create({ name: name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }, 'me').id;
      created.push(name);
    }
    ids[key] = id;
  });
  return { ids: ids, created: created };
}

function ownerEmail_() {
  var email = '';
  try {
    email = Session.getEffectiveUser().getEmail();
  } catch (e) {
    // fall through to the Gmail profile
  }
  return String(email || Gmail.Users.getProfile('me').emailAddress).toLowerCase();
}

/** The owner's address, CONFIG.MY_ADDRESSES, and Gmail "send mail as" aliases. */
function myAddresses_(owner) {
  var list = [owner].concat(CONFIG.MY_ADDRESSES);
  try {
    (Gmail.Users.Settings.SendAs.list('me').sendAs || []).forEach(function (s) {
      list.push(s.sendAsEmail);
    });
  } catch (e) {
    // Aliases are a convenience; the owner's address is enough.
  }
  return uniqueIds_([
    list
      .map(function (s) {
        return String(s || '').trim().toLowerCase();
      })
      .filter(Boolean),
  ]);
}

function fromLabel_(from) {
  if (!from) return '';
  return from.name ? from.name + ' <' + from.email + '>' : from.email || '';
}

// ====================================================================== Drive

function rootFolderId_(state, create) {
  if (state.rootFolderId) {
    try {
      var f = Drive.Files.get(state.rootFolderId, { fields: 'id,trashed' });
      if (f && !f.trashed) return f.id;
    } catch (e) {
      // deleted or no longer accessible: look it up again below
    }
  }
  var id = findChildFolder_('root', CONFIG.FOLDERS.ROOT);
  if (!id && create) id = Drive.Files.create({ name: CONFIG.FOLDERS.ROOT, mimeType: FOLDER_MIME, parents: ['root'] }).id;
  state.rootFolderId = id || null;
  return id || null;
}

function findChildFolder_(parentId, name) {
  var q =
    "'" + InvoiceLib.driveQueryEscape(parentId) + "' in parents and name = '" + InvoiceLib.driveQueryEscape(name) +
    "' and mimeType = '" + FOLDER_MIME + "' and trashed = false";
  var res = Drive.Files.list({ q: q, fields: 'files(id)', pageSize: 10, spaces: 'drive' });
  return res.files && res.files.length ? res.files[0].id : null;
}

function childFolder_(parentId, name, create) {
  var id = findChildFolder_(parentId, name);
  if (id || !create) return id;
  return Drive.Files.create({ name: name, mimeType: FOLDER_MIME, parents: [parentId] }).id;
}

function categoryName_(category) {
  return category === 'outgoing' ? CONFIG.FOLDERS.OUTGOING : CONFIG.FOLDERS.INCOMING;
}

/**
 * ROOT/month/incoming-or-outgoing[/document type] -> {id, path}.
 * In a dry run nothing is created, so id may be null.
 */
function targetFolder_(ctx, month, category, docType) {
  var names = [month, categoryName_(category)];
  if (docType) names.push(CONFIG.DOC_TYPE_FOLDERS[docType]);
  var path = [CONFIG.FOLDERS.ROOT].concat(names).join('/');
  if (ctx.folders[path]) return ctx.folders[path];
  var create = !ctx.dryRun;
  var id = ctx.rootId;
  var sub = CONFIG.FOLDERS.ROOT;
  for (var i = 0; i < names.length && id; i++) {
    sub += '/' + names[i];
    if (!(sub in ctx.folderIds)) ctx.folderIds[sub] = childFolder_(id, names[i], create);
    id = ctx.folderIds[sub];
  }
  ctx.folders[path] = { id: id || null, path: path };
  return ctx.folders[path];
}

/** Names and MD5s of the files already in a folder, cached for the run. */
function folderFiles_(ctx, folder) {
  if (ctx.files[folder.path]) return ctx.files[folder.path];
  var out = { names: [], md5: {} };
  if (folder.id) {
    listFiles_(folder.id).forEach(function (f) {
      out.names.push(f.name);
      if (f.md5Checksum) out.md5[f.md5Checksum] = f.name;
    });
  }
  ctx.files[folder.path] = out;
  return out;
}

function childFolders_(parentId) {
  var res = Drive.Files.list({
    q: "'" + InvoiceLib.driveQueryEscape(parentId) + "' in parents and mimeType = '" + FOLDER_MIME + "' and trashed = false",
    fields: 'files(id, name)',
    pageSize: 1000,
    spaces: 'drive',
  });
  return res.files || [];
}

/** The bytes of a file this script saved in Drive. */
function downloadFile_(fileId) {
  var res = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Drive download HTTP ' + res.getResponseCode());
  return res.getContent();
}

function listFiles_(folderId) {
  var files = [];
  var pageToken = null;
  do {
    var opts = {
      q: "'" + InvoiceLib.driveQueryEscape(folderId) + "' in parents and trashed = false and mimeType != '" + FOLDER_MIME + "'",
      fields: 'nextPageToken, files(id, name, md5Checksum)',
      pageSize: 1000,
      spaces: 'drive',
    };
    if (pageToken) opts.pageToken = pageToken;
    var res = Drive.Files.list(opts);
    files = files.concat(res.files || []);
    pageToken = res.nextPageToken;
  } while (pageToken);
  return files;
}

/**
 * The file's text, read once for both its date and its document type. -> {text, error}
 * Reading is a bonus: a failure is reported, never thrown, so the invoice is still saved.
 */
function readFile_(bytes, ext) {
  if (!CONFIG.DATE_FROM_FILE && !CONFIG.SPLIT_BY_TYPE) return { text: '', error: null };
  try {
    return { text: fileText_(bytes, ext), error: null };
  } catch (err) {
    return { text: '', error: InvoiceLib.truncate(errorText_(err), 120) };
  }
}

/**
 * The invoice's own date from the file's text; the day the email arrived when it has none.
 * -> {date: 'YYYY-MM-DD', how: 'label' | 'only' | 'none' | 'error' | 'off', error}
 */
function invoiceDate_(read, emailDate) {
  if (!CONFIG.DATE_FROM_FILE) return { date: emailDate, how: 'off' };
  if (read.error) return { date: emailDate, how: 'error', error: read.error };
  return InvoiceLib.findInvoiceDate(read.text, emailDate, MAX_INVOICE_AGE_DAYS) || { date: emailDate, how: 'none' };
}

function dateNote_(T, dated) {
  if (dated.how === 'label' || dated.how === 'only') return T.log.dateFromFile(InvoiceLib.displayDate(dated.date));
  if (dated.how === 'none') return T.log.dateNotFound;
  if (dated.how === 'error') return T.log.dateError(dated.error);
  return '';
}

/**
 * The text of a PDF or image, read by Drive's text recognition (OCR): the file is uploaded
 * as a temporary Google Doc, exported as plain text, and the Doc is deleted right away.
 */
function fileText_(bytes, ext) {
  var mime = InvoiceLib.mimeForExt(ext);
  var tmp = Drive.Files.create({ name: TEMP_DOC_NAME, mimeType: DOC_MIME }, Utilities.newBlob(bytes, mime, 'invoice.' + ext), { fields: 'id' });
  try {
    var res = UrlFetchApp.fetch(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(tmp.id) + '/export?mimeType=text%2Fplain',
      { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) throw new Error('Drive export HTTP ' + res.getResponseCode());
    return res.getContentText('UTF-8');
  } finally {
    try {
      Drive.Files.remove(tmp.id);
    } catch (e) {
      console.error(texts_().log.tempNotDeleted(tmp.id));
    }
  }
}

// ==================================================================== summary

function summaryData_(ctx, month) {
  var monthId = ctx.rootId ? findChildFolder_(ctx.rootId, month) : null;
  // Files per document type folder, plus any directly in incoming/outgoing (saved with SPLIT_BY_TYPE off).
  var totals = { incoming: 0, outgoing: 0 };
  var byType = {};
  InvoiceLib.DOC_TYPES.forEach(function (type) {
    byType[type] = { incoming: 0, outgoing: 0 };
  });
  ['incoming', 'outgoing'].forEach(function (category) {
    var catId = monthId ? findChildFolder_(monthId, categoryName_(category)) : null;
    if (!catId) return;
    var loose = listFiles_(catId).length;
    byType.other[category] += loose;
    totals[category] += loose;
    InvoiceLib.DOC_TYPES.forEach(function (type) {
      var id = findChildFolder_(catId, CONFIG.DOC_TYPE_FOLDERS[type]);
      var n = id ? listFiles_(id).length : 0;
      byType[type][category] += n;
      totals[category] += n;
    });
  });
  var link = function (id) {
    return id && id.indexOf('run:') !== 0 ? InvoiceLib.gmailLink(id, ctx.owner) : '';
  };
  var byDate = function (a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  };
  var entries = monthLog_(ctx, month);
  var folderId = monthId || ctx.rootId;
  return {
    monthKey: month,
    incomingCount: totals.incoming,
    outgoingCount: totals.outgoing,
    byType: CONFIG.SPLIT_BY_TYPE ? byType : null,
    folderUrl: folderId ? InvoiceLib.driveFolderLink(folderId) : '',
    linkOnly: entries
      .filter(function (e) {
        return e.type === 'link';
      })
      .sort(byDate)
      .map(function (e) {
        return { category: e.cat, date: e.date, from: e.from, subject: e.subject, link: link(e.id) };
      }),
    late: entries
      .filter(function (e) {
        return e.type === 'late';
      })
      .sort(byDate)
      .map(function (e) {
        return { date: e.date, month: e.month, category: e.cat, from: e.from, subject: e.subject, link: link(e.id) };
      }),
    noDate: entries
      .filter(function (e) {
        return e.type === 'nodate';
      })
      .sort(byDate)
      .map(function (e) {
        return { date: e.date, category: e.cat, from: e.from, subject: e.subject, link: link(e.id) };
      }),
    errors: entries
      .filter(function (e) {
        return e.type === 'error';
      })
      .sort(byDate)
      .map(function (e) {
        return { date: e.date, from: e.from, subject: e.subject, error: e.error, link: link(e.id) };
      }),
  };
}

// ============================================================ state & logging

function loadState_() {
  var raw = PropertiesService.getScriptProperties().getProperty(STATE_KEY);
  var state = {};
  if (raw) {
    try {
      state = JSON.parse(raw);
    } catch (e) {
      state = {};
    }
  }
  state.retry = state.retry || {};
  return state;
}

function saveState_(state) {
  PropertiesService.getScriptProperties().setProperty(STATE_KEY, JSON.stringify(state));
}

/** Drops retry records older than RETRY_KEEP_DAYS and caps their number. */
function pruneRetries_(state) {
  var cutoff = Date.now() - RETRY_KEEP_DAYS * DAY_MS;
  var ids = Object.keys(state.retry);
  ids.forEach(function (id) {
    if (!state.retry[id].ts || state.retry[id].ts < cutoff) delete state.retry[id];
  });
  ids = Object.keys(state.retry).sort(function (a, b) {
    return state.retry[b].ts - state.retry[a].ts;
  });
  ids.slice(200).forEach(function (id) {
    delete state.retry[id];
  });
}

function logKey_(month, i) {
  return LOG_PREFIX + month + '_' + i;
}

function readLog_(month) {
  var props = PropertiesService.getScriptProperties();
  var out = [];
  for (var i = 0; ; i++) {
    var raw = props.getProperty(logKey_(month, i));
    if (raw == null) break;
    try {
      out = out.concat(JSON.parse(raw));
    } catch (e) {
      // a corrupted chunk shouldn't block the summary
    }
  }
  return out;
}

function writeLog_(month, entries) {
  var props = PropertiesService.getScriptProperties();
  var chunks = InvoiceLib.chunkJsonArray(entries, PROPERTY_CHUNK_BYTES);
  var values = {};
  chunks.forEach(function (c, i) {
    values[logKey_(month, i)] = c;
  });
  if (chunks.length) props.setProperties(values);
  for (var i = chunks.length; props.getProperty(logKey_(month, i)) != null; i++) {
    props.deleteProperty(logKey_(month, i));
  }
}

function monthLog_(ctx, month) {
  if (!ctx.logs[month]) ctx.logs[month] = readLog_(month);
  return ctx.logs[month];
}

/** Adds or replaces (by type + id) an entry in a month's link/error log. */
function addLogEntry_(ctx, month, entry) {
  // Summaries only ever cover last month (late files are filed under the next summary's month),
  // so notes about older months would never be read. Skipping them keeps storage small.
  if (month < InvoiceLib.addMonths(InvoiceLib.monthKey(todayStr_(ctx.tz)), -1)) return;
  var log = monthLog_(ctx, month);
  for (var i = 0; i < log.length; i++) {
    if (log[i].type === entry.type && log[i].id === entry.id) {
      log[i] = entry;
      ctx.dirty[month] = true;
      return;
    }
  }
  if (log.length < MAX_LOG_ENTRIES_PER_MONTH) {
    log.push(entry);
    ctx.dirty[month] = true;
  }
}

function removeLogEntry_(ctx, month, type, id) {
  var log = monthLog_(ctx, month);
  var kept = log.filter(function (e) {
    return !(e.type === type && e.id === id);
  });
  if (kept.length !== log.length) {
    ctx.logs[month] = kept;
    ctx.dirty[month] = true;
  }
}

function flushLogs_(ctx) {
  Object.keys(ctx.dirty).forEach(function (month) {
    writeLog_(month, ctx.logs[month]);
  });
  ctx.dirty = {};
}

function pruneLogs_(currentMonth) {
  var oldest = InvoiceLib.addMonths(currentMonth, -LOG_KEEP_MONTHS);
  var props = PropertiesService.getScriptProperties();
  props.getKeys().forEach(function (key) {
    if (key.indexOf(LOG_PREFIX) !== 0) return;
    var month = key.slice(LOG_PREFIX.length, LOG_PREFIX.length + 7);
    if (month < oldest) props.deleteProperty(key);
  });
}

function recordRunError_(ctx, err) {
  var message = errorText_(err);
  var today = todayStr_(ctx.tz);
  addLogEntry_(ctx, InvoiceLib.monthKey(today), {
    type: 'error',
    id: 'run:' + InvoiceLib.truncate(message, 40),
    date: today,
    from: '',
    subject: ctx.T.runErrorSubject,
    error: InvoiceLib.truncate(message, 300),
  });
  console.error(message);
}

// =================================================================== triggers

function installTriggers_(state) {
  deleteOwnTriggers_();
  ScriptApp.newTrigger('runDaily').timeBased().everyDays(1).atHour(CONFIG.DAILY_HOUR).create();
  ScriptApp.newTrigger('sendMonthlySummary').timeBased().onMonthDay(CONFIG.SUMMARY_DAY).atHour(CONFIG.SUMMARY_HOUR).create();
  state.contTriggerId = null;
}

function deleteOwnTriggers_() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (HANDLERS.indexOf(t.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(t);
      n++;
    }
  });
  return n;
}

/** A one-off trigger that runs runDaily again in a minute, to finish a backlog. */
function scheduleContinuation_(state, ctx) {
  var today = todayStr_(ctx.tz);
  if (state.contDay !== today) {
    state.contDay = today;
    state.contCount = 0;
  }
  if (state.contCount >= MAX_CONTINUATIONS_PER_DAY) {
    console.log(ctx.T.log.continuationLimit);
    return;
  }
  var trigger = ScriptApp.newTrigger('runDaily').timeBased().after(CONTINUATION_DELAY_MS).create();
  state.contTriggerId = trigger.getUniqueId();
  state.contCount++;
  console.log(ctx.T.log.continuation);
}

function deleteContinuationTrigger_(state) {
  if (!state.contTriggerId) return;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getUniqueId() === state.contTriggerId) ScriptApp.deleteTrigger(t);
  });
  state.contTriggerId = null;
}

// ==================================================================== helpers

function texts_() {
  return InvoiceLib.strings(CONFIG.LANGUAGE);
}

function checkEnvironment_() {
  if (typeof InvoiceLib === 'undefined') {
    throw new Error('חסר הקובץ Lib.gs (README.he.md, סעיף 1) / Lib.gs is missing (README.md, Setting it up).');
  }
  var T = texts_();
  var problems = InvoiceLib.validateConfig(CONFIG);
  if (problems.length) throw new Error(T.log.configInvalid + '\n- ' + problems.join('\n- '));
  if (typeof Gmail === 'undefined' || typeof Drive === 'undefined') throw new Error(T.log.servicesMissing);
  var expected = String(CONFIG.EXPECTED_ACCOUNT || '').trim().toLowerCase();
  if (expected) {
    var actual = ownerEmail_();
    if (actual !== expected) throw new Error(T.log.wrongAccount(expected, actual));
  }
}

/** Context without any API calls, so errors during init can still be logged. */
function baseContext_(state, opts) {
  state.retry = state.retry || {};
  return {
    state: state,
    dryRun: !!opts.dryRun,
    deadline: Date.now() + opts.budgetMs,
    tz: Session.getScriptTimeZone(),
    T: texts_(),
    owner: '',
    labelIds: {},
    rootId: null,
    planOptions: null,
    folders: {},
    folderIds: {},
    files: {},
    logs: {},
    dirty: {},
    seen: {},
    current: null,
    stats: { files: 0, incoming: 0, outgoing: 0, duplicates: 0, linkOnly: 0, skipped: 0, already: 0, errors: 0, noDate: 0 },
  };
}

function initContext_(ctx, create) {
  ctx.owner = ownerEmail_();
  ctx.labelIds = ensureLabels_(create).ids;
  ctx.rootId = rootFolderId_(ctx.state, create);
  ctx.planOptions = {
    outgoingSenders: CONFIG.OUTGOING_SENDERS,
    myAddresses: myAddresses_(ctx.owner),
    requireSelfReplyTo: CONFIG.OUTGOING_REQUIRE_SELF_REPLY_TO,
    fileTypes: CONFIG.FILE_TYPES,
    minImageBytes: CONFIG.MIN_IMAGE_KB * 1024,
    keywords: CONFIG.SEARCH_KEYWORDS,
    excludeSubjectKeywords: CONFIG.EXCLUDE_SUBJECT_KEYWORDS,
  };
}

function outOfTime_(ctx) {
  return Date.now() > ctx.deadline;
}

function todayStr_(tz) {
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
}

function monthStartMs_(month, tz) {
  return Utilities.parseDate(month + '-01 00:00:00', tz, 'yyyy-MM-dd HH:mm:ss').getTime();
}

function errorText_(err) {
  return String((err && err.message) || err);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { CONFIG: CONFIG };
