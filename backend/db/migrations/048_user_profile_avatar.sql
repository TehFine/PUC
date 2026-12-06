-- 048_user_profile_avatar.sql
-- Bổ sung cột ảnh đại diện (`avatar_id`) và tùy chọn hiển thị công khai ảnh (`public_avatar_consent`)
-- cho mọi tài khoản trong bảng `users` (quản trị viên, ban giám đốc HTX, chuyên viên, thanh tra, doanh nghiệp, nông hộ).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS avatar_id BIGINT REFERENCES attachments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS public_avatar_consent BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_users_avatar_id
  ON users(avatar_id)
  WHERE avatar_id IS NOT NULL;

-- Đồng bộ dữ liệu sẵn có của các tài khoản nông hộ đang gắn với bảng `households`.
UPDATE users u
SET avatar_id = COALESCE(u.avatar_id, h.avatar_id),
    public_avatar_consent = COALESCE(h.public_trace_consent, false)
FROM households h
WHERE u.household_id = h.id
  AND (
    (u.avatar_id IS NULL AND h.avatar_id IS NOT NULL)
    OR u.public_avatar_consent IS DISTINCT FROM COALESCE(h.public_trace_consent, false)
  );

