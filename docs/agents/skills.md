# Skills

Every skill lives in `.agents/skills/`. That is the only place to edit one.
`.claude/skills/` is a mirror generated from it.

## Why a mirror

| Harness | Reads project skills from |
|---|---|
| Claude Code | `.claude/skills/` only |
| Codex | `.agents/skills/` only |
| Copilot in VS Code | both |

`.claude/skills/` holds real files, not symlinks. On a Windows checkout without
symlink support, Git writes a symlink as a one-line text file. Claude Code then
skips that skill without an error.

## Commands

```bash
npm run skills:sync    # rewrite .claude/skills/ from .agents/skills/
npm run skills:check   # write nothing; exit 1 and list every difference
```

The sync copies every file byte for byte and keeps its executable bit. It also:

- replaces a symlink to a skill with that skill's files,
- deletes tracked files and links that have no source,
- leaves untracked files and links that have no source alone, and prints a
  warning for each. Personal skills belong in `~/.claude/skills/`.

`README.md` and `.gitkeep` in `.claude/skills/` belong to the folder and are
left alone.

The check fails on any of these:

- a missing file,
- differing bytes,
- a differing executable bit,
- an extra file,
- a symlink in `.claude/skills/`,
- a symlink in `.agents/skills/`. The sync refuses to run while one is there:
  its target can be any file on the machine, such as a local `.env`.

Windows has no executable bit, so the check cannot see a mode difference there.
If CI reports `mode` for a path, run `git update-index --chmod=+x <path>` (or
`-x`) on the copy under `.claude/skills/` and commit.

It runs in CI (the "Skills in sync" step of the `check` job). It also runs in
`.githooks/pre-commit` when the commit touches `.agents/skills/` or
`.claude/skills/`.

## Adding or updating a skill

- **Your own skill:** add or change its folder under `.agents/skills/`, run
  `npm run skills:sync`, and commit both folders.
- **A vendored skill** (listed in `skills-lock.json`): after `npx skills add` or
  `npx skills update`, run `npm run skills:sync`. The installer writes symlinks
  into `.claude/skills/`, and the sync replaces them with copies. Don't edit a
  vendored skill locally: the next update overwrites the change.

## Known cost

Copilot in VS Code reads both folders, so it lists every skill twice. The two
entries are identical.
