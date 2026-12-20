-- 051_invalidate_hardcoded_support_password.sql
-- Vô hiệu hóa mã băm mật khẩu khởi tạo công khai trong migration 047 của tài khoản 0868060594 và thu hồi toàn bộ phiên đăng nhập cũ.
-- Chỉ tác động nếu tài khoản vẫn đang giữ đúng mã băm mặc định của migration 047; không ảnh hưởng nếu chủ tài khoản đã tự đổi mật khẩu mới.

DO $$
DECLARE
  v_user_id BIGINT;
  v_legacy_hash CONSTANT TEXT := '$2b$12$Ed8fcCV/WnLtX7RBPKA9pu7Yk0teI.If0lXqVgFjFWtvexKZf9viq';
BEGIN
  UPDATE users
  SET password_hash = '!invalidated_051:' || md5(random()::text || clock_timestamp()::text || txid_current()::text),
      failed_login_count = 0,
      locked_until = NULL,
      token_version = token_version + 1,
      credential_reset_at = now(),
      updated_at = now()
  WHERE lower(btrim(username)) = '0868060594'
    AND password_hash = v_legacy_hash
  RETURNING id INTO v_user_id;

  IF v_user_id IS NOT NULL THEN
    UPDATE refresh_tokens
    SET revoked_at = now(),
        revoked_reason = 'security'
    WHERE user_id = v_user_id
      AND revoked_at IS NULL;

    INSERT INTO audit_logs (user_id, user_name, ip, action, object, detail)
    VALUES (
      v_user_id,
      'Quản trị hệ thống',
      '127.0.0.1',
      'Thu hồi mật khẩu khởi tạo mặc định',
      '0868060594',
      'Vô hiệu hóa mã băm mật khẩu mặc định từ migration 047 và thu hồi mọi phiên hoạt động; yêu cầu đặt lại mật khẩu mới qua kênh quản trị an toàn'
    );
  END IF;
END $$;

