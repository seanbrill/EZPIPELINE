# Run it: this computer or a server

EZPipeline is a server (it runs your pipelines and keeps their history) and
an app you use it through (a browser, or the desktop app). The desktop app
can do either of two things when it starts.

## This computer

Pick **This computer** and the desktop app starts its own EZPipeline server
inside itself. Nothing else to install. Your data stays on this machine
(on a Mac: `~/Library/Application Support/EZPipeline/data`).

Good for trying it out, and for pipelines that only use what this computer
has. Keep in mind:

- Steps run **on this computer**, with its tools. A step that calls `docker`,
  `psql`, `az` or `kubectl` needs that tool installed here. Tools that only
  exist for Linux will not run on a Mac.
- Runs only happen while the app is open and the computer is awake: a
  scheduled run or an auto deploy waits for you.

## Connect to a server

Pick **Connect to a server** and give it an address, such as
`https://ci.example.com` or `http://localhost:5001`. The app is then a window
onto that server: the runs happen there, and anyone else you let in sees the
same pipelines.

The server is the EZPipeline Docker image, run with Docker Compose on any
Linux machine, a cloud VM, or your own computer:

```sh
docker volume create ezpipeline_data
# in a folder with compose.yml and a .env (EZP_VERSION, JWT_SECRET):
docker compose up -d
```

It listens on port 5001; the web app is on the same port, so a browser works
too. Settings › Where it runs has a wizard that sets one up in your own cloud.

## Which one

| | This computer | A server |
|---|---|---|
| Set up | Nothing | Docker, once |
| Steps run on | Your computer, with its tools | The server, in a Linux container |
| Runs while you are away | No | Yes |
| Other people | No | Yes, with their own accounts and permissions |
| Auto deploy on push | While the app is open | Always |

For deploys other people depend on, use a server. Upgrades are yours to time:
the image is pinned to a release (`EZP_VERSION`), and an upgrade restarts the
server, so do it when nothing is running.

## Moving between them

Your pipelines, groups, variables and files travel in a bundle: Settings ›
Data › Export makes an `.ezp` file, and Import on the other side brings it in.
Variable values and private keys travel only if you include secrets, sealed
with a passphrase; without them, a variable arrives with its name only. Run
history does not travel.
