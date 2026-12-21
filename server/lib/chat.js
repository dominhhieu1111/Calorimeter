// Trợ lý AI: gọi LLM (OpenAI-compatible) nếu có AI_API_KEY, nếu không thì dùng
// engine nội bộ phân loại ý định và trả lời bằng số liệu thật. Engine nội bộ luôn
// tự xưng là "Trợ lý nội bộ", không giả vờ là LLM.
import { isNum } from './stats.js';

// c nước theo cân bằng năng lượng (lib/calorimetry.js), cùng số với mọi ô trên web. Không có cân bằng (thiết bị HTTP cũ) thì c thô.
const cBest = (e) => (e?.balance ? e.cFit : e?.specificHeat);
const cBestErr = (e) => (e?.balance ? e.cFitErrPct : e?.specificHeatErrPct);
const NO_C = {
  no_heat: 'chưa bật PTC trong lần đo này', no_mass: 'chưa nhập khối lượng nước', no_vessel: 'chưa nhập khối lượng bình',
  no_calibration: 'cần hiệu chuẩn bình trước', dt_small: 'nhiệt độ chưa tăng đủ 1 °C', unreliable: 'số liệu không hợp lý, cần đo lại',
};

export const LOCAL_ENGINE_LABEL = 'Trợ lý nội bộ (luật + số liệu live, không dùng LLM)';

export const INTENTS = ['overview', 'temperature', 'power', 'control', 'forecast', 'anomaly', 'efficiency', 'level', 'run',
  'formula', 'calibrate', 'hardware', 'connection', 'help', 'thanks', 'unknown'];

const KEYWORDS = {
  forecast: ['du doan', 'du bao', 'bao lau nua', 'khi nao', 'eta', 'hoi quy', 'xu huong', 'se dat', 'sap dat', 'toc do tang', 'tang nhanh', 'slope'],
  // Từ ngắn có khoảng trắng hai đầu để không khớp nhầm ("loi" trong "tra loi", "hong" trong "khong").
  anomaly: ['bat thuong', 'canh bao', ' loi ', ' bi loi', 'su co', 'nguy hiem', 'van de', ' hong '],
  heatmix: ['can bang nhiet', 'nhiet do can bang', 'nong chay', 'nuoc da', ' da tan', 'lamda', 'lambda', 'hoa tron'],
  efficiency: ['nhiet dung rieng', ' c do duoc', '4180', 'hieu suat', 'sai so', 'that thoat', 'nhiet luong', 'q thu', 'q toa', 'nang luong', 'kwh', 'dien nang', 'can bang'],
  power: ['cong suat', 'dien ap', 'dong dien', 'watt', 'volt', 'ampe', 'day dot', 'ina219', 'nguon'],
  control: ['ptc', 'relay', 'dang bat', 'dang tat', 'bat len', 'tat di', 'dieu khien', 'giu nhiet', 'nhiet do muc tieu', 'an toan', 'ngat'],
  temperature: ['nhiet do', ' nong', ' lanh', 'bao nhieu do', 'ds18b20', ' do c'],
  level: ['muc nuoc', 'the tich', 'luong nuoc', 'bao nhieu nuoc', 'con bao nhieu ml', 'nuoc trong binh', 'hc sr04', 'rcwl', 'sieu am', 'day binh', 'mili lit', ' ml '],
  run: ['khung thoi gian', 'moc thoi gian', ' moc ', 'thi nghiem', 'lan do', 'da chay', 'thoi gian chay', 'u i t', ' uit ', 'chay duoc bao lau'],
  formula: ['cong thuc', 'tinh nhu the nao', 'tinh the nao', 'cach tinh', ' la gi', 'giai thich', 'nghia la', 'y nghia'],
  calibrate: ['hieu chuan', 'calib', 'binh rong', 'sai muc', 'chinh muc'],
  hardware: ['dau day', 'so do', 'khong tim thay', 'cam bien loi', 'khong keu', 'khong doc duoc', 'mat ket noi cam bien', 'noi day'],
  connection: ['ket noi', 'online', 'offline', 'thiet bi', 'esp32', 'wifi', 'mo phong', 'tin hieu', 'du lieu that', 'cap nhat'],
  overview: ['tong quan', 'tinh hinh', 'the nao roi', 'trang thai', 'tom tat', 'bao cao', 'hien tai ra sao'],
  help: ['giup', 'help', 'lam duoc gi', 'huong dan', 'ban la ai', 'xin chao', ' chao ', 'hello', ' hi ', 'hoi gi'],
  thanks: ['cam on', 'thank', 'tuyet voi', ' hay qua'],
};

const SUGGESTIONS = {
  overview: ['Nhiệt độ đang tăng nhanh không?', 'Có bất thường nào không?', 'Trong bình còn bao nhiêu nước?'],
  temperature: ['Khi nào nước đạt 60 °C?', 'Công suất dây đốt bao nhiêu?', 'Có bất thường nào không?'],
  power: ['Nhiệt dung riêng đo được bao nhiêu?', 'Đã tiêu thụ bao nhiêu kWh?', 'PTC đang bật hay tắt?'],
  control: ['Nhiệt độ hiện tại?', 'Có bất thường nào không?', 'Q = U·I·t tính thế nào?'],
  forecast: ['Độ tin cậy dự đoán thế nào?', 'Có bất thường nào không?', 'Tóm tắt tình hình'],
  anomaly: ['Tóm tắt tình hình', 'Thiết bị có online không?', 'Cảm biến không tìm thấy thì làm gì?'],
  heatmix: ['Nhiệt dung riêng đo được bao nhiêu?', 'Nhiệt độ hiện tại?', 'Tóm tắt tình hình'],
  efficiency: ['Nhiệt dung riêng tính như thế nào?', 'Vì sao c đo lớn hơn 4180?', 'Lần đo này chạy được bao lâu?'],
  level: ['Hiệu chuẩn mực nước thế nào?', 'Nhiệt độ hiện tại?', 'Tóm tắt tình hình'],
  run: ['Q = U·I·t tính thế nào?', 'Nhiệt dung riêng đo được bao nhiêu?', 'Khi nào nước đạt 60 °C?'],
  formula: ['Nhiệt dung riêng hiện tại bao nhiêu?', 'Lần đo này chạy được bao lâu?', 'Tóm tắt tình hình'],
  calibrate: ['Trong bình còn bao nhiêu nước?', 'HC-SR04 không đo được thì sao?', 'Tóm tắt tình hình'],
  hardware: ['Thiết bị có online không?', 'Có bất thường nào không?', 'Hiệu chuẩn mực nước thế nào?'],
  connection: ['Tóm tắt tình hình', 'Có bất thường nào không?', 'Bạn làm được gì?'],
  help: ['Tóm tắt tình hình', 'Khi nào nước đạt 60 °C?', 'Trong bình còn bao nhiêu nước?'],
  thanks: ['Tóm tắt tình hình', 'Có bất thường nào không?', 'Bạn làm được gì?'],
  unknown: ['Tóm tắt tình hình', 'Bạn làm được gì?', 'Khi nào nước đạt 60 °C?'],
};

export function normalize(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function detectIntent(text) {
  const t = ` ${normalize(text)} `;
  let best = null;
  let bestScore = 0;
  for (const intent of ['forecast', 'anomaly', 'heatmix', 'efficiency', 'calibrate', 'hardware', 'level', 'run', 'control', 'power',
    'temperature', 'connection', 'overview', 'formula', 'help', 'thanks']) {
    const score = KEYWORDS[intent].reduce((acc, kw) => acc + (t.includes(kw) ? kw.length : 0), 0);
    if (score > bestScore) {
      best = intent;
      bestScore = score;
    }
  }
  // Không khớp từ khoá nào: nói rõ là chưa hiểu, không đổ ra phần tổng quan.
  return best ?? 'unknown';
}

const f = (v, d = 1) => (isNum(v) ? v.toFixed(d).replace('.', ',') : '--');
const kJ = (j) => (isNum(j) ? j / 1000 : null);
const NO_DATA_INTENTS = new Set(['help', 'unknown', 'thanks', 'formula', 'heatmix', 'calibrate', 'hardware']);

function duration(sec) {
  if (!isNum(sec)) return '--';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} giờ ${m} phút` : `${m} phút ${s % 60} giây`;
}

function clock(ts) {
  return isNum(ts) ? new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) : '--';
}

function fmtMinutes(min) {
  if (!isNum(min)) return '--';
  if (min < 1) return 'dưới 1 phút';
  if (min < 60) return `khoảng ${Math.round(min)} phút`;
  return `khoảng ${Math.floor(min / 60)} giờ ${Math.round(min % 60)} phút`;
}

function sourceTag(ctx) {
  return ctx.device?.mode === 'simulation' ? ' (dữ liệu MÔ PHỎNG)' : '';
}

function etaSentence(reg) {
  if (!reg || reg.status !== 'ok') return 'Chưa đủ dữ liệu để dự đoán (cần ≥ 30 mẫu trong 15 phút).';
  const parts = reg.eta.map((e) => {
    if (e.reached) return `đã vượt ${e.target} °C`;
    if (e.minutes === null) return `chưa thể ước tính lúc đạt ${e.target} °C vì nhiệt độ không tăng`;
    return `đạt ${e.target} °C sau ${fmtMinutes(e.minutes)}`;
  });
  return `Theo hồi quy tuyến tính 15 phút, nước ${parts.join('; ')}.`;
}

export function localReply(intent, ctx) {
  const live = ctx.live;
  const reg = ctx.insights?.regression;
  const anomalies = ctx.insights?.anomalies;
  const energy = ctx.insights?.energy;
  const tag = sourceTag(ctx);

  if (!live && !NO_DATA_INTENTS.has(intent)) {
    return 'Chưa có số liệu: ESP32 chưa kết nối. Hãy bật ESP32, kiểm tra Wi-Fi và kết nối MQTT.';
  }

  switch (intent) {
    case 'help':
      return [
        `Mình là ${LOCAL_ENGINE_LABEL}.`,
        'Mình đọc số liệu live của bình nhiệt lượng kế và trả lời về: tổng quan, nhiệt độ, công suất, PTC đang bật/tắt, dự đoán nhiệt độ,',
        'bất thường, nhiệt dung riêng, mực nước, khung thời gian lần đo, công thức tính, hiệu chuẩn bình, lỗi cảm biến và kết nối thiết bị.',
        'Ví dụ: "Khi nào nước đạt 60 °C?", "Trong bình còn bao nhiêu nước?", "Q = U·I·t tính thế nào?".',
      ].join(' ');

    case 'thanks':
      return 'Không có gì! Cần xem số liệu nào cứ hỏi mình nhé.';

    case 'unknown':
      return [
        'Mình chưa hiểu câu này.',
        'Mình là trợ lý nội bộ (trả lời theo từ khoá, chưa dùng mô hình AI ngôn ngữ) nên chỉ hiểu các câu về:',
        'nhiệt độ, công suất, PTC, dự đoán, bất thường, nhiệt dung riêng, mực nước, khung thời gian, công thức, hiệu chuẩn, lỗi cảm biến, kết nối.',
        'Bạn thử hỏi lại theo một trong các chủ đề đó, hoặc bấm một gợi ý bên dưới.',
      ].join(' ');

    case 'formula':
      return [
        'Các công thức dashboard dùng:',
        '• Q tỏa = ∫P·dt: cộng dồn công suất dây đốt theo thời gian (J).',
        '• Q = Ū·Ī·t: cách tính trong SGK, Ū và Ī là trung bình lúc PTC bật, t là thời gian PTC bật (s).',
        '• Q thu = m·c·(T − T₀): m là khối lượng nước nhập trên web (bắt buộc trước khi bật PTC), c = 4180 J/(kg·K).',
        '• Nhiệt dung riêng đo được: c đo = Q tỏa / (m·ΔT), so với chuẩn 4180 J/(kg·K) ra sai số. c đo lớn hơn chuẩn vì một phần nhiệt thất thoát ra vỏ bình và không khí.',
        `Hiện tại: Q tỏa = ${f(kJ(energy?.qeJ), 2)} kJ, c = ${f(cBest(energy), 0)} J/(kg·K), sai số ${f(cBestErr(energy), 1)} %${tag}.`,
      ].join('\n');

    case 'level': {
      const lv = ctx.insights?.level;
      if (!lv?.available || !isNum(live?.v ?? lv.v)) {
        return 'Chưa đo được mực nước. Kiểm tra HC-SR04: VCC 3V3, TRIG → GPIO13, ECHO nối thẳng GPIO12, ' +
          'mặt cảm biến hướng thẳng xuống và cách mặt nước ít nhất 3 cm.';
      }
      const v = live?.v ?? lv.v;
      const change = lv.changes?.find((c) => c.minutes === 15);
      const trend = isNum(change?.ml) && Math.abs(change.ml) >= 5 ? ` So với 15 phút trước ${change.ml > 0 ? 'tăng' : 'giảm'} ${f(Math.abs(change.ml), 0)} ml.` : ' Mực nước đang ổn định.';
      return `Trong bình có khoảng ${Math.round(v)} ml nước (${f(live?.pct ?? lv.pct, 0)} % bình 1,5 L)${tag}. ` +
        `Cột nước cao ${f(live?.h ?? lv.h, 1)} cm, cảm biến cách mặt nước ${f(live?.d ?? lv.d, 1)} cm.${trend}`;
    }

    case 'run': {
      const run = ctx.run?.run;
      const pt = ctx.run?.point;
      if (!run || !pt) return 'Chưa có lần đo nào. Bật PTC để bắt đầu (t = 0); tắt rồi bật lại vẫn là cùng lần đo, thay nước thì bấm "Lần đo mới".';
      return `Lần đo hiện tại bắt đầu lúc ${clock(run.startTs)}, đã chạy ${duration(run.durationSec)}, PTC bật ${duration(run.onSec ?? pt.onSec)}${tag}. ` +
        `Ū = ${f(pt.avgU, 2)} V, Ī = ${f(pt.avgI, 3)} A → Q = Ū·Ī·t = ${f(kJ(pt.qUIt), 2)} kJ; Q tỏa = ${f(kJ(pt.qe), 2)} kJ; ` +
        `ΔT = ${f(pt.dT, 2)} °C. Muốn lấy số liệu tại một mốc cụ thể, mở trang Thí nghiệm → Khung thời gian chạy.`;
    }

    case 'heatmix': {
      const exp = ctx.experiment;
      const r = exp?.result;
      const how = 'Cách làm: trang Thí nghiệm → thẻ "Cân bằng nhiệt và nước đá", nhập khối lượng, bấm Bắt đầu rồi thả vật hoặc nước đá vào.';
      if (!exp) return `Bình đo được nhiệt độ cân bằng và nhiệt nóng chảy riêng của nước đá (chuẩn 3,34·10⁵ J/kg). ${how}`;
      if (!r) return `Đang đo, T₁ = ${f(exp.t1, 1)} °C, chờ nhiệt độ đứng yên 1 phút.`;
      if (exp.type === 'ice') return isNum(r.lambda) ? `Nhiệt nóng chảy riêng đo được λ = ${f(r.lambda / 1e5, 2)}·10⁵ J/kg, sai số ${f(r.errPct, 1)} % so với 3,34·10⁵; cân bằng ở ${f(r.tEq, 1)} °C.` : 'Lần đo nước đá chưa cho kết quả hợp lệ: đá chưa tan hết hoặc khối lượng nhập sai.';
      return `Nhiệt độ cân bằng đo được ${f(r.tEq, 1)} °C, lý thuyết ${f(r.tTheory, 1)} °C, lệch ${f(r.diff, 1)} °C.`;
    }

    case 'control': {
      if (typeof live.heater !== 'boolean') {
        return `Thiết bị chưa báo trạng thái PTC${tag}. Bật/tắt PTC ở thẻ "Điều khiển PTC" trên trang Tổng quan (cần thiết bị gửi qua MQTT).`;
      }
      const target = isNum(live.target) ? ` Sẽ tự ngắt khi nước tới ${f(live.target, 0)} °C.` : '';
      const safety = live.safety ? ` Lần tự ngắt gần nhất: ${live.safety === 'target' ? 'đã tới nhiệt độ đặt' : live.safety}.` : '';
      return `PTC đang ${live.heater ? 'BẬT' : 'TẮT'}, P = ${f(live.p, 1)} W${tag}.${target}${safety} ` +
        'Bảo vệ tự động: ngắt khi nước ≥ 85 °C, khi mất cảm biến nhiệt, hoặc mất MQTT quá 60 giây.';
    }

    case 'calibrate':
      return [
        'Hiệu chuẩn mực nước (thẻ "Điều khiển PTC" → Hiệu chuẩn mực nước):',
        '1. Bình rỗng, cảm biến đã gắn cố định trên nắp → bấm "Bình rỗng".',
        '2. Đổ đúng 1,5 L nước, chờ mặt nước đứng yên → bấm "Đầy 1,5 L".',
        'Số liệu lưu vào flash của ESP32, mất điện không mất. Xê dịch cảm biến thì phải hiệu chuẩn lại.',
      ].join('\n');

    case 'hardware': {
      const err = live?.error;
      const tips = {
        ina219: 'INA219 không trả lời: đo VCC–GND tại chân module phải 3,3 V; SDA → GPIO17, SCL → GPIO18; ray breadboard không bị đứt giữa.',
        temp_sensor: 'Mất DS18B20: kiểm tra điện trở 4,7 kΩ giữa DQ và 3V3, dây vàng vào GPIO7, đỏ = VDD, đen = GND.',
        level_sensor: 'HC-SR04 không có tiếng vọng: VCC 3V3, TRIG → GPIO13, ECHO nối thẳng GPIO12, cảm biến hướng thẳng xuống.',
        relay_stuck: 'Relay không nhả: PTC phải nối vào NO (không phải NC), DC+ của relay lấy 5 V, jumper H/L ở L.',
        no_current: 'PTC bật mà không có dòng: relay không đóng (nghe tiếng "tách"), hoặc dây COM/NO/VIN+ lỏng, hoặc PTC hở.',
      };
      const now = err && tips[err] ? `Thiết bị đang báo lỗi "${err}". ${tips[err]}` : 'Thiết bị hiện không báo lỗi cảm biến.';
      return `${now}\nNạp sketch test_wiring để kiểm tra từng cảm biến, và xem sơ đồ đấu dây đánh số từng sợi trong README.`;
    }

    case 'temperature': {
      const trend = reg?.status === 'ok'
        ? ` Xu hướng ${reg.slopePerMin >= 0 ? '+' : ''}${f(reg.slopePerMin, 3)} °C/phút.`
        : '';
      const delta = isNum(live.t) && isNum(live.t0) ? ` Đã tăng ${f(live.t - live.t0, 2)} °C so với lúc bắt đầu (${f(live.t0, 2)} °C).` : '';
      return `Nhiệt độ nước hiện là ${f(live.t, 2)} °C${tag}.${delta}${trend}`;
    }

    case 'power':
      return `Dây đốt đang nhận P = ${f(live.p, 1)} W (U = ${f(live.u, 2)} V, I = ${f(live.i, 3)} A)${tag}. ` +
        `Công suất trung bình 15 phút: ${f(energy?.avgPower15mW, 1)} W.${heaterSentence(live)}`;

    case 'forecast': {
      if (!reg || reg.status !== 'ok') return etaSentence(reg);
      const next = reg.forecast?.[reg.forecast.length - 1];
      return `${etaSentence(reg)} Độ dốc ${f(reg.slopePerMin, 3)} °C/phút, R² = ${f(reg.r2, 2)}, ` +
        `MAE = ${f(reg.mae, 2)} °C, độ tin cậy ${reg.confidenceLabel.toLowerCase()}. ` +
        `Sau 10 phút dự kiến ${f(next?.t, 1)} °C. Đây là ngoại suy xu hướng gần đây, không phải cam kết.`;
    }

    case 'anomaly': {
      const active = anomalies?.active ?? [];
      if (active.length === 0) {
        const total = anomalies?.counts?.last24h ?? 0;
        return `Hiện không có bất thường nào${tag}. Trong 24 giờ qua đã ghi nhận ${total} sự kiện.`;
      }
      const lines = active.slice(0, 3).map((a) => `• [${severityVi(a.severity)}] ${a.title}: ${a.description} → ${a.recommendation}`);
      return `Đang có ${active.length} bất thường${tag}:\n${lines.join('\n')}`;
    }

    case 'efficiency': {
      if (!energy) return 'Chưa có số liệu năng lượng.';
      const b = energy.balance;
      const loss = isNum(energy.lossJ) ? ` ${isNum(b?.qVesselJ) ? `Bình thu ${f(kJ(b.qVesselJ), 2)} kJ, mất` : 'Thất thoát'} khoảng ${f(energy.lossJ / 1000, 2)} kJ ra môi trường.` : '';
      if (b && !isNum(energy.cFit)) {
        const why = b.mode === 'calibrate' ? 'đang ở chế độ hiệu chuẩn bình (chỉ tìm c_b, không tính c nước)' : NO_C[b.reason] ?? 'chưa đủ số liệu';
        return `Chưa có nhiệt dung riêng của nước: ${why}${tag}. Q tỏa tới lúc này = ${f(kJ(energy.qeJ), 2)} kJ.${isNum(b.cb) ? ` c_b của bình = ${f(b.cb, 0)} J/(kg·K).` : ''} Điện năng 24 giờ: ${f(energy.kWh24h, 4)} kWh.`;
      }
      return `Từ lần đặt lại gần nhất: Q tỏa = ${f(kJ(energy.qeJ), 2)} kJ, Q thu = ${f(kJ(energy.qwJ), 2)} kJ, ` +
        `nhiệt dung riêng đo được c = ${f(cBest(energy), 0)} J/(kg·K) (chuẩn ${energy.specificHeatRef ?? 4180}, ` +
        `sai số ${f(cBestErr(energy), 1)} %${isNum(energy.cFit) ? ", đã trừ nhiệt bình thu và nhiệt mất" : ""})${tag}.${loss} Điện năng 24 giờ: ${f(energy.kWh24h, 4)} kWh.`;
    }

    case 'connection': {
      const d = ctx.device ?? {};
      if (d.mode === 'simulation') {
        return 'Chưa nhận được mẫu nào từ ESP32, dashboard đang chạy chế độ MÔ PHỎNG. ' +
          'Khi ESP32 gửi mẫu thật đầu tiên lên /api/ingest, dữ liệu giả sẽ bị xoá và chuyển sang Live.';
      }
      if (d.mode === 'waiting') return 'Chưa có ESP32 nào gửi dữ liệu.';
      return `Thiết bị ${d.deviceId ?? 'ESP32'} ${d.online ? 'đang online' : 'đang OFFLINE'}, mẫu cuối cách đây ${Math.round(d.ageSec ?? 0)} giây` +
        `${isNum(d.rssi) ? `, RSSI ${d.rssi} dBm` : ''}. Tổng ${d.sampleCount ?? 0} mẫu trong 24 giờ.`;
    }

    case 'overview':
    default: {
      const active = anomalies?.active ?? [];
      const water = isNum(live.v) ? ` Nước ${Math.round(live.v)} ml (${f(live.pct, 0)} % bình 1,5 L).` : '';
      const trend = reg?.status === 'ok' ? ` ${etaSentence(reg)}` : '';
      const alert = active.length ? ` Cảnh báo: ${active.map((a) => a.title.toLowerCase()).join(', ')}.` : ' Không có bất thường.';
      return `Tổng quan${tag}: T = ${f(live.t, 2)} °C, P = ${f(live.p, 1)} W, c = ${f(cBest(energy), 0)} J/(kg·K).${heaterSentence(live)}${water}${trend}${alert}`;
    }
  }
}

// Trạng thái relay PTC (chỉ có khi thiết bị gửi qua MQTT).
function heaterSentence(live) {
  if (typeof live?.heater !== 'boolean') return '';
  const target = isNum(live.target) ? `, mốc tự ngắt ${f(live.target, 0)} °C` : '';
  return ` PTC đang ${live.heater ? 'BẬT' : 'TẮT'}${target}.`;
}

function severityVi(severity) {
  return severity === 'critical' ? 'Nguy hiểm' : severity === 'warning' ? 'Cảnh báo' : 'Lưu ý';
}

const MODE_TEXT = { live: 'thiết bị thật', simulation: 'MÔ PHỎNG (chưa có thiết bị gửi số liệu)', waiting: 'chưa có số liệu' };

// Số liệu gửi cho LLM: tên trường dễ hiểu để câu trả lời không lộ tên biến, và chỉ những gì cần để trả lời
// (không gửi tên Wi-Fi, mã thiết bị… cho nhà cung cấp AI).
function llmSnapshot(ctx) {
  const { live, device, insights } = ctx;
  const reg = insights?.regression;
  const energy = insights?.energy;
  const pt = ctx.run?.point;
  return {
    nguon_so_lieu: MODE_TEXT[device?.mode] ?? 'không rõ',
    thiet_bi: device && { online: device.online, so_giay_tu_mau_cuoi: device.ageSec, song_wifi_dBm: device.rssi },
    hien_tai: live && {
      nhiet_do_C: live.t, U_V: live.u, I_A: live.i, P_W: live.p, the_tich_nuoc_ml: live.v, muc_nuoc_phan_tram: live.pct,
      PTC: typeof live.heater === 'boolean' ? (live.heater ? 'đang BẬT' : 'đang TẮT') : undefined,
      moc_tu_ngat_C: live.target, loi_thiet_bi: live.error, ly_do_tu_ngat: live.safety,
    },
    lan_do_hien_tai: pt && {
      da_chay_giay: pt.sec, PTC_bat_giay: pt.onSec, T0_C: pt.t0, delta_T_C: pt.dT, U_trung_binh_V: pt.avgU, I_trung_binh_A: pt.avgI, P_trung_binh_W: pt.avgP,
    },
    nang_luong: energy && {
      Q_toa_J: energy.qeJ, Q_thu_J: energy.qwJ, khoi_luong_nuoc_g: energy.massG,
      che_do: energy.balance && (energy.balance.mode === 'calibrate' ? 'hiệu chuẩn bình' : 'đo c nước'),
      c_nuoc_J_kgK: cBest(energy), sai_so_so_voi_4180_phan_tram: cBestErr(energy), chua_co_c_vi: energy.balance && !isNum(energy.cFit) ? NO_C[energy.balance.reason] : undefined,
      Q_binh_thu_J: energy.balance?.qVesselJ, Q_mat_moi_truong_J: energy.lossJ, he_so_that_thoat_W_K: energy.lossWK,
      khoi_luong_binh_g: energy.vesselG, c_binh_J_kgK: energy.balance?.cb, nhiet_dung_binh_J_K: energy.vesselJK, dien_nang_24h_kWh: energy.kWh24h,
    },
    du_doan: reg && {
      trang_thai: reg.status, toc_do_tang_C_moi_phut: reg.slopePerMin, R2: reg.r2, do_tin_cay: reg.confidenceLabel ?? reg.confidence, du_kien_dat: reg.eta,
    },
    thi_nghiem_can_bang_nhiet: ctx.experiment && {
      loai: ctx.experiment.type === 'ice' ? 'nhiệt nóng chảy riêng của nước đá' : 'nhiệt độ cân bằng',
      nuoc_trong_binh_g: ctx.experiment.m1, khoi_luong_tha_vao_g: ctx.experiment.m2, nhiet_do_tha_vao_C: ctx.experiment.t2, T1_nuoc_C: ctx.experiment.t1,
      nhiet_do_can_bang_C: ctx.experiment.result?.tEq, can_bang_ly_thuyet_C: ctx.experiment.result?.tTheory,
      lambda_J_kg: ctx.experiment.result?.lambda, sai_so_lambda_phan_tram: ctx.experiment.result?.errPct,
      trang_thai: ctx.experiment.result ? 'đã xong' : 'đang đo',
    },
    canh_bao: (insights?.anomalies?.active ?? []).map((x) => ({ ten: x.title, mo_ta: x.description, cach_xu_ly: x.recommendation })),
  };
}

export function buildSystemPrompt(ctx) {
  const snapshot = JSON.stringify(llmSnapshot(ctx), (key, v) => (v === null ? undefined : isNum(v) ? Math.round(v * 1000) / 1000 : v));
  return `Bạn là trợ lý AI của "Bình nhiệt lượng kế thông minh", dự án Vật lí của học sinh: đun nước bằng dây đốt PTC 12 V, đo U, I, P, nhiệt độ, lượng nước để tìm nhiệt dung riêng của nước.

CÁCH TRẢ LỜI
- Tiếng Việt, đúng trọng tâm, câu đầu trả lời thẳng câu hỏi. Từ 2 đến 6 câu hoặc gạch đầu dòng ngắn, luôn viết trọn câu.
- Không dùng bảng, không dùng LaTeX, không nhắc tên trường JSON.
- Câu hỏi về số liệu: chỉ dùng số trong SỐ LIỆU, không bịa; thiếu thì nói chưa có. Câu hỏi kiến thức: giải thích bằng KIẾN THỨC, chỉ nêu số hiện tại khi giúp ích.
- Nếu nguồn số liệu là MÔ PHỎNG và có dẫn số, ghi ngắn "(số liệu mô phỏng)". Không cần nhắc khi chỉ giải thích kiến thức.

KIẾN THỨC
- Cân bằng năng lượng: Q tỏa = m_nước·c_nước·ΔT + m_bình·c_bình·ΔT + Q mất. Q tỏa = tổng U·I·Δt khi PTC bật; ΔT = T lúc tắt PTC − T0; Q mất = tổng k·(T − T_phòng)·Δt lúc đun; k (W/K) lấy từ tốc độ nguội trong 5 phút sau khi tắt PTC. c nước = (Q tỏa − Q mất − m_bình·c_bình·ΔT)/(m_nước·ΔT), sai số = |c − 4180|/4180.
- Trình tự: đổ nước, chờ cân bằng nhiệt (nhiệt độ đổi dưới 0,05 °C trong 60 giây) mới bật được PTC; T0 là trung bình 30 giây cuối. Phải làm lần "Hiệu chuẩn bình" trước (coi c nước = 4180 để tìm c_bình), rồi đổ nước mới và đo ở chế độ "Đo c nước"; không dùng chung một lần đo cho cả hai. Tắt PTC rồi bật lại trong 15 phút vẫn là cùng một lần đo; thay nước thì bấm "Lần đo mới".
- Vì sao cách tính thô Q tỏa/(m·ΔT) thường LỚN hơn 4180: cách đó coi toàn bộ nhiệt dây đốt tỏa ra đều làm nóng nước, nhưng thực tế một phần làm nóng vỏ bình, dây đốt, đầu dò và thất thoát ra không khí. Q tỏa tính vào nhiều hơn nhiệt nước thật sự nhận, nên c đo lớn hơn. Đun càng lâu, công suất càng nhỏ, nước càng nóng so với phòng thì lệch càng nhiều.
- c đo cũng lớn bất thường khi: nhập khối lượng nước nhỏ hơn thực tế, ΔT còn nhỏ.
- c đo NHỎ hơn 4180 khi: nhập khối lượng nước lớn hơn thực tế, đầu dò quá gần dây đốt, hoặc mất kết nối nên thiếu một phần Q tỏa.
- Giảm sai số: bọc cách nhiệt và đậy nắp, khuấy đều, cân đúng khối lượng nước, để nhiệt độ ổn định rồi mới bật PTC, chọn ΔT đủ lớn (khoảng 10 °C trở lên).
- Ngoài nhiệt dung riêng, bình còn đo được hai đại lượng ở thẻ "Cân bằng nhiệt và nước đá" trên trang Thí nghiệm.
- Nhiệt độ cân bằng: thả vật m2 (nhiệt dung riêng c2, nhiệt độ t2) vào nước m1 ở t1; tổng nhiệt tỏa = tổng nhiệt thu nên t cân bằng = (m1·c1·t1 + m2·c2·t2)/(m1·c1 + m2·c2). Máy so nhiệt độ cân bằng đo được với giá trị này.
- Nhiệt nóng chảy riêng λ của nước đá: là nhiệt lượng để 1 kg đá ở 0 °C tan hết thành nước ở 0 °C, chuẩn 3,34·10⁵ J/kg. Thả đá m2 ở 0 °C vào nước m1 ở t1, tới khi tan hết và cân bằng ở t: λ = m1·c·(t1 − t)/m2 − c·t. Trong lúc đá đang tan, nhiệt độ đá giữ ở 0 °C dù vẫn thu nhiệt. λ đo thường NHỎ hơn chuẩn vì nước còn nhận thêm nhiệt từ vỏ bình, không khí và đá bị ướt sẵn; nên lau khô đá, dùng nước hơi ấm hơn phòng, đậy nắp và khuấy nhanh.
- PTC tự giảm dòng khi nóng nên I và P giảm dần là bình thường. PTC tắt thì U, I, P về khoảng 0.
- Muốn bật PTC trên web phải nhập khối lượng nước và khối lượng bình, đã hiệu chuẩn bình (ở chế độ đo c nước) và chờ cân bằng nhiệt xong. Đặt "Tự ngắt ở" 30–80 °C thì tới mốc PTC tự tắt hẳn. Bảo vệ: ngắt khi nước từ 85 °C, mất cảm biến nhiệt, hoặc mất MQTT quá 60 giây.
- Dự đoán là hồi quy tuyến tính trên 15 phút gần nhất, chỉ là ước lượng.

SỐ LIỆU: ${snapshot}`;
}

// Nhà cung cấp có API chuẩn OpenAI: nhận ra từ AI_BASE_URL hoặc từ đầu khoá API,
// để chỉ cần dán khoá (AI_API_KEY) là chạy; AI_BASE_URL và AI_MODEL không bắt buộc.
const PROVIDERS = [
  // Groq: llama-3.3-70b viết tiếng Việt tốt, nhanh, không có bước "suy nghĩ" ẩn ăn hết max_tokens.
  { name: 'Groq', host: 'api.groq.com', keyPrefix: 'gsk_', baseUrl: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'] },
  { name: 'OpenRouter', host: 'openrouter.ai', keyPrefix: 'sk-or-', baseUrl: 'https://openrouter.ai/api/v1', models: [] },
  { name: 'Google Gemini', host: 'generativelanguage.googleapis.com', keyPrefix: 'AIza',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', models: [] },
  { name: 'OpenAI', host: 'api.openai.com', keyPrefix: 'sk-', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o-mini'] },
];
// Model không dùng để chat (giọng nói, lọc an toàn, nhúng…).
const NOT_CHAT = /whisper|tts|orpheus|guard|safeguard|embed|moderation|vision-only|audio|image/i;

const OPENAI = PROVIDERS[PROVIDERS.length - 1];

export function resolveProvider(env) {
  const key = env.AI_API_KEY || '';
  const fromKey = PROVIDERS.find((p) => key.startsWith(p.keyPrefix));
  const fromUrl = env.AI_BASE_URL && PROVIDERS.find((p) => env.AI_BASE_URL.includes(p.host));
  // render.yaml cũ đặt sẵn AI_BASE_URL = OpenAI: nếu khoá rõ ràng của nơi khác (gsk_, sk-or-, AIza…)
  // thì tin khoá, không gửi khoá Groq sang OpenAI.
  const overrideUrl = fromUrl === OPENAI && fromKey && fromKey !== OPENAI;
  const provider = (overrideUrl ? fromKey : fromUrl) || fromKey || OPENAI;
  const baseUrl = ((overrideUrl ? null : env.AI_BASE_URL) || provider.baseUrl).replace(/\/+$/, '');
  return { ...provider, baseUrl };
}

// AI_MODEL người dùng đặt; bỏ qua giá trị mặc định cũ "gpt-4o-mini" khi nhà cung cấp không phải OpenAI.
function configuredModel(env) {
  const m = env.AI_MODEL?.trim();
  if (!m) return null;
  if (m === 'gpt-4o-mini' && resolveProvider(env).name !== OPENAI.name) return null;
  return m;
}

// Model dùng khi chưa hỏi được danh sách (hiện ở nhãn dashboard ngay lúc khởi động).
export function guessModel(env) {
  return configuredModel(env) || resolveProvider(env).models[0] || 'tự chọn';
}

// Chưa đặt AI_MODEL: hỏi nhà cung cấp danh sách model khoá này dùng được, chọn theo thứ tự ưu tiên.
// Lưu kết quả 30 phút để không hỏi lại mỗi câu chat.
const modelCache = new Map();
const MODEL_CACHE_MS = 30 * 60000;
const cacheKeyFor = (env) => `${resolveProvider(env).baseUrl}|${(env.AI_API_KEY || '').slice(-6)}`;

// Model đang thực sự dùng, cho nhãn trên dashboard: model đã chọn gần nhất, chưa chọn thì đoán.
export function currentModel(env) {
  return configuredModel(env) || modelCache.get(cacheKeyFor(env))?.model || guessModel(env);
}

export async function pickModel(env, fetchImpl, now = Date.now()) {
  const fixed = configuredModel(env);
  if (fixed) return fixed;
  const provider = resolveProvider(env);
  const cacheKey = cacheKeyFor(env);
  const hit = modelCache.get(cacheKey);
  if (hit && now - hit.at < MODEL_CACHE_MS) return hit.model;

  let model = provider.models[0] ?? null;
  try {
    const res = await fetchImpl(`${provider.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${env.AI_API_KEY}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const body = await res.json();
      const ids = (body?.data ?? []).map((m) => m?.id).filter((id) => typeof id === 'string');
      model = provider.models.find((m) => ids.includes(m)) ?? ids.find((id) => !NOT_CHAT.test(id)) ?? model;
    }
  } catch {
    // Không hỏi được danh sách: dùng model ưu tiên của nhà cung cấp.
  }
  if (!model) throw new Error(`Chưa chọn được model cho ${provider.name}: hãy đặt AI_MODEL`);
  modelCache.set(cacheKey, { model, at: now });
  return model;
}

// Bị cắt vì hết giới hạn độ dài: bỏ phần câu dang dở ở cuối.
export function trimToSentence(text) {
  let end = -1;
  for (const m of text.matchAll(/[.!?…](?=[\s*"”)]|$)|\n/g)) end = m.index + (m[0] === '\n' ? 0 : 1);
  return end > text.length * 0.3 ? text.slice(0, end).trimEnd() : `${text.trimEnd()}…`;
}

async function callLlm(messages, ctx, env, fetchImpl, model) {
  const { baseUrl } = resolveProvider(env);
  const response = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY}` },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      // Model suy luận (gpt-oss) tính cả phần suy nghĩ ẩn vào giới hạn này: để thấp thì câu trả lời bị cắt ngang.
      max_tokens: 1200,
      ...(/gpt-oss/.test(model) ? { reasoning_effort: 'low' } : {}),
      messages: [{ role: 'system', content: buildSystemPrompt(ctx) }, ...messages.slice(-12)],
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) {
    // Ghi kèm lý do nhà cung cấp trả về (sai khoá, sai model, hết hạn mức…) để xem trong Logs của Render.
    const detail = await response.json().then((b) => b?.error?.message ?? '').catch(() => '');
    throw Object.assign(new Error(`LLM HTTP ${response.status}${detail ? `: ${String(detail).slice(0, 160)}` : ''}`), { status: response.status });
  }
  const data = await response.json();
  const choice = data?.choices?.[0];
  const reply = choice?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) throw new Error('LLM trả về rỗng');
  return choice.finish_reason === 'length' ? trimToSentence(reply.trim()) : reply.trim();
}

export async function answerChat(messages, ctx, { env = process.env, fetchImpl = fetch, logger = console } = {}) {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const intent = detectIntent(lastUser?.content ?? '');
  const suggestions = SUGGESTIONS[intent];

  if (env.AI_API_KEY) {
    try {
      const model = await pickModel(env, fetchImpl);
      let reply;
      try {
        reply = await callLlm(messages, ctx, env, fetchImpl, model);
      } catch (err) {
        // Model tự chọn bị gỡ hoặc đổi tên (404/400): bỏ lựa chọn đã lưu để lần sau chọn lại.
        if (!configuredModel(env) && (err.status === 404 || err.status === 400)) modelCache.clear();
        throw err;
      }
      return { reply, suggestions, mode: 'llm', engine: `LLM (${model})`, intent };
    } catch (err) {
      logger.warn?.(`[chat] LLM lỗi, chuyển sang trợ lý nội bộ: ${err.message}`);
      return {
        reply: localReply(intent, ctx),
        suggestions,
        mode: 'local',
        engine: LOCAL_ENGINE_LABEL,
        intent,
        notice: 'LLM tạm thời không phản hồi, câu trả lời đến từ trợ lý nội bộ.',
      };
    }
  }
  return { reply: localReply(intent, ctx), suggestions, mode: 'local', engine: LOCAL_ENGINE_LABEL, intent };
}
