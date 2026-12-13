import assert from 'node:assert/strict';
import { test } from 'node:test';
import { energySummary } from '../server/lib/energy.js';
import { calibrateK, EVAP_K_DEFAULT, evapRate, latentHeat, pSat } from '../server/lib/evaporation.js';
import { mqttToSample, nextRun } from '../server/lib/run.js';
import { DashboardService } from '../server/lib/service.js';
import { SampleStore } from '../server/lib/store.js';

const quiet = { info() {}, warn() {}, error() {} };

test('áp suất hơi bão hoà và nhiệt hoá hơi đúng giá trị tra bảng', () => {
  assert.ok(Math.abs(pSat(60) - 19940) / 19940 < 0.02); // ≈ 19,9 kPa
  assert.ok(Math.abs(pSat(30) - 4246) / 4246 < 0.02); // ≈ 4,2 kPa
  assert.ok(Math.abs(latentHeat(60) - 2.358e6) / 2.358e6 < 0.01);
});

test('nước càng nóng bay hơi càng nhanh', () => {
  const area = 84.6;
  const r40 = evapRate(40, 30, area);
  const r60 = evapRate(60, 30, area);
  assert.ok(r60 > r40 * 2);
  assert.ok(evapRate(30, 30, area) < r40 / 2); // không khí 60 % ẩm: nước nguội vẫn bay hơi chút ít
  // 1 giờ ở 60 °C: vài gam (bình đậy nắp), không phải hàng chục gam
  const gPerHour = r60 * 3600 * 1000;
  assert.ok(gPerHour > 1 && gPerHour < 20, `${gPerHour} g/h`);
});

test('lần đo cộng dồn nước bay hơi; c đo dùng khối lượng trung bình và trừ nhiệt bay hơi', () => {
  const opts = { areaCm2: 84.6, k: EVAP_K_DEFAULT };
  let now = 0;
  let run = nextRun(null, { temperature_c: 30, power_w: 20, heater_on: true }, now, opts);
  for (let s = 2; s <= 1800; s += 2) {
    now = s * 1000;
    run = nextRun(run, { temperature_c: 30 + (s / 1800) * 30, power_w: 20, heater_on: true }, now, opts);
  }
  assert.ok(run.evapKg > 0.0005 && run.evapKg < 0.01, `bay hơi ${run.evapKg * 1000} g`);
  const sample = mqttToSample({ temperature_c: 60, power_w: 20 }, { capMl: 1500, areaCm2: 84.6 }, run, now, 450);
  const ev = sample.ev;
  const naive = Math.round(run.qe / ((450 / 1000) * 30));
  const corrected = Math.round((run.qe - run.qEvap) / (((450 - ev / 2) / 1000) * 30));
  assert.equal(sample.cw, corrected);
  assert.ok(sample.cw < naive); // trừ nhiệt bay hơi thì c đo nhỏ hơn
});

test('nhập khối lượng sau khi đun: dùng lượng bay hơi cân được', () => {
  const last = { ts: 1, t: 60, t0: 30, qe: 60000, ev: 2, qv: 4700, sec: 1800 };
  const est = energySummary([last], { now: 2, massG: 450 });
  assert.equal(est.evapSource, 'estimate');
  assert.equal(est.evapG, 2);
  const meas = energySummary([last], { now: 2, massG: 450, endG: 446 });
  assert.equal(meas.evapSource, 'measured');
  assert.equal(meas.evapG, 4);
  assert.equal(meas.qEvapJ, 9400); // nhiệt bay hơi theo tỉ lệ 4 g / 2 g
  assert.equal(meas.massAvgG, 448);
  assert.equal(meas.specificHeat, Math.round((60000 - 9400) / (0.448 * 30)));
});

test('cân sau khi đun thì tự chỉnh hệ số bay hơi K cho lần sau', () => {
  assert.equal(calibrateK(EVAP_K_DEFAULT, 2, 4), EVAP_K_DEFAULT * 2);
  assert.equal(calibrateK(EVAP_K_DEFAULT, 0.1, 4), EVAP_K_DEFAULT); // ước tính quá nhỏ: không chỉnh
  const svc = new DashboardService({ store: new SampleStore(), logger: quiet }).start();
  assert.equal(svc.setEndMass(440), null); // chưa có khối lượng trước khi đun
  svc.setWaterMass(450);
  svc.ingest({ deviceId: 'esp', t: 60, t0: 30, qe: 60000, ev: 2, qv: 4700, sec: 1800 });
  assert.equal(svc.setEndMass(460), null); // sau lớn hơn trước
  const w = svc.setEndMass(446);
  assert.equal(w.endG, 446);
  assert.equal(w.evapCalibrated, true);
  assert.equal(svc.water.evapK, EVAP_K_DEFAULT * 2);
  assert.equal(svc.insights().energy.evapSource, 'measured');
});
