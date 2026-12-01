export type Direction = 'CE' | 'PE';
export type ExitReason = 'target' | 'stop' | 'time' | 'manual';
export type Emotion = 'calm' | 'FOMO' | 'fear' | 'angry';
export type Result = 'win' | 'loss';

/** Two separate journals in one account: NIFTY options, and stocks. */
export type Segment = 'fno' | 'equity';
export const SEGMENTS: Segment[] = ['fno', 'equity'];
export const SEGMENT_NAMES: Record<Segment, string> = { fno: 'F&O', equity: 'Equity' };

/** Equity holding style. Intraday uses MIS charges; swing and delivery use CNC (delivery) charges. */
export type Product = 'intraday' | 'swing' | 'delivery';
export const PRODUCTS: Product[] = ['intraday', 'swing', 'delivery'];
export type Side = 'long' | 'short';

/** Strategy names are per segment and editable in Settings. */
export type Setup = string;
export const DEFAULT_SETUPS: Record<Segment, string[]> = {
  fno: ['VWAP+OR retest', 'PDH/PDL retest', 'Other'],
  equity: ['Breakout', 'Pullback to 20 EMA', 'Gap and go', 'Other'],
};

export const MISTAKES = [
  'moved stop',
  'oversized',
  'early exit',
  'revenge',
  'chased entry',
  'broke breaker',
  'low score setup',
] as const;
export type Mistake = (typeof MISTAKES)[number];

export const EMOTIONS: Emotion[] = ['calm', 'FOMO', 'fear', 'angry'];
export const EXIT_REASONS: ExitReason[] = ['target', 'stop', 'time', 'manual'];

/** Section 6A: every user input, editable from Settings. */
export interface Settings {
  capital: number;
  compounding: boolean;
  lotSize: number;
  defaultLots: number;
  maxLots: number;
  riskPct: number;
  maxTradesPerDay: number;
  minRR: number;
  dailyLossPct: number;
  weeklyLossPct: number;
  monthlyLossPct: number;
  slippage: number;
  brokeragePerOrder: number;
  sttPct: number;
  exchangePct: number;
  sebiPerCrore: number;
  stampPct: number;
  gstPct: number;
  monthlyGoal: number;
  streakTrigger: number;
  stage1Length: number;
  /** Minutes blocked after a loss once "revenge" is a top leak (Stage 2+). */
  cooldownMin: number;
  /** Your strategies for this segment. */
  setups: string[];
  // Equity only. Percentages are of turnover unless noted.
  brokeragePct: number; // intraday brokerage: this % or brokeragePerOrder, whichever is lower
  deliveryBrokeragePerOrder: number;
  sttIntradayPct: number; // of sell value
  sttDeliveryPct: number; // of buy and sell value
  exchangeEqPct: number;
  stampIntradayPct: number; // of buy value
  stampDeliveryPct: number; // of buy value
  dpCharge: number; // per sell of a delivery holding
  intradayLeverage: number; // MIS margin: position value up to capital × this
}

export const DEFAULT_SETTINGS: Settings = {
  capital: 60000,
  compounding: false,
  lotSize: 65,
  defaultLots: 2,
  maxLots: 2,
  riskPct: 2,
  maxTradesPerDay: 2,
  minRR: 2,
  dailyLossPct: 4,
  weeklyLossPct: 8.33,
  monthlyLossPct: 15,
  slippage: 0.5,
  brokeragePerOrder: 20,
  sttPct: 0.15,
  exchangePct: 0.03503,
  sebiPerCrore: 10,
  stampPct: 0.003,
  gstPct: 18,
  monthlyGoal: 10000,
  streakTrigger: 3,
  stage1Length: 30,
  cooldownMin: 30,
  setups: DEFAULT_SETUPS.fno,
  brokeragePct: 0.03,
  deliveryBrokeragePerOrder: 0,
  sttIntradayPct: 0.025,
  sttDeliveryPct: 0.1,
  exchangeEqPct: 0.00297,
  stampIntradayPct: 0.003,
  stampDeliveryPct: 0.015,
  dpCharge: 15.34,
  intradayLeverage: 5,
};

export const DEFAULT_EQUITY_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  capital: 100000,
  riskPct: 1,
  maxTradesPerDay: 2,
  dailyLossPct: 2,
  weeklyLossPct: 2 * (8.33 / 4),
  monthlyLossPct: 2 * (15 / 4),
  slippage: 0.05,
  monthlyGoal: 5000,
  setups: DEFAULT_SETUPS.equity,
};

export const defaultSettings = (seg: Segment): Settings => ({ ...(seg === 'equity' ? DEFAULT_EQUITY_SETTINGS : DEFAULT_SETTINGS), setups: [...DEFAULT_SETUPS[seg]] });

export interface Charges {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  dp?: number; // equity delivery: depository charge on sale
  total: number;
}

export interface AuditEntry {
  at: string;
  action: 'edit' | 'delete' | 'override';
  note: string;
}

export interface Trade {
  id: string;
  /** Missing on trades logged before segments existed: those are F&O. */
  segment?: Segment;
  status: 'open' | 'closed';
  date: string; // YYYY-MM-DD, local
  tradeNoOfDay: number;
  entryTime: string; // ISO
  exitTime?: string;
  direction: Direction; // F&O
  strike: number; // F&O
  expiry: string; // F&O
  symbol?: string; // equity
  side?: Side; // equity; options are always bought (long)
  product?: Product; // equity
  setup: Setup;
  niftyEntry: number;
  niftyStop: number;
  niftyTarget: number;
  bufferPts: number;
  delta: number;
  // For equity these hold the share price; lots = shares and allowedLots = shares the sizer allowed.
  entryPremium: number;
  stopPremium: number;
  premRiskPerUnit: number;
  targetPremium: number; // at min RR
  lots: number;
  qty: number;
  allowedLots: number; // what the sizer said fits
  plannedRisk: number;
  plannedRR: number; // chart RR
  exitPremium?: number;
  exitReason?: ExitReason;
  worstPremium?: number;
  bestPremium?: number;
  maeR?: number;
  mfeR?: number;
  grossPnl?: number;
  charges?: Charges;
  netPnl?: number;
  rMultiple?: number;
  result?: Result;
  rulesFollowed: boolean;
  mistakes: Mistake[];
  mistakeCost?: number;
  streakMode: boolean;
  emotion?: Emotion;
  note: string;
  screenshot?: string; // data URL
  overrideReason?: string;
  settingsSnapshot: Settings;
  audit: AuditEntry[];
}

export type ClosedTrade = Trade & {
  status: 'closed';
  exitTime: string;
  exitPremium: number;
  netPnl: number;
  grossPnl: number;
  charges: Charges;
  rMultiple: number;
  result: Result;
};

export interface StageEvent {
  at: string;
  from: number;
  to: number;
  reason: string;
}

export interface Journey {
  currentStage: 1 | 2 | 3 | 4;
  stageStartedOn: string; // ISO
  history: StageEvent[];
}

export interface DayReview {
  date: string;
  screenshots: boolean;
  mistakesTagged: boolean;
  lesson: string;
}

export interface Profile {
  capital: number;
  dailyLoss: number;
  tradesPerDay: number;
  onboardedAt: string;
}

/** One segment's journal. */
export interface AppState {
  version: 1;
  segment: Segment;
  profile?: Profile;
  settings: Settings;
  trades: Trade[];
  journey: Journey;
  reviews: Record<string, DayReview>;
  deletedLog: { at: string; tradeId: string; date: string; netPnl?: number; note: string }[];
}

/** Both journals, and which one is on screen. */
export interface RootState {
  version: 2;
  active: Segment;
  segments: Record<Segment, AppState>;
}

export const segmentOf = (t: Trade): Segment => t.segment ?? 'fno';
/** +1 when profit comes from the price rising (all options, long stock), −1 for a short. */
export const dirOf = (t: Pick<Trade, 'side'>): 1 | -1 => (t.side === 'short' ? -1 : 1);

export const isClosed = (t: Trade): t is ClosedTrade => t.status === 'closed' && t.netPnl !== undefined;
