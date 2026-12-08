# Groups and what they share

A group is a folder of pipelines, and groups can hold groups: `Clients`,
`Clients/Acme`, `Clients/Acme/Staging`. Pipelines shows them as a tree: each
group's own pipelines, then the groups inside it, indented under it.

## What a group shares

Open a group's **Settings** (on its header) to set what every pipeline inside
it gets, the ones in its subgroups included:

| Tab | What it is |
|---|---|
| Environment | Variables. A pipeline's own value, or a nearer group's, wins |
| Resources | Files every run gets in `$RESOURCES` |
| Auto deploy | Watches on a git branch: a push starts the pipeline |
| Credentials | Deploy keys and tokens its pipelines read git with |
| General | Rename or move it, subgroups, export and import, delete |

In Environment and Resources, what comes **from above** (the app and the
groups it is in) sits folded at the top, read-only; open it to see what a
pipeline here gets before its own.

A group header shows how many pipelines are under it, a ⚡ when auto deploy is
on (hover for the branch), and what needs attention: failed, running or
waiting. Folded, it speaks for everything inside it.

Fold a group with the chevron on its header, or every group at once with
Collapse all groups (Expand all groups opens them again) at the end of the
filter row. An open group's header has Expand pipelines, which opens every
pipeline shown under it, its open subgroups' included; Collapse pipelines
closes them. Folding a group leaves its pipelines as they were, and the page
remembers both.

## Star what you use

Star a group (the ☆ on its header, or ⋯ › Star) or a pipeline (⋯ › Star on its
block). Starred ones are listed in the sidebar, with a dot for how their last
run went. Drag one up or down to put them in your order (or press Option/Alt+↑ ↓
on it). Stars and their order are yours, and follow you to any browser.

## Moving and renaming

A group is renamed or moved in its settings › General: type a new path, such
as `Clients/Acme`. Everything inside goes with it. A pipeline moves with ⋯ ›
Move on its block.

Names can use letters, digits, spaces and `. _ - ( ) [ ] + , & @ #`, and start
with a letter or digit.

## Auto deploy

A watch checks a branch of a repository and runs the group's pipelines (or
the ones you pick) when it moves. A run it started says ⚡auto and lists the
commits it took in: hover or click **N commits** on its block.

Give the group a deploy key first if the repository is private
(Credentials › Generate a key, then add the public half to the repository).
