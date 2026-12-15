-- 049_notification_household_actor.sql
-- Gắn khóa tham chiếu nông hộ (`household_id`) cho thông báo quản trị để hiển thị trực tiếp ảnh đại diện tròn
-- thời gian thực của hộ khi nông hộ ghi/cập nhật nhật ký canh tác, phun thuốc hoặc quy trình chăm sóc.

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS household_id BIGINT REFERENCES households(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_household_id
  ON notifications(household_id)
  WHERE household_id IS NOT NULL;

DO $$
BEGIN
  -- 1. Đối chiếu ngược các thông báo quản trị sẵn có có nhắc tới mã thửa đất (`thửa <mã>`), khi bảng `plots` đã tồn tại.
  IF to_regclass('public.plots') IS NOT NULL THEN
    UPDATE notifications n
    SET household_id = matched.household_id
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        p.household_id
      FROM notifications n_sub
      JOIN plots p
        ON p.household_id IS NOT NULL
       AND (
         COALESCE(n_sub.body, '') ~* ('thửa\s+' || regexp_replace(p.code, '([.^$*+?()[\]{}|\\])', '\\\1', 'g') || '(?![A-Za-z0-9_-])')
         OR COALESCE(n_sub.title, '') ~* ('thửa\s+' || regexp_replace(p.code, '([.^$*+?()[\]{}|\\])', '\\\1', 'g') || '(?![A-Za-z0-9_-])')
       )
      WHERE n_sub.household_id IS NULL
        AND COALESCE(n_sub.link, '') LIKE '/admin%'
      ORDER BY n_sub.id, length(p.code) DESC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;

  -- 2. Đối chiếu các thông báo quản trị còn lại theo tên chủ hộ ở đầu tiêu đề thông báo.
  IF to_regclass('public.households') IS NOT NULL THEN
    UPDATE notifications n
    SET household_id = matched.household_id
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        h.id AS household_id
      FROM notifications n_sub
      JOIN households h
        ON length(btrim(regexp_replace(h.name, '^hộ\s+', '', 'i'))) >= 3
       AND (
         n_sub.title ILIKE btrim(regexp_replace(h.name, '^hộ\s+', '', 'i')) || ' %'
         OR n_sub.title ILIKE 'Hộ ' || btrim(regexp_replace(h.name, '^hộ\s+', '', 'i')) || ' %'
         OR n_sub.title ILIKE 'Cảnh báo: ' || btrim(regexp_replace(h.name, '^hộ\s+', '', 'i')) || ' %'
         OR n_sub.title ILIKE 'Lưu ý: ' || btrim(regexp_replace(h.name, '^hộ\s+', '', 'i')) || ' %'
       )
      WHERE n_sub.household_id IS NULL
        AND COALESCE(n_sub.link, '') LIKE '/admin%'
      ORDER BY n_sub.id, length(h.name) DESC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;
END $$;
