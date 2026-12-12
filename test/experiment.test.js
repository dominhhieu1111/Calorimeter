import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeResult, evaluateExperiment } from '../server/lib/experiment.js';
import { DashboardService } from '../server/lib/service.js';
import { SampleStore } from '../server/lib/store.js';
import { validateExperiment } from '../server/lib/validate.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} phải gần ${b}`);

test('nhiệt độ cân bằng: theo phương trình cân bằng nhiệt', () => {
  // 300 g nước 60 °C + 300 g nước 20 °C → 40 °C.
  const r = computeResult({ type: 'mix', m1: 300, m2: 300, t1: 60, t2: 20, c2: 4180 }, 39.5);
  assert.equal(r.tTheory, 40);
  assert.equal(r.diff, -0.5);
  // 500 g nước 25 °C + 200 g nhôm 100 °C: (0,5·4180·25 + 0,2·880·100)/(0,5·4180 + 0,2·880)
  near(computeResult({ type: 'mix', m1: 500, m2: 200, t1: 25, t2: 100, c2: 880 }, 30).tTheory, 30.83, 0.01);
});

test('nhiệt nóng chảy riêng: tính ngược ra đúng 3,34·10⁵ J/kg', () => {
  // Tạo nhiệt độ cân bằng từ λ chuẩn rồi tính lại λ.
  const m1 = 0.5, m2 = 0.1, t1 = 35, c = 4180, L = 334000;
  const tEq = (m1 * c * t1 - m2 * L) / ((m1 + m2) * c);
  const r = computeResult({ type: 'ice', m1: 500, m2: 100, t1, t2: 0 }, tEq);
  near(r.lambda, L, 1);
  near(r.errPct, 0, 0.1);
  // Đá −10 °C phải thu thêm nhiệt để ấm lên 0 °C; dây đốt bật thì Q của nó được cộng vào.
  const tCold = (m1 * c * t1 + 5000 - m2 * L - m2 * 2100 * 10) / ((m1 + m2) * c);
  near(computeResult({ type: 'ice', m1: 500, m2: 100, t1, t2: -10 }, tCold, 5000).lambda, L, 1);
  // Đá chưa tan hết hoặc số liệu vô lý: không trả λ.
  assert.equal(computeResult({ type: 'ice', m1: 500, m2: 400, t1, t2: 0 }, 0.2).note, 'not_melted');
  assert.equal(computeResult({ type: 'ice', m1: 500, m2: 100, t1, t2: 0 }, 34.5).note, 'invalid');
});

test('tự nhận cân bằng: bỏ qua lúc chưa thả đá, chờ nhiệt độ đứng yên 1 phút', () => {
  // 40 s đầu chưa thả (30 °C), 120 s giảm đều tới 12 °C, rồi đứng yên.
  const temp = (s) => (s < 40 ? 30 : s < 160 ? 30 - ((s - 40) / 120) * 18 : 12);
  const samples = (to) => Array.from({ length: to / 2 + 1 }, (_, k) => ({ ts: k * 2000, t: temp(k * 2) + (k % 2) * 0.06, p: 0, heater: false }));
  const exp = { type: 'ice', m1: 400, m2: 80, t1: 30, t2: 0, endTs: null };
  assert.equal(evaluateExperiment(exp, samples(38)), null);
  assert.equal(evaluateExperiment(exp, samples(200)), null);
  const r = evaluateExperiment(exp, samples(240));
  assert.equal(r.auto, true);
  near(r.tEq, 12.03, 0.1);
  // Dây đốt còn bật thì chưa coi là cân bằng; người dùng vẫn chốt tay được.
  const heated = samples(240).map((s) => ({ ...s, heater: true, p: 10 }));
  assert.equal(evaluateExperiment(exp, heated), null);
  const manual = evaluateExperiment({ ...exp, endTs: 240000 }, heated);
  assert.equal(manual.auto, false);
  assert.equal(manual.qel, 2400); // 10 W × 240 s
});

test('service: cần thiết bị thật, giữ kết quả sau khi xong', () => {
  let clock = 9_000_000;
  const svc = new DashboardService({ store: new SampleStore(), simulate: 'off', now: () => clock, logger: {} }).start();
  const { exp } = validateExperiment({ action: 'start', type: 'mix', m1: 300, m2: 300, t2: 20, c2: 4180 });
  assert.equal(svc.startExperiment(exp), null); // chưa có số liệu
  const send = (t) => svc.ingestMqtt({ device_id: 'd', heater_on: false, heater_enabled: false, temperature_c: t, voltage_v: 0, current_a: 0, power_w: 0, level_pct: null, rssi: -60, error: null, safety: null });
  send(60);
  assert.equal(svc.startExperiment(exp).t1, 60);
  for (let k = 0; k < 60; k++) {
    clock += 2000;
    send(k < 10 ? 60 - k * 2 : 40);
  }
  const done = svc.experimentInfo();
  assert.equal(done.result.tEq, 40);
  assert.equal(done.result.tTheory, 40);
  clock += 60000;
  assert.equal(svc.dashboard(15).experiment.elapsedSec, done.elapsedSec); // đồng hồ dừng khi đã xong
  assert.equal(svc.finishExperiment(), null);
  svc.clearExperiment();
  assert.equal(svc.experimentInfo(), null);
});

test('validateExperiment: chặn số sai', () => {
  assert.throws(() => validateExperiment({ action: 'start', type: 'ice', m1: 20, m2: 50, t2: 0 }), /từ 50 đến 5000/);
  assert.throws(() => validateExperiment({ action: 'start', type: 'ice', m1: 300, m2: 50, t2: 5 }), /từ -30 đến 0/);
  assert.throws(() => validateExperiment({ action: 'start', type: 'mix', m1: 300, m2: 'x', t2: 5, c2: 4180 }), /phải là số/);
  assert.deepEqual(validateExperiment({ action: 'clear' }), { action: 'clear' });
});
