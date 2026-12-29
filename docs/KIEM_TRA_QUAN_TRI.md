# Kiểm tra giao diện quản trị viên PUC ngày 28/12/2026

## Kết quả sau khi sửa trên bản cục bộ

Đã sửa theo thứ tự ưu tiên của đợt rà soát. Các kết quả dưới đây dùng dữ liệu thử nghiệm riêng. Chưa triển khai lên VPS.

| Nội dung | Kiểm tra lại |
| --- | --- |
| Lịch thu hoạch | Chọn thửa B của hộ có hai thửa, đảo thứ tự và khôi phục lựa chọn vẫn trả đúng B. Chưa gửi thông báo thật |
| Nhật ký | Hồ sơ hộ, Nhật ký chung và báo cáo cùng tính 4 lần. Tổng quan 30 ngày có 3 lần vì lần còn lại nằm ngoài kỳ. Giữ chi tiết thuốc của khai báo liên kết và hiển thị mốc chăm sóc độc lập |
| Danh sách dài | PostgreSQL trả đúng 3 dòng cuối của 503 lần khai báo và dòng cuối của 201 lượt xem QR. Tổng hợp 501 lô có 1.002 tấn, lọc còn 1 lô vẫn giữ tổng toàn phạm vi |
| Phân quyền và danh mục | Hiển thị đủ 501 tài khoản cùng vai trò và 501 thuốc. Hai nơi dùng chung danh sách thuốc chỉ phát 2 truy vấn cho 2 trang |
| Thông báo | 101 thông báo chưa đọc cho kết quả 101 trên chuông và tab liên quan. Mô phỏng đánh dấu đã đọc chia thành 2 lượt, lần lượt 100 và 1 |
| Mã vùng trồng | Từ chối ngày rỗng hoặc không hợp lệ, vẫn cho phép cập nhật trạng thái mà không đổi ngày |
| Cập nhật ngầm | 35/35 tình huống mô phỏng kích hoạt lệnh đọc tương ứng. Đã bổ sung 4 tình huống thiếu ở lần rà soát đầu và kiểm tra thêm danh sách tem trong hộp in QR |
| Mất mạng | Hai phiên quản trị mô phỏng có bộ nhớ đệm độc lập. Sau khi một phiên kết nối lại, 7 nguồn đang mở ở hai phiên cùng nhận phiên bản mới |

**Kiểm tra lại ngày 29/12/2026**

- Dựng lại 32 màn hình React với dữ liệu thử. Kiểm tra kiểu frontend và backend, ESLint, build backend và 8 bài kiểm thử Jest độc lập đều đạt.
- Build production frontend bằng Turbopack đã hoàn tất 12/12 trang ở bước tạo trang. Dự án đóng gói sẵn Bai Jamjuree và Next.js kiểm tra kiểu qua API TypeScript. Đã kiểm tra đủ 40 tệp WOFF2 trong CSS sau build.
- Kiểm tra VPS có 0 lỗi và 1 cảnh báo vì chỉ đối chiếu được với origin/main lưu cục bộ. Docker Compose hợp lệ. Cả hai dự án qua bước mô phỏng npm ci. Node cục bộ là 22.23.5, thấp hơn 22.24.0 trong .nvmrc và Dockerfile. Chưa chạy container.
- Môi trường chặn tsx tạo kênh IPC khi chạy migration và chặn PostgreSQL mở cổng khi khởi tạo Jest. Đã chạy riêng 51 tệp SQL trên PostgreSQL 17.10 ở chế độ một tiến trình, bỏ qua 002_plots.sql do thiếu PostGIS. Không có migration mới. Chưa xác minh được bộ kiểm thử tích hợp đầy đủ.
- Chưa kiểm tra trực tiếp hai trình duyệt, laptop và điện thoại hay đường truyền SSE qua VPS. Cần đối chiếu tại môi trường thử nghiệm trước khi xác nhận hiệu năng thực tế và các luồng ghi nhạy cảm.

---

## Biên bản trước khi sửa

Phần dưới đây giữ lại hiện trạng ban đầu và cách tái hiện. Số dòng mã nguồn và các giới hạn nêu trong phần này thuộc bản trước khi sửa.

## Phạm vi và cách đọc kết quả

- Kiểm tra bản mã trong thư mục làm việc, bao gồm thay đổi cục bộ. Toàn bộ ví dụ số liệu dưới đây đến từ dữ liệu thử nghiệm tách biệt.
- Bộ định tuyến nhận đủ 11 đường dẫn mục chính và 29 đường dẫn tab con đang hiển thị. Dựng HTML bằng React cho 32 màn hình gồm 29 tab con và 3 mục độc lập. Giả lập phiên quản trị và lớp lấy dữ liệu. Có danh sách trống, bản đồ dùng tập thửa rỗng. Việc dựng được HTML chưa kiểm chứng tương tác trên trình duyệt.
- Chạy các hàm đọc của backend với PostgreSQL riêng ở chế độ một người dùng, không có PostGIS. Đã thử xem trước và tạo CSV cho 6 nhóm báo cáo, gồm cả hai lựa chọn riêng cho canh tác và phun thuốc. Chưa kiểm tra tệp Excel, PDF, in, thiết bị quét hoặc tải ảnh.
- Cột “Có” nghĩa là đã quan sát được lệnh đọc lại khi mô phỏng thay đổi. Kiểm tra bằng bộ phân loại thay đổi bảng, luồng sự kiện quản trị, trình xử lý sự kiện giao diện và bộ quản lý truy vấn của dự án. Thay mạng và phần lưu trạng thái React bằng bộ thử. Kết quả 30/34 tình huống có lệnh đọc lại. Đây là thử nghiệm trong tiến trình, chưa đo độ trễ qua mạng hay VPS.
- Chưa chạy được hai trình duyệt đăng nhập đồng thời, kiểm tra bố cục laptop và điện thoại, hoặc xác minh toàn bộ thao tác thêm, sửa, xóa, phê duyệt, cấp mật khẩu và phân quyền qua HTTP. Không thay đổi dữ liệu vận hành.

## Các lỗi và sai lệch cần ưu tiên

### 1. Báo lịch thu hoạch có thể chọn nhầm thửa

Mô phỏng một hộ có thửa A và B. Chọn B rồi dựng lại trạng thái, kết quả trả về A. Dòng lịch có mã riêng theo hộ và thửa nhưng hộp thoại lưu lựa chọn theo mã hộ. Hàm tìm kiếm lấy dòng khớp đầu tiên. Hộp thoại sử dụng mã thửa đã tìm được khi gửi. Thử nghiệm dừng trước bước gửi.

Nên dùng mã dòng lịch cho lựa chọn và kiểm thử lại sau khi lọc, sắp xếp, tải lại trang. Xem `frontend/src/components/sections/Harvest.tsx:212`, `frontend/src/lib/back-navigation.ts:898` và `frontend/src/components/admin/harvest/HarvestPlanNotifyModal.tsx:40`.

### 2. Ba nơi hiển thị nhật ký đang dùng các cách tính khác nhau

Một hộ thử có hai bản ghi canh tác, hai lần phun thuốc và một mốc chăm sóc độc lập. Một bản ghi canh tác và một lần phun cùng thuộc một khai báo.

| Nơi xem | Kết quả | Cách tính |
| --- | --- | --- |
| Nông hộ, Nhật ký | 4 lần | Gộp cặp liên kết, giữ mốc chăm sóc độc lập |
| Tổng quan, 30 ngày | 3 lần | Một lần nằm ngoài kỳ. Tổng quan quản trị và nông hộ khớp nhau |
| Nhật ký, Canh tác | 4 dòng | Lấy riêng cả hai dòng của cặp liên kết, bỏ sót mốc chăm sóc độc lập |
| Báo cáo nhật ký của hộ | 5 dòng | Giữ riêng dòng phun và dòng canh tác, có cả mốc chăm sóc độc lập |

Số 4 trùng nhau ở hai màn hình nhưng nội dung khác nhau. Báo cáo có thể cần giữ riêng vật tư để đối chiếu. Nên thống nhất đơn vị “lần thực hiện” cho thống kê, ghi rõ số dòng chi tiết trong báo cáo và giữ đủ minh chứng. Xem `backend/src/common/sql/diary.ts`, `frontend/src/components/sections/Journal.tsx:201,347`, `backend/src/resources/reports/reports.service.ts:1281,1450,1566`.

### 3. Dữ liệu đã cập nhật nhưng thiếu phần vượt trang đầu

- Với 501 bản ghi canh tác, truy vấn đầu trả 500, trang kế tiếp có 1. Giao diện ghép hai danh sách rồi phân trang trên dữ liệu đã lấy, nên không đến được bản ghi thứ 501 của nguồn đó khi không lọc.
- Với 501 tài khoản cùng vai trò, màn hình Phân quyền hiển thị 500. Với 501 thuốc, bộ lọc Tất cả hiển thị 500. Cả hai đã tái hiện bằng truy vấn PostgreSQL và dựng React.
- Với 101 thông báo chưa đọc, máy chủ trả tổng 101 cùng 100 thông báo chưa đọc gần nhất. Số từng tab được tính từ danh sách nên có thể thấp hơn tổng trên chuông. Các số này cũng khác số hồ sơ nghiệp vụ đang chờ.

Nên phân trang và tổng hợp theo bộ lọc ở máy chủ. Xem `frontend/src/hooks/use-api.ts:419`, `frontend/src/components/settings/RolesTab.tsx:10`, `frontend/src/components/sections/Catalog.tsx:237`, `frontend/src/lib/notification-badges.ts:335`, `backend/src/notifications/notifications.service.ts:747,830`.

### 4. Bốn tình huống thiếu lệnh tải lại ở phiên quản trị đang mở

| Thay đổi riêng lẻ | Màn hình bị ảnh hưởng | Nguyên nhân quan sát được |
| --- | --- | --- |
| Sửa thông tin mã vùng trồng | Lô hàng, Đối tác đóng gói | Có sự kiện, danh sách `/growing-zones` không được gọi lại. Phiên sửa tự tải lại |
| Thêm bản ghi kiểm toán đơn lẻ | Hệ thống, Nhật ký | Bảng `audit_logs` không phát sự kiện. Thao tác nghiệp vụ khác có thể làm mới kèm |
| Ghi một lượt xem chi tiết QR | Hệ thống, Nhật ký quét QR | Bảng `trace_detail_access_logs` không phát sự kiện riêng |
| Quản trị viên khác gỡ thông báo thông thường chỉ dành cho nông hộ | Truyền thông, Thông báo | Sự kiện gỡ chỉ tới người nhận là nông hộ. Phiên bấm gỡ tự cập nhật |

Nên bổ sung tín hiệu riêng cho đúng màn hình và vai trò. Hai loại nhật ký cần gom sự kiện hoặc đối chiếu định kỳ khi tab đang mở để tránh tạo vòng lặp đọc và ghi. Xem `backend/src/common/cache/app-cache.service.ts:31`, `frontend/src/lib/realtime-notifications.ts:365`, `backend/src/notifications/system-alerts.service.ts:200`, `backend/src/notifications/notifications.service.ts:331`.

### 5. Xóa ngày hết hiệu lực của mã vùng trồng có thể làm lưu thất bại

Biểu mẫu cho phép để trống. Dữ liệu rỗng qua được kiểm tra đầu vào nhưng câu lệnh lưu của dịch vụ bị PostgreSQL từ chối vì ngày bắt buộc. Đã thử trên bản sao dữ liệu trong giao dịch hoàn tác. Nên yêu cầu ngày hợp lệ ngay trên biểu mẫu và ở máy chủ. Xem `frontend/src/components/sections/Harvest.tsx:1420`, `backend/src/resources/harvest/harvest-scope.helper.ts:378`, `backend/db/migrations/015_traceability_hardening_and_china_ready.sql:116`.

## Kết quả theo từng mục

Các giới hạn chưa thử với dữ liệu lớn được ghi theo mã nguồn. “Có” chỉ áp dụng cho nguồn dữ liệu chính được nêu trong dòng.

| Mục | Phần đã rà | Tự cập nhật | Kết quả và giới hạn |
| --- | --- | --- | --- |
| Tổng quan | Số hộ, diện tích, biểu đồ, nhật ký, lịch, lô, kiểm nghiệm | Có | Đã đối chiếu nhật ký theo ngày và 30 ngày. Khi tab hiện có đối chiếu nền mỗi 20 giây. Các chỉ số khác chưa đối soát với dữ liệu vận hành |
| Nông hộ | Danh sách, tìm kiếm, lọc, hồ sơ, thửa, nhật ký | Có | Nhật ký có phân trang, đã thử trang trống, ảnh, giới hạn phạm vi và thay đổi trong khi truy vấn cũ đang chạy |
| Nông hộ | Vi phạm, kiểm nghiệm, tài khoản, yêu cầu xóa | Có theo nguồn | Hai danh sách chi tiết lấy 20 dòng mỗi loại, số tổng có thể lớn hơn số dòng xem được. Danh sách yêu cầu xóa kèm lấy 200. Chưa thử nhập tệp, cấp tài khoản hay duyệt xóa thật |
| Vùng trồng | Bản đồ | Có | Đã thử nguồn thửa dự phòng. Chưa kiểm tra bản đồ vệ tinh, tọa độ, GPS, đo vẽ hay sửa ranh giới |
| Vùng trồng | Danh sách | Có | Dùng chung nguồn thửa với bản đồ |
| Hồ sơ | Duyệt hồ sơ | Có | Đọc, phân trang và lọc theo trạng thái, ưu tiên. Chưa thực hiện quyết định phê duyệt |
| Hồ sơ | Cấp mật khẩu | Có | Đọc được đăng ký và yêu cầu đặt lại mật khẩu. Chưa phát hành mật khẩu |
| Nhật ký | Canh tác | Có | Hai nguồn cập nhật, còn sai khác về mốc chăm sóc và giới hạn 500 mỗi nguồn |
| Nhật ký | Vi phạm | Có | Có phân trang máy chủ. Chưa thử đóng vi phạm và lưu minh chứng |
| Kiểm nghiệm | Kiểm nghiệm | Có | Đọc danh sách và tổng hợp. Chưa thử xác nhận kết quả |
| Kiểm nghiệm | Lịch kiểm tra | Có | Danh sách phân trang. Chưa thử đổi lịch và nhận thông báo |
| Kiểm nghiệm | Biên bản | Có | Danh sách phân trang. Chưa thử lập và ký biên bản |
| Lô hàng | Lô hàng, đóng góp, hạn mức | Có | Số lô dựa trên tối đa 500 dòng. Hộp in QR tải tem khi mở hoặc tạo tem, chưa thấy tự nạp khi phiên khác tạo tem |
| Lô hàng | Lịch thu hoạch | Có | Có nguy cơ chọn sai thửa như mục 1 |
| Lô hàng | Cấp tem | Có | Danh sách đợt và tem từng đợt nhận tín hiệu. Số đợt tính trên tối đa 500 dòng |
| Lô hàng | Hợp đồng | Có | Số hợp đồng tính trên tối đa 500 dòng |
| Lô hàng | Đối tác đóng gói | Một phần | Đối tác cập nhật, số đơn vị tính trên tối đa 500 dòng. Mã vùng và ngày hiệu lực có vấn đề ở mục 4 và 5 |
| Báo cáo | Nhật ký, hộ vùng trồng, kiểm nghiệm, vi phạm, lô hàng, tập huấn | Có tín hiệu | Xem trước có cơ chế nạp lại. Bộ chọn hộ và thôn lấy tối đa 500 mỗi loại. Tệp đã xuất giữ dữ liệu tại thời điểm xuất |
| Danh mục | Quy trình | Tài liệu | Nội dung tham khảo tích hợp sẵn |
| Danh mục | Thuốc BVTV | Có | Đã tái hiện lệch số lượng khi có 501 thuốc |
| Danh mục | Phân bón | Có | Tìm, lọc và đếm trong tối đa 500 dòng |
| Danh mục | Giống cây | Có | Tìm, lọc và đếm trong tối đa 500 dòng |
| Danh mục | Sâu bệnh | Tài liệu | Nội dung tham khảo tích hợp sẵn |
| Danh mục | Thôn, tổ | Có | Danh sách lấy tối đa 500 dòng |
| Danh mục | Tiêu chuẩn | Tài liệu | Tài liệu định sẵn, chưa kiểm tra liên kết bên ngoài |
| Hệ thống | Tài khoản | Có | Danh sách phân trang. Chưa thử khóa hoặc thu hồi phiên |
| Hệ thống | Cấp quyền QR | Có | Danh sách phân trang. Chưa thực hiện cấp hoặc thu hồi quyền |
| Hệ thống | Nhật ký quét QR | Thiếu | Giới hạn 200 kết quả theo bộ lọc, thiếu tín hiệu mới riêng |
| Hệ thống | Duyệt xóa | Có | Danh sách phân trang. Chưa thử chu trình đồng thuận nhiều người |
| Hệ thống | Phân quyền | Có | Số theo vai trò có thể thiếu khi vượt 500 tài khoản |
| Hệ thống | Nhật ký | Thiếu | Có phân trang, ghi nhật ký đơn lẻ không tự báo thay đổi |
| Truyền thông | Bản tin | Có | Tối đa 200 dòng mỗi truy vấn. Chưa thử xuất bản hoặc gỡ bài |
| Truyền thông | Thông báo | Một phần | Sự kiện chung và cán bộ hoạt động. Gỡ thông báo riêng cho nông hộ có thể chậm ở phiên khác |

## Cổng kiểm tra kỹ thuật

- Đạt kiểm tra kiểu frontend, ESLint, kiểm tra kiểu và build backend, 4 bài kiểm thử riêng của AppCacheService. Kiểm tra VPS có 0 lỗi và 1 cảnh báo do chỉ đối chiếu được với bản origin/main lưu cục bộ.
- Build frontend dừng khi tải Bai Jamjuree từ Google Fonts. Lệnh migration bị chặn khi tạo kênh IPC. Bộ Jest đầy đủ dừng ở khởi tạo cơ sở dữ liệu. Các thử nghiệm PostgreSQL độc lập bên trên không bao phủ toàn bộ bộ kiểm thử của dự án.
- Cần kiểm chứng tiếp trên môi trường thử nghiệm bằng hai phiên quản trị và một phiên nông hộ. Giữ nguyên bộ lọc, trang và vị trí cuộn, tạo thay đổi ở phiên kia, đối chiếu trước và sau khi mất mạng, chuyển tab và kết nối lại. Kiểm tra riêng các thao tác ghi quan trọng với tài khoản và dữ liệu thử nghiệm.
