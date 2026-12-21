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

export type MissingInput = 'mass' | 'vessel' | 'temp' | 'power' | 'calibration' | 'equilibrium';

export type RunMode = 'measure' | 'calibrate'; // đo c nước | hiệu chuẩn bình

// Kết quả hiệu chuẩn bình đã lưu (server/lib/calorimetry.js).
export interface Calibration {
  cb: number; // J/(kg·K)
  Cb: number; // J/K
  k: number; // W/K
  mb: number; // g
  mn: number; // g nước lúc hiệu chuẩn
  at: number;
  noLoss?: boolean; // nước chưa thấy nguội nên coi k = 0
}

export interface Calorimeter {
  mode: RunMode;
  vesselG: Num;
  roomC: Num; // null: lấy T₀
  thresholdC: number;
  holdSec: number;
  saved: Calibration | null;
  failed: { reason: string; at: number; clipped: boolean } | null;
  stage: 'waiting' | 'ready' | 'heating' | 'cooling' | 'done';
  eq: { ready: boolean; changeC: Num; heldSec: number; t0: Num };
  coolLeftSec: Num;
}

export type CalorimeterPatch = Partial<Pick<Calorimeter, 'mode' | 'vesselG' | 'roomC' | 'thresholdC' | 'holdSec'>>;

// Q tỏa = Q nước thu + Q bình thu + Q mất ra môi trường: một công thức cho mọi ô.
export interface Balance {
  mode: RunMode;
  phase: 'idle' | 'heating' | 'cooling' | 'done';
  done: boolean;
  provisional: boolean;
  reason: string | null; // vì sao chưa có kết quả
  qToaJ: Num;
  qWaterJ: Num;
  qVesselJ: Num;
  qLossJ: Num;
  dT: Num;
  tEnd: Num;
  roomC: Num;
  k: Num;
  kSource: 'run' | 'saved' | 'none' | null;
  vesselJK: Num;
  cb: Num;
  cWater: Num;
  errPct: Num;
  clipped: boolean; // dòng chạm giới hạn đo của INA219
}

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
  // Cân bằng năng lượng (server/lib/calorimetry.js)
  balance?: Balance;
  cFit?: Num; // c nước
  cFitErrPct?: Num;
  cFitProvisional?: boolean;
  lossWK?: Num; // k
  vesselJK?: Num; // C_b
  vesselG?: Num; // m_b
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
  broker: { connected: boolean } | null;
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
    calorimeter?: Calorimeter;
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
  cFit?: Num; // c nước tới mốc này (null khi chưa đủ dữ liệu hoặc đang hiệu chuẩn)
  cFitProvisional?: boolean | null;
  cFitErrPct?: Num;
  mode?: RunMode; // số liệu ghi trước bản này không có
  reason?: string | null;
  tEnd?: Num; // T lúc tắt PTC (null khi đang đun)
  vesselG?: Num;
  cb?: Num;
  k?: Num;
  roomC?: Num;
  qVesselJ?: Num;
  qLossJ?: Num;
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
