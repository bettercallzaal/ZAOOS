# Livepeer Studio retirement (raw capture)

Captured 2026-12-15 from this cloud machine.

## https://livepeer.studio/ and https://livepeer.studio/pricing

Method: `curl -sL -A Mozilla/5.0`, HTML stripped with a Python regex. Both URLs returned HTTP 200 and the same text:

> Livepeer Studio has been retired Livepeer Studio Livepeer Studio has been retired Livepeer Studio, the hosted video platform at livepeer.studio, shut down in December 2026. The dashboard, API, live streaming, uploads and playback are no longer available. Video, recordings and account data stored in Studio have been deleted and cannot be recovered. The Livepeer network itself is not affected. To learn about Livepeer, visit livepeer.org .

## https://livepeer.studio/api/stream

Method: `curl -s -w '%{http_code} %{content_type}'`.

```
{"error":"Livepeer Studio has been retired. This API is no longer available."}
410 application/json; charset=utf-8
```

## livepeer npm SDK 3.5.0 (the version in ZAOOS package-lock.json)

Method: `npm pack livepeer@3.5.0`, unpacked, `rg -n 'https://livepeer.studio/api' package`:

```
package/src/lib/config.ts:14:  "https://livepeer.studio/api",
package/lib/config.js:13:    "https://livepeer.studio/api",
```

## Hosts that gave no answer from this machine

Could be this VM's network policy, so their state is UNCHECKED.

```
rtmp.livepeer.com: no DNS answer (getent hosts)
https://storyboard.daydream.monster/api/mcp -> HTTP 000
https://dream-gateway.livepeer.cloud -> HTTP 000
```

## Second pass, same day

| Check | Result |
|---|---|
| `GET https://livepeer.studio/api/stream` | `410` again |
| `GET https://livepeer.org/` | `200` |
| `GET https://docs.livepeer.org/` | `200` after redirect to `https://docs.livepeer.org/network`. Landing text begins "Run the Livepeer network" and lists orchestrator and delegator guides. This pass did not read every page |
| `HEAD https://app.daydream.live` | `307` to `/dashboard` |
| `HEAD https://storyboard.daydream.monster/install.sh` | HTTP `000` (no answer) |
| `gh search repos storyboard --owner livepeer` | No repository returned |
| `gh repo view bettercallzaal/zaalclip` and `bettercallzaal/zao-streamer-kit` | Could not resolve either |
