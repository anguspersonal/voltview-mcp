export type UtilityType = "ELECTRICITY" | "GAS" | "WATER";
export type MeterUtilityType = "ELECTRICITY" | "GAS" | "BMS";
export type TariffUtilityType = "ELECTRICITY" | "GAS";
export type FuelType = "electricity" | "gas";
export type Granularity = "hour" | "day" | "month" | "year";
export type SummaryLevel = "hour" | "day" | "month";
export type EnergyUnit = "kWh" | "kW";

export interface Site {
  id: string;
  name: string;
  address: string;
  postcode: string;
  region: string;
  floorArea: number;
  buildingType: string;
  meterCount: number;
  utilities: UtilityType[];
  status: "ACTIVE" | "INACTIVE";
}

export interface Meter {
  id: string;
  siteId: string;
  mpxn: string;
  utilityType: MeterUtilityType;
  meterSerialNumber: string;
  supplier: string;
  status: "ACTIVE" | "INACTIVE";
  createdAt: string;
}

export interface MeterLookupAddress {
  addressId: string;
  address: string;
  postcode: string;
}

export interface AnnualSpendAndSavings {
  siteId: string;
  period: string;
  spend: number;
  savings: number;
  comparisonPeriod: string;
  previousSpend: number;
  spendChange: number;
}

export interface AnnualConsumptionAndEmissions {
  siteId: string;
  period: string;
  consumption: number;
  emissions: number;
  emissionsIntensity: number;
  comparisonPeriod: string;
  previousConsumption: number;
  previousEmissions: number;
  consumptionChange: number;
  emissionsChange: number;
}

export interface PeakDemand {
  siteId: string;
  peak: number;
  timestamp: string;
  averageDemand: number;
  loadFactor: number;
}

export interface TariffRate {
  name: string;
  rate: number;
  startTime: string;
  endTime: string;
  daysOfWeek: Array<
    | "MONDAY"
    | "TUESDAY"
    | "WEDNESDAY"
    | "THURSDAY"
    | "FRIDAY"
    | "SATURDAY"
    | "SUNDAY"
  >;
}

export interface Tariff {
  siteId: string;
  supplier: string;
  utility: TariffUtilityType;
  tariffName: string;
  startDate: string;
  endDate: string;
  rates: TariffRate[];
}

export interface InvoiceMeterReading {
  date: string | null;
  type: "actual" | "estimated" | null;
  reading: string | null;
  unit: string | null;
  register: "day" | "night" | "peak" | "off_peak" | "other" | null;
}

export interface InvoiceSupplyPoint {
  mpanMprn: string | null;
  supplyType: FuelType | null;
  meterSerialNumber: string | null;
  consumption: {
    total: number | null;
    unit: string | null;
  } | null;
  charges?: {
    unitRate?: number | null;
    standingCharge?: number | null;
    netAmount?: number | null;
    totalAmount?: number | null;
  } | null;
  meterReadings: InvoiceMeterReading[] | null;
}

export interface InvoiceLineItem {
  itemType: "invoice" | "credit" | "debit" | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  chargeStartDate: string | null;
  chargeEndDate: string | null;
  netAmount: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  previousBalance: number | null;
  outstandingBalance: number | null;
  supplyPoints: InvoiceSupplyPoint[] | null;
}

export interface InvoiceDocument {
  documentType: "invoice" | "statement" | "credit_note" | "debit_note" | null;
  isStatement: boolean | null;
  supplierName: string | null;
  supplierAccountNumber: string | null;
  customerName: string | null;
  billingAddress: string | null;
  items: InvoiceLineItem[] | null;
}

export interface EnergyCostPoint {
  timestamp: string;
  cost: number;
  consumption: number;
}

export interface EnergyCost {
  siteId: string;
  period: string;
  totalCost: number;
  energyCost: number;
  standingCharges: number;
  data: EnergyCostPoint[];
}

export interface LoadCurvePoint {
  timestamp: string;
  value: number;
  unit: EnergyUnit;
}

export interface LoadCurve {
  siteId: string;
  data: LoadCurvePoint[];
}

export interface TimeSeriesPoint {
  timestamp: string;
  value: number;
  unit: EnergyUnit;
}

export interface TimeSeries {
  siteId: string;
  granularity: Granularity;
  data: TimeSeriesPoint[];
}

export interface EmissionsData {
  siteId: string;
  period: string;
  emissions: number;
  emissionsIntensity: number;
  emissionsBySource: {
    electricity: number;
    gas: number;
    other: number;
  };
  historicalData: Array<{
    period: string;
    emissions: number;
  }>;
  carbonSavings?: number;
}

export interface DegreeDayPoint {
  date: string;
  hdd: number;
  cdd: number;
  avgTemp: number;
}

export interface DegreeDays {
  siteId: string;
  period: {
    from: string;
    to: string;
  };
  heatingDegreeDays: number;
  coolingDegreeDays: number;
  data: DegreeDayPoint[];
}

export interface EnergyRecommendation {
  id: string;
  title: string;
  description: string;
  potentialSavings: number;
  priority: "HIGH" | "MEDIUM" | "LOW";
  category: string;
}

export interface CostQueryParams {
  siteId?: string;
  lookback?: string;
  granularity?: Granularity;
  from?: string;
  to?: string;
}

export interface LoadCurveQueryParams {
  siteId?: string;
  from?: string;
  to?: string;
  summaryLevel?: SummaryLevel;
  unit?: EnergyUnit;
}

export interface TimeSeriesQueryParams {
  siteId?: string;
  granularity?: Granularity;
  from?: string;
  to?: string;
  lookback?: string;
  unit?: EnergyUnit;
}

export interface EmissionsQueryParams {
  siteId?: string;
  lookback?: string;
}

export interface DegreeDaysQueryParams {
  siteId: string;
  from?: string;
  to?: string;
}

export interface TariffQueryParams {
  siteId?: string;
  utility?: TariffUtilityType;
}

export interface MeterLookupParams {
  postcode: string;
  fuelType: FuelType;
}
