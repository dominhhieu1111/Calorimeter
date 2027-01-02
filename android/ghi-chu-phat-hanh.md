## App Android: Bình nhiệt lượng kế AIoT

Tải file `.apk` ở mục **Assets** bên dưới. Cần Android 7.0 trở lên và có Internet.

**Có gì mới (v1.15.5)**
- Có trang cài ứng dụng kèm mã QR: https://binh-nhiet-luong-ke-fgrj.onrender.com/cai-dat (Android, iPhone, máy tính).

**Bản v1.15.4**
- Mốc t bắt đầu từ 0 đúng lúc PTC bật, không còn tính từ lúc bấm "Lần đo mới". T₀ cũng lấy lúc PTC bật. Chưa bật PTC thì app hiện "Chờ bật PTC".

**Bản v1.15.3**
- Bảng mốc đã ghi và file CSV có thêm cột m: khối lượng nước (g) của từng lần đo.

**Bản v1.15.2**
- Máy chủ tự vào lại broker sau khi bị từ chối (hết hạn mức), danh sách mạng và số liệu tự hiện lại.
- Khi broker MQTT (EMQX) hết hạn mức hoặc đang dừng, app báo đúng nguyên nhân ở thẻ Kết nối mạng, nút bật PTC và thanh trên cùng, không còn ghi nhầm là thiết bị offline.

**Bản v1.15.1**
- Sửa lỗi c và sai số bị âm giả lúc đang đun khi nước trộn không đều.
- Lúc đang đun, c tính thẳng bằng Q tỏa / (m·ΔT) và ghi "tạm tính". Tắt PTC, khuấy đều, để nguội khoảng 5 phút thì có kết quả đã trừ thất thoát.
- Không còn trừ nhiệt bay hơi ước tính vào c. Nước nóng chưa đều thì app nhắc khuấy.

**Cài đặt**
1. Mở file `.apk` trên điện thoại.
2. Máy hỏi thì cho phép **cài ứng dụng từ nguồn này**. Google Play Protect có thể cảnh báo vì app không phát hành trên CH Play.
3. Mở app **Nhiệt lượng kế**. Lần đầu có thể chờ tới 1 phút do máy chủ miễn phí đang ngủ.

App mở bảng điều khiển của bình: xem nhiệt độ, U, I, P, khối lượng nước, biểu đồ, dự đoán AI và bật/tắt dây đốt (cần mã PIN).

**Cập nhật:** web đổi thì app tự đổi theo. Khi cài file `.apk` mới hơn, gỡ bản cũ trước.

**iPhone:** mở [trang web](https://binh-nhiet-luong-ke-fgrj.onrender.com) bằng Safari → Chia sẻ → **Thêm vào MH chính**.
