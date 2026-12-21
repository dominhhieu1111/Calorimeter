import { clamp, fmt, isNum } from '../format';
import type { SceneState } from '../scene/CalorimeterScene';

// Hình tĩnh khi trình duyệt không hỗ trợ WebGL: vẫn thể hiện mực nước và màu theo nhiệt độ.
export function Fallback3D({ state }: { state: SceneState }) {
  const hFull = state.capMl / state.areaCm2;
  const top = Math.max(28.4, hFull * 1.06);
  const level = isNum(state.heightCm) ? clamp(state.heightCm / top, 0, 1) : 0;
  const k = isNum(state.tempC) ? clamp((state.tempC - 20) / 55, 0, 1) : 0;
  const hue = 205 - 185 * k; // xanh lạnh → cam nóng, cùng thang với cảnh 3D
  const cupTop = 70;
  const cupBottom = 330;
  const waterY = cupBottom - (cupBottom - cupTop) * level;
  const fullY = cupBottom - (cupBottom - cupTop) * (hFull / top);

  return (
    <div className="scene-fallback" role="img" aria-label={`Minh hoạ tĩnh: mực nước ${fmt(state.heightCm, 1)} cm, nhiệt độ ${fmt(state.tempC, 1)} °C`}>
      <svg viewBox="0 0 320 380" width="100%" height="100%">
        <rect x="70" y="50" width="180" height="295" rx="14" fill="#2b2622" />
        <rect x="88" y="62" width="144" height="276" rx="8" fill="#E7DCC8" />
        <rect x="104" y={cupTop} width="112" height={cupBottom - cupTop} rx="6" fill="rgba(255,255,255,.35)" stroke="#fff" strokeOpacity=".7" />
        <rect x="106" y={waterY} width="108" height={cupBottom - waterY} rx="4" fill={`hsl(${hue} 70% 52% / .8)`} />
        <line x1="100" x2="220" y1={fullY} y2={fullY} stroke="#F26722" strokeDasharray="5 4" strokeWidth="2" />
        <text x="226" y={fullY + 4} fill="#F2EFE9" fontSize="12">1,5 L</text>
        <rect x="60" y="38" width="200" height="14" rx="4" fill="#171513" />
        <rect x="100" y="10" width="120" height="28" rx="5" fill="#2b2622" />
      </svg>
      <p className="scene-fallback__note">Trình duyệt không hỗ trợ WebGL, đang hiển thị hình tĩnh.</p>
    </div>
  );
}
