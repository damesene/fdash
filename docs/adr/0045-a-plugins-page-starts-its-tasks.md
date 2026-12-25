# ADR-0045: A plugin's page starts its tasks, as quiet jobs

- **Status:** Accepted (the owner, 2026-12-25; part of 0.9.0)
- **Date:** 2026-12-25

## Context

A plugin's page in a tab (ADR-0038) shows work that takes time: it lists a library, proposes changes and applies
them. All reading and writing belongs to jobs, but a page can only run a command, which answers nothing: the page
learns neither which job it started nor how that job ended. The first plugin that needs more (an organizer of
files) would have to poll its own store.

Two things follow from tasks started by a page:

- A page may start many of them (one for each folder, one for each change of a choice). Listed as finished jobs
  they would push the user's own copies and moves out of sight.
- The plan such a task proposes waits on the job's card until the user presses Review. In a page whose button
  says "Apply" that is a step nobody expects.

## Decision

1. **Frame calls** `task.start { taskId, input, title? } -> { jobId }` and `task.cancel { jobId }`, and the message
   `job.changed`, all behind the capability `frame.tasks`. A page reaches only its own plugin: its tasks, and of
   the jobs only its tasks and the jobs of plans its plugin proposed. It hears each one's state, progress and
   error, without the details of the error, which are written for the log.
2. **Route** `POST /plugins/:id/tasks/:taskId` with a use case of its own (access check, idempotency). The plugin has
   to be enabled and to list `frame.tasks`, or the core refuses, whatever the app allows. The input is any JSON of at
   most 4 MiB, nested at most 32 levels deep; the use case refuses more with `VALIDATION_ERROR`, whatever the
   app or the SDK checked before.
3. **Quiet jobs.** The core marks a task started this way as quiet, and nothing else can be. A quiet job
   - shows on the jobs bar and in the list while it is queued or running, with its Cancel;
   - leaves the list when it succeeded or was cancelled and left neither a plan nor a report to look at;
   - stays, like any other job, when it failed or was interrupted.

   This hides nothing that changes files: a task cannot change any. The job of the plan it proposes is an
   ordinary job and is always listed.
4. **The core removes quiet jobs that left the list** ten minutes after their end, with the maintenance that runs
   every ten minutes. A repeated request and an app that missed an event still find the job until then. A quiet
   job whose plan nobody can open any more (it expired, was discarded or was started, or the server started
   again) has nothing left to look at and goes the same way. One that cannot be removed is logged and stays for
   the next run; the others go.

   **The list of jobs limits quiet jobs on their own**, so they never push out the user's: beside the 500 newest
   finished jobs of the user it holds the last 100 quiet jobs that failed or left a plan or a report, and the last
   100 that left nothing. The app does not show the latter; they are there for a page whose window lost its
   connection while they ended.
5. **The preview opens at once** when the task of a page proposes a plan, in the window that started the task, while
   the user is in that page: its tab is the active one and in sight, the focus is in its frame or on nothing (a
   browser may leave it there when a page is tapped), fdash's window has the focus, and no dialog, menu or drawer
   is open. This is asked again when the plan has been fetched. In any other case, also while another preview is
   open, the plan waits on the job's card as before and does not open later by itself. The card goes when the
   preview is open, and the task's job goes with the next maintenance (4) after the preview was
   answered. The user still confirms every plan.
6. **A dialog the user did not ask for has to be read first.** That is a preview that opened by itself, and the form
   and the preview a command led to which the page ran, also the preview after its form was answered. The focus
   starts on the dialog, not on a control, and Enter answers it only on its button: a page can time a dialog under a
   key or a click. Run of such a preview takes nothing in the first second and shows so; a press meanwhile starts
   the second again. In every dialog a held Enter that repeats presses no action.

   A page's command has the condition of point 5 as well. When the user is not in the page, the call is refused with
   `CONFLICT`; when they left it before the command's form or plan came, that is discarded with a notice. Otherwise
   a page out of sight could open dialogs without end.
7. **An open preview is never replaced.** The plan of a command that comes meanwhile is discarded with a notice that
   names it, as no job's card keeps it.

## Alternatives considered

- **List quiet tasks as finished jobs.** Honest and simple, but a list of the page's inner steps hides the jobs
  that changed files.
- **Never show quiet tasks.** A task that takes the disk or the network for minutes has to be seen and stopped.
- **The plugin says whether a task is quiet.** Then a plugin could hide a job a user started from a menu. Who
  started it is known to the core, so no plugin has a say.
- **Do not store quiet jobs.** Then a restart of the server loses the running one without a word, and there
  would be a second kind of job in the coordinator.
- **The page polls the plugin's store.** It needs a timer in every page and says nothing when a task crashes.

## Consequences

- `JobTask` has a flag (`quiet` in the stored job and in the API, both optional), the API version is 6.1.0.
- What is shown is decided once in web-core (`listedJobs`); the page's own state comes from all jobs. The core
  decides how many of them an app gets (`ListJobs`).
- Whether a job is quiet is a column of its own in SQLite (`jobs.quiet`, schema version 11) with an index of the
  quiet jobs, so neither the list nor the maintenance reads the inputs of tasks to find them.
- A window that was loaded again does not know which tasks its pages had started: their plans wait on the card.
- A page in the background may be loaded again; it hears the state of its plugin's jobs after `init` and finds
  its own by the id it kept in its state.
