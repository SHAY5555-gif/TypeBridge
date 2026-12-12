# Claude & Agent Guidelines for TypeBridge

Follow every rule in `AGENTS.md` alongside the operational discipline below.

## 1. Strict Scope Discipline (Do Not Break Working Areas)

- Whenever fixing a bug or adding a feature, modify **only** the minimal set of files, functions, and state transitions directly required for that request.
- Never stray into unrelated areas: do not alter existing keyboard behavior, draft retention, paste routing, UI layout, or platform defaults unless explicitly asked.
- Always inspect the full `git diff` before committing and merging to guarantee zero collateral changes in working code paths.

## 2. Release Notes & Verified Rollback Tags

- Every release must include clear notes explaining what changed.
- Whenever a release is tested and confirmed working on core basics, create and push an annotated Git tag (`verified-baseline-<version>`) noting that the release was tested and basics are working, include that note on the GitHub release, and record the tag below for fast rollback.
