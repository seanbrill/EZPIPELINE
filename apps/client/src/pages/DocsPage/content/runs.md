# The Dashboard and runs

## The Dashboard

At the top, what needs a person: runs waiting for approval (Review opens
them), then four numbers (running now, runs in the last 24 hours, the success
rate over 7 days, and the median time of a successful run) and each group's
health. Click a group there to see only its runs.

Under it, every run you may see, newest first and grouped by day. Search by
pipeline, run number, commit sha or message; filter by status, group and what
started it. Expand all opens every block on the page.

## A run's block

Every run is drawn the same way everywhere:

- The first line says what it is: the pipeline, the run number, its
  environment.
- The second says what it is doing, in its colour, then ⚡auto if a watch
  started it, the branch, the commit, and **N commits**: hover or click it for
  the list.
- On the right, how long it took (or has been going) and when it started.
  Hover for the exact time.
- A bar with one segment per step. Open the block to see every step as a tile.

The button on the right is what the run needs: Run, Abort, Approve and Reject,
or Retry from the step that failed.

## The run page

Each step is a tile. Click one to see **its** log, under the tiles; click it
again, or "Show all steps' output", for the whole run. A tile with substeps
opens into them, as deep as they go: the breadcrumb and Esc go back up.

The log starts short, at the end, or at the first error when there is one.
**Expand** makes it taller (it remembers); scroll up to stop following new
lines. When a step failed, the card above the log says which, how, and what
the exit code usually means; **Show the error** takes the log there.

## Doing things to a run

| | |
|---|---|
| Retry from a step | Runs again from that step, in the workspace the last run left |
| Approve / Reject | For a run waiting at a gate. Reject ends it |
| An action (⚡ Run it) | A `type: action` step is a tile with its button. It does what the pipeline says: start another pipeline, merge a branch, run a command. Disabled while it waits, saying why. With `auto: true` the run does it by itself when it gets there; ⚡ Run again does it again |
| Abort | Stops it at once; the step it was on fails |
| Roll back | For a run that pushed an image: deploys that image again |

## Notifications

The bell lists what happened since you last looked: runs that failed or
finished, and runs waiting for an approval. A waiting run stays there until
someone approves or rejects it.
