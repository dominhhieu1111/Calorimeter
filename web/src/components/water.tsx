// Ô nhập khối lượng nước (g), dùng ở thẻ Điều khiển PTC và trang Thí nghiệm.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { ApiError, setEndMass, setWaterMass } from '../api';
import { fmt } from '../format';
import { readPin, savePin } from '../pin';
import type { Dashboard } from '../types';
import { Icon } from './Icon';
import { Select } from './Select';

// Đơn vị để nhập; máy chủ luôn lưu bằng gam. Nước: 1 ml ≈ 1 g.
export const UNITS = [
  { id: 'g', label: 'g', hint: 'gam', g: 1 },
  { id: 'kg', label: 'kg', hint: '1000 g', g: 1000 },
  { id: 'lang', label: 'lạng', hint: '100 g', g: 100 },
  { id: 'ml', label: 'ml', hint: '≈ 1 g', g: 1 },
  { id: 'l', label: 'lít', hint: '≈ 1000 g', g: 1000 },
];
export const unitOptions = (units: { id: string; label: string; hint: string }[]) => units.map((u) => ({ value: u.id, label: u.label, hint: u.hint }));
const UNIT_KEY = 'nlk-water-unit';
const MIN_G = 50;
const MAX_G = 5000;

export const unitById = (id: string | null) => UNITS.find((u) => u.id === id) ?? UNITS[0];
const inUnit = (g: number, unitG: number) => String(Number((g / unitG).toFixed(3)));

// Nhập theo mực nước đo bằng thước (cm) thay cho cân: đổi ra gam theo tiết diện bình. Cân vẫn chính xác hơn.
const CM_UNIT = { id: 'cm', label: 'cm', hint: 'mực nước', g: 0 };

function loadFormUnit() {
  try {
    return localStorage.getItem(UNIT_KEY) === 'cm' ? CM_UNIT : loadUnit();
  } catch {
    return UNITS[0];
  }
}

export function loadUnit() {
  try {
    return unitById(localStorage.getItem(UNIT_KEY));
  } catch {
    return UNITS[0];
  }
}

// Lượng nước nhập tay (cân, đong hoặc đo mực nước bằng thước) dùng tính Q thu và c đo. Bắt buộc có trước khi bật PTC.
export function WaterForm({ data, className = '', onSaved }: { data: Dashboard; className?: string; onSaved?: () => void }) {
  const id = useId();
  const water = data.meta.water;
  const manual = water?.manualG ?? null;
  // Bình hình trụ: 1 cm mực nước = S cm³ ≈ S gam (S: tiết diện trong của bình).
  const area = data.device.vessel.areaCm2;
  const units = [...UNITS, CM_UNIT];
  const factor = (u: { id: string; g: number }) => (u.id === 'cm' ? area : u.g);
  const [unit, setUnit] = useState(loadFormUnit);
  const ug = factor(unit);
  const [draft, setDraft] = useState(manual !== null ? inUnit(manual, ug) : '');
  const [pinDraft, setPinDraft] = useState('');
  const [needPin, setNeedPin] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(manual !== null ? inUnit(manual, ug) : '');
    setMsg(null);
    // Chỉ chạy khi số đã lưu đổi; đổi đơn vị do changeUnit xử lý.
  }, [manual]);

  // Ô đang hiện đúng số đã lưu thì quy đổi sang đơn vị mới; số vừa gõ dở thì giữ nguyên.
  function changeUnit(nextId: string) {
    const next = units.find((u) => u.id === nextId) ?? UNITS[0];
    if (manual !== null && draft === inUnit(manual, ug)) setDraft(inUnit(manual, factor(next)));
    setUnit(next);
    setMsg(null);
    try {
      localStorage.setItem(UNIT_KEY, next.id);
    } catch {
      // localStorage bị chặn: chỉ nhớ đơn vị trong phiên này
    }
  }

  async function save(g: number | null) {
    const pin = needPin && pinDraft.trim() ? pinDraft.trim() : readPin();
    if (data.meta.control.requiresPin && !pin) {
      setNeedPin(true);
      setMsg('Nhập mã PIN rồi bấm Lưu.');
      return;
    }
    setBusy(true);
    try {
      await setWaterMass(g, pin);
      if (pin) savePin(pin);
      setNeedPin(false);
      setPinDraft('');
      setMsg(g === null ? 'Đã xoá khối lượng nước.' : `Đã lưu ${g} g.`);
      onSaved?.();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_control_pin') {
        savePin(null);
        setNeedPin(true);
      }
      setMsg(err instanceof ApiError ? err.message : 'Không lưu được.');
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g = Number(draft.replace(',', '.')) * ug;
    if (!draft.trim() || !Number.isFinite(g) || g < MIN_G || g > MAX_G) {
      setMsg(`Nhập từ ${fmt(MIN_G / ug, ug === 1 ? 0 : ug === 100 ? 1 : 2)} đến ${fmt(MAX_G / ug, 0)} ${unit.id === 'cm' ? 'cm' : unit.label}.`);
      return;
    }
    save(Math.round(g));
  };

  return (
    <form className={`target-row water-form ${className}`} onSubmit={submit} noValidate>
      <label htmlFor={id}><Icon name="drop" size={16} /> Lượng nước</label>
      <input id={id} type="number" inputMode="decimal" min={MIN_G / ug} max={MAX_G / ug} step="any" value={draft}
        placeholder={unit.id === 'cm' ? 'đo bằng thước' : 'cân trước'} onChange={(e) => setDraft(e.target.value)} />
      <Select label="Đơn vị" value={unit.id} onChange={changeUnit} options={unitOptions(units)} />
      {needPin && (
        <input type="password" inputMode="numeric" autoComplete="off" aria-label="Mã PIN" placeholder="PIN"
          value={pinDraft} onChange={(e) => setPinDraft(e.target.value)} autoFocus />
      )}
      <button type="submit" className="btn btn--small" disabled={busy}>Lưu</button>
      {manual !== null && (
        <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => save(null)}>Xoá</button>
      )}
      <span className="water-note" role="status" aria-live="polite">
        {msg ?? (manual !== null ? `Đang dùng ${manual} g · mực nước ≈ ${fmt(manual / area, 1)} cm` : 'Bắt buộc nhập để bật PTC')}
      </span>
    </form>
  );
}

// Cân lại nước sau khi đun: lượng hao hụt là nước bay hơi thật, dùng để tính c đo của lần này
// và tự chỉnh hệ số bay hơi cho các lần sau.
export function EndMassForm({ data, className = '' }: { data: Dashboard; className?: string }) {
  const id = useId();
  const water = data.meta.water;
  const start = water?.manualG ?? null;
  const saved = water?.endG ?? null;
  const [draft, setDraft] = useState(saved !== null ? String(saved) : '');
  const [pinDraft, setPinDraft] = useState('');
  const [needPin, setNeedPin] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(saved !== null ? String(saved) : '');
    setMsg(null);
  }, [saved]);

  async function save(g: number | null) {
    const pin = needPin && pinDraft.trim() ? pinDraft.trim() : readPin();
    if (data.meta.control.requiresPin && !pin) {
      setNeedPin(true);
      setMsg('Nhập mã PIN rồi bấm Lưu.');
      return;
    }
    setBusy(true);
    try {
      await setEndMass(g, pin);
      if (pin) savePin(pin);
      setNeedPin(false);
      setPinDraft('');
      setMsg(g === null ? 'Đã xoá.' : start !== null ? `Bay hơi ${fmt(start - g, 1)} g` : 'Đã lưu.');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_control_pin') {
        savePin(null);
        setNeedPin(true);
      }
      setMsg(err instanceof ApiError ? err.message : 'Không lưu được.');
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g = Number(draft.replace(',', '.'));
    if (!draft.trim() || !Number.isFinite(g) || g < 10 || g > 5000) {
      setMsg('Nhập khối lượng nước cân được sau khi đun (g).');
      return;
    }
    if (start !== null && g > start) {
      setMsg(`Phải nhỏ hơn hoặc bằng khối lượng trước khi đun (${start} g).`);
      return;
    }
    save(Math.round(g * 10) / 10);
  };

  return (
    <form className={`target-row water-form ${className}`} onSubmit={submit} noValidate>
      <label htmlFor={id} title="Cân lại nước sau khi đun để tính lượng bay hơi thật"><Icon name="drop" size={16} /> Sau khi đun</label>
      <input id={id} type="number" inputMode="decimal" min={10} max={5000} step="any" value={draft}
        placeholder={start !== null ? String(start) : ''} disabled={start === null} onChange={(e) => setDraft(e.target.value)} />
      <span>g</span>
      {needPin && (
        <input type="password" inputMode="numeric" autoComplete="off" aria-label="Mã PIN" placeholder="PIN"
          value={pinDraft} onChange={(e) => setPinDraft(e.target.value)} autoFocus />
      )}
      <button type="submit" className="btn btn--small" disabled={busy || start === null}>Lưu</button>
      {saved !== null && (
        <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => save(null)}>Xoá</button>
      )}
      <span className="water-note" role="status" aria-live="polite">
        {msg ?? (start === null ? 'Nhập khối lượng trước khi đun trước' : saved !== null ? `Bay hơi ${fmt(start - saved, 1)} g (đã cân)` : 'Không bắt buộc: cân lại để biết lượng bay hơi thật')}
      </span>
    </form>
  );
}
