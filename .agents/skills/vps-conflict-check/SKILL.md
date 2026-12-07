---
name: vps-conflict-check
description: >-
  Kiểm tra toàn diện chống xung đột triển khai trên máy chủ VPS (/opt/puc, Docker Compose,
  PostgreSQL/PostGIS, Nginx, GitHub Actions). Bắt buộc kích hoạt và chạy mỗi khi người dùng
  yêu cầu chạy test, kiểm tra hệ thống, kiểm tra trước khi commit/push hoặc rà soát xung đột VPS.
---

# Kiểm tra Chống Xung đột Triển khai VPS (`vps-conflict-check`)

Quy trình chuẩn để đảm bảo mọi thay đổi ở máy phát triển cục bộ khi đẩy lên nhánh `main` và tự động triển khai tại `/opt/puc` trên VPS (qua `.github/workflows/deploy.yml` và `docker-compose.prod.yml`) không bao giờ gây đứt gãy build Docker, kẹt SQL migration, lỗi `npm ci`, lỗi Nginx hay xung đột Git.

## Khi nào bắt buộc chạy

1. **Mỗi lần người dùng yêu cầu chạy test / kiểm tra** (chạy song song hoặc nối tiếp ngay cùng bộ kiểm thử Backend và Frontend).
2. **Trước mỗi lần tạo commit hoặc push lên `origin/main`**.
3. **Sau khi thay đổi bất kỳ thành phần hạ tầng nào**: `backend/db/migrations/*.sql`, `package.json`, `package-lock.json`, `next.config.ts`, `Dockerfile`, `docker-compose.prod.yml`, `nginx/*`, `scripts/*` hoặc `.github/workflows/deploy.yml`.

## Các bước thực hiện

1. **Chạy script kiểm tra xung đột VPS tự động**:
   Thực thi từ thư mục gốc dự án `/home/the/PUC`:
   ```bash
   bash /home/the/PUC/scripts/check-vps-conflicts.sh
   ```
   Script [check-vps-conflicts.sh](../../../scripts/check-vps-conflicts.sh) tự động xác minh 4 nhóm xung đột thực tế trên VPS:
   - **Git & Tệp nhạy cảm**: Đối chiếu `origin/main` bằng `git merge-tree` và danh sách tệp đang sửa cục bộ để phát hiện sớm xung đột sửa đè; quét dấu conflict `<<<<<<<`; chặn tệp `.env`, khóa bí mật và thư mục dữ liệu cục bộ lọt vào Git.
   - **Tính bất biến của SQL Migration trên PostgreSQL VPS**: Đảm bảo không sửa, xóa hay đổi tên tệp `.sql` đã từng tồn tại trên `origin/main` (vì bảng `schema_migrations` trên `puc-db` không chạy lại tệp cũ), không trùng số thứ tự `NNN_`, không chứa BOM/CRLF và mọi bảng mới đều đã đăng ký trong `TABLE_TO_TAGS` của `app-cache.service.ts`.
   - **Docker Build, `npm ci` & Runtime Stage-2**: Đối chiếu phiên bản Node giữa `.nvmrc` và hai `Dockerfile`; kiểm tra khớp tuyệt đối `package.json` với `package-lock.json` cho lệnh `RUN npm ci`; xác minh mọi module được `frontend/next.config.ts` nạp lúc chạy container đều đã có lệnh `COPY --from=builder` ở Stage 2 (`runner`) của `frontend/Dockerfile`; kiểm tra phân biệt chữ hoa - chữ thường (Linux case-sensitive) trên đường dẫn `import` và tài nguyên `frontend/public/`.
   - **Nginx, Docker Compose & Script Vận hành**: Quét chặn ký tự xuống dòng `CRLF` trên toàn bộ `.sh`, `.py`, `Dockerfile`, `nginx/*`; kiểm tra cú pháp `sh -n`, `bash -n`, `ast.parse(puc-tg-bot.py)`, biến bắt buộc trong `.env.prod.example`, cấu hình tắt đệm SSE của Nginx và `docker compose config`.

2. **Chạy trọn bộ kiểm tra Backend và Frontend (khi người dùng yêu cầu chạy test hoặc trước khi commit)**:
   - **Backend**:
     ```bash
     cd /home/the/PUC/backend && npm run db:migrate && npm run typecheck && npm run build && npm test
     ```
   - **Frontend** (luôn gắn `NODE_ENV=production` cho `npm run build` để tách biệt thư mục `.next` với `.next-dev` của máy chủ dev đang chạy):
     ```bash
     cd /home/the/PUC/frontend && npx tsc --noEmit && npm run lint && NODE_ENV=production npm run build
     ```

3. **Xử lý khi phát hiện cảnh báo hoặc lỗi**:
   - Nếu báo `[FAIL]`, bắt buộc khắc phục triệt để và chạy lại `bash /home/the/PUC/scripts/check-vps-conflicts.sh` cho đến khi đạt `0 LOI` mới được báo cáo hoàn tất hoặc commit.
   - Nếu báo `[WARN]` nhánh cục bộ chậm hơn `origin/main`, thông báo rõ số commit chênh lệch để đồng bộ `git pull --rebase` an toàn trước khi push.

