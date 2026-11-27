---
name: browser-cookies
description: Read the user's Firefox and Chrome/Chromium cookies from local browser profiles to authenticate HTTP requests (curl, API calls, scraping logged-in pages). Use when a request needs the user's logged-in session, when listing/exporting browser cookie databases, or when locating Firefox or Chrome profiles on WSL (Windows browsers) or native Linux.
---

# Browser cookies

Firefox stores cookies in plaintext (`cookies.sqlite`, `moz_cookies` table), so
they can be read with plain Python. Chrome stores values as AES-128-CBC blobs
(`v10`/`v11` prefixed) and they need a key from the login keyring or the
hardcoded `peanuts` fallback; the script handles both. Never print, log, or
commit cookie values; pass them straight into the request that needs them.

## Locate and read

`scripts/cookies.py` auto-detects WSL vs native Linux and finds every Firefox and
Chrome/Chromium profile, including flatpak and snap locations:

- WSL: `/mnt/c/Users/*/AppData/...` for both browsers
- Linux: `~/.mozilla/firefox`, `~/.config/{google-chrome,chromium}` and their
  flatpak/snap equivalents

Start with `--list` and metadata-only output to confirm the profile and see which
hosts/names exist, then request values only when actually making the call:

```sh
python3 scripts/cookies.py --list
python3 scripts/cookies.py --host reddit --format names
python3 scripts/cookies.py --browser chrome --host github --format names
```

With multiple profiles it defaults to the most recently modified; pass
`--profile Default` (a path substring) to override, `--browser chrome|firefox` to
skip the other browser entirely.

## Use the cookies in a request

Capture a `Cookie:` header into a shell variable so the value never reaches the
transcript:

```sh
JAR="$(python3 scripts/cookies.py --host reddit --format header)"
curl -sS -A "$UA" -H "Cookie: $JAR" https://www.reddit.com/api/me.json
```

`--format jar` prints a Netscape cookie file if the target tool prefers
`-b file`; write it under `mktemp` and delete it afterward. The script snapshots
the database (including WAL/SHM) into a `0700` temp dir and removes it on exit.

## Chrome specifics

- `v11` values are encrypted with a per-user secret in the login keyring. The
  script reads it with `secret-tool`; if that is unavailable, locked, or on
  KWallet, pass it yourself: `--secret "$(secret-tool lookup application chrome)"`.
  Without a usable secret, `names` still lists hosts while `header`/`jar` refuse
  to emit a partial set.
- `v10` usually means the hardcoded `peanuts` secret (headless, basic store,
  most CI/container setups) and needs nothing.
- The cipher runs through `openssl` and the keyring lookup through `secret-tool`;
  both are present on a normal Linux desktop. Without `secret-tool`, `v11`
  profiles need `--secret`.
- Chromium M131+ prepends `SHA-256(host_key)` to the plaintext; the script
  strips it, so values come out clean.
- Windows Chrome profiles (reached over WSL) are DPAPI and app-bound encrypted
  and cannot be read here. Ask the user to export those cookies from the
  browser instead.

## Practical notes

- Match the real browser's `User-Agent`. Some sites reject a cookie presented
  with a mismatched UA.
- The header is a flat name=value list, not path-scoped. For multi-domain work
  prefer `--host <domain>` to keep the jar to one site.
- Expired cookies are skipped by default; `--include-expired` keeps them.
- Reading the live DB in place can race with the browser. Always let the script
  make its snapshot; do not point sqlite at the profile directly.
- Treat a session that returns the logged-out version as an expired cookie,
  not as a script failure.
