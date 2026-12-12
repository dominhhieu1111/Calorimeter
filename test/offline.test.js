import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SampleStore } from '../server/lib/store.js';
import { DashboardService } from '../server/lib/service.js';

const quiet = { info() {}, warn() {}, error() {} };

test('mặc định không mô phỏng: chưa có ESP32 thì không có số liệu', () => {
  const svc = new DashboardService({ store: new SampleStore(), logger: quiet }).start();
  const d = svc.dashboard(15);
  assert.equal(d.device.mode, 'waiting');
  assert.equal(d.meta.simulation, false);
  assert.equal(d.live, null);
  assert.equal(d.device.online, false);
  assert.equal(svc.store.size, 0);
});

test('SIMULATE=auto (giá trị cũ trên Render) cũng không mô phỏng', () => {
  const svc = new DashboardService({ store: new SampleStore(), simulate: 'auto', logger: quiet }).start();
  assert.equal(svc.mode, 'waiting');
  assert.equal(svc.live(), null);
});

test('ESP32 mất kết nối thì ẩn số liệu tức thời và mực nước, có lại thì hiện', () => {
  let clock = 1_000_000;
  const svc = new DashboardService({ store: new SampleStore(), now: () => clock, logger: quiet }).start();
  svc.ingest({ deviceId: 'esp', t: 30.5, u: 12, i: 1, p: 12, v: 500, h: 8, d: 20, pct: 33 });
  assert.equal(svc.live().t, 30.5);
  assert.equal(svc.device().online, true);
  assert.equal(svc.insights().level.available, true);

  clock += 31_000; // quá 30 s không có mẫu
  assert.equal(svc.live(), null);
  assert.equal(svc.device().online, false);
  assert.equal(svc.insights().level.available, false);

  svc.ingest({ deviceId: 'esp', t: 31, u: 12, i: 1, p: 12 });
  assert.equal(svc.live().t, 31);

  svc.setDeviceStatus({ deviceId: 'esp', online: false }); // LWT offline từ broker
  assert.equal(svc.live(), null);
});
