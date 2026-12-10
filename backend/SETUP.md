# Semantic Academy backend: setup (about 10 minutes)

Everything lives in ONE Google account: the account that owns the certificate Form
(https://docs.google.com/forms/d/1732oOMwsMm8cZeIj77Xi4jqjF1fmJswAnyj4a_68waI/edit). Its Gmail sends the sign-in codes.
The script reuses that Form, reopens it for responses and links its answers to the new Sheet.

## 1. Create the Sheet and paste the script
1. Sign in to the Google account that owns the Form above (open the link: you should see the editor, not the closed page). Open https://sheets.new and name it `Semantic Academy`.
2. In the Sheet: **Extensions → Apps Script**. Delete the sample code.
3. Paste the whole of `backend/Code.gs` and click **Save**.

## 2. Run setup once
1. In the function list at the top choose **setup**, click **Run**.
2. Google asks for permission (Sheets, Drive, Forms, send email). Click **Advanced → Go to project → Allow**.
   It says "unverified" because the script is yours; that is expected.
3. Open **Execution log**. Copy the JSON it prints and send it to Claude. It contains:
   - `configJs.formAction` and `configJs.entries` (the certificate Form, for `static/config.js`)
   - `responsesCsvUrl` (for the GitHub secret, after step 3)
   - `formEditUrl` (where the certificate Form lives in your Drive)

## 3. Deploy as a web app
1. **Deploy → New deployment → Select type: Web app**.
2. Description: `academy`. **Execute as: Me**. **Who has access: Anyone**.
3. Click **Deploy** and copy the **Web app URL** (ends in `/exec`). Send it to Claude.

Claude then:
- puts the Web app URL into `static/config.js` as `authUrl` (sign-in turns on),
- puts the Form values into `static/config.js`,
- sets the GitHub secret `RESPONSES_CSV_URL` to `<Web app URL>?action=responses&key=<key from the log>`.

## What you get
- **Users tab**: email, name, first and last seen, sign-ins, lessons studied, questions answered, XP,
  courses enrolled, newsletter yes/no. Sort, filter or export it like any Sheet.
- **Drive → "Semantic Academy progress"**: one JSON file per learner (their synced progress).
- **Form "Semantic Academy certificate claims"** with its responses in this same Sheet.

## Limits worth knowing
- Gmail on a free account sends about 100 emails a day from scripts; a Google Workspace account about 1,500.
  Each sign-in is one email. Signed-in learners stay signed in for 90 days.
- If you edit `Code.gs` later: **Deploy → Manage deployments → Edit → Version: New version → Deploy**
  (the URL stays the same).

## Keep private
Never share the script's Project Settings → Script properties (`SECRET`, `RESPONSES_KEY`).
