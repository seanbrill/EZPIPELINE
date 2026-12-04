# Export, import and backups

## A bundle

Settings › Data › **Export** writes an `.ezp` file: pipelines, groups and what
they share (variables, files, auto deploy, credentials), all of it or one
group. Variable values and private keys are left out unless you include secrets, and
then they are sealed with a passphrase you choose (12 characters or more);
without them, each variable arrives with its name, ready to be filled in.

**Import** reads one: it shows what would be added or replaced before it
changes anything, and you can import into a group, or as a new group.

A group's ⋯ menu has Export and Import too.

Run history and users are not in a bundle.

## Backups of the whole instance

A server's data is one folder (in Docker, one volume): the database
(`app.db`) and the pipelines. Back that up and you have everything. Stop the
server first, or copy the database with SQLite's backup, not `cp`, while it
runs.
