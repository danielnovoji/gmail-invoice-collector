# Gmail invoice collector

[עברית](README.he.md)

If you run a small business, you probably know the monthly routine: go through the inbox, find every invoice and receipt from last month, download the PDFs and send them all to the accountant. Then find the two you missed.

This is a Google Apps Script that does that part for you. It runs inside your own Google account, picks up invoices from Gmail every morning, and saves them to Google Drive in a folder for each month. Once a month it emails you (and your accountant, if you want) a short summary with a link to that month's folder.

There's no server and nothing to keep running on your computer. The script lives in your Google account and Google runs it on a schedule.

## What you end up with

```
חשבוניות/
  2026-11/
    נכנסות/
      חשבונית מס/        03.11.2026_עצים-בע״מ_INV-555.pdf
      חשבונית מס קבלה/   10.11.2026_צבעי-השרון_77.pdf
      קבלה/              20.11.2026_עצים-בע״מ_קבלה-901.pdf
    יוצאות/
      חשבונית מס/        02.11.2026_נגריית-כהן_חשבונית-1023.pdf
      חשבונית מס קבלה/   15.11.2026_נגריית-כהן_חשבונית-1031.pdf
```

Inside incoming and outgoing, each kind of document gets its own folder: חשבונית מס (tax invoice), חשבונית מס קבלה (tax invoice and receipt in one), קבלה (receipt) and חשבונית זיכוי (credit note). That makes it hard for the accountant to count a tax invoice and its later receipt twice. Anything that doesn't say what it is, like a plain "Invoice", goes into `אחר` (other).

`נכנסות` is incoming (invoices you received from suppliers) and `יוצאות` is outgoing (invoices you issued). Every file is named by the invoice date (day first, as 30.11.2026, because file names can't contain "/"), the sender and the original file name, so the folder sorts itself. Dates in the summary email are written day first too, as 30/11/2026. Month folders stay year first (2026-11) so they sort in order across years.

The folder and label names are in Hebrew because it was built for an Israeli business. You can rename them in the settings.

## How it works

Once a day it searches Gmail for three kinds of email:

1. **Copies of invoices you issued.** Invoicing services like Morning (Green Invoice) email you a copy of every document you create, so the script looks for mail from those services.
2. **Invoices from suppliers.** Any email with a PDF attached that mentions "חשבונית", "קבלה", "invoice", "receipt" and so on.
3. **Anything you labelled by hand.** If it missed something, put the label `להעביר-לרואה-חשבון` on the email and it will be picked up on the next run.

A few details that took some thought:

**Telling your invoices apart from your suppliers'.** Morning sends every business's documents from the same address, so a supplier who also uses Morning looks exactly like you. The difference is the Reply-To line: on your copies it's your address, on theirs it's theirs. That's how the script decides between incoming and outgoing.

**Putting each invoice in the right month.** An invoice dated November 30 that shows up on December 2 belongs to November. To get that right, the script reads the date printed on the invoice. It uploads the file to Drive as a temporary Google Doc so Google's text recognition can read it, takes the date next to "תאריך" or "Date", and deletes the temporary copy. It ignores due dates, order dates and cheque dates. If it can't find a clear date it doesn't guess: it files the invoice by the day the email arrived and lists it in the monthly summary so you can check it.

**Which kind of document it is.** The script reads the title on the document while it's looking for the date. "חשבונית מס / קבלה" is a tax invoice and receipt, "חשבונית מס" alone is a tax invoice, "קבלה" is a receipt, and "חשבונית זיכוי" is a credit note. The English titles work too. If the file doesn't say, it tries the file name and then the email subject. A bare "invoice" isn't enough to tell, and neither is "חשבונית מס' 77", where מס' just means "number". When one email has several documents, each one is checked on its own.

**Late invoices.** The summary for a month goes out on the 5th of the next month, which gives end-of-month invoices a few days to arrive. If one arrives even later, it still goes into its own month's folder, and the next summary lists it as late so the accountant knows something was added.

**Duplicates.** Suppliers sometimes send the same invoice twice. The script compares file contents, not names, so the same PDF is only saved once.

**Emails with just a link.** Some companies send a link to the invoice instead of attaching it. The script can't download those, so it labels the email `חשבונית-קישור` and lists it in the summary for you to download yourself.

**Running out of time.** Apps Script stops any run after 6 minutes. When there's a backlog, like on the first run when it goes back 60 days, the script stops cleanly and carries on a minute later.

## The monthly summary

On the 5th of each month you get an email about the previous month:

- how many incoming and outgoing documents of each kind were saved, with a link to the folder
- emails that only had a link
- late invoices that were added to earlier months
- invoices where no date was found
- anything that failed

Put your accountant's address in `ACCOUNTANT_EMAIL` and they get a copy. Share the `חשבוניות` folder with them as a viewer and they can open everything themselves.

## Setting it up

Everything is done in the browser. The full step-by-step guide, in Hebrew and with every button named, is in [README.he.md](README.he.md). The short version:

1. Go to [script.google.com](https://script.google.com) signed in to the Google account that receives the invoices, and create a new project. If you're signed in to several Google accounts, use an incognito window. Apps Script has a habit of picking the wrong account.
2. In Project Settings, turn on "Show appsscript.json manifest file in editor".
3. Replace the contents of `appsscript.json` and `Code.gs` with `src/appsscript.json` and `src/Code.js`. Then add a script file called `Lib` and paste in `src/Lib.js`.
4. Edit the `CONFIG` block at the top of `Code.gs`. At the very least, set `EXPECTED_ACCOUNT` to your address. Also check `OUTGOING_SENDERS` against a real copy of one of your invoices: open it in Gmail, choose ⋮ → Show original, and look at the From and Reply-To lines.
5. Run `dryRun()`. It goes over the last 30 days and prints what it would do, without saving or labelling anything. Read through it, especially the invoice dates.
6. When it looks right, run `setup()`. That creates the labels, the Drive folder and the schedule. Run `runDaily()` if you don't want to wait until tomorrow morning.

The first time you run anything, Google warns that the app isn't verified. That's normal for a script you put in your own account: click Advanced, then "Go to ... (unsafe)".

If you'd rather use the command line, there's a `.clasp.json.example` for [clasp](https://github.com/google/clasp). Run `clasp login`, copy the example to `.clasp.json`, put in your script ID, and run `clasp push --force`.

## Settings worth knowing about

All the settings are in `CONFIG` at the top of `Code.js`, each with a comment. These are the ones you're most likely to change:

| Setting | Default | What it does |
|---|---|---|
| `EXPECTED_ACCOUNT` | empty | The Google account the script should run in. If it finds itself in any other account, it stops without touching anything. |
| `ACCOUNTANT_EMAIL` | empty | Who gets a copy of the monthly summary. |
| `OUTGOING_SENDERS` | `@greeninvoice.co.il` | The address your invoicing service sends from. Check it against a real email. |
| `MY_ADDRESSES` | empty | Other addresses of yours that might show up in Reply-To. |
| `SPLIT_BY_TYPE` | `true` | A separate folder for each kind of document. The folder names are in `DOC_TYPE_FOLDERS`. `false` puts everything straight into incoming / outgoing. |
| `DATE_FROM_FILE` | `true` | File by the date on the invoice. `false` files by the day the email arrived. |
| `SUMMARY_DAY` | `5` | The day of the month the summary goes out. |
| `SEARCH_KEYWORDS` | Hebrew and English words for invoice and receipt | What counts as a supplier invoice. |
| `LANGUAGE` | `he` | Set to `en` for an English summary email. |

If you change the schedule settings, run `setup()` again.

## Permissions, and why it needs them

| Permission | Why |
|---|---|
| Read and change Gmail (`gmail.modify`) | To search, download attachments and add labels. It can't permanently delete mail. |
| Files it created in Drive (`drive.file`) | To create the folder and save files. It can't see anything else in your Drive. |
| Send email as you (`script.send_mail`) | For the monthly summary. |
| Manage its own triggers (`script.scriptapp`) | For the daily and monthly schedule. |
| Your email address (`userinfo.email`) | To know where to send the summary. |
| Connect to an external service (`script.external_request`) | To get the text of the temporary copy back from Google Drive, so it can read the invoice date. It only talks to Google. |

Because it can only see files it created itself, anything you upload to the folder by hand isn't counted in the summary (the files are still there for the accountant). For the same reason, if you reinstall it in a new project it can't find the old folder and makes a new one, so rename the old one first.

## Good to know

- It's built around Israeli invoicing (Morning, Hebrew keywords, Hebrew folder names), but nothing ties it to Israel. Change the keywords, the sender and the folder names and it works anywhere.
- If Morning sends your copies from your own Gmail address, the script won't see them, because it skips mail you sent yourself. Set Morning to send from its own address instead.
- On a Google Workspace account, the admin may need to allow internal Apps Script projects. The Hebrew guide includes a message you can send them.
- The first run only reads the last 60 days of email (`FIRST_RUN_DAYS`). If a few older month folders show up anyway, that's because a recent email had an older invoice in it, and the invoice went to its own month. It's worth opening those files to check the date.
- To collect older emails too, say from the start of the year, set `COLLECT_FROM: '01/01/2026'` (day/month/year) and run `collectFromDate()` once. It works for a few minutes, then carries on by itself every minute until it reaches today, and emails you when it's done. A free Gmail account gets about 90 minutes of automatic runs a day, so a big mailbox can take a couple of days. Emails it already collected are skipped, and old invoices found this way don't show up as "late" in the summary.
- Files saved by an earlier version may sit directly in incoming/outgoing, or have year-first names (2026-11-30_...). Run `tidyOldFiles()` once: it moves them into the right type folders and renames them day first. If there are a lot, it stops at the time limit, so run it again until the log says it's done.
- To stop it, run `uninstall()`. Your files and labels stay where they are.

## For developers

```
src/Code.js          settings, the functions you run, and everything that talks to Gmail and Drive
src/Lib.js           plain logic with no Google calls: classification, dates, file names, the summary email
src/appsscript.json  permissions, advanced services and time zone
test/                unit tests for Lib.js, plus end-to-end tests against an in-memory fake of Gmail and Drive
```

The tests need Node 18 or newer and nothing else:

```bash
npm test
```

They run against fakes, not a real account, so `dryRun()` in your own account is still the real check.
