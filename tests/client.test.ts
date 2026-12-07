import { describe, expect, it, vi } from "vitest";
import { LiveVoltViewClient, VoltViewApiError } from "../src/client.js";
import { resolveRuntimeConfig } from "../src/index.js";

function createMockFetch(payload: unknown = [], status = 200) {
  return vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

describe("LiveVoltViewClient", () => {
  it("sends credentials strictly in x-api-key and never sets Authorization", async () => {
    const mockFetch = createMockFetch([]);
    const client = new LiveVoltViewClient({
      apiKey: "vv_live_secret_key",
      fetchImpl: mockFetch,
    });

    await client.listSites();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.voltview.co.uk/v1/sites");
    expect(init?.method).toBe("GET");

    const headers = new Headers(init?.headers);
    expect(headers.get("x-api-key")).toBe("vv_live_secret_key");
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("Authorization")).toBeNull();
  });

  it("rejects an empty API key on construction", () => {
    expect(() => new LiveVoltViewClient({ apiKey: "   " })).toThrow(
      /VOLTVIEW_API_KEY/,
    );
  });

  it("routes site-optional endpoints to all-sites vs per-site paths and encodes query params", async () => {
    const mockFetch = createMockFetch({});
    const client = new LiveVoltViewClient({
      apiKey: "vv_test",
      baseUrl: "https://api.voltview.co.uk/",
      fetchImpl: mockFetch,
    });

    await client.getTariffs();
    await client.getTariffs({ siteId: "site-ldn-hq", utility: "ELECTRICITY" });
    await client.getLoadCurve({
      siteId: "site-man-hub",
      summaryLevel: "hour",
      unit: "kW",
      from: "2026-01-01T00:00:00.000Z",
    });
    await client.getTimeSeries({
      granularity: "month",
      lookback: "6m",
    });
    await client.lookupMetersByPostcode({
      postcode: "SE1 1XW",
      fuelType: "electricity",
    });
    await client.getDegreeDays({
      siteId: "site-man-hub",
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-06-30T23:59:59.999Z",
    });

    const calledUrls = mockFetch.mock.calls.map(([u]) => String(u));
    expect(calledUrls).toEqual([
      "https://api.voltview.co.uk/v1/sites/tariffs",
      "https://api.voltview.co.uk/v1/sites/site-ldn-hq/tariffs?utility=ELECTRICITY",
      "https://api.voltview.co.uk/v1/sites/site-man-hub/loadCurve?from=2026-01-01T00%3A00%3A00.000Z&summaryLevel=hour&unit=kW",
      "https://api.voltview.co.uk/v1/sites/timeSeries?granularity=month&lookback=6m",
      "https://api.voltview.co.uk/v1/meter/lookup?postcode=SE1+1XW&fuelType=electricity",
      "https://api.voltview.co.uk/v1/sites/site-man-hub/degreeDays?from=2026-01-01T00%3A00%3A00.000Z&to=2026-06-30T23%3A59%3A59.999Z",
    ]);
  });

  it("throws VoltViewApiError with status and response body on non-2xx", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response("Unauthorized: invalid API key", { status: 401 }),
    );
    const client = new LiveVoltViewClient({
      apiKey: "bad-key",
      fetchImpl: mockFetch,
    });

    await expect(client.listSites()).rejects.toBeInstanceOf(VoltViewApiError);
    await expect(client.listSites()).rejects.toThrow(/401/);
  });
});

describe("resolveRuntimeConfig", () => {
  it("selects mock mode when --mock is passed even without VOLTVIEW_API_KEY", () => {
    const config = resolveRuntimeConfig(["--mock"], {});
    expect(config.mode).toBe("mock");
  });

  it("selects live mode when VOLTVIEW_API_KEY is set", () => {
    const config = resolveRuntimeConfig([], {
      VOLTVIEW_API_KEY: "vv_live_123",
    });
    expect(config.mode).toBe("live");
    expect(config.apiKey).toBe("vv_live_123");
  });

  it("throws when neither --mock nor VOLTVIEW_API_KEY is provided", () => {
    expect(() => resolveRuntimeConfig([], {})).toThrow(/VOLTVIEW_API_KEY/);
  });
});
