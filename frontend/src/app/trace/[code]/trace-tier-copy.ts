import type { TraceLang } from "./trace-i18n";

export const DOSSIER_EXTENDED_COPY: Record<
  TraceLang,
  {
    zonesTitle: string;
    zonesTotalFmt: (kg: string) => string;
    partSuffixFmt: (cur: number, total: number) => string;
    continuedInlineSuffix: string;
    colNo: string;
    colPuc: string;
    colVillage: string;
    colZoneScale: string;
    colContribWeight: string;
    colStatus: string;
    zoneScaleFmt: (hhCount: number, areaText: string | null) => string;
    statusQualified: string;
    statusReview: string;
    quotaTitleFmt: (year: number) => string;
    quotaWithin: string;
    quotaOver: string;
    zoneTotalLabel: string;
    colPlotCode: string;
    colOrchardScale: string;
    colMaxQuota: string;
    colUsed: string;
    colRemain: string;
    orchardScaleFmt: (areaText: string, treesText: string | null) => string;
    quotaPctSubFmt: (pct: number) => string;
    labsTitle: string;
    colLabCert: string;
    colSampleDate: string;
    colCd: string;
    colYellowO: string;
    colResidue: string;
    labVerifySubLink: string;
    yellowOPos: string;
    yellowONeg: string;
    labPass: string;
    labFail: string;
    packingTitle: string;
    specZoneGeoCheck: string;
    zoneGeoMatchFmt: (count: number, puc: string) => string;
    zoneGeoMismatchFmt: (codes: string[]) => string;
    specGradeRatio: string;
    specAvgBrix: string;
    specTreatment: string;
    specTransport: string;
    specTemp: string;
    specSchedule: string;
    notRecordedYet: string;
    authHhTitlePlot: string;
    hhPlotsTitle: string;
    colHhIdentity: string;
    colCadastralGis: string;
    colCadastralOnly: string;
    colCoordOnly: string;
    hhCodePrefix: string;
    areaLocPrefix: string;
    phonePrefix: string;
    cccdPrefix: string;
    cadastralFmt: (sheet: string | null, parcel: string | null) => string;
    coordFmt: (lat: string, lng: string) => string;
    openGisBtn: string;
    emptyAuthHh: string;
    diariesTitle: string;
    colDate: string;
    colHhPlot: string;
    colDiaryActivity: string;
    plotRefFmt: (code: string) => string;
    recordedByFmt: (name: string) => string;
    diaryValid: string;
    diaryHtxVerified: string;
    diarySelfDeclared: string;
    verifiedByFmt: (who: string, dateText: string | null) => string;
    diaryLate: string;
    diaryWarn: string;
    gpsShort: string;
    signboardShort: string;
    trustHighShort: string;
    trustReviewShort: string;
    offlineSyncShort: string;
    viewFieldPhotoBtn: string;
    emptyDiaries: string;
    minutesTitle: string;
    colMinuteCode: string;
    colInspectorLoc: string;
    colResult: string;
    viewMinutePhotoBtn: string;
    emptyMinutes: string;
    violationsTitle: string;
    colViolationDesc: string;
    colSeverity: string;
    sevCritical: string;
    sevWarning: string;
    immutableTitle: string;
    colAuditTime: string;
    colAuditActor: string;
    colAuditDiff: string;
    colAuditHash: string;
    opUpdate: string;
    opDelete: string;
    deletedSnapshotFmt: (summary: string) => string;
  }
> = {
  vi: {
    zonesTitle: "VÙNG TRỒNG THAM GIA",
    zonesTotalFmt: (kg) => `TỔNG: ${kg} KG`,
    partSuffixFmt: (c, t) => ` - PHẦN ${c}/${t}`,
    continuedInlineSuffix: ", phần tiếp",
    colNo: "STT",
    colPuc: "MÃ VÙNG TRỒNG",
    colVillage: "KHU VỰC",
    colZoneScale: "QUY MÔ",
    colContribWeight: "SẢN LƯỢNG",
    colStatus: "TRẠNG THÁI",
    zoneScaleFmt: (hh, area) => (area ? `${hh} hộ, ${area} ha` : `${hh} hộ`),
    statusQualified: "Đủ điều kiện",
    statusReview: "Cần rà soát",
    quotaTitleFmt: (yr) => `ĐỊNH MỨC SẢN LƯỢNG VỤ ${yr}`,
    quotaWithin: "ĐẠT ĐỊNH MỨC",
    quotaOver: "VƯỢT ĐỊNH MỨC",
    zoneTotalLabel: "Tổng vùng nguồn",
    colPlotCode: "THỬA ĐẤT",
    colOrchardScale: "QUY MÔ",
    colMaxQuota: "TRẦN CẢ VỤ",
    colUsed: "ĐÃ XUẤT",
    colRemain: "CÒN LẠI",
    orchardScaleFmt: (area, trees) => (trees ? `${area} ha, ${trees} cây` : `${area} ha`),
    quotaPctSubFmt: (pct) => `Đạt ${pct}% định mức`,
    labsTitle: "KẾT QUẢ KIỂM NGHIỆM MẪU",
    colLabCert: "SỐ PHIẾU",
    colSampleDate: "NGÀY MẪU",
    colCd: "CADIMI",
    colYellowO: "VÀNG O",
    colResidue: "DƯ LƯỢNG BVTV",
    labVerifySubLink: "Đối chiếu Lab",
    yellowOPos: "Dương tính",
    yellowONeg: "Âm tính",
    labPass: "Đạt",
    labFail: "Không đạt",
    packingTitle: "ĐÓNG GÓI VÀ VẬN CHUYỂN",
    specZoneGeoCheck: "Đối chiếu mã vùng thửa nguồn",
    zoneGeoMatchFmt: (count, puc) => `Khớp ${count}/${count} thửa thuộc mã vùng ${puc}`,
    zoneGeoMismatchFmt: (codes) => `Khác mã vùng chính tại thửa: ${codes.join(", ")}`,
    specGradeRatio: "Tỷ lệ hạng A / B / C",
    specAvgBrix: "Độ ngọt bình quân",
    specTreatment: "Phương pháp sơ chế",
    specTransport: "Đơn vị vận tải",
    specTemp: "Nhiệt độ bảo quản",
    specSchedule: "Lịch xuất / dự kiến đến",
    notRecordedYet: "Chưa cập nhật",
    authHhTitlePlot: "CHỦ HỘ VÀ ĐỊA CHÍNH THỬA ĐẤT",
    hhPlotsTitle: "DANH MỤC THỬA ĐẤT CANH TÁC",
    colHhIdentity: "CHỦ HỘ",
    colCadastralGis: "ĐỊA CHÍNH VÀ TỌA ĐỘ",
    colCadastralOnly: "ĐỊA CHÍNH",
    colCoordOnly: "TỌA ĐỘ TÂM",
    hhCodePrefix: "Mã hộ",
    areaLocPrefix: "Khu vực",
    phonePrefix: "SĐT",
    cccdPrefix: "CCCD",
    cadastralFmt: (s, p) => `Tờ ${s || "-"}, Thửa ${p || "-"}`,
    coordFmt: (lat, lng) => `${lat}°B, ${lng}°Đ`,
    openGisBtn: "Xem bản đồ",
    emptyAuthHh: "Chưa có dữ liệu hộ canh tác.",
    diariesTitle: "NHẬT KÝ CANH TÁC",
    colDate: "NGÀY",
    colHhPlot: "HỘ VÀ THỬA",
    colDiaryActivity: "CÔNG VIỆC CANH TÁC",
    plotRefFmt: (c) => `Thửa ${c}`,
    recordedByFmt: (name) => `Ghi hộ: ${name}`,
    diaryValid: "Hợp lệ",
    diaryHtxVerified: "HTX đã xác minh",
    diarySelfDeclared: "Tự khai báo",
    verifiedByFmt: (who, dt) => (dt ? `${who}, ngày ${dt}` : who),
    diaryLate: "Bổ sung sau",
    diaryWarn: "Vượt ngưỡng",
    gpsShort: "Khớp GPS thửa",
    signboardShort: "Khớp QR thửa",
    trustHighShort: "Xác thực thực địa cao",
    trustReviewShort: "Cần đối chiếu thực địa",
    offlineSyncShort: "Ghi ngoại tuyến, đã đồng bộ",
    viewFieldPhotoBtn: "Xem ảnh",
    emptyDiaries: "Chưa có nhật ký canh tác.",
    minutesTitle: "BIÊN BẢN KIỂM TRA THỰC ĐỊA",
    colMinuteCode: "MÃ BIÊN BẢN",
    colInspectorLoc: "CÁN BỘ VÀ ĐỊA ĐIỂM",
    colResult: "KẾT LUẬN",
    viewMinutePhotoBtn: "Xem ảnh",
    emptyMinutes: "Chưa có biên bản kiểm tra.",
    violationsTitle: "CẢNH BÁO VI PHẠM",
    colViolationDesc: "NỘI DUNG",
    colSeverity: "MỨC ĐỘ",
    sevCritical: "Nghiêm trọng",
    sevWarning: "Nhắc nhở",
    immutableTitle: "NHẬT KÝ KIỂM TOÁN THAY ĐỔI BẤT BIẾN",
    colAuditTime: "THỜI ĐIỂM",
    colAuditActor: "ĐỐI TƯỢNG VÀ NGƯỜI SỬA",
    colAuditDiff: "NỘI DUNG THAY ĐỔI",
    colAuditHash: "NIÊM PHONG",
    opUpdate: "Cập nhật dữ liệu",
    opDelete: "Xóa bản ghi",
    deletedSnapshotFmt: (s) => `Bản ghi trước khi xóa: ${s}`,
  },
  en: {
    zonesTitle: "SOURCE GROWING ZONES",
    zonesTotalFmt: (kg) => `TOTAL: ${kg} KG`,
    partSuffixFmt: (c, t) => `, PART ${c}/${t}`,
    continuedInlineSuffix: ", continued",
    colNo: "NO",
    colPuc: "ZONE CODE",
    colVillage: "AREA",
    colZoneScale: "SCALE",
    colContribWeight: "WEIGHT",
    colStatus: "STATUS",
    zoneScaleFmt: (hh, area) => (area ? `${hh} growers, ${area} ha` : `${hh} growers`),
    statusQualified: "Qualified",
    statusReview: "In Review",
    quotaTitleFmt: (yr) => `SEASON ${yr} YIELD QUOTA`,
    quotaWithin: "WITHIN QUOTA",
    quotaOver: "OVER QUOTA",
    zoneTotalLabel: "Source zone total",
    colPlotCode: "PLOT",
    colOrchardScale: "SCALE",
    colMaxQuota: "SEASON CAP",
    colUsed: "USED",
    colRemain: "REMAINING",
    orchardScaleFmt: (area, trees) => (trees ? `${area} ha, ${trees} trees` : `${area} ha`),
    quotaPctSubFmt: (pct) => `${pct}% of cap`,
    labsTitle: "LAB TEST RESULTS",
    colLabCert: "REPORT NO",
    colSampleDate: "SAMPLED",
    colCd: "CADMIUM",
    colYellowO: "YELLOW O",
    colResidue: "RESIDUE",
    labVerifySubLink: "Lab Portal",
    yellowOPos: "Positive",
    yellowONeg: "Negative",
    labPass: "Pass",
    labFail: "Fail",
    packingTitle: "PACKING & COLD CHAIN",
    specZoneGeoCheck: "Source plot zone check",
    zoneGeoMatchFmt: (count, puc) => `Matched ${count}/${count} plots in zone ${puc}`,
    zoneGeoMismatchFmt: (codes) => `Cross-zone plots: ${codes.join(", ")}`,
    specGradeRatio: "Grade A / B / C",
    specAvgBrix: "Average Brix",
    specTreatment: "Post-harvest treatment",
    specTransport: "Carrier & plate",
    specTemp: "Cold storage temp",
    specSchedule: "Departure / ETA",
    notRecordedYet: "Not updated",
    authHhTitlePlot: "GROWER & PARCEL BOUNDARIES",
    hhPlotsTitle: "REGISTERED ORCHARD PLOTS",
    colHhIdentity: "GROWER",
    colCadastralGis: "CADASTRAL & COORDINATES",
    colCadastralOnly: "CADASTRAL",
    colCoordOnly: "CENTER GPS",
    hhCodePrefix: "ID",
    areaLocPrefix: "Area",
    phonePrefix: "Tel",
    cccdPrefix: "Citizen ID",
    cadastralFmt: (s, p) => `Sheet ${s || "-"}, Parcel ${p || "-"}`,
    coordFmt: (lat, lng) => `${lat}°N, ${lng}°E`,
    openGisBtn: "View map",
    emptyAuthHh: "No grower records.",
    diariesTitle: "CULTIVATION LOG",
    colDate: "DATE",
    colHhPlot: "GROWER & PLOT",
    colDiaryActivity: "ACTIVITY",
    plotRefFmt: (c) => `Plot ${c}`,
    recordedByFmt: (name) => `By ${name}`,
    diaryValid: "Verified",
    diaryHtxVerified: "Coop verified",
    diarySelfDeclared: "Self-declared",
    verifiedByFmt: (who, dt) => (dt ? `${who}, ${dt}` : who),
    diaryLate: "Logged later",
    diaryWarn: "Over limit",
    gpsShort: "In-plot GPS",
    signboardShort: "Plot QR matched",
    trustHighShort: "High field assurance",
    trustReviewShort: "Field check advised",
    offlineSyncShort: "Offline captured & synced",
    viewFieldPhotoBtn: "View photo",
    emptyDiaries: "No cultivation logs.",
    minutesTitle: "FIELD INSPECTION MINUTES",
    colMinuteCode: "MINUTE NO",
    colInspectorLoc: "INSPECTOR & SITE",
    colResult: "RESULT",
    viewMinutePhotoBtn: "View photo",
    emptyMinutes: "No inspection minutes.",
    violationsTitle: "COMPLIANCE WARNINGS",
    colViolationDesc: "DETAILS",
    colSeverity: "SEVERITY",
    sevCritical: "Critical",
    sevWarning: "Advisory",
    immutableTitle: "IMMUTABLE CHANGE AUDIT TRAIL",
    colAuditTime: "TIMESTAMP",
    colAuditActor: "TARGET & ACTOR",
    colAuditDiff: "RECORDED CHANGE",
    colAuditHash: "HASH SEAL",
    opUpdate: "Updated record",
    opDelete: "Deleted record",
    deletedSnapshotFmt: (s) => `Snapshot before deletion: ${s}`,
  },
  zh: {
    zonesTitle: "供货种植产区",
    zonesTotalFmt: (kg) => `总重：${kg} KG`,
    partSuffixFmt: (c, t) => `，第 ${c}/${t} 部分`,
    continuedInlineSuffix: "，续",
    colNo: "序号",
    colPuc: "产区编码",
    colVillage: "所属村组",
    colZoneScale: "规模",
    colContribWeight: "供货量",
    colStatus: "状态",
    zoneScaleFmt: (hh, area) => (area ? `${hh} 户, ${area} 公顷` : `${hh} 户`),
    statusQualified: "合格",
    statusReview: "待复核",
    quotaTitleFmt: (yr) => `${yr} 产季产量定额`,
    quotaWithin: "符合定额",
    quotaOver: "超出定额",
    zoneTotalLabel: "产区汇总",
    colPlotCode: "地块",
    colOrchardScale: "规模",
    colMaxQuota: "产季上限",
    colUsed: "已出货",
    colRemain: "剩余额度",
    orchardScaleFmt: (area, trees) => (trees ? `${area} 公顷, ${trees} 株` : `${area} 公顷`),
    quotaPctSubFmt: (pct) => `占上限 ${pct}%`,
    labsTitle: "实验室检测结果",
    colLabCert: "报告编号",
    colSampleDate: "采样日期",
    colCd: "镉",
    colYellowO: "碱性嫩黄O",
    colResidue: "农残指标",
    labVerifySubLink: "机构核验",
    yellowOPos: "检出",
    yellowONeg: "未检出",
    labPass: "合格",
    labFail: "不合格",
    packingTitle: "分级包装与冷链运输",
    specZoneGeoCheck: "供货地块产区编码核对",
    zoneGeoMatchFmt: (count, puc) => `全部一致，${count}/${count} 个地块属 ${puc}`,
    zoneGeoMismatchFmt: (codes) => `跨片区地块：${codes.join(", ")}`,
    specGradeRatio: "A / B / C 级占比",
    specAvgBrix: "平均糖度",
    specTreatment: "采后处理",
    specTransport: "承运商与车牌",
    specTemp: "冷链温控",
    specSchedule: "发车 / 预计到达",
    notRecordedYet: "未更新",
    authHhTitlePlot: "种植户与地籍边界",
    hhPlotsTitle: "登记种植地块明细",
    colHhIdentity: "农户",
    colCadastralGis: "地籍与坐标",
    colCadastralOnly: "地籍图号",
    colCoordOnly: "中心坐标",
    hhCodePrefix: "户号",
    areaLocPrefix: "村组",
    phonePrefix: "电话",
    cccdPrefix: "证件",
    cadastralFmt: (s, p) => `图幅 ${s || "-"}, 地籍 ${p || "-"}`,
    coordFmt: (lat, lng) => `${lat}°N, ${lng}°E`,
    openGisBtn: "查看地图",
    emptyAuthHh: "暂无农户记录。",
    diariesTitle: "果园农事台账",
    colDate: "日期",
    colHhPlot: "农户与地块",
    colDiaryActivity: "农事内容",
    plotRefFmt: (c) => `地块 ${c}`,
    recordedByFmt: (name) => `代录：${name}`,
    diaryValid: "合规",
    diaryHtxVerified: "合作社已核验",
    diarySelfDeclared: "自主申报",
    verifiedByFmt: (who, dt) => (dt ? `${who}，${dt}` : who),
    diaryLate: "事后补录",
    diaryWarn: "超标预警",
    gpsShort: "地块内GPS核实",
    signboardShort: "地块二维码一致",
    trustHighShort: "高可信现场核验",
    trustReviewShort: "建议现场复核",
    offlineSyncShort: "离线采集已同步",
    viewFieldPhotoBtn: "查看照片",
    emptyDiaries: "暂无农事记录。",
    minutesTitle: "现场巡检笔录",
    colMinuteCode: "笔录编号",
    colInspectorLoc: "核查员与地点",
    colResult: "结论",
    viewMinutePhotoBtn: "查看照片",
    emptyMinutes: "暂无巡检笔录。",
    violationsTitle: "合规预警记录",
    colViolationDesc: "说明",
    colSeverity: "级别",
    sevCritical: "严重",
    sevWarning: "提示",
    immutableTitle: "不可篡改变更审计日志",
    colAuditTime: "记录时间",
    colAuditActor: "变更对象与经办人",
    colAuditDiff: "变更前后内容对比",
    colAuditHash: "哈希封存",
    opUpdate: "更新数据",
    opDelete: "删除记录",
    deletedSnapshotFmt: (s) => `删除前快照：${s}`,
  },
};

export const IMMUTABLE_FIELD_LABELS: Record<string, Record<TraceLang, string>> = {
  code: { vi: "Mã số", en: "Code", zh: "编号" },
  zone_code: { vi: "Mã vùng trồng", en: "Zone code", zh: "产区编码" },
  plot_code: { vi: "Mã thửa", en: "Plot code", zh: "地块编号" },
  variety: { vi: "Giống", en: "Variety", zh: "品种" },
  product_name: { vi: "Tên sản phẩm", en: "Product name", zh: "产品名称" },
  brand_name: { vi: "Nhãn hiệu", en: "Brand", zh: "品牌商标" },
  expiry_on: { vi: "Hạn sử dụng", en: "Best before", zh: "保质期至" },
  storage_condition: { vi: "Điều kiện bảo quản", en: "Storage", zh: "贮存条件" },
  weight_tons: { vi: "Khối lượng lô (tấn)", en: "Lot weight (tons)", zh: "批次重量(吨)" },
  weight_kg: { vi: "Sản lượng đóng góp (kg)", en: "Contributed weight (kg)", zh: "供货重量(kg)" },
  harvested_on: { vi: "Ngày thu hoạch", en: "Harvest date", zh: "采收日期" },
  packed_on: { vi: "Ngày đóng gói", en: "Packing date", zh: "包装日期" },
  exported_on: { vi: "Ngày xuất khẩu", en: "Export date", zh: "出厂日期" },
  market: { vi: "Thị trường", en: "Market", zh: "出口市场" },
  status: { vi: "Trạng thái", en: "Status", zh: "状态" },
  revoked_reason: { vi: "Lý do thu hồi", en: "Recall reason", zh: "召回原因" },
  phyto_cert_no: { vi: "Số giấy kiểm dịch", en: "Phytosanitary cert", zh: "植检证书号" },
  phyto_issued_on: { vi: "Ngày cấp kiểm dịch", en: "Phyto issue date", zh: "植检签发日" },
  avg_brix: { vi: "Độ ngọt Brix", en: "Avg Brix", zh: "平均糖度" },
  grade_a_pct: { vi: "Tỷ lệ hạng A (%)", en: "Grade A (%)", zh: "A级占比(%)" },
  grade_b_pct: { vi: "Tỷ lệ hạng B (%)", en: "Grade B (%)", zh: "B级占比(%)" },
  grade_c_pct: { vi: "Tỷ lệ hạng C (%)", en: "Grade C (%)", zh: "C级占比(%)" },
  treatment_method: { vi: "Phương pháp sơ chế", en: "Treatment", zh: "采后处理" },
  transporter: { vi: "Đơn vị vận tải", en: "Carrier", zh: "承运单位" },
  vehicle_plate: { vi: "Biển số xe", en: "Vehicle plate", zh: "车牌号" },
  temperature_c: { vi: "Nhiệt độ lạnh (°C)", en: "Cold temp (°C)", zh: "冷链温度(°C)" },
  entry_on: { vi: "Ngày nhật ký", en: "Entry date", zh: "记录日期" },
  sprayed_on: { vi: "Ngày phun thuốc", en: "Spray date", zh: "施药日期" },
  activity: { vi: "Công việc canh tác", en: "Activity", zh: "农事作业" },
  note: { vi: "Ghi chú", en: "Note", zh: "备注" },
  dose: { vi: "Liều lượng", en: "Dosage", zh: "施用剂量" },
  isolation_days: { vi: "Số ngày cách ly", en: "Withdrawal days", zh: "安全间隔天数" },
  mrl_status: { vi: "Đánh giá MRL", en: "MRL check", zh: "农残评估" },
  verification_status: { vi: "Trạng thái xác minh", en: "Verification status", zh: "核验状态" },
  verified_by_name: { vi: "Cán bộ xác minh", en: "Verified by", zh: "核验人员" },
  sampled_on: { vi: "Ngày lấy mẫu", en: "Sample date", zh: "采样日期" },
  lab: { vi: "Đơn vị kiểm nghiệm", en: "Testing lab", zh: "检测机构" },
  cd_mg_kg: { vi: "Hàm lượng Cadimi", en: "Cadmium (mg/kg)", zh: "镉含量" },
  yellow_o_positive: { vi: "Chỉ tiêu Vàng O", en: "Yellow O", zh: "碱性嫩黄O" },
  residue_mg_kg: { vi: "Dư lượng BVTV", en: "Residue (mg/kg)", zh: "综合农残" },
  chlorpyrifos_mg_kg: { vi: "Chlorpyrifos", en: "Chlorpyrifos", zh: "毒死蜱" },
  result: { vi: "Kết quả", en: "Result", zh: "检测结果" },
  max_quota_kg: { vi: "Trần sản lượng vụ (kg)", en: "Season quota (kg)", zh: "产季定额上限(kg)" },
  tree_count: { vi: "Số cây cho trái", en: "Bearing trees", zh: "挂果树数" },
  area_ha: { vi: "Diện tích (ha)", en: "Area (ha)", zh: "面积(公顷)" },
  product_image_id: { vi: "Ảnh sản phẩm lô hàng", en: "Product image", zh: "批次产品图片" },
};

export const SKIPPED_IMMUTABLE_DIFF_KEYS = new Set([
  "updated_at",
  "created_at",
  "verified_at",
  "verified_by_user_id",
  "server_recorded_at",
  "prev_hash",
  "record_hash",
]);
