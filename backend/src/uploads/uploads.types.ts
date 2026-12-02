import type { ReadStream } from "node:fs";
import type { ResourceKey } from "../auth/permissions";

export const UPLOAD_PURPOSES = [
  "journal",
  "harvest",
  "stamp",
  "approval",
  "violation",
  "news",
  "catalog",
  "avatar",
  "lab",
  "inspection",
] as const;

export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

/** Mục đích hộ dân được phép tải tệp lên; các mục đích còn lại chỉ dành cho cán bộ. */
export const FARMER_PURPOSES: ReadonlySet<UploadPurpose> = new Set([
  "journal",
  "harvest",
  "stamp",
  "approval",
  "violation",
  "avatar",
]);

/** Mục đích trả về URL công khai mặc định qua `/api/public/files/<public_token>` khi mới tải lên. */
export const PUBLIC_PURPOSES: ReadonlySet<UploadPurpose> = new Set([
  "news",
  "catalog",
  "avatar",
  "lab",
  "inspection",
]);

/** Mục đích tuyệt đối không bao giờ phục vụ qua `/api/public/files/:token` dù có token. */
export const STRICT_INTERNAL_PURPOSES: ReadonlySet<UploadPurpose> = new Set(["approval", "violation", "stamp"]);

export const PURPOSE_RESOURCE: Partial<Record<UploadPurpose, ResourceKey>> = {
  journal: "journal",
  harvest: "harvest",
  stamp: "stamps",
  approval: "approvals",
  violation: "violations",
  avatar: "households",
  lab: "testing",
  inspection: "minutes",
};

export const PURPOSE_WRITE_RESOURCE: Record<UploadPurpose, ResourceKey> = {
  journal: "journal",
  harvest: "harvest",
  stamp: "stamps",
  approval: "approvals",
  violation: "violations",
  news: "news",
  catalog: "pesticides",
  avatar: "households",
  lab: "testing",
  inspection: "minutes",
};

export const VIDEO_PURPOSES: ReadonlySet<UploadPurpose> = new Set([
  "journal",
  "harvest",
  "approval",
  "violation",
  "news",
  "inspection",
]);

export const DEFAULT_MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_DB_INLINE_BYTES = 2 * 1024 * 1024;
export const ORPHAN_SWEEP_INTERVAL_MS = 6 * 3600_000;
export const ATTACHMENT_META_COLUMNS =
  "id, public_token, owner_user_id, household_id, purpose, storage_key, original_name, mime_type, size_bytes";

export interface DetectedType {
  mime: string;
  ext: string;
}

export interface HouseholdStorageIdentity {
  householdId: number;
  householdCode: string;
  householdName: string;
  villageName: string | null;
  folderKey: string;
}

export interface ManifestRecord {
  attachmentId: number;
  file: string;
  purpose: UploadPurpose;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  originalName: string | null;
  householdId: number | null;
  householdCode: string | null;
  householdName: string | null;
  uploadedByUserId: number | null;
  uploadedByName: string | null;
  recordedAt: string;
}

export interface AttachmentRow {
  id: number;
  public_token: string;
  owner_user_id: number | null;
  household_id: number | null;
  purpose: UploadPurpose;
  storage_key: string;
  original_name: string | null;
  mime_type: string;
  size_bytes: number;
}

export interface OpenedAttachmentFile {
  totalBytes: number;
  close: () => Promise<void>;
  createStream: (range?: { start: number; end: number }) => ReadStream;
}

export interface UploadedFileInput {
  buffer: Buffer;
  originalname?: string;
  size: number;
}
