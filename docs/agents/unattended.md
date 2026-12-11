# Unattended runs

The contract for an agent that implements work with no one watching: a cloud
session, a scheduled run, or the Copilot cloud agent. Read it before such a run
takes anything from Linear.

## What to take

A BCPLA Spec in state `Todo`, with no assignee, whose every implementation
ticket (sub-issue) carries `ready-for-agent`. One Spec per run. Anything else,
including a Spec with one ticket still on `needs-triage` or `needs-info`, is not
yours.

## Claim

Your first write: assign the Spec to yourself (`get_user`, then `save_issue`)
and move it to `In Progress`. Then read the Spec again; if another assignee holds
it, stop without changing anything more.

## Implement

Run the `implement-spec` skill on the Spec. Its integration branch follows
`docs/gitflow.md`: `<tool>/feature/<topic>` from `origin/develop`.

## Done

A pull request into `develop` with the four required checks in
`docs/gitflow.md` green and the evidence comment from
`docs/testing/pr-evidence.md` posted on it. Do not merge it: a person does.

## Budget

Four hours of wall-clock time per run. At the limit, push what you have as a
draft pull request, comment on the Spec with what is done and what is left, and
stop.

## Blocked

When you cannot go on (a missing decision, a seed row the scenario needs, a
check you cannot make green, a permission prompt), comment on the blocked ticket
with the reason and stop. Do not work around it.
