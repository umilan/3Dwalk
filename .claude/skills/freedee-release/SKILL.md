---
name: freedee-release
description: Finish and ship a change to the FreeDee app — bump src/version.js, update README.md and the in-app Help, commit and push to main, and verify the push. Use at the end of every change to this repository that will be pushed.
---

# Shipping a FreeDee change

Every pushed change follows the same steps. Work on `main` (the project pushes straight to it; GitHub Pages deploys from it).

## 1. Check the change

Test it in headless Chromium first (see the `freedee-headless-test` skill). Report honestly what was and wasn't verified.

## 2. Bump the version

Minor +1 per request (0.211.0 → 0.212.0); patch only for a fix to the change just shipped.

```bash
printf "// App version: bump on every change that is pushed (MAJOR.MINOR.PATCH).\nexport const VERSION = '0.X.0';\n" > src/version.js
```

## 3. Update the documentation

- **README.md** — the feature's bullet under *Features*, and the *Controls* table for new keys.
- **In-app Help** — `renderHelp()` in `src/main.js`: the long help paragraph and, for keys, the shortcut table rows.
- **docs/user-guide.md** — the matching section, for anything a user would look up.
- **docs/architecture.md** — when the change adds a module, a recorder, a render pass or changes the data model.

Edit long paragraphs with a short Python replace that asserts the old text exists, rather than retyping them.

## 4. Commit and push

End the commit message with the attribution lines the session asks for. Then:

```bash
git add -A && git commit -qm "<what changed>" && git push -q origin main 2>&1 | grep -iv "moved\|github.com"; git ls-remote origin main; git log --oneline -1
```

The remote prints "This repository moved…" — pushes still succeed. The push is verified when the hash from `git ls-remote origin main` equals the local `git log -1` hash.

## 5. Tell the user

Say what changed, what was tested (and what wasn't), and the new version.
