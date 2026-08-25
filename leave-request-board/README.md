# Leave Request Board

A leave-request web app for the Internal Medicine Department's Jan–Jun 2027 roster: consultants submit leave requests and see their own; the roster admin sees everyone's behind a passcode.

Submissions are stored in a [Firebase](https://firebase.google.com) (Firestore) database, so this works as a real shared tool once you host it — everyone who opens the page sees the same live data. It's plain HTML/CSS/JS, no build step, and deploys for free on GitHub Pages.

**You need to create a free Firebase project and paste six config values into this code before it will save or share anything.** Takes about 5 minutes — see below.

## Setup (do this first)

### 1. Create a Firebase project

1. Go to [console.firebase.google.com](https://console.firebase.google.com) and sign in with any Google account.
2. Click **Add project**, give it a name (e.g. "im-leave-board"), and click through the setup screens (you can decline Google Analytics — not needed here).

### 2. Create a Firestore database

1. In the project, open **Build → Firestore Database** in the left sidebar.
2. Click **Create database**.
3. Choose a location close to your department (this can't be changed later, but it doesn't matter much for 15 people).
4. Start in **production mode** (the security rules below replace the defaults either way).

### 3. Register a web app and get your config

1. In **Project settings** (the ⚙️ gear icon, top left), scroll to **Your apps**.
2. Click the **`</>`** (web) icon to add a web app. Give it any nickname. You don't need Firebase Hosting for this — skip that checkbox.
3. It'll show you a `firebaseConfig` object with six values: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.
4. Open `js/firebase-config.js` in this repo and paste your six values in, replacing the `"YOUR_..."` placeholders. Example:

   ```js
   export const firebaseConfig = {
     apiKey: "AIzaSyD-abc123...",
     authDomain: "im-leave-board.firebaseapp.com",
     projectId: "im-leave-board",
     storageBucket: "im-leave-board.appspot.com",
     messagingSenderId: "823456789012",
     appId: "1:823456789012:web:a1b2c3d4e5f6"
   };
   ```

### 4. Set the Firestore security rules

By default, a fresh Firestore database in production mode blocks all reads and writes — nobody could submit or see anything. This repo includes the rules it needs in `firestore.rules`.

1. In the Firebase Console, open **Build → Firestore Database → Rules** tab.
2. Delete what's there and paste in the contents of `firestore.rules` from this repo.
3. Click **Publish**.

These rules let anyone read all requests and create a well-formed one (no login system — see the security note below), but reject anything that doesn't look like a real leave request (wrong fields, dates not in `YYYY-MM-DD` format, an unrecognized leave type, and so on).

That's it — the app is now backed by a real database. Everything below (running locally, deploying) works the same as any static site.

## Running it locally

```bash
cd leave-request-board
python3 -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly in a browser. (`js/app.js` is loaded as an ES module, which some browsers restrict over `file://` — if the page looks broken with nothing populating, use the local server above instead.)

## Deploying to GitHub Pages

1. Push this repo to GitHub (see below).
2. Repo → **Settings** → **Pages**.
3. Source: **Deploy from a branch**, branch: `main`, folder: `/ (root)`.
4. Save. GitHub gives you a URL like `https://<username>.github.io/<repo>/` within a minute or two.
5. Send that URL to your consultants.

## Pushing this to GitHub

If you haven't already:

```bash
cd leave-request-board
git remote add origin https://github.com/<your-username>/<repo-name>.git
git branch -M main
git push -u origin main
```

(Replace the URL with a repo you've created on GitHub first — either via the GitHub website's "New repository" button, or `gh repo create <repo-name> --public --source=. --push` if you have the `gh` CLI installed.)

After the Firebase changes in this version, if you already have this repo pushed from an earlier version, just commit and push the new files:

```bash
git add .
git commit -m "Wire up Firebase backend"
git push
```

## Project structure

```
leave-request-board/
├── index.html            page structure/content
├── css/
│   └── styles.css        all styling (light + dark mode via prefers-color-scheme)
├── js/
│   ├── firebase-config.js  your Firebase project's config — edit this (step 3 above)
│   └── app.js               all behavior: form validation, rendering, admin gate,
│                             and the Firestore read/write/realtime-sync code
├── firestore.rules       paste into the Firebase Console's Rules tab (step 4 above)
└── README.md
```

## Features

- **Name & leave type selects** — 15 hardcoded consultant codes (`RG, FA, NK, YL, YXJ, AWC, YML, GSC, VTAK, SCB, LYY, DO, TSW, TYH, PEP` — edit the `NAMES` array in `js/app.js` to change), leave types `Annual Leave / Medical Leave / Conference / Other`.
- **dd/mm/yyyy date inputs** with auto-formatting-as-you-type and validation (rejects malformed and out-of-calendar dates like 31/02/2027), bounded to 01/01/2027–30/06/2027 (`MIN_ISO`/`MAX_ISO` in `js/app.js`).
- **Live shared data** — every visitor's submissions land in the same Firestore database and every open tab updates in real time (no refresh needed).
- **"My requests"** — each visitor sees only the requests filed under whichever name they've selected (not real per-person auth — see the in-page footnote).
- **Admin dashboard** — passcode-gated ("Admin access" link) view of every request and a days-requested-per-person summary. The passcode is checked via a SHA-256 hash (`ADMIN_HASH` in `js/app.js`) rather than stored in plaintext.
- **Copy data / Download CSV** — in the admin view, either copies every request as a tab-separated table to your clipboard (paste into Excel, Google Sheets, or back to Claude in chat), or downloads it as an actual `.csv` file. Both are only reachable behind the admin passcode.
- **Cancel** — remove any request visible in the current view.

## A note on security

There's no login system here — consultants just pick their name from a dropdown, and the Firestore rules allow anyone to submit a well-formed request or delete any request. The admin passcode is a **soft deterrent, not real security**: the page and its logic are visible to anyone who opens dev tools, and the rules that gate writes are public by nature (Firestore rules are enforced server-side, but their *contents* — like anyone's — are readable). This is appropriate for a small trusted department roster where the goal is a tidy shared view, not protecting sensitive data from a motivated bad actor. If you outgrow that assumption, the next step would be adding Firebase Authentication (e.g. a shared department login, or individual Google sign-in) and rewriting `firestore.rules` to check `request.auth` — a more involved change than this version makes.

## Editing the roster / passcode

- Consultant list: `NAMES` array, top of `js/app.js`.
- Leave types: the `<option>` list in `index.html` under `#f-type`, and the `TYPE_BADGE` map (plus the allowed list in `firestore.rules`) if you add/rename a type.
- Admin passcode: replace `ADMIN_HASH` in `js/app.js` with the SHA-256 hex digest of your new passcode. In a browser console or Node: `await crypto.subtle.digest('SHA-256', new TextEncoder().encode('yourpasscode'))` (then convert the ArrayBuffer to hex), or `echo -n 'yourpasscode' | shasum -a 256` in a terminal.
- Date range: `MIN_ISO` / `MAX_ISO` in `js/app.js`.

## Troubleshooting

- **"Setup needed" banner never goes away** — `js/firebase-config.js` still has placeholder `"YOUR_..."` values, or a typo. Double-check against the Firebase Console.
- **"Couldn't load the Firebase SDK" / not connected** — usually a network problem (offline, or something blocking `gstatic.com`, which is where the Firebase SDK loads from). Try a different network or check for an aggressive ad-blocker/firewall.
- **Requests submit but "Couldn't connect" or a `permission-denied` error appears** — the Firestore rules haven't been published, or don't match `firestore.rules` in this repo. Recheck step 4 above.

## History

This board went through several iterations before landing here — a live Claude-hosted dashboard, a static email-based form, a multi-request static form, then an exported standalone repo without a real backend — before this version wired it up to Firestore so it works as a genuine shared tool once deployed. See the project's Claude conversation history for the full reasoning behind each pivot if useful context ever matters.
