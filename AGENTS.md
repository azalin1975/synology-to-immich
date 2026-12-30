# Working on this code

What the app does and how it is built and released is in [README.md](README.md).

## Structure

These agreements were made with the owner of the project. Follow them in every change.

- **Every class has its own source file**, named after the class in kebab-case: `PhotoFinder` is in `photo-finder.js`.
- **Every method and function has one responsibility** that its name describes. Do not write large functions that handle many different tasks.
- **Only split code when that gains something**: it becomes clearer, or a part becomes reusable. Do not split just to get smaller functions or files. A longer function that does one thing, such as describing one form, may stay whole.
- **Write for the person who has to maintain this.** Prefer plain code and clear names over clever or short code. Explain in a comment why something is done when the code cannot show that, not what it does.
- Small functions that belong together, or that only one file uses, may share a file or stay next to the code that uses them.

## Where code belongs

- `src/core` knows nothing about Electron, files on disk or the interface.
- `src/main` connects the core to Electron, the settings and the disk. Only `main.js`, `ipc-handlers.js`, `save-csv.js`, `settings-file-dialogs.js` and `vault.js` import Electron, so the rest can be tested without it.
- `src/renderer` is the interface. It reaches the rest of the app only through `call` in `backend.js`. A new method also has to be added to `handlers` in `main.js` and to `METHODS` in `preload.cjs`.
- Errors that the user may see are an `AppError` with a code. The Dutch text for that code is in `src/renderer/messages.js`.
- Code, comments and documentation are in English, the interface is in Dutch.

## Rules for photos

- Never change or delete photos, neither in Synology nor in Immich. Only read from Synology.
- The only exception is the tab *Opruimen*, which the owner asked for: it moves thumbnails that Synology made to the trash of Immich, after the user has seen them and confirmed it. Never delete permanently.
- Only upload photos to Immich when the user asked for it in that run, and only to the account of a person who is certainly the owner.
- Synchronizing an album again only adds what is missing.

## Branches and pull requests

Every merged pull request becomes a release. The owner wants several changes in one release, so changes are collected first.

- **Never open a pull request until the owner gives permission for it.** Finishing a feature or fix is not a reason to open one, and a request to build something is not permission.
- Commit finished work to the shared branch `claude/project-thread-p72lwy` and push it. Get the latest version of that branch first, and never force-push over work of others.
- Tell the owner what is on the branch that is not released yet.
- After permission, open one pull request to `main` for everything on the branch. The owner merges it.
- After the merge, bring the branch up to date with `main` before adding new work.

## Before a pull request

- Run `npm test`. Add a test for new behavior and for every bug that is fixed.
- The tests use fake servers (`test/fake-synology.js` and `test/fake-immich.js`). Say so in the pull request when something was not tried with a real Synology or Immich.
- Start the app when the interface has changed, because the tests do not cover it.
