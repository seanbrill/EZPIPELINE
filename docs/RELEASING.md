# Releasing

How a version of the desktop app gets to the Download page, and how the public site is
deployed. The installers live on FileFreak, one folder per version; the site and the
installed apps both read that folder.

## What it needs, once

| What | Where it goes |
|---|---|
| The release folder: `releases/` in EZPipeline's FileFreak app, which `publish-release.mjs` makes and makes public (the account's public page must be on). Being public, it is listed with no key, by the site's build, the Download page and the apps. | `EZP_RELEASE_FOLDER` (`0fe590d4-cbd6-4274-b40e-3413eddabab0`), also `RELEASES` in `apps/desktop/electron/release.mjs` and `FOLDER` in `apps/site/scripts/releases-lib.mjs` |
| A **write** key (`files:write`) for EZPipeline's FileFreak app; no read key | `FILEFREAK_KEY` |
| A key made for the app that owns the site, not limited to a folder, allowed `sites:deploy` | `FILEFREAK_SITE_KEY` |
| The site's name, and any custom domain | `EZP_SITE_NAME`. For a domain, add a TXT record `_filefreak.<domain>` and a CNAME to `domains.filefreak.page` |
| Where the self-host image goes on FileFreak's container registry, without a tag | `EZP_IMAGE` (`api.filefreak.io/ezpipeline/ezpipeline`) |
| A key made for the EZPipeline organisation on FileFreak, allowed `containers:write` (a personal key reaches only its own account's images) | `FILEFREAK_IMAGE_KEY` |
| The repository, which the pipeline clones and whose GitHub releases hold the Mac's installers. HTTPS reads a public repository with no key | `EZP_REPO_URL` (`https://github.com/seanbrill/EZPIPELINE.git`) |
| On the Mac that builds: GitHub's CLI, signed in to an account that can make releases | `gh auth login` |
| On the Mac that builds: the EZPipeline app, signed in to the server that holds the pipelines, with **Run pipelines on this Mac** on ([Where pipelines run](runners.md)) | Settings › Where it runs |

## The version

There is one version, in the root `package.json`. The desktop app, its installers'
names (`ezpipeline-<version>-<mac|win|linux>-<arch>.<ext>`) and the release folder's
`v<version>` all use it. Raise it before a release, together with `APP_VERSION` in
`apps/server/src/services/version.ts` (the server's tests fail while the two differ).

## Releasing

Two halves. A Mac builds every installer, since only macOS makes the Mac app and anywhere
else the Windows installer needs Wine. The pipeline holds the FileFreak keys and publishes.
They meet at the GitHub release `v<version>`, so the Mac needs no FileFreak key.

1. Raise the version, commit, and push.
2. The push starts both pipelines, each with a git watch on `main`: the Mac's builds the
   installers (`npm run release`, below), the server's waits for them and publishes them.

Without the Mac's pipeline, step 2 is `npm run release` on a Mac, by hand
(`scripts/release-mac.mjs`); the server's pipeline is the same either way.

`npm run release` refuses a version FileFreak already has, uncommitted changes, and a commit
that is not on GitHub, so the installers are the pushed commit. It builds every system
(`apps/desktop/scripts/dist.mjs --all`, about 15 minutes), then makes the GitHub release
`v<version>` at that commit with the installers and the notes, and uploads `SHA256SUMS.txt`
last. A GitHub release for a version that was never published is replaced. It needs
GitHub's CLI signed in (`gh auth login`).

## The Mac's pipeline

`ci/ezpipeline/ezpipeline-release-mac.yaml`, *EZPipeline release (Mac)*, runs on the Mac:
add it next to the release pipeline, in the same group (it needs that group's
`EZP_REPO_URL`), and in its **Pipeline settings › Where it runs** choose the Mac. There it
runs natively, as the person signed in: only macOS makes the Mac app, and `gh` is their
sign-in. It needs no FileFreak key, and unsets them before anything from npm runs. It:

1. checks it is on a Mac with git, Node 20 or newer, npm and `gh` signed in;
2. clones the repository at the pushed commit (`EZP_COMMIT_SHA`, from the git watch);
3. runs `npm run release`, unless that version is published already or its GitHub release
   has its `SHA256SUMS.txt`: a push that is not a release builds nothing.

The Mac must be on with the app open. While it is away, the run waits for it for an hour
and says why; the server's pipeline waits for the installers as long as
`EZP_INSTALLERS_WAIT` says. If either gave up, run it again.

## The pipeline

`ci/ezpipeline/ezpipeline-release.yaml` is a pipeline for EZPipeline itself. Add it, set its
variables on it or its group (`EZP_REPO_URL`, `EZP_RELEASE_FOLDER`, `FILEFREAK_KEY`,
`FILEFREAK_SITE_KEY`, `EZP_SITE_NAME`, `EZP_IMAGE`, `FILEFREAK_IMAGE_KEY`), and install the
FileFreak CLI plugin (Settings, Plugins). Its host can be Linux, in a container or not. It:

1. checks the programs, the variables, and that the site key can deploy;
2. clones the repository and runs every package's tests;
3. publishes the installers **only if** `v<version>` is not in the release folder yet: it
   waits for the Mac's GitHub release (`scripts/fetch-installers.mjs`, up to
   `EZP_INSTALLERS_WAIT` minutes, 60 if unset), checks each installer against the Mac's
   `SHA256SUMS.txt`, uploads them with `FILEFREAK_KEY`, and reads them back the way the apps
   will (`release-check.mjs --strict`). Any other run only checks the key can still write;
4. publishes the container image the self-host wizard deploys, for x86 and Arm, as
   `$EZP_IMAGE:<version>` and `:latest`, unless that version is there already, then checks
   that a visitor with no key can pull it;
5. builds the site, whose Download page lists what is in the folder;
6. deploys it with `filefreak sites deploy out --site $EZP_SITE_NAME`.

If the run gave up waiting (the Mac's build came later), run the pipeline again once
`npm run release` has finished.

The first time an image is pushed, make it public on FileFreak (Developers, Container
images, the repository, Who can pull it). Until then a new cloud instance cannot pull it,
and the release run and the wizard's Review step both say so.

## By hand, from a Mac

Without the pipeline, with the write key on the Mac:

```bash
cd apps/desktop && npm ci && cd ../..
node apps/desktop/scripts/dist.mjs --all
(cd apps/site && npm ci)
FILEFREAK_KEY=… node scripts/publish-release.mjs
EZP_RELEASE_FOLDER=… node scripts/release-check.mjs --strict
```

`publish-release.mjs` uploads this version's installers to `v<version>`, then
`SHA256SUMS.txt` last. The apps and the site treat a version without that file as
still going up. Uploading a version again replaces its files, so it is safe to repeat.
`--check` only checks the key can write, before a long build.

`release-check.mjs` reads the folder the way the apps do, with no key. It fails if the
version is missing or not public, has no `SHA256SUMS.txt`, or has a file whose SHA-256
is not the one built. With `--strict`, a system with no file fails it too.

## The site on its own

```bash
cd apps/site
npm ci
npm run build      # lists the public release folder, no key; with no folder yet, content/releases.json is kept
FILEFREAK_KEY=<site key> filefreak sites deploy out --site ezpipeline
```

`npm run dev` serves it on port 5195 while you work on it. `npm test` checks platform
detection and the release list.
