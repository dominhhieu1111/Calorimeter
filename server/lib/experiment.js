// Hai thí nghiệm trao đổi nhiệt trong bình, dùng số đo nhiệt độ và công suất sẵn có:
//   mix: nhiệt độ cân bằng khi thả một vật (hoặc đổ nước khác) vào nước trong bình
//   ice: nhiệt nóng chảy riêng λ của nước đá thả vào nước trong bình
// Người dùng nhập khối lượng, bấm Bắt đầu (chốt T1) rồi thả vật vào; máy tự nhận lúc cân bằng nhiệt.
// Dây đốt có bật trong lúc đó thì nhiệt lượng Q = ∫P·dt của nó cũng được cộng vào.
import { WATER_C } from './heat.js';
import { isNum, mean, round } from './stats.js';

export const ICE_LAMBDA = 334000; // J/kg, giá trị trong sách giáo khoa
export const ICE_C = 2100; // J/(kg·K), nhiệt dung riêng của nước đá
const AVERAGE_MS = 10000; // T1 và nhiệt độ chốt tay: trung bình 10 s gần nhất
const WINDOW_MS = 60000; // cân bằng: nhiệt độ đứng yên suốt 60 s…
const FLAT_C = 0.2; // …dao động không quá 0,2 °C
const MIN_CHANGE_C = 0.5; // và đã khác T1 (kẻo nhận nhầm lúc chưa thả vật vào)
const MIN_WINDOW_SAMPLES = 8;
const MAX_GAP_MS = 30000; // mất số liệu lâu hơn thì không tích phân qua khoảng trống

// Nhiệt độ trung bình 10 s cuối, tính tới lúc endTs.
export function recentTemperature(samples, endTs) {
  const t = samples.filter((s) => s.ts > endTs - AVERAGE_MS && s.ts <= endTs && isNum(s.t)).map((s) => s.t);
  return t.length ? mean(t) : null;
}

// Nhiệt lượng dây đốt tỏa ra trong khoảng mẫu (J).
export function electricHeat(samples) {
  let q = 0;
  for (let k = 1; k < samples.length; k++) {
    const dt = samples[k].ts - samples[k - 1].ts;
    if (dt <= 0 || dt > MAX_GAP_MS) continue;
    const p = (s) => (isNum(s.p) ? Math.max(0, s.p) : 0);
    q += ((p(samples[k - 1]) + p(samples[k])) / 2) * (dt / 1000);
  }
  return q;
}

// Thời điểm đầu tiên nhiệt độ đứng yên đủ lâu (dây đốt tắt). Trả { ts, t } hoặc null.
export function findEquilibrium(samples, t1) {
  let from = 0;
  for (let k = 0; k < samples.length; k++) {
    while (samples[k].ts - samples[from].ts > WINDOW_MS) from++;
    if (samples[k].ts - samples[from].ts < WINDOW_MS * 0.9) continue;
    const win = samples.slice(from, k + 1);
    if (win.some((s) => s.heater === true)) continue;
    const t = win.map((s) => s.t).filter(isNum);
    if (t.length < MIN_WINDOW_SAMPLES || Math.max(...t) - Math.min(...t) > FLAT_C) continue;
    const avg = mean(t);
    if (Math.abs(avg - t1) >= MIN_CHANGE_C) return { ts: samples[k].ts, t: avg };
  }
  return null;
}

// Tính kết quả khi biết nhiệt độ cân bằng tEq và nhiệt dây đốt qel.
export function computeResult(exp, tEq, qel = 0) {
  const m1 = exp.m1 / 1000;
  const m2 = exp.m2 / 1000;
  const qWater = m1 * WATER_C * (exp.t1 - tEq); // nhiệt nước trong bình tỏa ra (âm: nước thu vào)
  const base = { tEq: round(tEq, 2), qel: round(qel, 0), qWater: round(qWater, 0) };

  if (exp.type === 'mix') {
    const tTheory = (m1 * WATER_C * exp.t1 + m2 * exp.c2 * exp.t2 + qel) / (m1 * WATER_C + m2 * exp.c2);
    return { ...base, tTheory: round(tTheory, 2), diff: round(tEq - tTheory, 2), qBody: round(m2 * exp.c2 * (tEq - exp.t2), 0) };
  }
  // Nước tỏa + dây đốt = làm đá ấm lên 0 °C + làm đá tan + làm nước đá tan ấm lên tới tEq.
  if (tEq < 0.5) return { ...base, lambda: null, errPct: null, note: 'not_melted' };
  const lambda = (qWater + qel) / m2 - ICE_C * (0 - exp.t2) - WATER_C * tEq;
  if (!(lambda > 0)) return { ...base, lambda: null, errPct: null, note: 'invalid' };
  return { ...base, lambda: round(lambda, 0), errPct: round(((lambda - ICE_LAMBDA) / ICE_LAMBDA) * 100, 1) };
}

// samples: các mẫu từ lúc bắt đầu. exp.endTs có giá trị = người dùng tự chốt.
export function evaluateExperiment(exp, samples) {
  let end = null;
  if (isNum(exp.endTs)) {
    const t = recentTemperature(samples, exp.endTs);
    if (isNum(t)) end = { ts: exp.endTs, t };
  } else {
    end = findEquilibrium(samples, exp.t1);
  }
  if (!end) return null;
  const qel = electricHeat(samples.filter((s) => s.ts <= end.ts));
  return { endTs: end.ts, auto: !isNum(exp.endTs), ...computeResult(exp, end.t, qel) };
}
