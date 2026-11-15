# Nạp số dư qua SePay

Webhook của Chung Sức Liên Quân dùng máy chủ Render và Firebase hiện tại.

**URL webhook** [https://chungsuclq-backend.onrender.com/api/payments/sepay/webhook](https://chungsuclq-backend.onrender.com/api/payments/sepay/webhook)

Khách đăng nhập Google, bấm **Nạp tiền**, chọn một mức nạp rồi bấm **Tạo mã QR**. Máy chủ tạo một khoản nạp gắn với tài khoản Google, số tiền và mã chuyển khoản riêng bắt đầu bằng `UNGHO`. QR giữ nguyên nội dung này. SePay báo đúng mã, đúng tiền và đúng tài khoản nhận thì ví được cộng một lần. Khách dùng số dư để thanh toán gói dịch vụ.

Khoản đã tạo có thể mở lại trong **Khoản nạp gần đây**. Các khoản sai số tiền hoặc chưa tìm được mã nằm trong **Admin → Giao dịch SePay → Chờ đối soát**. Với nội dung cũ dạng `UNGHO tên_người_dùng`, quản trị viên cần đối chiếu biên lai trước khi cộng thủ công. Các mã thanh toán đơn `CSLQ…` đã tạo trước đây vẫn được đối chiếu theo đơn cũ.

## 1. Cấu hình máy chủ Render

Các biến dưới đây nằm trong **Environment** của dịch vụ `chungsuclq-backend`. Để lấy khóa cho bước Bảo mật trên SePay, tìm hàng `SEPAY_WEBHOOK_SECRET` và bấm **Copy value**. [Mở Environment của dịch vụ](https://dashboard.render.com/web/srv-da3somv40ujc73ca331g/env)

| Biến | Giá trị |
| --- | --- |
| `SEPAY_TOPUP_MODE` | `admin` cho phép quản trị viên thử, `public` cho mọi khách đã đăng nhập, `off` tạm dừng tạo QR mới. Khi chưa đặt biến này, máy chủ đọc chế độ từ `SEPAY_CHECKOUT_MODE` đã có |
| `SEPAY_ORDER_CHECKOUT_MODE` | Mặc định `off` để ngừng tạo đơn chuyển khoản trực tiếp mới |
| `SEPAY_ACCOUNT_NUMBER` | Số tài khoản MBBank đầy đủ, lấy từ tài khoản SePay đã xác minh đuôi 8421. Giữ cả số 0 đầu |
| `SEPAY_ACCOUNT_NAME` | Tên chủ tài khoản đúng như SePay hiển thị |
| `SEPAY_WEBHOOK_SECRET` | Khóa HMAC riêng của dự án, cũng nhập ở bước Bảo mật trong SePay |

Nếu thiết lập lại máy chủ, tạo khóa ngẫu nhiên mới với ít nhất 32 ký tự và lưu cùng giá trị trên Render và SePay. Giữ khóa ngoài GitHub, chat, Vercel và các biến có tiền tố `VITE_`.

## 2. Thêm webhook trong SePay

Mở [Webhooks của SePay](https://my.sepay.vn/webhooks) ở chế độ Live và bấm **Thêm webhook**.

| Mục | Điền |
| --- | --- |
| **Cơ bản** | Tên `Chung Sức Liên Quân`. Dán URL ở đầu tài liệu. Chọn **Tiền vào** và **JSON**. Bật **Tự động gửi lại khi server trả lỗi** |
| **Tài khoản** | Chọn riêng **MBBank ••••8421**. Để trống bộ lọc tiền tố và tắt **Bỏ qua giao dịch không có mã**. Để bộ lọc tài khoản ảo trống khi nhận trực tiếp vào tài khoản MBBank |
| **Bảo mật** | Chọn **HMAC-SHA256** và dán giá trị `SEPAY_WEBHOOK_SECRET`. Nếu có lựa chọn mục đích, chọn **Xác thực thanh toán** |
| **Cảnh báo** | Chọn kênh có sẵn nếu muốn báo lỗi. Nếu bật, có thể giữ ngưỡng mặc định 3 lỗi liên tiếp |

Webhook **Chung Sức Liên Quân** trên SePay dùng chung cho mã nạp mới và mã đơn cũ. Do tài khoản ngân hàng được dùng chung, tiền vào của dịch vụ khác hoặc giao dịch thiếu mã cũng có thể xuất hiện ở **Chờ đối soát**. [Tạo webhook](https://developer.sepay.vn/vi/sepay-webhooks/tao-webhook) · [Xác thực HMAC](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc)

## 3. Thử một khoản nạp thật trước khi mở công khai

1. Giữ chế độ nạp ở `admin`. Trong SePay, dùng **⋮ → Gửi thử** để kiểm tra URL và khóa. Phản hồi thành công là HTTP `201`, `success: true`. Dữ liệu thử có ID 0 chỉ kiểm tra kết nối. [Hướng dẫn webhook SePay](https://docs.sepay.vn/tich-hop-webhooks.html)
2. Đăng nhập tài khoản Google quản trị trên [web Chung Sức](https://www.tiencoder.tech/). Bấm **Nạp tiền → 5.000đ → Tạo mã QR**. Kiểm tra số tiền, tài khoản MBBank đuôi 8421 và nội dung `UNGHO…` trên màn hình trước khi tự chuyển khoản.
3. Sau khi chuyển, kiểm tra cửa sổ nạp hiện **Đã cộng số dư**, số dư tăng đúng 5.000đ và **Admin → Giao dịch SePay** hiển thị cùng mã. Lịch sử gửi trên SePay phải có HTTP `201`.
4. Có thể chọn **Gửi lại** cùng giao dịch trong **Lịch sử gửi**. Số dư vẫn chỉ tăng một lần cho ID giao dịch đó.
5. Khi kết quả đúng, đặt `SEPAY_TOPUP_MODE=public` trên Render để mở cho khách đã đăng nhập. Đặt lại `off` để tạm dừng tạo khoản nạp mới. Webhook vẫn ghi nhận các khoản đã tạo khi còn cấu hình ngân hàng và khóa.

Nếu webhook chưa đến, kiểm tra **Lịch sử gửi** trên SePay. Render Free có thể mất khoảng một phút để thức dậy, nên bật retry và gửi lại thủ công nếu các lần gửi đều thất bại. Nếu Admin hiển thị **Chờ đối soát**, so sánh mã chuyển khoản, mã tham chiếu và số tiền thực nhận với biên lai trước khi xử lý với khách. [Retry của SePay](https://developer.sepay.vn/vi/sepay-webhooks/xu-ly-loi) · [Giới hạn Render Free](https://render.com/docs/free)

## Kiểm thử cục bộ

Chạy từ thư mục dự án với Firebase CLI và JDK 21 trở lên.

```powershell
firebase emulators:exec --only firestore,auth --project demo-chungsuclq "npm --prefix backend test"
```

Các kiểm thử tạo tài khoản và giao dịch trong Emulator, gọi HTTP qua Express rồi kiểm tra biên nhận, số dư, các lần gửi trùng và việc mua gói bằng số dư vừa nạp.
