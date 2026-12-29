import { attachmentUrlSql, attachmentUrlsSql, publicAttachmentUrlSql } from "../../common/sql/rows";

/** Dùng chung cho danh sách phun thuốc và nhật ký tổng hợp. */
export const SPRAY_FIELDS = `t.id, t.sprayed_on, t.household_id, h.name AS household_name,
      ${publicAttachmentUrlSql("h.avatar_id")} AS household_avatar_url, t.plot_code,
      t.pesticide_id, p.name AS pesticide_name, t.source, t.dose, t.area_ha, t.isolation_days, t.mrl_status,
      t.note, t.photo_id, t.photo_ids,
      ${attachmentUrlSql("t.photo_id")} AS photo_url,
      ${attachmentUrlsSql("t.photo_ids", "t.photo_id")} AS photo_urls,
      t.latitude, t.longitude, t.gps_accuracy_m::float8 AS gps_accuracy_m, t.gps_verified, t.gps_distance_m::float8 AS gps_distance_m,
      t.capture_source, t.client_captured_at, t.offline_queued, t.signboard_qr_verified, t.trust_level, t.trust_flags,
      t.server_recorded_at,
      to_char(t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS declared_on,
      GREATEST(0, ((t.server_recorded_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - t.sprayed_on))::int AS late_declaration_days,
      t.entry_delay_hours::float8 AS entry_delay_hours,
      t.is_late_entry, t.late_reason, t.record_hash,
      t.verification_status, t.verified_by_user_id, t.verified_by_name, t.verified_at,
      t.recorded_by_role, t.updated_by_user_id, t.updated_by_name, t.updated_by_role, t.updated_at, t.edit_count`;
