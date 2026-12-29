-- Giữ nguyên nội dung cũ. Các yêu cầu chưa được phân loại bắt đầu ở trạng thái chờ.
ALTER TABLE partner_inquiries
  ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'contacted', 'completed')),
  ADD COLUMN assignee_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN result_note VARCHAR(2000) NOT NULL DEFAULT '',
  ADD COLUMN updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN updated_at TIMESTAMPTZ,
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX partner_inquiries_status_created_idx ON partner_inquiries (status, created_at DESC, id DESC);
CREATE INDEX partner_inquiries_assignee_idx ON partner_inquiries (assignee_id) WHERE assignee_id IS NOT NULL;
