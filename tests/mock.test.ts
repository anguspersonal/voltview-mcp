import { describe, expect, it } from "vitest";
import { MockVoltViewClient } from "../src/mock-data.js";

const FIXED_DATE = new Date("2026-12-07T12:00:00.000Z");

describe("MockVoltViewClient fixtures", () => {
  const client = new MockVoltViewClient(FIXED_DATE);

  it("provides 4 UK commercial sites with valid MPAN and MPRN formats", async () => {
    const sites = await client.listSites();
    expect(sites).toHaveLength(4);

    for (const site of sites) {
      const meters = await client.getSiteMeters(site.id);
      expect(meters.length).toBeGreaterThanOrEqual(2);

      const elec = meters.find((m) => m.utilityType === "ELECTRICITY");
      const gas = meters.find((m) => m.utilityType === "GAS");
      expect(elec?.mpxn).toMatch(/^\d{13}$/);
      expect(gas?.mpxn).toMatch(/^\d{6,10}$/);
    }
  });

  it("includes at least one tariff contract renewing within 120 days", async () => {
    const tariffs = await client.getTariffs();
    const msPerDay = 24 * 60 * 60 * 1000;

    const renewingSoon = tariffs.filter((t) => {
      const daysUntilEnd =
        (new Date(t.endDate).getTime() - FIXED_DATE.getTime()) / msPerDay;
      return daysUntilEnd > 0 && daysUntilEnd <= 120;
    });

    expect(renewingSoon.length).toBeGreaterThanOrEqual(1);
    expect(renewingSoon.some((t) => t.siteId === "site-brs-ret")).toBe(true);
  });

  it("includes a consumption spike against falling degree days at Trafford Park", async () => {
    const ts = await client.getTimeSeries({ siteId: "site-man-hub" });
    const dd = await client.getDegreeDays({ siteId: "site-man-hub" });

    expect(Array.isArray(ts)).toBe(false);
    if (!Array.isArray(ts)) {
      const baseline = ts.data[0]!.value;
      const latest = ts.data[ts.data.length - 1]!.value;
      expect(latest).toBeGreaterThan(baseline * 1.25);
    }

    const earlierHdd = dd.data[2]!.hdd;
    const latestHdd = dd.data[dd.data.length - 1]!.hdd;
    expect(latestHdd).toBeLessThan(earlierHdd);
  });

  it("includes an invoice discrepancy at Aston Precision Engineering", async () => {
    const invoices = await client.getInvoices();
    const edfInvoice = invoices.find((inv) =>
      inv.items?.some((item) => item.invoiceNumber === "INV-EDF-2026-4419"),
    );
    expect(edfInvoice).toBeDefined();

    const supplyPoint = edfInvoice!.items![0]!.supplyPoints![0]!;
    expect(supplyPoint.mpanMprn).toBe("1400072918345");
    expect(supplyPoint.meterReadings?.[0]?.type).toBe("estimated");
    expect(supplyPoint.consumption?.total).toBe(52400);

    const ts = await client.getTimeSeries({ siteId: "site-bhm-mfg" });
    if (!Array.isArray(ts)) {
      const meteredLatest = ts.data[ts.data.length - 1]!.value;
      expect(supplyPoint.consumption!.total!).toBeGreaterThan(
        meteredLatest * 1.2,
      );
    }
  });

  it("throws a helpful error for unknown siteIds", async () => {
    await expect(client.getSiteMeters("site-does-not-exist")).rejects.toThrow(
      /Available mock sites/,
    );
  });
});
