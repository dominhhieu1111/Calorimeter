// Điều phối: kho mẫu, mô phỏng, hồi quy, bất thường, năng lượng.
import fs from 'node:fs';
import path from 'node:path';
import { AnomalyTracker, evaluateRules } from './anomaly.js';
import { energySummary } from './energy.js';
import { calibrateK, EVAP_K_DEFAULT, latentHeat } from './evaporation.js';
import { evaluateExperiment, recentTemperature } from './experiment.js';
import { calibrationProblem, COOL_SEC, EQ_DEFAULTS, equilibrium, evaluateRun } from './calorimetry.js';
import { specificHeat } from './heat.js';
import { levelSummary } from './level.js';
import { forecastTemperature } from './regression.js';
import { mqttToSample, NEW_RUN_OFF_MS, nextRun, startsNewRun } from './run.js';
import { Simulator } from './simulator.js';
import { isNum, mean, round } from './stats.js';

const DEFAULT_VESSEL = { capMl: 1500, areaCm2: 63.62, dEmptyCm: 30 };
const ONLINE_SEC = 30;
const CONTROL_FRESH_SEC = 10; // chỉ cho gửi lệnh khi mẫu cuối mới hơn 10 s
const SERIES_FIELDS = ['t', 'p', 'u', 'i', 'v', 'h', 'd', 'cw'];

export class DashboardService {
  constructor({ store, simulate = 'off', now = () => Date.now(), rand = Math.random, logger = console }) {
    this.store = store;
    this.simulateMode = simulate; // chỉ 'on' mới chạy mô phỏng; 'off' / 'auto' (giá trị cũ): không
    this.now = now;
    this.rand = rand;
    this.logger = logger;
    this.tracker = new AnomalyTracker();
    this.simulator = null;
    this.mode = 'waiting'; // 'live' | 'simulation' | 'waiting'
    this.deviceId = null;
    this.vessel = { ...DEFAULT_VESSEL };
    this.startedAt = now();
    // MQTT: lần đo hiện tại, trạng thái broker/thiết bị, kết quả lệnh gần nhất.
    this.run = null;
    this.forceNewRun = false; // người dùng bấm "Lần đo mới": bản tin kế tiếp bắt đầu lần đo mới
    this.newRunOnHeat = false; // đã đổi lượng nước lúc PTC tắt: lần bật PTC tới là lần đo mới
    this.mqtt = { enabled: false, connected: false, deviceOnline: null, fw: null, statusAt: null };
    this.lastAck = null;
    this.wifi = null; // danh sách Wi-Fi thiết bị đã biết (binh_nuoc/wifi)
    // Khối lượng nước nhập tay (g), lưu cạnh file số liệu để còn sau khi khởi động lại.
    // manualG: khối lượng trước khi đun; endG: cân lại sau khi đun; evapK: hệ số bay hơi (tự chỉnh sau mỗi lần cân).
    this.water = { manualG: null, endG: null, evapK: EVAP_K_DEFAULT, evapCalibrated: false };
    // Nhiệt lượng kế (lib/calorimetry.js). mode: 'measure' đo c nước | 'calibrate' hiệu chuẩn bình; vesselG: khối lượng bình (g);
    // roomC: nhiệt độ phòng nhập tay (null: lấy T₀); saved: kết quả hiệu chuẩn { cb, Cb, k, mb, mn, at }; failed: lần hiệu chuẩn hỏng.
    this.cal = { mode: 'measure', vesselG: null, roomC: null, ...EQ_DEFAULTS, saved: null, failed: null };
    this.waitSince = 0; // mốc bắt đầu chờ cân bằng nhiệt (vừa đổ nước, vừa đổi chế độ)
    this.calDone = null; // lần hiệu chuẩn đã xử lý xong
    this.balanceCache = null;
    this.experiment = null; // thí nghiệm cân bằng nhiệt / nước đá đang làm hoặc vừa xong (lib/experiment.js)
    this.settingsFile = store?.file ? path.join(path.dirname(store.file), 'settings.json') : null;
    this.loadSettings();
  }

  loadSettings() {
    if (!this.settingsFile) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      if (isNum(saved.waterG)) this.water.manualG = saved.waterG;
      if (isNum(saved.evapK) && saved.evapK > 0) this.water.evapK = saved.evapK;
      this.water.evapCalibrated = Boolean(saved.evapCalibrated);
      const c = saved.calorimeter;
      if (c) {
        for (const k of ['vesselG', 'roomC', 'thresholdC', 'holdSec']) if (isNum(c[k])) this.cal[k] = c[k];
        if (c.mode === 'calibrate') this.cal.mode = c.mode;
        if (isNum(c.saved?.cb) && isNum(c.saved?.at)) this.cal.saved = c.saved;
      }
      if (saved.experiment && isNum(saved.experiment.startTs) && isNum(saved.experiment.t1)) this.experiment = saved.experiment;
    } catch {
      // Chưa có file hoặc file hỏng: dùng HC-SR04.
    }
  }

  saveSettings() {
    if (!this.settingsFile) return;
    try {
      fs.writeFileSync(this.settingsFile, JSON.stringify({
        waterG: this.water.manualG, evapK: this.water.evapK, evapCalibrated: this.water.evapCalibrated, experiment: this.experiment,
        calorimeter: this.cal,
      }));
    } catch (err) {
      this.logger.warn?.(`[settings] Không lưu được cài đặt: ${err.message}`);
    }
  }

  // Bắt đầu thí nghiệm: chốt T1 là nhiệt độ nước lúc này. Trả null khi chưa có nhiệt độ từ thiết bị thật.
  startExperiment(input) {
    const now = this.now();
    const t1 = this.mode === 'live' ? recentTemperature(this.store.range(now - 60000, now), now) : null;
    if (t1 === null) return null;
    this.experiment = { ...input, t1: round(t1, 2), startTs: now, endTs: null, result: null };
    this.saveSettings();
    return this.experimentInfo();
  }

  // Chốt ngay bằng nhiệt độ hiện tại, không chờ máy tự nhận cân bằng. Trả null khi không có gì để chốt.
  finishExperiment() {
    const exp = this.experiment;
    if (!exp || exp.result) return null;
    const endTs = this.now();
    const result = evaluateExperiment({ ...exp, endTs }, this.store.range(exp.startTs, endTs));
    if (!result) return null;
    this.setExperimentResult(result);
    return this.experimentInfo();
  }

  clearExperiment() {
    this.experiment = null;
    this.saveSettings();
  }

  setExperimentResult(result) {
    this.experiment.result = result;
    this.experiment.endTs = result.endTs;
    this.saveSettings();
  }

  experimentInfo() {
    const exp = this.experiment;
    if (!exp) return null;
    if (!exp.result) {
      // Giữ kết quả ngay khi có: mẫu cũ hơn 24 giờ sẽ bị xoá khỏi kho.
      const result = evaluateExperiment(exp, this.store.range(exp.startTs));
      if (result) this.setExperimentResult(result);
    }
    return { ...this.experiment, elapsedSec: Math.round(((exp.endTs ?? this.now()) - exp.startTs) / 1000) };
  }

  // g = null: bỏ số nhập tay, quay lại dùng thể tích HC-SR04.
  setWaterMass(g) {
    if (g !== this.water.manualG) {
      // Đổi lượng nước lúc PTC đang tắt (đã thay nước): lần bật PTC tới là lần đo mới.
      // Đang đun mà sửa số (nhập nhầm) thì vẫn là lần đo này.
      if (this.run && !this.run.heater) this.newRunOnHeat = true;
      if (!this.run?.heater) this.waitSince = this.now(); // vừa đổ nước: chờ cân bằng nhiệt lại từ đầu
    }
    this.water.manualG = isNum(g) ? g : null;
    this.saveSettings();
    this.logger.info?.(`[water] ${isNum(g) ? `Khối lượng nước nhập tay: ${g} g` : 'Dùng thể tích HC-SR04'}`);
    return this.waterInfo();
  }

  waterInfo() {
    const v = this.store.latest()?.v;
    return {
      manualG: this.water.manualG,
      sensorMl: isNum(v) ? round(v, 0) : null,
      endG: this.water.endG,
      evapCalibrated: this.water.evapCalibrated,
    };
  }

  // Khối lượng nước cân lại sau khi đun (g). Lượng hao hụt = trước − sau là nước bay hơi thật:
  // dùng ngay cho c đo của lần đo này, và chỉnh hệ số bay hơi K cho các lần đo sau.
  // Trả null khi chưa có khối lượng trước khi đun hoặc số sau lớn hơn số trước.
  setEndMass(g) {
    if (g === null) {
      this.water.endG = null;
      return this.waterInfo();
    }
    const m0 = this.water.manualG;
    if (!isNum(m0) || g > m0) return null;
    const est = this.store.latest()?.ev;
    const k = calibrateK(this.water.evapK, est, m0 - g);
    if (k !== this.water.evapK) {
      this.water.evapK = k;
      this.water.evapCalibrated = true;
    }
    this.water.endG = g;
    this.saveSettings();
    this.logger.info?.(`[water] Sau khi đun: ${g} g (hao hụt ${m0 - g} g, ước tính ${isNum(est) ? round(est, 1) : '--'} g), K = ${k.toExponential(3)}`);
    return this.waterInfo();
  }

  // Khối lượng nước dùng để tính (g): chỉ lấy số cân trước rồi nhập tay. HC-SR04 chỉ đo chiều cao mực nước.
  massFor() {
    return isNum(this.water.manualG) ? this.water.manualG : null;
  }

  // Chỉ số còn thiếu để tính c đo = Q tỏa / (m·ΔT). Còn thiếu thì không cho bật PTC:
  // mass = khối lượng nước nhập tay, vessel = khối lượng bình, temp = nhiệt độ (DS18B20), power = U và I (INA219),
  // calibration = chưa hiệu chuẩn bình, equilibrium = nước chưa cân bằng nhiệt với bình.
  missingInputs() {
    const last = this.store.latest();
    const missing = [];
    if (!isNum(this.water.manualG)) missing.push('mass');
    if (!isNum(this.cal.vesselG)) missing.push('vessel');
    if (!isNum(last?.t)) missing.push('temp');
    if (!isNum(last?.u) || !isNum(last?.i)) missing.push('power');
    if (this.cal.mode === 'measure' && !this.cal.saved) missing.push('calibration');
    if (this.nextHeatIsNewRun() && !this.equilibriumInfo().ready) missing.push('equilibrium');
    return missing;
  }

  // Bản tin binh_nuoc/data đã được làm sạch (xem lib/mqtt.js).
  ingestMqtt(data) {
    const now = this.now();
    const prevStart = this.run?.startTs;
    const eq = data.heater_on && !this.run?.heater ? this.equilibriumInfo(now) : null;
    const opts = {
      areaCm2: this.vessel.areaCm2, k: this.water.evapK, forceNew: this.forceNewRun, newOnHeat: this.newRunOnHeat || Boolean(this.run?.waiting),
      mode: this.cal.mode, t0: eq?.ready ? eq.t0 : null,
    };
    const fresh = startsNewRun(this.run, data, now, opts);
    this.run = nextRun(this.run, data, now, opts);
    if (fresh) {
      this.forceNewRun = false;
      this.newRunOnHeat = false;
    }
    if (prevStart !== undefined && this.run.startTs !== prevStart) this.water.endG = null; // lần đo mới: bỏ số cân của lần trước
    const stored = this.ingest(mqttToSample(data, this.vessel, this.run, now, this.water.manualG));
    this.finishCalibration(now);
    this.mqtt.deviceOnline = true;
    if (data.ack) this.lastAck = { ...data.ack, ts: now };
    return stored;
  }

  setWifi(wifi) {
    this.wifi = wifi;
  }

  setBroker(connected) {
    this.mqtt.enabled = true;
    this.mqtt.connected = connected;
  }

  setDeviceStatus(status) {
    this.mqtt.deviceOnline = status.online;
    this.mqtt.statusAt = status.at;
    if (status.fw) this.mqtt.fw = status.fw;
    if (status.deviceId && this.mode === 'live') this.deviceId = status.deviceId;
    this.logger.info?.(`[device] ${status.deviceId ?? 'thiết bị'} ${status.online ? 'ONLINE' : 'OFFLINE'}`);
  }

  // Có gửi lệnh được không: phải là thiết bị thật qua MQTT, đang online, số liệu còn mới.
  controlReady() {
    if (!this.mqtt.enabled) return { ready: false, reason: 'mqtt_disabled' };
    if (!this.mqtt.connected) return { ready: false, reason: 'broker_offline' };
    const last = this.store.latest();
    const fresh = this.mode === 'live' && last?.via === 'mqtt' && (this.now() - last.ts) / 1000 <= CONTROL_FRESH_SEC;
    if (!fresh || this.mqtt.deviceOnline === false) return { ready: false, reason: 'device_offline' };
    return { ready: true, reason: null };
  }

  start() {
    const hasDevice = this.store.samples.some((s) => s.src === 'device');
    if (hasDevice) {
      this.mode = 'live';
      const last = this.store.latest();
      this.deviceId = last?.deviceId ?? null;
      this.updateVessel(last);
      this.rebuildAnomalies();
    } else if (this.simulateMode === 'on') {
      this.startSimulation();
    }
    return this;
  }

  startSimulation() {
    const now = this.now();
    this.simulator = new Simulator({}, this.rand);
    this.vessel = { ...this.simulator.vessel };
    const seeded = this.simulator.seed(now, 6);
    this.store.addMany(seeded, { persist: false });
    this.mode = 'simulation';
    this.rebuildAnomalies();
    this.logger.info?.(`[sim] Bật mô phỏng, đã tạo ${seeded.length} mẫu (6 giờ).`);
  }

  // Chạy luật bất thường lại trên lịch sử, mỗi phút một lần, để có nhật ký sự kiện.
  rebuildAnomalies() {
    this.tracker.reset();
    const samples = this.store.samples;
    if (samples.length === 0) return;
    const end = samples[samples.length - 1].ts;
    const from = Math.max(samples[0].ts, end - 6 * 3600 * 1000);
    for (let t = from + 5 * 60000; t <= end; t += 60000) {
      const win = this.store.range(t - 6 * 60000, t);
      this.tracker.update(evaluateRules(win, { now: t, mode: 'replay' }), t);
    }
  }

  // Gọi mỗi 5 giây.
  tick() {
    const now = this.now();
    if (this.mode === 'simulation' && this.simulator) {
      this.store.add(this.simulator.step(now), { persist: false });
    }
    this.store.prune(now);
    this.evaluate(now);
    this.experimentInfo(); // không ai mở web vẫn tự nhận lúc cân bằng nhiệt
  }

  evaluate(now = this.now()) {
    const win = this.store.range(now - 6 * 60000, now);
    const mode = this.mode === 'live' ? 'live' : 'sim';
    return this.tracker.update(evaluateRules(win.length ? win : this.tailSamples(1), { now, mode }), now);
  }

  tailSamples(count) {
    return this.store.samples.slice(-count);
  }

  ingest(sample) {
    const now = this.now();
    if (this.mode !== 'live') {
      // Mẫu thật đầu tiên: tắt mô phỏng và xoá sạch dữ liệu giả.
      this.simulator = null;
      this.store.clear((s) => s.src === 'sim');
      this.tracker.reset();
      this.mode = 'live';
      this.logger.info?.('[ingest] Nhận mẫu thật đầu tiên: đã tắt mô phỏng và xoá dữ liệu giả.');
    }
    const stored = { ts: now, src: 'device', ...sample };
    if (!isNum(stored.pct) && isNum(stored.v)) stored.pct = round((stored.v / (stored.cap ?? this.vessel.capMl)) * 100, 1);
    if (!isNum(stored.cw)) {
      stored.cw = specificHeat(stored.qe, this.massFor(stored), isNum(stored.t) && isNum(stored.t0) ? stored.t - stored.t0 : null);
    }
    this.store.add(stored);
    this.deviceId = sample.deviceId ?? this.deviceId;
    this.updateVessel(stored);
    this.evaluate(now);
    return stored;
  }

  updateVessel(sample) {
    if (!sample) return;
    if (isNum(sample.cap)) this.vessel.capMl = sample.cap;
    if (isNum(sample.area)) this.vessel.areaCm2 = sample.area;
    if (isNum(sample.dEmpty)) this.vessel.dEmptyCm = sample.dEmpty;
  }

  // ESP32 đang gửi số liệu (mẫu cuối trong ONLINE_SEC, broker chưa báo offline). Mô phỏng (SIMULATE=on) luôn coi là online.
  deviceOnline() {
    if (this.mode === 'simulation') return true;
    const last = this.store.latest();
    return last !== null && (this.now() - last.ts) / 1000 <= ONLINE_SEC && this.mqtt.deviceOnline !== false;
  }

  // Số liệu tức thời: chỉ có khi ESP32 đang kết nối; mất kết nối thì null (web không hiện số cũ).
  live() {
    const last = this.store.latest();
    if (!last || !this.deviceOnline()) return null;
    const { src, ts, ...fields } = last;
    return { ts, source: src === 'sim' ? 'simulation' : 'device', ageSec: round((this.now() - ts) / 1000, 1), ...pickLive(fields) };
  }

  device() {
    const last = this.store.latest();
    const ageSec = last ? (this.now() - last.ts) / 1000 : null;
    return {
      mode: this.mode,
      online: this.deviceOnline(),
      deviceId: this.mode === 'simulation' ? 'simulator' : this.deviceId,
      lastSeen: last?.ts ?? null,
      ageSec: ageSec === null ? null : round(ageSec, 1),
      sampleCount: this.store.size,
      rssi: last?.rssi ?? null,
      firmwareSlope: last?.slope ?? null,
      transport: this.mode === 'simulation' ? 'simulation' : last?.via === 'mqtt' ? 'mqtt' : last ? 'http' : null,
      broker: this.mqtt.enabled ? { connected: this.mqtt.connected } : null,
      fw: this.mqtt.fw,
      uptimeSec: last?.uptime ?? null,
      vessel: { ...this.vessel },
      wifi: this.wifi,
    };
  }

  // Mẫu của lần đo hiện tại (từ lúc PTC bật lần gần nhất).
  currentRunSamples() {
    const last = this.store.latest();
    if (!last || !isNum(last.sec)) return { startTs: null, samples: [] };
    const startTs = isNum(last.runStart) ? last.runStart : last.ts - last.sec * 1000;
    const samples = this.store.range(startTs - 1500, last.ts)
      .filter((s) => isNum(s.sec) && s.sec <= last.sec && (!isNum(s.runStart) || s.runStart === startTs));
    return { startTs, samples };
  }

  // Cân bằng năng lượng của lần đo hiện tại (lib/calorimetry.js): dùng chung cho thẻ năng lượng, ô mốc thời gian và bảng.
  runBalance(samples, kHint = null) {
    const { vesselG, roomC, saved } = this.cal;
    return evaluateRun(samples, { mode: samples.at(-1)?.mode ?? 'measure', waterG: this.water.manualG, vesselG, roomC, saved, kHint });
  }

  energyWithBalance(samples, now) {
    const energy = energySummary(samples, { now, massG: this.water.manualG, endG: this.water.endG });
    const last = this.store.latest();
    const { vesselG, roomC, saved } = this.cal;
    const key = [last?.ts, last?.runStart, this.water.manualG, vesselG, roomC, saved?.at].join('|');
    if (this.balanceCache?.key !== key) this.balanceCache = { key, value: this.runBalance(this.currentRunSamples().samples) };
    const b = this.balanceCache.value;
    return {
      ...energy, balance: b, qwJ: b.qWaterJ, lossJ: b.qLossJ, lossWK: b.k, vesselJK: b.vesselJK, vesselG,
      cFit: b.cWater, cFitErrPct: b.errPct, cFitProvisional: b.provisional,
    };
  }

  // Lần bật PTC tới có phải là lần đo mới không (khi đó phải chờ cân bằng nhiệt trước).
  nextHeatIsNewRun(now = this.now()) {
    const run = this.run;
    if (!run) return true;
    if (run.heater) return false;
    return this.newRunOnHeat || this.forceNewRun || run.waiting || (isNum(run.offTs) && now - run.offTs > NEW_RUN_OFF_MS);
  }

  equilibriumInfo(now = this.now()) {
    const { thresholdC, holdSec } = this.cal;
    const since = Math.max(this.waitSince, this.run && !this.run.waiting && isNum(this.run.offTs) ? this.run.offTs : 0);
    return equilibrium(this.store.range(now - holdSec * 1000, now), { now, since, thresholdC, holdSec });
  }

  // Đang ở bước nào: waiting (chờ cân bằng) → ready → heating → cooling (5 phút) → done.
  calorimeterInfo() {
    const now = this.now();
    const run = this.run;
    const eq = this.equilibriumInfo(now);
    let stage = eq.ready ? 'ready' : 'waiting';
    let coolLeftSec = null;
    if (run?.heater) stage = 'heating';
    else if (!this.nextHeatIsNewRun(now) || (this.calDone && run && this.calDone.startsWith(`${run.startTs}|`) && !this.forceNewRun && this.waitSince <= run.offTs)) {
      coolLeftSec = Math.max(0, Math.ceil(COOL_SEC - (now - run.offTs) / 1000));
      stage = coolLeftSec > 0 ? 'cooling' : 'done';
    }
    return { ...this.cal, stage, eq, coolLeftSec };
  }

  // Đổi chế độ, khối lượng bình, nhiệt độ phòng, ngưỡng cân bằng. Trả false khi đổi chế độ lúc PTC đang bật.
  setCalorimeter(patch) {
    if (patch.mode && patch.mode !== this.cal.mode) {
      if (this.run?.heater) return false;
      this.forceNewRun = true; // không dùng chung một lần đo cho cả hiệu chuẩn lẫn đo c nước
      this.waitSince = this.now();
      this.cal.failed = null;
    }
    Object.assign(this.cal, patch);
    this.saveSettings();
    return true;
  }

  // Trình duyệt gửi lại kết quả hiệu chuẩn nó còn giữ (máy chủ khởi động lại thì mất file cài đặt). Không ghi đè bản mới hơn.
  restoreCalibration(saved) {
    if (this.cal.saved && this.cal.saved.at >= saved.at) return;
    this.cal.saved = saved;
    this.cal.vesselG ??= saved.mb;
    this.saveSettings();
  }

  // Lần hiệu chuẩn vừa đo xong 5 phút đoạn nguội: tính C_b, c_b, k và lưu.
  finishCalibration(now) {
    const run = this.run;
    if (run.mode !== 'calibrate' || run.heater || run.waiting || !isNum(run.offTs) || now - run.offTs < COOL_SEC * 1000) return;
    const id = `${run.startTs}|${run.offTs}`;
    if (this.calDone === id) return;
    this.calDone = id;
    this.newRunOnHeat = true; // lần bật PTC tới là lần đo khác
    const r = this.runBalance(this.currentRunSamples().samples);
    const problem = calibrationProblem(r, this.water.manualG);
    if (problem) {
      this.cal.failed = { reason: problem, at: now, clipped: r.clipped };
      this.logger.info?.(`[hiệu chuẩn] Không dùng được: ${problem}`);
      return;
    }
    this.cal.failed = null;
    this.cal.saved = { cb: r.cb, Cb: r.vesselJK, k: r.k, mb: this.cal.vesselG, mn: this.water.manualG, at: now, noLoss: r.kSource === 'none' };
    this.saveSettings();
    this.logger.info?.(`[hiệu chuẩn] C_b = ${r.vesselJK} J/K, c_b = ${r.cb} J/(kg.K), k = ${r.k} W/K`);
  }

  // Người dùng bấm "Lần đo mới" (đã thay nước, muốn đo lại từ đầu): bản tin kế tiếp của thiết bị bắt đầu lần mới.
  requestNewRun() {
    this.forceNewRun = true;
    this.waitSince = this.now();
  }

  insights() {
    const now = this.now();
    const samples = this.store.samples;
    const window15 = this.store.range(now - 16 * 60000, now);
    return {
      regression: forecastTemperature(window15, { now: this.mode === 'live' ? now : samples.at(-1)?.ts ?? now }),
      anomalies: this.tracker.snapshot(now),
      energy: this.energyWithBalance(samples, now),
      level: this.deviceOnline() ? levelSummary(this.store, now) : levelSummary({ range: () => [] }, now),
    };
  }

  // Gộp mẫu theo khung thời gian (trung bình từng khung) để biểu đồ nhẹ.
  history(minutes = 360, points = 180) {
    const now = this.now();
    const from = now - minutes * 60000;
    const samples = this.store.range(from, now);
    const bucketMs = (minutes * 60000) / points;
    const buckets = new Map();
    for (const s of samples) {
      const idx = Math.min(points - 1, Math.floor((s.ts - from) / bucketMs));
      let b = buckets.get(idx);
      if (!b) buckets.set(idx, (b = []));
      b.push(s);
    }
    const out = [];
    for (const [idx, list] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
      const point = { ts: Math.round(from + (idx + 0.5) * bucketMs) };
      for (const key of SERIES_FIELDS) {
        const values = list.map((s) => s[key]).filter(isNum);
        point[key] = values.length ? round(mean(values), key === 'i' ? 4 : 2) : null;
      }
      out.push(point);
    }
    return { minutes, points: out, bucketSeconds: round(bucketMs / 1000, 1) };
  }

  // Lần đo hiện tại (từ lúc PTC bật) và số liệu tại mốc `sec` giây kể từ lúc bắt đầu.
  // Không truyền sec → lấy mốc mới nhất.
  runPoint(sec = null) {
    const last = this.store.latest();
    if (!last || !isNum(last.sec)) return { run: null, point: null };
    // Mẫu MQTT/mô phỏng mang sẵn mốc bắt đầu; mẫu HTTP thì suy ra từ sec.
    const startTs = isNum(last.runStart) ? last.runStart : last.ts - last.sec * 1000;
    const samples = this.store.range(startTs - 1500, last.ts)
      .filter((s) => isNum(s.sec) && s.sec <= last.sec && (!isNum(s.runStart) || s.runStart === startTs));
    const run = {
      startTs,
      durationSec: last.sec,
      onSec: isNum(last.onSec) ? last.onSec : null,
      heater: typeof last.heater === 'boolean' ? last.heater : null,
      t0: last.t0 ?? null,
      sampleCount: samples.length,
    };
    if (samples.length === 0) return { run, point: null };

    const want = isNum(sec) ? Math.min(Math.max(sec, 0), last.sec) : last.sec;
    let pick = samples[0];
    for (const s of samples) if (Math.abs(s.sec - want) < Math.abs(pick.sec - want)) pick = s;

    // Trung bình U, I, P trong lúc PTC bật, từ đầu lần đo tới mốc đã chọn.
    const on = samples.filter((s) => s.sec <= pick.sec && (typeof s.heater === 'boolean' ? s.heater : isNum(s.i) && s.i > 0.05));
    const avg = (key) => {
      const values = on.map((s) => s[key]).filter(isNum);
      return values.length ? mean(values) : null;
    };
    const avgU = avg('u');
    const avgI = avg('i');
    const onSec = isNum(pick.onSec) ? Math.min(pick.onSec, pick.sec) : pick.sec;
    const qUIt = isNum(avgU) && isNum(avgI) ? avgU * avgI * onSec : null;
    // Cân bằng năng lượng với dữ liệu tới đúng mốc này, cùng công thức với thẻ năng lượng. Lần đo đã xong thì mốc giữa
    // chừng dùng k của chính lần đo này.
    const whole = this.runBalance(samples);
    const at = pick === samples.at(-1) ? whole : this.runBalance(samples.filter((s) => s.sec <= pick.sec), whole.done ? whole.k : null);
    // Đã tắt PTC thì ΔT tính tới lúc tắt (T cuối), đúng ΔT dùng trong công thức, không theo nhiệt độ đang nguội.
    const dT = at.dT ?? (isNum(pick.t) && isNum(pick.t0) ? round(pick.t - pick.t0, 2) : null);
    // Nước bay hơi tới mốc này: số ước tính; đã cân lại sau khi đun thì co giãn theo lượng hao hụt thật.
    let ev = isNum(pick.ev) ? pick.ev : 0;
    let qv = isNum(pick.qv) ? pick.qv : 0;
    const { manualG, endG } = this.water;
    if (isNum(manualG) && isNum(endG) && endG <= manualG && last.sec > 0) {
      const real = manualG - endG;
      if (isNum(last.ev) && last.ev > 0.05) {
        const ratio = real / last.ev;
        ev *= ratio;
        qv *= ratio;
      } else {
        ev = (real * pick.sec) / last.sec;
        qv = (ev / 1000) * latentHeat(isNum(pick.t) && isNum(pick.t0) ? (pick.t + pick.t0) / 2 : 40);
      }
    }
    const m0 = this.massFor(pick);
    const mass = isNum(m0) ? m0 - ev / 2 : null;

    return {
      run,
      point: {
        ts: pick.ts,
        sec: pick.sec,
        onSec,
        u: pick.u ?? null,
        i: pick.i ?? null,
        p: pick.p ?? null,
        t: pick.t ?? null,
        t0: pick.t0 ?? null,
        dT,
        v: pick.v ?? null,
        qe: pick.qe ?? null,
        qw: at.qWaterJ,
        massG: isNum(m0) ? round(m0, 0) : null,
        cw: specificHeat(isNum(pick.qe) ? pick.qe - qv : null, mass, dT),
        mode: at.mode,
        cFit: at.cWater,
        cFitErrPct: at.errPct,
        cFitProvisional: at.provisional,
        reason: at.reason,
        tEnd: at.phase === 'cooling' || at.phase === 'done' ? at.tEnd : null,
        vesselG: this.cal.vesselG,
        cb: at.cb,
        k: at.k,
        roomC: at.roomC,
        qVesselJ: at.qVesselJ,
        qLossJ: at.qLossJ,
        cwUIt: specificHeat(isNum(qUIt) ? qUIt - qv : null, mass, dT),
        evapG: round(ev, 1),
        qEvapJ: round(qv, 1),
        avgU: round(avgU, 3),
        avgI: round(avgI, 4),
        avgP: round(avg('p'), 3),
        qUIt: round(qUIt, 1),
        heater: typeof pick.heater === 'boolean' ? pick.heater : null,
      },
    };
  }

  dashboard(minutes = 360, { ai, control } = {}) {
    const ready = this.controlReady();
    return {
      live: this.live(),
      insights: this.insights(),
      series: this.history(minutes, 180),
      device: this.device(),
      experiment: this.experimentInfo(),
      meta: {
        serverTime: this.now(),
        simulation: this.mode === 'simulation',
        mode: this.mode,
        pollSeconds: 3,
        ai: ai ?? null,
        water: this.waterInfo(),
        calorimeter: this.calorimeterInfo(),
        control: {
          available: this.mqtt.enabled,
          requiresPin: Boolean(control?.requiresPin),
          ready: ready.ready,
          reason: ready.reason,
          lastAck: this.lastAck,
          missing: this.missingInputs(),
        },
        units: { t: '°C', u: 'V', i: 'A', p: 'W', v: 'ml', h: 'cm', d: 'cm', pct: '%', cw: 'J/(kg·K)', qe: 'J', qw: 'J', sec: 's', kWh: 'kWh' },
      },
    };
  }
}

function pickLive(f) {
  const keys = ['t', 't0', 'u', 'i', 'p', 'v', 'h', 'd', 'pct', 'qe', 'qw', 'cw', 'sec', 'onSec', 'rssi', 'slope', 'deviceId',
    'heater', 'heaterEnabled', 'target', 'error', 'safety'];
  const out = {};
  for (const k of keys) out[k] = f[k] ?? null;
  return out;
}
