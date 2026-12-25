# Prefill privacy

Prefill keeps your details on your own devices and in your own Apple and Google accounts. It has no server and sends nothing to its developer.

- **What it stores:** the emails, phone numbers, addresses, links, resumes and answers you save, the job applications you send through it, and which ones you used where. They live in Prefill's own storage on your iPhone and Mac, and in your private iCloud database (CloudKit), which only your Apple Account can read.
- **Contacts:** if you allow it, Prefill reads your contact card and any card an older version of Prefill made. It never changes your contacts.
- **Google Sheets:** if you choose Connect Google Sheets on the Mac, Prefill asks Google for access only to files it creates (the `drive.file` scope). It creates one "Job Applications" sheet and adds a row for each application you send: date, company, role, type, status, the page you applied on and the email you used. It can't read your other files. Its Google sign-in stays in your Mac's Keychain. Disconnect ends it, and the sheet stays in your Drive. If you paste your sheet's web app link (Google Apps Script) instead, Prefill sends the same rows to that script.
- **The keyboard and browser extension:** they get your details only from the Prefill app on the same device, and have no network code. The extension types a value into a page only when you fill it.
- **Deleting:** "Delete all Prefill data" on iPhone, or "Delete all data" on Mac, removes everything Prefill stored on that device, and in iCloud if you're signed in. This can't be undone. Your other devices keep their copy until you delete there too, and they stop syncing and ask you before putting it back in iCloud. Rows already in your Google Sheet and your contacts are left as they are.

Questions: tyadgirkar@gmail.com
