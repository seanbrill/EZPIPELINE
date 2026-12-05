# Welcome to EZPipeline

EZPipeline runs your build and deploy pipelines on a machine you control. You
describe a pipeline in YAML, as a list of shell steps; EZPipeline runs them in
order, shows every step as it happens, and keeps a record of each run.

## The three places

- **Dashboard** is where you see what is happening. At the top: runs waiting
  for an approval, how many are running, how many ran in the last day, the
  success rate, and each group's health. Under that, every run, newest first,
  with search and filters (status, group, trigger). A filtered view has its own
  address, so you can bookmark "failed runs in Acme".
- **Pipelines** is where pipelines live, in their groups. Each pipeline shows
  its last run as one block: open it to see every step as a tile.
- **Docs** is this.

Settings has your account, picture, and your tokens and agents. Below them,
admins have an Admin section: the instance's settings, where it runs, its
data, people and permissions, the audit log and system health.

## Words used here

| Word | Means |
|---|---|
| Pipeline | A folder with a `pipeline.yaml`: the steps, and its own variables and files |
| Group | A folder of pipelines. What a group has (variables, files, auto deploy, git keys) every pipeline inside it gets |
| Run | One time a pipeline ran: its steps, log, commits and what it produced |
| Step | One shell command, or an approval gate. A step can report substeps |
| Workspace | Where a pipeline's steps run: the checkout and build output, kept between runs |

## Where to go next

- [Run it: this computer or a server](/docs/install) if you are setting up.
- [Your first pipeline](/docs/first-pipeline) to make one in a few minutes.
- [The Dashboard and runs](/docs/runs) to read a run and act on it.
