# LocalGPT Chats v1.4.0 — Vault + Continue + Original status

Chrome extension để lọc chat theo Chrome profile, **lưu bản sao nội dung hoàn toàn local**, nhận biết trạng thái bản gốc khi có đủ tín hiệu, và tiếp tục một cuộc trò chuyện từ Vault nếu conversation gốc trên ChatGPT không còn.

## Một nút Save làm cả hai việc

Khi mở một conversation trên `chatgpt.com`, nút nổi **Save to Vault** xuất hiện ngay trên trang.

Bấm Save sẽ đồng thời:

1. Lưu nội dung user/assistant đang được render vào `chrome.storage.local`.
2. Tự thêm conversation ID vào **This device** (tương đương chức năng Mark as mine trước đây).

Sau lần lưu đầu tiên, nút đổi thành **Update Vault** và bản local tiếp tục tự cập nhật khi nội dung chat thay đổi. Popup vẫn có thể dùng để lọc sidebar, import/export backup, mở Vault và bỏ một ID khỏi This device.

## Phân biệt bản gốc và bản backup local

Mỗi bản trong Vault có một trong ba trạng thái:

- **🟢 Trên ChatGPT**: extension đã nhìn thấy/tải thành công conversation gốc.
- **🟠 Chưa xác minh**: có bản local nhưng chưa đủ bằng chứng để kết luận bản gốc còn hay đã mất.
- **🔴 LOCAL BACKUP**: extension đã có tín hiệu xác nhận conversation gốc bị xóa/không còn.

Vault không coi việc một chat biến mất khỏi sidebar là bằng chứng xóa, vì sidebar có thể chưa tải hết, chat có thể bị archive, hoặc giao diện thay đổi.

Extension có hai cách cập nhật trạng thái:

1. Nếu bạn xóa **conversation đang mở** trên ChatGPT và extension quan sát được bước xác nhận Delete rồi trang rời khỏi conversation đó, bản Vault được đánh dấu đỏ.
2. Trong Vault, bấm **Check original**. Extension mở URL gốc có chế độ kiểm tra; nếu conversation tải được thì chuyển xanh, nếu ChatGPT báo không tìm thấy hoặc redirect khỏi conversation thì chuyển đỏ. Trường hợp không đủ bằng chứng sẽ giữ màu cam.

Việc đánh dấu đỏ **không xóa dữ liệu Vault**.

## Continue conversation từ Vault

1. Mở **LocalGPT Vault** và chọn một bản đã lưu.
2. Nhập câu hỏi mới vào **Continue conversation**.
3. Bấm **Continue in ChatGPT**.
4. Extension mở New chat, đưa lịch sử local vào làm context và gửi câu hỏi mới.
5. Conversation ID mới được ánh xạ về cùng bản Vault.
6. Câu hỏi/trả lời mới nối phía dưới lịch sử cũ.

Đây không phải khôi phục conversation ID đã xóa trên server. Nó tạo một conversation mới dựa trên context local, còn Vault giữ trải nghiệm lịch sử liên tục.

Với chat rất dài, continuation gửi tối đa khoảng 90.000 ký tự context gần nhất để tránh prompt quá lớn. Bản Vault local vẫn giữ toàn bộ message đã backup.

## Local Vault lưu gì?

- Dữ liệu dạng text có cấu trúc (`role`, `text`, key/metadata), không phải screenshot.
- Nếu chat gốc bị xóa **sau khi đã Save**, bản local vẫn đọc được.
- Nếu chat đã bị xóa **trước khi từng lưu nội dung**, extension không thể phục hồi nội dung chỉ từ conversation ID.
- Continuation dùng giao diện ChatGPT hiện tại; extension không gọi API nội bộ và không lấy cookie/token.

## Backup

- **Export full backup** tạo JSON version 3 gồm danh sách ID, nội dung Vault và trạng thái bản gốc.
- Import vẫn tương thích backup cũ. File backup v1 chỉ có ID/URL nên không thể tự sinh lại nội dung message đã mất.

## Quyền riêng tư

- Không gửi nội dung sang server riêng.
- Không dùng `chrome.storage.sync`.
- Không lấy cookie/token.
- Dữ liệu nằm trong Chrome profile qua `chrome.storage.local`.
- `unlimitedStorage` giúp tránh quota nhỏ khi lưu nhiều chat dài.

**Lưu ý:** local-only không đồng nghĩa mã hóa. Người có quyền truy cập cùng máy/Chrome profile hoặc dữ liệu extension về lý thuyết vẫn có thể đọc Vault.

## Cài đặt / nâng cấp

1. Export full backup ở bản cũ trước khi nâng cấp.
2. Giải nén ZIP.
3. Mở `chrome://extensions` và bật **Developer mode**.
4. Cách an toàn nhất nếu muốn giữ storage: chép file v1.4.0 vào đúng thư mục extension cũ rồi bấm **Reload**.
5. Nếu Load unpacked như extension mới, import lại file JSON backup.
6. Refresh `https://chatgpt.com/` bằng `Ctrl+Shift+R`.

Nếu remove extension cũ trước khi export, `chrome.storage.local` của extension cũ có thể bị mất.

## Test nhanh

1. Mở một chat chưa thuộc This device → bấm **Save to Vault**.
2. Mở popup: chat phải tự chuyển thành thuộc **This device** mà không cần Mark as mine.
3. Mở Vault: bản vừa lưu phải có nhãn xanh nếu bản gốc đang tải bình thường.
4. Bấm **Check original** để thử cơ chế xác minh.
5. Thử xóa một chat đã backup trên ChatGPT, sau đó mở Vault; nếu extension quan sát được bước xác nhận xóa thì nhãn chuyển **LOCAL BACKUP**.
6. Với bản đỏ, nhập câu mới trong **Continue conversation** và kiểm tra nhánh mới được nối vào cùng Vault.
7. Export full backup để có file JSON độc lập khỏi extension.
