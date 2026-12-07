import type { VoltViewClient } from "./client.js";
import type {
  AnnualSpendAndSavings,
  Meter,
  Site,
  Tariff,
  TariffUtilityType,
} from "./types.js";

/**
 * Higher-level, read-only analyses composed from several VoltView endpoints.
 *
 * The 14 pass-through tools leave the joining to the model: to audit one
 * invoice it has to call sites, meters (per site), tariffs and invoices,
 * then match MPANs by hand. These functions do that join deterministically
 * and return only the findings, which is cheaper in tokens and removes a
 * class of arithmetic mistakes.
 */

const DAY_MS = 86_400_000;
/** Ignore rate differences below 0.05p/kWh (rounding on the invoice). */
const RATE_TOLERANCE = 0.0005;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseDate(value: string | null | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function asArray<T>(value: T | T[]): T[] {
  return Array.isArray(value) ? value : [value];
}

interface PortfolioIndex {
  sitesById: Map<string, Site>;
  metersByMpxn: Map<string, Meter>;
  /** Sites whose meter list could not be read (for example a scope gap). */
  sitesWithoutMeters: string[];
}

async function indexPortfolio(client: VoltViewClient): Promise<PortfolioIndex> {
  const sites = await client.listSites();
  const sitesById = new Map(sites.map((s) => [s.id, s]));
  const metersByMpxn = new Map<string, Meter>();
  const sitesWithoutMeters: string[] = [];

  const results = await Promise.allSettled(
    sites.map((s) => client.getSiteMeters(s.id)),
  );
  results.forEach((result, i) => {
    if (result.status === "fulfilled") {
      for (const meter of result.value) metersByMpxn.set(meter.mpxn, meter);
    } else {
      sitesWithoutMeters.push(sites[i]!.id);
    }
  });

  return { sitesById, metersByMpxn, sitesWithoutMeters };
}

// ---------------------------------------------------------------------------
// Invoice audit
// ---------------------------------------------------------------------------

export type InvoiceCheck =
  | "rate_above_contract"
  | "estimated_read"
  | "outside_contract_period"
  | "net_amount_unexplained"
  | "no_matching_meter"
  | "no_matching_tariff";

export interface InvoiceFinding {
  check: InvoiceCheck;
  severity: "high" | "medium" | "info";
  detail: string;
  /** Minimum overcharge in GBP (net of VAT) attributable to this finding. */
  varianceGbp?: number;
}

export interface InvoiceAuditLine {
  invoiceNumber: string | null;
  supplier: string | null;
  mpanMprn: string | null;
  siteId: string | null;
  siteName: string | null;
  utility: TariffUtilityType | null;
  chargeStartDate: string | null;
  chargeEndDate: string | null;
  billedConsumptionKwh: number | null;
  billedUnitRate: number | null;
  tariffName: string | null;
  contractedRates: Array<{ name: string; rate: number }>;
  findings: InvoiceFinding[];
  minimumOverchargeGbp: number;
}

export interface InvoiceAuditReport {
  generatedAt: string;
  supplyPointsChecked: number;
  supplyPointsFlagged: number;
  totalMinimumOverchargeGbp: number;
  lines: InvoiceAuditLine[];
  method: string[];
}

export interface InvoiceAuditOptions {
  /** Only audit supply points that belong to this site. */
  siteId?: string;
  /** Include supply points with no findings (default false). */
  includeClean?: boolean;
  now?: Date;
}

const SEVERITY_ORDER = { high: 0, medium: 1, info: 2 } as const;

export async function auditInvoices(
  client: VoltViewClient,
  options: InvoiceAuditOptions = {},
): Promise<InvoiceAuditReport> {
  const [index, tariffs, invoices] = await Promise.all([
    indexPortfolio(client),
    client.getTariffs(),
    client.getInvoices(),
  ]);

  const lines: InvoiceAuditLine[] = [];
  let supplyPointsChecked = 0;

  for (const document of invoices) {
    for (const item of document.items ?? []) {
      if (item.itemType && item.itemType !== "invoice") continue;

      for (const point of item.supplyPoints ?? []) {
        const meter = point.mpanMprn
          ? index.metersByMpxn.get(point.mpanMprn)
          : undefined;
        if (options.siteId && meter?.siteId !== options.siteId) continue;
        supplyPointsChecked += 1;

        const utility: TariffUtilityType | null =
          point.supplyType === "gas"
            ? "GAS"
            : point.supplyType === "electricity"
              ? "ELECTRICITY"
              : meter?.utilityType === "GAS" || meter?.utilityType === "ELECTRICITY"
                ? meter.utilityType
                : null;

        const tariff: Tariff | undefined = meter
          ? tariffs.find((t) => t.siteId === meter.siteId && t.utility === utility)
          : undefined;

        const consumption = point.consumption?.total ?? null;
        const unitRate = point.charges?.unitRate ?? null;
        const findings: InvoiceFinding[] = [];

        if (!meter) {
          findings.push({
            check: "no_matching_meter",
            severity: "medium",
            detail: `MPAN/MPRN ${point.mpanMprn ?? "(missing)"} is not on any site in the portfolio; check the invoice is yours.`,
          });
        } else if (!tariff) {
          findings.push({
            check: "no_matching_tariff",
            severity: "medium",
            detail: `No ${utility ?? "matching"} tariff is recorded for this site, so the billed rate cannot be checked.`,
          });
        }

        if (tariff && unitRate !== null && tariff.rates.length > 0) {
          const highest = Math.max(...tariff.rates.map((r) => r.rate));
          if (unitRate > highest + RATE_TOLERANCE) {
            const variance =
              consumption !== null
                ? round2((unitRate - highest) * consumption)
                : undefined;
            findings.push({
              check: "rate_above_contract",
              severity: "high",
              detail:
                `Billed £${unitRate}/kWh, above the highest contracted rate of £${highest}/kWh on "${tariff.tariffName}".` +
                (variance !== undefined
                  ? ` At the billed ${consumption} kWh that is at least £${variance} over contract, even if every unit were charged at the top rate.`
                  : ""),
              varianceGbp: variance,
            });
          }
        }

        if (tariff) {
          const chargeStart = parseDate(item.chargeStartDate);
          const chargeEnd = parseDate(item.chargeEndDate);
          const tariffStart = parseDate(tariff.startDate);
          const tariffEnd = parseDate(tariff.endDate);
          const before = chargeStart && tariffStart && chargeStart < tariffStart;
          const after = chargeEnd && tariffEnd && chargeEnd > tariffEnd;
          if (before || after) {
            findings.push({
              check: "outside_contract_period",
              severity: "medium",
              detail: `Charge period ${item.chargeStartDate} to ${item.chargeEndDate} falls partly outside the contract (${tariff.startDate} to ${tariff.endDate}); out-of-contract rates may apply.`,
            });
          }
        }

        const estimated = (point.meterReadings ?? []).filter(
          (r) => r.type === "estimated",
        );
        if (estimated.length > 0) {
          findings.push({
            check: "estimated_read",
            severity: "medium",
            detail:
              `Billed on ${estimated.length} estimated reading(s)` +
              (consumption !== null ? ` for ${consumption} kWh` : "") +
              ". Compare with metered consumption (get_time_series) and submit an actual read before paying.",
          });
        }

        const net = point.charges?.netAmount ?? null;
        if (unitRate !== null && consumption !== null && net !== null) {
          const expected = round2(
            unitRate * consumption + (point.charges?.standingCharge ?? 0),
          );
          const gap = round2(net - expected);
          if (Math.abs(gap) > Math.max(1, Math.abs(net) * 0.01)) {
            findings.push({
              check: "net_amount_unexplained",
              severity: "info",
              detail: `Net amount £${net} differs by £${gap} from unit rate × consumption + standing charge (£${expected}). This may be levies or pass-through charges; check the line items.`,
            });
          }
        }

        if (findings.length === 0 && !options.includeClean) continue;

        findings.sort(
          (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
        );
        const site = meter ? index.sitesById.get(meter.siteId) : undefined;
        lines.push({
          invoiceNumber: item.invoiceNumber,
          supplier: document.supplierName,
          mpanMprn: point.mpanMprn,
          siteId: meter?.siteId ?? null,
          siteName: site?.name ?? null,
          utility,
          chargeStartDate: item.chargeStartDate,
          chargeEndDate: item.chargeEndDate,
          billedConsumptionKwh: consumption,
          billedUnitRate: unitRate,
          tariffName: tariff?.tariffName ?? null,
          contractedRates: (tariff?.rates ?? []).map((r) => ({
            name: r.name,
            rate: r.rate,
          })),
          findings,
          minimumOverchargeGbp: round2(
            findings.reduce((sum, f) => sum + (f.varianceGbp ?? 0), 0),
          ),
        });
      }
    }
  }

  lines.sort((a, b) => b.minimumOverchargeGbp - a.minimumOverchargeGbp);

  const method = [
    "Supply points are matched to sites by MPAN/MPRN via each site's meter list, then to the site's tariff for the same utility.",
    "Rates are compared in GBP per kWh. An overcharge is only claimed when the billed unit rate exceeds the highest contracted rate, so the GBP figure is a floor, not an estimate.",
    "Billed consumption is not yet reconciled against metered data; estimated reads are flagged for that follow-up.",
  ];
  if (index.sitesWithoutMeters.length > 0) {
    method.push(
      `Meters could not be read for: ${index.sitesWithoutMeters.join(", ")}. Invoices for those sites may show as unmatched.`,
    );
  }

  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    supplyPointsChecked,
    supplyPointsFlagged: lines.filter((l) => l.findings.length > 0).length,
    totalMinimumOverchargeGbp: round2(
      lines.reduce((sum, l) => sum + l.minimumOverchargeGbp, 0),
    ),
    lines,
    method,
  };
}

// ---------------------------------------------------------------------------
// Contract renewals
// ---------------------------------------------------------------------------

export interface ContractRenewal {
  siteId: string;
  siteName: string | null;
  utility: TariffUtilityType;
  supplier: string;
  tariffName: string;
  endDate: string;
  /** Negative when the contract has already ended. */
  daysRemaining: number;
  status: "expired" | "expiring";
  rates: Array<{ name: string; rate: number }>;
  /** Whole-site annual spend (all utilities), to help order the tender list. */
  siteAnnualSpendGbp: number | null;
}

export interface ContractRenewalReport {
  generatedAt: string;
  withinDays: number;
  contracts: ContractRenewal[];
  notes: string[];
}

export interface ContractRenewalOptions {
  /** Look-ahead window in days (default 120). */
  withinDays?: number;
  now?: Date;
}

export async function getContractRenewals(
  client: VoltViewClient,
  options: ContractRenewalOptions = {},
): Promise<ContractRenewalReport> {
  const now = options.now ?? new Date();
  const withinDays = options.withinDays ?? 120;
  const notes: string[] = [];

  const [sites, tariffs, spendResult] = await Promise.all([
    client.listSites(),
    client.getTariffs(),
    // Spend needs costs:read; a key without it should still get renewals.
    client.getAnnualSpendAndSavings().then(
      (value) => ({ ok: true as const, value }),
      () => ({ ok: false as const }),
    ),
  ]);

  const siteNames = new Map(sites.map((s) => [s.id, s.name]));
  const spendBySite = new Map<string, number>();
  if (spendResult.ok) {
    for (const row of asArray<AnnualSpendAndSavings>(spendResult.value)) {
      spendBySite.set(row.siteId, row.spend);
    }
  } else {
    notes.push(
      "Annual spend was unavailable (the key may lack costs:read), so contracts are ordered by expiry only.",
    );
  }

  const contracts: ContractRenewal[] = [];
  let undated = 0;
  for (const tariff of tariffs) {
    const end = parseDate(tariff.endDate);
    if (!end) {
      undated += 1;
      continue;
    }
    const daysRemaining = Math.ceil((end.getTime() - now.getTime()) / DAY_MS);
    if (daysRemaining > withinDays) continue;
    contracts.push({
      siteId: tariff.siteId,
      siteName: siteNames.get(tariff.siteId) ?? null,
      utility: tariff.utility,
      supplier: tariff.supplier,
      tariffName: tariff.tariffName,
      endDate: tariff.endDate,
      daysRemaining,
      status: daysRemaining < 0 ? "expired" : "expiring",
      rates: tariff.rates.map((r) => ({ name: r.name, rate: r.rate })),
      siteAnnualSpendGbp: spendBySite.get(tariff.siteId) ?? null,
    });
  }

  contracts.sort(
    (a, b) =>
      a.daysRemaining - b.daysRemaining ||
      (b.siteAnnualSpendGbp ?? 0) - (a.siteAnnualSpendGbp ?? 0),
  );

  if (undated > 0) {
    notes.push(`${undated} tariff(s) had no readable end date and were skipped.`);
  }
  notes.push(
    `${tariffs.length} tariff(s) checked; ${contracts.length} expired or ending within ${withinDays} days.`,
  );

  return {
    generatedAt: now.toISOString(),
    withinDays,
    contracts,
    notes,
  };
}
