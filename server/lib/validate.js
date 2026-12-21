// Kiểm tra dữ liệu ở biên: mọi trường số phải hữu hạn và nằm trong dải vật lý hợp lý.
import { badRequest, unprocessable } from './errors.js';

// [min, max] theo đơn vị: °C, V, A, W, ml, cm, %, J, giây, dBm.
export const INGEST_FIELDS = Object.freeze({
  t: [-55, 125],
  t0: [-55, 125],
  u: [0, 40],
  i: [-10, 20],
  p: [-100, 500],
  v: [0, 5000],
  h: [0, 200],
  d: [0, 400],
  pct: [0, 400],
  qe: [-1e3, 1e9],
  qw: [-1e8, 1e9],
  cw: [0, 1e6],
  sec: [0, 1e8],
  slope: [-50, 50],
  r2: [-1, 1],
  rssi: [-120, 0],
  uptime: [0, 1e9],
  cap: [100, 10000],
  area: [1, 2000],
  dEmpty: [2, 400],
});

export function validateIngest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('invalid_body', 'Body phải là một đối tượng JSON.');
  }

  const sample = {};
  for (const [key, [min, max]] of Object.entries(INGEST_FIELDS)) {
    if (!(key in body) || body[key] === null) continue;
    const value = body[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw unprocessable('invalid_field', `Trường "${key}" phải là số hữu hạn hoặc null.`);
    }
    if (value < min || value > max) {
      throw unprocessable('out_of_range', `Trường "${key}" = ${value} nằm ngoài dải [${min}, ${max}].`);
    }
    sample[key] = value;
  }

  if (sample.t === undefined && sample.p === undefined && sample.u === undefined) {
    throw unprocessable('empty_sample', 'Mẫu phải có ít nhất một trong các trường t, u, p.');
  }

  if (body.deviceId !== undefined) {
    if (typeof body.deviceId !== 'string' || !/^[A-Za-z0-9_.-]{1,40}$/.test(body.deviceId)) {
      throw unprocessable('invalid_field', 'deviceId chỉ gồm chữ, số, "_", "-", "." và tối đa 40 ký tự.');
    }
    sample.deviceId = body.deviceId;
  }
  return sample;
}

// Khối lượng nước nhập tay: số gam 50–5000, hoặc null để quay lại dùng HC-SR04.
export function validateWater(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('g' in body)) {
    throw badRequest('invalid_body', 'Body phải có trường "g" (gam) hoặc null.');
  }
  const g = body.g;
  if (g === null) return { g: null };
  if (typeof g !== 'number' || !Number.isFinite(g)) throw unprocessable('invalid_field', 'Khối lượng nước phải là số.');
  if (g < 50 || g > 5000) throw unprocessable('out_of_range', 'Khối lượng nước phải từ 50 đến 5000 g.');
  return { g: Math.round(g) };
}

// Khối lượng nước cân lại sau khi đun (g) hoặc null để xoá.
export function validateEndMass(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('g' in body)) {
    throw badRequest('invalid_body', 'Body phải có trường "g" (gam) hoặc null.');
  }
  const g = body.g;
  if (g === null) return { g: null };
  if (typeof g !== 'number' || !Number.isFinite(g)) throw unprocessable('invalid_field', 'Khối lượng phải là số.');
  if (g < 10 || g > 5000) throw unprocessable('out_of_range', 'Khối lượng phải từ 10 đến 5000 g.');
  return { g: Math.round(g * 10) / 10 };
}

const CALORIMETER_FIELDS = {
  vesselG: ['Khối lượng bình (g)', 10, 5000], roomC: ['Nhiệt độ phòng (°C)', 0, 60],
  thresholdC: ['Ngưỡng thay đổi nhiệt độ (°C)', 0.01, 1], holdSec: ['Thời gian ổn định (s)', 30, 600],
};

function numberIn(v, label, min, max) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw unprocessable('invalid_field', `${label} phải là số.`);
  if (v < min || v > max) throw unprocessable('out_of_range', `${label} phải từ ${min} đến ${max}.`);
  return v;
}

// Cài đặt nhiệt lượng kế: chỉ các trường có trong body. roomC, vesselG = null để xoá.
export function validateCalorimeter(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('invalid_body', 'Body phải là một đối tượng JSON.');
  const out = {};
  if ('mode' in body) {
    if (body.mode !== 'measure' && body.mode !== 'calibrate') throw unprocessable('invalid_field', 'mode phải là "measure" hoặc "calibrate".');
    out.mode = body.mode;
  }
  for (const [key, [label, min, max]] of Object.entries(CALORIMETER_FIELDS)) {
    if (!(key in body)) continue;
    out[key] = body[key] === null && (key === 'roomC' || key === 'vesselG') ? null : numberIn(body[key], label, min, max);
  }
  if (!Object.keys(out).length) throw badRequest('invalid_body', 'Không có trường nào để lưu.');
  return out;
}

// Kết quả hiệu chuẩn bình do trình duyệt gửi lại.
export function validateCalibration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('invalid_body', 'Body phải là một đối tượng JSON.');
  const cb = numberIn(body.cb, 'c_b', 0.1, 50000);
  const mb = numberIn(body.mb, 'm_b', 10, 5000);
  return {
    cb, mb, Cb: Math.round((cb * mb) / 100) / 10, k: numberIn(body.k, 'k', 0, 50), mn: numberIn(body.mn, 'm_n', 50, 5000),
    at: numberIn(body.at, 'Ngày hiệu chuẩn', 1.6e12, Date.now() + 86400000), noLoss: body.noLoss === true,
  };
}

const EXPERIMENT_LIMITS = { m1: [50, 5000], m2: [5, 5000], t2: [-30, 100], c2: [100, 5000] };

// Lệnh cho thí nghiệm cân bằng nhiệt / nước đá: start (kèm số liệu nhập tay), finish, clear.
export function validateExperiment(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('invalid_body', 'Body phải là một đối tượng JSON.');
  if (body.action === 'finish' || body.action === 'clear') return { action: body.action };
  if (body.action !== 'start') throw badRequest('invalid_body', 'action phải là "start", "finish" hoặc "clear".');
  if (body.type !== 'mix' && body.type !== 'ice') throw unprocessable('invalid_field', 'type phải là "mix" hoặc "ice".');
  const num = (key, label, [min, max] = EXPERIMENT_LIMITS[key]) => {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw unprocessable('invalid_field', `${label} phải là số.`);
    if (v < min || v > max) throw unprocessable('out_of_range', `${label} phải từ ${min} đến ${max}.`);
    return v;
  };
  const exp = { type: body.type, m1: num('m1', 'Khối lượng nước trong bình (g)') };
  if (body.type === 'mix') {
    return { action: 'start', exp: { ...exp, m2: num('m2', 'Khối lượng thả vào (g)'), t2: num('t2', 'Nhiệt độ ban đầu của vật (°C)'), c2: num('c2', 'Nhiệt dung riêng của vật') } };
  }
  return { action: 'start', exp: { ...exp, m2: num('m2', 'Khối lượng nước đá (g)'), t2: num('t2', 'Nhiệt độ nước đá (°C)', [-30, 0]) } };
}

export function validateChat(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    throw badRequest('invalid_body', 'Cần trường "messages" là mảng không rỗng.');
  }
  if (messages.length > 40) throw unprocessable('too_many_messages', 'Tối đa 40 tin nhắn mỗi lần gửi.');

  const clean = messages.map((m, idx) => {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) {
      throw unprocessable('invalid_role', `messages[${idx}].role phải là "user" hoặc "assistant".`);
    }
    if (typeof m.content !== 'string' || !m.content.trim()) {
      throw unprocessable('invalid_content', `messages[${idx}].content phải là chuỗi không rỗng.`);
    }
    if (m.content.length > 2000) throw unprocessable('content_too_long', `messages[${idx}].content tối đa 2000 ký tự.`);
    return { role: m.role, content: m.content.trim() };
  });

  if (clean[clean.length - 1].role !== 'user') {
    throw unprocessable('invalid_order', 'Tin nhắn cuối cùng phải là của người dùng.');
  }
  return clean;
}

export function parseIntParam(value, { name, min, max, fallback }) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest('invalid_query', `Tham số "${name}" phải là số nguyên trong [${min}, ${max}].`);
  }
  return n;
}
