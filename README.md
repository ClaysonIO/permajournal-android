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

## Logo

The logo is a grid of days whose filled cells spell a "P". It's defined in
`resources/logo.mjs`. After changing it, run `node resources/render-icons.mjs`
(this needs Playwright) to regenerate the Android launcher icons, the splash
screens and `public/logo.svg`.

## Develop

```sh
npm install
npm test            # merge, sync, photo/LFS, search tests (in-memory GitHub + LFS, fake IndexedDB)
npm run dev         # browser preview; device-flow calls go through the Vite proxy
npm run android:sync
npm run android:open  # build/run from Android Studio
```

Every pull request runs the **Android APK** workflow, which uploads a test
APK as a build artifact (and, when the signing secrets are set, the release
bundle `permajournal-release-aab`).

## Releases and project page

The default branch is `main`. Every push to it (in practice, every merged
pull request), and every manual run of the workflow on it, builds the APK and publishes it as a
[GitHub release](../../releases) named `v1.0.<run number>`, with notes
generated from the merged pull requests. The same number is the APK's
`versionCode`, so each release installs over the previous one.

A second workflow (`.github/workflows/site.yml`) deploys the project page in
`site/` to GitHub Pages, with the latest release's version, date and download
link filled in by `scripts/build-site.mjs`. It runs after each Android build on
`main`, so the page shows the release just published, and on its own when a
push to `main` changes `site/` or the build script. It can also be run by hand
(**Actions → Project page → Run workflow**) without building the app. The page includes the privacy policy
(`site/privacy.html`, published at `<page URL>/privacy.html`), which is the
URL to give Google Play. Pages has to be enabled once: **Settings → Pages →
Source: GitHub Actions**, and `main` has to be allowed to deploy under
**Settings → Environments → github-pages**. While the repository is private, visitors who are
not signed in with access cannot open its releases.

To preview the page locally: `node scripts/build-site.mjs` and open
`_site/index.html`.

## Signing key

So that each build installs as an update to the previous one, sign them all
with the same key. That key is also the **upload key** Google Play registers
on the first upload, so keep a backup. Create it once:

```sh
keytool -genkeypair -v -keystore permajournal.jks -alias permajournal \
  -keyalg RSA -keysize 2048 -validity 36500 -storepass '<password>' -keypass '<password>' \
  -dname "CN=Permajournal"
base64 -w0 permajournal.jks   # macOS: base64 -i permajournal.jks
```

Then add two repository secrets: `ANDROID_KEYSTORE_BASE64` (the base64
output) and `ANDROID_KEYSTORE_PASSWORD`. If the key's alias is not
`permajournal`, or its password differs from the keystore's, also set
`ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Keep `permajournal.jks`
somewhere safe. If you lose it, the next install needs an uninstall first.

Without the secrets the build still succeeds, with a warning: the APK is
signed with a throwaway key and no release bundle is built. To sign a local
build with the same key, export `ANDROID_KEYSTORE_FILE` (the path to the
keystore) and `ANDROID_KEYSTORE_PASSWORD` before running Gradle.

## Publishing to Google Play

The app's ID on Google Play is `com.permajournal.app`. Every push to `main`
uploads the signed release bundle to the **internal** testing track. This
needs a Google Cloud service account that Play Console allows to release:

1. In Google Cloud, enable the **Google Play Android Developer API** and
   create a service account with a JSON key.
2. In Play Console → **Users and permissions**, invite the service account's
   email and give it **Release apps to testing tracks** (and **Release to
   production** if you point it at production) for Permajournal.
3. Add the JSON key's contents as the repository secret
   `PLAY_SERVICE_ACCOUNT_JSON`.

A merge that cannot be published (no signing key, or no service account)
fails the `play` job with the reason. The GitHub release and the project page
are still published.

Two things the API cannot do for a brand-new app:

- **The first bundle must be uploaded by hand.** Download
  `permajournal-release-aab` from a workflow run and upload it in Play
  Console → Testing → Internal testing → Create new release. After that, CI
  uploads work.
- **Until the app has passed its first review, releases must be drafts.**
  Keep the repository variable `PLAY_RELEASE_STATUS` set to `draft` while the
  app is still a draft in Play Console, and roll each release out from the
  console. Delete the variable once the app is published.

Repository variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PLAY_TRACK` | `internal` | Track to publish to, e.g. `alpha` (closed testing) or `production` |
| `PLAY_RELEASE_STATUS` | `completed` | `completed`, `draft`, `inProgress` or `halted` |
| `PLAY_CHANGES_NOT_SENT_FOR_REVIEW` | `false` | Set to `true` only if the `play` job fails with "Changes cannot be sent for review automatically"; you then send each change for review from Play Console. Remove it if the job fails with "Changes are sent for review automatically". |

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
src/search/         On-device search: chunking, tokenizer, model, index, worker and its UI-side client
site/               Project page and privacy policy for GitHub Pages (built by scripts/build-site.mjs)
src/ui/             Search, Journal (month bar + editor), Photos (masonry + zoom viewer), Years, History, Settings, sign-in, repo picker
```
