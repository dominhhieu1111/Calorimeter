import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calibrationProblem, equilibrium, evaluateRun, solveTotalHeatCapacity } from '../server/lib/calorimetry.js';
import { createApp } from '../server/app.js';
import { DashboardService } from '../server/lib/service.js';
import { SampleStore } from '../server/lib/store.js';

const quiet = { info() {}, warn() {}, error() {} };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≈ ${b} ± ${tol}`);
const q16 = (t) => Math.round(t * 16) / 16; // DS18B20: bước 0,0625 °C

// Bình thật giả lập: nước + bình cùng nhiệt độ, mất nhiệt k·(T − phòng). Điều khiển bằng service như thiết bị thật.
function rig({ mn, mb = 300, cb = 500, cn = 4180, k = 0.4, room = 28, P = 32, T = 28, dir = null, quantize = true }) {
  const r = { clock: 1_800_000_000_000, T, mn, on: false };
  r.svc = new DashboardService({ store: new SampleStore({ dir }), simulate: 'off', now: () => r.clock, logger: quiet }).start();
  r.run = (sec) => {
    for (let s = 0; s < sec; s += 2) {
      const H = (r.mn / 1000) * cn + (mb / 1000) * cb;
      for (let n = 0; n < 20; n++) r.T += (((r.on ? P : 0) - k * (r.T - room)) / H) * 0.1;
      r.clock += 2000;
      r.svc.ingestMqtt({ device_id: 'd', rssi: -60, heater_on: r.on, heater_enabled: r.on, error: null, safety: null,
        voltage_v: r.on ? 10 : 0, current_a: r.on ? P / 10 : 0, power_w: r.on ? P : 0, temperature_c: quantize ? q16(r.T) : r.T });
    }
  };
  r.pour = (g, temp = room) => { r.mn = g; r.T = temp; r.svc.setWaterMass(g); };
  r.missing = () => r.svc.missingInputs();
  r.energy = () => r.svc.insights().energy;
  r.stage = () => r.svc.calorimeterInfo().stage;
  r.heat = (sec) => { r.on = true; r.run(sec); r.on = false; };
  return r;
}

test('cân bằng nhiệt: đổi dưới 0,05 °C trong 60 giây liên tục, T₀ là trung bình 30 giây cuối', () => {
  const now = 1_000_000;
  const make = (f, sec = 60) => Array.from({ length: sec / 2 + 1 }, (_, n) => ({ ts: now - sec * 1000 + n * 2000, t: f(-sec + n * 2), heater: false }));
  let e = equilibrium(make(() => 28), { now });
  assert.equal(e.ready, true);
  assert.equal(e.t0, 28);
  assert.equal(equilibrium(make((s) => 28 + s * 0.002), { now }).ready, false); // 0,12 °C/phút
  e = equilibrium(make((s) => 28 + s * 0.0005), { now }); // 0,03 °C/phút
  assert.equal(e.ready, true);
  near(e.t0, 28 - 0.0075, 0.002);
  assert.equal(equilibrium(make((s) => 28 + s * 0.0005), { now, thresholdC: 0.02 }).ready, false); // ngưỡng chỉnh được
  // Số chỉ lật qua lại đúng một bước DS18B20 (0,0625 °C) vẫn là ổn định.
  assert.equal(equilibrium(make((s) => 28 + (Math.abs(s / 2) % 2) * 0.0625), { now }).ready, true);
  assert.equal(equilibrium(make(() => 28, 30), { now }).ready, false); // mới 30 giây
  assert.equal(equilibrium(make(() => 28), { now, since: now - 20000 }).ready, false); // vừa đổ nước
  assert.equal(equilibrium(make(() => 28).map((s, n) => ({ ...s, heater: n === 3 })), { now }).ready, false); // PTC còn bật trong cửa sổ
  assert.equal(equilibrium(make(() => 28).filter((s, n) => n < 8 || n > 20), { now }).ready, false); // mất dữ liệu
});

test('giải lặp tổng nhiệt dung hội tụ về nghiệm đúng', () => {
  near(solveTotalHeatCapacity(80000, 30, 1e-4, 40000), 80000 / (30 + 4), 0.01);
  assert.equal(solveTotalHeatCapacity(80000, 1, 1e-3, 40000), null); // mất nhiều hơn giữ lại
});

test('hiệu chuẩn bình rồi đo c nước ở lần khác: ra đúng c_b, k và c của nước', () => {
  const r = rig({ mn: 500 });
  r.svc.setCalorimeter({ mode: 'calibrate', vesselG: 300, roomC: 28 });
  r.pour(500);
  assert.deepEqual(r.missing(), ['temp', 'power', 'equilibrium']);
  r.run(20);
  assert.deepEqual(r.missing(), ['equilibrium']);
  assert.equal(r.stage(), 'waiting');
  r.run(60);
  assert.deepEqual(r.missing(), []);
  assert.equal(r.stage(), 'ready');

  r.heat(900);
  assert.equal(r.svc.runPoint().point.t0, 28);
  assert.equal(r.energy().balance.reason, 'heating');
  r.run(100);
  assert.equal(r.stage(), 'cooling');
  assert.equal(r.svc.cal.saved, null);
  r.run(210);
  assert.equal(r.stage(), 'done');
  const cal = r.svc.cal.saved;
  assert.ok(cal, 'đã lưu kết quả hiệu chuẩn');
  near(cal.Cb, 150, 30, 'C_b');
  near(cal.cb, 500, 100, 'c_b');
  near(cal.k, 0.4, 0.12, 'k');
  // Lần hiệu chuẩn không cho ra c nước; để thêm lâu nữa thì số trên thẻ vẫn trùng số đã lưu.
  r.run(120);
  let e = r.energy();
  assert.equal(e.balance.cb, cal.cb);
  assert.equal(e.balance.k, cal.k);
  assert.equal(e.balance.mode, 'calibrate');
  assert.equal(e.cFit, null);
  near(e.balance.qWaterJ + e.balance.qVesselJ + e.balance.qLossJ, e.balance.qToaJ, 1, 'cân bằng');

  // Đo c nước: lần khác, khối lượng nước khác.
  assert.equal(r.svc.setCalorimeter({ mode: 'measure' }), true);
  r.run(4);
  assert.equal(r.energy().cFit, null); // không lấy lại lần hiệu chuẩn
  r.pour(800);
  r.run(10);
  assert.deepEqual(r.missing(), ['equilibrium']);
  r.run(60);
  assert.deepEqual(r.missing(), []);
  r.heat(1200);
  e = r.energy();
  assert.equal(e.cFitProvisional, true); // đang tạm dùng k đã hiệu chuẩn
  assert.equal(e.balance.kSource, 'saved');
  r.run(310);
  e = r.energy();
  assert.equal(e.balance.done, true);
  assert.equal(e.balance.kSource, 'run');
  near(e.cFit, 4180, 80, 'c nước');
  assert.equal(e.cFitErrPct, Math.round((Math.abs(e.cFit - 4180) / 4180) * 1000) / 10);
  near(e.balance.qWaterJ + e.balance.qVesselJ + e.balance.qLossJ, e.balance.qToaJ, 1, 'cân bằng');
  // Mọi ô ra cùng một số.
  const p = r.svc.runPoint().point;
  assert.equal(p.cFit, e.cFit);
  assert.equal(p.qw, e.qwJ);
  assert.equal(p.qVesselJ, e.balance.qVesselJ);
  assert.equal(p.qLossJ, e.lossJ);
  assert.equal(p.dT, e.balance.dT); // ΔT hiện ra đúng ΔT trong công thức
  near(0.8 * p.cFit * p.dT, p.qw, 60, 'm·c·ΔT');
  // Để nguội lâu hơn: kết quả không trôi.
  r.run(400);
  assert.equal(r.energy().cFit, e.cFit);
  // Mốc giữa lúc đun cũng gần đúng (dùng k của chính lần đo).
  near(r.svc.runPoint(900).point.cFit, 4180, 150, 'c ở mốc 15 phút');
});

test('chất lỏng có c khác 4180 thì đo ra đúng c đó, không bị kéo về 4180', () => {
  const saved = { cb: 500, k: 0.4 };
  const r = rig({ mn: 600, cn: 3500 });
  Object.assign(r.svc.cal, { vesselG: 300, roomC: 28, saved: { ...saved, Cb: 150, mb: 300, mn: 500, at: 1 } });
  r.pour(600);
  r.run(70);
  r.heat(1200);
  r.run(310);
  near(r.energy().cFit, 3500, 80);
  near(r.energy().cFitErrPct, 16.3, 2);
});

test('đo c nước khi chưa có c_b: báo cần hiệu chuẩn, không tính', () => {
  const r = rig({ mn: 500 });
  r.svc.setCalorimeter({ vesselG: 300 });
  r.pour(500);
  r.run(70);
  assert.deepEqual(r.missing(), ['calibration']);
  r.heat(600);
  assert.equal(r.energy().balance.reason, 'no_calibration');
  assert.equal(r.energy().cFit, null);
});

test('hiệu chuẩn hỏng (Q tỏa đo thiếu) thì không lưu, nói rõ lý do', () => {
  // Dòng thật 5 A nhưng INA219 chỉ báo 3,2 A: Q tỏa thiếu nên C_b ra âm.
  const r = rig({ mn: 1000, P: 32 });
  r.svc.setCalorimeter({ mode: 'calibrate', vesselG: 300, roomC: 28 });
  r.pour(1000);
  r.run(70);
  const real = r.svc.ingestMqtt.bind(r.svc);
  r.svc.ingestMqtt = (d) => real(d.heater_on ? { ...d, power_w: 24, current_a: 3.2, voltage_v: 7.5 } : d);
  r.heat(1200);
  r.run(310);
  assert.equal(r.svc.cal.saved, null);
  assert.equal(r.svc.cal.failed.reason, 'cb_negative');
  assert.equal(r.svc.cal.failed.clipped, true);
});

test('T_phòng để trống thì lấy T₀; hệ số thất thoát 0 khi nước không thấy nguội', () => {
  const s = (sec, t, heater, qe) => ({ ts: 1e6 + sec * 1000, sec, t, t0: 28, heater, qe, p: heater ? 30 : 0, i: 3 });
  const list = [];
  for (let n = 0; n <= 600; n += 10) list.push(s(n, 28 + n / 50, true, n * 30));
  for (let n = 610; n <= 920; n += 10) list.push(s(n, 40, false, 18000));
  const r = evaluateRun(list, { mode: 'calibrate', waterG: 300, vesselG: 200 });
  assert.equal(r.roomC, 28);
  assert.equal(r.k, 0);
  assert.equal(r.kSource, 'none');
  near(r.vesselJK, 18000 / 12 - 1254, 0.2);
  assert.equal(calibrationProblem(r, 300), null);
  assert.equal(calibrationProblem({ ...r, dT: 2 }, 300), 'dt_small');
  assert.equal(calibrationProblem({ ...r, vesselJK: 2000 }, 300), 'cb_large');
});

test('đổi chế độ lúc PTC đang bật bị từ chối; cài đặt và hiệu chuẩn còn sau khi khởi động lại', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nlk-cal-'));
  const r = rig({ mn: 500, dir });
  r.svc.setCalorimeter({ vesselG: 310, roomC: 27.5, thresholdC: 0.1, holdSec: 90 });
  r.on = true;
  r.run(4);
  assert.equal(r.svc.setCalorimeter({ mode: 'calibrate' }), false);
  r.on = false;
  r.run(4);
  assert.equal(r.svc.setCalorimeter({ mode: 'calibrate' }), true);
  r.svc.restoreCalibration({ cb: 480, Cb: 148.8, k: 0.3, mb: 310, mn: 500, at: 5000 });
  r.svc.restoreCalibration({ cb: 1, Cb: 1, k: 0, mb: 310, mn: 500, at: 4000 }); // bản cũ hơn: bỏ qua
  const again = new DashboardService({ store: new SampleStore({ dir }), logger: quiet });
  assert.deepEqual([again.cal.mode, again.cal.vesselG, again.cal.roomC, again.cal.thresholdC, again.cal.holdSec, again.cal.saved.cb], ['calibrate', 310, 27.5, 0.1, 90, 480]);
});

test('API nhiệt lượng kế: cần PIN, kiểm tra giá trị, nạp lại hiệu chuẩn', async () => {
  const svc = new DashboardService({ store: new SampleStore(), logger: quiet }).start();
  const app = createApp({ service: svc, env: { CONTROL_PIN: '1357' }, logger: quiet });
  const srv = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const post = (p, body, pin = '1357') => fetch(`http://127.0.0.1:${srv.address().port}/api${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Control-PIN': pin }, body: JSON.stringify(body) });
  const pause = () => new Promise((r) => setTimeout(r, 1050));
  try {
    assert.equal((await post('/calorimeter', { vesselG: 300 }, 'sai')).status, 401);
    assert.equal((await post('/calorimeter', { vesselG: 5 })).status, 422);
    await pause();
    assert.equal((await post('/calorimeter', { mode: 'x' })).status, 422);
    assert.equal((await post('/calorimeter', {})).status, 400);
    await pause();
    const body = await (await post('/calorimeter', { vesselG: 300, roomC: null, mode: 'calibrate' })).json();
    assert.equal(body.calorimeter.vesselG, 300);
    assert.equal(body.calorimeter.mode, 'calibrate');
    assert.equal((await post('/calorimeter/restore', { cb: -1, k: 0, mb: 300, mn: 500, at: Date.now() })).status, 422);
    await pause();
    assert.equal((await post('/calorimeter/restore', { cb: 480, k: 0.3, mb: 300, mn: 500, at: Date.now() })).status, 200);
    assert.equal(svc.cal.saved.Cb, 144);
  } finally {
    srv.close();
  }
});
