# LocalGPT Chats — Save ChatGPT conversations locally

Chrome extension giúp lưu bản sao các cuộc trò chuyện ChatGPT hoàn toàn trên máy, quản lý chúng trong Local Vault, kiểm tra trạng thái conversation gốc và tiếp tục chat từ bản backup local khi cần.

Phiên bản hiện có trong repository: v1.4.0 — Vault + Continue + Original status.

## Tính năng chính

- Save to Vault ngay trên trang chatgpt.com.
- Lưu nội dung conversation vào chrome.storage.local.
- Tự đánh dấu conversation thuộc This device sau khi lưu.
- Tự cập nhật bản local khi nội dung chat thay đổi.
- Phân biệt trạng thái bản gốc:
 - 🟢 Trên ChatGPT
 - 🟠 Chưa xác minh
 - 🔴 LOCAL BACKUP
- Check original để kiểm tra conversation gốc còn tồn tại hay không.
- Continue conversation từ lịch sử đã lưu trong Vault bằng một conversation ChatGPT mới.
- Export/import full backup dạng JSON.
- Không lấy cookie/token và không gửi nội dung chat sang server riêng.

## Cấu trúc repository

Mã nguồn extension hiện nằm trong thư mục:

text
localgpt-chats-v1.4.0-vault-status/


Các file chính:

text
localgpt-chats-v1.4.0-vault-status/
├── manifest.json
├── content.js
├── content.css
├── popup.html
├── popup.js
├── popup.css
├── vault.html
├── vault.js
├── vault.css
├── icons/
└── README.md


README chi tiết của phiên bản v1.4.0 nằm tại:

localgpt-chats-v1.4.0-vault-status/README.md

## Local Vault hoạt động như thế nào?

Khi mở một conversation trên ChatGPT, extension hiển thị nút Save to Vault. Sau khi lưu lần đầu, nút đổi thành Update Vault và dữ liệu local có thể tiếp tục được cập nhật khi chat thay đổi.

Vault lưu dữ liệu text có cấu trúc như role, nội dung message và metadata cần thiết; không lưu dưới dạng screenshot.

Nếu conversation gốc bị xóa sau khi đã được Save, bản local vẫn có thể đọc được trong Vault. Nếu chat đã bị xóa trước khi từng được lưu, extension không thể phục hồi nội dung chỉ từ conversation ID.

## Continue conversation từ Vault

Khi conversation gốc không còn, có thể mở bản đã lưu trong LocalGPT Vault, nhập câu hỏi mới và chọn Continue in ChatGPT.

Extension sẽ mở một New chat, đưa phần lịch sử local phù hợp vào context và gửi câu hỏi mới. Đây là một conversation mới dựa trên dữ liệu local, không phải khôi phục conversation ID cũ trên server ChatGPT.

## Quyền riêng tư

- Nội dung chat được lưu trong chrome.storage.local.
- Không dùng chrome.storage.sync.
- Không lấy cookie hoặc token ChatGPT.
- Không gửi nội dung sang server riêng.
- Có sử dụng unlimitedStorage để hỗ trợ lưu nhiều conversation dài.

> Local-only không đồng nghĩa với mã hóa. Người có quyền truy cập cùng máy, Chrome profile hoặc dữ liệu extension về lý thuyết vẫn có thể đọc dữ liệu Vault.

## Cài đặt

1. Tải hoặc clone repository này.
2. Mở thư mục localgpt-chats-v1.4.0-vault-status/.
3. Mở chrome://extensions trên Chrome.
4. Bật Developer mode.
5. Chọn Load unpacked.
6. Chọn thư mục localgpt-chats-v1.4.0-vault-status/.
7. Refresh https://chatgpt.com/.

Nếu đang nâng cấp từ bản cũ, nên Export full backup trước khi thay extension để tránh mất dữ liệu trong chrome.storage.local.

## Backup

Phiên bản hiện tại hỗ trợ Export full backup dạng JSON, bao gồm danh sách conversation, dữ liệu Vault và trạng thái bản gốc. Import vẫn hỗ trợ các backup cũ, nhưng backup chỉ có ID/URL sẽ không thể tự phục hồi lại nội dung message đã mất.

## Chi tiết phiên bản

Xem tài liệu đầy đủ tại:

localgpt-chats-v1.4.0-vault-status/README.md
