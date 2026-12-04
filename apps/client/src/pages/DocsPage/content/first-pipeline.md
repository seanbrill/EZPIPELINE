# Your first pipeline

## Make it

1. Open **Pipelines** and press **New pipeline**.
2. Give it a name, pick a group (or make one), and pick a template, or start
   from an empty file.
3. It opens in the editor. The YAML is the pipeline: a name, then the steps.

```yaml
id: 6f1c2e8a-3b1d-4b9e-9c1e-2f6a9a1d0b11
appName: Hello
version: 1.0.0
description: My first pipeline
steps:
  - name: Say hello
    command: echo "Hello from $(hostname)"
  - name: List the workspace
    command: ls -la
```

Each step is one shell command, run in a fresh shell in the pipeline's
workspace. A step that exits with anything but 0 fails the run there.

The editor checks the YAML as you type: a problem shows under the line it is
on, and Save is refused while there is an error.

## Run it

Press **Run** on the pipeline (or on its block in Pipelines). The run page
opens: each step is a tile, and the log of the step you click is under them.

## Give it what it needs

- **Variables**: the pipeline's settings › Environment. A secret is hidden once
  saved and prints as `[REDACTED]` in logs. Variables set on its group are
  shared with every pipeline in the group; the pipeline's own win.
- **Files**: Resources. Every run gets them in `$RESOURCES`.
- **A private repository**: give the group a deploy key (Credentials), and
  clone with `git clone git@github.com:you/repo.git .` in a step.

## Ask before it deploys

A step with `type: approval` stops the run and waits for someone allowed to
run the pipeline to approve or reject it:

```yaml
  - name: Deploy to production?
    type: approval
```

The Dashboard shows a waiting run at the top, and so does the bell.

## Next

- [Groups and what they share](/docs/groups)
- [Pipeline guide](/docs/pipeline-guide), the whole story
- [Pipeline YAML schema](/docs/pipeline-schema), every field
