// Giữ web thức trên Render gói Free: gói này cho service ngủ sau khoảng 15 phút không có request từ ngoài vào.
// Cứ 10 phút máy chủ tự gọi /api/health qua địa chỉ công khai của chính nó (đi vòng qua Internet nên được tính là
// request từ ngoài). Chỉ giữ thức khi đang chạy: nếu đã ngủ thì phải có người mở trang mới dậy.
export const KEEP_AWAKE_MS = 10 * 60000;

// Trả hàm dừng, hoặc null khi không chạy trên Render (thiếu RENDER_EXTERNAL_URL) hay đã tắt bằng KEEP_AWAKE=off.
export function startKeepAwake({ env = process.env, fetchImpl = fetch, logger = console, everyMs = KEEP_AWAKE_MS } = {}) {
  const base = env.RENDER_EXTERNAL_URL?.replace(/\/+$/, '');
  if (!base || env.KEEP_AWAKE === 'off') return null;
  let failed = false;
  const ping = async () => {
    try {
      const res = await fetchImpl(`${base}/api/health`, {
        headers: { 'User-Agent': 'nhiet-luong-ke-keepawake' }, signal: AbortSignal.timeout(30000),
      });
      await res.arrayBuffer(); // đọc hết để trả kết nối
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (failed) logger.info('[thuc] Tự gọi lại được.');
      failed = false;
    } catch (err) {
      failed = true;
      logger.warn(`[thuc] Tự gọi không được: ${err.message}`);
    }
  };
  const timer = setInterval(ping, everyMs);
  timer.unref?.();
  logger.info(`[thuc] Tự gọi ${base} mỗi ${Math.round(everyMs / 60000)} phút để web không ngủ.`);
  return () => clearInterval(timer);
}
