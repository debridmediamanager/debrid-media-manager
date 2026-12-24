# Newznab Aggregator Endpoint (Sponsor Indexer)

Base URL: `https://debridmediamanager.com/api/newznab` · API Path: `/api` · setup page: `/newznab`

DMM answers as a single Newznab indexer for sponsors' own Prowlarr / Sonarr / Radarr /
SABnzbd, backed by a server-side fleet of upstream Usenet indexers. The response never
reveals which upstreams exist: an upstream `link` carries the operator's API key in its
`&r=` parameter, and even a bare qualified release id names the accounts DMM pays for —
so release ids are encrypted, enclosures point back at this endpoint, and no upstream
field is copied through. Every served NZB is rebuilt from a whitelist so per-download
indexer watermarks never leave the server.

Entry point: `src/pages/api/newznab/api.ts`. Supporting modules under
`src/services/newznab/`.

## Client configuration

| Field    | Value                                        |
| -------- | -------------------------------------------- |
| URL      | `https://debridmediamanager.com/api/newznab` |
| API Path | `/api` (the \*arr default)                   |
| API Key  | The sponsor's DMM API key from gatekeeper    |

AIOStreams takes URL and API path as one `Newznab URL` (`…/api/newznab/api`, under
`Custom`). It requests `limit` = the caps max and, unless its `Paginate Results` option
(Advanced mode only) is on, never asks for a second page; with it on it fetches up to its
instance's max pages (5 by default), each one a search against the per-key limit. The
setup page at `/newznab` says this.

Auth reads `apikey=` from the query string first (the Newznab convention — every \*arr
sends it there) and falls back to an `x-api-key` header. The key resolves through
`Sponsors.dmmApiKey` with a live sponsorship check, mirroring `api/zurg/auth.ts`
semantics: an unknown key and a lapsed sponsorship answer differently on purpose, so a
lapsed sponsor doesn't keep re-copying a "working" key forever.

## Operations (`t=`)

| `t`        | Auth | Purpose                                                                                                                                 |
| ---------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `caps`     | none | Capabilities XML. Unauthenticated because Prowlarr fetches caps before it has been given a key. `Cache-Control: public, s-maxage=3600`. |
| `search`   | key  | Free-text search (`q`, `cat`, `limit`, `offset`).                                                                                       |
| `tvsearch` | key  | TV search (`q`, `tvdbid`, `imdbid`, `season`, `ep`).                                                                                    |
| `movie`    | key  | Movie search (`q`, `imdbid`).                                                                                                           |
| `get`      | key  | Fetch one NZB by the opaque `id` token from a search result.                                                                            |

Query normalization (`normalizeSearchQuery` in `src/services/newznab/search.ts`):
`imdbid` loses its `tt` prefix unconditionally — some upstreams return zero results for
the prefixed form and the right ones for bare digits, which reads as a broken indexer
rather than a malformed query. `limit` caps at 100 (matching caps), malformed params are
dropped rather than forwarded. The upstreams are asked for 100 each whatever the client's
`limit`, so the cached merged set stays pageable past the cap with `offset`. The cap was
10 for a while, on the assumption that every client pages; some ask for `limit` = the caps
max with paging off, and saw only the first 10 of a merged set that ran to hundreds.

## Errors — Newznab XML, HTTP 200

Errors are `<error code="…" description="…"/>` documents with **HTTP 200** (except rate
limits, below). Several clients treat any non-200 as an unreachable indexer without
reading the body, and SABnzbd shows the description when a grab fails — a 502 with a
JSON body reads to it as a corrupt download.

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| 100  | Incorrect user credentials (missing/unknown key)                                          |
| 101  | Sponsorship no longer active                                                              |
| 202  | No such function (unknown `t`; also the body of the 405 for non-GET)                      |
| 300  | No such item / release could not be downloaded                                            |
| 500  | Request limit reached (sent with **HTTP 429** + `Retry-After`)                            |
| 900  | Unknown error (top-level catch — a Next.js 500 is an HTML page, said in-protocol instead) |
| 910  | Function not available (`NEWZNAB_TOKEN_SECRET` unset — the endpoint fails closed)         |

Rate-limit refusals are the one deliberate exception to "always 200": they answer HTTP
429 **and** carry the Newznab error-500 body, so clients that honor status codes back
off and clients that only parse bodies still get the standard limit document. They must
never be JSON — an \*arr logs a JSON 429 as a broken indexer instead of backing off,
which is why this route is not wrapped in `withIpRateLimit`.

## Rate limits

Configured in `RATE_LIMIT_CONFIGS` (`src/services/rateLimit/configs.ts`, re-exported by
`middlewareRateLimiter.ts`), enforced via `checkRateLimitFor` (`withRateLimit.ts`) —
Redis sliding windows shared across the swarm instances, in-memory per-instance
fallback. The setup page at `/newznab` renders these same values rather than repeating
them, so the table below is the only copy that can go stale.

| Bucket           | Limit     | Keyed on                                                                                                                                            |
| ---------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `newznabIp`      | 25 / 10s  | client IP, before auth — the cheap reject; wider than the app default because a Sonarr interactive season search bursts faster than 5/s from one IP |
| `newznabSearch`  | 30 / min  | `sponsor:<shortId>`                                                                                                                                 |
| `newznabGrab`    | 15 / min  | `sponsor:<shortId>`                                                                                                                                 |
| `newznabGrabDay` | 250 / day | `sponsor:<shortId>`                                                                                                                                 |

Keying on `shortId` rather than the key string means a gatekeeper key reset does not
reset the budget, and one sponsor's whole \*arr farm shares one budget.

`GET /api/newznab/usage` (sponsor token in `x-dmm-sponsor`, `newznabUsage` 10/min per IP)
answers `{ grabs: { used, limit, windowSeconds, freesAt } }` for `newznabGrabDay`, read
with `peekRateLimitFor`, which counts what `check` keeps and writes nothing. `/newznab`
shows it as "N of 250 grabs used in the last 24 hours". The window rolls, so `freesAt`
(when a full budget next admits a grab) comes from the member that has to age out, not
from midnight. A rejection by the burst or daily grab bucket takes no slot in that
bucket. The burst check still runs first. The refusing bucket reports when the next
slot opens in `Retry-After` and `X-RateLimit-Reset`. Previously recorded retries expire
with their original window.

## Opaque release ids

`src/services/newznab/opaqueId.ts`. A release id is `${prefix}\n${nativeId}` encrypted
with AES-256-GCM under keys HKDF-derived from `NEWZNAB_TOKEN_SECRET`, with a
**synthetic IV**: the first 12 bytes of `HMAC-SHA256(ivKey, plaintext)` (SIV-style).
The token is `base64url(iv ‖ ciphertext ‖ tag)`.

Determinism is load-bearing, not cosmetic: the token doubles as the RSS `<guid>`, and
the \*arrs dedupe releases by guid across RSS syncs — a token that changed per response
would make every sync look like a feed of brand-new releases. Determinism leaks only
equality, which is exactly what a guid is for. `decryptReleaseId` additionally
re-derives the IV and compares it, so a non-canonical token under the same key is
rejected — one release, one guid, ever.

Consequence of the scheme being stateless: rotating `NEWZNAB_TOKEN_SECRET` invalidates
every guid and enclosure URL the \*arrs have stored.

## Search flow

`runSearch` in `src/services/newznab/search.ts`:

1. Cache check (below). Fresh entry → page and return, zero upstream calls, unless the
   entry is missing an upstream (see **Sets missing an upstream** below).
2. Fan out one URL per enabled upstream (the `NewznabIndexer` table, or the
   `NEWZNAB_INDEXERS` env JSON while that table is empty; see **Indexer configuration**) through `fanOut` from `services/nzb2rd.ts` —
   best-effort parallel; one refusal never empties the result. Upstreams are always
   asked for a full page of 100 regardless of the client's `limit`, so a small request
   cannot poison the cache with an unpageable set.
3. Per-upstream outbound pacing: an indexer configured with `pacing` is checked against
   its own limiter bucket _before_ being included and skipped for this query when over
   budget — checked before, not after, because some upstreams answer a burst with their
   own "Request limit reached", which Sonarr turns into a 24h backoff. A skip takes no
   slot (`countRefused: false`, as for `grabLimit`), so the budget reopens as admitted
   calls age out. Skips used to count, and with fan-outs at several times the budget the
   window never emptied: one paced upstream received almost no searches for two weeks.
4. Merge by id, first seen kept, **never by name**: every posting of a release stays in
   the feed with its own guid, pubDate and size. Sonarr and Radarr blocklist a failed
   grab only for the same indexer and the exact same publish date
   (`ReleaseComparer.SameNzb`), so a second posting is what they fall back to when the
   first one's articles are gone. The Usenet tab still folds same-name rows into one.
5. Rewrite every item: `guid` = encrypted token (`isPermaLink="false"`), `enclosure`
   pointing at this endpoint's own `t=get` carrying the **caller's** apikey (SAB/NZBGet
   fetch enclosures verbatim with no auth of their own; an unauthenticated `t=get`
   would let a leaked token drain grab budgets), `newznab:attr` whitelist of `size` and
   `category` only, `pubDate` passed through or omitted — never fabricated. The
   enclosure origin comes from `NEWZNAB_PUBLIC_BASE`, never the request's Host header
   (stored and replayed by the \*arr for days; spoofable).
6. Cache the full merged pre-offset set (even when empty) with the prefixes of the
   upstreams that gave no answer, slice by `offset`/`limit`.

A targeted search (`q`, `imdbid` or `tvdbid` present) is paged in an order set by
`cleanNamesFirst` (`src/services/newznab/order.ts`): clean release names first, then
reposts, then raw-subject posts, each group in merged order (a stable sort). A raw-subject
post's title is an unprettified Usenet subject line, told by a part counter (`[01/48]`) or
a quoted file name; clients parse it badly. A repost carries a reposter tag after the
group (`-GRP-AsRequested`, `-GRP-FTP`) and counts as one only when the same title without
the tag, compared by `releaseDedupKey`, is also in the set; otherwise it is the only copy
and stays among the clean names. The tags are the ones Sonarr and Radarr strip in
`ReleaseGroupParser.cs` (`CleanReleaseGroupRegex`), plus `FTP`. Nothing is dropped. The
order is applied at page time, not when the set is cached, so entries cached before it
existed are served in it too, and it is a pure function of the cached set, so paging with
`offset` sees each item once. Untargeted queries are RSS syncs, which the \*arrs read as
"what is new", and keep the merged order.

A TV search by `imdbid` or `tvdbid` leaves out one upstream's part of the answer when
its posts name six or more shows and no word runs through half of them
(`withoutIgnoredIds`, `src/services/newznab/ignoredIds.ts`). An upstream that does not
know the id answers as if none had been sent: every recent post of that season and
episode, of every show. A client trusts an id search to be about the id, and a zurg
took `Lets.Go.S01E26` for Must Date the Playboy! from such an answer. The posts of one
show share a word however they are spelled (a translated title, fansub group prefixes),
so those stay. Like the order, it is applied at page time.

Total upstream outage falls back to a stale cache entry rather than answering empty —
an \*arr reads an empty feed as "these releases are gone".

## Search cache

`src/services/database/newznabApiCache.ts`, generic Cache KV table, prefix `nzbapi:v1:`.
The key is the sorted normalized params **excluding** `limit`/`offset` — the entry holds
the full merged set, so every page of a result is served from the one entry the first
page wrote.

TTL is computed **at read time** from the newest `pubDate` in the cached set (so tier
tuning takes effect on deploy for existing entries), on the theory that the newest
pubDate measures how recently releases for this content are still being posted:

| Newest release posted | TTL    |
| --------------------- | ------ |
| < 30 days             | 12 h   |
| 30–90 days            | 3 d    |
| 90 days – 1 year      | 7 d    |
| 1–3 years             | 21 d   |
| > 3 years             | 45 d   |
| no parseable pubDates | 24 h   |
| empty result set      | 1 h    |
| empty episode search  | 10 min |

One cap on top: a query naming no title and no id (no `q`/`imdbid`/`tvdbid`) is an \*arr
RSS sync — "what's new" — whose results are always freshly posted, so the age tiers
alone would hold it for 12h and every sponsor would see new releases half a day late.
Those reads are capped at 15 minutes (`RSS_TTL_MS`).

An episode search is a `t=tvsearch` naming an `ep`. zurg asks one every 2 to 10 minutes
in the 48 hours after the episode airs, so nothing found keeps 10 minutes there, not an hour.

A film search by IMDb id is kept longer than its TTL: for up to 7 days
(`FRESH_ID_TTL_MS`), nothing found included, as long as no post naming that film has
appeared since it was cached. The cron reads every upstream's newest film posts each
quarter hour (`sweepFreshPosts`; a page that does not reach back to the last read is
followed by the next) and records, under `nzbfresh:v1:imdb:<id>`, when a post last named
each film; RSS syncs from clients add what they see. The watch's start and last read are
kept under `nzbfresh:v1:swept`: an answer cached before the watch began, or read while it
is more than an hour late, keeps its ordinary TTL, and a post dated up to two hours before
an answer still counts as newer than it. Shows are not kept this way: some upstreams name
no TheTVDB id on their TV posts, so a new episode there would go unseen.

The same watch cuts a film's tier short: an answer still inside its TTL is not served
once a post naming the film is newer than it (with the same two hours of slack) and newer
than every result it holds. The search goes upstream instead. A tier holds an answer about
an old film for weeks, and that post is the one a fetcher searching for the film waits for.
While the watch is more than an hour late, answers keep to their tiers.

### Sets missing an upstream

A fan-out leaves an upstream out when it is over its pacing budget, and tolerates one
that fails, so many sets are cached without one or two upstreams. Measured in production,
fan-outs ran at about five times one paced upstream's budget, so it is left out of about 4
in 5 even with skips taking no slot, and another upstream answered 429 to every call for
over an hour. The entry records those upstreams by prefix (`missing`). An
upstream that answered with zero results is not missing.

A read of a fresh entry (or one kept by the fresh-post watch) that is missing upstreams,
more than `REFILL_AFTER_MS` (1 hour) after one was last asked, asks **only those**,
still through pacing, merges what they answer into the cached set, and writes the entry
back with whatever is still missing. The write happens even when nothing answered,
because the row's write time is what dates the next try. That limits a refusing
upstream to one extra call per entry per hour. The upstreams that already answered are
never asked again for that entry. A short TTL for partial sets would re-run the whole
fan-out every hour for most entries and spend the daily allowances of the upstreams that
already answered.

The merge keeps the fan-out's own time (`cachedAt` in the value) because Prisma moves the
row's `updatedAt` on every write. TTL and the fresh-post watch read `cachedAt`, so a
merge extends neither. A missing prefix no longer configured (or disabled) is ignored, and
dropped at the next write. Entries written before this was recorded carry no `missing`
and read as complete. An entry that has gone stale is fanned out to every upstream as
before, and the stale fallback is unchanged.

## Grab flow (`t=get`)

1. Decrypt the token; any tamper or garbage → error 300.
2. Per-key grab limits (both buckets).
   Then a posting an nzb2rd job already found without its articles (a `failed` marker
   saying `missing from every configured news server`) is swapped for the first other
   posting of the release, as a search recorded it (`services/usenetCopies.ts`), that is
   not known dead and whose prefix is a configured upstream. The steps below run for that
   copy (its store key, its indexer's grab cap), and it goes out under the requested
   token. One log line names both.
3. **Read-through NZB store** (`src/services/newznab/store.ts`): a hit serves the
   stored, already-cleaned NZB — zero upstream calls, and it works even if the upstream
   indexer is dead or has been removed from the config (which is why the store check
   precedes indexer resolution).
4. Miss: resolve the indexer by prefix. An indexer configured with `grabLimit`
   (`{rateLimit, windowSeconds}`) is checked against a sliding window shared by every
   sponsor, for an upstream download allowance DMM shares with other consumers. Over
   it the grab answers error 300, not 429: a `Request limit reached` benches all of
   DMM in an \*arr when only one upstream is out, while a failed release sends it on
   to the next. Refusals take no slot (`countRefused: false`), so the cap reopens as
   admitted grabs age out. Before returning 300 the handler can try one matching
   posting on another enabled upstream under that upstream's own cap.
5. `fetchNzbFrom` (keeps the HTTP-200
   error-envelope check and redirect-following from `services/nzb2rd.ts`), sanitize,
   write the cleaned XML to the store best-effort (a write failure logs and still
   serves), serve.
6. Response: `Content-Type: application/x-nzb`, RFC-5987 dual-filename
   `Content-Disposition`, and `X-Nzb-Removed`: `identifying metadata` when sanitization
   took something off, else `-`. Never what: that would describe the upstream. When the release has other postings, the served NZB carries
   `<meta type="x-dmm-alternates">token1,token2</meta>` in its `<head>` (one is made
   when absent): their grab tokens, never qualified ids, dead ones last, for nzb2rd's
   SABnzbd `addfile` to fetch in turn through `/api/nzb2rd/download`, which takes a
   token as its `id` and always answers with tokens, whoever asks. It is added after sanitizing and never stored; a sanitize pass
   drops it. Grab failures answer error 300 with a generic description —
   the underlying error names the upstream, which is exactly what this endpoint
   withholds; the real message is logged server-side.

### Recovery on a missing posting or exhausted upstream

For each item on a served page, `services/newznab/grabRecovery.ts` remembers up to
eight other postings with the **same title and positive byte count** from the full
filtered answer, including cached answers. These mappings last one hour in Redis
with a local memory fallback. They are separate from the uploader's list of
postings because the Newznab feed can query more indexers.

An upstream Newznab error 300 marks that posting missing for an hour. A stored
NZB still takes priority. Timeouts and other errors do not set a marker. A missing
posting or a full upstream grab budget allows one replacement attempt, skipping
disabled, known dead and recently missing postings. A full budget also excludes
that upstream. The attempt uses the replacement's store key, identifier, allowance,
cleaning and takedown checks. The sponsor spends one grab for the request.
Without a usable copy, the client still gets the usual error 300.

The store is an object store reached over Backblaze B2's native HTTP API (hand-rolled
over `fetch`, no SDK dependency — token auth, no request signing). Objects are keyed
`nzb/<prefix>/<encoded nativeId>.nzb`; only the **cleaned** artifact is ever written,
so the watermarked upstream original never exists at rest anywhere. Missing `B2_*` env
cleanly disables the store: both entry points return miss/failure without a network
call and every grab falls through to the upstream fetch. Any store failure degrades to
a cache miss — a storage outage never fails a grab. A small metadata entry per stored
release lives in the Cache KV under `nzbstore:v1:` (sizes, counts, what was removed,
fetch count).

## NZB sanitization

`src/utils/nzbSanitize.ts` — a whitelist rebuild, not a strip-list (see the module
docstring for the measured watermarks that motivated it). For this endpoint it also
preserves the `name`/`title` (normalized to `name`) and `password` head metas (not
`category`, whose wording names the upstream) — per-release rather than per-download, and the password meta is load-bearing for
upstreams that serve header-encrypted RAR releases with the password in the NZB — and
flags (never drops) files whose summed segment bytes fall under 4 KB
(`plantedSuspects`): a genuine Usenet file is never that small; a planted one-segment
watermark article is.

## Module map

| File                                       | Purpose                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `src/pages/api/newznab/api.ts`             | Dispatch, auth wiring, rate limits, grab flow                          |
| `src/services/newznab/auth.ts`             | `apikey`/header → sponsor lookup, 100 vs 101                           |
| `src/services/newznab/search.ts`           | Normalization, cache, fan-out, pacing, item rewrite                    |
| `src/services/newznab/order.ts`            | Clean names before reposts and raw-subject posts on targeted pages     |
| `src/services/newznab/ignoredIds.ts`       | Drops an upstream that ignored a show id and answered with every show  |
| `src/services/newznab/indexers.ts`         | `NewznabIndexer` table (env JSON fallback) → upstream list             |
| `src/pages/api/newznab/admin.ts`           | Admin API: list, add, change indexers (`ADMIN_TOKEN`)                  |
| `src/pages/admin/newznab.tsx`              | Admin page for the indexers                                            |
| `src/services/newznab/opaqueId.ts`         | Deterministic encrypted release ids                                    |
| `src/services/newznab/xml.ts`              | Hand-rolled caps / RSS / error writers                                 |
| `src/services/newznab/store.ts`            | B2 read-through store for cleaned NZBs                                 |
| `src/services/database/newznabApiCache.ts` | Age-scaled search cache                                                |
| `src/pages/newznab.tsx`                    | Sponsor setup page (client gate is cosmetic; the API is the real gate) |

## Indexer configuration

The upstreams live in the `NewznabIndexer` table and are edited at `/admin/newznab` with
`ADMIN_TOKEN` as a bearer token. Each instance reads the table at most every 30 s
(`loadUpstreamIndexers`); the instance that saves clears its copy at once. If the database
cannot be read, the last list read stays in use. While the table has **no rows at all**,
the `NEWZNAB_INDEXERS` env JSON applies, so the first row saved replaces that whole list.

- A row's `prefix` is part of every opaque release id the indexer produced, so it is set
  once and never changes, and rows are disabled rather than deleted: a new server must
  never take an old prefix. A disabled indexer is neither searched nor grabbed from; NZBs
  already in the store are still served.
- API keys go in and never come out: the admin API answers with the last three
  characters only. An empty key field on a change keeps the stored key.
- **In title-page Usenet search** (`mediaPage`) also makes a row one of the indexers the
  Usenet section of a title page searches (`loadIndexers()` in `services/nzb2rd.ts`),
  independent of the feed's own **In the Newznab feed** (`enabled`).
- A stored key only goes to the server it was saved for: moving an indexer to another
  origin needs the key typed again (a keyless indexer drops its stored key instead), and
  URLs must be `https`, since the key rides in every request's query string.

For AnimeTosho, use `https://feed.animetosho.net/api/newznab` with `keyless` enabled.
Its generic `/api` feed also lists torrent-only entries. The dedicated endpoint lists
NZBs and serves them at `/nzb/<numeric id>`. The usual `t=get` returns error 203.

## Environment

`ADMIN_TOKEN` (every admin page's bearer token; unset ⇒ the admin APIs answer 401),
`NEWZNAB_INDEXERS` (fallback while the table is empty: JSON array of `{prefix, name, url, apiKey, keyless?, pacing?, grabLimit?}` —
`url` is the full API endpoint including any non-standard api path),
`NEWZNAB_TOKEN_SECRET` (64 hex chars; unset ⇒ the endpoint answers 910),
`NEWZNAB_PUBLIC_BASE`, `B2_KEY_ID` / `B2_APP_KEY` / `B2_BUCKET` (optional — store
disabled without them). Documented with rationale in `.env.example`.

## Tests

`src/test/api/newznabApi.test.ts` (endpoint behavior — including the identity-stripping
regression that greps a whole response for upstream hostnames, keys and id prefixes),
`src/test/services/newznab{OpaqueId,Indexers,Xml,RateLimit,Store,ApiCache,Order}.test.ts`,
`src/test/pages/newznab.test.tsx`, plus the parser/sanitizer additions in
`src/services/nzb2rd.test.ts` and `src/utils/nzbSanitize.test.ts`.
