#!/usr/bin/env python3
"""Read Firefox and Chrome/Chromium cookies from local profiles (native Linux or WSL).

Firefox stores values in plaintext. Chrome's are AES-128-CBC blobs whose key is
derived with a single PBKDF2-SHA1 round from the keyring's "Safe Storage" secret
or the hardcoded "peanuts" fallback; the cipher is done through the openssl CLI
to stay dependency-free. Values are only printed when the caller explicitly asks
for a format that contains them.
"""

import argparse
import glob
import hashlib
import os
import platform
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

CHROME_IV = b" " * 16
CHROME_SALT = b"saltysalt"
CHROME_EPOCH_OFFSET = 11644473600  # seconds from 1601-01-01 to 1970-01-01


def is_wsl():
    return "microsoft" in platform.uname().release.lower() or os.path.isdir(
        "/mnt/c/Windows"
    )


def firefox_databases():
    """Return (browser, profile_dir, cookies.sqlite) for every Firefox profile."""
    home = os.path.expanduser("~")
    patterns = []
    if is_wsl():
        patterns.append("/mnt/c/Users/*/AppData/Roaming/Mozilla/Firefox/Profiles/*")
    patterns += [
        f"{home}/.mozilla/firefox/*",
        f"{home}/snap/firefox/common/.mozilla/firefox/*",
        f"{home}/.var/app/org.mozilla.firefox/.mozilla/firefox/*",
    ]
    found = []
    for pattern in patterns:
        for profile in glob.glob(pattern):
            db = os.path.join(profile, "cookies.sqlite")
            if os.path.exists(db):
                found.append(("firefox", profile, db))
    return found


def chrome_db(profile):
    """Chrome 96+ keeps cookies under Network/, older versions at the root."""
    for rel in ("Network/Cookies", "Cookies"):
        db = os.path.join(profile, rel)
        if os.path.exists(db):
            return db
    return None


def chrome_databases():
    """Return (browser, profile_dir, db) for every Chrome/Chromium profile."""
    home = os.path.expanduser("~")
    roots = [
        f"{home}/.config/google-chrome",
        f"{home}/.config/chromium",
        f"{home}/.var/app/com.google.Chrome/config/google-chrome",
        f"{home}/.var/app/org.chromium.Chromium/config/chromium",
        f"{home}/snap/chromium/common/chromium",
    ]
    if is_wsl():
        roots += glob.glob(
            "/mnt/c/Users/*/AppData/Local/Google/Chrome/User Data"
        ) + glob.glob("/mnt/c/Users/*/AppData/Local/Chromium/User Data")
    found = []
    for root in roots:
        for profile in glob.glob(os.path.join(root, "*")):
            db = chrome_db(profile)
            if db:
                found.append(("chrome", profile, db))
    return found


def find_databases(browser):
    found = []
    if browser in ("auto", "firefox"):
        found += firefox_databases()
    if browser in ("auto", "chrome"):
        found += chrome_databases()
    return found


def pick_profile(profiles, selector, kind):
    if not profiles:
        sys.exit(f"no {kind} cookie databases found")
    if selector:
        matches = [p for p in profiles if selector in p[1]]
        if not matches:
            sys.exit(f"no profile matching {selector!r}")
        if len(matches) > 1:
            listing = "\n".join(f"  {p[1]}" for p in matches)
            sys.exit(f"profile {selector!r} is ambiguous:\n{listing}")
        return matches[0]
    return max(profiles, key=lambda p: os.path.getmtime(p[2]))


def snapshot(db):
    """Copy the DB and its WAL/SHM sidecars to a private temp dir.

    The browser holds the originals open; reading them in place can fail or race.
    """
    tmp = tempfile.mkdtemp(prefix="browser-cookies-")
    os.chmod(tmp, 0o700)
    dest = os.path.join(tmp, os.path.basename(db))
    shutil.copy2(db, dest)
    for sidecar in ("-wal", "-shm"):
        if os.path.exists(db + sidecar):
            shutil.copy2(db + sidecar, dest + sidecar)
    return tmp, dest


def as_text(raw):
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1")


def firefox_expiry(value):
    """Firefox 142 (cookie schema 16) moved expiry from seconds to milliseconds."""
    seconds = int(value or 0)
    while seconds > 10**11:  # 10^11 s is past year 5000, so only ms/us land here
        seconds //= 1000
    return seconds


def read_firefox_rows(db, host):
    query = (
        "SELECT host, name, value, path, expiry, isSecure, isHttpOnly "
        "FROM moz_cookies"
    )
    params = ()
    if host:
        query += " WHERE host LIKE ?"
        params = (f"%{host}%",)
    con = sqlite3.connect(db)
    try:
        rows = con.execute(query, params).fetchall()
    finally:
        con.close()
    return [
        {"host": h, "name": n, "value": v or "", "path": p,
         "expires": firefox_expiry(e),
         "secure": bool(s), "http_only": bool(o)}
        for h, n, v, p, e, s, o in rows
    ]


def read_chrome_rows(db, host):
    query = (
        "SELECT host_key, name, value, encrypted_value, path, expires_utc, "
        "is_secure, is_httponly FROM cookies"
    )
    params = ()
    if host:
        query += " WHERE host_key LIKE ?"
        params = (f"%{host}%",)
    con = sqlite3.connect(db)
    try:
        rows = con.execute(query, params).fetchall()
    finally:
        con.close()
    out = []
    for host_key, name, value, enc, path, expires, secure, http_only in rows:
        expires = int(expires or 0)
        out.append({
            "host": host_key,
            "name": name,
            "value": None if enc else (
                as_text(value) if isinstance(value, bytes) else value or ""
            ),
            "enc": enc or b"",
            "path": path,
            # Chromium uses INT64_MAX for session cookies.
            "expires": 0 if expires > 2**62
            else max(expires // 1_000_000 - CHROME_EPOCH_OFFSET, 0),
            "secure": bool(secure),
            "http_only": bool(http_only),
        })
    return out


def derive_key(secret):
    return hashlib.pbkdf2_hmac("sha1", secret.encode("utf-8"), CHROME_SALT, 1, 16)


def aes_cbc_decrypt(key, blobs):
    """Decrypt AES-128-CBC blobs with the fixed all-spaces IV, in one openssl call.

    Each blob gets a throwaway IV block in front of it, so the whole set can go
    through as a single CBC stream (one process per cookie would be slow) while
    every blob's first block still chains to the IV rather than to the previous
    blob's ciphertext.
    """
    if not blobs:
        return []
    proc = subprocess.run(
        ["openssl", "enc", "-aes-128-cbc", "-d", "-nopad",
         "-K", key.hex(), "-iv", CHROME_IV.hex()],
        input=b"".join(CHROME_IV + blob for blob in blobs),
        capture_output=True,
    )
    if proc.returncode != 0:
        sys.exit(f"openssl failed: {proc.stderr.decode(errors='replace').strip()}")
    out, pos, plain = proc.stdout, 0, []
    for blob in blobs:
        plain.append(out[pos + 16:pos + 16 + len(blob)])
        pos += 16 + len(blob)
    return plain


def strip_host_hash(host, plain):
    """Drop the SHA-256(host_key) prefix Chromium M131+ puts on every value."""
    digest = hashlib.sha256(host.encode("utf-8")).digest()
    return plain[len(digest):] if plain[:len(digest)] == digest else plain


def unpad(padded):
    if not padded:
        return None
    n = padded[-1]
    if not 1 <= n <= 16 or padded[-n:] != bytes([n]) * n:
        return None
    return padded[:-n]


def keyring_secrets():
    """'Safe Storage' secrets from the login keyring, if one is reachable."""
    secrets = []
    for app in ("chrome", "chromium"):
        try:
            proc = subprocess.run(
                ["secret-tool", "lookup", "application", app],
                capture_output=True, text=True, timeout=10,
            )
        except (FileNotFoundError, subprocess.TimeoutExpired):
            continue
        secret = proc.stdout.rstrip("\n")
        if proc.returncode == 0 and secret:
            secrets.append(secret)
    return secrets


def decrypt_chrome(rows, secret_override):
    """Fill in row["value"] for encrypted rows; undecryptable ones stay None.

    v10 means the hardcoded "peanuts" secret, v11 the keyring one, but builds
    differ and a wrong secret is detectable (CBC padding must check out), so try
    each candidate in order and keep the first that unpads cleanly.
    """
    candidates = [secret_override] if secret_override else []
    fallback = keyring_secrets() + ["peanuts"]
    groups = {}
    for index, row in enumerate(rows):
        enc = row.get("enc") or b""
        if not enc:
            continue
        tag = enc[:3]
        if tag in (b"v10", b"v11"):
            groups.setdefault(tag, []).append(index)
        elif tag == b"v20":
            sys.exit(
                "cookies use Windows app-bound encryption (v20), which only "
                "Chrome can unlock; export them from the browser instead"
            )
        else:
            row["value"] = as_text(enc)

    for indices in groups.values():
        blobs = [rows[i]["enc"][3:] for i in indices]
        for secret in candidates + fallback:
            unpadded = [unpad(p) for p in aes_cbc_decrypt(derive_key(secret), blobs)]
            if all(u is not None for u in unpadded):
                for i, plain in zip(indices, unpadded):
                    rows[i]["value"] = as_text(
                        strip_host_hash(rows[i]["host"], plain)
                    )
                break


def format_names(rows):
    print("host\tname\texpiry\tsecure\thttpOnly\tvalueLen")
    for row in rows:
        print("\t".join([
            row["host"], row["name"], str(row["expires"]),
            str(row["secure"]), str(row["http_only"]),
            str(len(row["value"])) if row["value"] is not None else "-",
        ]))


def format_header(rows):
    print("; ".join(f"{row['name']}={row['value']}" for row in rows))


def format_jar(rows):
    print("# Netscape HTTP Cookie File")
    for row in rows:
        domain = row["host"]
        if row["http_only"]:
            domain = "#HttpOnly_" + domain
        include_sub = "TRUE" if row["host"].startswith(".") else "FALSE"
        print("\t".join([
            domain, include_sub, row["path"], "TRUE" if row["secure"] else "FALSE",
            str(row["expires"] or 0), row["name"], row["value"],
        ]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", help="substring filter on the cookie host")
    parser.add_argument("--profile", help="profile path substring to select")
    parser.add_argument(
        "--browser", choices=("auto", "firefox", "chrome"), default="auto",
        help="chrome covers Chrome, Chromium and its flatpak/snap builds",
    )
    parser.add_argument(
        "--format", choices=("names", "header", "jar"), default="names",
        help="names lists metadata only; header/jar include values",
    )
    parser.add_argument(
        "--secret",
        help="Chrome 'Safe Storage' secret, for KWallet or a locked keyring",
    )
    parser.add_argument("--include-expired", action="store_true")
    parser.add_argument("--list", action="store_true", help="list profiles and exit")
    args = parser.parse_args()

    profiles = find_databases(args.browser)
    if args.list:
        for kind, profile, db in sorted(profiles, key=lambda p: p[1]):
            print(f"{kind}\t{profile}\t{time.ctime(os.path.getmtime(db))}")
        return

    label = "browser" if args.browser == "auto" else args.browser
    kind, profile, db = pick_profile(profiles, args.profile, label)
    tmp, snapshot_path = snapshot(db)
    try:
        if kind == "firefox":
            rows = read_firefox_rows(snapshot_path, args.host)
        else:
            rows = read_chrome_rows(snapshot_path, args.host)
            decrypt_chrome(rows, args.secret)
        now = int(time.time())
        if not args.include_expired:
            rows = [r for r in rows if r["expires"] == 0 or r["expires"] > now]
        rows.sort(key=lambda r: (r["host"], r["name"]))
        undecrypted = [r for r in rows if r["value"] is None]
        if undecrypted:
            if profile.startswith("/mnt/c/"):
                hint = (
                    "this is a Windows Chrome profile (DPAPI and app-bound "
                    "encryption); export the cookies from the browser instead"
                )
            else:
                hint = (
                    "pass --secret \"$(secret-tool lookup application chrome)\" "
                    "if the profile uses the login keyring"
                )
            print(
                f"# could not decrypt {len(undecrypted)} cookie(s): {hint}",
                file=sys.stderr,
            )
            if args.format != "names":
                sys.exit("refusing to emit an incomplete cookie set")
        print(f"# {kind} {profile} (wsl={is_wsl()})", file=sys.stderr)
        {"names": format_names, "header": format_header, "jar": format_jar}[
            args.format
        ](rows)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
