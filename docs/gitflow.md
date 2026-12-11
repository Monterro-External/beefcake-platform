# Gitflow

`develop` is the default branch and collects work for the next release.
`main` holds released code. Use pull requests and **Create a merge commit**
for every integration; preserving ancestry matters when branches merge into
both `main` and `develop`.

| Branch | Start from | Merge into |
|---|---|---|
| `feature/<topic>` | `develop` | `develop` |
| `release/<version>` | `develop` | `main`, then `develop` |
| `hotfix/<version>` | `main` | `main`, then `develop` and any active release |

This flow applies to every contributor and coding assistant. Documentation,
refactoring and ordinary bug fixes use feature branches too. No Gitflow
extension is required; standard Git works.

Use the branch names above by default. If a tool requires a namespace, use one
path segment before the branch type: `<tool>/feature/<topic>`,
`<tool>/release/<version>` or `<tool>/hotfix/<version>`. The branch origins,
PR targets, checks and merge rules stay the same regardless of tool.

## Daily work

```bash
git fetch origin
git switch -c feature/member-search origin/develop
# Make and commit changes.
git push -u origin HEAD
gh pr create --base develop
```

Wait for all CI jobs, review the changes, then merge the PR with a merge commit.
Delete the feature branch after merging. Do not push directly to `main` or
`develop`, force-push either branch, or rewrite a shared release/hotfix branch.

## Release

1. Fetch `origin` and create `release/0.2.0` from `origin/develop` (substitute
   the intended version). Keep new features on `develop`; only release fixes
   and metadata changes belong on this branch.
2. Run `npm version 0.2.0 --no-git-tag-version`; commit both `package.json` and
   `package-lock.json`. Push the branch and open a PR targeting `main`.
3. After CI passes and the PR is reviewed, merge with a merge commit. Record
   the PR's exact merge commit SHA, fetch `origin`, and tag that commit:

   ```bash
   git fetch origin
   git tag -a v0.2.0 <merge-commit-sha> -m "Release 0.2.0"
   git push origin v0.2.0
   ```

4. Open a second PR from the same release branch to `develop`. Merge with a
   merge commit after checks and review. Resolve conflicts through a temporary
   branch if necessary: start a feature branch from
   `origin/develop`, merge the release branch into it, resolve, then PR that
   branch into `develop`. This avoids adding later development work to the
   release branch.
5. Delete the release branch only after both integrations are complete.

Tagging identifies the release; deployment remains the existing process in
the README. This workflow does not add automatic production deployment.

## Hotfix

1. Fetch `origin` and create `hotfix/0.2.1` from `origin/main` (substitute the
   next patch version). Fix the production issue and update the version using
   `npm version 0.2.1 --no-git-tag-version`; commit the manifest and lockfile.
2. Push and open a PR to `main`. After CI and review, merge with a merge commit
   and tag the exact merge commit as `v0.2.1`, as in the release procedure.
3. Open a PR from the hotfix branch to `develop`, and to the active release
   branch if one exists. Preserve the upcoming version when resolving version
   conflicts. For conflicts, use a temporary branch from the target branch and
   merge the hotfix into it, then PR the result back to that target.
4. Delete the hotfix branch only after all integrations are complete.

## CI and repository settings

CI runs for every PR and for pushes to `main`, `develop`, release and hotfix
branches, including equivalents with a tool namespace. Every PR must pass:

- **Lint, typecheck, unit tests** (UTC)
- **Seed at full scale** (database rebuild and production build)
- **Playwright acceptance scenarios** (the linked Spec's scenarios, recorded and posted on the PR; see `docs/testing/pr-evidence.md`)
- **End-to-end flows** (every other Playwright test)

One more workflow, **Weekly intent measurement**
(`.github/workflows/intent-measurement.yml`), is not a check and never runs on
a PR or a push: it runs on `develop` every Monday at 05:00 UTC and by hand
(Actions → Weekly intent measurement → Run workflow). It measures the intent
engine against the live models (ADR-0010), uploads the summary as the
`intent-measurement` artifact, commits nothing and blocks nothing. When a
must-pass phrase is wrong or a language drops against the last committed
result, it opens or updates one issue labelled `intent-measurement`; what to do
then is in `docs/runbooks/intent-measurement-alert.md`. It is the only workflow
holding the vendor and Langfuse keys, as repository secrets
`TYPESAFE_API_KEY`, `GRUNDEN_API_KEY`, `LANGFUSE_PUBLIC_KEY`,
`LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL`, added by a repository admin in
Settings → Secrets and variables → Actions. Until both vendor keys are there it
measures the fake and opens no issue; without the three Langfuse ones it
measures without logging to Langfuse. Every other workflow runs the fake.

The repository uses `develop` as its default branch and merge commits as its
only PR merge method. Automatic branch deletion stays off: release and hotfix
branches need more than one integration before removal.

The repository ruleset **Gitflow: protect main and develop** enforces this on
the server for both branches: a PR is required, merge commits are the only
allowed method, all four checks above must pass and every conversation must be
resolved; force pushes and deletion are blocked. A pull request touching an
owned path needs an approving review from a code owner: GitHub counts only an
Approve from a write-access account other than the PR's author, and Copilot's
comments do not count. `.github/CODEOWNERS` names phassle and
nilshulthmonterro as owners of the tenant scope file
(`src/db/repositories/scope.ts`), the money module (`src/domain/money.ts`),
the tenant settings module (`src/domain/tenant-settings.ts`) and the
code-owners file itself; migrations are not owned, since a CI check covers
them instead. The requirement applies to `develop` once an admin turns on
`require_code_owner_review` in the ruleset, and reaches `main` only with the
next release, since GitHub reads code owners from the base branch. Nobody
bypasses the ruleset. A separate ruleset
requests a Copilot review on PRs into `develop`. Ruleset **Gitflow: release
tags v\*** lets only admins create, move or delete `v*` tags. Change the
rulesets in the repository's Settings → Rules, and update this section when
they change.

Based on [the original Gitflow model](https://nvie.com/posts/a-successful-git-branching-model/),
using `main` in place of `master`.
