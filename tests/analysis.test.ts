import { describe, expect, it } from "vitest";
import { auditInvoices, getContractRenewals } from "../src/analysis.js";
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
    expect(checks).toEqual(["rate_above_contract", "estimated_read"]);

    // (0.31 billed - 0.24 highest contracted) x 52,400 kWh
    expect(line!.minimumOverchargeGbp).toBe(3668);
    expect(report.totalMinimumOverchargeGbp).toBe(3668);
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
