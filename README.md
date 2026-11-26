# FlipZ — PDF, Word & PPTX to 3D Flipbook + QR + Offline HTML

Ứng dụng biến file **PDF, Word (`.docx`/`.doc`) và PowerPoint (`.pptx`/`.ppt`)** thành **sách lật trang 3D** với giao diện đơn giản, trẻ trung phong cách Gen Z — chạy **100% cục bộ**, không cần cài Node.js hay Python.

## Cách chạy nhanh (Windows)
1. Nhấn đúp chuột vào file **`Start-FlipZ.bat`**.
2. Trình duyệt sẽ tự mở địa chỉ `http://localhost:8787`.
3. Kéo thả file **PDF**, **Word (`.docx`/`.doc`)**, hoặc **PowerPoint (`.pptx`/`.ppt`)** (hoặc thử ngay với `sample-demo.pdf`) để xem hiệu ứng lật trang 3D, tự tạo dấu trang từ tiêu đề, lấy **mã QR + link Wi-Fi nội bộ** và bấm **Xuất file HTML độc lập**.

## Tối ưu riêng cho Word & PowerPoint
- **PowerPoint (`.pptx`/`.ppt`):** Giữ nguyên layout slide 16:9 / 4:3, tự động bật chế độ **1 trang lớn (Slide Mode)** cho dễ đọc chữ/biểu đồ, và **tự động lấy tiêu đề từng slide làm Dấu trang 🔖**.
- **Word (`.docx`/`.doc`):** Giữ nguyên font tiếng Việt & bảng biểu, hiển thị **2 trang sách mở** sắc nét, và **tự động lấy mục lục Heading của Word làm Dấu trang 🔖**.
- Có nút chuyển nhanh **`📖 2 trang` / `📄 1 trang (Slide)`** ngay trên thanh điều khiển (kể cả trong file `.html` xuất offline).

## 3 lớp chạy không cần Internet
- **Xuất file `.html` độc lập (Offline 100%):** Chỉ 1 file duy nhất chứa trọn bộ hiệu ứng lật sách + hình ảnh + âm thanh lật giấy. Copy sang USB/máy khác mở trực tiếp không cần mạng hay server.
- **Quét mã QR qua Wi-Fi nội bộ (LAN):** Điện thoại và máy tính chỉ cần chung 1 Wi-Fi (kể cả không có Internet), quét mã QR là mở lật sách ngay. *(Nếu Windows Defender Firewall hỏi quyền truy cập mạng riêng tư lần đầu, hãy chọn Allow/Cho phép).*
- **Lưu tự động vào máy người xem (PWA Cache):** Khi điện thoại mở link sách 1 lần, trình duyệt tự lưu vào bộ nhớ đệm để tắt Wi-Fi vẫn mở lại được.
