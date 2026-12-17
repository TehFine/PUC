-- 050_notification_media_and_actor.sql
-- Bổ sung người thực hiện (`actor_user_id`), ảnh minh chứng đính kèm (`media_attachment_id`) và đường dẫn ảnh (`media_url`)
-- cho bảng `notifications` để màn hình thông báo toàn hệ thống hiển thị đồng thời avatar tròn lớn bên trái và ảnh thu nhỏ bên phải.

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS media_attachment_id BIGINT REFERENCES attachments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS media_url TEXT;

CREATE INDEX IF NOT EXISTS idx_notifications_actor_user_id
  ON notifications(actor_user_id)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_media_attachment_id
  ON notifications(media_attachment_id)
  WHERE media_attachment_id IS NOT NULL;

DO $$
BEGIN
  -- 1. Đối chiếu ảnh hiện trường từ nhật ký canh tác (`journal_entries`) cho các thông báo nhật ký sẵn có.
  IF to_regclass('public.journal_entries') IS NOT NULL AND to_regclass('public.attachments') IS NOT NULL THEN
    UPDATE notifications n
    SET media_attachment_id = matched.att_id
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        att.id AS att_id
      FROM notifications n_sub
      JOIN users u_rec ON u_rec.id = n_sub.user_id
      JOIN journal_entries je
        ON je.household_id = COALESCE(n_sub.household_id, u_rec.household_id)
       AND je.created_at BETWEEN n_sub.created_at - interval '10 minutes' AND n_sub.created_at + interval '10 minutes'
      JOIN LATERAL unnest(
        CASE
          WHEN cardinality(je.photo_ids) > 0 THEN je.photo_ids
          WHEN je.photo_id IS NOT NULL THEN ARRAY[je.photo_id]
          ELSE ARRAY[]::bigint[]
        END
      ) WITH ORDINALITY AS u_att(att_id, ord) ON true
      JOIN attachments att
        ON att.id = u_att.att_id
       AND att.mime_type LIKE 'image/%'
      WHERE n_sub.media_attachment_id IS NULL
        AND (
          COALESCE(n_sub.link, '') LIKE '%section=journal%'
          OR COALESCE(n_sub.link, '') LIKE '%tab=diary%'
        )
      ORDER BY
        n_sub.id,
        abs(extract(epoch FROM (je.created_at - n_sub.created_at))) ASC,
        u_att.ord ASC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;

  -- 2. Đối chiếu ảnh từ nhật ký phun thuốc (`spray_records`) cho các thông báo phun thuốc sẵn có.
  IF to_regclass('public.spray_records') IS NOT NULL AND to_regclass('public.attachments') IS NOT NULL THEN
    UPDATE notifications n
    SET media_attachment_id = matched.att_id
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        att.id AS att_id
      FROM notifications n_sub
      JOIN users u_rec ON u_rec.id = n_sub.user_id
      JOIN spray_records sr
        ON sr.household_id = COALESCE(n_sub.household_id, u_rec.household_id)
       AND sr.created_at BETWEEN n_sub.created_at - interval '10 minutes' AND n_sub.created_at + interval '10 minutes'
      JOIN LATERAL unnest(
        CASE
          WHEN cardinality(sr.photo_ids) > 0 THEN sr.photo_ids
          WHEN sr.photo_id IS NOT NULL THEN ARRAY[sr.photo_id]
          ELSE ARRAY[]::bigint[]
        END
      ) WITH ORDINALITY AS u_att(att_id, ord) ON true
      JOIN attachments att
        ON att.id = u_att.att_id
       AND att.mime_type LIKE 'image/%'
      WHERE n_sub.media_attachment_id IS NULL
        AND (
          COALESCE(n_sub.link, '') LIKE '%spray%'
          OR COALESCE(n_sub.link, '') LIKE '%tab=diary%'
        )
      ORDER BY
        n_sub.id,
        abs(extract(epoch FROM (sr.created_at - n_sub.created_at))) ASC,
        u_att.ord ASC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;

  -- 3. Đối chiếu ảnh hiện trường từ khai báo mốc quy trình chăm sóc (`care_milestone_declarations`).
  IF to_regclass('public.care_milestone_declarations') IS NOT NULL AND to_regclass('public.attachments') IS NOT NULL THEN
    UPDATE notifications n
    SET media_attachment_id = matched.att_id
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        att.id AS att_id
      FROM notifications n_sub
      JOIN users u_rec ON u_rec.id = n_sub.user_id
      JOIN care_milestone_declarations cmd
        ON cmd.household_id = COALESCE(n_sub.household_id, u_rec.household_id)
       AND cmd.declared_at BETWEEN n_sub.created_at - interval '10 minutes' AND n_sub.created_at + interval '10 minutes'
      JOIN LATERAL unnest(
        CASE
          WHEN cardinality(cmd.field_photo_ids) > 0 THEN cmd.field_photo_ids
          WHEN cmd.field_photo_id IS NOT NULL THEN ARRAY[cmd.field_photo_id]
          ELSE ARRAY[]::bigint[]
        END
      ) WITH ORDINALITY AS u_att(att_id, ord) ON true
      JOIN attachments att
        ON att.id = u_att.att_id
       AND att.mime_type LIKE 'image/%'
      WHERE n_sub.media_attachment_id IS NULL
        AND (
          COALESCE(n_sub.link, '') LIKE '%protocol%'
          OR COALESCE(n_sub.link, '') LIKE '%section=journal%'
          OR COALESCE(n_sub.link, '') LIKE '%tab=diary%'
        )
      ORDER BY
        n_sub.id,
        abs(extract(epoch FROM (cmd.declared_at - n_sub.created_at))) ASC,
        u_att.ord ASC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;

  -- 4. Đối chiếu ảnh đại diện bản tin (`news_articles`) cho các thông báo bản tin HTX.
  IF to_regclass('public.news_articles') IS NOT NULL THEN
    UPDATE notifications n
    SET media_url = matched.image_url
    FROM (
      SELECT DISTINCT ON (n_sub.id)
        n_sub.id AS notif_id,
        na.image_url
      FROM notifications n_sub
      JOIN news_articles na
        ON na.image_url IS NOT NULL
       AND length(btrim(na.image_url)) > 0
       AND strpos(n_sub.title, na.title) > 0
      WHERE n_sub.media_url IS NULL
        AND n_sub.media_attachment_id IS NULL
        AND (
          COALESCE(n_sub.link, '') = '/#tin-tuc'
          OR COALESCE(n_sub.link, '') LIKE '/admin?section=news%'
        )
      ORDER BY n_sub.id, length(na.title) DESC
    ) matched
    WHERE n.id = matched.notif_id;
  END IF;
END $$;

