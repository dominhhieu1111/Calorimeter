// Cân bằng năng lượng: Q tỏa (điện), Q thu (nước), nhiệt dung riêng đo được, điện năng kWh.
import { latentHeat } from './evaporation.js';
import { specificHeat, specificHeatErrorPct, WATER_C } from './heat.js';
import { isNum, mean, round } from './stats.js';

const MAX_GAP_MS = 30000; // Không tích phân qua khoảng mất dữ liệu

export function integrateEnergyJ(samples) {
  let joules = 0;
  for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1];
    const b = samples[k];
    const dt = b.ts - a.ts;
    if (dt <= 0 || dt > MAX_GAP_MS || !isNum(a.p) || !isNum(b.p)) continue;
    joules += ((a.p + b.p) / 2) * (dt / 1000);
  }
  return joules;
}

// massG: khối lượng nước cân trước khi đun, nhập tay (g). HC-SR04 chỉ đo chiều cao, không dùng làm khối lượng.
// endG: khối lượng cân lại sau khi đun (g): có thì dùng lượng bay hơi thật thay cho số ước tính.
export function energySummary(samples, { now = Date.now(), massG = null, endG = null } = {}) {
  const last = samples[samples.length - 1] ?? null;
  const joules24h = integrateEnergyJ(samples);
  const recent = samples.filter((s) => s.ts >= now - 15 * 60000).map((s) => s.p).filter(isNum);

  const qe = last && isNum(last.qe) ? last.qe : null;
  const dT = last && isNum(last.t) && isNum(last.t0) ? last.t - last.t0 : null;
  const manual = isNum(massG);
  // Nước bay hơi: ước tính theo nhiệt độ (lib/evaporation.js), hoặc số cân được nếu đã nhập khối lượng sau khi đun.
  const evEst = last && isNum(last.ev) ? last.ev : null;
  const qvEst = last && isNum(last.qv) ? last.qv : null;
  let evapG = evEst;
  let qv = qvEst;
  let evapSource = isNum(evEst) ? 'estimate' : null;
  if (manual && isNum(endG) && endG <= massG && last) {
    evapG = massG - endG;
    const tMid = isNum(last.t) && isNum(last.t0) ? (last.t + last.t0) / 2 : 40;
    qv = isNum(qvEst) && isNum(evEst) && evEst > 0.05 ? (qvEst * evapG) / evEst : (evapG / 1000) * latentHeat(tMid);
    evapSource = 'measured';
  }
  const ev = isNum(evapG) ? evapG : 0;
  const mass = manual ? massG : null;
  // Khối lượng trung bình trong lần đo (khối lượng đầu trừ nửa lượng bay hơi).
  const massAvg = isNum(mass) ? mass - ev / 2 : null;
  const qw = isNum(massAvg) && isNum(dT) ? (massAvg / 1000) * WATER_C * dT : null;
  // Chỉ trừ nhiệt bay hơi khi đã cân lại nước; số ước tính chưa kiểm chứng nên chỉ để xem.
  const qIn = isNum(qe) ? qe - (evapSource === 'measured' && isNum(qv) ? qv : 0) : null;
  const cw = !last ? null : specificHeat(qIn, massAvg, dT);

  return {
    qeJ: round(qe, 1),
    qwJ: round(qw, 1),
    lossJ: qe !== null && qw !== null ? round(qe - qw - (isNum(qv) ? qv : 0), 1) : null,
    qEvapJ: round(qv, 1),
    evapG: round(evapG, 1),
    evapSource,
    massAvgG: round(massAvg, 1),
    endG: manual && isNum(endG) ? endG : null,
    specificHeat: cw,
    specificHeatRef: WATER_C,
    specificHeatErrPct: specificHeatErrorPct(cw),
    massG: isNum(mass) ? round(mass, 0) : null,
    massSource: manual ? 'manual' : null,
    runSeconds: last && isNum(last.sec) ? last.sec : null,
    kWhRun: qe !== null ? round(qe / 3.6e6, 5) : null,
    kWh24h: round(joules24h / 3.6e6, 4),
    avgPower15mW: recent.length ? round(mean(recent), 2) : null,
  };
}
