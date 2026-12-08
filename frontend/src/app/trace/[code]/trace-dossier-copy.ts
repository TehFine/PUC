import type { TraceLang } from "./trace-i18n";
import type { OrchardPlotStepCopy } from "./trace-types";

export const DOSSIER_SHEET_COPY: Record<
  TraceLang,
  {
    docTitle: string;
    verifiedDatePrefix: string;
    verifiedDatePending: string;
    originHeading: string;
    destinationHeading: string;
    zoneCodeLabel: string;
    zoneStatusPrefix: string;
    phcCodeLabel: string;
    phcStatusPrefix: string;
    farmersPrefix: string;
    producerEntityPrefix: string;
    taxCodePrefix: string;
    brandPrefix: string;
    gaccPrefix: string;
    geoCheckOkFmt: (count: number) => string;
    geoCheckWarnFmt: (mismatch: number, total: number) => string;
    eventCodePrefix: string;
    matchedEventPrefix: string;
    recordedByStaffPrefix: string;
    marketPrefix: string;
    validUntilPrefix: string;
    productMetaPrefix: string;
    varietyMetaPrefix: string;
    issuedDatePrefix: string;
    lotNoPrefix: string;
    unitSerialPrefix: string;
    colNo: string;
    colStage: string;
    colUnit: string;
    colDate: string;
    colResult: string;
    lotScaleHeading: string;
    unitWeightHeading: string;
    tonsUnit: string;
    rowExpiryDate: string;
    rowStorageCondition: string;
    rowHeavyMetalYellowO: string;
    rowPesticideSafety: string;
    rowFarmJournal: string;
    journalBreakdownFmt: (
      diaryTotal: number,
      verified: number,
      selfDeclared: number,
      minuteCount?: number,
    ) => { main: string; sub: string | null };
    rowYieldCheck: string;
    rowPhytosanitary: string;
    rowFinalStatus: string;
    heavyMetalPassText: string;
    heavyMetalFailText: string;
    pesticidePassText: string;
    pesticideFailText: string;
    phiCompliantText: string;
    journalVerifiedText: string;
    journalReviewText: string;
    withinQuotaText: string;
    overQuotaText: string;
    labReportLineFmt: (code: string, passed: boolean) => string;
    viewLabScanLabel: string;
    verifyLabPortalLabel: string;
    certColHeading: string;
    labUnitPrefix: string;
    labCertPrefix: string;
    supervisionPrefix: string;
    supervisionUnitValue: string;
    showMapBtn: string;
    hideMapBtn: string;
    termsColHeading: string;
    assuranceLine1: string;
    assuranceLine2: string;
    issuerHeading: string;
    continuedLabel: string;
    pageIndicatorFmt: (cur: number, total: number) => string;
  }
> = {
  vi: {
    docTitle: "HỒ SƠ LÔ HÀNG",
    verifiedDatePrefix: "NGÀY XÁC THỰC:",
    verifiedDatePending: "CHỜ XÁC THỰC",
    originHeading: "VÙNG TRỒNG NGUỒN",
    destinationHeading: "ĐÓNG GÓI VÀ XUẤT KHẨU",
    zoneCodeLabel: "Mã vùng trồng",
    zoneStatusPrefix: "Trạng thái vùng",
    phcCodeLabel: "Mã cơ sở đóng gói",
    phcStatusPrefix: "Trạng thái cơ sở",
    farmersPrefix: "Hộ tham gia",
    producerEntityPrefix: "Đơn vị sản xuất",
    taxCodePrefix: "Mã số thuế",
    brandPrefix: "Nhãn hiệu",
    gaccPrefix: "Mã GACC",
    geoCheckOkFmt: (count) => `Đối chiếu ranh giới: ${count}/${count} thửa khớp mã vùng`,
    geoCheckWarnFmt: (mismatch, total) =>
      `Cần đối chiếu mã vùng: ${mismatch}/${total} thửa khác mã chính`,
    eventCodePrefix: "Mã sự kiện",
    matchedEventPrefix: "MÃ SỰ KIỆN",
    recordedByStaffPrefix: "Cán bộ ghi nhận",
    marketPrefix: "Thị trường",
    validUntilPrefix: "Hiệu lực đến",
    productMetaPrefix: "SẢN PHẨM",
    varietyMetaPrefix: "GIỐNG",
    issuedDatePrefix: "cấp ngày",
    lotNoPrefix: "MÃ LÔ",
    unitSerialPrefix: "MÃ ĐƠN VỊ",
    colNo: "STT",
    colStage: "QUY TRÌNH TRUY XUẤT",
    colUnit: "ĐƠN VỊ",
    colDate: "NGÀY",
    colResult: "KẾT QUẢ",
    lotScaleHeading: "KHỐI LƯỢNG LÔ HÀNG",
    unitWeightHeading: "QUY CÁCH ĐƠN VỊ",
    tonsUnit: "tấn",
    rowExpiryDate: "HẠN SỬ DỤNG:",
    rowStorageCondition: "ĐIỀU KIỆN BẢO QUẢN:",
    rowHeavyMetalYellowO: "KIM LOẠI NẶNG VÀ VÀNG O:",
    rowPesticideSafety: "DƯ LƯỢNG THUỐC BVTV:",
    rowFarmJournal: "NHẬT KÝ CANH TÁC:",
    journalBreakdownFmt: (diaryTotal, verified, selfDeclared, minuteCount = 0) => {
      if (diaryTotal <= 0) {
        return {
          main: minuteCount > 0 ? `${minuteCount} biên bản kiểm tra` : "Chưa có bản ghi",
          sub: null,
        };
      }
      const main =
        minuteCount > 0
          ? `${diaryTotal} bản ghi, ${minuteCount} biên bản`
          : `${diaryTotal} bản ghi điện tử`;
      const sub =
        verified > 0 && selfDeclared > 0
          ? `HTX xác minh ${verified}, tự khai báo ${selfDeclared}`
          : verified > 0
            ? "HTX đã xác minh"
            : "Nông hộ khai báo";
      return { main, sub };
    },
    rowYieldCheck: "SẢN LƯỢNG VÙNG TRỒNG:",
    rowPhytosanitary: "KIỂM DỊCH THỰC VẬT:",
    rowFinalStatus: "KẾT LUẬN XÁC THỰC:",
    heavyMetalPassText: "Đạt chuẩn, Không Vàng O",
    heavyMetalFailText: "Cần kiểm tra lại chỉ tiêu",
    pesticidePassText: "Trong ngưỡng an toàn",
    pesticideFailText: "Vượt ngưỡng cho phép",
    phiCompliantText: "Đủ thời gian cách ly",
    journalVerifiedText: "Đã kiểm tra đầy đủ",
    journalReviewText: "Đang rà soát bổ sung",
    withinQuotaText: "Đúng sản lượng vườn nguồn",
    overQuotaText: "Cần đối chiếu sản lượng",
    labReportLineFmt: (code, passed) =>
      passed
        ? `Phiếu ${code}: Đạt chuẩn Cadimi, Vàng O và dư lượng BVTV`
        : `Phiếu ${code}: Cần kiểm tra lại chỉ tiêu an toàn`,
    viewLabScanLabel: "Xem bản scan phiếu kiểm nghiệm",
    verifyLabPortalLabel: "Đối chiếu tại đơn vị kiểm nghiệm",
    certColHeading: "Đơn vị Giám sát và Kiểm định:",
    labUnitPrefix: "Đơn vị kiểm nghiệm",
    labCertPrefix: "Mã phiếu kiểm nghiệm",
    supervisionPrefix: "Giám sát nội bộ",
    supervisionUnitValue: "Ban Kiểm soát Nội bộ HTX Cư Né",
    showMapBtn: "Xem bản đồ vệ tinh vùng trồng",
    hideMapBtn: "Thu gọn bản đồ vệ tinh",
    termsColHeading: "Cam kết Chất lượng và Xuất xứ:",
    assuranceLine1:
      "Thu hoạch từ vùng trồng thành viên đã cấp mã số định danh, canh tác theo quy trình VietGAP và đảm bảo thời gian cách ly an toàn.",
    assuranceLine2: "",
    issuerHeading: "ĐƠN VỊ XÁC THỰC",
    continuedLabel: "Xem tiếp trang sau",
    pageIndicatorFmt: (cur, total) =>
      `Trang ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
  },
  en: {
    docTitle: "LOT DOSSIER",
    verifiedDatePrefix: "VERIFIED:",
    verifiedDatePending: "PENDING REVIEW",
    originHeading: "ORIGIN GROWING ZONE",
    destinationHeading: "PACKHOUSE & DESTINATION",
    zoneCodeLabel: "Growing zone",
    zoneStatusPrefix: "Zone status",
    phcCodeLabel: "Packhouse code",
    phcStatusPrefix: "Facility status",
    farmersPrefix: "Consented growers",
    producerEntityPrefix: "Producer",
    taxCodePrefix: "Tax ID",
    brandPrefix: "Brand",
    gaccPrefix: "GACC ID",
    geoCheckOkFmt: (count) => `Boundary check: ${count}/${count} plots match zone`,
    geoCheckWarnFmt: (mismatch, total) =>
      `Zone check required: ${mismatch}/${total} plots differ from primary zone`,
    eventCodePrefix: "Event ID",
    matchedEventPrefix: "EVENT ID",
    recordedByStaffPrefix: "Recorded by",
    marketPrefix: "Market",
    validUntilPrefix: "Valid until",
    productMetaPrefix: "PRODUCT",
    varietyMetaPrefix: "VARIETY",
    issuedDatePrefix: "issued",
    lotNoPrefix: "LOT NO",
    unitSerialPrefix: "UNIT ID",
    colNo: "NO",
    colStage: "TRACEABILITY STAGE",
    colUnit: "UNIT",
    colDate: "DATE",
    colResult: "STATUS",
    lotScaleHeading: "VERIFIED LOT VOLUME",
    unitWeightHeading: "VERIFIED UNIT SPEC",
    tonsUnit: "tons",
    rowExpiryDate: "BEST BEFORE:",
    rowStorageCondition: "STORAGE CONDITION:",
    rowHeavyMetalYellowO: "HEAVY METALS & YELLOW O:",
    rowPesticideSafety: "PESTICIDE SAFETY:",
    rowFarmJournal: "CULTIVATION LOG:",
    journalBreakdownFmt: (diaryTotal, verified, selfDeclared, minuteCount = 0) => {
      if (diaryTotal <= 0) {
        return {
          main: minuteCount > 0 ? `${minuteCount} inspection minutes` : "No entries yet",
          sub: null,
        };
      }
      const main =
        minuteCount > 0
          ? `${diaryTotal} entries, ${minuteCount} inspections`
          : `${diaryTotal} digital entries`;
      const sub =
        verified > 0 && selfDeclared > 0
          ? `${verified} coop-verified, ${selfDeclared} self-declared`
          : verified > 0
            ? "Coop-verified"
            : "Grower self-declared";
      return { main, sub };
    },
    rowYieldCheck: "ORCHARD YIELD CHECK:",
    rowPhytosanitary: "PHYTOSANITARY CERT:",
    rowFinalStatus: "VERIFICATION STATUS:",
    heavyMetalPassText: "Compliant, Yellow O free",
    heavyMetalFailText: "Requires safety review",
    pesticidePassText: "Within safe limit",
    pesticideFailText: "Above safe limit",
    phiCompliantText: "Safe withdrawal period",
    journalVerifiedText: "Verified & complete",
    journalReviewText: "Under review",
    withinQuotaText: "Matches source orchard",
    overQuotaText: "Yield review required",
    labReportLineFmt: (code, passed) =>
      passed
        ? `Report ${code}: Heavy metals compliant, Yellow O not detected, pesticide residues safe`
        : `Report ${code}: Safety parameter requires review before circulation`,
    viewLabScanLabel: "View scanned lab certificate",
    verifyLabPortalLabel: "Verify with testing lab",
    certColHeading: "Oversight & Testing Units:",
    labUnitPrefix: "Testing facility",
    labCertPrefix: "Lab certificate",
    supervisionPrefix: "Internal oversight",
    supervisionUnitValue: "Cư Né Cooperative Internal Supervisory Board",
    showMapBtn: "Show satellite growing zone map",
    hideMapBtn: "Hide satellite map",
    termsColHeading: "Origin & Quality Commitment:",
    assuranceLine1:
      "Harvested from registered member orchards cultivated under VietGAP standards and safe pre-harvest withdrawal periods.",
    assuranceLine2: "",
    issuerHeading: "ISSUING COOPERATIVE",
    continuedLabel: "Continued on next page",
    pageIndicatorFmt: (cur, total) =>
      `Page ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")}`,
  },
  zh: {
    docTitle: "批次溯源单",
    verifiedDatePrefix: "核验日期:",
    verifiedDatePending: "待核验",
    originHeading: "原产种植区",
    destinationHeading: "包装厂与出口市场",
    zoneCodeLabel: "产区编码",
    zoneStatusPrefix: "产区状态",
    phcCodeLabel: "包装厂编码",
    phcStatusPrefix: "机构状态",
    farmersPrefix: "公开农户",
    producerEntityPrefix: "生产单位",
    taxCodePrefix: "统一税号",
    brandPrefix: "品牌商标",
    gaccPrefix: "海关总署注册号",
    geoCheckOkFmt: (count) => `产区核对：${count}/${count} 个供货地块与注册编码一致`,
    geoCheckWarnFmt: (mismatch, total) =>
      `产区提示：${mismatch}/${total} 个地块与主产区编码不同`,
    eventCodePrefix: "事件编码",
    matchedEventPrefix: "事件编码",
    recordedByStaffPrefix: "经办核验人",
    marketPrefix: "出口市场",
    validUntilPrefix: "有效期至",
    productMetaPrefix: "产品名称",
    varietyMetaPrefix: "品种",
    issuedDatePrefix: "签发于",
    lotNoPrefix: "批次编号",
    unitSerialPrefix: "单件编码",
    colNo: "序号",
    colStage: "溯源环节",
    colUnit: "责任单位",
    colDate: "日期",
    colResult: "结论",
    lotScaleHeading: "批次核定重量",
    unitWeightHeading: "单件核定规格",
    tonsUnit: "吨",
    rowExpiryDate: "保质期至:",
    rowStorageCondition: "贮存条件:",
    rowHeavyMetalYellowO: "重金属与碱性嫩黄O:",
    rowPesticideSafety: "农药残留安全:",
    rowFarmJournal: "果园农事记录:",
    journalBreakdownFmt: (diaryTotal, verified, selfDeclared, minuteCount = 0) => {
      if (diaryTotal <= 0) {
        return {
          main: minuteCount > 0 ? `${minuteCount} 条巡检记录` : "暂无记录",
          sub: null,
        };
      }
      const main =
        minuteCount > 0
          ? `${diaryTotal} 条记录，巡检 ${minuteCount} 条`
          : `${diaryTotal} 条电子记录`;
      const sub =
        verified > 0 && selfDeclared > 0
          ? `合作社已核验 ${verified} 条，农户申报 ${selfDeclared} 条`
          : verified > 0
            ? "合作社已核验"
            : "农户自主申报";
      return { main, sub };
    },
    rowYieldCheck: "果园产量核对:",
    rowPhytosanitary: "植物检疫证书:",
    rowFinalStatus: "批次核验状态:",
    heavyMetalPassText: "检测合格，未检出黄O",
    heavyMetalFailText: "安全指标待复查",
    pesticidePassText: "符合安全标准",
    pesticideFailText: "超出安全标准",
    phiCompliantText: "符合安全间隔期",
    journalVerifiedText: "已完整核对",
    journalReviewText: "正在复核",
    withinQuotaText: "符合源头果园产量",
    overQuotaText: "产量需人工核对",
    labReportLineFmt: (code, passed) =>
      passed
        ? `报告 ${code}：重金属合格、未检出碱性嫩黄O、农药残留符合安全标准`
        : `报告 ${code}：发现安全指标需重新复核`,
    viewLabScanLabel: "查看检测报告扫描件",
    verifyLabPortalLabel: "检测机构官网核实",
    certColHeading: "监管与检测机构:",
    labUnitPrefix: "检测机构",
    labCertPrefix: "检测报告编号",
    supervisionPrefix: "内部监管",
    supervisionUnitValue: "Cư Né 合作社内部监督委员会",
    showMapBtn: "展开产区卫星地图",
    hideMapBtn: "收起卫星地图",
    termsColHeading: "原产地与品质承诺:",
    assuranceLine1:
      "采自已获注册编码的合作社成员果园，严格执行良好农业规范与采前安全间隔期管理。",
    assuranceLine2: "",
    issuerHeading: "签发合作社",
    continuedLabel: "续见下页",
    pageIndicatorFmt: (cur, total) =>
      `第 ${String(cur).padStart(2, "0")} / ${String(total).padStart(2, "0")} 页`,
  },
};

export const PLOT_DOSSIER_COPY: Record<
  TraceLang,
  {
    docTitle: string;
    plotProfileHeading: string;
    zoneOversightHeading: string;
    plotTitleFmt: (code: string) => string;
    varietyYearFmt: (variety: string, year: number | null) => string;
    cropVarietyYearFmt: (variety: string, year: number | null) => string;
    plotCodePrefix: string;
    cropMetaPrefix: string;
    cropName: string;
    processSectionTitle: string;
    colStage: string;
    plotScaleHeading: string;
    treesUnit: string;
    fruitingTreesFmt: (treesText: string) => string;
    rowPucCode: string;
    rowCadastral: string;
    rowParcelCoord: string;
    rowCareJournal: string;
    rowPesticidePhi: string;
    rowPlotSampleTest: string;
    rowLatestLot: string;
    rowPlotFinalStatus: string;
    preHarvestSamplePending: string;
    noLinkedLotYet: string;
    linkedLotPrefix: string;
    plotStatusValid: string;
    plotStatusPending: string;
    plotStatusRevoked: string;
    fieldRecordPrefix: string;
    fieldScheduleFallback: string;
    certColHeading: string;
    termsColHeading: string;
    assuranceLine1: string;
    assuranceLine2: string;
    issuerHeading: string;
    buildSteps: (ctx: {
      plotCode: string;
      pucCode: string;
      coopName: string;
      areaText: string;
      treesText: string | null;
      assessedOn: string | null;
      lastCareOn: string | null;
      lastInspOn: string | null;
      minuteCode: string | null;
      minuteOfficer: string | null;
      firstLabCode: string | null;
      firstLabName: string | null;
      firstLabOn: string | null;
      anyLabFail: boolean;
      isSuspended: boolean;
      isPending: boolean;
      journalOk: boolean;
      journalCount?: number;
      sprayCount?: number;
      isHousehold?: boolean;
    }) => OrchardPlotStepCopy[];
  }
> = {
  vi: {
    docTitle: "HỒ SƠ THỬA ĐẤT",
    plotProfileHeading: "THÔNG TIN THỬA VƯỜN",
    zoneOversightHeading: "VÙNG TRỒNG ĐỊNH DANH VÀ GIÁM SÁT",
    plotTitleFmt: (code) => `Thửa canh tác ${code}`,
    varietyYearFmt: (v, yr) => (yr ? `Giống ${v}, trồng năm ${yr}` : `Giống canh tác: ${v}`),
    cropVarietyYearFmt: (v, yr) =>
      yr ? `Cây trồng: Sầu riêng ${v}, trồng năm ${yr}` : `Cây trồng: Sầu riêng ${v}`,
    plotCodePrefix: "MÃ THỬA",
    cropMetaPrefix: "CÂY TRỒNG CANH TÁC",
    cropName: "Sầu riêng tại vườn",
    processSectionTitle: "QUY TRÌNH CANH TÁC VÀ GIÁM SÁT",
    colStage: "HẠNG MỤC KIỂM SOÁT",
    plotScaleHeading: "DIỆN TÍCH VÀ QUY MÔ THỬA",
    treesUnit: "cây",
    fruitingTreesFmt: (t) => `${t} cây cho trái`,
    rowPucCode: "MÃ SỐ VÙNG TRỒNG:",
    rowCadastral: "ĐỊA CHÍNH THỬA ĐẤT:",
    rowParcelCoord: "TỌA ĐỘ TÂM VƯỜN:",
    rowCareJournal: "NHẬT KÝ CHĂM SÓC VƯỜN:",
    rowPesticidePhi: "AN TOÀN THUỐC BVTV:",
    rowPlotSampleTest: "MẪU KIỂM NGHIỆM THỬA:",
    rowLatestLot: "LÔ THU HOẠCH GẦN NHẤT:",
    rowPlotFinalStatus: "TRẠNG THÁI THỬA ĐẤT:",
    preHarvestSamplePending: "Lấy mẫu trước kỳ thu hoạch",
    noLinkedLotYet: "Đang chăm sóc tại vườn",
    linkedLotPrefix: "Lô thu hoạch gần nhất",
    plotStatusValid: "Thửa đất đủ điều kiện canh tác",
    plotStatusPending: "Hồ sơ thửa đang chờ thẩm định",
    plotStatusRevoked: "Tạm dừng để rà soát kỹ thuật",
    fieldRecordPrefix: "Biên bản thực địa",
    fieldScheduleFallback: "Theo lịch giám sát định kỳ HTX",
    certColHeading: "Hồ sơ Giám sát và Kiểm nghiệm vườn:",
    termsColHeading: "Cam kết Canh tác:",
    assuranceLine1:
      "Canh tác trong mạng lưới liên kết Hợp tác xã Cư Né theo quy trình VietGAP, đối chiếu nhật ký và thời gian cách ly an toàn trước thu hoạch.",
    assuranceLine2: "",
    issuerHeading: "ĐƠN VỊ QUẢN LÝ VÙNG TRỒNG",
    buildSteps: (ctx) => {
      const rawSteps: Array<Omit<OrchardPlotStepCopy, "stepNo">> = [
        {
          title: ctx.isHousehold
            ? "Định danh nông hộ và vùng trồng liên kết"
            : "Định danh thửa đất và ranh giới canh tác",
          unit: ctx.coopName,
          detail: ctx.isHousehold
            ? "Đối chiếu hồ sơ thành viên và đăng ký thửa vườn liên kết"
            : "Đối chiếu hồ sơ địa chính và ranh giới canh tác thực tế",
          date: ctx.assessedOn,
          statusLabel: ctx.isSuspended ? "Cảnh báo" : ctx.isPending ? "Chờ duyệt" : "Đã xác thực",
          statusTone: ctx.isSuspended ? "is-danger" : ctx.isPending ? "is-muted" : "is-ok",
        },
      ];
      if ((ctx.journalCount ?? 0) > 0 || ctx.lastCareOn) {
        rawSteps.push({
          title: "Nhật ký chăm sóc tại vườn",
          unit: "Tổ kỹ thuật HTX Cư Né",
          detail: "Ghi nhận và đối soát lịch tưới nước, bón phân và chăm sóc định kỳ",
          date: ctx.lastCareOn,
          statusLabel: ctx.journalOk ? "Đã xác thực" : "Đang rà soát",
          statusTone: ctx.journalOk ? "is-ok" : "is-muted",
        });
      }
      if ((ctx.sprayCount ?? 0) > 0 || ctx.isSuspended) {
        rawSteps.push({
          title: "Kiểm soát vật tư và thời gian cách ly",
          unit: "Ban giám sát nội bộ HTX Cư Né",
          detail: ctx.isSuspended
            ? "Tạm dừng để rà soát nhật ký bảo vệ thực vật tại vườn"
            : `Tuân thủ danh mục vật tư cho phép và thời gian cách ly, ${ctx.sprayCount} đợt phun`,
          date: ctx.lastCareOn,
          statusLabel: ctx.isSuspended ? "Cảnh báo" : "Đạt an toàn",
          statusTone: ctx.isSuspended ? "is-danger" : "is-ok",
        });
      }
      if (ctx.minuteCode || ctx.lastInspOn) {
        rawSteps.push({
          title: "Kiểm tra thực địa hiện trường",
          unit: "Đoàn kiểm tra HTX và Cấp xã",
          detail: ctx.minuteCode
            ? `Biên bản ${ctx.minuteCode}${ctx.minuteOfficer ? `, cán bộ: ${ctx.minuteOfficer}` : ""}`
            : "Đã kiểm tra điều kiện canh tác thực tế tại vườn",
          date: ctx.lastInspOn,
          statusLabel: "Đã kiểm tra",
          statusTone: "is-ok",
        });
      }
      if (ctx.firstLabCode) {
        rawSteps.push({
          title: "Phân tích mẫu an toàn thực phẩm",
          unit: ctx.firstLabName || "Phòng kiểm nghiệm độc lập",
          detail: "Kiểm tra chỉ tiêu Cadimi, Vàng O và dư lượng thuốc bảo vệ thực vật",
          date: ctx.firstLabOn,
          statusLabel: ctx.anyLabFail ? "Cảnh báo" : "Đạt chuẩn",
          statusTone: ctx.anyLabFail ? "is-danger" : "is-ok",
        });
      }
      return rawSteps.map((s, idx) => ({
        ...s,
        stepNo: `${String(idx + 1).padStart(2, "0")}.`,
      }));
    },
  },
  en: {
    docTitle: "PLOT DOSSIER",
    plotProfileHeading: "ORCHARD PLOT PROFILE",
    zoneOversightHeading: "REGISTERED ZONE & OVERSIGHT",
    plotTitleFmt: (code) => `Orchard Plot ${code}`,
    varietyYearFmt: (v, yr) => (yr ? `Variety: ${v}, planted ${yr}` : `Cultivated variety: ${v}`),
    cropVarietyYearFmt: (v, yr) =>
      yr ? `Crop: ${v} Durian, planted ${yr}` : `Crop: ${v} Durian`,
    plotCodePrefix: "PLOT CODE",
    cropMetaPrefix: "CULTIVATED CROP",
    cropName: "Orchard Durian",
    processSectionTitle: "CULTIVATION & OVERSIGHT PROCESS",
    colStage: "VERIFICATION STAGE",
    plotScaleHeading: "VERIFIED PLOT SCALE",
    treesUnit: "trees",
    fruitingTreesFmt: (t) => `${t} bearing trees`,
    rowPucCode: "GROWING ZONE CODE:",
    rowCadastral: "CADASTRAL PARCEL:",
    rowParcelCoord: "PARCEL CENTER GPS:",
    rowCareJournal: "ORCHARD CARE LOG:",
    rowPesticidePhi: "PESTICIDE SAFETY:",
    rowPlotSampleTest: "ORCHARD SAMPLE TEST:",
    rowLatestLot: "LATEST HARVEST LOT:",
    rowPlotFinalStatus: "ORCHARD PLOT STATUS:",
    preHarvestSamplePending: "Sampled prior to harvest",
    noLinkedLotYet: "In orchard cultivation",
    linkedLotPrefix: "Latest harvest lot",
    plotStatusValid: "Verified Active Orchard Plot",
    plotStatusPending: "Plot Dossier Pending Review",
    plotStatusRevoked: "Suspended for Technical Review",
    fieldRecordPrefix: "Field inspection",
    fieldScheduleFallback: "Scheduled cooperative inspection",
    certColHeading: "Orchard Oversight & Lab Records:",
    termsColHeading: "Cultivation Commitment:",
    assuranceLine1:
      "Cultivated within Cư Né Cooperative under VietGAP standards, with verified care logs and pre-harvest withdrawal compliance.",
    assuranceLine2: "",
    issuerHeading: "MANAGING COOPERATIVE",
    buildSteps: (ctx) => {
      const rawSteps: Array<Omit<OrchardPlotStepCopy, "stepNo">> = [
        {
          title: ctx.isHousehold
            ? "Grower & Linked Zone Registration"
            : "Plot Registration & Boundary Verification",
          unit: ctx.coopName,
          detail: ctx.isHousehold
            ? "Verified cooperative membership and linked orchard plots"
            : "Verified cadastral parcel records and active cultivation boundary",
          date: ctx.assessedOn,
          statusLabel: ctx.isSuspended ? "Warning" : ctx.isPending ? "Pending" : "Verified",
          statusTone: ctx.isSuspended ? "is-danger" : ctx.isPending ? "is-muted" : "is-ok",
        },
      ];
      if ((ctx.journalCount ?? 0) > 0 || ctx.lastCareOn) {
        rawSteps.push({
          title: "Orchard Care Log",
          unit: "Cư Né Cooperative Technical Team",
          detail: "Recorded and cross-checked irrigation, fertilization, and routine orchard care",
          date: ctx.lastCareOn,
          statusLabel: ctx.journalOk ? "Verified" : "In Review",
          statusTone: ctx.journalOk ? "is-ok" : "is-muted",
        });
      }
      if ((ctx.sprayCount ?? 0) > 0 || ctx.isSuspended) {
        rawSteps.push({
          title: "Input Control & Withdrawal Period",
          unit: "Cư Né Internal Supervisory Board",
          detail: ctx.isSuspended
            ? "Paused to review orchard crop protection records"
            : `Approved inputs and pre-harvest withdrawal compliance, ${ctx.sprayCount} applications`,
          date: ctx.lastCareOn,
          statusLabel: ctx.isSuspended ? "Warning" : "Compliant",
          statusTone: ctx.isSuspended ? "is-danger" : "is-ok",
        });
      }
      if (ctx.minuteCode || ctx.lastInspOn) {
        rawSteps.push({
          title: "On-Site Field Inspection",
          unit: "Cooperative & Commune Inspection Team",
          detail: ctx.minuteCode
            ? `Inspection minute ${ctx.minuteCode}${ctx.minuteOfficer ? `, inspector: ${ctx.minuteOfficer}` : ""}`
            : "Completed on-site orchard cultivation verification",
          date: ctx.lastInspOn,
          statusLabel: "Inspected",
          statusTone: "is-ok",
        });
      }
      if (ctx.firstLabCode) {
        rawSteps.push({
          title: "Food Safety Sample Testing",
          unit: ctx.firstLabName || "Independent Testing Lab",
          detail: "Tested for Cadmium, Yellow O, and pesticide residue limits",
          date: ctx.firstLabOn,
          statusLabel: ctx.anyLabFail ? "Warning" : "Compliant",
          statusTone: ctx.anyLabFail ? "is-danger" : "is-ok",
        });
      }
      return rawSteps.map((s, idx) => ({
        ...s,
        stepNo: `${String(idx + 1).padStart(2, "0")}.`,
      }));
    },
  },
  zh: {
    docTitle: "果园地块档案",
    plotProfileHeading: "果园地块信息",
    zoneOversightHeading: "注册产区与技术监管",
    plotTitleFmt: (code) => `${code} 号果园地块`,
    varietyYearFmt: (v, yr) => (yr ? `栽培品种：${v}，${yr} 年定植` : `栽培品种：${v}`),
    cropVarietyYearFmt: (v, yr) =>
      yr ? `栽培作物：${v}榴莲，${yr} 年定植` : `栽培作物：${v}榴莲`,
    plotCodePrefix: "地块编号",
    cropMetaPrefix: "栽培作物",
    cropName: "在园鲜食榴莲",
    processSectionTitle: "果园管护与核查流程",
    colStage: "核查环节",
    plotScaleHeading: "地块核定面积与规模",
    treesUnit: "株",
    fruitingTreesFmt: (t) => `结果树 ${t} 株`,
    rowPucCode: "注册果园编码:",
    rowCadastral: "地块地籍图号:",
    rowParcelCoord: "果园中心坐标:",
    rowCareJournal: "果园管护台账:",
    rowPesticidePhi: "农药安全间隔期:",
    rowPlotSampleTest: "果园采样检测:",
    rowLatestLot: "最近采收批次:",
    rowPlotFinalStatus: "地块核验状态:",
    preHarvestSamplePending: "采前定期采样检测",
    noLinkedLotYet: "在园管护阶段",
    linkedLotPrefix: "最近采收批次",
    plotStatusValid: "合规在产果园地块",
    plotStatusPending: "地块档案审核中",
    plotStatusRevoked: "暂停效用待技术复核",
    fieldRecordPrefix: "实地巡检记录",
    fieldScheduleFallback: "按合作社产季计划巡检",
    certColHeading: "果园监管与检测凭证:",
    termsColHeading: "种植质量承诺:",
    assuranceLine1:
      "隶属 Cư Né 合作社注册种植网络，严格执行 VietGAP 规范及采前安全间隔期核验。",
    assuranceLine2: "",
    issuerHeading: "产区管理合作社",
    buildSteps: (ctx) => {
      const rawSteps: Array<Omit<OrchardPlotStepCopy, "stepNo">> = [
        {
          title: ctx.isHousehold ? "成员农户与产区登记" : "地块登记与种植边界核查",
          unit: ctx.coopName,
          detail: ctx.isHousehold
            ? "核对合作社成员档案及联营果园登记信息"
            : "核对地籍档案与果园实际种植边界",
          date: ctx.assessedOn,
          statusLabel: ctx.isSuspended ? "警示" : ctx.isPending ? "待审" : "已核验",
          statusTone: ctx.isSuspended ? "is-danger" : ctx.isPending ? "is-muted" : "is-ok",
        },
      ];
      if ((ctx.journalCount ?? 0) > 0 || ctx.lastCareOn) {
        rawSteps.push({
          title: "果园管护电子台账",
          unit: "Cư Né 合作社技术组",
          detail: "记录并核对果园灌溉、施肥及日常管护台账",
          date: ctx.lastCareOn,
          statusLabel: ctx.journalOk ? "已核验" : "复核中",
          statusTone: ctx.journalOk ? "is-ok" : "is-muted",
        });
      }
      if ((ctx.sprayCount ?? 0) > 0 || ctx.isSuspended) {
        rawSteps.push({
          title: "农资管控与安全间隔期",
          unit: "Cư Né 合作社内部监督组",
          detail: ctx.isSuspended
            ? "暂停待复查果园植保记录"
            : `符合允许使用农资目录及安全间隔期，共 ${ctx.sprayCount} 次施用记录`,
          date: ctx.lastCareOn,
          statusLabel: ctx.isSuspended ? "警示" : "安全合规",
          statusTone: ctx.isSuspended ? "is-danger" : "is-ok",
        });
      }
      if (ctx.minuteCode || ctx.lastInspOn) {
        rawSteps.push({
          title: "果园现场巡检核验",
          unit: "合作社与乡级联合巡检组",
          detail: ctx.minuteCode
            ? `巡检笔录编号 ${ctx.minuteCode}${ctx.minuteOfficer ? `，核查员：${ctx.minuteOfficer}` : ""}`
            : "已完成果园现场种植合规巡检",
          date: ctx.lastInspOn,
          statusLabel: "已巡检",
          statusTone: "is-ok",
        });
      }
      if (ctx.firstLabCode) {
        rawSteps.push({
          title: "食品安全采样检测",
          unit: ctx.firstLabName || "独立检测实验室",
          detail: "检测重金属镉、碱性嫩黄O及农药残留安全指标",
          date: ctx.firstLabOn,
          statusLabel: ctx.anyLabFail ? "待复查" : "检测合格",
          statusTone: ctx.anyLabFail ? "is-danger" : "is-ok",
        });
      }
      return rawSteps.map((s, idx) => ({
        ...s,
        stepNo: `${String(idx + 1).padStart(2, "0")}.`,
      }));
    },
  },
};

export const DOSSIER_CONTRIBUTORS_COPY: Record<
  TraceLang,
  {
    sectionTitle: string;
    continuedTitleFmt: (part: number, totalParts: number) => string;
    colNo: string;
    colHousehold: string;
    colZonePublic: string;
    colPlot: string;
    colSharePublic: string;
    colWeightShare: string;
    colCompliance: string;
    anonGrowerFmt: (idx: number) => string;
    memberByCodeFmt: (code: string) => string;
    outOfVillageFmt: (idx: number) => string;
    plotAreaFmt: (plotCode: string, areaText: string | null) => string;
    plotAreaSubFmt: (areaText: string) => string;
    phonePrefix: string;
    cccdPrefix: string;
    statusValid: string;
    statusReview: string;
    emptyContributors: string;
  }
> = {
  vi: {
    sectionTitle: "HỘ THÀNH VIÊN ĐÓNG GÓP",
    continuedTitleFmt: (p, total) => `HỘ THÀNH VIÊN ĐÓNG GÓP - PHẦN ${p}/${total}`,
    colNo: "STT",
    colHousehold: "HỘ CANH TÁC",
    colZonePublic: "MÃ VÙNG TRỒNG",
    colPlot: "THỬA ĐẤT",
    colSharePublic: "TỶ TRỌNG",
    colWeightShare: "SẢN LƯỢNG",
    colCompliance: "TRẠNG THÁI",
    anonGrowerFmt: (idx) => `Hộ thành viên #${String(idx).padStart(2, "0")}`,
    memberByCodeFmt: (code) => `Hộ thành viên ${code}`,
    outOfVillageFmt: (idx) => `Hộ liên kết #${String(idx).padStart(2, "0")}`,
    plotAreaFmt: (pCode) => `Thửa ${pCode}`,
    plotAreaSubFmt: (area) => `Diện tích: ${area} ha`,
    phonePrefix: "SĐT",
    cccdPrefix: "CCCD",
    statusValid: "Đủ điều kiện",
    statusReview: "Cần rà soát",
    emptyContributors: "Đang cập nhật danh sách hộ đóng góp.",
  },
  en: {
    sectionTitle: "CONTRIBUTING GROWERS",
    continuedTitleFmt: (p, total) => `CONTRIBUTING GROWERS, PART ${p}/${total}`,
    colNo: "NO",
    colHousehold: "GROWER",
    colZonePublic: "ZONE CODE",
    colPlot: "ORCHARD PLOT",
    colSharePublic: "SHARE",
    colWeightShare: "WEIGHT",
    colCompliance: "STATUS",
    anonGrowerFmt: (idx) => `Member Grower #${String(idx).padStart(2, "0")}`,
    memberByCodeFmt: (code) => `Member Household ${code}`,
    outOfVillageFmt: (idx) => `Linked Grower #${String(idx).padStart(2, "0")}`,
    plotAreaFmt: (pCode) => `Plot ${pCode}`,
    plotAreaSubFmt: (area) => `Area: ${area} ha`,
    phonePrefix: "Tel",
    cccdPrefix: "ID",
    statusValid: "Compliant",
    statusReview: "In Review",
    emptyContributors: "Updating contributing growers list.",
  },
  zh: {
    sectionTitle: "供货成员农户",
    continuedTitleFmt: (p, total) => `供货成员农户，第 ${p}/${total} 部分`,
    colNo: "序号",
    colHousehold: "种植农户",
    colZonePublic: "产区编码",
    colPlot: "果园地块",
    colSharePublic: "占比",
    colWeightShare: "供货量",
    colCompliance: "状态",
    anonGrowerFmt: (idx) => `合作社农户 #${String(idx).padStart(2, "0")}`,
    memberByCodeFmt: (code) => `成员户 ${code}`,
    outOfVillageFmt: (idx) => `联营农户 #${String(idx).padStart(2, "0")}`,
    plotAreaFmt: (pCode) => `地块 ${pCode}`,
    plotAreaSubFmt: (area) => `面积：${area} 公顷`,
    phonePrefix: "电话",
    cccdPrefix: "证件",
    statusValid: "合格",
    statusReview: "待复核",
    emptyContributors: "农户供货明细更新中。",
  },
};

export const HOUSEHOLD_COMMUNE_COPY: Record<
  TraceLang,
  {
    hhDocTitle: string;
    hhProfileKicker: string;
    hhCodePrefix: string;
    hhScaleHeading: string;
    hhStatusValid: string;
    hhStatusPending: string;
    hhStatusRevoked: string;
    rowHhFinalStatus: string;
    rowCommuneContrib: string;
    portraitFallbackSub: string;
    ownerPrefix: string;
    hhScaleLineFmt: (plotCount: number, areaText: string, treesText: string | null) => string;
    communeContribSectionTitle: string;
    communeContribTotalFmt: (lots: number, kgText: string) => string;
    communeHouseholdWideFmt: (lots: number, kgText: string) => string;
    communeLotsInlineFmt: (lots: number, kgText: string) => string;
    colLotAndPackhouse: string;
    colPlotOrZone: string;
    colHarvestDate: string;
    colContributed: string;
    colLotStatus: string;
    shareOfLotFmt: (pct: number) => string;
    emptyCommuneLots: string;
    lotExported: string;
    lotInTransit: string;
    lotDelivered: string;
    lotSampling: string;
    tier2EvidenceTitle: string;
    viewMediaFmt: (photoCount: number, videoCount: number) => string;
    hhLookupHintFmt: (code: string) => string;
    colPackingItem: string;
    colPackingValue: string;
    sealedRecordsCountFmt: (count: number) => string;
  }
> = {
  vi: {
    hhDocTitle: "HỒ SƠ NÔNG HỘ",
    hhProfileKicker: "HỒ SƠ NÔNG HỘ THÀNH VIÊN",
    hhCodePrefix: "MÃ HỘ",
    hhScaleHeading: "QUY MÔ VƯỜN LIÊN KẾT",
    hhStatusValid: "Nông hộ liên kết đủ điều kiện",
    hhStatusPending: "Hồ sơ hộ đang chờ duyệt",
    hhStatusRevoked: "Tạm dừng để rà soát kỹ thuật",
    rowHhFinalStatus: "TRẠNG THÁI NÔNG HỘ:",
    rowCommuneContrib: "ĐÓNG GÓP LÔ XÃ:",
    portraitFallbackSub: "THÀNH VIÊN",
    ownerPrefix: "Chủ thể",
    hhScaleLineFmt: (plots, area, trees) => {
      if (plots <= 0 && (area === "0" || !area)) return "Quy mô: Chưa đăng ký thửa canh tác";
      const plotPart = plots > 0 ? `${plots} thửa, ${area} ha` : `${area} ha`;
      return trees ? `Quy mô: ${plotPart}, ${trees}` : `Quy mô: ${plotPart}`;
    },
    communeContribSectionTitle: "ĐÓNG GÓP LÔ HÀNG TRÊN ĐỊA BÀN XÃ",
    communeContribTotalFmt: (lots, kg) => `ĐÃ GHI NHẬN: ${lots} LÔ, ${kg} KG`,
    communeHouseholdWideFmt: (lots, kg) => `Toàn hộ: ${lots} lô, ${kg} kg`,
    communeLotsInlineFmt: (lots, kg) => `${lots} lô, tổng ${kg} kg`,
    colLotAndPackhouse: "LÔ HÀNG VÀ ĐƠN VỊ TIẾP NHẬN",
    colPlotOrZone: "THỬA NGUỒN",
    colHarvestDate: "THU HOẠCH",
    colContributed: "ĐÓNG GÓP",
    colLotStatus: "TRẠNG THÁI",
    shareOfLotFmt: (pct) => `${pct}% lô`,
    emptyCommuneLots: "Chưa ghi nhận đợt đóng góp lô hàng thương mại trên địa bàn xã.",
    lotExported: "Đã xuất khẩu",
    lotInTransit: "Đang vận chuyển",
    lotDelivered: "Đã bàn giao",
    lotSampling: "Đang kiểm định",
    tier2EvidenceTitle: "NHẬT KÝ VÀ MINH CHỨNG HIỆN TRƯỜNG CANH TÁC",
    viewMediaFmt: (photoCount, videoCount) => {
      if (videoCount > 0 && photoCount === 0) {
        return videoCount > 1 ? `Xem ${videoCount} video` : "Xem video";
      }
      if (photoCount > 0 && videoCount === 0) {
        return photoCount > 1 ? `Xem ${photoCount} ảnh` : "Xem ảnh";
      }
      return `Xem ${photoCount} ảnh, ${videoCount} video`;
    },
    hhLookupHintFmt: (c) => `Mã hộ: ${c}`,
    colPackingItem: "HẠNG MỤC",
    colPackingValue: "THÔNG SỐ GHI NHẬN",
    sealedRecordsCountFmt: (c) => `${c} bản ghi đã xác thực`,
  },
  en: {
    hhDocTitle: "GROWER DOSSIER",
    hhProfileKicker: "MEMBER GROWER PROFILE",
    hhCodePrefix: "GROWER ID",
    hhScaleHeading: "LINKED ORCHARD SCALE",
    hhStatusValid: "Verified Member Grower",
    hhStatusPending: "Grower Dossier Pending Review",
    hhStatusRevoked: "Paused for Technical Review",
    rowHhFinalStatus: "GROWER STATUS:",
    rowCommuneContrib: "COMMUNE LOTS:",
    portraitFallbackSub: "MEMBER",
    ownerPrefix: "Grower",
    hhScaleLineFmt: (plots, area, trees) => {
      if (plots <= 0 && (area === "0" || !area)) return "Scale: No registered plots yet";
      const plotUnit = plots === 1 ? "1 plot" : `${plots} plots`;
      const plotPart = plots > 0 ? `${plotUnit}, ${area} ha` : `${area} ha`;
      return trees ? `Scale: ${plotPart}, ${trees}` : `Scale: ${plotPart}`;
    },
    communeContribSectionTitle: "RECORDED COMMUNE LOT CONTRIBUTIONS",
    communeContribTotalFmt: (lots, kg) => `RECORDED: ${lots} LOTS, ${kg} KG`,
    communeHouseholdWideFmt: (lots, kg) => `Household total: ${lots} lots, ${kg} kg`,
    communeLotsInlineFmt: (lots, kg) => `${lots} lots, ${kg} kg`,
    colLotAndPackhouse: "LOT & RECEIVING PACKHOUSE",
    colPlotOrZone: "SOURCE PLOT",
    colHarvestDate: "HARVESTED",
    colContributed: "CONTRIBUTED",
    colLotStatus: "STATUS",
    shareOfLotFmt: (pct) => `${pct}% of lot`,
    emptyCommuneLots: "No commercial commune lot contributions recorded yet.",
    lotExported: "Exported",
    lotInTransit: "In Transit",
    lotDelivered: "Delivered",
    lotSampling: "Sampling",
    tier2EvidenceTitle: "CULTIVATION LOG & FIELD EVIDENCE",
    viewMediaFmt: (photoCount, videoCount) => {
      if (videoCount > 0 && photoCount === 0) {
        return videoCount > 1 ? `View ${videoCount} videos` : "View video";
      }
      if (photoCount > 0 && videoCount === 0) {
        return photoCount > 1 ? `View ${photoCount} photos` : "View photo";
      }
      return `View ${photoCount} photo${photoCount > 1 ? "s" : ""}, ${videoCount} video${videoCount > 1 ? "s" : ""}`;
    },
    hhLookupHintFmt: (c) => `Grower ID: ${c}`,
    colPackingItem: "SPECIFICATION",
    colPackingValue: "RECORDED VALUE",
    sealedRecordsCountFmt: (c) => `${c} verified entries`,
  },
  zh: {
    hhDocTitle: "成员农户档案",
    hhProfileKicker: "合作社成员农户档案",
    hhCodePrefix: "农户编码",
    hhScaleHeading: "联营果园核定规模",
    hhStatusValid: "合规联营成员农户",
    hhStatusPending: "农户档案审核中",
    hhStatusRevoked: "暂停待技术复核",
    rowHhFinalStatus: "农户核验状态:",
    rowCommuneContrib: "乡域出货累计:",
    portraitFallbackSub: "成员户",
    ownerPrefix: "种植主体",
    hhScaleLineFmt: (plots, area, trees) => {
      if (plots <= 0 && (area === "0" || !area)) return "规模：暂未登记地块";
      const plotPart = plots > 0 ? `${plots} 个地块，${area} 公顷` : `${area} 公顷`;
      return trees ? `规模：${plotPart}，${trees}` : `规模：${plotPart}`;
    },
    communeContribSectionTitle: "乡域系统已登记出货批次供货记录",
    communeContribTotalFmt: (lots, kg) => `累计登记：${lots} 批次，${kg} KG`,
    communeHouseholdWideFmt: (lots, kg) => `全户累计：${lots} 批，${kg} kg`,
    communeLotsInlineFmt: (lots, kg) => `${lots} 批，共 ${kg} kg`,
    colLotAndPackhouse: "批次编号与接收包装厂",
    colPlotOrZone: "来源地块",
    colHarvestDate: "采收日期",
    colContributed: "供货量",
    colLotStatus: "状态",
    shareOfLotFmt: (pct) => `占批次 ${pct}%`,
    emptyCommuneLots: "系统暂未登记该果园的商品批次供货记录。",
    lotExported: "已出口",
    lotInTransit: "运输中",
    lotDelivered: "已交付",
    lotSampling: "抽检中",
    tier2EvidenceTitle: "果园农事记录与现场影像凭证",
    viewMediaFmt: (photoCount, videoCount) => {
      if (videoCount > 0 && photoCount === 0) {
        return videoCount > 1 ? `查看 ${videoCount} 段视频` : "查看视频";
      }
      if (photoCount > 0 && videoCount === 0) {
        return photoCount > 1 ? `查看 ${photoCount} 张照片` : "查看照片";
      }
      return `查看 ${photoCount} 张照片、${videoCount} 段视频`;
    },
    hhLookupHintFmt: (c) => `户号：${c}`,
    colPackingItem: "技术项目",
    colPackingValue: "实测与登记参数",
    sealedRecordsCountFmt: (c) => `已核验 ${c} 条记录`,
  },
};

export const UNIT_DOSSIER_OVERRIDES: Record<
  TraceLang,
  {
    boxDocTitle: string;
    fruitDocTitle: string;
    boxCodePrefix: string;
    fruitCodePrefix: string;
    parentLotPrefix: string;
    boxScaleHeading: string;
    fruitScaleHeading: string;
    rowBoxFinalStatus: string;
    rowFruitFinalStatus: string;
  }
> = {
  vi: {
    boxDocTitle: "HỒ SƠ THÙNG ĐÓNG GÓI",
    fruitDocTitle: "HỒ SƠ TRÁI SẦU RIÊNG",
    boxCodePrefix: "MÃ THÙNG",
    fruitCodePrefix: "MÃ TEM TRÁI",
    parentLotPrefix: "THUỘC LÔ",
    boxScaleHeading: "KHỐI LƯỢNG THÙNG ĐÓNG GÓI",
    fruitScaleHeading: "KHỐI LƯỢNG TRÁI ĐỊNH DANH",
    rowBoxFinalStatus: "TRẠNG THÁI THÙNG HÀNG:",
    rowFruitFinalStatus: "TRẠNG THÁI TEM TRÁI:",
  },
  en: {
    boxDocTitle: "CARTON DOSSIER",
    fruitDocTitle: "FRUIT DOSSIER",
    boxCodePrefix: "CARTON ID",
    fruitCodePrefix: "FRUIT TAG",
    parentLotPrefix: "LOT NO",
    boxScaleHeading: "VERIFIED CARTON WEIGHT",
    fruitScaleHeading: "VERIFIED FRUIT WEIGHT",
    rowBoxFinalStatus: "CARTON STATUS:",
    rowFruitFinalStatus: "FRUIT TAG STATUS:",
  },
  zh: {
    boxDocTitle: "包装箱溯源单",
    fruitDocTitle: "单果溯源单",
    boxCodePrefix: "包装箱号",
    fruitCodePrefix: "单果签号",
    parentLotPrefix: "所属批次",
    boxScaleHeading: "包装箱核定净重",
    fruitScaleHeading: "单果核定净重",
    rowBoxFinalStatus: "包装箱核验状态:",
    rowFruitFinalStatus: "单果签核验状态:",
  },
};
