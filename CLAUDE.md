# Bình nhiệt lượng kế thông minh (AIoT) — ghi chú cho Claude

Dự án KHKT (lĩnh vực Vật lí): bình đo nhiệt lượng tự đo U, I, P, nhiệt độ, lượng nước; tự tính nhiệt lượng
và **nhiệt dung riêng của nước**; theo dõi, điều khiển qua web/app; có trợ lý AI. Giao diện, tài liệu, log
đều bằng **tiếng Việt** (log Serial viết không dấu).

## Quy ước làm việc

- Làm xong thì **commit và push thẳng lên `main`**, không cần hỏi. Commit message tiếng Việt.
- **Không bao giờ commit**: `mqtt/firmware/binh_nuoc_mqtt/secrets.h`, `emqxsl-ca.crt`, `mqtt/server/.env`,
  `data/`. Không dán khoá/mật khẩu (MQTT, Groq, CONTROL_PIN) vào code, commit hay tài liệu.
- Không bịa số liệu đo trong báo cáo/slide. Số liệu thật đã có ở mục "Số liệu đo thật" bên dưới.
- Sửa `tft_ui.h` thì chép cùng nội dung sang `firmware/test_ina219_esp32/tft_ui.h` (hai bản phải giống nhau).
- Sau khi sửa: `npm test`, `npm run typecheck`, biên dịch firmware (lệnh ở dưới).

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `mqtt/firmware/binh_nuoc_mqtt/` | **Firmware chính** ESP32-S3: `binh_nuoc_mqtt.ino`, `tft_ui.h` (màn hình), `wifi_setup.h` (Wi-Fi), `secrets.h` (bí mật, không có trong git; mẫu: `secrets.h.example`) |
| `firmware/test_ina219_esp32/` | Firmware độc lập cũ (tự phát web, gửi HTTP `/api/ingest`), dùng chung `tft_ui.h` |
| `server/` | Máy chủ Node.js 22 + Express: `index.js`, `app.js` (API), `lib/*` |
| `web/src/` | Giao diện React + Vite, cài được thành app (PWA) |
| `test/` | Test `node --test` |
| `docs/so-do-dau-day.html` | Sơ đồ đấu dây (cũng đăng làm artifact "Sơ đồ đấu dây bình nhiệt lượng kế") |
| `mqtt/README.md` | Tài liệu chi tiết firmware MQTT, lệnh, cách đổi Wi-Fi, cấu hình Arduino |
| `render.yaml` | Blueprint Render (`autoDeploy: true`) |

## Phần cứng và chân (ESP32-S3 DevKitC-1, PSRAM 8 MB loại AP_3v3)

| Linh kiện | Chân | Ghi chú |
|---|---|---|
| INA219 (shunt 0,1 Ω, I2C 0x40) | SDA GPIO17, SCL GPIO18 | VCC 3V3; đo tối đa ±3,2 A; nối tiếp trên đường dây đốt |
| DS18B20 | DQ **GPIO7** | Điện trở 4,7 kΩ kéo DQ lên 3V3 |
| HC-SR04 (**đã tháo**, `USE_LEVEL_SENSOR 0`) | TRIG GPIO13, ECHO **GPIO12** | Lắp lại thì đặt `USE_LEVEL_SENSOR 1`; VCC **3V3**, ECHO nối thẳng |
| Relay 1 kênh | IN **GPIO5** | Kích mức thấp, open-drain (`HEATER_ACTIVE_HIGH 0`, jumper **L**); DC+ 5 V từ **LM2596S số 2 riêng** |
| Màn TFT ILI9341 2,4″ (SPI) | SCK 47, MOSI 39, CS 42, DC 40, RESET 41 | VCC, LED → **AMS1117 số 1** riêng (từ ray 5 V); SDO để trống; **không dùng cảm ứng** (`TFT_TOUCH 0`, 5 chân T_* để trống) |
| Nút BOOT | GPIO0 | Giữ 3 s: mở Wi-Fi cài đặt `BinhNuoc-XXXX`, trang 192.168.4.1 |

Tránh chân: 0/45/46 (strapping), 19/20 (USB), 43/44 (UART nạp), 26–37 (flash/PSRAM), 38/48 (LED RGB),
**4, 6 và 14 (đã hỏng)**.

**Nguồn và mạch dây đốt:**
```
Nguồn tổ ong 12 V ─► Relay COM ─► NO ─► INA219 VIN+ ─► VIN− ─► PTC 12 V ─► nguồn V−
Nguồn tổ ong ─► LM2596S số 2 (5,0–5,5 V) ─► chỉ relay DC+/DC− (relay 5 V), nối thẳng không qua ray
Nguồn tổ ong ─► LM2596 số 1 (5,3 V) ─► ray 5 V ─┬─► AMS1117 số 1 ─► màn TFT VCC, LED
                                               └─► AMS1117 số 2 ─► chân 3V3 ESP32 (chân 5V để trống) ─► INA219, DS18B20, HC-SR04
GND chung bắt buộc: V− nguồn tổ ong = GND ESP32 (thiếu thì INA219 báo U ≈ 1 V khi PTC tắt)
```
- PTC 12 V 30 W loại tự giữ 80 °C, điện trở nguội khoảng 10 Ω (≈ 1,2 A ở 12 V); dòng tụt khi PTC nóng là bình thường.
  Bản PTC 220 V (~3 kΩ) không dùng được.
- Mạch dây đốt không đi qua breadboard (dòng 1–3 A làm rơi áp, nóng lỗ cắm).
- Không có cầu chì (người dùng bỏ). LM2596 3,3 V cũ không dùng nữa (cấp thẳng vào 3V3 bị brownout khi phát Wi-Fi).
  Chân 3V3 chỉ nhận một nguồn (AMS1117 số 2): cắm USB để nạp thì rút phích tổ ong. LM2596 số 1 chỉnh 5,3 V (AMS1117 cần đầu vào
  ≥ ~4,5 V); LM2596S số 2 cho relay 5,0–5,5 V (relay 5 V chịu ≤ 6 V). Tụ: C1 470–1000 µF sát chân 3V3, C2 470 µF ở VCC màn, C3 470 µF trên ray 5 V.
  Sơ đồ: `docs/so-do-dau-day.html` (bước 1b, 1c, 1d, 4), ảnh `docs/so-do-nguon.png`, `docs/so-do-chan.png`.

## Firmware `binh_nuoc_mqtt`

- **2 task:** `loop()` (core 1) đọc cảm biến, luật an toàn, relay, vẽ màn 2 lần/giây; `networkTask` (core 0) Wi-Fi,
  NTP, MQTT TLS cổng 8883 (EMQX Serverless), có backoff khi mất mạng. Hai task trao đổi qua queue và biến atomic.
- **Gửi số liệu** mỗi `PUBLISH_INTERVAL_MS` = 2 s lên `binh_nuoc/data` (U, I, P, T, mực nước, heater_on/enabled,
  target, error, safety, rssi, ack). `binh_nuoc/status` retain + LWT online/offline.
- **`binh_nuoc/wifi`** (retain, khi vào broker, sau mỗi lần quét, mỗi 60 s): tên các mạng đã lưu/nạp sẵn + sóng +
  mạng đang dùng. **Không bao giờ gửi mật khẩu.**
- **Lệnh** `binh_nuoc/control` (JSON, có `id`, `ts`; lệch > 30 s thì bỏ): `on`, `off`, `set_target` (mốc tự ngắt 30–80 °C, lưu flash, null
  = bỏ; ngắt sớm theo quán tính nhiệt tự học để không vượt mốc, tắt hẳn chứ không giữ nhiệt), `cal_empty`, `cal_full`, `cal_height` (`value` = chiều cao cột nước đo bằng thước, 0,5–60 cm: cảm biến → đáy = d + chiều cao; web không dùng), `cal_volume` (`value` = số ml đang có, 50–1500; web: ô "Đang có … ml" cạnh nút Bình rỗng), `wifi_scan`, `wifi_connect` (`value` = tên mạng đã lưu; chờ 1,5 s rồi chuyển, không
  vào được thì quay về mạng mạnh nhất). Thiết bị trả `ack` trong bản tin data kế tiếp.
- **An toàn:** nước ≥ 85 °C tắt PTC, chỉ bật lại khi < 80 °C; mất DS18B20 thì khoá PTC; mất MQTT > 60 s thì tắt;
  relay tắt mà còn |dòng| > 0,1 A → `relay_stuck`, bật mà |dòng| < 50 mA → `no_current`; khởi động PTC luôn tắt.
  INA219 đấu ngược VIN+/VIN− (dòng âm ≥ 4 lần liên tiếp khi PTC bật) → tự đảo dấu I, P (lưu NVS `inarev`), màn báo
  "INA219 nguoc, da tu sua"; đấu lại đúng chiều thì tự bỏ.
- **Wi-Fi:** tối đa 8 mạng nạp sẵn trong `secrets.h` (`WIFI_SSID`, `WIFI_SSID_2`…`_8`) + 5 mạng lưu bằng Wi-Fi cài
  đặt (NVS); tự vào mạng đã biết có sóng mạnh nhất; mạng vào không được (sai mật khẩu 10 phút, không thấy 1 phút,
  quá giờ 2 phút) bị gác lại, thử mạng kế tiếp kể cả mạng không thấy trong lần quét. Đã có mạng thì giữ nguyên,
  không tự chuyển; rớt mạng mới tìm lại (mạng vừa rớt gác 30 s).
- **Màn:** không màn chào; vẽ từng khối vào bộ đệm rồi đẩy ra (chống nháy); chờ 300 ms trước khi khởi tạo màn và
  làm tươi cấu hình màn (gửi lại lệnh khởi tạo, không reset, không xoá nên không chớp) ở 0,4 s / 1,5 s / 3 s sau mỗi lần relay đổi trạng thái. Báo lỗi "Mat DS18B20
  (GPIO7)", ô "c do … J/kgK" (chỉ firmware độc lập tính được trên máy).
  Cắm nguồn mà màn trắng (màn lên áp chậm hơn ESP32): khởi tạo lại **cứng** ở 1,5 s và 4 s sau khi khởi động, sau đó
  cứ 5 s làm tươi mềm + tô lại các khe nền (`tftUiFillGaps`), nên màn trắng giữa chừng cũng tự hiện lại. Không có
  HC-SR04 thì ô bên phải hiện mốc tự ngắt (`TftData.hasLevel = false`).
- **HC-SR04** (mặc định tắt, `USE_LEVEL_SENSOR 0`: không đo, không báo mất sóng, lệnh cal_* trả `no_level`): trung vị các lần đo hợp lệ trong 1,5 s gần nhất (tối đa 9, cần ≥ 4 mẫu, hoặc ít hơn nhưng lệch số cũ ≤ 3 cm),
  bù tốc độ âm theo nhiệt độ nước, bỏ số < 2 cm hoặc > 150 cm, không lưu mốc "bình rỗng" < 8 cm; mất tiếng vọng
  < 5 s thì giữ số cũ. Không phát TRIG khi ECHO còn mức cao. Mỗi 10 s in `[HC-SR04] 10s: ping ok khong_len mat_vong
  ket_cao sai -> <chẩn đoán>` khi có lỗi.
- **Log** ra UART0 (cổng UART/COM) qua `LOG_PORT`, kể cả khi bật "USB CDC On Boot". Serial **115200**.

**Arduino:** board `ESP32S3 Dev Module` (gói esp32 3.3.x), PSRAM **`OPI PSRAM`** (QSPI báo lỗi `quad_psram`), USB CDC On Boot `Disabled`
(cắm cổng UART/COM), Upload Speed 460800 nếu nạp hay lỗi. Thư viện: Adafruit INA219 1.2.3, Adafruit GFX 1.13.0,
Adafruit ILI9341 1.7.0, OneWire 2.3.8, DallasTemperature 4.0.6, PubSubClient 2.8, ArduinoJson 7.4.3
(XPT2046_Touchscreen chỉ cần nếu bật lại cảm ứng).

Biên dịch kiểm tra bằng arduino-cli (đặt build path ra ngoài ổ C nếu ổ C gần đầy):
```
arduino-cli compile --fqbn esp32:esp32:esp32s3 --build-path <thư mục build> mqtt/firmware/binh_nuoc_mqtt
```
Cần `secrets.h` thật mới biên dịch được (thiếu thì `#error "Chua co secrets.h…"`).

## Máy chủ (`server/`)

- EMQX Serverless miễn phí (1 GB, 1 triệu phút kết nối/tháng): hết hạn mức thì broker trả `Server unavailable` (MQTT 5: `Quota exceeded`) cho mọi kết nối;
  `reconnectOnConnackError: true` để máy chủ tự vào lại, `broker.refused` để web/app báo đúng nguyên nhân (`brokerIssue`).
- `lib/mqtt.js`: nối EMQX, làm sạch bản tin data/status/wifi (chỉ giữ trường đã biết), `validateControl`
  (chỉ khoá `cmd`/`value`). `index.js` nối bridge → `service`.
- `lib/run.js`: tắt PTC rồi bật lại vẫn là cùng **lần đo** (Q, ΔT, c cộng tiếp); lần đo mới khi bấm "Lần đo mới" (`POST /api/runs/new`),
  khi đổi khối lượng nước lúc PTC tắt rồi bật lại, hoặc PTC tắt quá 15 phút (`NEW_RUN_OFF_MS`). **Mốc t = 0 và T₀ lấy lúc PTC bật lần đầu**, không phải lúc bấm nút (`runWaiting`: web hiện "Chờ bật PTC"). Q tỏa = ∫P·dt (bỏ qua khoảng mất dữ liệu > 30 s).
- `lib/heat.js`: **c đo = Q tỏa / (m·ΔT)**, `WATER_C = 4180`, chỉ tính khi ΔT ≥ 0,5 °C và nước ≥ 50 ml;
  sai số δ = (c − 4180)/4180. (Hiệu suất H đã bỏ, thay bằng c đo.)
- `lib/heatfit.js` (**c hiệu chỉnh**, hiện chính trên web, app, trợ lý). Đang đun: c = Q tỏa/(m·ΔT) (`heatRatio`), chưa trừ thất thoát, luôn ghi "tạm tính" (bản cũ ΣP/Σ(dT/dt) bỏ điểm dT/dt ≤ 0 nên c thấp giả tới 7 %: đừng dùng lại). Tắt PTC, nước qua
  đỉnh nhiệt độ ≥ 3 phút thì `lossRange`: chia đoạn nguội thành cửa sổ 2 phút (lệch 30 s), a = |dT/dt|/(T − T₀) từng cửa sổ, **lấy a = (cao nhất + thấp nhất)/2**, rồi
  H = Q tỏa/(ΔT tới đỉnh + a·∫(T − T₀)dt), k = H·a, c = (H − C_b)/m. Không trừ thêm bay hơi (a đã gồm). Tự bỏ đoạn nhiệt độ tụt ≥ 1 °C/30 s (đổ nước ra) và các
  cửa sổ đầu khi nước còn đang trộn. **Không được** tính thất thoát bằng Q tỏa − m·4180·ΔT (c luôn ra 4180, không còn là phép đo). C_b suy từ các lần đo chênh ≥ 150 g
  nước (`vesselFromRuns`), chưa có thì C_b = 0 nên c còn lệch dương. Coi phòng ≈ T₀: đun lại nước còn ấm thì lệch thêm. Bản v1.14.x (hiệu chuẩn bình `calorimetry.js`)
  đã bỏ vì đo thật ngày 30/12/2026 ra c_b = 860 sai, kéo c xuống 2738; xem lại ở tag v1.14.2. Số liệu hai lần đó: `test/fixtures/lan-do-30-12-2026.json` (c = 5283 và 4518).
- `lib/evaporation.js`: ước tính nước bay hơi theo thời gian thực ṁ = K·A·(x_s(T nước) − x_kk) (x: độ ẩm tuyệt đối,
  không khí lấy theo T₀ với 60 % ẩm), nhiệt hơi mang đi L(T) = 2,501·10⁶ − 2370·T. `run.js` cộng dồn `ev` (g), `qv` (J);
  **c thô = Q tỏa / (m_tb·ΔT)**, m_tb = m đầu − Δm/2; chỉ trừ Q bay hơi khi đã cân lại nước, số ước tính chỉ để xem. Nhập khối lượng cân lại sau khi đun (`POST /api/water/end`,
  ô "Sau khi đun" ở trang Thí nghiệm) thì dùng Δm thật và tự chỉnh K (lưu `data/settings.json`). K mặc định là ước lượng.
- `lib/service.js`: kho mẫu 24 h, chỉ trả số liệu tức thời khi ESP32 online (mô phỏng chỉ khi `SIMULATE=on`), **khối lượng nước nhập tay** (`setWaterMass`, lưu
  `data/settings.json`; **khối lượng chỉ lấy số cân nhập tay**; web không còn mực nước/thể tích (đã tháo HC-SR04), mô hình 3D vẽ mực nước từ khối lượng nhập (h = m/S); **bắt buộc có mới bật được PTC**, xem `missingInputs`), `runPoint` (số liệu tại mốc t), `device().wifi`.
- `lib/energy.js` (Q, c đo, khối lượng đang dùng), `anomaly.js` (luật cảnh báo, có `heat_loss` khi c đo > 2 × 4180),
  `regression.js` (dự đoán: hồi quy tuyến tính 15 phút), `chat.js` (Groq: Llama 3.3, dự phòng GPT-OSS; lỗi thì trợ lý
  nội bộ), `validate.js`.
- `lib/keepawake.js`: trên Render tự gọi `/api/health` của mình mỗi 10 phút để gói Free không ngủ (`KEEP_AWAKE=off` để tắt; chạy máy nhà thì không gọi).
- API chính: `GET /api/dashboard`, `/api/live`, `/api/run?sec=`, `POST /api/control` và `POST /api/water`
  (header `X-Control-PIN` khi có `CONTROL_PIN`), `POST /api/chat`, `POST /api/ingest` (HTTP, `DEVICE_KEY`).

## Web/app (`web/src/`)

3 trang (`layout.tsx`): **Tổng quan** (chỉ số, mô hình 3D, `ControlCard` bật/tắt PTC + mốc tự ngắt,
`StatusCard`, `WifiCard` chọn mạng cho ESP32), **Thí nghiệm** (`run.tsx`: ô nhập lượng nước — g, kg, lạng, ml, lít hoặc cm mực nước (× tiết diện bình), khung thời gian,
bảng mốc, CSV; biểu đồ; `EnergyCard` c hiệu chỉnh + c thô, k, C_bình), **Phân tích AI** (trang Mực nước và phần hiệu chuẩn đã bỏ cùng HC-SR04). Trợ lý AI: `assistant.tsx` (hiện
markdown đậm/mã). Giao diện đã lược bớt chữ thừa — giữ gọn khi sửa. Service worker cache tĩnh, không cache `/api`.

**Trang cài ứng dụng `/cai-dat`** (`web/cai-dat.html`, `web/src/cai-dat.ts`, `.css`): mã QR `web/public/qr-cai-dat.png` chứa cố định địa chỉ
`https://binh-nhiet-luong-ke-fgrj.onrender.com/cai-dat`; đổi tên miền thì phải tạo lại ảnh QR. Nút tải APK trỏ `releases/latest/download/NhietLuongKe-AIoT.apk`
(file tên cố định do `release-app.yml` đưa lên kèm file có số phiên bản).

## Lệnh

```
npm ci            # cài
npm test          # 89 test
npm run typecheck
npm run build     # typecheck + vite build ra dist/
npm start         # chạy server (SIMULATE=on để chạy dữ liệu giả)
```

## Deploy Render

Blueprint từ `render.yaml`, tự deploy khi push `main`. Biến môi trường phải tự nhập trên Render: `MQTT_URL`,
`MQTT_USERNAME`, `MQTT_PASSWORD` (user riêng của server trên EMQX), `MQTT_CA_CERT` (tuỳ), `CONTROL_PIN`,
`AI_API_KEY` (+ `AI_BASE_URL`, `AI_MODEL` tuỳ chọn). `DEVICE_KEY` Render tự sinh. ESP32 không gọi thẳng Render nên
đổi Render không cần nạp lại firmware.

## Số liệu đo thật (đã dùng trong báo cáo)

Một lần đun: nhiệt độ ~31 °C (14:13–14:16) → 38,42 °C lúc 14:24 → 40,10 °C lúc 14:27 → ~41 °C lúc 14:28
(đã đo 18 phút 08 giây); Q tỏa 20,89 kJ; điện năng 0,0058 kWh; công suất TB ~19 W; tăng ~0,56 °C/phút.
AI dự đoán lúc 38,38 °C: độ dốc 0,522 °C/phút, còn ~3,1 phút tới 40 °C — thực tế ~3 phút. Lần đó HC-SR04 mất sóng
nên chưa tính được c đo (chưa biết khối lượng nước).

## Việc còn dở / lỗi phần cứng đang gặp

- Màn trắng khi cắm nguồn: firmware 1.3.0 tự khởi tạo lại; cần thử trên mạch thật.
- Màn TFT chớp/tắt và INA219 mất I2C khi chạy nguồn tổ ong: nghi sụt nguồn 3,3 V/5 V, ray breadboard đứt giữa,
  thiếu GND chung → cấp 3,3 V riêng cho màn, thêm tụ, kiểm tra ESP32 có tự khởi động lại (log `[BOOT]` lặp).
- Relay không kêu: kiểm tra DC+ 5 V, DC− GND, IN đúng GPIO5, jumper L.
- Nạp code: máy này ESP32 là **COM4** (CH343); COM3 là Intel AMT. Mở đúng sketch trong repo này, không mở bản cũ
  `D:\khkt\binh_nuoc_mqtt` (IDE hay tự mở lại bản đó). Lỗi
  `Invalid head of packet` khi reset sau nạp thường vô hại.
