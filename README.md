# Permajournal for Android

A fast, offline-first daily journal. Entries live in a local database on the
phone and are backed up to a GitHub repository shaped like
[Journal](https://github.com/ClaysonIO/journal): one Markdown file per day at
`entries/YYYY-MM-DD.md` (the folder can be changed with `rootFolderName` in
`permajournal.config.json`).

Built with Capacitor 8, React and IndexedDB. No backend server is required.

## What it does

- **Opens on today.** Cold starts always land on the current day. Coming back
  after midnight or after 30 minutes away also lands on today.
- **Month bar.** A segment for each day of the month, filled for days you
  wrote, with the count ("17 / 27 days"). Tap a segment to open that day.
- **Offline first.** Every keystroke is saved to IndexedDB within 300 ms,
  whether or not you have a connection.
- **Backs up to GitHub as soon as it can.** It syncs 2.5 s after you stop
  typing, when the app resumes or goes to the background, when the network
  comes back, and every minute while the app is open. Failures retry with
  backoff.
- **Resolves conflicts automatically.** See [Sync](#sync).
- **Years.** One page with a GitHub-style grid for every year since your
  first entry (newest at the top), shaded by how much you wrote. Tap a day to preview it, then tap
  again (or press Open) to go to it.
- **Photos.** The photo button under each day's text opens that day's photos
  in a masonry grid. Tap one to see it full-screen: pinch or double-tap to
  zoom, drag to pan, swipe to move between photos. Photos are added from the
  device's picker.
- **Search.** The search button opens a page that finds entries by meaning
  as well as by exact words ("a walk by the sea" finds the day you wrote
  about the shore). It runs entirely on the phone. See [Search](#search).
- **Reminders.** A daily notification to write, at 8 pm unless you change
  it. Settings lets you move it, switch it off, or add more. See
  [Reminders](#reminders).
- **History.** The History page lists every entry in the database, newest
  first and grouped by month, with totals, your streak, and a quick text filter.

## Sign-in

It uses GitHub's **OAuth device flow**, so it needs a client ID but no client
secret and no server:

1. Create an OAuth App at <https://github.com/settings/developers> (any
   homepage and callback URL will do) and tick **Enable Device Flow**.
2. Copy `.env.example` to `.env.local` and set `VITE_GITHUB_CLIENT_ID`.
   For CI builds, set the repository variable `PERMAJOURNAL_OAUTH_CLIENT_ID`.

In the app, tap **Sign in with GitHub**. The code is copied to your clipboard
and GitHub opens so you can approve it. You can also sign in with a personal
access token that has read/write access to repository contents.

Once you're signed in, pick a repository. Journal-shaped repos (ones with
`permajournal.config.json` or an `entries/` folder) are listed first. If you
pick any other repository, the app offers to set it up.

## Sync

Sync does not use a git client. It talks to the GitHub API directly:

1. **Pull.** A GraphQL query reads the branch head. If the head moved, one
   more query lists the entries folder with each file's blob sha. Only files
   whose sha changed are downloaded, 100 per request. The first sync of about
   1,700 entries takes a couple of seconds.
2. **Merge.** Each local entry keeps the remote version it was based on. When
   both sides changed, the app does a three-way merge:
   - line by line first;
   - then word by word for edits to the same paragraph;
   - and if the edits still overlap, it keeps both versions.

   Text is never dropped. A day started separately on two devices is merged
   around the lines both versions share.
3. **Push.** All pending entries go up as one commit through the Git Data API
   (tree, then commit, then a fast-forward ref update). If another device
   pushed in the meantime, the ref update is rejected and the app pulls,
   merges and tries again.

Clearing a day's text deletes its file on the next sync.

## Photos and Git LFS

Photos use the same layout as the web app,
`entries/assets/YYYY-MM-DD/<first 8 of sha256>.jpg`, stored with
**Git LFS**:

- **Adding a photo.** The image is rotated according to its EXIF
  orientation, scaled so its longest edge is at most 2560 px, and re-encoded
  as JPEG. It's then saved to IndexedDB, so it shows up straight away and
  works offline.
- **Syncing.** The bytes go to LFS through the
  [batch API](https://github.com/git-lfs/git-lfs/blob/main/docs/api/batch.md)
  (batch, then PUT, then verify). The ~130-byte pointer file goes into the
  same commit as that sync's text changes. If `.gitattributes` has no
  `*.jpg filter=lfs` rule, it's added in that commit too.
- **Viewing.** Photos added on another device appear as soon as their
  pointers sync. The image itself is downloaded from LFS the first time you
  open it, then cached on the device.
- **Why native HTTP.** `github.com/<repo>.git/info/lfs/...` and the LFS
  storage host don't send CORS headers, so a WebView can't call them.
  `src/lib/http.ts` sends those requests through Capacitor's native HTTP
  instead. No server is needed.

On GitHub, LFS is on by default for every repository. The `repo` OAuth scope,
or a fine-grained token with *Contents: read and write*, covers LFS too. LFS
storage and bandwidth count against the account's Git LFS quota. Deleting a
photo removes the pointer, but the LFS object stays in storage until it's
purged on GitHub. Git history keeps
the old version.

## Search

Search is semantic (vector) search plus keyword matching, and nothing leaves
the device:

- **Model.** [gte-small](https://huggingface.co/thenlper/gte-small) (MIT,
  8-bit quantized, 34 MB, English) runs on ONNX Runtime's WebAssembly
  backend. Both ship inside the APK, which grows by about 50 MB.
  `scripts/search-assets.mjs` downloads the model at build time, pinned to a
  revision and checked against a SHA-256; it is not committed.
- **Index.** Each entry is split into paragraph-sized passages, and each
  passage gets a 384-dimension vector stored as int8. The index lives in its
  own IndexedDB database (`permajournal-search:<repo>`), separate from the
  journal, and can always be rebuilt from it.
- **In the background.** All of it runs in a Web Worker that starts three
  seconds after the journal is on screen. The worker reads entries from
  IndexedDB itself, so the UI thread does no work for indexing, and the model
  is only loaded when there is something to embed or a search to answer. The
  first index of a large journal takes a few minutes; after that only
  passages whose text changed are re-embedded, a few seconds after you stop
  typing. Keyword matches work while vectors are still being built, and a
  search always goes ahead of indexing.
- **Ranking.** A passage is a result if it contains every query word, or if
  its similarity to the query stands out from the rest of the journal.
- **Signing out** deletes the search index for every repository, including
  when unsynced entries are kept on the device.

## Reminders

Reminders are local notifications from
[`@capacitor/local-notifications`](https://capacitorjs.com/docs/apis/local-notifications);
nothing is sent from a server. The list (time and on/off for each) is kept in
the app's preferences, starting with one reminder at 20:00, and each enabled
reminder is a daily Android alarm that the plugin re-arms after a reboot.

- Android 13 and newer ask for permission to show notifications. The app
  asks once, the first time the journal opens, and again from Settings if a
  reminder is on but notifications are not allowed.
- The alarms are inexact, so a reminder can arrive a few minutes late. That
  avoids Android's separate "Alarms & reminders" permission.
- Tapping a reminder opens today. Opening the app clears reminders still in
  the notification shade.

## OpenRouter

Settings → **AI (OpenRouter)** connects an [OpenRouter](https://openrouter.ai)
account, so that a later version can have Claude or Gemini read photos.
Nothing is sent to a model yet.

- **Sign-in** is OpenRouter's OAuth PKCE flow: no client ID, secret or
  server. The app opens `openrouter.ai/auth` in the browser. OpenRouter
  redirects to `site/openrouter/` on the project page, which passes the
  one-time code to the app through the `permajournal://openrouter` link. The
  app trades the code, plus a verifier that never left the device, for an API
  key. Pasting an existing key works too.
- **The callback page** must be reachable, so the project page has to be
  deployed (see [Releases and project page](#releases-and-project-page)). It
  defaults to `https://claysonio.github.io/permajournal-android/openrouter/`;
  a fork sets `VITE_OPENROUTER_CALLBACK_URL` (the repository variable
  `PERMAJOURNAL_OPENROUTER_CALLBACK_URL` in CI). In `npm run dev` the app is
  its own callback, which OpenRouter only accepts on `localhost:3000`:
  `npx vite --port 3000`.
- **The key** is stored in the app's preferences on the device and removed
  by Disconnect or by signing out. It stays valid on OpenRouter until deleted
  at <https://openrouter.ai/settings/keys>.
- **Models.** The picker lists the Claude and Gemini models in OpenRouter's
  live catalogue that accept images, newest first, and defaults to the newest
  Claude Sonnet.
- **Calling a model.** `askAboutImages({ prompt, images })` in
  `src/lib/openrouter.ts` sends image blobs to the chosen model through
  [`@openrouter/sdk`](https://www.npmjs.com/package/@openrouter/sdk), which is
  loaded only when used.

## Logo

The logo is a grid of days whose filled cells spell a "P". It's defined in
`resources/logo.mjs`. After changing it, run `node resources/render-icons.mjs`
(this needs Playwright) to regenerate the Android launcher icons, the splash
screens and `public/logo.svg`.

## Develop

```sh
npm install
npm test            # merge, sync, photo/LFS, search, reminder, OpenRouter tests (in-memory GitHub + LFS, fake IndexedDB, fake OpenRouter)
npm run dev         # browser preview; device-flow calls go through the Vite proxy
npm run android:sync
npm run android:open  # build/run from Android Studio
```

Every pull request runs the **Android APK** workflow, which uploads a test
APK as a build artifact.

## Releases and project page

The default branch is `main`. Every push to it (in practice, every merged
pull request), and every manual run of the workflow on it, builds the APK and publishes it as a
[GitHub release](../../releases) named `v1.0.<run number>`, with notes
generated from the merged pull requests. The same number is the APK's
`versionCode`, so each release installs over the previous one.

The same workflow then deploys the project page in `site/` to GitHub Pages,
with the latest release's version, date and download link filled in by
`scripts/build-site.mjs`. Pages has to be enabled once: **Settings → Pages →
Source: GitHub Actions**. While the repository is private, visitors who are
not signed in with access cannot open its releases.

To preview the page locally: `node scripts/build-site.mjs` and open
`_site/index.html`.

## Signing key

So that each build installs as an update to the previous one, sign them all
with the same key. Create it once:

```sh
keytool -genkeypair -v -keystore permajournal.jks -alias permajournal \
  -keyalg RSA -keysize 2048 -validity 36500 -storepass '<password>' -keypass '<password>' \
  -dname "CN=Permajournal"
base64 -w0 permajournal.jks   # macOS: base64 -i permajournal.jks
```

Then add two repository secrets: `ANDROID_KEYSTORE_BASE64` (the base64
output) and `ANDROID_KEYSTORE_PASSWORD`. Keep `permajournal.jks` somewhere
safe. If you lose it, the next install needs an uninstall first.

## Layout

```
src/lib/db.ts       IndexedDB: entries, per-entry summaries, pending set, sync metadata
src/lib/sync.ts     Pull → merge → push loop, retries and status
src/lib/github.ts   GraphQL reads, Git Data API commits, repository discovery
src/lib/merge.ts    Three-way text merge that never loses text
src/lib/auth.ts     Device-flow sign-in, stored session and repository
src/lib/lfs.ts      Git LFS batch API client, pointer files, .gitattributes rule
src/lib/photos.ts   Adding photos, on-demand LFS download and caching
src/lib/http.ts     Native (CORS-free) HTTP for github.com and LFS storage
src/lib/reminders.ts   Daily reminders: stored list, permission, Android alarms
src/lib/openrouter.ts  OpenRouter sign-in (OAuth PKCE), stored key, vision-model client
src/search/         On-device search: chunking, tokenizer, model, index, worker and its UI-side client
site/               Project page for GitHub Pages (built by scripts/build-site.mjs), and the OpenRouter sign-in callback page
src/ui/             Search, Journal (month bar + editor), Photos (masonry + zoom viewer), Years, History, Settings, sign-in, repo picker
```
