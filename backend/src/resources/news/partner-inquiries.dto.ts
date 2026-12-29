import { IsIn, IsInt, IsString, Max, MaxLength, Min, ValidateIf } from "class-validator";

const STATUSES = ["pending", "contacted", "completed"] as const;
type InquiryStatus = typeof STATUSES[number];

export class SearchInquiriesDto {
  @IsInt() @Min(1) @Max(10000000)
  page = 1;

  @IsInt() @Min(1) @Max(100)
  pageSize = 25;

  @IsString() @MaxLength(160)
  q = "";

  @IsIn(["", ...STATUSES])
  status: InquiryStatus | "" = "";
}

export class UpdateInquiryDto {
  @IsIn(STATUSES)
  status!: InquiryStatus;

  @ValidateIf((_, id) => id !== null)
  @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER)
  assigneeId!: number | null;

  @IsString() @MaxLength(2000)
  resultNote!: string;

  @IsInt() @Min(1) @Max(2147483646)
  version!: number;
}

export function inquiryLink(id: number) {
  return `/admin?section=news&sub=inquiries#inquiry-${id}`;
}
