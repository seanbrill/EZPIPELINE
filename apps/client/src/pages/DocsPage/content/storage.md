# Storage and cleanup

Admin › System health › **Storage** shows what EZPipeline keeps on its disk,
by what you can decide about, and frees space from each.

| Kind | What it is | Freeing it |
|---|---|---|
| Workspaces | Each pipeline's checkout and build output, kept between runs | Clear idle ones. A fresh run wipes its workspace anyway; you only lose "retry from a step" of the last run |
| Run history | Each run's log lines (in the database) and its folder | Delete runs older than a number of days, keeping each pipeline's newest few |
| Database | Users, settings, runs and their logs | Compact gives deleted space back to the disk |
| Backups | Copies made by upgrades and restores | Delete one you no longer need |
| Git cache, exports, server logs | Caches that rebuild themselves | Clear |

Nothing here touches a run that is going or waiting at a gate, or its
workspace. Deleting old runs keeps, by default, any run that pushed an image,
since a rollback goes back to one of those; it says how many runs and how much
space before it does anything. Each cleanup is in the audit log.

Compacting holds the database for a few seconds, so it waits until nothing
runs.
