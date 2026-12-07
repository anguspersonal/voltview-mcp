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

  it("uses completed calendar months and realistic UK seasonal weather with a Manchester anomaly", async () => {
    const ts = await client.getTimeSeries({ siteId: "site-man-hub" });
    const dd = await client.getDegreeDays({ siteId: "site-man-hub" });

    expect(Array.isArray(ts)).toBe(false);
    if (!Array.isArray(ts)) {
      // On 2026-12-07, last 6 completed months are Jun..Nov 2026 (no partial Dec)
      expect(ts.data[0]!.timestamp.slice(0, 7)).toBe("2026-06");
      expect(ts.data[ts.data.length - 1]!.timestamp.slice(0, 7)).toBe("2026-11");

      const baseline = ts.data[0]!.value;
      const latest = ts.data[ts.data.length - 1]!.value;
      expect(latest).toBeGreaterThan(baseline * 1.25);
    }

    // Summer July (index 1) has realistic UK summer temperature (>15°C) and low HDD (<50)
    const july = dd.data[1]!;
    expect(july.date).toBe("2026-07-01");
    expect(july.avgTemp).toBeGreaterThan(15);
    expect(july.hdd).toBeLessThan(50);

    // Manchester final month dips below prior month HDD while usage climbs
    const prevHdd = dd.data[4]!.hdd;
    const latestHdd = dd.data[5]!.hdd;
    expect(latestHdd).toBeLessThan(prevHdd);
  });

  it("reconciles hourly load curves with monthly kWh and honours pre-spike vs post-spike dates", async () => {
    const sites = await client.listSites();
    for (const site of sites) {
      const lc = await client.getLoadCurve({ siteId: site.id });
      const ts = await client.getTimeSeries({ siteId: site.id });
      if (!Array.isArray(lc) && !Array.isArray(ts)) {
        const avgKw =
          lc.data.reduce((sum, pt) => sum + pt.value, 0) / lc.data.length;
        const impliedMonthlyKwh = avgKw * 720;
        const actualMonthlyKwh = ts.data[ts.data.length - 1]!.value;
        expect(Math.abs(impliedMonthlyKwh - actualMonthlyKwh) / actualMonthlyKwh).toBeLessThan(
          0.03,
        );
      }
    }

    // Manchester pre-spike (August) vs post-spike (November) overnight load
    const preSpike = await client.getLoadCurve({
      siteId: "site-man-hub",
      from: "2026-08-15T00:00:00.000Z",
    });
    const postSpike = await client.getLoadCurve({
      siteId: "site-man-hub",
      from: "2026-11-20T00:00:00.000Z",
    });

    if (!Array.isArray(preSpike) && !Array.isArray(postSpike)) {
      expect(preSpike.data[0]!.timestamp).toBe("2026-08-15T00:00:00.000Z");
      expect(postSpike.data[0]!.timestamp).toBe("2026-11-20T00:00:00.000Z");
      // Overnight 03:00 demand jumped from ~55 kW pre-spike to ~141 kW post-spike
      expect(preSpike.data[3]!.value).toBeLessThan(65);
      expect(postSpike.data[3]!.value).toBeGreaterThan(130);
    }
  });

  it("covers all 4 sites with electricity invoices and isolates the Birmingham overcharge", async () => {
    const invoices = await client.getInvoices();
    expect(invoices).toHaveLength(4);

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
