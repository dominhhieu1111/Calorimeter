// Ước tính lượng nước bay hơi trong lúc đun và nhiệt mà hơi nước mang đi.
//
// Tốc độ bay hơi từ mặt nước (công thức kỹ thuật cho mặt nước lặng, không khí đứng yên):
//   ṁ = K · A · (x_s(T_nước) − x_kk)          (kg/s)
// x là độ ẩm tuyệt đối (kg hơi / kg không khí khô): x = 0,622 · p / (p_khí quyển − p),
// p_bh(T) theo công thức Magnus. Không khí phía trên lấy theo nhiệt độ ban đầu của nước (≈ nhiệt độ
// phòng) với độ ẩm tương đối 60 %.
// K mặc định = 25 kg/(m²·h) (mặt nước thoáng) × 0,25 vì bình đậy nắp, chỉ hở lỗ cảm biến: đây là
// số ước lượng; sau mỗi lần cân nước trước/sau khi đun, máy chủ tự chỉnh K theo lượng hao hụt thật.
// Mỗi kg hơi nước mang đi nhiệt hoá hơi L(T) ≈ 2,501·10⁶ − 2370·T (J/kg).
import { isNum } from './stats.js';

export const EVAP_K_DEFAULT = (25 / 3600) * 0.25; // kg/(m²·s) trên một đơn vị chênh độ ẩm tuyệt đối
const P_ATM = 101325; // Pa
const AIR_RH = 0.6;

// Áp suất hơi bão hoà (Pa), T theo °C.
export function pSat(T) {
  return 610.94 * Math.exp((17.625 * T) / (T + 243.04));
}

function humidityRatio(p) {
  return (0.622 * p) / (P_ATM - p);
}

// Nhiệt hoá hơi của nước (J/kg) ở nhiệt độ T (°C).
export function latentHeat(T) {
  return 2.501e6 - 2370 * T;
}

// Tốc độ bay hơi (kg/s). tWater, tAir: °C; areaCm2: diện tích mặt nước; k: hệ số K.
export function evapRate(tWater, tAir, areaCm2, k = EVAP_K_DEFAULT) {
  if (!isNum(tWater) || !isNum(tAir) || !isNum(areaCm2) || areaCm2 <= 0 || !isNum(k) || k <= 0) return 0;
  const xs = humidityRatio(pSat(tWater));
  const xa = humidityRatio(AIR_RH * pSat(tAir));
  return Math.max(0, k * (areaCm2 / 1e4) * (xs - xa));
}

// Chỉnh K sau khi cân: lượng hao hụt cân được / lượng ước tính. Giới hạn để một lần cân sai không làm hỏng hệ số.
export function calibrateK(k, estimatedG, measuredG) {
  if (!isNum(k) || !isNum(estimatedG) || !isNum(measuredG) || estimatedG < 0.3 || measuredG < 0) return k;
  const ratio = Math.min(20, Math.max(0.05, measuredG / estimatedG));
  return Math.min(EVAP_K_DEFAULT * 100, Math.max(EVAP_K_DEFAULT / 100, k * ratio));
}
