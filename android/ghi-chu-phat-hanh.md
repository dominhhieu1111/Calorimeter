## App Android: Bình nhiệt lượng kế AIoT

Tải file `.apk` ở mục **Assets** bên dưới. Cần Android 7.0 trở lên và có Internet.

**Có gì mới (v1.14.0)**
- Chờ cân bằng nhiệt trước khi đo: nhiệt độ đổi dưới 0,05 °C trong 60 giây (chỉnh được) thì mới bật được PTC; T₀ là trung bình 30 giây cuối.
- Chế độ **Hiệu chuẩn bình** (trang Thí nghiệm): đun một lần riêng để tìm c_b, C_b và hệ số thất thoát k của bình, lưu lại kèm ngày.
- Chế độ **Đo c nước**: trừ nhiệt bình thu và nhiệt mất ra môi trường. Mọi ô, bảng và CSV dùng chung một công thức.
- Thêm ô khối lượng bình, nhiệt độ phòng; bảng và CSV có thêm m_b, c_b, k, Q bình thu, Q mất, c nước, sai số.
- Lần đầu dùng: nhập khối lượng bình, làm một lần hiệu chuẩn rồi mới đo c nước.

**Cài đặt**
1. Mở file `.apk` trên điện thoại.
2. Máy hỏi thì cho phép **cài ứng dụng từ nguồn này**. Google Play Protect có thể cảnh báo vì app không phát hành trên CH Play.
3. Mở app **Nhiệt lượng kế**. Lần đầu có thể chờ tới 1 phút do máy chủ miễn phí đang ngủ.

App mở bảng điều khiển của bình: xem nhiệt độ, U, I, P, khối lượng nước, biểu đồ, dự đoán AI và bật/tắt dây đốt (cần mã PIN).

**Cập nhật:** web đổi thì app tự đổi theo. Khi cài file `.apk` mới hơn, gỡ bản cũ trước.

**iPhone:** mở [trang web](https://binh-nhiet-luong-ke-fgrj.onrender.com) bằng Safari → Chia sẻ → **Thêm vào MH chính**.
