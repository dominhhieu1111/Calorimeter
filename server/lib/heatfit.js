// Nhiệt dung riêng của nước đo theo cân bằng năng lượng:
//
//     Q tỏa = H·ΔT + nhiệt thất thoát,   H = m·c + C_b (nước + bình, dây đốt, đầu dò; J/K)
//
//   • đang đun, hoặc vừa tắt mà nước chưa nguội đủ lâu: H = Q tỏa / ΔT, chưa trừ thất thoát nên chỉ là "tạm tính"
//     (bản cũ lấy ΣP/Σ(dT/dt) và bỏ các điểm nhiệt độ đứng yên, giữ điểm nhảy vọt, nên c thấp hơn thật tới 7 %);
//   • tắt PTC xong, nước đã qua đỉnh nhiệt độ và bắt đầu nguội: đo tốc độ nguội trên từng cửa sổ 2 phút, lấy
//     thất thoát = (cao nhất + thấp nhất) / 2 rồi tính H = Q tỏa / (ΔT tới đỉnh + a·∫(T − T₀)dt), xem lossRange();
//   • không trừ nhiệt bay hơi ước tính: đoạn nguội đo được đã gồm cả phần này;
//   • C_b (nhiệt dung bình) suy từ các lần đo với khối lượng nước khác nhau: H = c·m + C_b (phương pháp hai khối
//     lượng), không cần biết trước c của nước nên không vòng vo.
import { isNum, mean, round } from './stats.js';
import { WATER_C } from './heat.js';

const MAX_GAP_S = 30;
const MIN_HEAT_S = 180; // PTC bật ít nhất 3 phút (dây đốt tự nóng lên trước rồi mới truyền cho nước) ...
const MIN_SPAN_C = 0.5; // ... và nước nóng thêm ít nhất 0,5 °C thì mới tính c (DS18B20 bước 0,0625 °C)
const SETTLED_SPAN_C = 3; // đun tăng chưa tới 3 °C thì kết quả sau khi nguội vẫn là "tạm tính"
// Đoạn nguội: chia thành các cửa sổ 2 phút lệch nhau 30 s, tính từ đỉnh nhiệt độ.
const LOSS_WIN_S = 120;
const LOSS_STRIDE_S = 30;
const LOSS_MIN_WINDOWS = 3; // ≥ 3 phút tính từ đỉnh nhiệt độ
const COOL_MAX_S = 1500; // chỉ xét 25 phút sau khi tắt; quá thì kết quả đứng yên
const SETTLE_WINDOWS = 5; // nước từng trộn không đều thì đòi thêm cửa sổ để chắc là đã ổn định
const DUMP_C = 1; // nhiệt độ tụt ≥ 1 °C trong 30 s: đã đổ nước hoặc nhấc đầu dò ra, bỏ từ đó
// Sớm nhất bao lâu sau khi tắt PTC thì có đủ cửa sổ (nước thường còn nóng lên thêm nên có thể lâu hơn).
const COOL_READY_S = LOSS_WIN_S + (LOSS_MIN_WINDOWS - 1) * LOSS_STRIDE_S;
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
// Nhiệt dung H chưa trừ thất thoát: Q tỏa / ΔT. Đã tắt PTC thì lấy nhiệt độ cao nhất từ lúc tắt, nên nước nguội đi
// hay bị đổ ra kết quả cũng không nhảy. Trả null khi mới đun, chưa đủ nóng.
export function heatRatio(samples) {
  const list = samples.filter((s) => isNum(s.ts) && isNum(s.t)).sort((x, y) => x.ts - y.ts);
  let lastOn = -1;
  let onS = 0;
  for (let n = 0; n < list.length; n++) {
    if (!heaterOf(list[n])) continue;
    if (n > 0 && heaterOf(list[n - 1])) onS += Math.min(MAX_GAP_S, (list[n].ts - list[n - 1].ts) / 1000);
    lastOn = n;
  }
  if (lastOn < 0 || onS < MIN_HEAT_S) return null;
  const end = list.at(-1);
  const t0 = isNum(end.t0) ? end.t0 : list[0].t;
  const dT = Math.max(...list.slice(lastOn).map((s) => s.t)) - t0;
  if (!isNum(end.qe) || !(end.qe > 0) || !(dT >= MIN_SPAN_C)) return null;
  return { H: end.qe / dT, dT };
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
  const vessel = vesselFromRuns(runs);
  const cool = lossRange(samples);
  const fit = cool ?? heatRatio(samples);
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
    vesselRuns: vessel?.runs ?? 0, cTwoMass: vessel ? round(vessel.cTwoMass, 0) : null,
    fitCoolUsed: Boolean(cool), lossLowWK: round(cool?.kLow, 3), lossHighWK: round(cool?.kHigh, 3), tPeak: round(cool?.tPeak, 2),
    lossFitJ: round(cool?.lossJ, 1), coolWaitSec, fitReason: null, fitProvisional: null,
  };
  if (!fit) return { ...base, fitReason: 'no_data' };
  // Chưa trừ được thất thoát (chưa có đoạn nguội) hoặc đun quá ít: hiện kèm chữ "tạm tính".
  const provisional = !cool || cool.dT < SETTLED_SPAN_C;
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
    cFitUncert: cool ? round(cool.dH / mKg, 0) : null, // nửa khoảng c giữa thất thoát thấp nhất và cao nhất
  };
}
