export type Num = number | null;

export interface Live {
  ts: number;
  source: 'device' | 'simulation';
  ageSec: number;
  t: Num;
  t0: Num;
  u: Num;
  i: Num;
  p: Num;
  v: Num;
  h: Num;
  d: Num;
  pct: Num;
  qe: Num;
  qw: Num;
  cw: Num;
  sec: Num;
  onSec: Num;
  rssi: Num;
  slope: Num;
  deviceId: string | null;
  // Chỉ có khi thiết bị gửi qua MQTT
  heater: boolean | null;
  heaterEnabled: boolean | null;
  target: Num;
  error: string | null;
  safety: string | null;
}

export interface ControlAck {
  id: string;
  ok: boolean;
  reason: string | null;
  ts: number;
}

export interface ControlMeta {
  available: boolean;
  requiresPin: boolean;
  ready: boolean;
  reason: 'mqtt_disabled' | 'broker_offline' | 'device_offline' | null;
  lastAck: ControlAck | null;
  missing?: MissingInput[]; // chỉ số còn thiếu nên chưa bật được PTC
}

export type MissingInput = 'mass' | 'temp' | 'power';

export interface Eta {
  target: number;
  reached: boolean;
  minutes: Num;
  at: Num;
}

export interface TimePoint {
  ts: number;
  t: number;
  outlier?: boolean;
}

export interface Regression {
  status: 'ok' | 'insufficient';
  method: string;
  windowMinutes: number;
  minSamples: number;
  sampleCount: number;
  note: string;
  message?: string;
  usedCount?: number;
  outliersRemoved?: number;
  slopePerMin?: number;
  current?: number;
  lastActual?: number;
  r2?: number;
  mae?: Num;
  trend?: 'tang' | 'giam' | 'on_dinh';
  eta?: Eta[];
  fit?: TimePoint[];
  forecast?: TimePoint[];
  observed?: TimePoint[];
  confidence?: 'thap' | 'trung_binh' | 'cao';
  confidenceLabel?: string;
  confidenceReason?: string;
}

export type Severity = 'info' | 'warning' | 'critical';

export interface Anomaly {
  id: string;
  rule: string;
  severity: Severity;
  title: string;
  description: string;
  evidence: string[];
  recommendation: string;
  firstSeen: number;
  lastSeen: number;
  count: number;
  active: boolean;
}

export interface Anomalies {
  active: Anomaly[];
  recent: Anomaly[];
  counts: { critical: number; warning: number; info: number; last24h: number };
}

export interface Energy {
  qeJ: Num;
  qwJ: Num;
  lossJ: Num;
  specificHeat: Num;
  specificHeatRef: Num;
  specificHeatErrPct: Num;
  massG: Num;
  massSource: 'manual' | 'sensor' | null;
  qEvapJ?: Num; // nhiệt hơi nước mang đi
  evapG?: Num; // nước bay hơi trong lần đo (g)
  evapSource?: 'estimate' | 'measured' | null;
  massAvgG?: Num; // khối lượng trung bình dùng để tính c đo
  endG?: Num; // khối lượng cân lại sau khi đun
  // c hiệu chỉnh (server/lib/heatfit.js): khớp P = H·dT/dt + k·(T − T₀), c = (H − C_bình)/m
  cFit?: Num;
  cFitErrPct?: Num;
  cFitUncert?: Num; // ± nửa khoảng giữa thất thoát thấp nhất và cao nhất
  heatCapJK?: Num; // H
  lossWK?: Num; // k
  vesselJK?: Num; // C_bình, từ các lần đo khối lượng khác nhau
  vesselRuns?: number;
  cTwoMass?: Num;
  fitCoolUsed?: boolean; // đã dùng đoạn nguội để bù thất thoát
  lossLowWK?: Num; // thất thoát thấp nhất / cao nhất đo được trong đoạn nguội; lossWK là trung bình của hai số
  lossHighWK?: Num;
  tPeak?: Num; // nhiệt độ đỉnh sau khi tắt PTC, ΔT tính tới đây
  lossFitJ?: Num; // nhiệt thất thoát từ lúc bật tới đỉnh
  coolWaitSec?: Num; // PTC đã tắt: còn bao nhiêu giây mới dùng được đoạn nguội
  fitReason?: 'no_data' | 'no_mass' | 'unreliable' | null;
  fitProvisional?: boolean | null; // chưa trừ được thất thoát hoặc đun quá ít
  runSeconds: Num;
  kWhRun: Num;
  kWh24h: Num;
  avgPower15mW: Num;
}

export interface SeriesPoint {
  ts: number;
  t: Num;
  p: Num;
  u: Num;
  i: Num;
  v: Num;
  h: Num;
  d: Num;
  cw: Num;
}

export interface LevelChange {
  minutes: number;
  mm: Num;
  ml: Num;
}

export interface Level {
  available: boolean;
  ts?: number;
  d: Num;
  h: Num;
  v: Num;
  pct: Num;
  changes: LevelChange[];
  trend: 'tang' | 'giam' | 'on_dinh' | null;
}

export interface Vessel {
  capMl: number;
  areaCm2: number;
  dEmptyCm: number;
}

export interface WifiNet {
  ssid: string;
  src: 'saved' | 'preset';
  rssi: number | null;
}

export interface Device {
  mode: 'live' | 'simulation' | 'waiting';
  online: boolean;
  deviceId: string | null;
  lastSeen: Num;
  ageSec: Num;
  sampleCount: number;
  rssi: Num;
  firmwareSlope: Num;
  transport: 'mqtt' | 'http' | 'simulation' | null;
  broker: { connected: boolean; refused?: boolean } | null;
  fw: string | null;
  uptimeSec: Num;
  vessel: Vessel;
  wifi?: { deviceId: string; current: string; rssi: number | null; known: WifiNet[]; at: number } | null;
}

export interface ExperimentResult {
  endTs: number;
  auto: boolean; // true: máy tự nhận cân bằng; false: người dùng chốt
  tEq: number;
  qel: number; // nhiệt dây đốt tỏa trong lúc đo (J)
  qWater: number; // nhiệt nước trong bình tỏa ra (J)
  tTheory?: number;
  diff?: number;
  qBody?: number;
  lambda?: Num;
  errPct?: Num;
  note?: 'not_melted' | 'invalid';
}

export interface Experiment {
  type: 'mix' | 'ice';
  m1: number; // g, nước trong bình
  m2: number; // g, vật hoặc nước đá thả vào
  t2: number;
  c2?: number;
  t1: number;
  startTs: number;
  endTs: Num;
  elapsedSec: number;
  result: ExperimentResult | null;
}

export interface Dashboard {
  live: Live | null;
  insights: { regression: Regression; anomalies: Anomalies; energy: Energy; level: Level };
  series: { minutes: number; points: SeriesPoint[]; bucketSeconds: number };
  device: Device;
  experiment?: Experiment | null;
  meta: {
    webBuild?: string | null; // tên file JS chính của bản web máy chủ đang phục vụ
    serverTime: number;
    simulation: boolean;
    mode: Device['mode'];
    pollSeconds: number;
    ai: { llm: boolean; model: string | null } | null;
    control: ControlMeta;
    water?: { manualG: Num; sensorMl: Num; endG?: Num; evapCalibrated?: boolean };
  };
}

export interface RunInfo {
  startTs: number;
  durationSec: number;
  onSec: Num;
  heater: boolean | null;
  t0: Num;
  sampleCount: number;
}

export interface RunPointData {
  cFit?: Num; // c hiệu chỉnh tới mốc này (null khi chưa đủ dữ liệu)
  cFitProvisional?: boolean | null;
  cFitErrPct?: Num;
  ts: number;
  sec: number;
  onSec: number;
  u: Num;
  i: Num;
  p: Num;
  t: Num;
  t0: Num;
  dT: Num;
  v: Num;
  qe: Num;
  qw: Num;
  cw: Num;
  cwUIt: Num;
  massG?: Num;
  avgU: Num;
  avgI: Num;
  avgP: Num;
  qUIt: Num;
  heater: boolean | null;
}

export interface RunPoint {
  run: RunInfo | null;
  point: RunPointData | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  mode?: 'llm' | 'local';
  engine?: string;
  notice?: string;
  error?: boolean;
}

export interface ChatResponse {
  reply: string;
  suggestions: string[];
  mode: 'llm' | 'local';
  engine: string;
  intent: string;
  notice?: string;
}

export type RangeMinutes = 15 | 60 | 360;
