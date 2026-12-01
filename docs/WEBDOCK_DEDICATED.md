# Webdock dedicated VPS (Hosted WA) — SSH-less

Custom size: **1 vCPU · 2 GB RAM · 15 GB NVMe** (~US$4.30/mo).

## Architecture

```
Pay (Monthly/Yearly)
  → Panel creates custom profile + server (userScriptId attached)
  → Webdock provisions box, then runs account script as root
  → Script installs Docker + OpenWA, writes /root/primefleet-openwa.env
  → Panel polls server until running+IPv4
  → Panel fetchFile (Bearer token) → reads OPENWA_API_KEY
  → Panel health-checks http://IP:2785 → binds OpenWA session
```

**No SSH** on the provision path. Secrets move only over Webdock’s authenticated API.

## Env (`app/.env`)

```env
WA_PROVIDER=webdock
WEBDOCK_API_TOKEN=...          # never commit / never paste in chat
WEBDOCK_LOCATION_ID=dk
# Optional:
# WEBDOCK_USER_SCRIPT_ID=123   # pin if Account permission not granted
# WEBDOCK_PROFILE_SLUG=
# WEBDOCK_IMAGE_SLUG=
```

### API token permissions

| Permission   | Need        | Why                                      |
|-------------|-------------|------------------------------------------|
| Provisioning | Read/Write | Custom profile + create server           |
| Servers      | Read/Write | Status, start/stop, **fetchFile**        |
| Account      | Read/Write | Auto-create/update OpenWA user script    |
| Billing      | None        | —                                        |

If you prefer not to grant Account: create the script once in Webdock UI (upload `scripts/vps/webdock-user-openwa.sh`) and set `WEBDOCK_USER_SCRIPT_ID`.

The panel Docker image **must** include `scripts/vps/webdock-user-openwa.sh` (compose builds from repo root). If provision says the script file is missing, rebuild the panel image after `git pull`.

## Security notes

- Result file is `chmod 600` on the VPS; only pullable with your API token.
- Panel never logs the full OpenWA API key.
- Script pulls compose over HTTPS from the public repo raw URL.
- Idempotent: existing Webdock slug on a license → no second VPS create.
- Unpaid grace → Webdock **stop** (destroy needs elevated Webdock rights; not used).

## Test checklist

1. Token in `.env` with permissions above; panel restart
2. Paid license → provision / Instances Retry
3. Instances: Provisioning… (several minutes) → Ready with real IPv4
4. WP Connect QR against that host
5. Confirm Webdock dashboard shows the new custom VPS + script ran
