# voltview-mcp

A standalone, read-only [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for the [VoltView](https://voltview.co.uk) UK commercial energy API (`https://api.voltview.co.uk`).

It includes a `--mock` mode backed by a realistic 4-site UK commercial portfolio so you can test multi-site energy workflows in Claude Desktop in 60 seconds without generating an API key.

## Zero-install remote connector (Claude.ai + Claude Desktop)

To let someone test the portfolio without cloning the repo or installing Node, run `voltview-mcp` over stateless Streamable HTTP (`POST /mcp`, plus `GET /health`):

```bash
npm install
npm run build
npm run start:http
# Listening on http://127.0.0.1:3000/mcp (mock mode; optional x-api-key pass-through enabled)
```

Deploy the included `Dockerfile` to Fly.io, Railway, Render, or Cloud Run (defaults to `MCP_TRANSPORT=http`, `VOLTVIEW_MOCK=true`, `PORT=3000`). Once deployed at an HTTPS URL:

1. In Claude.ai or Claude Desktop, open **Settings -> Connectors -> Add custom connector**.
2. Paste `https://<your-host>/mcp` and save.
3. Start asking portfolio questions straight away (mock data by default; callers can also pass an `x-api-key` header to query a live VoltView account).

## Local setup in Claude Desktop (`stdio`)

### 1. Build locally

```bash
npm install
npm run build
```

### 2. Add to `claude_desktop_config.json`

Config location:
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

#### Mock mode (no API key needed)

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

#### Live mode (real VoltView API key)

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

## Copy-paste prompts to try in `--mock` mode

The mock portfolio contains 4 UK commercial sites (London, Manchester, Bristol, Birmingham) with valid 13-digit UK MPANs, 10-digit MPRNs, a contract expiring within 120 days, a non-weather-driven consumption spike, and an estimated-read invoice overcharge.

1. **Contract renewal watch:**
   > Check all sites and tariffs across my portfolio. Which contracts expire within the next 120 days, what rates are we currently paying, and what should we tender first?

2. **Weather-normalised anomaly check:**
   > Compare the last 6 months of consumption against heating degree days across the estate. Which site has a consumption spike that weather does not explain, and what does its hourly load curve show overnight?

3. **Invoice validation audit:**
   > Cross-check our latest supplier invoices against our active tariffs and metered consumption. Flag any billing discrepancies, estimated readings, or overcharges with the MPAN and exact GBP variance.

4. **Scope 1 and 2 emissions brief:**
   > Pull annual consumption, carbon emissions by fuel source, and emissions intensity for every site so I can drop a summary table into our quarterly ESG pack.

5. **Portfolio savings priorities:**
   > Combine our annual spend, peak demand, and energy recommendations into a ranked action list for the next quarter, ordered by GBP savings.

## Tool surface (14 read-only tools)

All tools are strictly read-only (`GET` requests only) and annotated with `readOnlyHint: true`. Where VoltView exposes both all-sites and per-site endpoints, a single tool handles both via an optional `siteId`.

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

## Product and OpenAPI notes on `mcp:connect`

- **Who this serves:** Single-site SME customers will rarely wire up an MCP client; the main value sits with multi-site estate and property managers, energy consultants, and finance or ESG teams running recurring renewal checks, degree-day-normalised anomaly reviews, billing audits, and Scope 2 reporting across dozens of meters.
- **Read-only boundary and OpenAPI spec note:** `POST /v1/api-keys` creates personal scoped read keys (`sites:read`, `meters:read`, `consumption:read`, `costs:read`, `invoices:read`, `tariffs:read`, `mcp:connect`). In VoltView's live `openapi.json`, `DELETE /v1/meter/delete/{meterId}` is currently tagged with `apiKeyAuth` (listing a `meters:write` scope that `POST /v1/api-keys` does not issue). This server keeps a hard read-only boundary (`GET` only) and omits all mutating endpoints. Tightening that OpenAPI security tag to `sessionJwt` only would align the spec with the read-key model.
- **On-site assets (`solar` / `batteries`):** `GET /v1/assets`, `GET /v1/assets/solar`, and `GET /v1/assets/batteries` currently accept `sessionJwt` only in `openapi.json`, so they are excluded here until `apiKeyAuth` is enabled for them.

## Development

```bash
npm run typecheck
npm run build
npm test
```
