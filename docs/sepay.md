# Thanh toán chuyển khoản SePay

Webhook của Chung Sức Liên Quân dùng máy chủ Render và Firebase hiện tại.

**URL webhook** [https://chungsuclq-backend.onrender.com/api/payments/sepay/webhook](https://chungsuclq-backend.onrender.com/api/payments/sepay/webhook)

Khách đăng nhập Google, chọn gói, nhập mã mời và bấm **Chuyển khoản qua SePay**. Máy chủ lưu giá và số vé theo gói trong Admin tại thời điểm đặt. Đơn nhiều mã mời có một QR cho toàn bộ đơn, sau đó mỗi mã được đưa vào hàng chờ riêng. Mã chuyển khoản có tiền tố `CSLQ` và 20 ký tự chữ số hoặc A–F.

## 1. Cấu hình máy chủ Render

Mở [Render Dashboard](https://dashboard.render.com/) → **chungsuclq-backend** → **Environment**. Thêm bốn biến sau và lưu để Render khởi động lại.

| Biến | Giá trị |
| --- | --- |
| `SEPAY_CHECKOUT_MODE` | `admin` để thử trên tài khoản Google quản trị |
| `SEPAY_ACCOUNT_NUMBER` | Số tài khoản MBBank đầy đủ, lấy từ tài khoản SePay đã xác minh đuôi 8421. Giữ cả số 0 đầu |
| `SEPAY_ACCOUNT_NAME` | Tên chủ tài khoản đúng như SePay hiển thị |
| `SEPAY_WEBHOOK_SECRET` | Khóa HMAC riêng của dự án, cũng nhập ở bước Bảo mật trong SePay |

Nếu dùng Windows và đã có tệp cục bộ `backend/.env.sepay.local`, chạy lệnh sau trong thư mục dự án rồi dán vào **Add from .env** trên Render.

```powershell
Get-Content -Raw backend/.env.sepay.local | Set-Clipboard
```

Để sao chép riêng khóa HMAC cho SePay mà không in ra terminal:

```powershell
(Get-Content backend/.env.sepay.local | Where-Object { $_ -like 'SEPAY_WEBHOOK_SECRET=*' }) -replace '^SEPAY_WEBHOOK_SECRET=', '' | Set-Clipboard
```

Nếu thiếu tệp cục bộ, dùng chức năng tạo Secret Key trong SePay hoặc tạo chuỗi ngẫu nhiên 32 byte bằng Node.js. Lưu cùng một giá trị ở SePay và Render. Giữ khóa ngoài GitHub, chat, Vercel và các biến có tiền tố `VITE_`.

## 2. Thêm webhook trong SePay

Mở [Webhooks của SePay](https://my.sepay.vn/webhooks) ở chế độ Live và bấm **Thêm webhook**.

| Mục | Điền |
| --- | --- |
| **Cơ bản** | Tên `Chung Sức Liên Quân`. Dán URL ở đầu tài liệu. Chọn **Tiền vào** và **JSON**. Bật **Tự động gửi lại khi server trả lỗi** |
| **Tài khoản** | Chọn riêng **MBBank ••••8421**. Để trống bộ lọc tiền tố và tắt **Bỏ qua giao dịch không có mã**. Để bộ lọc tài khoản ảo trống khi nhận trực tiếp vào tài khoản MBBank |
| **Bảo mật** | Chọn **HMAC-SHA256** và dán giá trị `SEPAY_WEBHOOK_SECRET`. Nếu có lựa chọn mục đích, chọn **Xác thực thanh toán** |
| **Cảnh báo** | Chọn kênh có sẵn nếu muốn báo lỗi. Nếu bật, có thể giữ ngưỡng mặc định 3 lỗi liên tiếp |

Giữ webhook `dautoiec` hiện có. Do tài khoản ngân hàng được dùng chung, tiền vào của dịch vụ khác hoặc giao dịch thiếu mã cũng có thể xuất hiện ở **Chờ đối soát**. Chỉ giao dịch khớp mã `CSLQ`, đúng số tiền và đúng tài khoản nhận mới mở hàng chờ Chung Sức. [Tạo webhook](https://developer.sepay.vn/vi/sepay-webhooks/tao-webhook) · [Xác thực HMAC](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc)

## 3. Thử một đơn thật trước khi mở công khai

1. Giữ `SEPAY_CHECKOUT_MODE=admin`. Trong SePay, dùng **⋮ → Gửi thử** để kiểm tra URL và khóa. Phản hồi thành công là HTTP `201`, `success: true`. Dữ liệu thử có ID 0 chỉ kiểm tra kết nối. [Hướng dẫn webhook SePay](https://docs.sepay.vn/tich-hop-webhooks.html)
2. Đăng nhập tài khoản Google quản trị trên [web Chung Sức](https://www.tiencoder.tech/). Chọn **38 vé nhảy lẻ**, hiện là **5.000đ**, nhập mã mời sự kiện của bạn và chọn **Chuyển khoản qua SePay**. Kiểm tra số tiền, tên người nhận, tài khoản đuôi 8421 và mã `CSLQ…` trên màn hình trước khi tự chuyển khoản.
3. Sau khi chuyển, đối chiếu **Đã thanh toán** trong lịch sử đơn với **Admin → Giao dịch SePay → Đã khớp**. Kiểm tra **Lịch sử gửi** trong SePay có HTTP `201`, rồi theo dõi tiến độ vé của đúng mã mời.
4. Có thể chọn **Gửi lại** cùng giao dịch trong **Lịch sử gửi**. Admin vẫn chỉ có một biên nhận cho ID giao dịch đó và đơn không được đưa vào hàng chờ thêm lần nữa. Đã có kiểm thử giả lập cho trường hợp chuyển thiếu, thừa và sai mã.
5. Khi kết quả đúng, đổi `SEPAY_CHECKOUT_MODE=public` trên Render để mở cho khách đã đăng nhập. Đổi lại thành `off` nếu cần ngừng tạo đơn chuyển khoản mới. Webhook vẫn xét các đơn đã tạo khi còn cấu hình ngân hàng và khóa.

Nếu webhook chưa đến, kiểm tra **Lịch sử gửi** trên SePay. Render Free có thể mất khoảng một phút để thức dậy, nên bật retry và gửi lại thủ công nếu các lần gửi đều thất bại. Nếu Admin hiển thị **Chờ đối soát**, so sánh mã chuyển khoản, mã tham chiếu và số tiền thực nhận với biên lai trước khi xử lý với khách. [Retry của SePay](https://developer.sepay.vn/vi/sepay-webhooks/xu-ly-loi) · [Giới hạn Render Free](https://render.com/docs/free)

## Kiểm thử cục bộ

Chạy từ thư mục dự án với Firebase CLI và JDK 21 trở lên.

```powershell
firebase emulators:exec --only firestore,auth --project demo-chungsuclq "npm --prefix backend test"
```

Các kiểm thử tạo tài khoản và giao dịch trong Emulator, gọi HTTP qua Express và xác minh Firestore đã lưu đúng biên nhận, trạng thái thanh toán và hàng chờ.
