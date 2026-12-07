import { describe, expect, it } from "vitest";
import {
  auditInvoices,
  findWeatherAnomalies,
  getContractRenewals,
} from "../src/analysis.js";
import { MockVoltViewClient } from "../src/mock-data.js";

const NOW = new Date("2026-12-07T12:00:00.000Z");

describe("auditInvoices", () => {
  it("flags the planted EDF overcharge with a conservative GBP floor", async () => {
    const report = await auditInvoices(new MockVoltViewClient(NOW), { now: NOW });

    expect(report.supplyPointsChecked).toBe(4);
    expect(report.supplyPointsFlagged).toBe(1);

    const [line] = report.lines;
    expect(line!.invoiceNumber).toBe("INV-EDF-2026-4419");
    expect(line!.mpanMprn).toBe("1400072918345");
    expect(line!.siteId).toBe("site-bhm-mfg");

    const checks = line!.findings.map((f) => f.check);
    expect(checks).toEqual([
      "rate_above_contract",
      "billed_above_metered",
      "estimated_read",
    ]);

    // Volume: 52,400 billed vs 41,200 metered -> 11,200 kWh x £0.31
    expect(line!.meteredConsumptionKwh).toBe(41200);
    expect(line!.findings[1]!.varianceGbp).toBe(3472);
    // Rate: (0.31 billed - 0.24 highest contracted) x 41,200 metered kWh
    expect(line!.findings[0]!.varianceGbp).toBe(2884);
    // Equals billed net minus metered kWh at the top contracted rate plus
    // standing charge: 16,639 - (41,200 x 0.24 + 395).
    expect(line!.minimumOverchargeGbp).toBe(6356);
    expect(report.totalMinimumOverchargeGbp).toBe(6356);
    expect(report.supplyPointsReconciled).toBe(4);
  });

  it("falls back to a rate-only floor when metered data is unavailable", async () => {
    const client = new MockVoltViewClient(NOW);
    client.getTimeSeries = async () => {
      throw new Error("403 This key does not permit this operation");
    };

    const report = await auditInvoices(client, { now: NOW });
    const [line] = report.lines;
    expect(report.supplyPointsReconciled).toBe(0);
    expect(line!.meteredConsumptionKwh).toBeNull();
    expect(line!.findings.map((f) => f.check)).toEqual([
      "rate_above_contract",
      "estimated_read",
    ]);
    // (0.31 - 0.24) x 52,400 billed kWh
    expect(line!.minimumOverchargeGbp).toBe(3668);
  });

  it("does not reconcile when metered data only partly covers the period", async () => {
    const client = new MockVoltViewClient(NOW);
    const invoices = structuredClone(await client.getInvoices());
    for (const doc of invoices) {
      // A mid-month charge period needs daily data, which the fixtures lack.
      doc.items![0]!.chargeStartDate = "2026-10-15";
      doc.items![0]!.chargeEndDate = "2026-11-14";
    }
    client.getInvoices = async () => invoices;

    const report = await auditInvoices(client, { now: NOW });
    expect(report.supplyPointsReconciled).toBe(0);
    expect(
      report.lines.flatMap((l) => l.findings.map((f) => f.check)),
    ).not.toContain("billed_above_metered");
  });

  it("does not flag a blended rate that sits inside the contracted band", async () => {
    const report = await auditInvoices(new MockVoltViewClient(NOW), {
      now: NOW,
      siteId: "site-ldn-hq",
      includeClean: true,
    });
    expect(report.supplyPointsChecked).toBe(1);
    expect(report.lines[0]!.findings).toEqual([]);
    expect(report.supplyPointsFlagged).toBe(0);
  });

  it("reports invoices whose MPAN is not in the portfolio", async () => {
    const client = new MockVoltViewClient(NOW);
    const invoices = structuredClone(await client.getInvoices());
    invoices[0]!.items![0]!.supplyPoints![0]!.mpanMprn = "9999999999999";
    client.getInvoices = async () => invoices;

    const report = await auditInvoices(client, { now: NOW });
    const unmatched = report.lines.find((l) => l.mpanMprn === "9999999999999");
    expect(unmatched?.findings[0]?.check).toBe("no_matching_meter");
    expect(unmatched?.siteId).toBeNull();
  });
});

describe("getContractRenewals", () => {
  it("returns only contracts inside the window, soonest first", async () => {
    const report = await getContractRenewals(new MockVoltViewClient(NOW), {
      now: NOW,
    });

    expect(report.withinDays).toBe(120);
    expect(report.contracts.length).toBeGreaterThanOrEqual(1);
    for (const contract of report.contracts) {
      expect(contract.siteId).toBe("site-brs-ret");
      expect(contract.daysRemaining).toBeLessThanOrEqual(120);
      expect(contract.status).toBe("expiring");
      expect(contract.siteAnnualSpendGbp).toBeGreaterThan(0);
    }
    expect(report.contracts[0]!.daysRemaining).toBe(74);
  });

  it("widens with withinDays and still works without costs:read", async () => {
    const client = new MockVoltViewClient(NOW);
    client.getAnnualSpendAndSavings = async () => {
      throw new Error("403 This key does not permit this operation");
    };

    const report = await getContractRenewals(client, {
      now: NOW,
      withinDays: 1095,
    });
    const all = await client.getTariffs();
    expect(report.contracts).toHaveLength(all.length);
    expect(report.contracts[0]!.siteAnnualSpendGbp).toBeNull();
    expect(report.notes.join(" ")).toContain("costs:read");

    const days = report.contracts.map((c) => c.daysRemaining);
    expect(days).toEqual([...days].sort((a, b) => a - b));
  });
});

describe("findWeatherAnomalies", () => {
  it("flags only the site whose rise the weather does not explain", async () => {
    const report = await findWeatherAnomalies(new MockVoltViewClient(NOW), {
      now: NOW,
    });

    expect(report.sites).toHaveLength(4);
    const flagged = report.sites.filter((s) => s.status === "anomaly");
    expect(flagged.map((s) => s.siteId)).toEqual(["site-man-hub"]);

    const manchester = report.sites[0]!;
    expect(manchester.siteId).toBe("site-man-hub");
    expect(manchester.baseline?.model).toBe("regression");
    expect(manchester.baseline?.months).toHaveLength(4);
    expect(manchester.recent.map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    for (const month of manchester.recent) {
      expect(month.flagged).toBe(true);
      expect(month.deviationPct).toBeGreaterThan(25);
    }
    expect(manchester.unexplainedKwh).toBeGreaterThan(50000);

    for (const site of report.sites.slice(1)) {
      expect(site.status).toBe("normal");
      expect(site.unexplainedKwh).toBe(0);
    }
  });

  it("uses a flat baseline when load does not rise with heating demand", async () => {
    const client = new MockVoltViewClient(NOW);
    const series = structuredClone(
      await client.getTimeSeries({ siteId: "site-ldn-hq" }),
    );
    const one = Array.isArray(series) ? series[0]! : series;
    // Baseline load falls into September, the coldest baseline month, so
    // the fitted slope against HDD is negative.
    [40000, 39000, 36500, 30000, 36000, 36400].forEach((v, i) => {
      one.data[i]!.value = v;
    });
    client.getTimeSeries = async () => one;

    const report = await findWeatherAnomalies(client, {
      now: NOW,
      siteId: "site-ldn-hq",
    });
    const site = report.sites[0]!;
    expect(site.baseline?.model).toBe("mean");
    expect(site.baseline?.slopeKwhPerHdd).toBe(0);
    expect(site.recent[0]!.expectedKwh).toBe(36375);
    expect(site.status).toBe("normal");
  });

  it("reports insufficient data instead of guessing", async () => {
    const report = await findWeatherAnomalies(new MockVoltViewClient(NOW), {
      now: NOW,
      recentMonths: 4,
    });
    for (const site of report.sites) {
      expect(site.status).toBe("insufficient_data");
      expect(site.baseline).toBeNull();
      expect(site.note).toContain("completed month");
    }
  });
});
