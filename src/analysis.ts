import type { VoltViewClient } from "./client.js";
import type {
  AnnualSpendAndSavings,
  DegreeDays,
  Meter,
  Site,
  Tariff,
  TariffUtilityType,
  TimeSeries,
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
/** Billed volume must exceed metered volume by more than this to be flagged. */
const VOLUME_TOLERANCE = 0.05;
/** Share of days in a period that need metered data before we trust the sum. */
const MIN_COVERAGE = 0.9;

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
  electricityMetersBySite: Map<string, number>;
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

  const electricityMetersBySite = new Map<string, number>();
  for (const meter of metersByMpxn.values()) {
    if (meter.utilityType === "ELECTRICITY" && meter.status === "ACTIVE") {
      electricityMetersBySite.set(
        meter.siteId,
        (electricityMetersBySite.get(meter.siteId) ?? 0) + 1,
      );
    }
  }

  return { sitesById, metersByMpxn, electricityMetersBySite, sitesWithoutMeters };
}

/**
 * Sum a site's metered kWh over an inclusive date range, or return undefined
 * when the data does not cover the range well enough to compare against a
 * bill. Whole calendar months are requested at month granularity (one point
 * per month); anything else at day granularity with a coverage check.
 */
async function meteredKwhForPeriod(
  client: VoltViewClient,
  siteId: string,
  start: Date,
  end: Date,
): Promise<number | undefined> {
  const endOfDay = new Date(end.getTime() + DAY_MS - 1);
  const dayAfterEnd = new Date(end.getTime() + DAY_MS);
  const wholeMonths = start.getUTCDate() === 1 && dayAfterEnd.getUTCDate() === 1;
  const monthCount =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth() +
    1;
  const periodDays = Math.round((dayAfterEnd.getTime() - start.getTime()) / DAY_MS);

  let series: TimeSeries | undefined;
  try {
    const response = await client.getTimeSeries({
      siteId,
      granularity: wholeMonths ? "month" : "day",
      from: start.toISOString(),
      to: endOfDay.toISOString(),
      unit: "kWh",
    });
    series = asArray(response).find((ts) => ts.siteId === siteId);
  } catch {
    return undefined;
  }
  if (!series) return undefined;

  const points = series.data.filter((point) => {
    const at = parseDate(point.timestamp);
    return point.unit === "kWh" && at !== undefined && at >= start && at <= endOfDay;
  });
  if (points.length === 0) return undefined;

  const distinctDays = new Set(points.map((p) => p.timestamp.slice(0, 10)));
  const dailyCoverage = distinctDays.size >= Math.ceil(periodDays * MIN_COVERAGE);
  const monthlyCoverage =
    wholeMonths &&
    points.length === monthCount &&
    points.every((p) => p.timestamp.slice(8, 10) === "01");
  if (!dailyCoverage && !monthlyCoverage) return undefined;

  return round2(points.reduce((sum, p) => sum + p.value, 0));
}

// ---------------------------------------------------------------------------
// Invoice audit
// ---------------------------------------------------------------------------

export type InvoiceCheck =
  | "rate_above_contract"
  | "billed_above_metered"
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
  /** Site metered kWh for the charge period, when it could be reconciled. */
  meteredConsumptionKwh: number | null;
  billedUnitRate: number | null;
  tariffName: string | null;
  contractedRates: Array<{ name: string; rate: number }>;
  findings: InvoiceFinding[];
  minimumOverchargeGbp: number;
}

export interface InvoiceAuditReport {
  generatedAt: string;
  supplyPointsChecked: number;
  /** Supply points whose billed kWh could be compared with metered data. */
  supplyPointsReconciled: number;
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
  let supplyPointsReconciled = 0;
  const meteredCache = new Map<string, Promise<number | undefined>>();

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

        // Site time series cannot be split by meter, so only reconcile when
        // this is the site's sole electricity supply.
        let metered: number | null = null;
        const chargeStart = parseDate(item.chargeStartDate);
        const chargeEnd = parseDate(item.chargeEndDate);
        if (
          meter &&
          utility === "ELECTRICITY" &&
          consumption !== null &&
          (point.consumption?.unit ?? "kWh") === "kWh" &&
          chargeStart &&
          chargeEnd &&
          chargeEnd >= chargeStart &&
          index.electricityMetersBySite.get(meter.siteId) === 1
        ) {
          const key = `${meter.siteId}|${item.chargeStartDate}|${item.chargeEndDate}`;
          if (!meteredCache.has(key)) {
            meteredCache.set(
              key,
              meteredKwhForPeriod(client, meter.siteId, chargeStart, chargeEnd),
            );
          }
          metered = (await meteredCache.get(key)) ?? null;
        }
        const overBilledKwh =
          metered !== null &&
          consumption !== null &&
          consumption > metered * (1 + VOLUME_TOLERANCE)
            ? round2(consumption - metered)
            : 0;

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
            // When the volume is also over-billed, price the rate gap on the
            // metered units only; the excess units are counted below.
            const rateVolume =
              overBilledKwh > 0 && metered !== null ? metered : consumption;
            const variance =
              rateVolume !== null
                ? round2((unitRate - highest) * rateVolume)
                : undefined;
            findings.push({
              check: "rate_above_contract",
              severity: "high",
              detail:
                `Billed £${unitRate}/kWh, above the highest contracted rate of £${highest}/kWh on "${tariff.tariffName}".` +
                (variance !== undefined
                  ? ` On ${rateVolume} kWh that is at least £${variance} over contract, even if every unit were charged at the top rate.`
                  : ""),
              varianceGbp: variance,
            });
          }
        }

        if (metered !== null) supplyPointsReconciled += 1;
        if (overBilledKwh > 0 && metered !== null) {
          const variance =
            unitRate !== null ? round2(overBilledKwh * unitRate) : undefined;
          findings.push({
            check: "billed_above_metered",
            severity: "high",
            detail:
              `Billed ${consumption} kWh but the site metered ${metered} kWh over the same period, an excess of ${overBilledKwh} kWh.` +
              (variance !== undefined
                ? ` At the billed £${unitRate}/kWh that is £${variance}.`
                : ""),
            varianceGbp: variance,
          });
        }

        if (tariff) {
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
              (metered !== null
                ? ". Submit an actual read before paying."
                : ". Metered data could not be reconciled automatically; compare with get_time_series and submit an actual read before paying."),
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
          meteredConsumptionKwh: metered,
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
    "Rates are compared in GBP per kWh. A rate overcharge is only claimed when the billed unit rate exceeds the highest contracted rate, so the GBP figure is a floor, not an estimate.",
    `Billed kWh is compared with the site's metered time series for the charge period, for electricity at sites with a single electricity meter and at least ${MIN_COVERAGE * 100}% data coverage. Excess above ${VOLUME_TOLERANCE * 100}% is priced at the billed rate. ${supplyPointsReconciled} of ${supplyPointsChecked} supply point(s) could be reconciled this way.`,
    "Where both rate and volume are over-billed, the rate gap is priced on metered units and the excess units separately, so nothing is counted twice.",
  ];
  if (index.sitesWithoutMeters.length > 0) {
    method.push(
      `Meters could not be read for: ${index.sitesWithoutMeters.join(", ")}. Invoices for those sites may show as unmatched.`,
    );
  }

  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    supplyPointsChecked,
    supplyPointsReconciled,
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

// ---------------------------------------------------------------------------
// Weather-normalised anomalies
// ---------------------------------------------------------------------------

export interface WeatherAnomalyMonth {
  month: string;
  actualKwh: number;
  heatingDegreeDays: number;
  expectedKwh: number;
  deviationKwh: number;
  deviationPct: number;
  /** HDD for this month lies outside the range the baseline was fitted on. */
  extrapolated: boolean;
  flagged: boolean;
}

export interface WeatherAnomalySite {
  siteId: string;
  siteName: string | null;
  status: "anomaly" | "normal" | "insufficient_data";
  baseline: {
    months: string[];
    /** "regression": kWh = intercept + slope x HDD. "mean": flat average. */
    model: "regression" | "mean";
    interceptKwh: number;
    slopeKwhPerHdd: number;
    /** Share of baseline variation explained by HDD (0 to 1); null for "mean". */
    r2: number | null;
    /** Typical baseline miss in kWh; null when too few points to estimate. */
    residualStdKwh: number | null;
  } | null;
  recent: WeatherAnomalyMonth[];
  /** Sum of flagged months' kWh above the weather-expected level. */
  unexplainedKwh: number;
  note?: string;
}

export interface WeatherAnomalyReport {
  generatedAt: string;
  months: number;
  recentMonths: number;
  thresholdPct: number;
  sites: WeatherAnomalySite[];
  method: string[];
}

export interface WeatherAnomalyOptions {
  siteId?: string;
  /** Completed months of history to use (default 6). */
  months?: number;
  /** Most recent months to test against the earlier baseline (default 2). */
  recentMonths?: number;
  /** Flag a month when actual exceeds expected by more than this (default 15). */
  thresholdPct?: number;
  now?: Date;
}

interface LinearFit {
  intercept: number;
  slope: number;
  r2: number;
}

function fitLine(xs: number[], ys: number[]): LinearFit | undefined {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - meanX) ** 2;
    sxy += (xs[i]! - meanX) * (ys[i]! - meanY);
    syy += (ys[i]! - meanY) ** 2;
  }
  if (sxx === 0) return undefined;
  const slope = sxy / sxx;
  return {
    slope,
    intercept: meanY - slope * meanX,
    r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy),
  };
}

function sumByMonth<T>(
  rows: T[],
  dateOf: (row: T) => string,
  valueOf: (row: T) => number,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const month = dateOf(row).slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + valueOf(row));
  }
  return totals;
}

export async function findWeatherAnomalies(
  client: VoltViewClient,
  options: WeatherAnomalyOptions = {},
): Promise<WeatherAnomalyReport> {
  const now = options.now ?? new Date();
  const months = options.months ?? 6;
  const recentMonths = options.recentMonths ?? 2;
  const thresholdPct = options.thresholdPct ?? 15;
  const currentMonth = now.toISOString().slice(0, 7);

  const [allSites, seriesResponse] = await Promise.all([
    client.listSites(),
    client.getTimeSeries({
      siteId: options.siteId,
      granularity: "month",
      // One extra month so a partial current month can be dropped.
      ...(options.siteId
        ? {
            from: new Date(
              Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1),
            ).toISOString(),
            to: now.toISOString(),
          }
        : { lookback: `${months + 1}m` }),
      unit: options.siteId ? "kWh" : undefined,
    }),
  ]);
  const siteNames = new Map(allSites.map((s) => [s.id, s.name]));

  const sites = await Promise.all(
    asArray(seriesResponse).map(async (series): Promise<WeatherAnomalySite> => {
      const base = {
        siteId: series.siteId,
        siteName: siteNames.get(series.siteId) ?? null,
      };
      const insufficient = (note: string): WeatherAnomalySite => ({
        ...base,
        status: "insufficient_data",
        baseline: null,
        recent: [],
        unexplainedKwh: 0,
        note,
      });

      const kwhByMonth = sumByMonth(
        series.data.filter((p) => p.unit === "kWh"),
        (p) => p.timestamp,
        (p) => p.value,
      );
      const monthKeys = [...kwhByMonth.keys()]
        .filter((m) => m < currentMonth)
        .sort()
        .slice(-months);
      if (monthKeys.length < recentMonths + 3) {
        return insufficient(
          `Only ${monthKeys.length} completed month(s) of consumption; need at least ${recentMonths + 3}.`,
        );
      }

      let degreeDays: DegreeDays;
      try {
        const [fromYear, fromMonth] = monthKeys[0]!.split("-").map(Number);
        degreeDays = await client.getDegreeDays({
          siteId: series.siteId,
          from: new Date(Date.UTC(fromYear!, fromMonth! - 1, 1)).toISOString(),
          to: new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1,
          ).toISOString(),
        });
      } catch {
        return insufficient("Degree days could not be read for this site.");
      }
      const hddByMonth = sumByMonth(
        degreeDays.data,
        (d) => d.date,
        (d) => d.hdd,
      );
      const missing = monthKeys.filter((m) => !hddByMonth.has(m));
      if (missing.length > 0) {
        return insufficient(`No degree days for: ${missing.join(", ")}.`);
      }

      const baselineKeys = monthKeys.slice(0, -recentMonths);
      const recentKeys = monthKeys.slice(-recentMonths);
      const xs = baselineKeys.map((m) => hddByMonth.get(m)!);
      const ys = baselineKeys.map((m) => kwhByMonth.get(m)!);
      const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;

      // A negative slope means heating is not what drives this site's load,
      // so extrapolating it into colder months would be misleading.
      const fit = fitLine(xs, ys);
      const useFit = fit !== undefined && fit.slope >= 0;
      const predict = (hdd: number) =>
        useFit ? fit.intercept + fit.slope * hdd : meanY;

      const residuals = ys.map((y, i) => y - predict(xs[i]!));
      const degreesOfFreedom = ys.length - (useFit ? 2 : 1);
      const residualStd =
        degreesOfFreedom > 0
          ? Math.sqrt(
              residuals.reduce((sum, r) => sum + r * r, 0) / degreesOfFreedom,
            )
          : null;

      const minHdd = Math.min(...xs);
      const maxHdd = Math.max(...xs);
      const recent: WeatherAnomalyMonth[] = recentKeys.map((month) => {
        const actual = kwhByMonth.get(month)!;
        const hdd = hddByMonth.get(month)!;
        const expected = predict(hdd);
        const deviation = actual - expected;
        const deviationPct = expected > 0 ? (deviation / expected) * 100 : 0;
        return {
          month,
          actualKwh: round2(actual),
          heatingDegreeDays: round2(hdd),
          expectedKwh: round2(expected),
          deviationKwh: round2(deviation),
          deviationPct: round2(deviationPct),
          extrapolated: hdd < minHdd || hdd > maxHdd,
          flagged:
            deviationPct > thresholdPct &&
            (residualStd === null || deviation > 2 * residualStd),
        };
      });

      const unexplainedKwh = round2(
        recent
          .filter((m) => m.flagged)
          .reduce((sum, m) => sum + m.deviationKwh, 0),
      );

      return {
        ...base,
        status: unexplainedKwh > 0 ? "anomaly" : "normal",
        baseline: {
          months: baselineKeys,
          model: useFit ? "regression" : "mean",
          interceptKwh: round2(useFit ? fit.intercept : meanY),
          slopeKwhPerHdd: round2(useFit ? fit.slope : 0),
          r2: useFit ? round2(fit.r2) : null,
          residualStdKwh: residualStd === null ? null : round2(residualStd),
        },
        recent,
        unexplainedKwh,
      };
    }),
  );

  sites.sort((a, b) => b.unexplainedKwh - a.unexplainedKwh);

  return {
    generatedAt: now.toISOString(),
    months,
    recentMonths,
    thresholdPct,
    sites,
    method: [
      `For each site, monthly kWh from the ${months} most recent completed months is split into a baseline and the latest ${recentMonths} month(s). The current, incomplete month is ignored.`,
      "The baseline is fitted as kWh = intercept + slope x heating degree days (ordinary least squares). If the slope is negative or HDD does not vary, a flat baseline average is used instead.",
      `A recent month is flagged when actual kWh is more than ${thresholdPct}% above the weather-expected value and more than twice the baseline's typical miss.`,
      "Baselines of a few months are short. Treat r2 and 'extrapolated' as a guide to how far to trust each expected value; cooling demand is not modelled.",
    ],
  };
}
