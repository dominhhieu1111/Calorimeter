// Cân bằng năng lượng có kể nhiệt bình hấp thụ và nhiệt mất ra môi trường. MỘT công thức dùng cho mọi ô:
//
//     Q tỏa = m_n·c_n·ΔT + C_b·ΔT + Q mất          (C_b = m_b·c_b, Q mất = ∫k·(T − T_phòng)dt lúc đun)
//
// Hai loại lần đo, không bao giờ dùng chung một lần đo cho cả hai:
//   • 'calibrate' (hiệu chuẩn bình): coi c_n = 4180 đã biết, tìm C_b, c_b và k rồi lưu lại;
//   • 'measure'   (đo c nước): dùng c_b đã lưu, tìm c_n.
// Trình tự một lần đo: chờ cân bằng nhiệt (lấy T₀) → đun → tắt PTC, đo tiếp 5 phút đoạn nguội (lấy k).
import { WATER_C } from './heat.js';
import { isNum, mean, round } from './stats.js';

export const COOL_SEC = 300; // đo đoạn nguội 5 phút sau khi tắt PTC
// Bỏ 2 phút đầu của đoạn nguội: dây đốt còn nhả nhiệt nên nước có thể vẫn nóng lên, độ dốc chưa phải do thất thoát.
const COOL_SKIP_SEC = 120;
const T0_SEC = 30; // T₀ = trung bình 30 giây cuối trước khi bật
const SENSOR_STEP = 0.0625; // bước số của DS18B20 (12 bit)
const MAX_GAP_MS = 30000; // mất dữ liệu lâu hơn thì không tích phân qua (giống Q tỏa ở lib/run.js)
const MIN_ROOM_DIFF = 1; // T − T_phòng nhỏ hơn 1 °C thì không suy được k
const MIN_DT = 1; // ΔT nhỏ hơn thì chưa hiện kết quả
const MIN_DT_CAL = 3; // hiệu chuẩn cần ΔT lớn hơn để C_b không bị sai số cảm biến lấn át
const CLIP_A = 3.19; // INA219 shunt 0,1 Ω đo tối đa 3,2 A: chạm mức này là Q tỏa bị đo thiếu
const C_MIN = 1000;
const C_MAX = 12000;

export const EQ_DEFAULTS = { thresholdC: 0.05, holdSec: 60 };

const heaterOf = (s) => (typeof s.heater === 'boolean' ? s.heater : isNum(s.p) && s.p > 0.5);

function slopeOf(list) {
  const x0 = list[0].ts;
  const xs = list.map((s) => (s.ts - x0) / 1000);
  const mx = mean(xs);
  const my = mean(list.map((s) => s.t));
  let sxx = 0;
  let sxy = 0;
  list.forEach((s, k) => {
    sxx += (xs[k] - mx) ** 2;
    sxy += (xs[k] - mx) * (s.t - my);
  });
  return sxx > 0 ? sxy / sxx : null;
}

// Nước đã cân bằng nhiệt với bình chưa: trong holdSec giây liên tục gần nhất, nhiệt độ thay đổi dưới thresholdC.
// Mức thay đổi = |độ dốc| × holdSec. Không dùng thẳng max − min vì DS18B20 nhảy từng bước 0,0625 °C, lớn hơn cả
// ngưỡng 0,05 °C: số chỉ lật qua lại một bước là không bao giờ đạt. max − min vẫn được giới hạn (ngưỡng + 1 bước).
export function equilibrium(samples, { now, since = 0, thresholdC = EQ_DEFAULTS.thresholdC, holdSec = EQ_DEFAULTS.holdSec }) {
  const from = Math.max(since, now - holdSec * 1000);
  const win = samples.filter((s) => s.ts >= from && s.ts <= now);
  const none = { ready: false, changeC: null, heldSec: 0, t0: null };
  if (win.length < 3 || win.some((s) => heaterOf(s) || !isNum(s.t))) return none;
  for (let k = 1; k < win.length; k++) if (win[k].ts - win[k - 1].ts > 15000) return none;
  const spanSec = (win.at(-1).ts - win[0].ts) / 1000;
  const slope = slopeOf(win);
  if (slope === null) return none;
  const changeC = Math.abs(slope) * holdSec;
  const temps = win.map((s) => s.t);
  const range = Math.max(...temps) - Math.min(...temps);
  // Bản tin cách nhau vài giây nên cửa sổ có thể hụt ở mép.
  const full = spanSec >= holdSec - Math.min(10, holdSec * 0.2) && now - win.at(-1).ts <= 15000;
  const ready = full && changeC < thresholdC && range <= thresholdC + SENSOR_STEP + 1e-9;
  const tail = win.filter((s) => s.ts > win.at(-1).ts - T0_SEC * 1000);
  return { ready, changeC: round(changeC, 3), heldSec: Math.round(Math.min(spanSec, holdSec)), t0: round(mean(tail.map((s) => s.t)), 3) };
}

// Tổng nhiệt dung H = m_n·c_n + C_b. k phụ thuộc H (k = H·a với a = |dT/dt|/(T − T_phòng) của đoạn nguội), mà H lại
// phụ thuộc k qua Q mất = k·I, nên giải lặp: H ← (Q − H·a·I)/ΔT, bắt đầu từ Q mất = 0.
export function solveTotalHeatCapacity(Q, dT, a, I, rounds = 60) {
  if (!(Q > 0) || !(dT > 0) || !(a * I < dT)) return null; // mất nhiều hơn phần giữ lại: vòng lặp không hội tụ
  let H = Q / dT;
  for (let n = 0; n < rounds; n++) {
    const next = (Q - H * a * I) / dT;
    if (Math.abs(next - H) < 1e-6) return next;
    H = next;
  }
  return H;
}

// samples: mẫu của đúng một lần đo (theo thời gian). roomC: nhiệt độ phòng nhập tay, null thì lấy T₀.
// saved: { cb, k } đã hiệu chuẩn. kHint: k của cả lần đo (khi xem lại một mốc giữa chừng).
export function evaluateRun(samples, { mode = 'measure', waterG = null, vesselG = null, roomC = null, saved = null, kHint = null } = {}) {
  const out = {
    mode, phase: 'idle', done: false, provisional: true, reason: null, qToaJ: null, qWaterJ: null, qVesselJ: null, qLossJ: null,
    dT: null, tEnd: null, roomC: null, k: null, kSource: null, vesselJK: null, cb: null, cWater: null, errPct: null, clipped: false,
  };
  const list = samples.filter((s) => isNum(s.ts) && isNum(s.t)).sort((x, y) => x.ts - y.ts);
  const first = list.findIndex(heaterOf);
  if (first < 0) return { ...out, reason: 'no_heat' };
  let lastOn = first;
  for (let n = first; n < list.length; n++) if (heaterOf(list[n])) lastOn = n;
  const heating = lastOn === list.length - 1;
  // Lúc tắt PTC = mẫu đầu tiên sau lần bật cuối (đã gồm nốt nhiệt của khoảng cuối). Tắt rồi bật lại vẫn là một lần đun.
  const endIdx = heating ? lastOn : lastOn + 1;
  const end = list[endIdx];
  const t0 = isNum(end.t0) ? end.t0 : list[first].t;
  const room = isNum(roomC) ? roomC : t0;
  const Q = isNum(end.qe) ? end.qe : null;
  const dT = end.t - t0;
  let I = 0; // ∫(T − T_phòng)dt lúc đun, °C·s
  for (let n = first + 1; n <= endIdx; n++) {
    const dt = list[n].ts - list[n - 1].ts;
    if (dt > 0 && dt <= MAX_GAP_MS) I += ((list[n].t + list[n - 1].t) / 2 - room) * (dt / 1000);
  }
  I = Math.max(0, I);
  const coolSec = heating ? 0 : (list.at(-1).ts - end.ts) / 1000;
  const done = !heating && coolSec >= COOL_SEC;
  Object.assign(out, {
    phase: heating ? 'heating' : done ? 'done' : 'cooling', done, provisional: !done, qToaJ: round(Q, 1), dT: round(dT, 2), tEnd: round(end.t, 2), roomC: round(room, 2),
    clipped: list.some((s, n) => n <= endIdx && heaterOf(s) && isNum(s.i) && Math.abs(s.i) >= CLIP_A),
  });

  if (!isNum(waterG)) return { ...out, reason: 'no_mass' };
  if (!isNum(vesselG)) return { ...out, reason: 'no_vessel' };
  const mn = waterG / 1000;
  const mb = vesselG / 1000;
  const measuring = mode !== 'calibrate';
  if (measuring && !isNum(saved?.cb)) return { ...out, reason: 'no_calibration' };
  if (measuring) Object.assign(out, { cb: round(saved.cb, 1), vesselJK: round(saved.cb * mb, 1) });
  if (Q === null || !(dT >= MIN_DT)) return { ...out, reason: 'dt_small' };

  // a = |dT/dt| / (T − T_phòng) của đoạn nguội (1/s); null khi chưa đo xong hoặc không suy được.
  let a = null;
  if (done) {
    // Đúng 5 phút, không lấy thêm: để lâu hơn thì kết quả không đổi, số đã lưu luôn trùng số trên thẻ.
    const cool = list.filter((s) => s.ts >= end.ts + COOL_SKIP_SEC * 1000 && s.ts <= end.ts + COOL_SEC * 1000);
    const theta = cool.length >= 5 ? mean(cool.map((s) => s.t)) - room : 0;
    const slope = cool.length >= 5 ? slopeOf(cool) : null;
    if (slope !== null && slope < 0 && theta >= MIN_ROOM_DIFF) a = -slope / theta;
  }

  let H = null; // m_n·c_n + C_b
  let k = null;
  if (a !== null) {
    H = solveTotalHeatCapacity(Q, dT, a, I);
    if (H === null) return { ...out, reason: 'unreliable' };
    k = H * a;
    out.kSource = 'run';
  } else {
    // Chưa có đoạn nguội (hoặc nước chưa thấy nguội): đo c nước thì tạm dùng k đã hiệu chuẩn; hiệu chuẩn thì coi k = 0.
    k = isNum(kHint) ? kHint : measuring ? saved.k ?? 0 : done ? 0 : null;
    if (k === null) return { ...out, reason: out.phase };
    H = (Q - k * I) / dT;
    out.kSource = isNum(kHint) ? 'run' : measuring ? 'saved' : 'none';
  }
  const Cb = measuring ? saved.cb * mb : H - mn * WATER_C;
  const cn = measuring ? (H - Cb) / mn : WATER_C;
  out.k = round(k, 4);
  if (measuring && !(cn >= C_MIN && cn <= C_MAX)) return { ...out, reason: 'unreliable' };
  Object.assign(out, {
    qWaterJ: round(mn * cn * dT, 1), qVesselJ: round(Cb * dT, 1), qLossJ: round(k * I, 1),
    vesselJK: round(Cb, 1), cb: round(Cb / mb, 1),
  });
  if (measuring) Object.assign(out, { cWater: round(cn, 0), errPct: round((Math.abs(cn - WATER_C) / WATER_C) * 100, 1) });
  return out;
}

// Kết quả hiệu chuẩn có dùng được không. Trả null khi dùng được, hoặc lý do.
export function calibrationProblem(r, waterG) {
  if (r.reason) return r.reason;
  if (!r.done) return 'cooling';
  if (!(r.dT >= MIN_DT_CAL)) return 'dt_small';
  if (!(r.vesselJK > 0)) return 'cb_negative';
  if (r.vesselJK > (waterG / 1000) * WATER_C) return 'cb_large';
  return null;
}
