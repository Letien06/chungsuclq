# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Tự gửi đơn MODK8

Trình chạy dùng Chrome trên máy của quản trị viên và số dư của tài khoản MODK8 đăng nhập trong cửa sổ đó. Từ thư mục dự án, có thể kiểm tra form bằng `npm --prefix backend run modk8:runner`.

1. Mở **Admin → Đơn MODK8 → Tự gửi đơn MODK8**. Nhập hạn mức theo đơn vị đồng và tạo mã kết nối.
2. Chạy `npm --prefix backend run modk8:runner -- --submit`. Dán mã kết nối trong Terminal, đăng nhập MODK8 trong cửa sổ mới và nhấn Enter để bắt đầu nhận đơn.
3. Giữ máy và cửa sổ Chrome mở. Dùng **Tắt tự gửi** trong Admin để thu hồi mã kết nối.

Trình chạy gửi các đơn đã thanh toán còn ở hàng chờ, kiểm tra giá hiển thị trước khi gửi và xác nhận qua lịch sử MODK8. Đơn đã bắt đầu xử lý thủ công hoặc chưa xác minh được lượt gửi cần đối soát trong Admin. Số vé thực nhận được ghi ở mục **Ghi nhận tiến độ**.
