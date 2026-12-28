# User guide

[Deutsch](anleitung.md)

For everyone who is a volunteer legal guardian (ehrenamtliche Betreuerin, ehrenamtlicher Betreuer) in Germany. Words in bold appear exactly like that in the app. You can try everything here in the [demo](https://openbetreuung.saas-killer.com/app/anmelden) first. Do not enter real data there. Files cannot be uploaded in the demo. How to install OpenBetreuung on a server is described in [operations.md](operations.md) (in German).

The app speaks German and English. The papers for the court are always in German, because the court reads German.

OpenBetreuung sorts your details and reminds you of deadlines. It gives no advice on the single case. The guardianship court (Betreuungsgericht), the authority (Betreuungsbehörde) and the associations (Betreuungsvereine) advise you free of charge.

## 1. Setting up

Have the court order and the bank statements from the start of the guardianship at hand.

1. Open **Guardianships** and choose **Add a guardianship**. There are seven questions, one per page. Your answers are saved. You can stop and go on later with **Continue the setup**.
2. Then **This is what you owe the court** lists the papers that are due according to your answers. If the court has written something else, the court's letter counts.
3. Enter every account, savings books and the **Cash box** too. Take the **Balance on the first day** from the bank statement. If you have been a guardian for a while, choose **I have been a guardian for a while and am moving here**. The books can then begin later.
4. Under **Assets** you enter what there is besides accounts and cash: insurance, a house, debts. The regular income and expenses are there too.
5. On the **Overview** a link leads to **Details of the guardianship**. Under **Reminders by e-mail** you decide there how many days before a deadline a mail reminds you. The mails name neither the person nor the file number.

Set up a second factor under **Settings → Security**. It is not mandatory but strongly recommended, and easiest with **Add passkey**. Without one you confirm important actions with your password. If you use an authenticator app, keep the recovery codes away from your phone.

## 2. Every month

1. Download the transactions in your online banking as CSV, XLSX, ODS or CAMT.053. Open **Bookings**, choose the account and then **Import a bank file**.
2. You see a preview first. If a line may already be there, the app asks **Is this the same booking?** Nothing is entered until you say so. If you made a mistake, undo the import with **Take back**.
3. If the file has no balance, the app asks **What does the bank statement say?** Copy the amount from the statement of the bank.
4. Look at the balance. Two strokes and **matches the bank** mean: the account adds up. One stroke means: only calculated. If an amount is open, the app names it and likely causes.
5. File the statement of the bank as a PDF: **Receipts**, then **Bank statements**, then **Upload a statement**. The app does not read bookings from the PDF, it keeps it as evidence. Missing days are shown there.
6. Photograph receipts with **Take a photo** or upload them with **Choose a file**, and link them to the booking. If there is no receipt, choose **There is no receipt** and give the reason.
7. Enter cash with **Enter booking**. A withdrawal is a **Transfer** from the current account to the cash box. Now and then use **Count the cash** to record how much is really there. When you hand money over, print the **Receipt to sign (PDF, German)** from the booking.
8. Under **Contacts** you note each visit and call with **Enter a contact**. The day and a short sentence are enough. This becomes the list in the yearly report.

## 3. Once a year

1. Open **Papers** and choose **Begin** at the paper that is due. Depending on your details these are the **Yearly report (Jahresbericht)** and the **Yearly account (Rechnungslegung)** or the **Overview of assets (Vermögensübersicht)**.
2. **What is still missing** names every open point with a link to it. As long as one cent is missing, a yearly account cannot be finished.
3. In the yearly report, **Insert the summary of my contacts** puts your notes into the text. Go through the report with the person under guardianship.
4. **Finish the paper** creates the PDF. Print it, add place and date, sign it.
5. **Make the folder** puts the paper, the numbered receipts, the bank's statements and a table of the bookings into one file. **What goes into the envelope** shows what to enclose for the court.
6. Hand everything in yourself. Then choose **Record as handed in**. The app sends nothing to the court.
7. If the court has questions, choose **Begin a correction**. This becomes version 2, and the version you handed in stays unchanged.

All dates are under **Deadlines**, each with its source. If the court has set a date, enter it there. It takes precedence over the app's suggestion. **Add to your calendar** takes the deadlines into your calendar.

## 4. When the guardianship ends

Under **Details of the guardianship** choose **Enter the end** and give the day and the reason. The app shows the closing papers that are then due. Once they are handed in or marked as not needed, choose **Close the guardianship**. After that it can only be read.

## 5. Taking your data along or deleting it

Under **Details of the guardianship → Export or delete the data**, **Create the export** gives you a ZIP file with all papers in every version, all receipts, statements and bookings. There you can also delete a closed guardianship for good. Download the export first.

An admin downloads the data of the whole organisation under **Settings → Full export**.

## 6. Working as two, or with an AI assistant

Under **Settings → Accounts** you invite a second person with **Create account**. Their role decides what they may do.

An AI assistant cannot reach any guardianship until an admin switches access on under **Details of the guardianship → Access for AI agents**. It then proposes, and you confirm. What it reads goes to its provider. More: [agents.md](agents.md#english)

## 7. When the app says no

| Message | What it means | What to do |
|---|---|---|
| "This is not a file of bank transactions." | The file is a PDF, for example. | Download the transactions from the bank as CSV, XLSX, ODS or CAMT.053. |
| "This spreadsheet cannot be opened." | It has a password or the old XLS format. | Save it without a password as XLSX or ODS. |
| "The spreadsheet is too large." | More than 20,000 rows, 200 columns or 10 MB unpacked. | Choose a shorter period at the bank. |
| "The file is too large." | A bank file may have at most 10 MB. | Choose a shorter period at the bank. |
| "The file does not add up." | Opening balance and bookings do not give the closing balance in the file. | Download the file again. |
| "This file belongs to another account." | The IBAN does not match. | Choose the right account. |
| "The file holds several accounts." | The app reads one account per file. | Download the transactions for each account separately. |
| "We cannot read this file." | Receipts can be PDF, JPEG, PNG and WebP, at most 20 MB. | Save the picture in one of these formats. |
| "A bank statement must be a PDF file." | This is about the evidence under **Receipts**. | Take the bank's PDF, or scan the statement as a PDF. |
| "There was not that much money in the cash box." | Usually the withdrawal before it is missing. | Enter the withdrawal first. |
| "This period is closed." | The booking is part of a finished paper. | Begin a correction of the paper. |
| "This is locked in the demo." | Uploads and accounts are off in the demo. | You need your own installation for this. |

After five wrong passwords, sign-in is locked briefly: one minute at first, then twice as long each time, one hour at most.

If the app does not know your bank, it asks column by column. So far only Tomorrow as XLSX has been tested with a real export. For every other bank, compare number, amounts and balance with the statement.

## 8. The words of the app

| Word | Meaning | German in the app and on paper |
|---|---|---|
| **Booking** | Income or an expense on an account | Buchung |
| **Transfer** | Money between two accounts of the person. It stands on both. | Umbuchung |
| **Balance** | How much is in the account or the cash box on a day | Bestand |
| **Cash box** | Cash you handle for the person | Barkasse |
| **Receipt** | A till receipt, invoice or contract for a booking | Beleg |
| **Bank statement** | The bank's own statement, as a PDF | Kontoauszug |
| Cut-off day | The day on which an accounting year ends | Stichtag |
| **List of assets (Vermögensverzeichnis)** | Everything there was on the first day | Vermögensverzeichnis |
| **Yearly report (Jahresbericht)** | Once a year: how the person is | Jahresbericht |
| **Yearly account (Rechnungslegung)** | Once a year: all income and expenses | Rechnungslegung |
| **Overview of assets (Vermögensübersicht)** | The balances on the cut-off day, without single bookings | Vermögensübersicht |
| Exempt | You do not have to hand in a yearly account | befreit |

## 9. What OpenBetreuung does not do

- It hands nothing in at the court and has no link to court mailboxes.
- It has no connection to your bank and makes no payments.
- It does not bill fees for professional guardians.
- It does not replace receipts: the app's list is no evidence, the bank's statements always belong with it.
- It gives no advice and does not decide whether the court accepts a paper.

## Something is missing or unclear?

Write an [issue](https://github.com/krautdawg/openbetreuung/issues/new/choose), please without real names and figures.
