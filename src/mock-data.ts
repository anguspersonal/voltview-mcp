import type { VoltViewClient } from "./client.js";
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(base: Date, days: number): Date {
  const copy = new Date(base.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function monthStarts(referenceDate: Date, count: number): string[] {
  const dates: string[] = [];
  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth();
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(year, month - i, 1, 0, 0, 0));
    dates.push(dt.toISOString());
  }
  return dates;
}

const WEEKDAYS: Tariff["rates"][number]["daysOfWeek"] = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
];

const ALL_DAYS: Tariff["rates"][number]["daysOfWeek"] = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
];

export interface MockPortfolioFixtures {
  sites: Site[];
  metersBySite: Record<string, Meter[]>;
  annualSpendAndSavings: AnnualSpendAndSavings[];
  annualConsumptionAndEmissions: AnnualConsumptionAndEmissions[];
  peakDemand: PeakDemand[];
  tariffs: Tariff[];
  invoices: InvoiceDocument[];
  energyCosts: EnergyCost[];
  loadCurves: LoadCurve[];
  timeSeries: TimeSeries[];
  emissions: EmissionsData[];
  degreeDaysBySite: Record<string, DegreeDays>;
  recommendations: EnergyRecommendation[];
}

export function buildMockPortfolio(
  referenceDate: Date = new Date(),
): MockPortfolioFixtures {
  const months = monthStarts(referenceDate, 6);
  const latestMonthIso = months[months.length - 1] ?? referenceDate.toISOString();
  const periodLabel = `${months[0]!.slice(0, 7)} to ${latestMonthIso.slice(0, 7)}`;

  // Clifton Retail Courtyard electricity contract renews in 74 days (within 120-day procurement window)
  const renewingStart = formatDate(addDays(referenceDate, -656));
  const renewingEnd = formatDate(addDays(referenceDate, 74));

  const standardStart = formatDate(addDays(referenceDate, -300));
  const standardEnd = formatDate(addDays(referenceDate, 430));

  const longStart = formatDate(addDays(referenceDate, -180));
  const longEnd = formatDate(addDays(referenceDate, 550));

  const sites: Site[] = [
    {
      id: "site-ldn-hq",
      name: "Thames House Offices",
      address: "42 Borough High Street, London",
      postcode: "SE1 1XW",
      region: "London",
      floorArea: 3450,
      buildingType: "Office",
      meterCount: 2,
      utilities: ["ELECTRICITY", "GAS"],
      status: "ACTIVE",
    },
    {
      id: "site-man-hub",
      name: "Trafford Park Distribution Hub",
      address: "Unit 14 Westinghouse Road, Manchester",
      postcode: "M17 1PY",
      region: "North West",
      floorArea: 8200,
      buildingType: "Logistics Warehouse",
      meterCount: 2,
      utilities: ["ELECTRICITY", "GAS"],
      status: "ACTIVE",
    },
    {
      id: "site-brs-ret",
      name: "Clifton Retail Courtyard",
      address: "18 Whiteladies Road, Bristol",
      postcode: "BS8 2LG",
      region: "South West",
      floorArea: 1920,
      buildingType: "Retail",
      meterCount: 2,
      utilities: ["ELECTRICITY", "GAS"],
      status: "ACTIVE",
    },
    {
      id: "site-bhm-mfg",
      name: "Aston Precision Engineering",
      address: "9 Lichfield Road, Birmingham",
      postcode: "B6 5RW",
      region: "West Midlands",
      floorArea: 5100,
      buildingType: "Light Industrial",
      meterCount: 2,
      utilities: ["ELECTRICITY", "GAS"],
      status: "ACTIVE",
    },
  ];

  // Valid UK MPANs (13 digits with authentic UK DNO prefixes: 12 London, 16 North West, 22 South West, 14 West Midlands)
  // Valid UK MPRNs (10 digits)
  const metersBySite: Record<string, Meter[]> = {
    "site-ldn-hq": [
      {
        id: "mtr-ldn-elec-01",
        siteId: "site-ldn-hq",
        mpxn: "1200045891234",
        utilityType: "ELECTRICITY",
        meterSerialNumber: "E21L849201",
        supplier: "Octopus Energy Business",
        status: "ACTIVE",
        createdAt: "2023-04-12T09:00:00.000Z",
      },
      {
        id: "mtr-ldn-gas-01",
        siteId: "site-ldn-hq",
        mpxn: "2847193045",
        utilityType: "GAS",
        meterSerialNumber: "G19L338120",
        supplier: "TotalEnergies Gas & Power",
        status: "ACTIVE",
        createdAt: "2023-04-12T09:05:00.000Z",
      },
    ],
    "site-man-hub": [
      {
        id: "mtr-man-elec-01",
        siteId: "site-man-hub",
        mpxn: "1600083412987",
        utilityType: "ELECTRICITY",
        meterSerialNumber: "E22M614902",
        supplier: "EDF Business",
        status: "ACTIVE",
        createdAt: "2023-06-01T10:00:00.000Z",
      },
      {
        id: "mtr-man-gas-01",
        siteId: "site-man-hub",
        mpxn: "3918472610",
        utilityType: "GAS",
        meterSerialNumber: "G20M774319",
        supplier: "Corona Energy",
        status: "ACTIVE",
        createdAt: "2023-06-01T10:10:00.000Z",
      },
    ],
    "site-brs-ret": [
      {
        id: "mtr-brs-elec-01",
        siteId: "site-brs-ret",
        mpxn: "2200039184721",
        utilityType: "ELECTRICITY",
        meterSerialNumber: "E20B519084",
        supplier: "SSE Energy Solutions",
        status: "ACTIVE",
        createdAt: "2023-02-18T11:30:00.000Z",
      },
      {
        id: "mtr-brs-gas-01",
        siteId: "site-brs-ret",
        mpxn: "4192837465",
        utilityType: "GAS",
        meterSerialNumber: "G19B204811",
        supplier: "SSE Energy Solutions",
        status: "ACTIVE",
        createdAt: "2023-02-18T11:35:00.000Z",
      },
    ],
    "site-bhm-mfg": [
      {
        id: "mtr-bhm-elec-01",
        siteId: "site-bhm-mfg",
        mpxn: "1400072918345",
        utilityType: "ELECTRICITY",
        meterSerialNumber: "E23W908412",
        supplier: "EDF Business",
        status: "ACTIVE",
        createdAt: "2023-09-04T08:45:00.000Z",
      },
      {
        id: "mtr-bhm-gas-01",
        siteId: "site-bhm-mfg",
        mpxn: "5029384716",
        utilityType: "GAS",
        meterSerialNumber: "G21W118923",
        supplier: "TotalEnergies Gas & Power",
        status: "ACTIVE",
        createdAt: "2023-09-04T08:50:00.000Z",
      },
    ],
  };

  const annualSpendAndSavings: AnnualSpendAndSavings[] = [
    {
      siteId: "site-ldn-hq",
      period: "Last 12 months",
      spend: 112480.5,
      savings: 14820.25,
      comparisonPeriod: "Prior 12 months",
      previousSpend: 127300.75,
      spendChange: -11.64,
    },
    {
      siteId: "site-man-hub",
      period: "Last 12 months",
      spend: 248910.4,
      savings: -18420.6,
      comparisonPeriod: "Prior 12 months",
      previousSpend: 230489.8,
      spendChange: 7.99,
    },
    {
      siteId: "site-brs-ret",
      period: "Last 12 months",
      spend: 68420.15,
      savings: 6190.85,
      comparisonPeriod: "Prior 12 months",
      previousSpend: 74611.0,
      spendChange: -8.3,
    },
    {
      siteId: "site-bhm-mfg",
      period: "Last 12 months",
      spend: 184620.8,
      savings: 9840.2,
      comparisonPeriod: "Prior 12 months",
      previousSpend: 194461.0,
      spendChange: -5.06,
    },
  ];

  const annualConsumptionAndEmissions: AnnualConsumptionAndEmissions[] = [
    {
      siteId: "site-ldn-hq",
      period: "Last 12 months",
      consumption: 438200.0,
      emissions: 89392.8,
      emissionsIntensity: 0.2,
      comparisonPeriod: "Prior 12 months",
      previousConsumption: 462100.0,
      previousEmissions: 94268.4,
      consumptionChange: -5.17,
      emissionsChange: -5.17,
    },
    {
      siteId: "site-man-hub",
      period: "Last 12 months",
      consumption: 1094600.0,
      emissions: 218920.0,
      emissionsIntensity: 0.2,
      comparisonPeriod: "Prior 12 months",
      previousConsumption: 924500.0,
      previousEmissions: 184900.0,
      consumptionChange: 18.4,
      emissionsChange: 18.4,
    },
    {
      siteId: "site-brs-ret",
      period: "Last 12 months",
      consumption: 259400.0,
      emissions: 53436.4,
      emissionsIntensity: 0.21,
      comparisonPeriod: "Prior 12 months",
      previousConsumption: 266800.0,
      previousEmissions: 54960.8,
      consumptionChange: -2.77,
      emissionsChange: -2.77,
    },
    {
      siteId: "site-bhm-mfg",
      period: "Last 12 months",
      consumption: 762400.0,
      emissions: 155529.6,
      emissionsIntensity: 0.2,
      comparisonPeriod: "Prior 12 months",
      previousConsumption: 778900.0,
      previousEmissions: 158895.6,
      consumptionChange: -2.12,
      emissionsChange: -2.12,
    },
  ];

  const peakDemand: PeakDemand[] = [
    {
      siteId: "site-ldn-hq",
      peak: 118.4,
      timestamp: formatDate(addDays(referenceDate, -19)) + "T14:30:00.000Z",
      averageDemand: 54.2,
      loadFactor: 45.78,
    },
    {
      siteId: "site-man-hub",
      peak: 284.6,
      timestamp: formatDate(addDays(referenceDate, -11)) + "T03:00:00.000Z",
      averageDemand: 142.8,
      loadFactor: 50.18,
    },
    {
      siteId: "site-brs-ret",
      peak: 64.2,
      timestamp: formatDate(addDays(referenceDate, -24)) + "T12:00:00.000Z",
      averageDemand: 31.4,
      loadFactor: 48.91,
    },
    {
      siteId: "site-bhm-mfg",
      peak: 214.8,
      timestamp: formatDate(addDays(referenceDate, -8)) + "T10:30:00.000Z",
      averageDemand: 98.6,
      loadFactor: 45.9,
    },
  ];

  const tariffs: Tariff[] = [
    {
      siteId: "site-ldn-hq",
      supplier: "Octopus Energy Business",
      utility: "ELECTRICITY",
      tariffName: "Fixed Business Flex 24M",
      startDate: standardStart,
      endDate: standardEnd,
      rates: [
        {
          name: "Day Rate",
          rate: 0.24,
          startTime: "07:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
        {
          name: "Night Rate",
          rate: 0.18,
          startTime: "00:00:00",
          endTime: "06:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-ldn-hq",
      supplier: "TotalEnergies Gas & Power",
      utility: "GAS",
      tariffName: "Commercial Fixed Gas 24M",
      startDate: standardStart,
      endDate: standardEnd,
      rates: [
        {
          name: "All Hours Gas",
          rate: 0.06,
          startTime: "00:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-man-hub",
      supplier: "EDF Business",
      utility: "ELECTRICITY",
      tariffName: "EDF Fixed HH Supply 24M",
      startDate: longStart,
      endDate: longEnd,
      rates: [
        {
          name: "Weekday Day",
          rate: 0.23,
          startTime: "07:00:00",
          endTime: "19:59:59",
          daysOfWeek: WEEKDAYS,
        },
        {
          name: "Off-Peak & Weekend",
          rate: 0.17,
          startTime: "20:00:00",
          endTime: "06:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-man-hub",
      supplier: "Corona Energy",
      utility: "GAS",
      tariffName: "Corona Fixed Gas 24M",
      startDate: longStart,
      endDate: longEnd,
      rates: [
        {
          name: "All Hours Gas",
          rate: 0.06,
          startTime: "00:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      // RENEWAL WITHIN 120 DAYS (74 days from referenceDate)
      siteId: "site-brs-ret",
      supplier: "SSE Energy Solutions",
      utility: "ELECTRICITY",
      tariffName: "SSE Business Fixed 24M (Renewal Due)",
      startDate: renewingStart,
      endDate: renewingEnd,
      rates: [
        {
          name: "Day Rate",
          rate: 0.27,
          startTime: "07:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
        {
          name: "Night Rate",
          rate: 0.21,
          startTime: "00:00:00",
          endTime: "06:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-brs-ret",
      supplier: "SSE Energy Solutions",
      utility: "GAS",
      tariffName: "SSE Business Fixed Gas 24M (Renewal Due)",
      startDate: renewingStart,
      endDate: renewingEnd,
      rates: [
        {
          name: "All Hours Gas",
          rate: 0.07,
          startTime: "00:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-bhm-mfg",
      supplier: "EDF Business",
      utility: "ELECTRICITY",
      tariffName: "EDF Industrial Fixed 24M",
      startDate: standardStart,
      endDate: standardEnd,
      rates: [
        {
          name: "Day Rate",
          rate: 0.24,
          startTime: "07:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
        {
          name: "Night Rate",
          rate: 0.18,
          startTime: "00:00:00",
          endTime: "06:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
    {
      siteId: "site-bhm-mfg",
      supplier: "TotalEnergies Gas & Power",
      utility: "GAS",
      tariffName: "Commercial Fixed Gas 24M",
      startDate: standardStart,
      endDate: standardEnd,
      rates: [
        {
          name: "All Hours Gas",
          rate: 0.06,
          startTime: "00:00:00",
          endTime: "23:59:59",
          daysOfWeek: ALL_DAYS,
        },
      ],
    },
  ];

  // Monthly time series (6 months).
  // Trafford Park (site-man-hub) spikes sharply in the latest 2 months (+34%) despite mild/lower HDD.
  // Aston Precision (site-bhm-mfg) latest month actual metered electricity is 41,200 kWh,
  // whereas its EDF invoice billed 52,400 kWh on an estimated read at an out-of-contract rate (£0.31/kWh vs £0.24/kWh).
  const monthlyKwhBySite: Record<string, number[]> = {
    "site-ldn-hq": [36200, 35400, 34900, 35800, 36900, 37100],
    "site-man-hub": [78400, 77900, 79200, 81100, 108400, 114200],
    "site-brs-ret": [21100, 20800, 21400, 21900, 22100, 22300],
    "site-bhm-mfg": [41800, 40900, 42100, 41500, 41900, 41200],
  };

  const blendedRateBySite: Record<string, number> = {
    "site-ldn-hq": 0.22,
    "site-man-hub": 0.21,
    "site-brs-ret": 0.25,
    "site-bhm-mfg": 0.22,
  };

  const standingChargeBySite: Record<string, number> = {
    "site-ldn-hq": 240.0,
    "site-man-hub": 410.0,
    "site-brs-ret": 185.0,
    "site-bhm-mfg": 395.0,
  };

  const energyCosts: EnergyCost[] = sites.map((site) => {
    const series = monthlyKwhBySite[site.id]!;
    const rate = blendedRateBySite[site.id]!;
    const monthlyStanding = standingChargeBySite[site.id]!;
    const data = months.map((ts, idx) => {
      const consumption = round2(series[idx]!);
      const cost = round2(consumption * rate + monthlyStanding);
      return { timestamp: ts, cost, consumption };
    });
    const energyCost = round2(
      series.reduce((sum, kwh) => sum + kwh * rate, 0),
    );
    const standingCharges = round2(monthlyStanding * series.length);
    return {
      siteId: site.id,
      period: periodLabel,
      totalCost: round2(energyCost + standingCharges),
      energyCost,
      standingCharges,
      data,
    };
  });

  const timeSeries: TimeSeries[] = sites.map((site) => {
    const series = monthlyKwhBySite[site.id]!;
    return {
      siteId: site.id,
      granularity: "month",
      data: months.map((ts, idx) => ({
        timestamp: ts,
        value: round2(series[idx]!),
        unit: "kWh" as const,
      })),
    };
  });

  // 24-hour representative load curve for each site (hourly kW).
  // Trafford Park shows abnormally high overnight baseload (185-210 kW between 00:00 and 05:00) consistent with stuck BMS night setback.
  const baseDayIso = formatDate(addDays(referenceDate, -3));
  const loadCurves: LoadCurve[] = sites.map((site) => {
    const hourlyKw = Array.from({ length: 24 }, (_, hour) => {
      const isBusinessHour = hour >= 7 && hour <= 18;
      if (site.id === "site-man-hub") {
        // Anomalous flat overnight baseload + morning shift spike
        return isBusinessHour ? 245.0 + (hour % 4) * 9.5 : 194.0 + (hour % 3) * 4.5;
      }
      if (site.id === "site-ldn-hq") {
        return isBusinessHour ? 86.0 + (hour % 5) * 6.4 : 22.5 + (hour % 3) * 1.5;
      }
      if (site.id === "site-brs-ret") {
        return hour >= 8 && hour <= 20 ? 48.0 + (hour % 4) * 3.8 : 11.2 + (hour % 2) * 0.8;
      }
      // site-bhm-mfg
      return hour >= 6 && hour <= 17 ? 168.0 + (hour % 5) * 10.2 : 34.0 + (hour % 3) * 2.1;
    });

    return {
      siteId: site.id,
      data: hourlyKw.map((val, hour) => ({
        timestamp: `${baseDayIso}T${String(hour).padStart(2, "0")}:00:00.000Z`,
        value: round2(val),
        unit: "kW" as const,
      })),
    };
  });

  const emissions: EmissionsData[] = [
    {
      siteId: "site-ldn-hq",
      period: "Last 12 months",
      emissions: 89392.8,
      emissionsIntensity: 0.2,
      emissionsBySource: {
        electricity: 61480.4,
        gas: 27912.4,
        other: 0,
      },
      historicalData: [
        { period: "Prior 12 months", emissions: 94268.4 },
        { period: "Last 12 months", emissions: 89392.8 },
      ],
      carbonSavings: 4875.6,
    },
    {
      siteId: "site-man-hub",
      period: "Last 12 months",
      emissions: 218920.0,
      emissionsIntensity: 0.2,
      emissionsBySource: {
        electricity: 149210.0,
        gas: 69710.0,
        other: 0,
      },
      historicalData: [
        { period: "Prior 12 months", emissions: 184900.0 },
        { period: "Last 12 months", emissions: 218920.0 },
      ],
      carbonSavings: -34020.0,
    },
    {
      siteId: "site-brs-ret",
      period: "Last 12 months",
      emissions: 53436.4,
      emissionsIntensity: 0.21,
      emissionsBySource: {
        electricity: 38910.2,
        gas: 14526.2,
        other: 0,
      },
      historicalData: [
        { period: "Prior 12 months", emissions: 54960.8 },
        { period: "Last 12 months", emissions: 53436.4 },
      ],
      carbonSavings: 1524.4,
    },
    {
      siteId: "site-bhm-mfg",
      period: "Last 12 months",
      emissions: 155529.6,
      emissionsIntensity: 0.2,
      emissionsBySource: {
        electricity: 112410.6,
        gas: 43119.0,
        other: 0,
      },
      historicalData: [
        { period: "Prior 12 months", emissions: 158895.6 },
        { period: "Last 12 months", emissions: 155529.6 },
      ],
      carbonSavings: 3366.0,
    },
  ];

  // Degree days aligned to the same 6-month window.
  // Notice that in the latest 2 months HDD actually stayed moderate/slightly lower (162 -> 158 -> 149) for Manchester,
  // proving Trafford Park's +34% consumption jump is non-weather-driven!
  const hddProfiles: Record<string, Array<{ hdd: number; cdd: number; avgTemp: number }>> = {
    "site-ldn-hq": [
      { hdd: 112.4, cdd: 4.2, avgTemp: 12.1 },
      { hdd: 118.6, cdd: 3.1, avgTemp: 11.7 },
      { hdd: 124.2, cdd: 1.5, avgTemp: 11.3 },
      { hdd: 131.8, cdd: 0.4, avgTemp: 10.8 },
      { hdd: 136.4, cdd: 0.0, avgTemp: 10.4 },
      { hdd: 139.2, cdd: 0.0, avgTemp: 10.1 },
    ],
    "site-man-hub": [
      { hdd: 154.2, cdd: 1.2, avgTemp: 10.4 },
      { hdd: 158.8, cdd: 0.8, avgTemp: 10.1 },
      { hdd: 162.4, cdd: 0.2, avgTemp: 9.8 },
      { hdd: 159.1, cdd: 0.0, avgTemp: 10.0 },
      { hdd: 151.6, cdd: 0.0, avgTemp: 10.6 },
      { hdd: 148.9, cdd: 0.0, avgTemp: 10.8 },
    ],
    "site-brs-ret": [
      { hdd: 118.0, cdd: 2.4, avgTemp: 11.9 },
      { hdd: 121.5, cdd: 1.8, avgTemp: 11.6 },
      { hdd: 126.3, cdd: 0.9, avgTemp: 11.2 },
      { hdd: 129.8, cdd: 0.2, avgTemp: 10.9 },
      { hdd: 132.1, cdd: 0.0, avgTemp: 10.7 },
      { hdd: 134.5, cdd: 0.0, avgTemp: 10.5 },
    ],
    "site-bhm-mfg": [
      { hdd: 138.4, cdd: 1.9, avgTemp: 11.0 },
      { hdd: 141.2, cdd: 1.1, avgTemp: 10.8 },
      { hdd: 145.6, cdd: 0.4, avgTemp: 10.5 },
      { hdd: 148.9, cdd: 0.0, avgTemp: 10.2 },
      { hdd: 150.4, cdd: 0.0, avgTemp: 10.1 },
      { hdd: 147.8, cdd: 0.0, avgTemp: 10.3 },
    ],
  };

  const degreeDaysBySite: Record<string, DegreeDays> = {};
  for (const site of sites) {
    const profile = hddProfiles[site.id]!;
    const data = months.map((ts, idx) => ({
      date: ts.slice(0, 10),
      hdd: round2(profile[idx]!.hdd),
      cdd: round2(profile[idx]!.cdd),
      avgTemp: round2(profile[idx]!.avgTemp),
    }));
    degreeDaysBySite[site.id] = {
      siteId: site.id,
      period: {
        from: data[0]!.date,
        to: data[data.length - 1]!.date,
      },
      heatingDegreeDays: round2(data.reduce((s, d) => s + d.hdd, 0)),
      coolingDegreeDays: round2(data.reduce((s, d) => s + d.cdd, 0)),
      data,
    };
  }

  const invChargeStart = formatDate(addDays(referenceDate, -35));
  const invChargeEnd = formatDate(addDays(referenceDate, -5));
  const invDate = formatDate(addDays(referenceDate, -2));
  const invDueDate = formatDate(addDays(referenceDate, 26));

  // Invoices: Aston Precision Engineering (MPAN 1400072918345) has a clear billing discrepancy:
  // - Metered consumption in timeSeries/cost for the month is 41,200 kWh (~£9,459.00 net including standing charges)
  // - EDF invoice billed 52,400 kWh using an ESTIMATED reading at an out-of-contract rate (£0.31/kWh instead of £0.24 day / £0.18 night)
  // - Resulting net charge £16,639.00 vs expected ~£9,459.00 -> ~£7,180.00 overcharge before VAT.
  const invoices: InvoiceDocument[] = [
    {
      documentType: "invoice",
      isStatement: false,
      supplierName: "Octopus Energy Business",
      supplierAccountNumber: "OCT-BIZ-441209",
      customerName: "Meridian Commercial Estates Ltd",
      billingAddress: "42 Borough High Street, London, SE1 1XW",
      items: [
        {
          itemType: "invoice",
          invoiceNumber: "INV-OCT-2026-8841",
          invoiceDate: invDate,
          dueDate: invDueDate,
          chargeStartDate: invChargeStart,
          chargeEndDate: invChargeEnd,
          netAmount: 8402.0,
          vatAmount: 1680.4,
          totalAmount: 10082.4,
          previousBalance: 0.0,
          outstandingBalance: 10082.4,
          supplyPoints: [
            {
              mpanMprn: "1200045891234",
              supplyType: "electricity",
              meterSerialNumber: "E21L849201",
              consumption: { total: 37100.0, unit: "kWh" },
              charges: {
                unitRate: 0.22,
                standingCharge: 240.0,
                netAmount: 8402.0,
                totalAmount: 10082.4,
              },
              meterReadings: [
                {
                  date: invChargeEnd,
                  type: "actual",
                  reading: "482910.00",
                  unit: "kWh",
                  register: "day",
                },
              ],
            },
          ],
        },
      ],
    },
    {
      documentType: "invoice",
      isStatement: false,
      supplierName: "EDF Business",
      supplierAccountNumber: "EDF-COM-902184",
      customerName: "Meridian Commercial Estates Ltd",
      billingAddress: "9 Lichfield Road, Birmingham, B6 5RW",
      items: [
        {
          itemType: "invoice",
          invoiceNumber: "INV-EDF-2026-4419",
          invoiceDate: invDate,
          dueDate: invDueDate,
          chargeStartDate: invChargeStart,
          chargeEndDate: invChargeEnd,
          netAmount: 16639.0,
          vatAmount: 3327.8,
          totalAmount: 19966.8,
          previousBalance: 0.0,
          outstandingBalance: 19966.8,
          supplyPoints: [
            {
              mpanMprn: "1400072918345",
              supplyType: "electricity",
              meterSerialNumber: "E23W908412",
              consumption: { total: 52400.0, unit: "kWh" },
              charges: {
                unitRate: 0.31,
                standingCharge: 395.0,
                netAmount: 16639.0,
                totalAmount: 19966.8,
              },
              meterReadings: [
                {
                  date: invChargeEnd,
                  type: "estimated",
                  reading: "914220.00",
                  unit: "kWh",
                  register: "day",
                },
              ],
            },
          ],
        },
      ],
    },
    {
      documentType: "invoice",
      isStatement: false,
      supplierName: "SSE Energy Solutions",
      supplierAccountNumber: "SSE-RET-318920",
      customerName: "Meridian Commercial Estates Ltd",
      billingAddress: "18 Whiteladies Road, Bristol, BS8 2LG",
      items: [
        {
          itemType: "invoice",
          invoiceNumber: "INV-SSE-2026-1904",
          invoiceDate: invDate,
          dueDate: invDueDate,
          chargeStartDate: invChargeStart,
          chargeEndDate: invChargeEnd,
          netAmount: 5760.0,
          vatAmount: 1152.0,
          totalAmount: 6912.0,
          previousBalance: 0.0,
          outstandingBalance: 6912.0,
          supplyPoints: [
            {
              mpanMprn: "2200039184721",
              supplyType: "electricity",
              meterSerialNumber: "E20B519084",
              consumption: { total: 22300.0, unit: "kWh" },
              charges: {
                unitRate: 0.25,
                standingCharge: 185.0,
                netAmount: 5760.0,
                totalAmount: 6912.0,
              },
              meterReadings: [
                {
                  date: invChargeEnd,
                  type: "actual",
                  reading: "310440.00",
                  unit: "kWh",
                  register: "day",
                },
              ],
            },
          ],
        },
      ],
    },
  ];

  const recommendations: EnergyRecommendation[] = [
    {
      id: "rec-001",
      title: "Fix overnight BMS baseload at Trafford Park Distribution Hub",
      description:
        "Overnight demand between 00:00 and 05:00 sits near 195 kW despite falling heating degree days, pointing to an overridden HVAC night-setback schedule.",
      potentialSavings: 24800.0,
      priority: "HIGH",
      category: "BMS & Controls",
    },
    {
      id: "rec-002",
      title: "Challenge estimated EDF invoice at Aston Precision Engineering",
      description:
        "Invoice INV-EDF-2026-4419 bills 52,400 kWh on an estimated read at £0.31/kWh against metered consumption of 41,200 kWh and a contracted £0.24 day / £0.18 night tariff.",
      potentialSavings: 7180.0,
      priority: "HIGH",
      category: "Billing Validation",
    },
    {
      id: "rec-003",
      title: "Tender Clifton Retail Courtyard ahead of contract expiry",
      description:
        "SSE electricity and gas tariffs expire within 74 days. Retendering early avoids deemed out-of-contract rates and benchmarks below the current £0.27/kWh day rate.",
      potentialSavings: 6420.0,
      priority: "HIGH",
      category: "Procurement",
    },
    {
      id: "rec-004",
      title: "Shift compressor pre-charge off weekday peak at Aston Precision Engineering",
      description:
        "Moving scheduled air-compressor charging before 07:00 shifts roughly 14% of load onto the £0.18/kWh night rate and reduces 10:30 maximum demand.",
      potentialSavings: 3910.0,
      priority: "MEDIUM",
      category: "Load Shifting",
    },
  ];

  return {
    sites,
    metersBySite,
    annualSpendAndSavings,
    annualConsumptionAndEmissions,
    peakDemand,
    tariffs,
    invoices,
    energyCosts,
    loadCurves,
    timeSeries,
    emissions,
    degreeDaysBySite,
    recommendations,
  };
}

export class MockVoltViewClient implements VoltViewClient {
  private readonly fixtures: MockPortfolioFixtures;

  constructor(referenceDate?: Date) {
    this.fixtures = buildMockPortfolio(referenceDate);
  }

  private assertSiteExists(siteId: string): void {
    const exists = this.fixtures.sites.some((s) => s.id === siteId);
    if (!exists) {
      const validIds = this.fixtures.sites.map((s) => s.id).join(", ");
      throw new Error(
        `Unknown mock siteId "${siteId}". Available mock sites: ${validIds}`,
      );
    }
  }

  async listSites(): Promise<Site[]> {
    return this.fixtures.sites;
  }

  async getSiteMeters(siteId: string): Promise<Meter[]> {
    this.assertSiteExists(siteId);
    return this.fixtures.metersBySite[siteId] ?? [];
  }

  async lookupMetersByPostcode(
    params: MeterLookupParams,
  ): Promise<MeterLookupAddress[]> {
    const normalised = params.postcode.replace(/\s+/g, "").toUpperCase();
    const matchedSites = this.fixtures.sites.filter(
      (s) => s.postcode.replace(/\s+/g, "").toUpperCase() === normalised,
    );
    if (matchedSites.length > 0) {
      return matchedSites.map((s, idx) => ({
        addressId: `addr-${s.id}-${params.fuelType}-${idx + 1}`,
        address: `${s.name}, ${s.address}`,
        postcode: s.postcode,
      }));
    }
    return [
      {
        addressId: `addr-lookup-${normalised.toLowerCase()}-${params.fuelType}-1`,
        address: `Unit 1 Commercial Park, ${params.postcode.toUpperCase()}`,
        postcode: params.postcode.toUpperCase(),
      },
    ];
  }

  async getAnnualSpendAndSavings(
    siteId?: string,
  ): Promise<AnnualSpendAndSavings | AnnualSpendAndSavings[]> {
    if (siteId) {
      this.assertSiteExists(siteId);
      return this.fixtures.annualSpendAndSavings.find(
        (item) => item.siteId === siteId,
      )!;
    }
    return this.fixtures.annualSpendAndSavings;
  }

  async getAnnualConsumptionAndEmissions(
    siteId?: string,
  ): Promise<AnnualConsumptionAndEmissions | AnnualConsumptionAndEmissions[]> {
    if (siteId) {
      this.assertSiteExists(siteId);
      return this.fixtures.annualConsumptionAndEmissions.find(
        (item) => item.siteId === siteId,
      )!;
    }
    return this.fixtures.annualConsumptionAndEmissions;
  }

  async getPeakDemand(siteId?: string): Promise<PeakDemand | PeakDemand[]> {
    if (siteId) {
      this.assertSiteExists(siteId);
      return this.fixtures.peakDemand.find((item) => item.siteId === siteId)!;
    }
    return this.fixtures.peakDemand;
  }

  async getTariffs(params?: TariffQueryParams): Promise<Tariff[]> {
    let results = this.fixtures.tariffs;
    if (params?.siteId) {
      this.assertSiteExists(params.siteId);
      results = results.filter((t) => t.siteId === params.siteId);
    }
    if (params?.utility) {
      results = results.filter((t) => t.utility === params.utility);
    }
    return results;
  }

  async getInvoices(): Promise<InvoiceDocument[]> {
    return this.fixtures.invoices;
  }

  async getEnergyCosts(
    params?: CostQueryParams,
  ): Promise<EnergyCost | EnergyCost[]> {
    if (params?.siteId) {
      this.assertSiteExists(params.siteId);
      return this.fixtures.energyCosts.find(
        (item) => item.siteId === params.siteId,
      )!;
    }
    return this.fixtures.energyCosts;
  }

  async getLoadCurve(
    params?: LoadCurveQueryParams,
  ): Promise<LoadCurve | LoadCurve[]> {
    const convertUnit = (lc: LoadCurve): LoadCurve => {
      if (!params?.unit || params.unit === "kW") return lc;
      // 1-hour intervals: kWh equals average kW over the hour
      return {
        siteId: lc.siteId,
        data: lc.data.map((pt) => ({
          timestamp: pt.timestamp,
          value: round2(pt.value),
          unit: "kWh" as const,
        })),
      };
    };

    if (params?.siteId) {
      this.assertSiteExists(params.siteId);
      return convertUnit(
        this.fixtures.loadCurves.find((item) => item.siteId === params.siteId)!,
      );
    }
    return this.fixtures.loadCurves;
  }

  async getTimeSeries(
    params?: TimeSeriesQueryParams,
  ): Promise<TimeSeries | TimeSeries[]> {
    const transform = (ts: TimeSeries): TimeSeries => {
      const unit = params?.unit ?? "kWh";
      const granularity = params?.granularity ?? ts.granularity;
      return {
        siteId: ts.siteId,
        granularity,
        data: ts.data.map((pt) => ({
          timestamp: pt.timestamp,
          value: unit === "kW" ? round2(pt.value / 730) : pt.value,
          unit,
        })),
      };
    };

    if (params?.siteId) {
      this.assertSiteExists(params.siteId);
      return transform(
        this.fixtures.timeSeries.find((item) => item.siteId === params.siteId)!,
      );
    }
    return this.fixtures.timeSeries.map(transform);
  }

  async getEmissions(
    params?: EmissionsQueryParams,
  ): Promise<EmissionsData | EmissionsData[]> {
    if (params?.siteId) {
      this.assertSiteExists(params.siteId);
      return this.fixtures.emissions.find(
        (item) => item.siteId === params.siteId,
      )!;
    }
    return this.fixtures.emissions;
  }

  async getDegreeDays(params: DegreeDaysQueryParams): Promise<DegreeDays> {
    this.assertSiteExists(params.siteId);
    return this.fixtures.degreeDaysBySite[params.siteId]!;
  }

  async getEnergyRecommendations(): Promise<EnergyRecommendation[]> {
    return this.fixtures.recommendations;
  }
}
