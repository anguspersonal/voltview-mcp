import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { VoltViewClient } from "./client.js";
import { VoltViewApiError } from "./client.js";
import {
  auditInvoices,
  findWeatherAnomalies,
  getContractRenewals,
} from "./analysis.js";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const lookbackSchema = z
  .string()
  .regex(/^\d+[dwmy]$/, "Must match <number><d|w|m|y>, e.g. 30d, 12w, 6m, 1y")
  .describe("Time period to look back, e.g. 1d, 1w, 6m, 1y.");

const granularitySchema = z
  .enum(["hour", "day", "month", "year"])
  .describe("Data aggregation granularity.");

const summaryLevelSchema = z
  .enum(["hour", "day", "month"])
  .describe("Aggregation level for the load curve.");

const unitSchema = z
  .enum(["kWh", "kW"])
  .describe("Measurement unit (kWh for energy, kW for demand; only applies when siteId is specified).");

const isoDateTimeFrom = z
  .string()
  .describe("Start date and time in ISO 8601 format, e.g. 2026-01-01T00:00:00.000Z.");

const isoDateTimeTo = z
  .string()
  .describe("End date and time in ISO 8601 format, e.g. 2026-12-31T23:59:59.999Z.");

function okResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(error: unknown) {
  let message: string;
  if (error instanceof VoltViewApiError) {
    if (error.status === 401) {
      message = `${error.message}. Verify VOLTVIEW_API_KEY is valid and active.`;
    } else if (error.status === 403) {
      message = `${error.message}. Check that your API key includes the required read scope and site access.`;
    } else {
      message = error.message;
    }
  } else if (error instanceof Error) {
    message = error.message;
  } else {
    message = String(error);
  }

  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: message,
      },
    ],
  };
}

async function runTool(fn: () => Promise<unknown>) {
  try {
    const result = await fn();
    return okResult(result);
  } catch (error) {
    return errorResult(error);
  }
}

export const TOOL_NAMES = [
  "list_sites",
  "get_site_meters",
  "lookup_meters_by_postcode",
  "get_annual_spend_and_savings",
  "get_annual_consumption_and_emissions",
  "get_peak_demand",
  "get_tariffs",
  "get_invoices",
  "get_energy_costs",
  "get_load_curve",
  "get_time_series",
  "get_emissions",
  "get_degree_days",
  "get_energy_recommendations",
  "audit_invoices",
  "get_contract_renewals",
  "find_weather_anomalies",
] as const;

export function registerVoltViewTools(
  server: McpServer,
  client: VoltViewClient,
): void {
  server.tool(
    "list_sites",
    "List all commercial sites in the VoltView portfolio (requires sites:read).",
    {},
    READ_ONLY_ANNOTATIONS,
    async () => runTool(() => client.listSites()),
  );

  server.tool(
    "get_site_meters",
    "List electricity, gas, and BMS meters (including MPAN/MPRN, serial number, and supplier) for a specific site (requires meters:read).",
    {
      siteId: z.string().min(1).describe("VoltView site identifier."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId }) => runTool(() => client.getSiteMeters(siteId)),
  );

  server.tool(
    "lookup_meters_by_postcode",
    "Search for UK supply addresses by postcode and fuel type to resolve meter details (requires meters:lookup).",
    {
      postcode: z
        .string()
        .min(2)
        .describe("UK postcode, e.g. SE1 1XW or SE11XW."),
      fuelType: z
        .enum(["electricity", "gas"])
        .describe("Fuel type to search: electricity or gas."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ postcode, fuelType }) =>
      runTool(() => client.lookupMetersByPostcode({ postcode, fuelType })),
  );

  server.tool(
    "get_annual_spend_and_savings",
    "Get annual energy spend (GBP), savings, and year-on-year spend change for all sites or one specific site (requires costs:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId }) => runTool(() => client.getAnnualSpendAndSavings(siteId)),
  );

  server.tool(
    "get_annual_consumption_and_emissions",
    "Get annual consumption (kWh), carbon emissions (kg CO2e), intensity, and year-on-year change for all sites or one site (requires consumption:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId }) =>
      runTool(() => client.getAnnualConsumptionAndEmissions(siteId)),
  );

  server.tool(
    "get_peak_demand",
    "Get measured maximum demand (kW, not contracted MIC in kVA), average demand, and load factor for all sites or one site (requires consumption:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId }) => runTool(() => client.getPeakDemand(siteId)),
  );

  server.tool(
    "get_tariffs",
    "Get active energy tariffs, suppliers, contract start/end dates, and time-of-use rates for all sites or one site (requires tariffs:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve tariffs for all sites."),
      utility: z
        .enum(["ELECTRICITY", "GAS"])
        .optional()
        .describe("Filter by utility type (supported by VoltView when siteId is specified)."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, utility }) =>
      runTool(() => client.getTariffs({ siteId, utility })),
  );

  server.tool(
    "get_invoices",
    "Retrieve supplier invoices, billing periods, billed consumption, unit charges, and actual/estimated meter readings across all sites (requires invoices:read).",
    {},
    READ_ONLY_ANNOTATIONS,
    async () => runTool(() => client.getInvoices()),
  );

  server.tool(
    "get_energy_costs",
    "Get energy cost breakdown (total cost, energy cost, standing charges in GBP, and time-bucketed cost/consumption series) for all sites or one site (requires costs:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
      lookback: lookbackSchema.optional(),
      granularity: granularitySchema.optional(),
      from: isoDateTimeFrom.optional(),
      to: isoDateTimeTo.optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, lookback, granularity, from, to }) =>
      runTool(() =>
        client.getEnergyCosts({ siteId, lookback, granularity, from, to }),
      ),
  );

  server.tool(
    "get_load_curve",
    "Get load curve interval data (kWh or kW) for all sites or one site (requires consumption:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
      from: isoDateTimeFrom.optional(),
      to: isoDateTimeTo.optional(),
      summaryLevel: summaryLevelSchema.optional(),
      unit: unitSchema.optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, from, to, summaryLevel, unit }) =>
      runTool(() =>
        client.getLoadCurve({ siteId, from, to, summaryLevel, unit }),
      ),
  );

  server.tool(
    "get_time_series",
    "Get time-series energy consumption or demand data for all sites or one site (requires consumption:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
      granularity: granularitySchema.optional(),
      from: isoDateTimeFrom.optional(),
      to: isoDateTimeTo.optional(),
      lookback: lookbackSchema
        .optional()
        .describe("Time period to look back, e.g. 6m or 1y (supported on the all-sites endpoint)."),
      unit: unitSchema.optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, granularity, from, to, lookback, unit }) =>
      runTool(() =>
        client.getTimeSeries({
          siteId,
          granularity,
          from,
          to,
          lookback,
          unit,
        }),
      ),
  );

  server.tool(
    "get_emissions",
    "Get Scope 1/2 carbon emissions (kg CO2e), intensity, electricity/gas breakdown, and historical emissions for all sites or one site (requires emissions:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to retrieve all sites."),
      lookback: lookbackSchema.optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, lookback }) =>
      runTool(() => client.getEmissions({ siteId, lookback })),
  );

  server.tool(
    "get_degree_days",
    "Get heating degree days (HDD), cooling degree days (CDD), and average temperatures for weather-normalised analysis of a specific site (requires consumption:read).",
    {
      siteId: z.string().min(1).describe("VoltView site identifier."),
      from: isoDateTimeFrom.optional(),
      to: isoDateTimeTo.optional(),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, from, to }) =>
      runTool(() => client.getDegreeDays({ siteId, from, to })),
  );

  server.tool(
    "get_energy_recommendations",
    "Get prioritised energy efficiency, procurement, and billing recommendations with potential GBP savings (requires emissions:read).",
    {},
    READ_ONLY_ANNOTATIONS,
    async () => runTool(() => client.getEnergyRecommendations()),
  );

  // --- Composed analyses (several endpoints joined server-side) ---

  server.tool(
    "audit_invoices",
    "Audit supplier invoices against contracted tariffs in one call. Matches each billed MPAN/MPRN to its site and tariff, then flags unit rates above contract and billed kWh above metered kWh (each with a GBP figure), estimated readings, charges outside the contract period, and unmatched meters. Prefer this over joining get_invoices, get_tariffs and get_site_meters by hand (requires sites:read, meters:read, tariffs:read, invoices:read; consumption:read enables the metered comparison).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to audit every site."),
      includeClean: z
        .boolean()
        .optional()
        .describe("Also return supply points with no findings (default false)."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, includeClean }) =>
      runTool(() => auditInvoices(client, { siteId, includeClean })),
  );

  server.tool(
    "get_contract_renewals",
    "List energy contracts that have expired or end within a look-ahead window, soonest first, with current rates and each site's annual spend to help decide what to tender first (requires sites:read, tariffs:read; costs:read is optional).",
    {
      withinDays: z
        .number()
        .int()
        .min(1)
        .max(1095)
        .optional()
        .describe("Look-ahead window in days (default 120)."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ withinDays }) =>
      runTool(() => getContractRenewals(client, { withinDays })),
  );

  server.tool(
    "find_weather_anomalies",
    "Find sites whose recent consumption is higher than the weather explains. Fits each site's monthly kWh against heating degree days on a baseline, predicts the most recent months, and flags those well above expectation, with the fit and per-month workings shown. Prefer this over comparing get_time_series and get_degree_days by eye (requires sites:read, consumption:read).",
    {
      siteId: z
        .string()
        .min(1)
        .optional()
        .describe("Optional site identifier. Omit to check every site."),
      months: z
        .number()
        .int()
        .min(4)
        .max(36)
        .optional()
        .describe("Completed months of history to use (default 6)."),
      recentMonths: z
        .number()
        .int()
        .min(1)
        .max(6)
        .optional()
        .describe("Most recent months to test against the earlier baseline (default 2)."),
      thresholdPct: z
        .number()
        .min(1)
        .max(200)
        .optional()
        .describe("Flag a month when actual exceeds weather-expected by more than this percentage (default 15)."),
    },
    READ_ONLY_ANNOTATIONS,
    async ({ siteId, months, recentMonths, thresholdPct }) =>
      runTool(() =>
        findWeatherAnomalies(client, {
          siteId,
          months,
          recentMonths,
          thresholdPct,
        }),
      ),
  );
}
