# MCP server

DMM is a [Model Context Protocol](https://modelcontextprotocol.io) server at
`https://debridmediamanager.com/mcp`. An AI assistant connected to it can search
DMM's releases, check what is cached and manage your Real-Debrid, TorBox or
AllDebrid library.

It is for sponsors: every request needs your DMM API key, and stops working the
moment the sponsorship lapses. Get the key on
[gatekeeper](https://gatekeeper.debridmediamanager.com).

## Keys

All keys go in headers. DMM refuses a request that carries a key in the URL.

| Header                                   | Key                   | Needed for                |
| ---------------------------------------- | --------------------- | ------------------------- |
| `x-api-key` (or `Authorization: Bearer`) | DMM API key           | every request             |
| `x-rd-key`                               | Real-Debrid API token | Real-Debrid library tools |
| `x-tb-key`                               | TorBox API key        | TorBox library tools      |
| `x-ad-key`                               | AllDebrid API key     | AllDebrid library tools   |

Add only the debrid keys you want the assistant to use. A library tool asked
about a provider without its header answers with an error naming that header.
The library tools call your provider from DMM's server with your key, as DMM's
Stremio cast does; DMM does not store the key.

## Connecting

Claude Code:

```bash
claude mcp add --transport http dmm https://debridmediamanager.com/mcp \
  --header "x-api-key: $DMM_API_KEY" \
  --header "x-rd-key: $RD_TOKEN"
```

Any other client that speaks Streamable HTTP and lets you set request headers
takes the same two things: the URL and the headers above.

## Tools

| Tool                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_releases`    | Searches DMM's index by IMDb id or free text, films, shows or both, with season and episode. `cachedOn` marks releases cached on `rd`, `ad`, `dl` (DMM's records) or `tb`, `pm`, `oc` (needs that key linked on [/torznab](https://debridmediamanager.com/torznab)); `cachedOnly` keeps only those. With `rd`, releases Real-Debrid refuses by name are left out, as on the `rd` Torznab feed. At most 50 a page. |
| `check_availability` | Which of up to 100 hashes DMM users have found cached on `rd`, `ad` or `dl`, with their files.                                                                                                                                                                                                                                                                                                                    |
| `list_library`       | One page (up to 100) of your library on `rd`, `tb` or `ad`, newest first.                                                                                                                                                                                                                                                                                                                                         |
| `get_torrent`        | One torrent's status, files and links.                                                                                                                                                                                                                                                                                                                                                                            |
| `add_torrent`        | Adds a hash or magnet. On Real-Debrid DMM selects the video files, or every file when there are none, as the site does.                                                                                                                                                                                                                                                                                           |
| `select_files`       | Real-Debrid only: keeps the files you name, by the ids `get_torrent` lists. RD fixes a selection once made, so DMM adds the release again with the new selection and removes the old copy, as the site does; the torrent gets a new id. A finished torrent is kept if the new selection would have to download again.                                                                                             |
| `delete_torrent`     | Removes one torrent. Marked destructive, so clients ask before running it. There is no bulk delete.                                                                                                                                                                                                                                                                                                               |
| `get_download_link`  | A direct URL for one file: an RD or AllDebrid link from `get_torrent`, or a TorBox torrent id and file id. The URL is issued for the address the request came from.                                                                                                                                                                                                                                               |

A tool that fails answers a result with `isError: true` and a sentence saying
why (a refused key, a full slot list, a rate limit), which the assistant reads.

## Protocol

Streamable HTTP without sessions or server-sent events: POST one JSON-RPC
message, read the answer in the body. Send an `Accept` header, as the spec requires:
`/mcp` shows the setup page to a request that asks for HTML or sends no
`Accept`, and answers MCP otherwise (`/api/mcp` always answers MCP). Batches are refused. A notification
answers `202` with no body; `GET` answers `405`. Protocol versions
`2025-11-25`, `2025-06-18` and `2025-03-26` are accepted; any other is answered
with the newest. CORS is open, since no cookie is read.

```bash
curl -s https://debridmediamanager.com/mcp \
  -H "x-api-key: $DMM_API_KEY" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_releases","arguments":{"imdbId":"tt0133093","kind":"movie","cachedOn":"rd","limit":5}}}'
```

## Limits

- 120 requests a minute per address. A client spends a few of them connecting.
- `search_releases` also counts against the sponsorship's Torznab search budget
  (20 a minute), shared with your *arr apps.
- Provider calls are paced the way DMM paces them on the site, per key. Real-Debrid
  adds wait out a pause RD has put the account in.

Source: `src/pages/api/mcp.ts`, `src/services/mcp/`.
