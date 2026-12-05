# LibreTune — repository layout invariants

The Cargo workspace lives under `source_code/`. The files below live at the
repository root; **do not move them into `source_code/`**.

- `.github/` must stay at the root. GitHub only discovers workflows at
  `.github/workflows/`; nesting them under `source_code/` silently disables CI,
  nightly and release (this happened, and CI was invisible for weeks).
- `README.md`, `CONTRIBUTING.md`, `LICENSE`, `.gitignore`, `.gitattributes` and
  `.githooks/` also stay at the root so GitHub renders them and
  `core.hooksPath = .githooks` resolves.
- Run Cargo and npm commands from `source_code/`; `source_code/scripts/pre-push.sh`
  handles the `cd` for you.
- Local-only reference material (PDFs, notes) belongs at the root and is kept
  out of git through `.git/info/exclude`, not committed.

Working on the trackers: land an integration branch within about a week, and
close a stacked PR once its content is an ancestor of the integration branch.
Do not let a branch accumulate a month of unmerged work.

Project conventions, architecture and history: see `source_code/AGENTS.md`.
