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
//   • khớp bình phương tối thiểu cả đoạn đun lẫn đoạn nguội sau khi tắt → tách được H và k;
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
const MIN_COOL_POINTS = 10; // đủ điểm nguội mới khớp được thất thoát k
const MIN_COOL_R2 = 0.95; // khớp cả đoạn nguội kém hơn thế (nước nguội không đều, vừa khuấy) thì giữ kết quả đoạn đun
// Tắt PTC xong bao lâu thì có đủ điểm nguội: bỏ AFTER_OFF_S, cửa sổ ±FIT_WINDOW_S, rồi MIN_COOL_POINTS điểm cách STRIDE_S.
export const COOL_READY_S = AFTER_OFF_S + 2 * FIT_WINDOW_S + (MIN_COOL_POINTS - 1) * STRIDE_S;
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

// Giải hệ phương trình tuyến tính nhỏ (khử Gauss). Trả null nếu suy biến.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, k) => [...row, b[k]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12 * (Math.abs(M[c][c]) + 1)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, k) => row[n] / row[k]);
}

// Bình phương tối thiểu y ≈ Σ β_j·x_j. Trả { beta, inv00 } (inv00: phần tử (0,0) của (XᵀX)⁻¹ để tính sai số của β₀).
function leastSquares(rows, ys) {
  const n = rows[0].length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  rows.forEach((x, r) => {
    for (let i = 0; i < n; i++) {
      b[i] += x[i] * ys[r];
      for (let j = 0; j < n; j++) A[i][j] += x[i] * x[j];
    }
  });
  const beta = solve(A, b);
  if (!beta) return null;
  const e0 = solve(A, Array.from({ length: n }, (_, k) => (k === 0 ? 1 : 0)));
  return { beta, inv00: e0 ? e0[0] : null };
}

// Khớp y = H·slope + k·dT (+ b). dT tính từ T₀; b = k·(T₀ − T_phòng) chỉ tách được khi có đoạn nguội
// (lúc đó P = 0), nên chỉ thêm b khi có ≥ 10 điểm nguội; không có thì coi T_phòng ≈ T₀.
// Trả { H, k, tRoomOffset, r2, seH } hoặc null.
export function fitHeatCapacity(points) {
  const pts = points.filter((q) => isNum(q.slope) && isNum(q.dT) && isNum(q.y));
  const heat = pts.filter((q) => q.on && q.slope > 0);
  if (heat.length < MIN_HEAT_POINTS) return null;
  const temps = heat.map((q) => q.dT);
  if (Math.max(...temps) - Math.min(...temps) < MIN_SPAN_C) return null;
  const use = pts.filter((q) => (q.on ? q.slope > 0 : true));
  const cool = use.filter((q) => !q.on).length;
  const ys = use.map((q) => q.y);
  // Chỉ có đoạn đun (chưa tắt PTC để nguội): không tách được thất thoát k. Nước nóng không đều làm nhiệt độ
  // lúc đầu vọt nhanh rồi chậm lại, khớp k từ đó sẽ ra k lớn vô lý và c âm. Khi đó lấy H = ΣP/Σ(dT/dt)
  // (tức nhiệt lượng chia độ tăng nhiệt độ sau 150 s khởi động), coi k = 0: c còn lệch dương do thất thoát
  // nhưng ổn định, không nhảy. Có ≥ 10 điểm nguội mới khớp đủ H, k và nhiệt độ phòng.
  if (cool < MIN_COOL_POINTS) {
    const sy = heat.reduce((a, q) => a + q.y, 0);
    const ss = heat.reduce((a, q) => a + q.slope, 0);
    if (!(ss > 0) || !(sy > 0)) return null;
    const ratios = heat.map((q) => q.y / q.slope).sort((a, b) => a - b);
    const iqr = ratios[Math.floor(ratios.length * 0.75)] - ratios[Math.floor(ratios.length * 0.25)];
    return { H: sy / ss, k: 0, roomOffsetC: null, r2: null, seH: iqr / Math.sqrt(heat.length), heatPoints: heat.length, coolPoints: cool, spanC: Math.max(...temps) - Math.min(...temps) };
  }
  const tries = [use.map((q) => [q.slope, q.dT, 1]), use.map((q) => [q.slope, q.dT]), use.map((q) => [q.slope])];
  let fit = null;
  let rows = null;
  for (const X of tries) {
    const r = leastSquares(X, ys);
    // k âm (vô lý) hoặc H ≤ 0: thử mô hình đơn giản hơn.
    if (!r || !(r.beta[0] > 0) || (r.beta.length > 1 && r.beta[1] < 0)) continue;
    fit = r;
    rows = X;
    break;
  }
  if (!fit) return null;
  const [H, k = 0, b = 0] = fit.beta;
  const pred = (x) => x.reduce((acc, v, j) => acc + v * fit.beta[j], 0);
  const my = mean(ys);
  let ssRes = 0;
  let ssTot = 0;
  rows.forEach((x, r) => {
    ssRes += (ys[r] - pred(x)) ** 2;
    ssTot += (ys[r] - my) ** 2;
  });
  const dof = Math.max(1, use.length - fit.beta.length);
  const seH = isNum(fit.inv00) && fit.inv00 > 0 ? Math.sqrt((ssRes / dof) * fit.inv00) : null;
  return {
    H,
    k,
    roomOffsetC: k > 0 ? -b / k : null, // T_phòng − T₀ ước lượng được (khi có đoạn nguội)
    r2: ssTot > 0 ? 1 - ssRes / ssTot : null,
    seH,
    heatPoints: heat.length,
    coolPoints: cool,
    spanC: Math.max(...temps) - Math.min(...temps),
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
// Sau khi tắt PTC, c vẫn hiện liên tục: chưa đủ điểm nguội thì giữ kết quả đoạn đun (coolWaitSec: còn bao lâu
// mới dùng đoạn nguội); có đủ điểm nguội nhưng khớp kém (nước nguội không đều, vừa khuấy) thì cũng giữ kết quả
// đoạn đun thay vì để c nhảy, âm hoặc mất (fitCoolRejected).
export function heatFitSummary(samples, { massAvgG = null, runs = [] } = {}) {
  const { points } = fitPoints(samples, { massG: massAvgG });
  const vessel = vesselFromRuns(runs);
  const vesselJK = vessel?.vesselJK ?? 0;
  const mOk = isNum(massAvgG) && massAvgG >= 50;
  let fit = fitHeatCapacity(points);
  const coolPoints = points.filter((q) => !q.on && isNum(q.slope)).length;
  let coolRejected = false;
  if (coolPoints >= MIN_COOL_POINTS) {
    const cTry = fit && mOk ? (fit.H - vesselJK) / (massAvgG / 1000) : null;
    const bad = !fit || !(fit.r2 >= MIN_COOL_R2) || !(fit.k > 0) || (isNum(cTry) && !(cTry >= C_MIN && cTry <= C_MAX));
    if (bad) {
      const heatOnly = fitHeatCapacity(points.filter((q) => q.on));
      if (heatOnly) {
        fit = { ...heatOnly, coolPoints };
        coolRejected = true;
      }
    }
  }
  // PTC đang tắt mà chưa dùng được đoạn nguội: còn bao nhiêu giây.
  const list = samples.filter((s) => isNum(s.ts)).sort((a, b) => a.ts - b.ts);
  let coolWaitSec = null;
  const lastS = list.at(-1);
  if (lastS && !heaterOf(lastS) && list.some(heaterOf) && !(coolPoints >= MIN_COOL_POINTS)) {
    let k = list.length - 1;
    while (k > 0 && !heaterOf(list[k - 1])) k--;
    coolWaitSec = Math.max(0, Math.round(COOL_READY_S - (lastS.ts - list[k].ts) / 1000));
  }
  const base = {
    cFit: null, cFitErrPct: null, cFitUncert: null, heatCapJK: null, lossWK: null, vesselJK: vessel ? round(vessel.vesselJK, 0) : null,
    vesselRuns: vessel?.runs ?? 0, cTwoMass: vessel ? round(vessel.cTwoMass, 0) : null, fitR2: null, fitHeatPoints: fit?.heatPoints ?? 0,
    fitCoolPoints: coolPoints, fitCoolUsed: Boolean(fit) && !coolRejected && coolPoints >= MIN_COOL_POINTS,
    fitCoolRejected: coolRejected, coolWaitSec, fitReason: null, fitProvisional: null,
  };
  if (!fit) return { ...base, fitReason: points.length ? 'short' : 'no_data' };
  // Mới đun ít (dưới 5 phút dữ liệu hoặc nhiệt độ tăng chưa tới 3 °C): kết quả còn đổi, hiện kèm chữ "tạm tính".
  const provisional = fit.heatPoints * STRIDE_S < SETTLED_S || !(fit.spanC >= SETTLED_SPAN_C);
  const out = { ...base, heatCapJK: round(fit.H, 0), lossWK: round(fit.k, 3), fitR2: round(fit.r2, 3), fitProvisional: provisional };
  if (!isNum(massAvgG) || massAvgG < 50) return { ...out, fitReason: 'no_mass' };
  const mKg = massAvgG / 1000;
  const c = (fit.H - (vessel?.vesselJK ?? 0)) / mKg;
  // Ngoài 2000–12000 J/(kg.K) là khớp hỏng (mất dữ liệu, cảm biến lệch chỗ): không hiện, dùng c thô.
  if (!(c >= C_MIN && c <= C_MAX)) return { ...out, fitReason: 'unreliable' };
  return {
    ...out,
    cFit: round(c, 0),
    cFitErrPct: round(((c - WATER_C) / WATER_C) * 100, 1),
    cFitUncert: isNum(fit.seH) ? round((fit.seH / mKg) * 2, 0) : null, // khoảng tin cậy ~95 %
  };
}
