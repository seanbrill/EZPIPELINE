# Webhooks

A webhook is an address EZPipeline posts to when one of your runs starts, waits
at a gate, or finishes. Use one to tell another app, a chat, or your own script
without it asking again and again.

Add one in **Settings › Webhooks**, or have an agent or script add its own with
its API token (see [From an API token](#from-an-api-token)).

## What it hears

| Event | When |
|---|---|
| `run.finished` | A run succeeded, failed or was stopped. Once per run. |
| `run.waiting_approval` | A run waits at a gate: an approval, or a gate a person answers (a confirmation, a choice, an authenticator code, a passkey). Once for each gate it stops at. A gate that an auto deploy approves by itself is not sent. |
| `run.started` | A new run, however it was started. Once per run. |

A webhook is yours, like a token. It hears only about pipelines you may see,
checked each time a run changes, and only about the pipelines it lists when it
lists some. A run that was going when the server stopped is marked failed when
it starts again, and its `run.finished` is sent then.

## What is sent

```http
POST /hooks/ezpipeline HTTP/1.1
Content-Type: application/json
User-Agent: EZPipeline-Webhooks/<version>
X-EZP-Event: run.finished
X-EZP-Delivery: 8b1f4c7e-…
X-EZP-Attempt: 1
X-EZP-Signature: sha256=5d41402abc4b2a76b9719d911017c592…

{
  "event": "run.finished",
  "delivery": "8b1f4c7e-…",
  "sentAt": "2026-12-06T14:12:03.000Z",
  "run": {
    "id": "c0ffee…",
    "pipeline": "FileFreak deploy (prod)",
    "pipelineId": "filefreak-prod",
    "group": "FileFreak",
    "number": 160,
    "status": "success",
    "commit": "104cdc1e…",
    "commitMessage": "Fix the upload limit",
    "startedAt": "2026-12-06T13:57:31.000Z",
    "finishedAt": "2026-12-06T14:12:03.000Z",
    "triggeredBy": "sean",
    "via": "mcp",
    "url": "https://ezp.example.com/runs/c0ffee…"
  }
}
```

- `status` is `running` for `run.started`, `waiting` for `run.waiting_approval`,
  and `success`, `failed` or `aborted` for `run.finished`.
- `run.waiting_approval` adds `waitingAt`: `{ "step": "Approve prod", "kind": "approval" }`.
  `kind` is `approval`, `confirm`, `choice`, `mfa` or `passkey`.
- A failed run adds `error`, the first line of why.
- `finishedAt` is null until the run finishes.
- `url` is the run's page, from Settings › General › Public URL. It is null when
  that is not set.
- `commit` is the commit the run built, when its pipeline has a repository.
  `via` says how the run was started: `app`, `api`, `mcp` or `assistant`; null
  for a schedule or an auto deploy.

**Send a test** posts `{"event": "ping", "delivery": …, "sentAt": …, "webhook": {"id", "events"}}`
once, and shows what came back.

## Check the signature

Each webhook has a secret, shown once when it is added (or given a new one,
Edit › New secret). `X-EZP-Signature` is `sha256=` followed by the hex
HMAC-SHA256 of the raw body, keyed with the whole secret, `whsec_` included.
Check it against the bytes you received, before parsing them, and compare in
constant time.

Node:

```js
import crypto from "node:crypto";

function fromEzpipeline(rawBody, header, secret) {
  const want = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return header?.length === want.length && crypto.timingSafeEqual(Buffer.from(header), Buffer.from(want));
}
```

Python:

```python
import hashlib, hmac

def from_ezpipeline(raw_body: bytes, header: str, secret: str) -> bool:
    want = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, header or "")
```

Go:

```go
func fromEzpipeline(rawBody []byte, header, secret string) bool {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(rawBody)
	want := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(want), []byte(header))
}
```

## Deliveries and tries

Answer with any 2xx, within 10 seconds, and the delivery is done. Anything else
(another status, no answer, a refused connection) is tried again after 10
seconds, 30 seconds, 1, 2, 5 and 10 minutes, then every 15 minutes, until an
hour has gone. Every try sends the same body and `X-EZP-Delivery`, so a
receiver that sees a delivery id twice can drop the second; `X-EZP-Attempt`
counts the tries. Redirects are not followed.

Deliveries wait in the database, so a restart carries on where it was.
Settings › Webhooks shows each webhook's last 50, kept for 7 days: the event,
the run, what came back, the tries, and when the next one is. **Send again**
sends one now, with its hour started over. Turning a webhook off stops what it
was still trying.

## Where it can point

`http://` or `https://`, without a user or password in the address. Loopback
and private addresses are fine: the receiver is often on the same computer or
network. Link-local addresses (169.254.x.x and fe80::, where clouds keep their
metadata service) are refused, checked on the address a name resolves to as
well as on the name.

When EZPipeline runs in a container (the desktop app's This computer, or
Docker), `localhost` is the container itself. To reach a receiver on the same
computer, use `host.docker.internal`.

## From an API token

An agent or script can add its own webhook with its token:

```sh
curl -X POST https://ezp.example.com/api/me/webhooks \
  -H "Authorization: Bearer $EZP_TOKEN" -H "Content-Type: application/json" \
  -d '{"url": "https://mothership.example/hooks/ezpipeline", "events": ["run.finished", "run.waiting_approval"]}'
# → {"webhook": {"id": 3, …, "madeBy": {"name": "Mothership", …}}, "secret": "whsec_…"}
```

- Leave `pipelines` out for every pipeline you may see, or give a list of
  pipeline ids.
- `events` defaults to `["run.finished"]`.
- It takes a token that may **change Runs**, as starting a run does; listing
  takes **see Runs**.
- A webhook a token adds is that token's. Settings shows which token made it,
  and revoking the token deletes it. If the token is changed so it may no longer
  see runs, the webhook hears nothing until it may again.
- A token lists and changes only the webhooks it made. Signed in, you see all
  of yours, whichever way they were made: an address is often a credential, so
  a token made to read runs cannot read the others.

The endpoints are in the [REST API](api-reference.md#webhooks). Over MCP, an
agent calls them with `api_request`.

## Nowhere to receive?

An agent that has no address of its own (Claude Code, Cursor) follows a run
over MCP instead: `get_run` with `wait_seconds` (up to 50) answers as soon as
the run waits at a gate or finishes, or when the wait ends. `changed` says
which. Call it again until the status is `success`, `failed` or `aborted`.
