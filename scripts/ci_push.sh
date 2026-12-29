#!/usr/bin/env bash
# Push the refresh commit (update.yml) on top of whatever reached main while we were scraping.
#
# Data files are regenerated whole on every run, so when both sides changed the same one there is
# nothing to merge by hand: keep the version ALREADY ON MAIN (it is either another refresh just as
# fresh, or a local fix that must not be undone) and rebuild the two files derived from the others.
# The next refresh brings the skipped files up to date. A conflict used to leave the rebase half
# done, and every retry then failed on "unmerged files" (2026-12-29).
export GIT_EDITOR=true
in_rebase() { [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]; }

land() {
  git fetch -q origin main || return 1
  git rebase origin/main && return 0
  while in_rebase; do
    git diff --name-only --diff-filter=U -z | while IFS= read -r -d '' f; do
      case "$f" in
        data/*|icons/*) ;;
        *) echo "conflict outside data/ and icons/: $f" >&2; exit 1 ;;
      esac
      echo "conflict in $f: keeping main's version"
      if git checkout --ours -- "$f" 2>/dev/null; then git add -- "$f"; else git rm -q -- "$f"; fi
    done || { git rebase --abort; return 1; }
    python scripts/scrape.py --index-only && python scripts/build_qimai.py || { git rebase --abort; return 1; }
    git add data/index.json data/qimai.json
    if git diff --cached --quiet; then git rebase --skip || true; else git rebase --continue || true; fi
  done
}

# in a function so bash has read all of it before the rebase swaps this very file on disk
main() {
  for attempt in 1 2 3; do
    if land && git push origin HEAD:main; then exit 0; fi
    echo "push attempt $attempt failed; retrying"
    sleep "${RETRY_WAIT:-5}"
  done
  echo "could not push after 3 attempts" >&2
  exit 1
}
main
