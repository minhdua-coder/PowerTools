# PowerTools

Bộ công cụ cho lập trình viên trên một trang tĩnh, không dùng thư viện ngoài. Dữ liệu và cấu hình lưu trong trình duyệt (`localStorage`, tiền tố `powertools.`).

## Công cụ

Mỗi tool là một mục trên menu; các chức năng của tool nằm trong các tab bên trong.

### JSON

| Tab | Tính năng |
|---|---|
| **Compare** | So sánh hai JSON theo cấu trúc (tích hợp từ [JsonCompare](https://github.com/minhdua-coder/JsonCompare)): Sort Keys, Ignore Array Order, Ignore Paths, JSON Patch. Nhận xét thay đổi bằng model trên Azure AI Foundry. |
| **Format** | Làm đẹp JSON (2/4 spaces, Tab, Minify, Sort Keys). Chữ mã `\uXXXX` hiện thành chữ có dấu (hoặc giữ dạng `\uXXXX`), nhận cả JSON bị escape bằng `\"` hoặc `\u0022`, mở JSON lồng trong giá trị chuỗi, giải mã `\u` còn sót do escape hai lần, tự đóng ngoặc khi JSON bị cắt cụt (có cảnh báo). Upload đọc được file UTF-8 có BOM và UTF-16. |
| **YAML** | Xem JSON dạng YAML cho dễ đọc, có tô màu key, chuỗi, số, true/false/null. Nhận cùng loại đầu vào với tab Format (JSON bị escape, `\uXXXX`, JSON lồng trong chuỗi, JSON bị cắt cụt). Giữ thứ tự key và nguyên văn số, chuỗi nhiều dòng ghi dạng khối `\|`, chỉ đặt nháy khi YAML có thể đọc nhầm (`yes`, `123`, ngày tháng, `a: b`…). Tab Format có nút **→ YAML** để chuyển kết quả sang. |
| **From String** | Gỡ chuỗi đã escape (nhiều lớp, có hoặc không có nháy ngoài) thành JSON, mở JSON lồng trong giá trị chuỗi, đưa kết quả sang Compare. Có chiều ngược lại JSON → String. |
| **Cấu hình** | Endpoint, key, model của Azure AI Foundry; xoá dữ liệu đã lưu. |

### DiffTools

| Tab | Tính năng |
|---|---|
| **Compare** | So sánh hai văn bản hoặc đoạn code theo dòng như `git diff`, xem hai cột hoặc một cột, có số dòng. Dùng thuật toán **histogram** của git (khớp dòng hiếm trước, vùng còn lại dùng Myers), cho kết quả giống `git diff --diff-algorithm=histogram`. Dòng sửa được ghép cặp và tô chữ khác bên trong theo từ hoặc theo ký tự (giữ nguyên chữ có dấu tiếng Việt). Khối dòng chuyển chỗ tô màu tím như `--color-moved`. Bỏ qua khoảng trắng (cuối dòng, số lượng, tất cả), hoa/thường, khác biệt dấu dựng sẵn/tổ hợp (NFC/NFD); CRLF và LF coi như nhau. Gập đoạn giống nhau (ngữ cảnh 3, 10 dòng hoặc tất cả), nhảy giữa các chỗ khác, copy hoặc tải patch `.diff`. |

### TextTools

| Tab | Tính năng |
|---|---|
| **Convert** | Đổi kiểu chữ: UPPERCASE, lowercase, Title Case, Sentence case, sWAP cASE. Đổi sang kiểu tên biến, mỗi dòng thành một tên: camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE, dot.case, Train-Case (tách từ theo khoảng trắng, dấu câu và chỗ chuyển hoa/thường như `XMLHttpRequest`; mặc định bỏ dấu tiếng Việt, tắt được). Thay dấu phân cách (khoảng trắng, mọi dấu phân cách hoặc ký tự tự nhập → `-`, `_` hay ký tự bất kỳ), tìm và thay (có regex), bỏ dấu, trim, gộp khoảng trắng, xoá dòng trống, sắp xếp, bỏ dòng trùng, đảo thứ tự dòng. Bật **Nối nhiều bước** để chạy nhiều phép lần lượt (đổi thứ tự, bỏ từng bước). Bảng **Xem nhanh** hiện Input ở mọi kiểu chữ, mỗi dòng có nút Copy. |

### Hai ô cạnh nhau

Ô kết quả JSON và YAML (Format, YAML, From String) thu gọn được từng object, mảng và khối chuỗi `|`: bấm ▸/▾ cạnh số dòng, hoặc bấm vào dấu … để mở lại; Alt+bấm áp dụng cho cả các khối con. Khi thu gọn, dòng hiện số phần tử bên trong (`3 keys`, `2 items`, `4 lines`). Đầu ô có **Collapse all**, **Expand all** và **Level 1 2 3** (mở tới cấp đó, thu gọn các cấp sâu hơn). Copy và Download vẫn lấy toàn bộ nội dung. Trạng thái thu gọn được giữ khi kết quả đổi nhẹ (ví dụ sửa một giá trị ở ô Input).

Tab YAML có công tắc **Xem đồng bộ** (bật sẵn): bấm vào một dòng bên YAML thì phần tương ứng bên ô JSON được tô và cuộn tới; bấm vào (hoặc di con trỏ bằng phím mũi tên, Home/End, PageUp/PageDown tới) một chỗ trong ô JSON thì khối tương ứng bên YAML được tô và cuộn tới, khối cha đang thu gọn sẽ tự mở. Bên JSON, thành viên của object được tô từ key tới hết giá trị. Hai bên nối với nhau theo đường dẫn (ví dụ `documents[0].type`), nên vẫn đúng khi bật Sort Keys, khi JSON bị escape thành chuỗi, có JSON lồng trong chuỗi hoặc bị cắt cụt; vị trí luôn tính trên đúng văn bản đã dán. Gõ sửa ô JSON thì phần tô được bỏ. Kéo chọn chữ bên YAML để copy không tính là bấm chọn.

Tab YAML có **Copy path**: bấm vào một dòng bên YAML (hoặc, khi bật Xem đồng bộ, đặt con trỏ trong ô JSON) thì ngay trên dòng đó hiện nút ⧉ với đường dẫn đầy đủ từ gốc (ví dụ `policy.customers[0].name`). Bấm nút ⧉, nút **Copy path** dưới ô, nhấn Ctrl+C khi không bôi đen chữ, hoặc Alt+C để copy. Chọn kiểu đường dẫn ở ô dưới: `documents[0].type`, `.documents[0].type` (jq), `$.documents[0].type` (JSONPath) hoặc `/documents/0/type` (JSON Pointer); key có dấu cách hay ký tự lạ được ghi trong ngoặc, như `["a b"]`. Dòng thuộc JSON lồng trong chuỗi (khi bật Mở JSON lồng trong chuỗi) cho đường dẫn đi tiếp vào bên trong chuỗi đó.

Ô nhập JSON của tab Format và tab YAML có tô màu key, chuỗi, số, true/false/null (vẫn gõ, dán, Ctrl+Z bình thường) và nút **Format** ở đầu ô (hoặc Shift+Alt+F): làm đẹp JSON ngay trong ô, gỡ escape `\u0022`, `\uXXXX` và mở JSON lồng theo đúng các công tắc của tab; thụt lề theo lựa chọn 2/4 spaces/Tab của tab Format (Minify thì dùng 2 spaces). JSON chưa hợp lệ thì báo lỗi dưới ô và không đổi gì. Bấm Ctrl+Z để trở lại bản trước khi format. Ô trên 200 KB tắt tô màu để gõ vẫn mượt.

Mọi ô JSON/YAML có số dòng (kể cả ô nhập của JSON Compare) có nút **Wrap** để tự xuống dòng khi dòng dài hơn ô; mỗi dòng gốc vẫn giữ một số dòng. Lựa chọn được nhớ và áp dụng cho mọi ô JSON/YAML. Ô nhập văn bản thường (Input của From String) vốn đã tự xuống dòng.

Mọi tab có hai ô cạnh nhau (JSON Compare, Format, YAML, From String, DiffTools Compare, TextTools Convert) có thanh kéo ở giữa: rê chuột vào sẽ hiện mũi tên hai chiều, kéo để bên này rộng ra, bên kia hẹp lại (mỗi bên tối thiểu khoảng 220px). Bấm đúp vào thanh để chia đều lại; khi thanh đang được chọn, dùng phím ← → (giữ Shift để nhảy xa hơn). Nút phóng to ở góc phải đầu mỗi ô mở ô đó ra hết chiều ngang, bấm lại hoặc Esc để trở về hai bên. Tỉ lệ được nhớ riêng cho từng tab. Màn hình hẹp (dưới 860px) xếp hai ô chồng lên nhau nên không có thanh kéo, chỉ có nút phóng to.

## Cấu hình Azure AI Foundry

Chọn cách gọi trong **JSON → Cấu hình**. Cả hai cách chỉ gửi danh sách thay đổi, không gửi toàn bộ hai JSON.

### Qua service local (khuyên dùng)

Đây là cách mặc định. Service chạy trên máy bạn, giữ key trong file cấu hình và forward tới Azure. Cần Node.js 20.12 trở lên.

1. Vào **JSON → Cấu hình**, bấm **Tải service cho Windows (.zip)** rồi giải nén.
2. Điền `AZURE_ENDPOINT`, `AZURE_API_KEY`, `AZURE_MODEL` vào `config.env`.
3. Bấm đúp `start.bat` và giữ cửa sổ đó mở.

Trang tự kết nối tới `http://localhost:47821`; nếu đổi `PORT` thì sửa địa chỉ service trong tab Cấu hình.

Gói zip dành cho Windows. Trên macOS/Linux, hoặc nếu đã clone repo: `cp .env.example .env`, điền thông tin rồi `npm start`.

Dùng luôn trang tại `http://localhost:47821`, hoặc dùng bản GitHub Pages với địa chỉ service đó (trình duyệt có thể hỏi quyền truy cập mạng nội bộ; Safari thường chặn, khi đó hãy mở trang localhost).

- Service chỉ nghe trên `127.0.0.1`, chỉ nhận trang có trong `ALLOWED_ORIGINS`.
- Log: mỗi lần gửi/nhận in một dòng tóm tắt ra cửa sổ service và ghi đầy đủ vào `logs/YYYY-MM-DD.jsonl` (giờ máy). Dòng `request` có `messages`, `messageCount`, `bytes`/`size` (dung lượng gửi), `chars`, `files` (file/ảnh/âm thanh gửi kèm: loại, tên, dung lượng; dữ liệu base64 thay bằng chuỗi ngắn trừ khi `LOG_FILES=on`), `model`, `origin`; dòng `response` cùng `id` có `status`, `durationMs`, `firstTokenMs`, `bytes`/`size` (dung lượng nhận), `content`, `finishReason`, `usage` (`prompt`, `completion`, `total`, `cached`, `reasoning`), `upstreamRequestId`, lỗi nếu có. Số token lấy từ Azure (`stream_options.include_usage`); nếu không có (dừng giữa chừng, API cũ) thì ghi `estimatedTokens` ≈ ký tự / 4. Không bao giờ ghi key hay header. `LOG=off` tắt log, `LOG_CONTENT=off` bỏ nội dung, `LOG_DIR` đổi thư mục.
- Mỗi yêu cầu tối đa 50 MB (đổi bằng `MAX_BODY_MB`), đủ cho ảnh/file gửi kèm dạng base64.
- Endpoint, key, model cố định theo file cấu hình: trình duyệt không đọc được key, cũng không đổi được nơi gửi.
- Mặc định `ALLOWED_ORIGINS` cho phép `https://minhdua-coder.github.io`, tức mọi trang Pages của tài khoản này gọi được service (nhưng không lấy được key). Để trống nếu chỉ dùng localhost.

### Gọi thẳng Azure

Nhập endpoint, API key và model (tên deployment) trên trang. Key lưu dạng văn bản thường trong `localStorage`, các trang GitHub Pages của cùng tài khoản đọc được của nhau: hãy dùng key có hạn mức thấp.

Endpoint (cả hai cách) nhận `https://<resource>.openai.azure.com`, `https://<resource>.services.ai.azure.com` (kể cả dạng `/api/projects/...`), hoặc URL `chat/completions` đầy đủ kèm `api-version`.

## Chạy và deploy

```bash
npm start        # trang + service tại http://localhost:47821
npm test
npm run build    # tạo dist/ và dist/downloads/powertools-service.zip
```

Push lên `main` sẽ chạy test, build và deploy (`.github/workflows/deploy.yml`). Cần bật một lần: **Settings → Pages → Source: GitHub Actions**.

## Thêm tool mới

1. Tạo `js/tools/<tool>/index.js`, gọi `PT.register({ id, title, description })` để có một mục trên menu.
2. Mỗi chức năng một file, gọi `PT.registerView('<tool>', { id, title, mount(root) {} })` để có một tab. `mount` trả về một object (có thể có `show()`, chạy mỗi lần mở tab).
3. Thêm các thẻ `<script>` vào `index.html`. Đường dẫn là `#/<tool>/<tab>`.

Phần dùng chung: `PT.store` (lưu trữ), `PT.createEditor` (ô soạn thảo), `PT.toast`, `PT.copyText`. Logic thuần đặt trong `js/core/` để test bằng Node.
