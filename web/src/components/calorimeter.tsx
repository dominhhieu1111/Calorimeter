// Nhiệt lượng kế: chế độ đo (đo c nước / hiệu chuẩn bình), khối lượng bình, nhiệt độ phòng, ngưỡng cân bằng nhiệt.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError, restoreCalibration, setCalorimeter } from '../api';
import { fmt, fmtDuration, isNum } from '../format';
import { readPin, savePin } from '../pin';
import type { Calibration, Calorimeter, CalorimeterPatch, Dashboard, RunMode } from '../types';
import { Icon } from './Icon';
import { Segmented } from './layout';

const SAVED_KEY = 'nlk-calibration-v1';

// Bản giữ trong trình duyệt: máy chủ gói miễn phí khởi động lại là mất file cài đặt, khi đó gửi lại bản này.
function loadLocal(): Calibration | null {
  try {
    const c = JSON.parse(localStorage.getItem(SAVED_KEY) ?? 'null');
    return c && isNum(c.cb) && isNum(c.k) && isNum(c.mb) && isNum(c.at) ? c : null;
  } catch {
    return null;
  }
}

function storeLocal(c: Calibration) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(c));
  } catch {
    // localStorage bị chặn: chỉ còn bản trên máy chủ.
  }
}

const day = (ts: number) => new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const REASON_TEXT: Record<string, string> = {
  no_heat: 'Chờ cân bằng nhiệt rồi bật PTC để bắt đầu.',
  no_mass: 'Nhập khối lượng nước đã cân.',
  no_vessel: 'Nhập khối lượng bình.',
  no_calibration: 'Cần hiệu chuẩn bình trước.',
  dt_small: 'Nhiệt độ chưa tăng đủ, đun thêm.',
  unreliable: 'Số liệu không hợp lý: kiểm tra khối lượng, khuấy đều rồi đo lại.',
  heating: 'Đang đun. Tắt PTC rồi để đo tiếp 5 phút đoạn nguội.',
  cooling: 'Đang đo đoạn nguội.',
  cb_negative: 'C_b ra âm: Q tỏa bị đo thiếu, hoặc nước nóng không đều.',
  cb_large: 'C_b lớn bất thường: kiểm tra khối lượng nước, khuấy đều.',
};

// Bước đang làm, hiện ở thẻ Điều khiển và trang Thí nghiệm.
export function stageText(c: Calorimeter): string {
  const { stage, eq } = c;
  if (stage === 'heating') return 'Đang đun';
  if (stage === 'cooling') return `Đang đo đoạn nguội, còn ${fmtDuration(c.coolLeftSec)}`;
  if (stage === 'done') return 'Đã đo xong đoạn nguội';
  if (stage === 'ready') return `Đã cân bằng nhiệt, T₀ = ${fmt(eq.t0, 2)} °C`;
  const drift = isNum(eq.changeC) ? ` · đổi ${fmt(eq.changeC, 2)} °C (cần < ${fmt(c.thresholdC, 2)})` : '';
  return `Đang chờ cân bằng nhiệt · ${eq.heldSec}/${c.holdSec} s${drift}`;
}

export function StageLine({ cal }: { cal?: Calorimeter }) {
  if (!cal) return null;
  const ok = cal.stage === 'ready' || cal.stage === 'done';
  return (
    <p className={`stage-line stage-line--${cal.stage}`} role="status">
      <Icon name={ok ? 'check' : 'info'} size={14} /> {stageText(cal)}
    </p>
  );
}

export function CalorimeterForm({ data, refresh }: { data: Dashboard; refresh: () => void }) {
  const cal = data.meta.calorimeter;
  const id = useId();
  const [draft, setDraft] = useState({ mb: '', room: '', thr: '', hold: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<Calibration | null>(loadLocal);
  const tried = useRef(false);
  const saved = cal?.saved ?? null;

  useEffect(() => {
    if (!cal) return;
    const s = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
    setDraft({ mb: s(cal.vesselG), room: s(cal.roomC), thr: s(cal.thresholdC), hold: s(cal.holdSec) });
  }, [cal?.vesselG, cal?.roomC, cal?.thresholdC, cal?.holdSec]);

  useEffect(() => {
    if (!saved) return;
    storeLocal(saved);
    setLocal(saved);
  }, [saved?.at]);

  async function send(action: (pin: string | null) => Promise<unknown>, done: string) {
    let pin = readPin();
    if (data.meta.control.requiresPin && !pin) {
      pin = window.prompt('Nhập mã PIN')?.trim() || null;
      if (!pin) return;
    }
    setBusy(true);
    try {
      await action(pin);
      if (pin) savePin(pin);
      setMsg(done);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_control_pin') savePin(null);
      setMsg(err instanceof ApiError ? err.message : 'Không lưu được.');
    } finally {
      setBusy(false);
    }
  }
  const patch = (p: CalorimeterPatch, done: string) => send((pin) => setCalorimeter(p, pin), done);

  // Máy chủ chưa có c_b mà trình duyệt còn giữ: tự gửi lại một lần (khi không phải hỏi PIN).
  const canRestore = Boolean(cal) && !saved && local !== null;
  useEffect(() => {
    if (!canRestore || tried.current || (data.meta.control.requiresPin && !readPin())) return;
    tried.current = true;
    send((pin) => restoreCalibration(local!, pin), 'Đã nạp lại kết quả hiệu chuẩn lưu trên máy này.');
  }, [canRestore]);

  if (!cal) return null;

  const read = (text: string, min: number, max: number) => {
    const v = Number(text.replace(',', '.'));
    return text.trim() && Number.isFinite(v) && v >= min && v <= max ? v : null;
  };

  function submitVessel(e: FormEvent) {
    e.preventDefault();
    const mb = read(draft.mb, 10, 5000);
    const room = draft.room.trim() ? read(draft.room, 0, 60) : null;
    if (mb === null) return setMsg('Khối lượng bình: nhập từ 10 đến 5000 g.');
    if (draft.room.trim() && room === null) return setMsg('Nhiệt độ phòng: nhập từ 0 đến 60 °C, hoặc để trống.');
    patch({ vesselG: mb, roomC: room }, 'Đã lưu.');
  }

  function submitLimits(e: FormEvent) {
    e.preventDefault();
    const thr = read(draft.thr, 0.01, 1);
    const hold = read(draft.hold, 30, 600);
    if (thr === null || hold === null) return setMsg('Ngưỡng từ 0,01 đến 1 °C, thời gian từ 30 đến 600 giây.');
    patch({ thresholdC: thr, holdSec: hold }, 'Đã lưu ngưỡng cân bằng nhiệt.');
  }

  const input = (key: keyof typeof draft, label: string, unit: string, placeholder = '') => (
    <>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} type="text" inputMode="decimal" value={draft[key]} placeholder={placeholder}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
      <span>{unit}</span>
    </>
  );

  return (
    <div className="calorimeter">
      <div className="target-row water-row">
        <Segmented<RunMode> label="Chế độ đo" value={cal.mode}
          onChange={(mode) => mode !== cal.mode && !busy && patch({ mode }, mode === 'calibrate' ? 'Hiệu chuẩn bình: đổ nước, chờ cân bằng nhiệt rồi bật PTC.' : 'Đo c nước: đổ nước mới, chờ cân bằng nhiệt rồi bật PTC.')}
          options={[{ value: 'measure', label: 'Đo c nước' }, { value: 'calibrate', label: 'Hiệu chuẩn bình' }]} />
        <StageLine cal={cal} />
      </div>
      <form className="target-row water-form water-row" onSubmit={submitVessel} noValidate>
        {input('mb', 'Khối lượng bình', 'g', 'cân bình')}
        {input('room', 'Nhiệt độ phòng', '°C', '= T₀')}
        <button type="submit" className="btn btn--small" disabled={busy}>Lưu</button>
        <span className="water-note" role="status" aria-live="polite">{msg ?? (cal.roomC === null ? 'Để trống nhiệt độ phòng nếu nước đã để lâu ngoài phòng' : '')}</span>
      </form>
      <p className="calorimeter__saved">
        {saved ? (
          <>Hiệu chuẩn {day(saved.at)}: c_b = {fmt(saved.cb, 0)} J/(kg·K) · C_b = {fmt(saved.Cb, 0)} J/K · k = {fmt(saved.k, 2)} W/K{saved.noLoss ? ' (chưa thấy nước nguội)' : ''}</>
        ) : canRestore ? (
          <>Máy này còn kết quả hiệu chuẩn {day(local!.at)} (c_b = {fmt(local!.cb, 0)}).{' '}
            <button type="button" className="btn btn--small" disabled={busy}
              onClick={() => send((pin) => restoreCalibration(local!, pin), 'Đã nạp lại kết quả hiệu chuẩn.')}>Dùng lại</button></>
        ) : <b>{cal.mode === 'calibrate' ? 'Chưa có kết quả hiệu chuẩn.' : 'Cần hiệu chuẩn bình trước.'}</b>}
      </p>
      {cal.failed && (
        <p className="calorimeter__failed" role="alert">
          Lần hiệu chuẩn vừa rồi không dùng được. {REASON_TEXT[cal.failed.reason] ?? ''}{cal.failed.clipped ? ' Dòng chạm giới hạn đo 3,2 A: hạ điện áp nguồn.' : ''}
        </p>
      )}
      <details className="calorimeter__limits">
        <summary>Ngưỡng cân bằng nhiệt: dưới {fmt(cal.thresholdC, 2)} °C trong {cal.holdSec} giây</summary>
        <form className="target-row water-form water-row" onSubmit={submitLimits} noValidate>
          {input('thr', 'Thay đổi dưới', '°C')}
          {input('hold', 'trong', 'giây')}
          <button type="submit" className="btn btn--small" disabled={busy}>Lưu</button>
        </form>
      </details>
    </div>
  );
}
