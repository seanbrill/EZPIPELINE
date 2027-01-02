# Agents and the MCP server

`POST /api/mcp` is EZPipeline's MCP server; [api-reference.md](api-reference.md) lists its tools. This page covers how an agent starts a run.

## Running a pipeline on another branch

`run_pipeline` takes `pipeline`, `from_step`, `confirmed` and, optionally, `branch`:

```json
{ "pipeline": "Web check", "branch": "mothership/tsk_01ABC/my-change" }
```

The same field is `branch` in the body of `POST /api/run-pipeline`. With a branch:

- The run's steps get `EZP_REPO_BRANCH` set to it (and `EZP_REPO_URL` from the pipeline's `repository:`). It wins over the pipeline's own `repository.branch`. A step that clones with `git clone --branch "$EZP_REPO_BRANCH" "$EZP_REPO_URL"` builds it; a step that hard-codes a branch does not.
- The run records the branch. It shows as **Branch** on the run's page and as `branch` in `get_run`, `list_runs` and the REST runs history. A run that built the pipeline's own branch has none.
- The answer of `run_pipeline` gains `branch`; every other field is as before. Without `branch`, nothing changes.

Refused with `{ "error": "<code>", "message": "..." }`:

| Code | Status | When |
| --- | --- | --- |
| `invalid_branch` | 400 | The name is not one a checkout takes (leading `-`, `..`, spaces, shell characters) |
| `branch_refused` | 403 | The pipeline does not take a branch (below) |
| `no_repository` | 400 | The pipeline has no `repository:`, so its steps have nothing to build the branch from |

## A pipeline can refuse a branch

In the pipeline file:

```yaml
safety:
  branch: refuse   # or: allow
```

Unset, a pipeline refuses a branch when either is true:

- It is a release pipeline: its name or id contains "release", or its `environment:` is `prod` or `production`. A release never builds a stray branch.
- A run of it can see a secret variable, in any layer it reads: app-wide, an enclosing group, or the pipeline's own. A variable is secret when marked `# @secret` or when its name looks like one (`..._TOKEN`, `..._KEY`, `PASSWORD`, and so on). Without this, anyone whose token can run the pipeline and who can push a branch would get that branch's code run with every secret the pipeline's steps receive. Only the marks are read, never the values. (An environment such as `prod` is only a label on the pipeline; it has no variables of its own.)

`branch: allow` lifts both; `branch: refuse` refuses whatever the variables are. The 403 says which reason applied and how to allow it. This setting does not make a run person-only; `startedBy`, `verify` and `typeToConfirm` still decide that.

`get_run` and `list_runs` show `branch` for a run that was asked to build one, and leave it out otherwise.
