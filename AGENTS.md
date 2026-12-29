# Repository guidance

- This is a public static site. Preserve Florentin's existing prose unless explicitly asked to revise it; do not include private notes, credentials, or unpublished manuscript material.
- Maintain the established site paths and shared design in `css/design.css`. Check internal links, responsive layouts, and affected media. Use the documented fiction publication process in `tools/README.md` and verify the GitHub Pages deployment after publishing.

## Project continuity — shared practice (2026-12-29)

Documentation preserves knowledge and enables efficient resumption, not activity for its own sake.

- At the start of substantive work, read the project's current-state summary if present, and verify it against the actual branch, files and environment. Consult history selectively.
- Keep current state concise and actionable (aim for 300–500 words where useful): objective, next actions, blockers, owner decisions, and verification gaps. Rewrite the snapshot, not the history.
- Log consequential decisions, rationale, discoveries, rejected approaches and meaningful verification limitations that would be hard to recover from Git alone. Routine edits, file inventories and ordinary passing tests do not require a log entry.
- Distinguish owner-approved decisions from agent suggestions, provisional assumptions and draft details; preserve the scope of approval. Do not silently promote a proposal into canon or policy.
- Keep each fact in its authoritative document and link to it rather than reproducing it. Preserve historical entries and references; append dated corrections when needed.
- Commit relevant documentation with the associated work where practical, subject to the project's existing publication and review rules. Never claim tests or external checks that were not performed.
- Respect branch boundaries and concurrent work; recheck the head before publishing. Do not rewrite history, renumber existing records, or reorganize large historical files merely to conform to this policy.
- Never record credentials or unnecessary sensitive/private information. Public repositories require public-safe documentation.

Apply this practice proportionately. The project-specific rules below govern document names, existing checks, and exceptions.

## Project-specific application

- Keep `STATUS.md` as a short live site snapshot; use `LOGBOOK.md` for consequential public-safe decisions, lessons and validation gaps. The release manifest is authoritative for the published fiction revision. Preserve the existing prose and publishing process; never publish private material.
