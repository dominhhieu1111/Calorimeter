// Trang /cai-dat (mã QR trỏ tới đây): đưa cách cài đúng với máy đang mở lên đầu.
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './cai-dat.css';

const ua = navigator.userAgent;
// iPadOS tự xưng là Macintosh nhưng có màn cảm ứng.
const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const os = /Android/.test(ua) ? 'android' : ios ? 'ios' : 'pc';
document.getElementById(os)?.classList.add('mine');

// Chrome, Edge trên máy tính: cài bằng một nút khi trình duyệt cho phép.
const button = document.getElementById('install') as HTMLButtonElement;
if (os === 'pc') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    button.hidden = false;
    button.onclick = () => {
      button.hidden = true; // lời mời cài chỉ dùng được một lần
      void (e as Event & { prompt: () => Promise<void> }).prompt();
    };
  });
}
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {}); // không dùng pwa.ts để khỏi tải React
