// Chuyển bản tin MQTT của ESP32 sang mẫu của dashboard và tự tính năng lượng.
// Firmware MQTT chỉ gửi U, I, P, T, mức nước; server tính Q tỏa = ∫P·dt, Q thu = m·c·(T − T₀)
// và nhiệt dung riêng đo được c đo = Q tỏa / (m·ΔT).
// Tắt PTC giữa chừng (để khuấy, xem số) rồi bật lại vẫn là cùng một lần đo: Q tỏa, ΔT, c cộng tiếp.
// Lần đo mới bắt đầu khi: người dùng bấm "Lần đo mới" (opts.forceNew), hoặc PTC bật lại sau khi đã đổi
// khối lượng nước (opts.newOnHeat), hoặc PTC bật lại sau khi tắt quá NEW_RUN_OFF_MS (coi như đã thay nước).
import { evapRate, latentHeat } from './evaporation.js';
import { specificHeat, WATER_C } from './heat.js';
import { isNum, round } from './stats.js';

const MAX_GAP_MS = 30000; // mất dữ liệu lâu hơn thì không tích phân qua khoảng trống
export const NEW_RUN_OFF_MS = 15 * 60000; // PTC tắt lâu hơn thế rồi bật lại: lần đo mới

// Bản tin này có bắt đầu lần đo mới không (để lưu kết quả lần cũ trước).
export function startsNewRun(run, data, now, opts = {}) {
  if (!run || opts.forceNew) return true;
  const heater = Boolean(data.heater_on);
  if (!heater || run.heater) return false;
  if (opts.newOnHeat) return true;
  return isNum(run.offTs) && now - run.offTs > NEW_RUN_OFF_MS;
}

// opts.t0: T₀ lấy lúc cân bằng nhiệt (lib/calorimetry.js), opts.mode: loại lần đo.
// Lần đo tạo lúc PTC đang tắt chỉ là phần chờ (waiting): bật PTC là lần đo thật, đo lại từ đầu với T₀ đã cân bằng.
// opts.areaCm2: diện tích mặt nước, opts.k: hệ số bay hơi (lib/evaporation.js); opts.forceNew, opts.newOnHeat: xem trên.
export function nextRun(run, data, now, opts = {}) {
  const t = isNum(data.temperature_c) ? data.temperature_c : null;
  const p = isNum(data.power_w) ? Math.max(0, data.power_w) : 0;
  const heater = Boolean(data.heater_on);

  if (startsNewRun(run, data, now, opts)) {
    return { startTs: now, mode: opts.mode ?? 'measure', waiting: !heater, t0: heater && isNum(opts.t0) ? opts.t0 : t, qe: 0, onMs: 0, lastTs: now, lastP: p, heater, lastT: t, evapKg: 0, qEvap: 0, offTs: heater ? null : now };
  }
  const dt = now - run.lastTs;
  const valid = dt > 0 && dt <= MAX_GAP_MS;
  const qe = valid ? run.qe + ((run.lastP + p) / 2) * (dt / 1000) : run.qe;
  // Thời gian PTC thật sự BẬT trong lần đo (dùng cho Q = U·I·t).
  const onMs = (run.onMs ?? 0) + (valid && run.heater ? dt : 0);
  // Nước bay hơi trong khoảng dt (ước tính theo nhiệt độ nước trung bình của khoảng) và nhiệt hơi nước mang đi.
  const t0 = run.t0 ?? t;
  let evapKg = run.evapKg ?? 0;
  let qEvap = run.qEvap ?? 0;
  const tPrev = isNum(run.lastT) ? run.lastT : t;
  if (valid && isNum(t) && isNum(tPrev) && isNum(t0)) {
    const tw = (t + tPrev) / 2;
    const dm = evapRate(tw, t0, opts.areaCm2, opts.k) * (dt / 1000);
    evapKg += dm;
    qEvap += dm * latentHeat(tw);
  }
  // Lúc PTC tắt (để biết đã tắt bao lâu khi bật lại).
  const offTs = heater ? null : run.heater || !isNum(run.offTs) ? now : run.offTs;
  return { ...run, t0, qe, onMs, lastTs: now, lastP: p, heater, lastT: isNum(t) ? t : run.lastT, evapKg, qEvap, offTs };
}

// manualG: khối lượng nước người dùng tự nhập (g), có thì dùng thay thể tích HC-SR04 để tính Q thu, c đo.
export function mqttToSample(data, vessel, run, now, manualG = null) {
  const pct = isNum(data.level_pct) ? data.level_pct : null;
  const v = pct === null ? null : round((pct / 100) * vessel.capMl, 1);
  // Firmware mới gửi kèm chiều cao cột nước và kích thước bình đã hiệu chuẩn.
  const fullCm = isNum(data.tank_cm) ? data.tank_cm : vessel.capMl / vessel.areaCm2;
  const h = isNum(data.level_cm) ? round(data.level_cm, 2) : pct === null ? null : round((pct / 100) * fullCm, 2);
  const t = data.temperature_c;
  const dT = isNum(t) && isNum(run.t0) ? t - run.t0 : null;
  // Khối lượng nước giảm dần do bay hơi: dùng khối lượng trung bình của lần đo, và trừ nhiệt hơi nước mang đi.
  const evapG = (run.evapKg ?? 0) * 1000;
  const qv = run.qEvap ?? 0;
  // Khối lượng chỉ lấy số cân nhập tay; HC-SR04 chỉ đo chiều cao mực nước.
  const mass = isNum(manualG) ? manualG - evapG / 2 : null;
  const qw = isNum(mass) && isNum(dT) ? (mass / 1000) * WATER_C * dT : null;

  return {
    deviceId: data.device_id,
    via: 'mqtt',
    t,
    t0: round(run.t0, 2),
    u: data.voltage_v,
    i: data.current_a,
    p: data.power_w,
    v,
    h,
    d: data.distance_cm,
    pct,
    area: isNum(data.tank_cm) ? round(vessel.capMl / data.tank_cm, 2) : undefined,
    dEmpty: isNum(data.empty_cm) ? data.empty_cm : undefined,
    qe: round(run.qe, 1),
    qw: round(qw, 1),
    cw: specificHeat(run.qe - qv, mass, dT),
    ev: round(evapG, 2),
    qv: round(qv, 1),
    sec: Math.round((now - run.startTs) / 1000),
    onSec: Math.round((run.onMs ?? 0) / 1000),
    runStart: run.startTs,
    mode: run.mode,
    rssi: data.rssi,
    heater: data.heater_on,
    heaterEnabled: data.heater_enabled,
    target: data.target_c,
    error: data.error,
    safety: data.safety,
    uptime: data.uptime_s,
  };
}
