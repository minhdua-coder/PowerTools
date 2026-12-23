# PowerTools

Bộ công cụ cho lập trình viên trên một trang tĩnh, không dùng thư viện ngoài. Dữ liệu và cấu hình lưu trong trình duyệt (`localStorage`, tiền tố `powertools.`).

## Công cụ

| Tool | Tính năng |
|---|---|
| **JSON Compare** | So sánh hai JSON theo cấu trúc (tích hợp từ [JsonCompare](https://github.com/minhdua-coder/JsonCompare)): Sort Keys, Ignore Array Order, Ignore Paths, JSON Patch. Nhận xét thay đổi bằng model trên Azure AI Foundry. |
| **JSON From String** | Gỡ chuỗi đã escape (nhiều lớp, có hoặc không có nháy ngoài) thành JSON, mở JSON lồng trong giá trị chuỗi, đưa kết quả sang Compare. Có chiều ngược lại JSON → String. |

## Cấu hình Azure AI Foundry

Vào **Cài đặt**, nhập endpoint, API key và model (tên deployment). Endpoint nhận `https://<resource>.openai.azure.com`, `https://<resource>.services.ai.azure.com` (kể cả dạng `/api/projects/...`), hoặc URL `chat/completions` đầy đủ kèm `api-version`.

- Trình duyệt gọi thẳng endpoint và chỉ gửi danh sách thay đổi, không gửi toàn bộ hai JSON.
- Key lưu dạng văn bản thường. Các trang GitHub Pages của cùng tài khoản dùng chung tên miền nên đọc được `localStorage` của nhau: hãy dùng key có hạn mức thấp.

## Chạy và deploy

```bash
npm start        # http://localhost:8080
npm test
npm run build    # tạo dist/
```

Push lên `main` sẽ chạy test, build và deploy (`.github/workflows/deploy.yml`). Cần bật một lần: **Settings → Pages → Source: GitHub Actions**.

## Thêm tool mới

1. Tạo `js/tools/<ten>.js`, gọi `PT.register({ id, group, title, description, mount(root) {} })`. `mount` trả về một object (có thể có `show()`, chạy mỗi lần mở tool).
2. Thêm thẻ `<script>` vào `index.html`. Menu và đường dẫn `#/<id>` tự có.

Phần dùng chung: `PT.store` (lưu trữ), `PT.createEditor` (ô soạn thảo), `PT.toast`, `PT.copyText`. Logic thuần đặt trong `js/core/` để test bằng Node.
