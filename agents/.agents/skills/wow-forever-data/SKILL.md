---
name: wow-forever-data
description: >
  Fetch and verify WoW Forever (Classic Forever) game data: item stats and
  tooltips, drop sources and drop rates, auction house prices from Umbral
  Market, crafting recipes, quests and NPCs, plus fan-site guides, BiS lists
  and gold-farm numbers. Use for any WoW Forever lookup, gear plan, price
  check, drop-rate question or vault note about WoW Forever.
---

# WoW Forever data

Forever is its own data environment, not Classic Era and not retail. The same
item id usually means a different version of the item, and Forever-only items
use ids 27xxxx-28xxxx (also above 200000). Always use a Forever endpoint or the
wowsims `forever` database, never a plain Classic/retail page or DB.

## Where to look first

| Need | Source |
| --- | --- |
| Item stats, slots, sources, stat scoring in bulk | local wowsims `forever` DB |
| One item's live stats/tooltip | `nether.wowhead.com/forever/tooltip/item/<id>` |
| One item's tooltip + top drop source, reliable | `www.wowhead.com/forever/item=<id>&xml` |
| Full drop table / multiple sources | wowhead Forever item page, `dropped-by` Listview |
| Auction prices, crafting profit, price history | Umbral Market JSON API |
| Per-realm AH listings | BootyBayBroker (secondary; browser) |
| Guides, BiS, gold per hour | fan sites (patterns below) |
| Prior results | vault notes matching `*WoW Forever*`, especially the drop-rate and stat-weight notes |

Check the vault for already-saved drop rates and stat weights before re-scraping.

## Local wowsims database (offline, fastest)

Path: `~/src/wowsims/forever/assets/database/db.json`. Read-only from other
repos; check its git status and commit if stale data matters.

Top-level keys: `items` (~7,900), `randomSuffixes`, `enchants`, `zones`, `npcs`,
`factions`, `consumables`, `spellEffects`, `itemIcons`, `spellIcons`,
`encounters`, `itemEffectRandPropPoints`, `setBonusProcRates`.

Item shape:

```json
{
  "id": 13405, "name": "Wailing Nightbane Pauldrons",
  "type": 3, "armorType": 4, "reqLvl": 52, "phase": 1, "quality": 3,
  "expansion": 1,
  "sources": [{"drop": {"difficulty": 1, "npcId": 10516, "zoneId": 2017}}],
  "scalingOptions": {"0": {"ilvl": 57, "stats": {"0": 14, "2": 14, "22": 3, "27": 448, "36": 6}}}
}
```

`scalingOptions["0"]["stats"]` keys are `proto.Stat` numbers
(`proto/common.proto`): 0 str, 1 agi, 2 sta, 3 int, 4 healing, 5 spell damage,
13 spirit, 17 hit, 18 crit, 19 haste, 21 expertise, 22 defense, 23 block rating,
24 block value, 27 armor, 28 bonus armor, 31 mp5, 32-36 resistances.
Slots follow `type`: 1 head .. 14 ranged (same order as wowhead slots).

Other useful files in `assets/`:

- `database/tooltips.json`, `database/tooltips_extra.json`: parsed tooltips
- `db_inputs/questie_db.json`, `db_inputs/questie_quests.json`: quest data
- `db_inputs/atlasloot_db.json`, `database/item_first_seen.json`
- `db_inputs/wowhead_reforge_stats.json`, `db_inputs/basestats*`

Client addon data is also local under `~/src/wow/_forever_/Interface/AddOns/`:
`OneForAll/Data/Dungeons/*.lua` (instance routes/spawns), `Questie/Database/`,
`AtlasLootContinued/`. Good for dungeon geometry and quest text.

Quick lookup:

```sh
python3 - <<'PY'
import json, os
db = json.load(open(os.path.expanduser('~/src/wowsims/forever/assets/database/db.json')))
byid = {i['id']: i for i in db['items']}
it = byid[13405]
print(it['name'], it['scalingOptions']['0']['ilvl'], it['scalingOptions']['0']['stats'])
PY
```

## Wowhead Forever (live)

Use a browser User-Agent with `curl --compressed`.

### Tooltip JSON (best for one item, quest or NPC)

```sh
UA='Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0'
curl -sS --compressed -A "$UA" \
  'https://nether.wowhead.com/forever/tooltip/item/13405'
curl -sS --compressed -A "$UA" \
  'https://nether.wowhead.com/forever/tooltip/quest/93848'
```

Returns `{name, tooltip}`; strip tags and unescape the HTML for text. Works for
classic ids too, as long as the path has `/forever/`.

**Env trap:** `nether.wowhead.com/tooltip/item/<id>` without `/forever/` returns
the default-env squished retail item (Lightforge Helm as ilvl 13, Wailing
Nightbane with haste/versatility). `?dataEnv=Forever` is a 404. Never use a
numeric `dataEnv` either; `/forever/` is the only correct path.

### XML endpoint (reliable when the HTML page is bot-challenged)

```sh
curl -sS --compressed -A "$UA" \
  'https://www.wowhead.com/forever/item=13405&xml'
```

`item=<id>&xml` (the `&xml` goes after the id, not `/item/<id>&xml`) answers 200
even when the normal HTML page returns 202 with an empty body. It contains
`<name>`, `<level>`, `<quality>`, `<htmlTooltip>` (includes the top
`Dropped by ... Drop Chance: N%` line), `<json>` (structured stats, `sourcemore`
with npc `ti`, name `n`, zone `z`, `bd` boss flag) and `<jsonEquip>`. NPC and
quest `&xml` URLs return 202, so use the tooltip endpoint for those.

### Item page HTML and drop tables

The full drop table lives in the item page as
`new Listview({id: 'dropped-by', data: [...]})`; each row has `name`, `count`,
`outof`, `boss` (and possibly other fields). Rate is `count / outof` per kill.
Parse the `data: [...]` array with a bracket-balanced scan (nested arrays), not a
non-greedy regex. A working snippet is the `parse()` function from the drop-rate
session; the same logic in Python:

```python
import json

def dropped_by(html: str):
    i = html.find("id: 'dropped-by'")
    if i < 0:
        return None
    j = html.find('data: [', i)
    if j < 0:
        return None
    k, depth, in_str, esc = j + 6, 0, False, False
    while k < len(html):
        c = html[k]
        if in_str:
            if esc:
                esc = False
            elif c == '\\':
                esc = True
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c == '[':
            depth += 1
        elif c == ']':
            depth -= 1
            if depth == 0:
                break
        k += 1
    rows = json.loads(html[j + 6:k + 1])
    return [
        {'npc': r.get('name'), 'pct': round(100 * r['count'] / r['outof'], 2)
         if r.get('outof') else None, 'boss': r.get('boss') or 0}
        for r in rows
    ]
```

**Cloudflare / rate limits:** direct `curl` of `www.wowhead.com/forever/item=ID`
often returns `202` and 0 bytes. In a browser page, in-page `fetch` starts
returning `405` after about 40 fetches in a window; opening real tabs dodges the
405 but still earns a human check after about 25-30 pages. Do not run a bulk
scrape casually, and never push through a challenge on the user's own browser
session. For a few items use tooltip/`&xml`; for a full table try the page once
or ask the user, and cache the result in the vault.

Drop-rate caveats:

- wowhead's `boss` flag mislabels some instance bosses as normal mobs (e.g.
  Kirtonos, Dathrohan). Decide boss vs trash from the instance route, not the
  flag.
- Rates are per kill, not per run. A boss attempt is `1/p`; trash needs
  `1/(1-(1-p)^15)` with an explicit kills-per-run assumption. Cap expected runs
  and say the cap.
- Some items have no drop table at all. Mark them unknown instead of guessing;
  an estimated median (17% was used once) must be labelled as estimated.
- `&xml`/tooltip only shows the top source; multiple sources need the Listview.

### Browser MCP fallback

If a wowhead page must be rendered, use the chrome MCP via codemode:
`mcp__chrome__new_page`, `list_pages` (read `pageId` from the `[selected]`
line), `wait_for`, `evaluate_script`, then `close_page` only for tabs you
opened. No `setTimeout` in the sandbox. Prefer `&xml` and tooltip JSON.

## Auction house prices: Umbral Market API

Umbral Market has a free, no-key JSON API for Forever auction houses. Read the
machine reference before coding: `https://umbralmarket.com/forever/developers.txt`
(also `https://umbralmarket.com/forever/openapi.json`, LLMs:
`https://umbralmarket.com/forever/llms.txt`, and a remote MCP server at
`https://umbralmarket.com/forever/mcp`).

Base URL: `https://umbralmarket.com/api/forever/v1`

Rules from the provider:

- Show a visible link **"Data by Umbral Market"** to
  `https://umbralmarket.com/forever` wherever prices appear, and link item names
  to `https://umbralmarket.com/forever/item/{id}`. Include that in vault notes
  whose tables show prices.
- Send a `User-Agent` that names the tool (e.g. `wow-forever-data/1.0`).
- One request per house per hour is enough (Blizzard republishes hourly). For
  many items call `/items` once for the whole house, never loop `/item/{id}`.
  Limit is 200 req/min per IP/endpoint.
- Prices are copper per unit: 10000 copper = 1 gold, 100 copper = 1 silver.
  `minp` lowest buyout, `mkt` market value (cheapest 15% of units), `med`
  median, `qty` units listed, `n` auction count, `chg24` percent vs 24 h ago.
- Do not resell or republish the feed as your own.

### Houses and server sets

`GET /houses?region=eu|us` returns `sets[]` with `set` (A-E), `label`/`ruleset`
(`normal` PvE, `pvp`, `rp`, `rppvp`) and `houses {alliance, horde, neutral}`
(neutral = Blackwater), plus `default_set` and scan times.

For EU (verified 2026-12-21): A PvP (110/113/116), **B PvE, default**
(Alliance 111 / Horde 114 / neutral 117), C Reserved empty (112/115/118), D
Roleplay (119/120/121), E Roleplay PvP (123/124/125).

The user's notes use **EU PvE Alliance** (fresh-start realm
`camwow-eu4-realm-1-pve`): `region=eu&set=B&faction=alliance`, house id 111.
If a request names another realm/faction, fetch `/houses` and pick its set and
house rather than assuming.

### Endpoints

```sh
UA='wow-forever-data/1.0'

# Name -> item id (searches items listed in an AH right now, most sold first)
curl -sS -A "$UA" 'https://umbralmarket.com/api/forever/v1/search?q=thorium+ore&limit=5'

# One item in every house/variant, plus TSM sales stats
curl -sS -A "$UA" 'https://umbralmarket.com/api/forever/v1/item/10620?region=eu'

# Whole house, one call, compact columns; use Accept-Encoding gzip (~30k rows, ~0.5 MB gz)
curl -sS --compressed -A "$UA" \
  'https://umbralmarket.com/api/forever/v1/items?region=eu&set=B&faction=alliance' \
  -o /tmp/um_eu_b_alliance.json

# Recipes (products, quantities, reagents, skill)
curl -sS -A "$UA" \
  'https://umbralmarket.com/api/forever/v1/recipes?profession=blacksmithing'

# Daily history for one item in one house (24h | 7d | 30d | all)
curl -sS -A "$UA" \
  'https://umbralmarket.com/api/forever/v1/history/10620?region=eu&house=111&period=7d'

# Whole-house daily history (all items, up to 90 days, ~1 MB gz)
curl -sS --compressed -A "$UA" \
  'https://umbralmarket.com/api/forever/v1/history?region=eu&house=111'

# Tooltip lines plus the lowest buyout/market value in one house
curl -sS -A "$UA" \
  'https://umbralmarket.com/api/forever/v1/item/1728/tooltip?region=eu&house=111'

# CSV for spreadsheets, up to 50 ids
curl -sS -A "$UA" \
  'https://umbralmarket.com/forever/data/prices.csv?ids=12360,13468,1728&region=eu&realm=pve&unit=gold'
```

`/item/{id}` returns one row per house and variant. Filter to the house and the
plain item (`set == 'B'`, `faction == 'alliance'`, `bkey == ''`); `sfx` names
random suffixes and variants have their own `bkey`. Print prices in gold with
`f"{c/10000:.2f}g"` or the exact coin split.

`/items` rows are positional arrays described by the top-level `fields` list:
`id, bkey, sfx, name, q, icon, cls, sub, ilvl, req, minp, mkt, med, qty, n,
chg24, inv, sold_per_day, sale_rate, avg_sale`. Join by item id with
`/recipes` to get crafting cost and profit. Example filter:

```python
import json
d = json.load(open('/tmp/um_eu_b_alliance.json'))
f = {k: i for i, k in enumerate(d['fields'])}
rows = {r[f['id']]: r for r in d['rows'] if r[f['bkey']] == ''}
r = rows[10620]
print(r[f['name']], r[f['minp']] / 10000, 'g lowest;', r[f['mkt']] / 10000, 'g market')
```

### Scrape fallback

The site's item page is server-rendered and curl-friendly (200 HTML):
`https://umbralmarket.com/forever/item/<id>-<slug>?region=eu&set=B&faction=alliance`.
It includes `.fv-stats` values: `Lowest buyout`, `Market value`, `Median`,
`Available` (units/auctions), `Sold per day`, and the sentence `X costs ... on
the EU PvE Alliance auction house right now`. `/forever/items?...` is an A-Z
item list, not a search; `/forever/search` is 404. Use the API for search.

### BootyBayBroker (per-realm fallback, not primary)

Older notes used it for realm-specific listings. Now curl usually hits a
Cloudflare `Just a moment...` page, so it needs the user's browser. The page
selects the realm/faction; the API it calls is:

`https://bootybaybroker.com/api/items?gameVersion=forever&region=eu&realmId=440484&auctionHouseId=2&limit=50&page=N`

`realmId=440484` is `camwow-eu4-realm-1-pve`, `auctionHouseId=2` is Alliance.
`/api/items` is alphabetical and rate-limits hard (`429` after a few pages), so
pace it and prefer Umbral Market for aggregates. Fields include `itemId`,
`name`, `priceCopper`, `sellPrice`.

## Guides, BiS lists and gold farms

All of these return server-rendered HTML; strip tags before reading (fan sites
rarely block plain `curl` with a browser UA, but do not hammer them either).

| Site | Pattern / use |
| --- | --- |
| WoW Forever BiS lists | `https://wowforeverbislist.com/preraid/<class>/<spec>/` (e.g. `paladin/holy`; note `preraid`, not `preeraid`) |
| Wowhead guides | `https://www.wowhead.com/forever/guide/<slug>` (BiS gear guides; same Cloudflare caveat as item pages) |
| WarcraftMaps | `/item/<id>/<slug>`, `/recipe/<id>/<slug>`, `/dungeon/<slug>`, `/guides/<slug>`, `/classes/<class>/gold-farming`, `/gold/farms/<slug>`, `/auction-house/gold-farms/<slug>?m=eu/normal-alliance`, `/gold/<item-slug>`. `?m=eu/normal-alliance` picks EU Normal Alliance prices; pages include "Estimated Xg/hour" and farm routes. |
| Forever Stacks | `/classes/<class>/<spec>/`, `/farm/<slug>/`, `/farms/`, `/farm-spots/`, `/professions/<prof>/`, `/item/<slug>/` for gold/hr estimates and method details |
| ConquestCapped | `/guides/wow-forever/<guide>/` for AoE farms, gearing and profession guides |
| Classic WoW Forever | `/professions/<prof>/leveling/` buy lists and `/class-changes/<class>/` patch/mechanic notes |
| Endgame Tools | `/en/wow-forever/items/<id>` item/recipe pages |
| Wow Forever atlas | `https://wowforever.gg/en/atlas/knowledge/items/?search=<name>` item lookup |

Readable text one-liner:

```sh
curl -sL --max-time 25 -A 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0' "$URL" |
python3 -c 'import sys,re,html; t=sys.stdin.read(); t=re.sub(r"(?is)<(script|style|nav|footer|header|svg).*?</\1>"," ",t); t=re.sub(r"(?s)<[^>]+>"," ",t); t=html.unescape(t); print(re.sub(r"[ \t]+"," ",re.sub(r"\n\s*\n+","\n",t)))'
```

## When writing vault notes

- Item links: `[Name](https://www.wowhead.com/forever/item=<id>)`. Before saving,
  validate ids/names against the wowsims DB; mismatched names happen when a note
  mixes classic ids with Forever data.
- State the source and date for prices and drop rates. Prices come from a live
  fresh-start realm and move hourly; gold/hr numbers from fan sites are estimates.
- If a note shows Umbral Market prices, include the "Data by Umbral Market" link
  to `https://umbralmarket.com/forever` and link item names to the Umbral item
  page (or at least wowhead Forever item page).
- Record the house used (`EU PvE Alliance` / `region=eu&set=B&faction=alliance`).
- For drop-rate tables, keep the per-kill percent and its source (npc, boss vs
  mob), plus the run-cost assumptions, so the ranking can be re-derived.

## Common traps

- No `/forever/` on a wowhead tooltip or item URL = retail/classic values.
- Forever-only ids (27xxxx/28xxxx) do not exist on classic paths; classic ids on
  default paths silently return the wrong item.
- `/forever/tooltip/item/<id>?dataEnv=Forever` 404s; do not use `dataEnv`.
- Wowhead HTML pages are Cloudflare-protected; `&xml` and `nether` tooltips are
  the reliable paths. Bulk browsing can hand the user a captcha.
- Umbral Market `item/{id}` includes variants and every house; filter `bkey`,
  `set` and `faction` or you will print six wrong prices.
- Umbral Market `/search` finds listed items; an id absent from the API may be
  untraded, not nonexistent. Check wowhead for existence.
- BootyBayBroker curl hits Cloudflare; do not mistake the challenge page for an
  empty auction house.
- `wowsims/forever` is another repo; read only unless this session is rooted
  there.
