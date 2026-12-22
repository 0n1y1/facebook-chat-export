# Facebook Messenger Chat Export

Xuất cuộc trò chuyện đang mở trên Messenger hoặc Facebook Messages sang HTML, JSON, Markdown hoặc văn bản thuần.

**Phiên bản** [`v2.0.0`](https://github.com/coolnguyen/facebook-chat-export/tree/v2.0.0) · [Manifest V3](manifest.json)

## Cài vào Chrome

1. Chọn **Code → Download ZIP** trên GitHub rồi giải nén. Nếu đã clone repo, dùng luôn thư mục vừa clone.
2. Mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển** (*Developer mode*).
3. Nhấn **Tải tiện ích đã giải nén** (*Load unpacked*) và chọn thư mục gốc chứa [`manifest.json`](manifest.json) cùng README này.

## Xuất tin nhắn

Mở cuộc trò chuyện trên `messenger.com` hoặc `www.facebook.com/messages/`, tải lại tab sau khi cài và bấm biểu tượng tiện ích. Kiểm tra tên cuộc trò chuyện trước khi xuất.

| Mục đích | Cách chọn |
| --- | --- |
| Lưu phần đang đọc | Chọn **Xuất nhanh phần đang hiển thị**. |
| Lấy tin nhắn cũ | Đặt phạm vi theo ngày hoặc số tin rồi chọn **Cuộn lịch sử & Xuất toàn bộ**. |
| Dừng sớm và giữ phần đã lấy | Nhấn **Dừng & Xuất ngay**. |

Chọn HTML để đọc và tìm kiếm, JSON để xử lý bằng chương trình, Markdown để lưu vào sổ tay hoặc TXT để có bản văn bản gọn nhẹ. Với HTML, có thể chọn nhúng ảnh.

Tiện ích chỉ lấy được nội dung mà trang tải thành công. Hãy kiểm tra mốc thời gian đầu và cuối tệp trước khi dùng làm bản lưu. Chỉ xuất các cuộc trò chuyện bạn có quyền lưu và giữ tệp xuất ngoài repo.

## Kiểm thử

Chạy từ thư mục gốc với Node.js có hỗ trợ `node:test`.

```sh
node --test tests/core.test.js tests/extract.test.js
```

Các bài kiểm thử dùng dữ liệu mẫu và DOM mô phỏng. Chúng kiểm tra xử lý nội dung, liên kết, tệp đính kèm và nhận diện vùng cuộn.

## Cấu trúc

- [`content.js`](content.js) đọc nội dung trên trang và điều khiển cuộn lịch sử.
- [`core.js`](core.js) chuẩn hóa dữ liệu và tạo tệp xuất.
- [`popup.js`](popup.js) xử lý các thao tác trong [cửa sổ tiện ích](popup.html).
- [`backup-v1.11/`](backup-v1.11/) lưu bốn tệp của phiên bản cũ. Để dùng phiên bản hiện tại, nạp thư mục gốc.
