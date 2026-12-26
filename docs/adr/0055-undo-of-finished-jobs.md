# ADR-0055: Undo of a finished job is a guarded plan built from its recorded steps

- **Status:** Accepted (owner, 2026-12-26). Its records (decision 5, for the first delivery) are built; undo itself is not.
- **Date:** 2026-12-26

## Context

A job can move and rename hundreds of files by a wrong pattern. The owner decided (2026-12-26) that a finished job can be
taken back in the core, for every plugin and for a move or rename done by hand, after a preview. The brief has undo in the
backlog (sections 1.3 and 16). Deleted and overwritten files stay lost; a trash is a separate feature.

The worker records each step before it begins, so the old and the new path of every file are known, also after a crash. But
what identifies the file was deleted when its step was done, nothing said how a step ended, whether it replaced a file or which
folders the job made, and today's operations merge folders and delete without comparing. The code is quoted in the
[plan](../progress/undo-jobs-plan.md).

## Decision

1. **The rule:** Undo touches only what the job itself made or moved, and only what is unchanged since. In doubt an item is
   left alone and named. Safety is above completeness.
2. **An undo is an ordinary plan and an ordinary job.** The core builds it from the recorded steps in reverse order of the
   operations. Preview, confirmation, access checks, queue, crash recovery, retry and progress are the existing ones. An undo
   can be undone like any job.
3. **Each operation of it has a guard,** which the preview checks and the worker checks again immediately before the step.
   One that does not hold skips the step and never fails the job:
   - an item goes back only when it is the recorded one and its old name is free; nothing is replaced or merged, and what went
     by a rename goes back only by a rename; a folder also only when nothing in it is newer than the job;
   - a file the job made is removed only when it is unchanged, a copy only while its original is there, unchanged;
   - a folder is removed only when the job made it and it is empty, never recursively.
4. **An item is known again** by kind, size, modification time and creation time (or file number where there is none), without
   reading its contents. Without a certain proof nothing is removed and no folder is moved.
5. **Recorded in addition:** the mark of a done step is kept, how the step ended, whether it replaced a file, the mark of what it
   made, and the folders the job made or removed (table `job_folders`). They live as long as the job (`jobs.retentionDays`). Of a
   copy on its own the mark of what it made comes with the second delivery. A resume, a retry and a cancel do not use them.
6. **Scope, in two deliveries:** first moves, renames, folders and small files written from a plan; then copies. Deletes, uploads,
   replaced files and files of plugin operations never come back or go away. Edits inside files (ADR-0049) do not go back yet: their
   steps know the old and the new file, but the old bytes are kept nowhere.
7. **API, additions only:** `POST /jobs/:id/undo` builds the pending plan and lists what is left out; optional `undoes` and `undoable`.
   A plugin's page may call `job.undo` (capability `frame.undo`) for jobs of its own plans, which only shows the core's preview.

## Alternatives considered

- **Each plugin undoes its own jobs.** Every plugin would write the most dangerous code again, and jobs done by hand would have
  no undo.
- **A plain plan of moves without guards.** It could take a file the user put there since, merge folders and remove edited copies.
- **New kinds of operations for undo.** Clear in the code, but a new value in an answer is a breaking change (ADR-0048), and
  each part that handles operations would have to learn them. Guards beside the operations stay inside the server.
- **A separate undo log.** It repeats the paths of all steps, doubles the writes and can disagree with the steps.
- **Compare contents by checksum.** Certain, but an undo of terabytes would read them all, and the job would have to read them first.
- **Take a moved folder back with whatever is in it now.** Nothing would be lost, but files the user added or edited since would move.
- **Undo files of plugin operations too.** An archive may hold the last copy of what was packed.

## Consequences

- The worker's executor gets one new place that asks a guard before a step, tested by killing it before and after every change.
- About 2 MB more for the steps of 100,000 moves and 16 MB for 100,000 copies (measured on the table alone); a job
  of 10,000 small files takes as long as before (plan, section 13).
- Only jobs that ran with the new records can be undone. "Clear finished" removes the possibility with the job.
- A program that writes into every folder makes moved folders stay, and some network shares offer less undo.
- One undo has at most 50,000 operations. A larger job is refused with a message until the worker reads the steps in pages.
- When undo is built, the brief changes as proposed in the plan, with the owner's approval.
