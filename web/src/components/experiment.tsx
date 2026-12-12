// Thẻ "Cân bằng nhiệt và nước đá": đo nhiệt độ cân bằng và nhiệt nóng chảy riêng của nước đá.
import { useId, useState, type FormEvent } from 'react';
import { ApiError, sendExperiment, type ExperimentCommand } from '../api';
import { fmt, fmtDuration, fmtSigned, isNum } from '../format';
import { readPin, savePin } from '../pin';
import type { Dashboard, Experiment } from '../types';
import { Icon } from './Icon';
import { Card, Segmented } from './layout';
import { UNITS, loadUnit, unitById } from './water';

type Kind = Experiment['type'];

// Nhiệt dung riêng theo sách giáo khoa, J/(kg·K).
const SUBSTANCES = [
  { id: 'nuoc', label: 'Nước', c: 4180 },
  { id: 'nhom', label: 'Nhôm', c: 880 },
  { id: 'thep', label: 'Thép', c: 460 },
  { id: 'dong', label: 'Đồng', c: 380 },
  { id: 'chi', label: 'Chì', c: 130 },
];
const STEPS: Record<Kind, string[]> = {
  mix: ['Chờ nhiệt độ nước trong bình đứng yên rồi bấm Bắt đầu.', 'Thả vật (hoặc đổ nước) vào, đậy nắp, khuấy đều.', 'Nhiệt độ đứng yên 1 phút thì máy tự chốt.'],
  ice: ['Dùng nước hơi ấm, nhiều gấp 4–5 lần nước đá. Chờ nhiệt độ đứng yên rồi bấm Bắt đầu.', 'Lau khô nước đá, thả vào bình, đậy nắp, khuấy đều.', 'Đá tan hết và nhiệt độ đứng yên 1 phút thì máy tự chốt.'],
};

const toNum = (s: string) => (s.trim() ? Number(s.replace(',', '.')) : NaN);
const kJ = (j: number) => fmt(j / 1000, 2);

interface Mass {
  text: string;
  unit: string;
}
const grams = (m: Mass) => Math.round(toNum(m.text) * unitById(m.unit).g * 10) / 10;

function MassField({ label, value, onChange }: { label: string; value: Mass; onChange: (m: Mass) => void }) {
  const id = useId();
  return (
    <div className="exp-field">
      <label htmlFor={id}>{label}</label>
      <div className="exp-field__row">
        <input id={id} inputMode="decimal" value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} />
        <select aria-label={`Đơn vị: ${label}`} value={value.unit} onChange={(e) => onChange({ ...value, unit: e.target.value })}>
          {UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
        </select>
      </div>
    </div>
  );
}

function TempField({ label, value, onChange }: { label: string; value: string; onChange: (s: string) => void }) {
  const id = useId();
  return (
    <div className="exp-field">
      <label htmlFor={id}>{label}</label>
      <div className="exp-field__row">
        <input id={id} inputMode="text" value={value} onChange={(e) => onChange(e.target.value)} />
        <span>°C</span>
      </div>
    </div>
  );
}

function Result({ exp }: { exp: Experiment }) {
  const r = exp.result!;
  if (exp.type === 'ice' && !isNum(r.lambda)) {
    return (
      <div className="empty"><Icon name="info" /> {r.note === 'not_melted'
        ? 'Nước vẫn gần 0 °C nên đá chưa tan hết. Làm lại với ít đá hơn hoặc nước ấm hơn.'
        : 'Nhiệt độ giảm quá ít so với lượng đá. Kiểm tra khối lượng đã nhập rồi làm lại.'}</div>
    );
  }
  return (
    <dl className="stats run-stats">
      <div><dt>Nhiệt độ cân bằng</dt><dd className="mono">{fmt(r.tEq, 2)} <small>°C</small></dd></div>
      {exp.type === 'mix' ? (
        <>
          <div><dt>Lý thuyết</dt><dd className="mono">{fmt(r.tTheory, 2)} <small>°C</small></dd></div>
          <div><dt>Sai lệch</dt><dd className="mono">{fmtSigned(r.diff, 2)} <small>°C</small></dd></div>
          <div><dt>{r.qWater >= 0 ? 'Nước tỏa' : 'Nước thu'}</dt><dd className="mono">{kJ(Math.abs(r.qWater))} <small>kJ</small></dd></div>
          <div><dt>{(r.qBody ?? 0) >= 0 ? 'Vật thu' : 'Vật tỏa'}</dt><dd className="mono">{kJ(Math.abs(r.qBody ?? 0))} <small>kJ</small></dd></div>
        </>
      ) : (
        <>
          <div><dt>λ đo được</dt><dd className="mono">{fmt(r.lambda! / 1e5, 2)} <small>·10⁵ J/kg</small></dd></div>
          <div><dt>λ chuẩn</dt><dd className="mono">3,34 <small>·10⁵ J/kg</small></dd></div>
          <div><dt>Sai số</dt><dd className="mono">{fmtSigned(r.errPct, 1)} <small>%</small></dd></div>
          <div><dt>Nước tỏa</dt><dd className="mono">{kJ(r.qWater)} <small>kJ</small></dd></div>
        </>
      )}
      {r.qel >= 50 && <div><dt>Dây đốt tỏa</dt><dd className="mono">{kJ(r.qel)} <small>kJ</small></dd></div>}
      <div><dt>T₁ của nước</dt><dd className="mono">{fmt(exp.t1, 2)} <small>°C</small></dd></div>
      <div><dt>Thời gian</dt><dd className="mono">{fmtDuration(exp.elapsedSec)}</dd></div>
    </dl>
  );
}

export function ExperimentCard({ data, refresh }: { data: Dashboard; refresh: () => void }) {
  const exp = data.experiment ?? null;
  const manual = data.meta.water?.manualG ?? null;
  const [kind, setKind] = useState<Kind>('mix');
  const [m1, setM1] = useState<Mass>(() => ({ text: manual !== null ? String(manual) : '', unit: manual !== null ? 'g' : loadUnit().id }));
  const [m2, setM2] = useState<Mass>(() => ({ text: '', unit: loadUnit().id }));
  const [bodyT, setBodyT] = useState('');
  const [iceT, setIceT] = useState('0');
  const [substance, setSubstance] = useState('nuoc');
  const [pinDraft, setPinDraft] = useState('');
  const [needPin, setNeedPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const substanceId = useId();
  const shown: Kind = exp?.type ?? kind;

  async function send(command: ExperimentCommand) {
    const pin = needPin && pinDraft.trim() ? pinDraft.trim() : readPin();
    if (data.meta.control.requiresPin && !pin) {
      setNeedPin(true);
      setMsg('Nhập mã PIN rồi bấm lại.');
      return;
    }
    setBusy(true);
    try {
      await sendExperiment(command, pin);
      if (pin) savePin(pin);
      setNeedPin(false);
      setPinDraft('');
      setMsg(null);
      refresh();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_control_pin') {
        savePin(null);
        setNeedPin(true);
      }
      setMsg(err instanceof ApiError ? err.message : 'Không gửi được lệnh.');
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const g1 = grams(m1);
    const g2 = grams(m2);
    const t2 = toNum(kind === 'mix' ? bodyT : iceT);
    if (!(g1 >= 50 && g1 <= 5000)) return setMsg('Nước trong bình phải từ 50 đến 5000 g.');
    if (!(g2 >= 5 && g2 <= 5000)) return setMsg(`${kind === 'mix' ? 'Khối lượng thả vào' : 'Nước đá'} phải từ 5 đến 5000 g.`);
    if (kind === 'mix') {
      if (!(t2 >= -30 && t2 <= 100)) return setMsg('Nhập nhiệt độ của vật từ −30 đến 100 °C.');
      return send({ action: 'start', type: 'mix', m1: g1, m2: g2, t2, c2: SUBSTANCES.find((s) => s.id === substance)!.c });
    }
    if (!(t2 >= -30 && t2 <= 0)) return setMsg('Nhiệt độ nước đá từ −30 đến 0 °C.');
    return send({ action: 'start', type: 'ice', m1: g1, m2: g2, t2 });
  };

  const pinField = needPin && (
    <input className="exp-pin" type="password" inputMode="numeric" autoComplete="off" aria-label="Mã PIN" placeholder="Mã PIN"
      value={pinDraft} onChange={(e) => setPinDraft(e.target.value)} autoFocus />
  );
  const note = <span className="exp-note" role="status" aria-live="polite">{msg}</span>;

  return (
    <Card id="can-bang-nhiet" title="Cân bằng nhiệt và nước đá" icon="thermo" className="span-12 run-card"
      actions={exp && <span className={`tag ${exp.result ? 'tag--success' : 'tag--warning'}`}>{exp.result ? 'ĐÃ XONG' : 'ĐANG ĐO'}</span>}>
      {exp ? (
        <>
          <p className="exp-note">
            {shown === 'mix' ? 'Nhiệt độ cân bằng' : 'Nhiệt nóng chảy riêng của nước đá'}: {fmt(exp.m1, 0)} g nước, thả vào {fmt(exp.m2, 0)} g{shown === 'ice' ? ' nước đá' : ''} ở {fmt(exp.t2, 1)} °C.
          </p>
          {exp.result ? <Result exp={exp} /> : (
            <dl className="stats run-stats">
              <div><dt>T₁ của nước</dt><dd className="mono">{fmt(exp.t1, 2)} <small>°C</small></dd></div>
              <div><dt>Nhiệt độ hiện tại</dt><dd className="mono">{fmt(data.live?.t, 2)} <small>°C</small></dd></div>
              <div><dt>Đã chạy</dt><dd className="mono">{fmtDuration(exp.elapsedSec)}</dd></div>
            </dl>
          )}
          {!exp.result && <p className="exp-note">Đang chờ nhiệt độ đứng yên 1 phút để tự chốt.</p>}
          <div className="run-actions">
            {pinField}
            {!exp.result && <button type="button" className="btn btn--small" disabled={busy} onClick={() => send({ action: 'finish' })}><Icon name="check" size={14} /> Chốt ngay</button>}
            <button type="button" className="btn btn--small btn--plain" disabled={busy} onClick={() => send({ action: 'clear' })}>{exp.result ? 'Làm lần mới' : 'Huỷ'}</button>
            {note}
          </div>
        </>
      ) : (
        <>
          <div><Segmented label="Chọn thí nghiệm" value={kind} onChange={(k) => { setKind(k); setMsg(null); }}
            options={[{ value: 'mix', label: 'Nhiệt độ cân bằng' }, { value: 'ice', label: 'Nhiệt nóng chảy nước đá' }]} /></div>
          <ol className="exp-steps">{STEPS[kind].map((s) => <li key={s}>{s}</li>)}</ol>
          <form className="run-card" onSubmit={submit} noValidate>
            <div className="exp-fields">
              <MassField label="Nước trong bình" value={m1} onChange={setM1} />
              {kind === 'mix' && (
                <div className="exp-field">
                  <label htmlFor={substanceId}>Chất thả vào</label>
                  <div className="exp-field__row">
                    <select id={substanceId} style={{ flex: 1 }} value={substance} onChange={(e) => setSubstance(e.target.value)}>
                      {SUBSTANCES.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.c} J/kg·K)</option>)}
                    </select>
                  </div>
                </div>
              )}
              <MassField label={kind === 'mix' ? 'Khối lượng thả vào' : 'Khối lượng nước đá'} value={m2} onChange={setM2} />
              {kind === 'mix'
                ? <TempField label="Nhiệt độ ban đầu của chất thả vào" value={bodyT} onChange={setBodyT} />
                : <TempField label="Nhiệt độ nước đá" value={iceT} onChange={setIceT} />}
            </div>
            <div className="run-actions">
              {pinField}
              <button type="submit" className="btn btn--small" disabled={busy}>Bắt đầu</button>
              {note}
            </div>
          </form>
        </>
      )}
    </Card>
  );
}
