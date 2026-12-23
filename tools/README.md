# Publishing The Shadow of Victory

The private manuscript repository remains the source of truth. Clone it locally alongside this public site. From the root of this site checkout run:

```sh
node tools/publish-shadow.mjs ../shadow-of-victory YYYY-MM-DD
```

The release script reads only numbered manuscript chapters and the prologue, excludes draft headings and everything after development-note headings, and copies a fixed allowlist of public companions. It refuses an unexpected chapter structure or gap in numbering. It does not transfer the Story Bible, character sheets, reviews, logbook, draft proposals, or GLB binaries. It rebuilds the fiction index, reading times, book split, navigation and sitemap. It makes no network calls or commits. Review the diff and technical companions for spoilers/accuracy before committing and publishing. The viewer uses its procedural geometry and pinned three.js CDN dependencies. The present diagrams/specific estimates predate later hull changes.
