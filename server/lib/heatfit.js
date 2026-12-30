// Nhiệt dung riêng của nước đo theo phương trình cân bằng năng lượng từng lúc (không chỉ đầu – cuối):
//
//     P − P_bay hơi = H·dT/dt + k·(T − T₀)
//
//   H  = m·c + C_b : nhiệt dung của nước + bình, dây đốt, đầu dò (J/K)
//   k  : hệ số thất thoát nhiệt ra môi trường (W/K); nhiệt độ phòng ước lượng từ đoạn nguội, không có thì coi ≈ T₀
//
// Cách cũ c = Q tỏa / (m·ΔT) coi mọi nhiệt đều vào nước nên sai lớn: nhiệt thất thoát, nhiệt làm nóng dây đốt
// lúc mới bật (nước chưa kịp nóng), nhiệt làm nóng vỏ bình đều bị tính thành nhiệt của nước. Ở đây:
//   • tốc độ tăng nhiệt dT/dt lấy bằng hồi quy tuyến tính trong cửa sổ ±60 s (khử nhiễu DS18B20);
//   • bỏ 150 s đầu sau khi bật PTC (dây đốt đang tự nóng lên) và 150 s đầu sau khi tắt (dây đốt nhả nhiệt còn tích);
//   • đang đun: H = ΣP/Σ(dT/dt), chưa trừ thất thoát (tạm tính);
//   • tắt PTC xong, nước đã qua đỉnh nhiệt độ và bắt đầu nguội: đo tốc độ nguội trên từng cửa sổ 2 phút, lấy
//     thất thoát = (cao nhất + thấp nhất) / 2 rồi tính H = Q tỏa / (ΔT tới đỉnh + a·∫(T − T₀)dt), xem lossRange();
//   • C_b (nhiệt dung bình) suy từ các lần đo với khối lượng nước khác nhau: H = c·m + C_b (phương pháp hai khối
//     lượng), không cần biết trước c của nước nên không vòng vo.
import { isNum, mean, round } from './stats.js';
import { WATER_C } from './heat.js';

export const FIT_WINDOW_S = 60; // nửa cửa sổ tính dT/dt (ngắn hơn thì nhiễu, C_bình lệch)
const STRIDE_S = 5; // khoảng cách giữa các điểm khớp
// Bỏ lúc dây đốt mới bật (nó đang tự nóng, nước chưa kịp nhận nhiệt): bỏ ít nhất 60 s, rồi chờ tới khi nước
// thật sự nóng lên — tốc độ tăng nhiệt đạt nửa mức lí thuyết P/(m·4180) — mới lấy điểm (tối đa chờ 240 s).
// Không biết khối lượng nước thì bỏ cố định 150 s.
const MIN_WARMUP_S = 60;
const MAX_WARMUP_S = 240;
const WARMUP_S = 150;
const AFTER_OFF_S = 120; // bỏ sau khi tắt PTC (dây đốt còn nhả nhiệt)
const MAX_GAP_S = 30;
const MIN_HEAT_POINTS = 4; // ≥ 20 s đun ổn định
const SETTLED_S = 300; // khớp đủ 5 phút ...
const SETTLED_SPAN_C = 3; // ... và nhiệt độ tăng ≥ 3 °C thì kết quả hết là "tạm tính"
const MIN_SPAN_C = 0.3; // nhiệt độ phải tăng ít nhất 0,3 °C trong đoạn dùng để khớp (DS18B20 bước 0,0625 °C)
// Đoạn nguội: chia thành các cửa sổ 2 phút lệch nhau 30 s, tính từ đỉnh nhiệt độ.
const LOSS_WIN_S = 120;
const LOSS_STRIDE_S = 30;
const LOSS_MIN_WINDOWS = 3; // ≥ 3 phút tính từ đỉnh nhiệt độ
const COOL_MAX_S = 1500; // chỉ xét 25 phút sau khi tắt; quá thì kết quả đứng yên
const SETTLE_WINDOWS = 5; // nước từng trộn không đều thì đòi thêm cửa sổ để chắc là đã ổn định
const DUMP_C = 1; // nhiệt độ tụt ≥ 1 °C trong 30 s: đã đổ nước hoặc nhấc đầu dò ra, bỏ từ đó
// Sớm nhất bao lâu sau khi tắt PTC thì có đủ cửa sổ (nước thường còn nóng lên thêm nên có thể lâu hơn).
export const COOL_READY_S = LOSS_WIN_S + (LOSS_MIN_WINDOWS - 1) * LOSS_STRIDE_S;
const MIN_MASS_SPREAD_G = 150;
const C_MIN = 2000; // c hiệu chỉnh hợp lí phải nằm trong khoảng này
const C_MAX = 12000; // các lần đo phải chênh khối lượng ít nhất 150 g mới tách được C_b

const heaterOf = (s) => (typeof s.heater === 'boolean' ? s.heater : isNum(s.p) && s.p > 0.5);

// Hồi quy tuyến tính y theo x: trả hệ số góc và giá trị tại x0.
function lineAt(xs, ys, x0) {
  const n = xs.length;
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  for (let k = 0; k < n; k++) {
    sxx += (xs[k] - mx) ** 2;
    sxy += (xs[k] - mx) * (ys[k] - my);
  }
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  return { slope, value: my + slope * (x0 - mx) };
}

// Các điểm (dT/dt, T − T₀, P có ích) của một lần đo. samples: mẫu của đúng một lần đo, theo thời gian.
export function fitPoints(samples, { massG = null } = {}) {
  const list = samples.filter((s) => isNum(s.ts) && isNum(s.t) && isNum(s.p)).sort((a, b) => a.ts - b.ts);
  if (list.length < 10) return { points: [], t0: null };
  const t0 = isNum(list[0].t0) ? list[0].t0 : list[0].t;
  // Mốc đổi trạng thái PTC (bật/tắt) và khoảng mất dữ liệu: cửa sổ không được vắt qua.
  const segStart = new Array(list.length);
  let start = list[0].ts;
  for (let k = 0; k < list.length; k++) {
    if (k > 0 && (heaterOf(list[k]) !== heaterOf(list[k - 1]) || list[k].ts - list[k - 1].ts > MAX_GAP_S * 1000)) start = list[k].ts;
    segStart[k] = start;
  }
  const points = [];
  const h0 = isNum(massG) && massG >= 50 ? (massG / 1000) * WATER_C : null; // nhiệt dung ước lượng để biết nước đã nóng lên chưa
  const started = new Set(); // các đoạn bật PTC đã qua lúc khởi động
  let nextTs = -Infinity;
  let lo = 0;
  let hi = 0;
  for (let k = 0; k < list.length; k++) {
    const c = list[k];
    if (c.ts < nextTs) continue;
    const on = heaterOf(c);
    const since = (c.ts - segStart[k]) / 1000 - FIT_WINDOW_S; // giây từ lúc đổi trạng thái tới mép trái cửa sổ
    if (since < (on ? (h0 ? MIN_WARMUP_S : WARMUP_S) : AFTER_OFF_S)) continue;
    while (list[lo].ts < c.ts - FIT_WINDOW_S * 1000) lo++;
    while (hi + 1 < list.length && list[hi + 1].ts <= c.ts + FIT_WINDOW_S * 1000) hi++;
    // Cửa sổ phải đủ hai phía, cùng một đoạn (không đổi trạng thái PTC, không mất dữ liệu).
    if (c.ts + FIT_WINDOW_S * 1000 - list[hi].ts > 4000 || segStart[hi] !== segStart[k]) continue;
    const win = list.slice(lo, hi + 1);
    if (win.length < 10) continue;
    const line = lineAt(win.map((s) => (s.ts - c.ts) / 1000), win.map((s) => s.t), 0);
    if (!line) continue;
    const pMean = mean(win.map((s) => s.p));
    if (on && h0 && !started.has(segStart[k])) {
      if (line.slope < (0.5 * pMean) / h0 && since < MAX_WARMUP_S) continue;
      started.add(segStart[k]);
    }
    // Nhiệt hơi nước mang đi trong cửa sổ (qv cộng dồn, J).
    const a = win[0];
    const b = win[win.length - 1];
    const pEvap = isNum(a.qv) && isNum(b.qv) && b.ts > a.ts ? Math.max(0, (b.qv - a.qv) / ((b.ts - a.ts) / 1000)) : 0;
    points.push({ sec: isNum(c.sec) ? c.sec : null, on, slope: line.slope, dT: line.value - t0, y: (on ? pMean : 0) - pEvap });
    nextTs = c.ts + STRIDE_S * 1000;
  }
  return { points, t0 };
}

// Nhiệt dung H lúc đang đun: ΣP/Σ(dT/dt), coi k = 0. c còn lệch dương do thất thoát nhưng ổn định, không nhảy.
export function fitHeatCapacity(points) {
  const heat = points.filter((q) => q.on && isNum(q.slope) && isNum(q.dT) && isNum(q.y) && q.slope > 0);
  if (heat.length < MIN_HEAT_POINTS) return null;
  const temps = heat.map((q) => q.dT);
  const spanC = Math.max(...temps) - Math.min(...temps);
  if (spanC < MIN_SPAN_C) return null;
  const sy = heat.reduce((a, q) => a + q.y, 0);
  const ss = heat.reduce((a, q) => a + q.slope, 0);
  if (!(ss > 0) || !(sy > 0)) return null;
  const ratios = heat.map((q) => q.y / q.slope).sort((a, b) => a - b);
  const iqr = ratios[Math.floor(ratios.length * 0.75)] - ratios[Math.floor(ratios.length * 0.25)];
  return { H: sy / ss, k: 0, seH: iqr / Math.sqrt(heat.length), heatPoints: heat.length, spanC };
}

// Thất thoát nhiệt đo từ đoạn nguội sau khi tắt PTC. Mỗi cửa sổ 2 phút cho một hệ số a = |dT/dt| / (T − T₀) (1/s);
// lấy a = (a cao nhất + a thấp nhất) / 2. Không dùng số 4180 ở đây: nếu lấy thất thoát = Q tỏa − m·4180·ΔT thì c
// luôn ra đúng 4180, không còn là phép đo.
//
// Tới lúc nước đạt đỉnh, Q tỏa = H·ΔT + k·I với k = H·a, I = ∫(T − T₀)dt  ⇒  H = Q tỏa / (ΔT + a·I).
// ΔT tính tới ĐỈNH chứ không tới lúc tắt: dây đốt còn nhả nhiệt và nước nóng chưa đều nên nước còn nóng lên thêm.
// a đã gồm cả nhiệt hơi nước mang đi nên không trừ thêm số ước tính bay hơi. Nhiệt độ phòng coi ≈ T₀.
// Trả null khi chưa đủ đoạn nguội.
export function lossRange(samples) {
  const list = samples.filter((s) => isNum(s.ts) && isNum(s.t)).sort((x, y) => x.ts - y.ts);
  const first = list.findIndex(heaterOf);
  let lastOn = -1;
  for (let n = 0; n < list.length; n++) if (heaterOf(list[n])) lastOn = n;
  if (first < 0 || lastOn >= list.length - 1) return null;
  const off = lastOn + 1;
  const t0 = isNum(list[off].t0) ? list[off].t0 : list[first].t;
  const Q = list[off].qe;
  if (!isNum(Q) || !(Q > 0)) return null;

  let end = off; // mẫu cuối còn dùng được của đoạn nguội
  let back = off;
  for (let n = off + 1; n < list.length; n++) {
    if (list[n].ts - list[off].ts > COOL_MAX_S * 1000 || list[n].ts - list[n - 1].ts > MAX_GAP_S * 1000) break;
    while (list[n].ts - list[back].ts > 30000) back++;
    if (list[back].t - list[n].t >= DUMP_C) {
      end = n - 1;
      while (end > off && list[back].t - list[end].t > DUMP_C / 4) end--;
      break;
    }
    end = n;
  }
  let peak = off;
  for (let n = off; n <= end; n++) if (list[n].t > list[peak].t) peak = n;

  // Mỗi cửa sổ: hệ số a và mẫu đầu cửa sổ.
  const wins = [];
  for (let a = list[peak].ts; a + LOSS_WIN_S * 1000 <= list[end].ts + 4000; a += LOSS_STRIDE_S * 1000) {
    const win = list.slice(peak, end + 1).filter((s) => s.ts >= a && s.ts <= a + LOSS_WIN_S * 1000);
    if (win.length < 5) continue;
    const line = lineAt(win.map((s) => (s.ts - a) / 1000), win.map((s) => s.t), LOSS_WIN_S / 2);
    if (line && line.value - t0 >= 1) wins.push({ a: Math.max(0, -line.slope / (line.value - t0)), at: list.indexOf(win[0]) });
  }
  // Cân bằng năng lượng lập tại đầu cửa sổ đầu tiên (thường chính là đỉnh). Nước vừa tắt PTC còn trộn lẫn nóng lạnh thì
  // nhiệt độ tụt nhanh mà không phải do thất thoát: bỏ dần các cửa sổ đầu cho tới khi tốc độ nguội ổn định.
  let lo;
  let hi;
  let heatCap;
  let I;
  let dT;
  let start;
  for (let skipped = 0; ; skipped++, wins.shift()) {
    if (wins.length < (skipped ? SETTLE_WINDOWS : LOSS_MIN_WINDOWS)) return null;
    start = wins[0].at;
    dT = list[start].t - t0;
    if (!(dT >= MIN_SPAN_C)) return null;
    I = 0;
    for (let n = first + 1; n <= start; n++) {
      const dt = (list[n].ts - list[n - 1].ts) / 1000;
      if (dt <= MAX_GAP_S) I += Math.max(0, (list[n].t + list[n - 1].t) / 2 - t0) * dt;
    }
    heatCap = (a) => Q / (dT + a * I);
    lo = Math.min(...wins.map((w) => w.a));
    hi = Math.max(...wins.map((w) => w.a));
    const spread = (heatCap(lo) - heatCap(hi)) / 2 / heatCap((lo + hi) / 2);
    // Tốc độ nguội còn đang giảm nhanh (cửa sổ đầu hơn cửa sổ cuối 25 %): nước vẫn đang trộn.
    if (!(spread > 0.01 && wins[0].a > 1.25 * wins.at(-1).a)) break;
  }
  const mid = (lo + hi) / 2;
  const H = heatCap(mid);
  return {
    H, k: H * mid, kLow: H * lo, kHigh: H * hi, lossJ: H * mid * I, tPeak: list[start].t, dT,
    dH: (heatCap(lo) - heatCap(hi)) / 2, windows: wins.length, // dH: nửa khoảng H giữa thất thoát thấp nhất và cao nhất
  };
}

// Nhiệt dung bình C_b từ các lần đo đã xong [{ m (g), H (J/K) }]: hồi quy H = c·m + C_b.
// Cần ≥ 2 lần với khối lượng chênh nhau ≥ 150 g; C_b âm hoặc lớn vô lý thì bỏ.
export function vesselFromRuns(runs) {
  const ok = (runs ?? []).filter((r) => isNum(r.m) && isNum(r.H) && r.m > 0 && r.H > 0);
  if (ok.length < 2) return null;
  const ms = ok.map((r) => r.m);
  if (Math.max(...ms) - Math.min(...ms) < MIN_MASS_SPREAD_G) return null;
  const line = lineAt(ms.map((m) => m / 1000), ok.map((r) => r.H), 0);
  if (!line) return null;
  const vessel = line.value;
  const minH = Math.min(...ok.map((r) => r.H));
  if (!(vessel >= 0) || vessel > 0.5 * minH) return null;
  return { vesselJK: vessel, cTwoMass: line.slope, runs: ok.length };
}

// Kết quả cho thẻ năng lượng. massAvgG: khối lượng nước trung bình (đã trừ nửa lượng bay hơi).
// Sau khi tắt PTC, c vẫn hiện liên tục: chưa đủ đoạn nguội thì giữ kết quả đoạn đun (coolWaitSec: ít nhất còn bao lâu).
export function heatFitSummary(samples, { massAvgG = null, runs = [] } = {}) {
  const { points } = fitPoints(samples, { massG: massAvgG });
  const vessel = vesselFromRuns(runs);
  const heatFit = fitHeatCapacity(points);
  const cool = lossRange(samples);
  const fit = cool ? { H: cool.H, k: cool.k, seH: null } : heatFit;
  // PTC đang tắt mà chưa dùng được đoạn nguội: còn bao nhiêu giây.
  const list = samples.filter((s) => isNum(s.ts)).sort((a, b) => a.ts - b.ts);
  let coolWaitSec = null;
  const lastS = list.at(-1);
  if (lastS && !heaterOf(lastS) && list.some(heaterOf) && !cool) {
    let k = list.length - 1;
    while (k > 0 && !heaterOf(list[k - 1])) k--;
    coolWaitSec = Math.max(0, Math.round(COOL_READY_S - (lastS.ts - list[k].ts) / 1000));
  }
  const base = {
    cFit: null, cFitErrPct: null, cFitUncert: null, heatCapJK: null, lossWK: null, vesselJK: vessel ? round(vessel.vesselJK, 0) : null,
    vesselRuns: vessel?.runs ?? 0, cTwoMass: vessel ? round(vessel.cTwoMass, 0) : null, fitHeatPoints: heatFit?.heatPoints ?? 0,
    fitCoolUsed: Boolean(cool), lossLowWK: round(cool?.kLow, 3), lossHighWK: round(cool?.kHigh, 3), tPeak: round(cool?.tPeak, 2),
    lossFitJ: round(cool?.lossJ, 1), coolWaitSec, fitReason: null, fitProvisional: null,
  };
  if (!fit) return { ...base, fitReason: points.length ? 'short' : 'no_data' };
  // Mới đun ít (dưới 5 phút dữ liệu hoặc nhiệt độ tăng chưa tới 3 °C): kết quả còn đổi, hiện kèm chữ "tạm tính".
  const provisional = cool ? cool.dT < SETTLED_SPAN_C : fit.heatPoints * STRIDE_S < SETTLED_S || !(fit.spanC >= SETTLED_SPAN_C);
  const out = { ...base, heatCapJK: round(fit.H, 0), lossWK: cool ? round(fit.k, 3) : null, fitProvisional: provisional };
  if (!isNum(massAvgG) || massAvgG < 50) return { ...out, fitReason: 'no_mass' };
  const mKg = massAvgG / 1000;
  const c = (fit.H - (vessel?.vesselJK ?? 0)) / mKg;
  // Ngoài 2000–12000 J/(kg.K) là khớp hỏng (mất dữ liệu, cảm biến lệch chỗ): không hiện, dùng c thô.
  if (!(c >= C_MIN && c <= C_MAX)) return { ...out, fitReason: 'unreliable' };
  return {
    ...out,
    cFit: round(c, 0),
    cFitErrPct: round(((c - WATER_C) / WATER_C) * 100, 1),
    // Có đoạn nguội: nửa khoảng c giữa thất thoát thấp nhất và cao nhất. Đang đun: khoảng tin cậy ~95 % của phép khớp.
    cFitUncert: cool ? round(cool.dH / mKg, 0) : isNum(fit.seH) ? round((fit.seH / mKg) * 2, 0) : null,
  };
}
