// Ô chọn dùng chung, thay <select> mặc định của trình duyệt (trên Android là hộp xám che cả màn hình).
// Menu nhỏ bung ngay cạnh nút, có dấu chọn; dùng được bằng bàn phím và trình đọc màn hình (listbox).
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface SelectOption {
  value: string;
  label: string;
  short?: string; // chữ trên nút khi label dài
  hint?: string; // chữ mờ bên phải dòng
}

const GAP = 6;
const EDGE = 12; // cách mép màn hình

export function Select({ value, options, onChange, label, id, className = '', style }: {
  value: string; options: SelectOption[]; onChange: (value: string) => void; label?: string; id?: string; className?: string; style?: CSSProperties;
}) {
  const uid = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<CSSProperties & { up?: boolean }>({ visibility: 'hidden' });
  const selected = options.find((o) => o.value === value) ?? options[0];

  function show() {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setPos({ visibility: 'hidden' });
    setOpen(true);
  }
  function close(focus = true) {
    setOpen(false);
    if (focus) button.current?.focus({ preventScroll: true });
  }
  function pick(v: string) {
    close();
    if (v !== value) onChange(v);
  }

  // Đặt menu dưới nút, thiếu chỗ thì bung lên trên; không tràn mép màn hình. Trang cuộn hoặc đổi cỡ
  // (bàn phím điện thoại thu lại lúc mở menu) thì đặt lại chỗ; nút ra khỏi màn hình mới đóng.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!button.current || !list.current) return;
      const b = button.current.getBoundingClientRect();
      if (b.bottom < 0 || b.top > window.innerHeight) return setOpen(false);
      const width = Math.max(b.width, list.current.offsetWidth);
      const height = list.current.scrollHeight + 2;
      const below = window.innerHeight - b.bottom - GAP - EDGE;
      const above = b.top - GAP - EDGE;
      const up = below < height && above > below;
      const left = Math.min(Math.max(EDGE, b.right - width), Math.max(EDGE, window.innerWidth - width - EDGE));
      setPos({ left, minWidth: b.width, maxHeight: up ? above : below, up, ...(up ? { bottom: window.innerHeight - b.top + GAP } : { top: b.bottom + GAP }) });
    };
    const onScroll = (e: Event) => { if (!list.current?.contains(e.target as Node)) place(); };
    place();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  // Lấy tiêu điểm sau khi menu đã có chỗ (đang visibility: hidden thì không nhận được tiêu điểm).
  const placed = open && pos.visibility !== 'hidden';
  useEffect(() => {
    if (placed) list.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function onKey(e: KeyboardEvent) {
    const last = options.length - 1;
    const move = { ArrowDown: Math.min(last, active + 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last }[e.key];
    if (move !== undefined) setActive(move);
    else if (e.key === 'Enter' || e.key === ' ') pick(options[active].value);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') return close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const { up, ...menuStyle } = pos;
  return (
    <>
      <button ref={button} id={id} type="button" className={`select ${open ? 'is-open' : ''} ${className}`} style={style}
        aria-haspopup="listbox" aria-expanded={open} aria-label={label ? `${label}: ${selected.label}` : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(); } }}>
        <span>{selected.short ?? selected.label}</span>
        <Icon name="chevron" size={14} />
      </button>
      {open && createPortal(
        <>
          <div className="select-backdrop" onClick={() => close()} aria-hidden="true" />
          <ul ref={list} role="listbox" tabIndex={-1} className={`select-menu ${up ? 'select-menu--up' : ''}`} style={menuStyle}
            aria-label={label ?? 'Chọn'} aria-activedescendant={`${uid}-${active}`} onKeyDown={onKey}>
            {options.map((o, k) => (
              <li key={o.value} id={`${uid}-${k}`} role="option" aria-selected={o.value === value}
                className={k === active ? 'is-active' : ''} onPointerMove={() => k !== active && setActive(k)} onClick={() => pick(o.value)}>
                <span className="select-menu__label">{o.label}</span>
                {o.hint && <span className="select-menu__hint">{o.hint}</span>}
                <span className="select-menu__check">{o.value === value && <Icon name="check" size={16} />}</span>
              </li>
            ))}
          </ul>
        </>,
        document.body,
      )}
    </>
  );
}
