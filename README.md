# voltview-mcp

An unofficial, read-only [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for the [VoltView](https://voltview.co.uk) UK commercial energy API, with a no-login demo portfolio and a few notes from reading the API closely.

> **This is not VoltView's MCP server.** VoltView runs its own at `https://api.voltview.co.uk/mcp`, with OAuth sign-in and the `mcp:connect` scope. If you are a VoltView customer, use theirs. This project is independent and is not affiliated with or endorsed by VoltView.

## Why this exists

I built it to learn VoltView's API properly and to answer two questions their own server cannot answer by design:

1. **What does it feel like before you have an account?** The official server needs a VoltView login. This one ships a `--mock` mode with a realistic 4-site UK portfolio, so anyone can try multi-site energy questions in Claude in under a minute.
2. **Where should the server do the thinking?** Wrapping endpoints one-to-one leaves the model to join invoices, meters and tariffs by hand. Three composed tools (`audit_invoices`, `get_contract_renewals`, `find_weather_anomalies`) do the joins and the arithmetic in code and return the findings with their workings.

## Try it now (no install, no account)

A mock-only instance is hosted at:

```
https://voltview-mcp-production.up.railway.app/mcp
```

1. In Claude.ai or Claude Desktop, open **Settings -> Connectors -> Add custom connector**.
2. Paste the URL above and save.
3. Ask one of the prompts below.

The hosted instance serves fixture data only. It does not accept VoltView API keys; to query a real account, run the server locally (see below).

## Prompts to try

The mock portfolio has 4 UK commercial sites (London, Manchester, Bristol, Birmingham) with valid-format 13-digit MPANs and 10-digit MPRNs, and three planted problems: a contract expiring inside 120 days, a consumption spike that weather does not explain, and an invoice billed on an estimated read above the contracted rate.

1. **Contract renewal watch**
   > Which of my energy contracts expire in the next 120 days, what are we paying now, and what should we tender first?

2. **Invoice audit**
   > Audit our latest supplier invoices against our tariffs. Flag overcharges and estimated readings with the MPAN and the GBP variance.

3. **Weather-normalised anomaly check**
   > Which sites are using more energy than the weather explains over the last 6 months, and what does the worst one's overnight load curve show?

4. **Scope 1 and 2 emissions brief**
   > Pull annual consumption, emissions by fuel source and emissions intensity for every site as a table for our quarterly ESG pack.

5. **Savings priorities**
   > Combine annual spend, peak demand and energy recommendations into a ranked action list for next quarter, ordered by GBP savings.

## Notes from reading the API

Checked against the published `openapi.json` on 7 December 2026. Offered as a friendly bug report; happy to be told I have misread something.

- **`DELETE /v1/meter/delete/{meterId}` accepts API keys.** The spec lists `apiKeyAuth` on this endpoint, but `POST /v1/api-keys` only issues read scopes (`sites:read`, `meters:read`, `consumption:read`, `costs:read`, `invoices:read`, `tariffs:read`, `mcp:connect`). If no key can hold a write scope, marking the endpoint `sessionJwt` only would make the spec match the read-key model. If a key can, that is worth a second look.
- **Solar and battery endpoints are session-only.** `GET /v1/assets`, `/v1/assets/solar` and `/v1/assets/batteries` are read-only but do not accept API keys, so an integration built on keys cannot see on-site generation. They are left out here for that reason.
- **The MCP docs link is not live yet.** The OAuth metadata points to `docs.voltview.co.uk/integrations/mcp`, which currently returns "Page Not Found".
- **Who an MCP connector serves.** A single-site SME will rarely add a connector. The value sits with multi-site estate and property managers, energy consultants, and finance or ESG teams running the same renewal checks, billing audits and emissions reports every month across dozens of meters. The five prompts above are written for them.

## Composed tools

| Tool | What it does | Endpoints joined |
| --- | --- | --- |
| `audit_invoices` | Matches each billed MPAN/MPRN to its site and tariff. Flags unit rates above contract, billed kWh above metered kWh, estimated reads, charges outside the contract period and meters not in the portfolio. | sites, meters (per site), tariffs, invoices, time series |
| `get_contract_renewals` | Contracts expired or ending within a window (default 120 days), soonest first, with current rates and site annual spend. | sites, tariffs, annual spend |
| `find_weather_anomalies` | Fits each site's monthly kWh against heating degree days on a baseline, then flags recent months well above the weather-expected level. | sites, time series, degree days (per site) |

The rule for what goes in code: joins across endpoints, date maths, arithmetic and statistics, which a model does unreliably from raw JSON. Explaining, prioritising and writing the summary stay with the model. Each tool returns a `method` list and its intermediate numbers so the result can be checked.

**`audit_invoices` reports a floor, not an estimate.** On the mock EDF invoice it finds at least £6,356:

- £3,472 for volume: 52,400 kWh billed against 41,200 kWh metered, at the billed £0.31.
- £2,884 for rate: £0.31 billed against a highest contracted rate of £0.24, on the metered units only so nothing is counted twice.

The fixture's full overcharge is £7,180, which assumes the site's blended day and night rate of £0.22. The tool cannot know that split from an invoice with one unit rate, so it prices everything at the top contracted rate and understates on purpose.

**`find_weather_anomalies` shows how far to trust it.** Each site comes back with the fitted slope, `r2`, and an `extrapolated` flag when a recent month is colder or warmer than anything in the baseline. On the mock portfolio it flags Trafford Park for October and November (about 28% and 36% above expected) and leaves the other three sites alone.

## Running it yourself

### Claude Desktop over `stdio`

#### 1. Build locally

```bash
npm install
npm run build
```

#### 2. Add to `claude_desktop_config.json`

Config location:
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

**Mock mode (no API key needed)**

```json
{
  "mcpServers": {
    "voltview": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/voltview-mcp/dist/index.js", "--mock"]
    }
  }
}
```

**Live mode (real VoltView API key)**

```json
{
  "mcpServers": {
    "voltview": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/voltview-mcp/dist/index.js"],
      "env": {
        "VOLTVIEW_API_KEY": "your_voltview_api_key"
      }
    }
  }
}
```

Restart Claude Desktop after saving the config. In live mode, the client sends credentials strictly in the `x-api-key` header and never sets `Authorization: Bearer` (VoltView rejects API keys sent in `Authorization` and rejects requests carrying both headers).

### Streamable HTTP

```bash
npm install
npm run build
npm run start:http
```

This serves stateless Streamable HTTP on `POST /mcp`, plus `GET /health`. The included `Dockerfile` runs the same thing in mock mode.

The HTTP server has no caller authentication, so its defaults are cautious:

| Setting | Default | Purpose |
| --- | --- | --- |
| `HOST` | `0.0.0.0` in mock mode, `127.0.0.1` in live mode | A live server holds a real account key, so it stays on loopback unless you set `HOST` yourself and put your own auth in front. |
| `MCP_ALLOWED_ORIGINS` | none | Comma-separated browser origins allowed to call the server. Requests with an unlisted `Origin` get 403. Requests with no `Origin` (Claude's connector backend, curl) are unaffected. |
| `VOLTVIEW_ALLOW_KEY_PASSTHROUGH` | off | When on, a caller's `x-api-key` is forwarded to VoltView for that request. Off by default so a public demo never invites real credentials. |
| `MCP_RATE_LIMIT_PER_MINUTE` | `120` | Per-IP, in-memory. `0` disables. |

Request bodies are capped at 1 MiB and upstream calls time out after 30 seconds.

## Pass-through tools (14)

All 17 tools are strictly read-only (`GET` requests only) and annotated with `readOnlyHint: true`. Where VoltView exposes both all-sites and per-site endpoints, a single tool handles both via an optional `siteId`.

| Tool | VoltView endpoint(s) | Required API scope |
| --- | --- | --- |
| `list_sites` | `GET /v1/sites` | `sites:read` |
| `get_site_meters` | `GET /v1/sites/{siteId}/meters` | `meters:read` |
| `lookup_meters_by_postcode` | `GET /v1/meter/lookup` | `meters:lookup` |
| `get_annual_spend_and_savings` | `GET /v1/sites/annualSpendAndSavings`, `/v1/sites/{siteId}/annualSpendAndSavings` | `costs:read` |
| `get_annual_consumption_and_emissions` | `GET /v1/sites/annualConsumptionAndEmissions`, `/v1/sites/{siteId}/annualConsumptionAndEmissions` | `consumption:read` |
| `get_peak_demand` | `GET /v1/sites/peakDemand`, `/v1/sites/{siteId}/peakDemand` | `consumption:read` |
| `get_tariffs` | `GET /v1/sites/tariffs`, `/v1/sites/{siteId}/tariffs` | `tariffs:read` |
| `get_invoices` | `GET /v1/sites/invoices` | `invoices:read` |
| `get_energy_costs` | `GET /v1/sites/cost`, `/v1/sites/{siteId}/cost` | `costs:read` |
| `get_load_curve` | `GET /v1/sites/loadCurve`, `/v1/sites/{siteId}/loadCurve` | `consumption:read` |
| `get_time_series` | `GET /v1/sites/timeSeries`, `/v1/sites/{siteId}/timeSeries` | `consumption:read` |
| `get_emissions` | `GET /v1/sites/emissions`, `/v1/sites/{siteId}/emissions` | `emissions:read` |
| `get_degree_days` | `GET /v1/sites/{siteId}/degreeDays` | `consumption:read` |
| `get_energy_recommendations` | `GET /v1/energyRecommendation` | `emissions:read` |

## Known limitations

This is a demo and a learning project, scoped accordingly.

- **No caller authentication or OAuth.** The HTTP mode is meant for mock data. For a real account over the network, use VoltView's own server.
- **Rate limiting is basic.** A per-IP, in-memory counter that is enough to stop a public demo being hammered. It does not hold across replicas and is no substitute for a gateway.
- **Live mode is verified against the published spec, not a production account.** Paths, parameters and response types follow `openapi.json`, and the client is tested with a stubbed `fetch`. Real responses may differ from the spec.
- **`audit_invoices` has narrow reconciliation.** Billed and metered kWh are compared only for electricity at sites with a single electricity meter, because the site time series cannot be split by meter. It treats every invoice unit rate as GBP per kWh.
- **`find_weather_anomalies` is a simple model.** A straight-line fit on a few baseline months, heating only. It is a screen for where to look, not measurement and verification.
- **Mock filters are partial.** Dates move with today's date so the scenarios stay current, but the fixtures honour only some `from`, `to` and `lookback` filters.
- **Not every key-enabled endpoint is wrapped.** Meter reads, site statistics, energy intensity and marginal carbon intensity are left out for now.
- **Read-only by design.** No create, update or delete endpoints are exposed, and none will be.

## Development

```bash
npm run typecheck
npm run build
npm test
```
