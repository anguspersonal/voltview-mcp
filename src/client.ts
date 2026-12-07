import type {
  AnnualConsumptionAndEmissions,
  AnnualSpendAndSavings,
  CostQueryParams,
  DegreeDays,
  DegreeDaysQueryParams,
  EmissionsData,
  EmissionsQueryParams,
  EnergyCost,
  EnergyRecommendation,
  InvoiceDocument,
  LoadCurve,
  LoadCurveQueryParams,
  Meter,
  MeterLookupAddress,
  MeterLookupParams,
  PeakDemand,
  Site,
  Tariff,
  TariffQueryParams,
  TimeSeries,
  TimeSeriesQueryParams,
} from "./types.js";

export const DEFAULT_BASE_URL = "https://api.voltview.co.uk";

export interface VoltViewClient {
  listSites(): Promise<Site[]>;
  getSiteMeters(siteId: string): Promise<Meter[]>;
  lookupMetersByPostcode(
    params: MeterLookupParams,
  ): Promise<MeterLookupAddress[]>;
  getAnnualSpendAndSavings(
    siteId?: string,
  ): Promise<AnnualSpendAndSavings | AnnualSpendAndSavings[]>;
  getAnnualConsumptionAndEmissions(
    siteId?: string,
  ): Promise<AnnualConsumptionAndEmissions | AnnualConsumptionAndEmissions[]>;
  getPeakDemand(siteId?: string): Promise<PeakDemand | PeakDemand[]>;
  getTariffs(params?: TariffQueryParams): Promise<Tariff[]>;
  getInvoices(): Promise<InvoiceDocument[]>;
  getEnergyCosts(
    params?: CostQueryParams,
  ): Promise<EnergyCost | EnergyCost[]>;
  getLoadCurve(
    params?: LoadCurveQueryParams,
  ): Promise<LoadCurve | LoadCurve[]>;
  getTimeSeries(
    params?: TimeSeriesQueryParams,
  ): Promise<TimeSeries | TimeSeries[]>;
  getEmissions(
    params?: EmissionsQueryParams,
  ): Promise<EmissionsData | EmissionsData[]>;
  getDegreeDays(params: DegreeDaysQueryParams): Promise<DegreeDays>;
  getEnergyRecommendations(): Promise<EnergyRecommendation[]>;
}

export class VoltViewApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: string;

  constructor(status: number, path: string, body: string) {
    super(`VoltView API error ${status} on GET ${path}: ${body}`);
    this.name = "VoltViewApiError";
    this.status = status;
    this.path = path;
    this.body = body;
  }
}

export const DEFAULT_TIMEOUT_MS = 30_000;

export interface LiveClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Abort an upstream request after this many milliseconds (default 30s). */
  timeoutMs?: number;
}

/**
 * Strict read-only HTTP client for the VoltView API.
 * Sends credentials exclusively via the `x-api-key` header and never sets
 * `Authorization: Bearer` (VoltView rejects API keys in Authorization and
 * rejects requests that send both headers).
 */
export class LiveVoltViewClient implements VoltViewClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: LiveClientOptions) {
    const trimmedKey = options.apiKey.trim();
    if (!trimmedKey) {
      throw new Error(
        "VOLTVIEW_API_KEY is required in live mode. Pass --mock to run with local fixture data.",
      );
    }
    this.apiKey = trimmedKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async get<T>(
    path: string,
    query?: Record<string, string | undefined>,
  ): Promise<T> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== "") {
          url.searchParams.set(key, value);
        }
      }
    }

    const response = await this.fetchImpl(url.toString(), {
      method: "GET",
      headers: {
        "x-api-key": this.apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new VoltViewApiError(
        response.status,
        url.pathname + url.search,
        errorText || response.statusText,
      );
    }

    return (await response.json()) as T;
  }

  listSites(): Promise<Site[]> {
    return this.get<Site[]>("/v1/sites");
  }

  getSiteMeters(siteId: string): Promise<Meter[]> {
    return this.get<Meter[]>(`/v1/sites/${encodeURIComponent(siteId)}/meters`);
  }

  lookupMetersByPostcode(
    params: MeterLookupParams,
  ): Promise<MeterLookupAddress[]> {
    return this.get<MeterLookupAddress[]>("/v1/meter/lookup", {
      postcode: params.postcode,
      fuelType: params.fuelType,
    });
  }

  getAnnualSpendAndSavings(
    siteId?: string,
  ): Promise<AnnualSpendAndSavings | AnnualSpendAndSavings[]> {
    if (siteId) {
      return this.get<AnnualSpendAndSavings>(
        `/v1/sites/${encodeURIComponent(siteId)}/annualSpendAndSavings`,
      );
    }
    return this.get<AnnualSpendAndSavings[]>("/v1/sites/annualSpendAndSavings");
  }

  getAnnualConsumptionAndEmissions(
    siteId?: string,
  ): Promise<AnnualConsumptionAndEmissions | AnnualConsumptionAndEmissions[]> {
    if (siteId) {
      return this.get<AnnualConsumptionAndEmissions>(
        `/v1/sites/${encodeURIComponent(siteId)}/annualConsumptionAndEmissions`,
      );
    }
    return this.get<AnnualConsumptionAndEmissions[]>(
      "/v1/sites/annualConsumptionAndEmissions",
    );
  }

  getPeakDemand(siteId?: string): Promise<PeakDemand | PeakDemand[]> {
    if (siteId) {
      return this.get<PeakDemand>(
        `/v1/sites/${encodeURIComponent(siteId)}/peakDemand`,
      );
    }
    return this.get<PeakDemand[]>("/v1/sites/peakDemand");
  }

  getTariffs(params?: TariffQueryParams): Promise<Tariff[]> {
    if (params?.siteId) {
      return this.get<Tariff[]>(
        `/v1/sites/${encodeURIComponent(params.siteId)}/tariffs`,
        { utility: params.utility },
      );
    }
    return this.get<Tariff[]>("/v1/sites/tariffs");
  }

  getInvoices(): Promise<InvoiceDocument[]> {
    return this.get<InvoiceDocument[]>("/v1/sites/invoices");
  }

  getEnergyCosts(
    params?: CostQueryParams,
  ): Promise<EnergyCost | EnergyCost[]> {
    const query = {
      lookback: params?.lookback,
      granularity: params?.granularity,
      from: params?.from,
      to: params?.to,
    };
    if (params?.siteId) {
      return this.get<EnergyCost>(
        `/v1/sites/${encodeURIComponent(params.siteId)}/cost`,
        query,
      );
    }
    return this.get<EnergyCost[]>("/v1/sites/cost", query);
  }

  getLoadCurve(
    params?: LoadCurveQueryParams,
  ): Promise<LoadCurve | LoadCurve[]> {
    if (params?.siteId) {
      return this.get<LoadCurve>(
        `/v1/sites/${encodeURIComponent(params.siteId)}/loadCurve`,
        {
          from: params.from,
          to: params.to,
          summaryLevel: params.summaryLevel,
          unit: params.unit,
        },
      );
    }
    return this.get<LoadCurve[]>("/v1/sites/loadCurve", {
      from: params?.from,
      to: params?.to,
      summaryLevel: params?.summaryLevel,
    });
  }

  getTimeSeries(
    params?: TimeSeriesQueryParams,
  ): Promise<TimeSeries | TimeSeries[]> {
    if (params?.siteId) {
      return this.get<TimeSeries>(
        `/v1/sites/${encodeURIComponent(params.siteId)}/timeSeries`,
        {
          granularity: params.granularity,
          from: params.from,
          to: params.to,
          unit: params.unit,
        },
      );
    }
    return this.get<TimeSeries[]>("/v1/sites/timeSeries", {
      granularity: params?.granularity,
      from: params?.from,
      to: params?.to,
      lookback: params?.lookback,
    });
  }

  getEmissions(
    params?: EmissionsQueryParams,
  ): Promise<EmissionsData | EmissionsData[]> {
    const query = { lookback: params?.lookback };
    if (params?.siteId) {
      return this.get<EmissionsData>(
        `/v1/sites/${encodeURIComponent(params.siteId)}/emissions`,
        query,
      );
    }
    return this.get<EmissionsData[]>("/v1/sites/emissions", query);
  }

  getDegreeDays(params: DegreeDaysQueryParams): Promise<DegreeDays> {
    return this.get<DegreeDays>(
      `/v1/sites/${encodeURIComponent(params.siteId)}/degreeDays`,
      {
        from: params.from,
        to: params.to,
      },
    );
  }

  getEnergyRecommendations(): Promise<EnergyRecommendation[]> {
    return this.get<EnergyRecommendation[]>("/v1/energyRecommendation");
  }
}
