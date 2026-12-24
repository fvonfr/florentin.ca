# Publishing The Shadow of Victory

The private manuscript repository remains the source of truth. Clone it locally alongside this public site. From the root of the site checkout:

```sh
# Test for differences without writing any files (exit 1 if anything is stale).
node tools/publish-shadow.mjs ../shadow-of-victory --check

# Render the current committed manuscript locally.
node tools/publish-shadow.mjs ../shadow-of-victory 2026-12-24

# Confirm that the resulting edition is synchronized.
node tools/publish-shadow.mjs ../shadow-of-victory --check
```

Omit the date on a release to use today's UTC date. In check mode, the existing release date is reused for a stable comparison. The script reads the private repository's committed HEAD directly with Git (not uncommitted changes) or a specific immutable revision given with `--source-commit SHA`. A connector-driven workflow can materialize the allowlisted files at that exact commit in a temporary directory, then pass its verified full SHA with `--source-commit`; the script does not itself authenticate or fetch that snapshot. Do not pass an arbitrary SHA for unstamped files.

The script reads only the prologue and consecutively numbered chapter Markdown files, strips draft metadata and everything after a required development-note boundary, and refuses unexpected chapter structure or numbering gaps. Book markers in the chapter headings determine the book split; at the established start of Book Two the heading is required. Existing numbered reader pages that would become stale due to an intentional chapter removal are flagged for explicit review rather than automatically deleted.

It generates the chapter pages, fiction index, reading times, book split, navigation, sitemap and technical companions, preserving the established reader layout. The existing engineering specification excludes its manuscript-reconciliation section. The Book II range study is released after Chapter 28, with its internal preamble removed, explicitly reviewed sections and uncertainty retained. The renderer refuses unexpected range-note headings. The companion allowlist excludes private documentation, Story Bible, character sheets, logbook, reviews, draft proposals, simulation scripts and GLB binaries. The viewer uses procedural geometry and pinned three.js CDN dependencies.

The public `fiction/shadow-of-victory/release.json` records the exact manuscript commit, release date, word counts, chapter list and SHA-256 hashes of generated public files (not the private Markdown or author notes). The landing page links to it. A new private-only commit may change the recorded revision even when the public prose is unchanged. `--check` reports the exact generated files that differ and performs no writes; exit status 1 means changes are needed.

This script makes no network calls, does not commit or push, and never writes into the manuscript repository. Inspect the generated diff and check technical companions for accuracy, spoilers and unintended disclosure before committing the website release. Publish only the reader edition, not the private source or its notes.
