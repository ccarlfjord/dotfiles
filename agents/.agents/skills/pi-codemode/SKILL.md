---
name: pi-codemode
description: >
  Write codemode scripts and pi extensions without hitting the known traps: the
  injected `tools` namespace, calling unlisted tools found via searchTools, stale
  pi bundles after updates, and the extension dev loop (registerTool signature,
  session_start ctx, typechecking against the package types). Use when writing or
  debugging codemode JavaScript, developing or editing pi extensions
  (~/.pi/agent/extensions/), or when codemode errors with module/bundle or
  redefinition errors.
---

# pi codemode and extensions

## Codemode scripting

- Every callable tool is a method of the injected `tools` object: `tools.<name>(args)`.
  **Never shadow `tools` or `console`**: a top-level `const`/`let` with that name fails
  with `SyntaxError: invalid redefinition of parameter name` before any tool call runs.
  The error always reports `codemode.js:1:4x` - the wrapper's parameter list, not your
  line - so when you see it, look for a top-level shadow. Inner scopes are fine: naming
  search results `found`/`matches` instead of `tools` works, and so does `var tools`.
  The other injected globals (`text`, `image`, `store`, `load`, `searchTools`,
  `ALL_TOOLS`) are not function parameters and a top-level redeclaration of those
  happens to be allowed - still never do it on purpose.
- `searchTools(query)` / `describeTool(name)` / `ALL_TOOLS` return **metadata only**
  (`{ name, description }` plus a TS declaration in the description text). They are not
  callable. To execute, call `tools.<name>({...args})` directly - including tools that
  are not in the declared tool list, such as MCP tools or tools registered by
  extensions loaded after the session started.
- Underscore-mangling applies: `mcp__grafana__list_dashboards` is
  `tools.mcp__grafana__list_dashboards`.
- The tool name may also be `deferred`/undiscoverable until first use; if
  `searchTools` misses something you know exists, try `tools.<name>` anyway or check
  `ALL_TOOLS`.
- Never guess names - not tool names, not injected globals. After `searchTools` lists
  candidates, confirm the exact identifier with `describeTool("<name>")` before calling:
  a wrong tool name fails with `tools.<name> does not exist. Did you mean ...?` and a
  wrong global (e.g. `tools_context`) with a bare `ReferenceError` that wastes a call.
  The helpers are plain globals: `searchTools`, `describeTool`, `ALL_TOOLS` - not on
  `tools` (`tools.searchTools` does not exist), and the server prefix is never optional
  (`tools.getAccessibleAtlassianResources` fails; it is `tools.mcp__jira__...`). Recurring
  mangles seen in the wild: server alone (`tools.mcp__jira`), old-style snake names
  (`tools.mcp__jira__jira_get_issue`), and namespacing a helper (`tools.mcp__incident__describeTool`).
- Argument validation runs before execution and lists every offending field:
  `Validation failed for tool "X": - <field>: <reason>`. A `<field>: schema is false`
  line means the parameter does not exist in the schema at all - the name was guessed
  (`schedule_id` vs `id`, `type_name` vs `catalog_type_id`). Fix by checking
  `describeTool("X")`, never by inventing a sibling name; `must not have additional
  properties` is the same problem from the other side.
- `searchTools` is BM25-ranked with a small default limit (~8): searching a server name
  (e.g. `"grafana"`) shows only a sample of that server's tools. To enumerate everything
  a namespace offers, use `describeNamespace("mcp__<server>")` or filter `ALL_TOOLS`.
  An empty or missing query fails with `searchTools() expects a query string` - always
  pass a real term.
- MCP tools resolve to their `CallToolResult` object
  `{ content: [{ type: "text", text: "..." }], isError? }`, not to the payload. The
  payload is a (usually JSON) string in `content[0].text` that must be `JSON.parse`d
  before use; calling `.filter`/`.map` on the wrapper fails with `TypeError: not a
  function`, and reading payload fields off it gives `undefined`.
- MCP errors do not throw: the call resolves normally with `isError: true` and the
  reason in the text. Check `isError` before parsing. `structuredContent`, when
  present, is already parsed and preferred over parsing `content[0].text`.
- `JSON.parse` on an already-parsed value fails with `SyntaxError: unexpected token:
  'object'` at `parse (native)` - QuickJS names the value's type, not a character. If
  you see it you are double-parsing (e.g. `JSON.parse` on `structuredContent` or on the
  grafana envelope's already-parsed `data`).
- `store()` holds small state only: past ~256KB it rejects with `RangeError: ... more
  than the limit of 262144`. Keep large result sets in a local variable instead.
- A failure late in a script (e.g. `MCP request timed out after 60000ms`) aborts the
  script but tool calls made before it are **not undone** - a partial run can have side
  effects (published workflow, created issue) that an uncorrected retry repeats.
- Grafana `grafana_api_request` adds its own envelope: `content[0].text` is JSON
  `{"status":200,"headers":{...},"data":<actual payload>}`. The array you want lives
  under `.data`, not at the top level, and HTTP errors (404 etc.) still resolve
  normally - check `status >= 400` after parsing instead of expecting an exception:
  ```js
  const g = async (endpoint, opts = {}) => {
    const res = await tools.mcp__grafana__grafana_api_request({ endpoint, ...opts });
    if (res.isError) throw new Error(res.content[0].text);
    const { status, data } = JSON.parse(res.content[0].text);
    if (status >= 400) throw new Error(`${endpoint} -> ${status} ${JSON.stringify(data)}`);
    return data;
  };
  ```
- Alert-rule writes: always send `X-Disable-Provenance: true`. Without it a PUT marks
  the rule `provenance: api`, which makes it read-only in the Grafana UI. Recovery is
  not a per-rule PUT - that 409s with `provenanceMismatch` - re-PUT the whole rule
  group with the header instead (`PUT /api/v1/provisioning/folder/{folderUid}/rule-groups/{group}`;
  on v13 the group endpoints live under `/folder/.../rule-groups/`, not the older
  `/alert-rules/{folder}/{group}` path).

## Stale bundle after pi updates

Adding an extension or updating pi changes files under
`~/.bun/install/global/node_modules/@earendil-works/pi-coding-agent/` while a running
session keeps references into the old bundle. Symptoms: codemode fails with
`Cannot find module .../dist/bundle/chunks/execute-*.js`, and tools registered by
newly added extensions are absent (not in the declared list, not in `searchTools`).
**Fix: restart the pi session.** A restart also re-runs extension `session_start`
restores (overdue one-off checks fire late with a note). Restoring the missing
chunk files from `~/.bun/install/cache/@earendil-works/pi-coding-agent@<old-version>@@@1/dist/bundle/chunks/`
into the global install does **not** work mid-session: the codemode runtime worker
caches the failed module resolution, so the same `Cannot find module` error repeats
even after the file exists on disk again. Don't burn calls on the cache-restore
route - go straight to the restart.

## Writing pi extensions (`~/.pi/agent/extensions/*.ts`)

- Tool signature: `async execute(toolCallId, params, signal, onUpdate, ctx)` - the fifth
  parameter is `ExtensionToolContext`, which has `ctx.sessionManager.getSessionId()`,
  `ctx.tools`, `ctx.executeTool()`.
- Event handlers get `(event, ctx)`: `pi.on("session_start", (_event, ctx) => ...)`.
  `pi.getSessionId()` does not exist - always take the session id from `ctx`.
- `ExtensionAPI` itself has no session accessor; persist session-scoped state keyed by
  `ctx.sessionManager.getSessionId()` captured in a handler or tool call.
- `import type` from `@earendil-works/pi-coding-agent` is erased at load (jiti), so a
  missing export fails typecheck but never the runtime - still fix it.
- Typecheck recipe (strict, against the real package types): symlink the global
  `node_modules` next to a temp dir, symlink the extension file into it, and point a
  tsconfig at it with `paths` mappings for `@earendil-works/pi-coding-agent` (→
  `dist/index.d.ts`), `@earendil-works/pi-ai` (→
  `@earendil-works/pi-coding-agent/dist/core/extensions/pi-ai-extension-view.d.ts`,
  the view that adds `Type`/`StringEnum` back; the package's own `dist/index.d.ts`
  no longer exports them) and `typebox`. Newer tsc removed `baseUrl` and rejects
  non-relative `paths` - use `./node_modules/...` forms.
- Changes to an extension do not hot-reload: they load on the next pi session start.

## incident.io MCP quirks

- Maintenance windows: a started window cannot be deleted - `maintenance_window_delete`
  rejects with `Cannot cancel a maintenance window that has already started`. End it
  early with `maintenance_window_update({ id, end_now: true })` instead.
- API validation failures arrive as `isError: true` with the reason in the content text
  (not an exception) - read the message before retrying with different arguments.
- Jira comments: the field is `commentBody`, not `body` - a wrong field name fails
  tool-argument validation before the call runs.
