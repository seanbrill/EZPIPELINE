# Where pipelines run

A pipeline runs on the server, or on a computer that runs pipelines for it. On the
server, it runs where the server does, in its container when it has one. On a
computer, it runs natively, as the person signed in there, with their programs,
keys and sign-ins. This is the way to build what only that computer can, a Mac
app say, while every other pipeline stays on the server.

The whole pipeline runs in one place, so its steps share one folder. The log,
the gates, the history and the dashboard stay on the server either way.

## Turn a computer on

In the EZPipeline app on the computer, signed in to the server as an admin:
**Settings › Where it runs › Run pipelines on this Mac**. The computer is added to
the server's list, under that name, and asks it for work from then on. Turning it
off keeps it on the list; its pipelines wait for it.

The list below it shows every computer: online or not, what it is, the pipelines
set to run there. **Forget** removes one from the server.

A server reached over the internet must use `https`. On the computer's own
server ("This computer" in the app), nothing leaves it.

## Choose where a pipeline runs

In the pipeline's **Pipeline settings › Where it runs**: *On the server*, or
*On a computer* and which. It takes effect from the next run. Only an admin
chooses. It is kept on the server, not in the pipeline's YAML, so a change to a
file cannot send a pipeline to a computer.

Once any pipeline runs on a computer, the dashboard, the pipelines list and each
pipeline say where it runs (*This Mac*, a computer's name, *Container*, or
*Server*), and each run says where it ran.

## What runs there

- **The folder.** Each pipeline has its own, in the app's data folder:
  `~/Library/Application Support/EZPipeline/runs/<pipeline id>/workspace` on a Mac.
  **Show** opens it. A step's `cwd` is relative to it, as on the server.
- **The environment.** The computer's own, as its login shell sets it up (`PATH`
  and what your shell profile adds), then the run's variables and secrets, which
  go to it for that run only. The server's own `PATH` and git settings do not.
- **Git** uses that computer's keys and sign-ins.
- **Resources** are copied into `resources/` in the folder before the first step:
  up to 10 MB a file and 40 MB in all.
- **The commits** a run records are read from the folder there.

While a step runs, the app keeps itself from being suspended. Quitting the app
stops what is running there, and that step fails.

## When the computer is away

A run that should start there waits, and says why: the app is closed, asleep or
offline, or Run pipelines here is turned off. It starts as soon as the computer
answers, or fails after an hour. A step already running when the computer stops
answering fails after five minutes. A run whose computer was forgotten fails at
once and says to choose where its pipeline runs.

## Safety

- Only an admin turns a computer on, and only in its app, signed in: an API token
  or an agent cannot add one. Only an admin chooses where a pipeline runs.
- A computer runs only the pipelines set to run there, and only while it is
  turned on.
- It holds a key of its own, which the server keeps only a hash of. The app
  keeps it in the system's keychain where it can (`safeStorage`).
- What runs there runs as the person signed in to the computer, with what they
  can reach. Choose a computer whose owner may run what the pipeline does.

## For the curious

The computer asks the server for work over HTTPS (`/api/runner/poll`, held up to
25 seconds) and sends each step's output and result back. The engine stays on the
server: it sends the computer one step at a time, so a pipeline's YAML, gates and
history work the same wherever it runs. See [the REST API](api-reference.md#runners).
