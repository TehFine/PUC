/** Một lần khai báo chăm sóc có thể tạo đồng thời bản ghi canh tác và phun thuốc. */
export function excludeLinkedSpraySql(alias: "sr" | "s") {
  return `AND NOT EXISTS (
    SELECT 1 FROM care_milestone_declarations linked
    WHERE linked.household_id = ${alias}.household_id AND linked.spray_record_id = ${alias}.id
      AND linked.journal_entry_id IS NOT NULL
  )`;
}

/** Dùng chung cho hồ sơ, thống kê theo hộ và tổng quan nông hộ. Lọc household_id ở truy vấn ngoài. */
export function diaryEventsSql(hasCare: boolean): string {
  return `SELECT 'journal' AS kind, id, household_id, entry_on,
                 COALESCE(server_recorded_at, created_at) AS recorded_at
            FROM journal_entries
          UNION ALL
          SELECT 'spray', sr.id, sr.household_id, sr.sprayed_on, COALESCE(sr.server_recorded_at, sr.created_at)
            FROM spray_records sr WHERE true ${hasCare ? excludeLinkedSpraySql("sr") : ""}
          ${hasCare ? `UNION ALL
          SELECT 'care', id, household_id, performed_on, COALESCE(declared_at, created_at)
            FROM care_milestone_declarations
           WHERE journal_entry_id IS NULL AND spray_record_id IS NULL` : ""}`;
}
