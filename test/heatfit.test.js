import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { heatFitSummary, lossRange, vesselFromRuns } from '../server/lib/heatfit.js';
import { specificHeat } from '../server/lib/heat.js';

// Mô phỏng vật lí một lần đun: dây đốt có nhiệt dung riêng (nóng lên trước rồi mới truyền cho nước),
// bình có nhiệt dung, thất thoát Newton ra phòng, DS18B20 làm tròn 0,0625 °C, mẫu mỗi 2 s.
function simulate({ massG, c = 4180, vesselJK = 60, ptcJK = 30, gWK = 5, lossWK = 0.3, powerW = 20, heatS = 1200, coolS = 600, tRoom = 28 }) {
  const H = (massG / 1000) * c + vesselJK;
  let tw = tRoom;
  let tp = tRoom;
  const out = [];
  const dt = 0.1;
  let qe = 0;
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let step = 0; step * dt <= heatS + coolS; step++) {
    const sec = step * dt;
    const on = sec < heatS;
    const p = on ? powerW * (1 + 0.02 * noise()) : 0;
    const flow = gWK * (tp - tw);
    qe += p * dt;
    tp += ((p - flow) / ptcJK) * dt;
    tw += ((flow - lossWK * (tw - tRoom)) / H) * dt;
    if (step % 20 === 0) {
      out.push({ ts: Math.round(sec * 1000), sec: Math.round(sec), t: Math.round(tw / 0.0625) * 0.0625, t0: tRoom, p: on ? p : 0, heater: on, qv: 0, qe });
    }
  }
  return out;
}

test('cách cũ Q/(m·ΔT) sai lớn khi có thất thoát và nhiệt dung bình', () => {
  const s = simulate({ massG: 800, lossWK: 0.6 });
  const heat = s.filter((x) => x.heater);
  const last = heat.at(-1);
  const qe = heat.reduce((acc, x, k) => (k ? acc + ((x.p + heat[k - 1].p) / 2) * ((x.ts - heat[k - 1].ts) / 1000) : 0), 0);
  const cOld = specificHeat(qe, 800, last.t - last.t0);
  assert.ok(cOld > 4180 * 1.08, `c cũ = ${cOld}`);
});

test('đoạn nguội: thất thoát = (cao nhất + thấp nhất) / 2, tách được H và k', () => {
  const fit = lossRange(simulate({ massG: 800, lossWK: 0.6 }));
  const trueH = 0.8 * 4180 + 60 + 30; // dây đốt nóng theo nước nên nhiệt dung của nó cũng tính vào
  assert.ok(Math.abs(fit.k - (fit.kLow + fit.kHigh) / 2) < 1e-9);
  assert.ok(fit.kLow <= 0.6 && fit.kHigh >= 0.5, `k từ ${fit.kLow} tới ${fit.kHigh}`);
  assert.ok(Math.abs(fit.k - 0.6) < 0.15, `k = ${fit.k}`);
  assert.ok(Math.abs(fit.H - trueH) / trueH < 0.02, `H = ${fit.H}, đúng ${trueH}`);
});

test('không tự kéo c về 4180: chất lỏng c = 3000 thì ra gần 3000', () => {
  const r = heatFitSummary(simulate({ massG: 800, c: 3000, lossWK: 0.4, vesselJK: 0, ptcJK: 10 }), { massAvgG: 800 });
  assert.equal(r.fitCoolUsed, true);
  assert.ok(Math.abs(r.cFit - 3000) < 90, `c = ${r.cFit}`);
});

test('đổ nước ra sau khi đo: bỏ đoạn tụt nhiệt đột ngột, c giữ nguyên', () => {
  const s = simulate({ massG: 500, lossWK: 0.4, coolS: 420 });
  const before = heatFitSummary(s, { massAvgG: 500 });
  const last = s.at(-1);
  const dumped = [...s, ...Array.from({ length: 120 }, (_, k) => ({ ...last, ts: last.ts + (k + 1) * 2000, sec: last.sec + (k + 1) * 2, t: Math.max(27, last.t - (k + 1) * 0.8) }))];
  const after = heatFitSummary(dumped, { massAvgG: 500 });
  assert.equal(before.fitCoolUsed, true);
  assert.ok(Math.abs(after.cFit - before.cFit) < 40, `${before.cFit} → ${after.cFit}`);
});

test('số liệu đo thật 30/12/2026 (250 g): tính được cả khi nước đã đổ đi, thất thoát hợp lí', () => {
  const data = JSON.parse(fs.readFileSync(new URL('./fixtures/lan-do-30-12-2026.json', import.meta.url), 'utf8'));
  const load = ({ t0, mau }) => mau.map(([sec, t, p, on, qe]) => ({ ts: sec * 1000, sec, t, p, heater: on === 1, qe, t0 }));
  for (const [key, cMax] of [['lan1', 5400], ['lan2', 4600]]) {
    const r = heatFitSummary(load(data[key]), { massAvgG: 250 });
    assert.equal(r.fitCoolUsed, true, key);
    assert.ok(r.lossWK > 0.03 && r.lossWK < 0.2, `${key}: k = ${r.lossWK}`);
    assert.ok(r.cFit > 4180 && r.cFit < cMax, `${key}: c = ${r.cFit}`);
  }
});

test('một lần đo: c hiệu chỉnh sát 4180 hơn nhiều so với cách cũ', () => {
  const s = simulate({ massG: 800, lossWK: 0.6 });
  const r = heatFitSummary(s, { massAvgG: 800 });
  assert.ok(Math.abs(r.cFitErrPct) < 5, `sai số ${r.cFitErrPct} %`);
});

test('hai khối lượng khác nhau: suy ra nhiệt dung bình, c sai số dưới 1,5 %', () => {
  const runs = [500, 900].map((m) => {
    return { m, H: lossRange(simulate({ massG: m, lossWK: 0.4 })).H };
  });
  const v = vesselFromRuns(runs);
  assert.ok(v && Math.abs(v.vesselJK - 90) < 25, `C_b = ${v?.vesselJK}`);
  const r = heatFitSummary(simulate({ massG: 700, lossWK: 0.4 }), { massAvgG: 700, runs });
  assert.ok(Math.abs(r.cFitErrPct) < 1.5, `sai số ${r.cFitErrPct} %`);
});

test('chưa đủ dữ liệu (mới bật 2 phút) thì chưa tính', () => {
  const s = simulate({ massG: 800, heatS: 120, coolS: 0 });
  const r = heatFitSummary(s, { massAvgG: 800 });
  assert.equal(r.cFit, null);
  assert.equal(r.fitReason, 'no_data');
});

test('các lần đo cùng khối lượng thì không tách được nhiệt dung bình', () => {
  assert.equal(vesselFromRuns([{ m: 500, H: 2200 }, { m: 520, H: 2280 }]), null);
});

test('máy chủ: hai lần đun với khối lượng khác nhau → lưu H từng lần, lần sau trừ được nhiệt dung bình', async () => {
  const { DashboardService } = await import('../server/lib/service.js');
  const { SampleStore } = await import('../server/lib/store.js');
  let clock = 1_000_000;
  const svc = new DashboardService({ store: new SampleStore(), now: () => clock, logger: { info() {}, warn() {}, error() {} } }).start();
  const feed = (massG) => {
    svc.setWaterMass(massG);
    const base = clock;
    for (const s of simulate({ massG, lossWK: 0.4 })) {
      clock = base + s.ts;
      svc.ingestMqtt({ device_id: 'esp', temperature_c: s.t, power_w: s.p, voltage_v: 12, current_a: s.p / 12, heater_on: s.heater });
    }
    clock += 2000;
  };
  feed(500);
  feed(900); // đổi khối lượng → lưu lần 500 g; bật lại → lần mới
  svc.setWaterMass(700); // lưu lần 900 g
  assert.equal(svc.runFits.length, 2);
  const v = vesselFromRuns(svc.runFits); // lần đo hiện tại không tự góp vào C_b của chính nó
  assert.ok(v && v.vesselJK > 40 && v.vesselJK < 140, `C_b = ${v?.vesselJK}`);
  assert.ok(Math.abs(v.cTwoMass - 4180) / 4180 < 0.03, `c = ${v.cTwoMass}`);
});

test('đun lại nước đã ấm (nóng hơn phòng 12 °C): thất thoát tính thiếu một phần, H lệch dưới 10 %', () => {
  // Nước bắt đầu ở 40 °C trong phòng 28 °C, mà máy coi phòng ≈ T₀.
  const fit = lossRange(simulateWarm({ massG: 800, lossWK: 0.8, tRoom: 28, tStart: 40 }));
  const trueH = 0.8 * 4180 + 90;
  assert.ok(Math.abs(fit.H - trueH) / trueH < 0.1, `H = ${fit.H}, đúng ${trueH}`);
});

function simulateWarm({ massG, lossWK, tRoom, tStart, c = 4180, vesselJK = 60, ptcJK = 30, gWK = 5, powerW = 20, heatS = 1200, coolS = 600 }) {
  const H = (massG / 1000) * c + vesselJK;
  let tw = tStart;
  let tp = tStart;
  const out = [];
  const dt = 0.1;
  let qe = 0;
  for (let step = 0; step * dt <= heatS + coolS; step++) {
    const sec = step * dt;
    const on = sec < heatS;
    const p = on ? powerW : 0;
    const flow = gWK * (tp - tw);
    qe += p * dt;
    tp += ((p - flow) / ptcJK) * dt;
    tw += ((flow - lossWK * (tw - tRoom)) / H) * dt;
    if (step % 20 === 0) out.push({ ts: Math.round(sec * 1000), sec: Math.round(sec), t: Math.round(tw / 0.0625) * 0.0625, t0: tStart, p, heater: on, qv: 0, qe });
  }
  return out;
}

test('chỉ có đoạn đun (chưa nguội): c hiệu chỉnh không âm và không nhảy, chưa có k', () => {
  const s = simulate({ massG: 500, lossWK: 0.5, coolS: 0 });
  const r = heatFitSummary(s, { massAvgG: 500 });
  const heat = s.filter((x) => x.heater);
  const last = heat.at(-1);
  const qe = heat.reduce((acc, x, k) => (k ? acc + ((x.p + heat[k - 1].p) / 2) * ((x.ts - heat[k - 1].ts) / 1000) : 0), 0);
  const raw = specificHeat(qe, 500, last.t - last.t0);
  assert.ok(r.cFitErrPct > 0, `sai số ${r.cFitErrPct} % phải dương (còn thất thoát), không âm`);
  assert.ok(r.cFitErrPct < 30 && raw > 4180, `c hiệu chỉnh ${r.cFit}, c thô ${raw}`);
  assert.equal(r.lossWK, null);
});

test('nhiệt độ lúc đầu vọt nhanh rồi chậm lại (nước nóng không đều): không ra k lớn vô lý, c không âm', () => {
  // Đầu dò nằm trong dòng nước nóng: 5 phút đầu đọc cao hơn trung bình tới 2 °C, sau đó khớp dần.
  const s = simulate({ massG: 500, lossWK: 0.3, coolS: 0 }).map((x) => ({ ...x, t: x.t + 2 * Math.exp(-((x.sec - 200) ** 2) / (2 * 150 ** 2)) }));
  const r = heatFitSummary(s, { massAvgG: 500 });
  assert.ok(r.cFit === null || r.cFitErrPct > -10, `sai số ${r.cFitErrPct} %`);
});

test('c hiện sớm: khoảng 3–4 phút sau khi bật đã có c, đang đun thì luôn ghi tạm tính', () => {
  const full = simulate({ massG: 500, lossWK: 0.4, coolS: 0 });
  const at = (sec) => heatFitSummary(full.filter((x) => x.sec <= sec), { massAvgG: 500 });
  const early = at(240);
  assert.ok(isFinite(early.cFit), `4 phút: ${JSON.stringify(early)}`);
  assert.equal(early.fitProvisional, true);
  assert.ok(Math.abs(early.cFitErrPct) < 15, `4 phút sai số ${early.cFitErrPct} %`);
  assert.equal(at(1200).fitProvisional, true);
});

test('tắt PTC: c vẫn hiện liên tục (giữ theo đoạn đun, có thời gian chờ), sau đó dùng đoạn nguội', () => {
  const s = simulate({ massG: 800, lossWK: 0.5, heatS: 1200, coolS: 900 });
  const at = (sec) => heatFitSummary(s.filter((x) => x.sec <= sec), { massAvgG: 800 });
  const before = at(1200);
  const justOff = at(1260);
  assert.ok(isFinite(justOff.cFit), 'vừa tắt vẫn có c');
  assert.equal(justOff.cFit, before.cFit);
  assert.ok(justOff.coolWaitSec > 90 && justOff.coolWaitSec < 150, `chờ ${justOff.coolWaitSec} s`);
  const later = at(1800);
  assert.equal(later.coolWaitSec, null);
  assert.equal(later.fitCoolUsed, true);
  assert.ok(Math.abs(later.cFitErrPct) < Math.abs(before.cFitErrPct), `${later.cFitErrPct} % so với ${before.cFitErrPct} %`);
});

test('nước nguội không đều (đầu dò nằm trong lớp nước nóng): c không mất, không nhảy âm', () => {
  // Đầu dò nằm trong lớp nước nóng lúc đun (đọc cao hơn 2 °C), tắt PTC thì lớp nóng tan dần.
  const s = simulate({ massG: 1000, lossWK: 0.5, heatS: 1500, coolS: 900, powerW: 36 }).map((x) => ({
    ...x, t: x.t + (x.heater ? 2 * Math.min(1, x.sec / 300) : 2 * Math.exp(-(x.sec - 1500) / 150)),
  }));
  for (const sec of [1700, 1900, 2100, 2400]) {
    const r = heatFitSummary(s.filter((x) => x.sec <= sec), { massAvgG: 1000 });
    assert.ok(isFinite(r.cFit), `${sec} s: ${JSON.stringify(r)}`);
    assert.ok(r.cFitErrPct > -10, `${sec} s: sai số ${r.cFitErrPct} %`);
  }
});

test('đang đun mà nhiệt độ lúc đứng yên lúc nhảy vọt (nước trộn từng đợt): c không bị kéo xuống âm', () => {
  // Đầu dò đọc trễ: giữ nguyên 80 s rồi nhảy tới nhiệt độ thật.
  const real = simulate({ massG: 700, lossWK: 0.15, powerW: 33, heatS: 2400, coolS: 0 });
  let held = real[0].t;
  const s = real.map((x) => {
    if (x.sec % 80 === 0) held = x.t;
    return { ...x, t: held };
  });
  for (const sec of [800, 1600, 2400]) {
    const r = heatFitSummary(s.filter((x) => x.sec <= sec), { massAvgG: 700 });
    assert.ok(r.cFitErrPct > 0 && r.cFitErrPct < 15, `${sec} s: sai số ${r.cFitErrPct} %`);
  }
});
