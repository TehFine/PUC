"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { isConstrainedImageMemory, resolveCatalogWebpSrc } from "@/lib/network";
import { DetailArrowIcon } from "@/components/ui/DetailArrowIcon";
import { toast } from "@/components/ui/Toast";
import { invalidatePortal, useCatalog } from "@/hooks/use-portal";
import { errorMessage } from "@/lib/api-client";
import {
  buildClientEvidenceClockMeta,
  clearWorkingFieldDraft,
  saveOfflineFieldDraft,
  describeQueuedRecord,
  submitFieldRecordWithOfflineQueue,
  type OfflineFieldDraft,
} from "@/lib/offline-sync";
import { JOURNAL_ACTIVITIES, todayIso } from "@/lib/portal-labels";
import type { FertilizerDto, PesticideDto } from "@/types/api";
import type {
  CreateJournalBody,
  CreateSprayBody,
  PortalJournalEntry,
  PortalPlot,
  PortalSprayRecord,
} from "@/types/portal";
import { formatDate } from "@/utils/format";
import { DEFAULT_FERTILIZERS, getFertilizerImage, getPesticideImage } from "../LearnTab";
import { RadialPngIcon } from "../RadialIcons";
import {
  BusyButton,
  InlineError,
  LateDeclarationNotice,
  MultiPhotoField,
  useMultiPhotoPicker,
} from "../shared/controls";
import { Field, Sheet, useSheetClose } from "../ui";
import {
  addIsoDays,
  diffDaysFromToday,
  FERTILIZE_ACTIVITY_NAME,
  resolveInitialActivities,
  SPRAY_ACTIVITY_NAME,
  summarizeSelectedActivities,
} from "./diary-helpers";
import { DiaryActivityVisual } from "./DiaryActivityVisual";
import { VisualCatalogPickerSheet, type VisualPickerOption } from "./VisualCatalogPickerSheet";

function parseOptionalSprayArea(raw: string | number | null | undefined): {
  empty: boolean;
  valid: boolean;
  value: number | null;
} {
  if (raw === null || raw === undefined) return { empty: true, valid: true, value: null };
  const cleaned = String(raw).trim().replace(/,/g, ".");
  if (!cleaned) return { empty: true, valid: true, value: null };
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return { empty: false, valid: false, value: null };
  if (num === 0) return { empty: true, valid: true, value: null };
  return {
    empty: false,
    valid: true,
    value: Math.min(1000, Math.max(0.01, Math.round(num * 100) / 100)),
  };
}

function DiarySheetActionFooter({
  formId = "pt-unified-diary-form",
  submitLabel = "Lưu nhật ký",
  busyLabel = "Đang lưu…",
  saving,
  canSubmit,
  hasActivities,
  hasFiles,
  onBeforeCancel,
  onCancel,
}: {
  formId?: string;
  submitLabel?: string;
  busyLabel?: string;
  saving: boolean;
  canSubmit: boolean;
  hasActivities: boolean;
  hasFiles: boolean;
  onBeforeCancel?: () => void;
  onCancel: () => void;
}) {
  const sheetClose = useSheetClose();
  const disabledHint = !hasActivities
    ? "Vui lòng chọn ít nhất 1 công việc thực hiện trong ngày"
    : !hasFiles
      ? "Vui lòng chụp ảnh hoặc chọn ảnh từ bộ sưu tập trước khi lưu"
      : undefined;
  return (
    <>
      <button
        type="button"
        className="pt-diary-footer-btn pt-diary-footer-cancel"
        onClick={() => {
          onBeforeCancel?.();
          if (sheetClose) sheetClose();
          else onCancel();
        }}
        disabled={saving}
      >
        Hủy
      </button>
      <BusyButton
        type="submit"
        form={formId}
        className="pt-diary-footer-btn pt-diary-footer-submit"
        busy={saving}
        busyLabel={busyLabel}
        disabled={!canSubmit}
        title={disabledHint}
      >
        {submitLabel}
      </BusyButton>
    </>
  );
}

export function UnifiedDiaryForm({
  plotsList,
  initialActivity,
  initialDraft,
  onDone,
  onClose,
}: {
  plotsList: PortalPlot[];
  initialActivity?: string;
  initialDraft?: OfflineFieldDraft | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const plotCodes = plotsList.map((p) => p.code);
  const defaultPlotCode = initialDraft?.plotCode || plotCodes[0] || "";
  const matchedInitialPlot = plotsList.find((p) => p.code === defaultPlotCode) ?? plotsList[0];
  const initialAreaInput = (() => {
    if (!initialDraft?.areaHa) return "";
    const parsedDraftArea = parseOptionalSprayArea(initialDraft.areaHa);
    if (!parsedDraftArea.valid || parsedDraftArea.value === null) return "";
    const parsedPlotArea = parseOptionalSprayArea(matchedInitialPlot?.areaHa);
    if (parsedPlotArea.value !== null && Math.abs(parsedDraftArea.value - parsedPlotArea.value) < 0.001) {
      return "";
    }
    return String(parsedDraftArea.value);
  })();

  const today = todayIso();
  const minBackdateIso = addIsoDays(today, -7) ?? today;
  const [draftCapturedMeta] = useState(() => ({
    capturedAtIso: initialDraft?.capturedAtIso,
    capturedDateVn: initialDraft?.capturedDateVn,
  }));
  const hasDraftCaptureDate = Boolean(
    draftCapturedMeta.capturedDateVn && /^\d{4}-\d{2}-\d{2}$/.test(draftCapturedMeta.capturedDateVn),
  );
  const maxEntryIso =
    hasDraftCaptureDate && draftCapturedMeta.capturedDateVn! < today
      ? draftCapturedMeta.capturedDateVn!
      : today;

  const rawInitialEntryDate = initialDraft?.entryOn || maxEntryIso;
  const initialEntryDate = !/^\d{4}-\d{2}-\d{2}$/.test(rawInitialEntryDate)
    ? maxEntryIso
    : rawInitialEntryDate > maxEntryIso
      ? maxEntryIso
      : rawInitialEntryDate < minBackdateIso
        ? minBackdateIso
        : rawInitialEntryDate;

  const autoLateDefault =
    initialDraft && !initialDraft.lateReason && diffDaysFromToday(initialEntryDate) >= 1
      ? `Đã chụp và giữ hình tại vườn ngày ${formatDate(initialEntryDate)}, hoàn tất chi tiết khi về nhà`
      : (initialDraft?.lateReason ?? "");

  const [entryOn, setEntryOn] = useState(initialEntryDate);
  const [dateBoundNotice, setDateBoundNotice] = useState<string | null>(null);
  const [plotCode, setPlotCode] = useState(defaultPlotCode);
  const [selectedActivities, setSelectedActivities] = useState<string[]>(() =>
    resolveInitialActivities(initialDraft, initialActivity),
  );
  const [detail, setDetail] = useState(initialDraft?.detail ?? "");
  const [lateReason, setLateReason] = useState(autoLateDefault);

  const isSprayActivity = selectedActivities.includes(SPRAY_ACTIVITY_NAME);
  const isFertilizeActivity = selectedActivities.includes(FERTILIZE_ACTIVITY_NAME);
  const activity = summarizeSelectedActivities(selectedActivities).title;
  const pesticides = useCatalog<PesticideDto>("pesticides", isSprayActivity);
  const fertilizersCatalog = useCatalog<FertilizerDto>("fertilizers", isFertilizeActivity);
  const fertilizerRows = useMemo(
    () => (fertilizersCatalog.rows.length > 0 ? fertilizersCatalog.rows : DEFAULT_FERTILIZERS),
    [fertilizersCatalog.rows],
  );
  const [pesticideId, setPesticideId] = useState(initialDraft?.pesticideId ?? "");
  const [fertilizerId, setFertilizerId] = useState(initialDraft?.fertilizerId ?? "");
  const [fertDose, setFertDose] = useState(initialDraft?.fertDose ?? "");
  const [pickerMode, setPickerMode] = useState<"pesticide" | "fertilizer" | null>(null);
  const [dose, setDose] = useState(initialDraft?.dose ?? "");
  const [areaHa, setAreaHa] = useState(initialAreaInput);
  const [source, setSource] = useState(initialDraft?.source ?? "");

  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(
    initialDraft?.coords ?? null,
  );
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(initialDraft?.gpsAccuracyM ?? null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(() => {
    if (initialDraft?.coords) {
      return `Đã định vị: ${initialDraft.coords.latitude.toFixed(5)}, ${initialDraft.coords.longitude.toFixed(5)}`;
    }
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      return "Đang bắt tín hiệu vệ tinh GPS tại vườn (không cần sóng 4G)...";
    }
    return "Thiết bị không hỗ trợ định vị vệ tinh GPS";
  });
  const [locating, setLocating] = useState(
    () => !initialDraft?.coords && typeof navigator !== "undefined" && Boolean(navigator.geolocation),
  );
  const gpsWatchIdRef = useRef<number | null>(null);
  const gpsWatchTimerRef = useRef<number | null>(null);
  const bestAccuracyRef = useRef<number>(
    initialDraft?.gpsAccuracyM != null && Number.isFinite(initialDraft.gpsAccuracyM)
      ? initialDraft.gpsAccuracyM
      : Number.POSITIVE_INFINITY,
  );
  const media = useMultiPhotoPicker("journal", {
    maxFiles: 8,
    allowVideo: true,
    initialDraftSlots: initialDraft?.mediaSlots,
  });
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const lowEndDevice = useMemo(() => isConstrainedImageMemory(), []);
  const [error, setError] = useState<string | null>(null);

  const effectivePlot = plotCode || defaultPlotCode;
  const selectedPlotObj = useMemo(
    () => plotsList.find((p) => p.code === effectivePlot) ?? plotsList[0],
    [plotsList, effectivePlot],
  );
  const selectedPlotAreaText = useMemo(() => {
    const parsed = parseOptionalSprayArea(selectedPlotObj?.areaHa);
    return parsed.value !== null
      ? parsed.value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })
      : null;
  }, [selectedPlotObj]);

  const clearGpsWatchHandles = () => {
    if (gpsWatchTimerRef.current !== null) {
      window.clearTimeout(gpsWatchTimerRef.current);
      gpsWatchTimerRef.current = null;
    }
    if (gpsWatchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
  };

  const stopGpsWatch = () => {
    clearGpsWatchHandles();
    setLocating(false);
  };

  const attachGpsSatelliteSubscription = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    clearGpsWatchHandles();

    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const latitude = Number(pos.coords.latitude.toFixed(6));
        const longitude = Number(pos.coords.longitude.toFixed(6));
        const acc =
          Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy >= 0
            ? Math.round(pos.coords.accuracy * 10) / 10
            : null;
        if (acc === null || acc <= bestAccuracyRef.current) {
          if (acc !== null) bestAccuracyRef.current = acc;
          setCoords({ latitude, longitude });
          setGpsAccuracyM(acc);
          setGpsStatus(
            acc !== null
              ? `Đã khóa vệ tinh: ${latitude.toFixed(5)}, ${longitude.toFixed(5)} (sai số ${Math.round(acc)} m)`
              : `Đã định vị: ${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
          );
        }
        // Khi độ chính xác đạt dưới 18m dưới tán cây thì dừng thu vệ tinh để tiết kiệm pin cho điện thoại
        if (acc !== null && acc <= 18) {
          stopGpsWatch();
        }
      },
      (err) => {
        stopGpsWatch();
        setCoords((prev) => {
          if (!prev) {
            setGpsStatus(
              err.code === err.PERMISSION_DENIED
                ? "Chưa cấp quyền vị trí GPS trên trình duyệt"
                : "Chưa khóa được vệ tinh GPS dưới tán cây, có thể quét bảng QR tại thửa vườn",
            );
          }
          return prev;
        });
      },
      { enableHighAccuracy: true, timeout: 60000, maximumAge: 0 },
    );

    gpsWatchTimerRef.current = window.setTimeout(() => {
      stopGpsWatch();
    }, 60000);
  };

  const startGpsWatch = (resetBest = false) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatus("Thiết bị không hỗ trợ định vị vệ tinh GPS");
      return;
    }
    if (resetBest) {
      bestAccuracyRef.current = Number.POSITIVE_INFINITY;
    }
    setLocating(true);
    setGpsStatus("Đang bắt tín hiệu vệ tinh GPS tại vườn (không cần sóng 4G)...");
    attachGpsSatelliteSubscription();
  };

  // Khởi động thu nhận vệ tinh GNSS (tối đa 60 giây cho cold-start không có sóng 4G) ngay khi mở biểu mẫu ghi nhật ký
  useEffect(() => {
    if (!initialDraft?.coords) {
      attachGpsSatelliteSubscription();
    }
    return () => {
      clearGpsWatchHandles();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tự động bảo vệ ngầm bản đang nhập xuống bộ nhớ máy (sau 500ms) ngay khi nông hộ chụp ảnh:
  // nếu sóng yếu, trình duyệt bị đóng hoặc điện thoại thu hồi RAM lúc mở Máy ảnh, vào lại Ghi nhật ký vẫn còn nguyên hình.
  useEffect(() => {
    if (saving) return;
    if (!media.hasFiles) return;
    const clockSnap = buildClientEvidenceClockMeta({
      capturedPerfNow: media.firstCapturedMeta.capturedPerfNow,
      capturedAtIso: draftCapturedMeta.capturedAtIso ?? media.firstCapturedMeta.capturedAtIso,
    });
    const timer = window.setTimeout(() => {
      void saveOfflineFieldDraft({
        isAutoWorkingDraft: true,
        plotCode: effectivePlot.trim(),
        entryOn,
        activity,
        activities: selectedActivities,
        detail,
        lateReason,
        pesticideId,
        fertilizerId,
        fertDose,
        dose,
        areaHa,
        source,
        coords,
        gpsAccuracyM,
        captureSource: media.primaryCaptureSource,
        signboardQrToken: null,
        timeAnchorToken: initialDraft?.timeAnchorToken ?? clockSnap.timeAnchorToken ?? null,
        monotonicElapsedMs: initialDraft?.monotonicElapsedMs ?? clockSnap.monotonicElapsedMs ?? null,
        capturedAtIso: draftCapturedMeta.capturedAtIso ?? clockSnap.clientCapturedAt,
        capturedDateVn: draftCapturedMeta.capturedDateVn,
        items: media.items,
      }).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    saving,
    draftCapturedMeta,
    initialDraft?.timeAnchorToken,
    initialDraft?.monotonicElapsedMs,
    media.hasFiles,
    media.items,
    media.primaryCaptureSource,
    media.firstCapturedMeta,
    effectivePlot,
    entryOn,
    activity,
    selectedActivities,
    detail,
    lateReason,
    pesticideId,
    fertilizerId,
    fertDose,
    dose,
    areaHa,
    source,
    coords,
    gpsAccuracyM,
  ]);

  const handleDiscardAndCancel = () => {
    void clearWorkingFieldDraft();
    onClose();
  };
  const selectedDelayDays = Math.max(0, diffDaysFromToday(entryOn));
  const isLateOver48h = selectedDelayDays > 2;
  const isEntryDateValid =
    /^\d{4}-\d{2}-\d{2}$/.test(entryOn) && entryOn <= maxEntryIso && entryOn >= minBackdateIso;

  const handleEntryDateChange = (nextVal: string) => {
    if (!nextVal) {
      setEntryOn(maxEntryIso);
      setDateBoundNotice(null);
      return;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextVal) && Number(nextVal.slice(0, 4)) >= 2000) {
      if (nextVal > maxEntryIso) {
        setEntryOn(maxEntryIso);
        setDateBoundNotice(
          maxEntryIso < today
            ? `Hình hiện trường chụp ngày ${formatDate(maxEntryIso)} nên ngày thực hiện không được vượt quá ${formatDate(maxEntryIso)}.`
            : "Chỉ ghi nhật ký cho công việc đã thực hiện, không được khai trước ngày tương lai.",
        );
        return;
      }
      if (nextVal < minBackdateIso) {
        setEntryOn(minBackdateIso);
        setDateBoundNotice("Chỉ được ghi bổ sung trong vòng 7 ngày gần nhất. Quá 7 ngày vui lòng báo cán bộ xã lập biên bản.");
        return;
      }
    }
    setDateBoundNotice(null);
    setEntryOn(nextVal);
  };

  const handleEntryDateBlur = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryOn) || entryOn > maxEntryIso) {
      setEntryOn(maxEntryIso);
    } else if (entryOn < minBackdateIso) {
      setEntryOn(minBackdateIso);
    }
  };

  const chosenPesticide = isSprayActivity
    ? pesticides.rows.find((item) => String(item.id) === pesticideId)
    : undefined;
  const chosenFertilizer = isFertilizeActivity
    ? fertilizerRows.find((item) => String(item.id) === fertilizerId)
    : undefined;
  const safeFromIso =
    chosenPesticide && (chosenPesticide.isolationDays ?? 0) > 0
      ? addIsoDays(entryOn, chosenPesticide.isolationDays ?? 0)
      : null;

  const pesticidePickerOptions = useMemo<VisualPickerOption[]>(() => {
    const rank = (s: PesticideDto["status"]) => (s === "allowed" ? 0 : s === "restricted" ? 1 : 2);
    return [...pesticides.rows]
      .sort((a, b) => rank(a.status) - rank(b.status) || a.id - b.id)
      .map((item) => {
        const tone: VisualPickerOption["tone"] =
          item.status === "banned" ? "danger" : item.status === "restricted" ? "warn" : "ok";
        const metaText =
          item.status === "banned"
            ? "Cấm sử dụng"
            : item.status === "restricted"
              ? `Hạn chế, cách ly ${item.isolationDays ?? 0} ngày`
              : `Được phép, cách ly ${item.isolationDays ?? 0} ngày`;
        return {
          id: String(item.id),
          name: item.name,
          imageSrc: getPesticideImage(item),
          metaText,
          tone,
          searchText: `${item.name} ${item.activeIngredient ?? ""} ${item.manufacturer ?? ""}`.toLowerCase(),
        };
      });
  }, [pesticides.rows]);

  const fertilizerPickerOptions = useMemo<VisualPickerOption[]>(() => {
    const rank = (s: FertilizerDto["status"]) => (s === "encouraged" ? 0 : s === "allowed" ? 1 : 2);
    return [...fertilizerRows]
      .sort((a, b) => rank(a.status) - rank(b.status) || a.id - b.id)
      .map((item) => {
        const tone: VisualPickerOption["tone"] =
          item.status === "warning" ? "danger" : item.status === "encouraged" ? "ok" : "muted";
        const metaText =
          item.status === "warning"
            ? "Không dùng cho sầu riêng"
            : item.status === "encouraged"
              ? "Khuyến khích dùng"
              : "Được phép sử dụng";
        return {
          id: String(item.id),
          name: item.name,
          imageSrc: getFertilizerImage(item),
          metaText,
          tone,
          searchText: `${item.name} ${item.formula ?? ""} ${item.manufacturer ?? ""}`.toLowerCase(),
        };
      });
  }, [fertilizerRows]);

  const handlePlotChange = (nextCode: string) => {
    setPlotCode(nextCode);
  };

  const getGps = () => {
    startGpsWatch(true);
  };

  const toggleActivity = (item: string) => {
    setError(null);
    setSelectedActivities((prev) =>
      prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item],
    );
  };

  const lateReasonOk = !isLateOver48h || lateReason.trim().length >= 5;
  const canSubmit = Boolean(
    isEntryDateValid &&
    lateReasonOk &&
    effectivePlot.trim() &&
    selectedActivities.length > 0 &&
    media.hasFiles,
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || saving) return;
    const nowToday = todayIso();
    const effectiveMaxDate =
      hasDraftCaptureDate && draftCapturedMeta.capturedDateVn! < nowToday
        ? draftCapturedMeta.capturedDateVn!
        : nowToday;
    const effectiveMinDate = addIsoDays(nowToday, -7) ?? nowToday;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryOn) || entryOn > effectiveMaxDate) {
      setError(
        effectiveMaxDate < nowToday
          ? `Hình hiện trường chụp ngày ${formatDate(effectiveMaxDate)}, không thể khai ngày thực hiện sau ngày chụp hình.`
          : "Không được chọn ngày tương lai. Chỉ ghi nhật ký sau khi đã thực hiện công việc tại vườn.",
      );
      return;
    }
    if (entryOn < effectiveMinDate) {
      setError("Không được ghi lùi nhật ký quá 7 ngày. Vui lòng liên hệ cán bộ kỹ thuật xã để ghi nhận bổ sung.");
      return;
    }
    if (isLateOver48h && lateReason.trim().length < 5) {
      setError(`Vui lòng nhập rõ lý do khai báo chậm ${selectedDelayDays} ngày (ít nhất 5 ký tự).`);
      return;
    }
    const finalPlot = effectivePlot.trim();
    if (!finalPlot) {
      setError("Vui lòng chọn hoặc nhập mã thửa đất.");
      return;
    }
    if (selectedActivities.length === 0) {
      setError("Vui lòng chọn ít nhất 1 công việc đã thực hiện trong ngày khai báo.");
      return;
    }
    if (!media.hasFiles) {
      setError("Vui lòng chụp ảnh trực tiếp hoặc chọn ít nhất 1 ảnh từ bộ sưu tập trước khi lưu.");
      return;
    }
    const parsedSprayArea = isSprayActivity
      ? parseOptionalSprayArea(areaHa)
      : { empty: true, valid: true, value: null };
    if (isSprayActivity && !parsedSprayArea.valid) {
      setError("Diện tích phun chưa hợp lệ. Bạn có thể nhập số dương (ví dụ: 0,5) hoặc xóa trống để lấy theo diện tích thửa.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);
    setError(null);
    stopGpsWatch();
    try {
      const clockMeta = buildClientEvidenceClockMeta({
        capturedPerfNow: media.firstCapturedMeta.capturedPerfNow,
        capturedAtIso: draftCapturedMeta.capturedAtIso ?? media.firstCapturedMeta.capturedAtIso,
      });
      const resolvedCaptureSource = initialDraft?.captureSource ?? media.primaryCaptureSource;
      const resolvedAnchorToken = initialDraft?.timeAnchorToken ?? clockMeta.timeAnchorToken;
      const resolvedMonotonicMs = initialDraft?.monotonicElapsedMs ?? clockMeta.monotonicElapsedMs;

      if (isSprayActivity && chosenPesticide) {
        const extraTasks = selectedActivities.filter((a) => a !== SPRAY_ACTIVITY_NAME);
        const resolvedArea =
          parsedSprayArea.value ?? parseOptionalSprayArea(selectedPlotObj?.areaHa).value ?? 0.5;
        const sprayNotes = [
          extraTasks.length > 0 ? `Công việc cùng ngày: ${extraTasks.join(", ")}` : "",
          isFertilizeActivity && chosenFertilizer ? `Phân bón: ${chosenFertilizer.name}` : "",
          isFertilizeActivity && fertDose.trim() ? `Liều bón: ${fertDose.trim()}` : "",
          detail.trim(),
        ]
          .filter(Boolean)
          .join(". ")
          .slice(0, 500);

        const sprayBody: Omit<CreateSprayBody, "photoId" | "photoIds"> = {
          sprayedOn: entryOn,
          pesticideId: Number(chosenPesticide.id),
          dose: dose.trim() || "Theo hướng dẫn nhãn thuốc",
          areaHa: resolvedArea,
          source: source.trim() || undefined,
          plotCode: finalPlot,
          note: sprayNotes || undefined,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          gpsAccuracyM: gpsAccuracyM ?? undefined,
          captureSource: resolvedCaptureSource,
          clientCapturedAt: clockMeta.clientCapturedAt,
          timeAnchorToken: resolvedAnchorToken,
          monotonicElapsedMs: resolvedMonotonicMs ?? undefined,
          lateReason: selectedDelayDays >= 1 && lateReason.trim() ? lateReason.trim() : undefined,
        };
        const outcome = await submitFieldRecordWithOfflineQueue<PortalSprayRecord>({
          kind: "portal-spray",
          label: `Phun thuốc ${chosenPesticide.name} - Thửa ${finalPlot}`,
          plotCode: finalPlot,
          endpoint: "/portal/spray",
          payload: sprayBody as Record<string, unknown>,
          mediaGroups: [
            {
              slotKey: "photos",
              purpose: "journal",
              items: media.items,
              binding: { arrayField: "photoIds", primaryField: "photoId" },
            },
          ],
          portalKeysToInvalidate: ["journal", "spray", "violations", "overview"],
          onProgress: media.setUploadProgress,
          capturedAtIso: clockMeta.clientCapturedAt,
          capturedDateVn: draftCapturedMeta.capturedDateVn,
        });
        await clearWorkingFieldDraft();
        if (outcome.mode === "synced") {
          invalidatePortal("journal", "spray", "violations", "overview");
          toast.success("Đã lưu nhật ký phun thuốc");
        } else {
          toast.info(describeQueuedRecord("Nhật ký phun thuốc", outcome.reason));
        }
        onDone();
        return;
      }

      const { title: activityTitle, overflowNote } = summarizeSelectedActivities(selectedActivities);
      const composedParts = [
        overflowNote ?? "",
        isFertilizeActivity && chosenFertilizer ? `Loại phân: ${chosenFertilizer.name}` : "",
        isFertilizeActivity && fertDose.trim() ? `Liều lượng bón: ${fertDose.trim()}` : "",
        isSprayActivity && dose.trim() ? `Liều lượng phun: ${dose.trim()}` : "",
        isSprayActivity && parsedSprayArea.value !== null
          ? `Diện tích phun: ${parsedSprayArea.value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} ha`
          : "",
        isSprayActivity && source.trim() ? `Đại lý vật tư: ${source.trim()}` : "",
        detail.trim() ? (chosenFertilizer || fertDose.trim() || dose.trim() || source.trim() ? `Ghi chú: ${detail.trim()}` : detail.trim()) : "",
      ].filter(Boolean);
      const composedDetail = composedParts.length > 0 ? composedParts.join(". ").slice(0, 500) : undefined;

      const baseBody: Omit<CreateJournalBody, "photoId" | "photoIds"> = {
        entryOn,
        plotCode: finalPlot,
        activity: activityTitle,
        detail: composedDetail,
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        gpsAccuracyM: gpsAccuracyM ?? undefined,
        captureSource: resolvedCaptureSource,
        clientCapturedAt: clockMeta.clientCapturedAt,
        timeAnchorToken: resolvedAnchorToken,
        monotonicElapsedMs: resolvedMonotonicMs ?? undefined,
        lateReason: selectedDelayDays >= 1 && lateReason.trim() ? lateReason.trim() : undefined,
      };
      const outcome = await submitFieldRecordWithOfflineQueue<PortalJournalEntry>({
        kind: "portal-journal",
        label:
          isFertilizeActivity && chosenFertilizer
            ? `Bón phân ${chosenFertilizer.name} - Thửa ${finalPlot}`
            : `Nhật ký ${activityTitle} - Thửa ${finalPlot}`,
        plotCode: finalPlot,
        endpoint: "/portal/journal",
        payload: baseBody as Record<string, unknown>,
        mediaGroups: [
          {
            slotKey: "photos",
            purpose: "journal",
            items: media.items,
            binding: { arrayField: "photoIds", primaryField: "photoId" },
          },
        ],
        portalKeysToInvalidate: ["journal", "spray", "violations", "overview"],
        onProgress: media.setUploadProgress,
        capturedAtIso: clockMeta.clientCapturedAt,
        capturedDateVn: draftCapturedMeta.capturedDateVn,
      });
      await clearWorkingFieldDraft();
      if (outcome.mode === "synced") {
        invalidatePortal("journal", "spray", "violations", "overview");
        toast.success("Đã lưu nhật ký canh tác");
      } else {
        toast.info(describeQueuedRecord("Nhật ký", outcome.reason));
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err, "Không lưu được nhật ký. Vui lòng thử lại."));
      setSaving(false);
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <Sheet
      title="Ghi nhật ký canh tác"
      className="pt-diary-sheet pt-diary-form-sheet"
      onClose={onClose}
      footer={
        <DiarySheetActionFooter
          saving={saving || Boolean(media.compressing)}
          canSubmit={canSubmit && !media.compressing}
          hasActivities={selectedActivities.length > 0}
          hasFiles={media.hasFiles}
          onBeforeCancel={() => {
            void clearWorkingFieldDraft();
          }}
          onCancel={handleDiscardAndCancel}
        />
      }
    >
      <form id="pt-unified-diary-form" className="pt-form" autoComplete="off" onSubmit={submit} noValidate>
        <div className="pt-field-row">
          <Field label="Ngày thực hiện" htmlFor="pj-date">
            <input
              id="pj-date"
              type="date"
              className="pt-input-date"
              min={minBackdateIso}
              max={maxEntryIso}
              value={entryOn}
              onChange={(e) => handleEntryDateChange(e.target.value)}
              onBlur={handleEntryDateBlur}
              required
            />
          </Field>
          <Field label="Thửa đất" htmlFor="pj-plot">
            {plotsList.length > 0 ? (
              <select
                id="pj-plot"
                value={effectivePlot}
                onChange={(e) => handlePlotChange(e.target.value)}
                required
              >
                {plotsList.map((p) => (
                  <option key={p.code} value={p.code}>
                    Thửa {p.code}{p.areaHa ? ` (${p.areaHa} ha)` : ""}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="pj-plot"
                placeholder="Nhập mã thửa đất"
                value={plotCode}
                onChange={(e) => setPlotCode(e.target.value)}
                required
              />
            )}
          </Field>
        </div>

        {dateBoundNotice && (
          <p className="pt-form-error" role="status" style={{ marginTop: -2, marginBottom: 4 }}>
            {dateBoundNotice}
          </p>
        )}

        <LateDeclarationNotice
          selectedDate={entryOn}
          todayDate={today}
          delayDays={selectedDelayDays}
        />

        {selectedDelayDays >= 1 && (
          <Field
            label={
              isLateOver48h
                ? `Lý do ghi bổ sung chậm ${selectedDelayDays} ngày (bắt buộc)`
                : `Ghi chú lý do khai báo chậm ${selectedDelayDays} ngày (không bắt buộc)`
            }
            htmlFor="pj-late-reason"
          >
            <input
              id="pj-late-reason"
              maxLength={250}
              placeholder="Ví dụ: Vườn xa mất sóng 4G nên về nhà mới tải ảnh lên..."
              value={lateReason}
              onChange={(e) => setLateReason(e.target.value)}
              required={isLateOver48h}
            />
          </Field>
        )}

        <div className="pt-field">
          <div className="pt-diary-task-header">
            <span className="pt-field-label">Công việc thực hiện</span>
            <span className="pt-diary-task-count" style={{ fontVariantNumeric: "tabular-nums" }}>
              {selectedActivities.length > 0
                ? `Đã chọn ${selectedActivities.length} việc`
                : "Chạm để chọn"}
            </span>
          </div>
          <div className="pt-diary-task-grid" role="group" aria-label="Công việc thực hiện">
            {JOURNAL_ACTIVITIES.map((item, idx) => {
              const active = selectedActivities.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  className={`pt-diary-task-item ${active ? "is-selected" : ""}`.trim()}
                  onClick={() => toggleActivity(item)}
                >
                  <DiaryActivityVisual
                    activity={item}
                    variant="picker"
                    lowEndDevice={lowEndDevice}
                    priority={idx < 2}
                    eager={idx < 6}
                  />
                  <span className="pt-diary-task-label">{item}</span>
                </button>
              );
            })}
          </div>
        </div>

        {isFertilizeActivity && (
          <>
            <Field label="Loại phân bón đã dùng (không bắt buộc)" htmlFor="pf-fertilizer-trigger">
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button
                  id="pf-fertilizer-trigger"
                  type="button"
                  className={`pt-vpicker-trigger ${chosenFertilizer ? "has-value" : ""}`}
                  onClick={() => setPickerMode("fertilizer")}
                >
                  {chosenFertilizer ? (
                    <>
                      <span className="pt-vpicker-trigger-thumb">
                        <picture style={{ display: "contents" }}>
                          {resolveCatalogWebpSrc(getFertilizerImage(chosenFertilizer)) ? (
                            <source
                              type="image/webp"
                              srcSet={resolveCatalogWebpSrc(getFertilizerImage(chosenFertilizer))!}
                            />
                          ) : null}
                          <img
                            src={getFertilizerImage(chosenFertilizer)}
                            alt={chosenFertilizer.name}
                            loading="lazy"
                            decoding="async"
                          />
                        </picture>
                      </span>
                      <span className="pt-vpicker-trigger-info">
                        <strong className="pt-vpicker-trigger-name">{chosenFertilizer.name}</strong>
                        <span className="pt-vpicker-trigger-sub">{chosenFertilizer.formula}</span>
                      </span>
                      <span className="pt-vpicker-trigger-action">Đổi loại</span>
                    </>
                  ) : (
                    <>
                      <span className="pt-vpicker-trigger-placeholder">
                        {fertilizersCatalog.loading
                          ? "Đang tải danh mục phân bón…"
                          : "Bấm chọn loại phân bón (bỏ qua nếu không nhớ tên)"}
                      </span>
                      <DetailArrowIcon className="pt-vpicker-trigger-arrow" size={20} />
                    </>
                  )}
                </button>
                {chosenFertilizer && (
                  <button
                    type="button"
                    className="pt-diary-clear-choice"
                    onClick={() => setFertilizerId("")}
                  >
                    Bỏ chọn loại phân bón
                  </button>
                )}
              </div>
            </Field>

            {chosenFertilizer?.status === "warning" && (
              <p className="pt-form-error" role="alert">
                Loại phân này chứa hàm lượng Clo cao, không dùng cho sầu riêng theo tiêu chuẩn VietGAP. Nếu đã bón, vui lòng vẫn lưu trung thực để cán bộ kỹ thuật HTX hướng dẫn xử lý rửa mặn.
              </p>
            )}

            {chosenFertilizer && chosenFertilizer.status !== "warning" && chosenFertilizer.dosage && (
              <p className="pt-hint" style={{ fontVariantNumeric: "tabular-nums" }}>
                Liều khuyến cáo: <strong>{chosenFertilizer.dosage}</strong>.
              </p>
            )}

            <Field label="Liều lượng bón thực tế (không bắt buộc)" htmlFor="pf-dose">
              <input
                id="pf-dose"
                placeholder="Ví dụ: 5 kg/gốc hoặc 1 kg/cây"
                value={fertDose}
                onChange={(e) => setFertDose(e.target.value)}
              />
            </Field>
          </>
        )}

        {isSprayActivity && (
          <>
            <Field label="Loại thuốc BVTV đã dùng (không bắt buộc)" htmlFor="ps-pesticide-trigger">
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button
                  id="ps-pesticide-trigger"
                  type="button"
                  className={`pt-vpicker-trigger ${chosenPesticide ? "has-value" : ""}`}
                  onClick={() => setPickerMode("pesticide")}
                >
                  {chosenPesticide ? (
                    <>
                      <span className="pt-vpicker-trigger-thumb">
                        <picture style={{ display: "contents" }}>
                          {resolveCatalogWebpSrc(getPesticideImage(chosenPesticide)) ? (
                            <source
                              type="image/webp"
                              srcSet={resolveCatalogWebpSrc(getPesticideImage(chosenPesticide))!}
                            />
                          ) : null}
                          <img
                            src={getPesticideImage(chosenPesticide)}
                            alt={chosenPesticide.name}
                            loading="lazy"
                            decoding="async"
                          />
                        </picture>
                      </span>
                      <span className="pt-vpicker-trigger-info">
                        <strong className="pt-vpicker-trigger-name">{chosenPesticide.name}</strong>
                        <span
                          className={`pt-vpicker-trigger-sub ${chosenPesticide.status === "banned"
                            ? "is-danger"
                            : chosenPesticide.status === "restricted"
                              ? "is-warn"
                              : ""
                            }`}
                        >
                          {chosenPesticide.status === "banned"
                            ? "Danh mục cấm sử dụng"
                            : chosenPesticide.status === "restricted"
                              ? `Hạn chế, cách ly ${chosenPesticide.isolationDays ?? 0} ngày`
                              : `Cách ly ${chosenPesticide.isolationDays ?? 0} ngày`}
                        </span>
                      </span>
                      <span className="pt-vpicker-trigger-action">Đổi loại</span>
                    </>
                  ) : (
                    <>
                      <span className="pt-vpicker-trigger-placeholder">
                        {pesticides.loading
                          ? "Đang tải danh mục thuốc…"
                          : "Bấm chọn loại thuốc (bỏ qua nếu không nhớ tên)"}
                      </span>
                      <DetailArrowIcon className="pt-vpicker-trigger-arrow" size={20} />
                    </>
                  )}
                </button>
                {chosenPesticide && (
                  <button
                    type="button"
                    className="pt-diary-clear-choice"
                    onClick={() => setPesticideId("")}
                  >
                    Bỏ chọn loại thuốc
                  </button>
                )}
              </div>
            </Field>

            {chosenPesticide?.status === "banned" && (
              <p className="pt-form-error" role="alert">
                Thuốc này nằm trong danh mục cấm sử dụng cho sầu riêng xuất khẩu. Nếu đã phun, vui lòng vẫn lưu lại trung thực để cán bộ kỹ thuật HTX kịp thời hỗ trợ khoanh vùng xử lý.
              </p>
            )}

            {chosenPesticide?.status === "restricted" && (
              <p
                className="pt-hint"
                role="status"
                style={{
                  background: "#fffbeb",
                  border: "none",
                  outline: "none",
                  color: "#92400e",
                  borderRadius: 6,
                  padding: "8px 10px",
                }}
              >
                Hoạt chất kiểm soát đặc biệt: chỉ dùng theo hướng dẫn kỹ thuật của HTX và tuân thủ thời gian cách ly {chosenPesticide.isolationDays ?? 0} ngày.
              </p>
            )}

            {chosenPesticide && chosenPesticide.status !== "banned" && (
              <p className="pt-hint" style={{ fontVariantNumeric: "tabular-nums" }}>
                Thời gian cách ly tự động: <strong>{chosenPesticide.isolationDays ?? 0} ngày</strong> trước thu hoạch
                {safeFromIso ? ` (được phép thu hái từ ngày ${formatDate(safeFromIso)})` : ""}.
              </p>
            )}

            <div className="pt-field-row">
              <Field label="Liều lượng pha phun (không bắt buộc)" htmlFor="ps-dose">
                <input
                  id="ps-dose"
                  placeholder="Ví dụ: 100 ml / bình 20L"
                  value={dose}
                  onChange={(e) => setDose(e.target.value)}
                />
              </Field>
              <Field label="Diện tích phun (ha, không bắt buộc)" htmlFor="ps-area">
                <input
                  id="ps-area"
                  type="text"
                  inputMode="decimal"
                  placeholder={
                    selectedPlotAreaText
                      ? `Để trống lấy theo thửa (${selectedPlotAreaText} ha)`
                      : "Để trống nếu phun toàn thửa"
                  }
                  value={areaHa}
                  onChange={(e) => {
                    if (error) setError(null);
                    setAreaHa(e.target.value);
                  }}
                />
              </Field>
            </div>

            <Field label="Cửa hàng / Đại lý cung cấp thuốc (không bắt buộc)" htmlFor="ps-source">
              <input
                id="ps-source"
                placeholder="Tên đại lý vật tư nông nghiệp"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </Field>
          </>
        )}

        <Field
          label={isSprayActivity ? "Ghi chú tình trạng sâu bệnh (không bắt buộc)" : "Ghi chú công việc và vật tư"}
          htmlFor="pj-detail"
        >
          <textarea
            id="pj-detail"
            rows={3}
            maxLength={500}
            placeholder={
              isSprayActivity
                ? "Ví dụ: Phun phòng rầy xanh trên cơi đọt 2 vào sáng sớm..."
                : "Mô tả công việc"
            }
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          />
        </Field>

        <div className="pt-journal-gps-card">
          <div className="pt-journal-gps-text">
            <span className="pt-journal-gps-title">Tọa độ vệ tinh GPS tại vườn</span>
            <span className="pt-journal-gps-desc" style={{ fontVariantNumeric: "tabular-nums" }}>
              {coords
                ? `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}${gpsAccuracyM != null ? ` (sai số ${Math.round(gpsAccuracyM)} m)` : ""}`
                : gpsStatus || "Đang chờ tín hiệu vệ tinh GPS"}
            </span>
          </div>
          <button
            type="button"
            className={`pt-gps-btn ${coords ? "is-active" : ""}`}
            onClick={getGps}
            disabled={locating || saving}
            title={coords ? `Đã định vị: ${coords.latitude}, ${coords.longitude}` : "Bắt lại tín hiệu định vị vệ tinh tại vườn"}
          >
            <RadialPngIcon src="/location-pin.png" size={16} className="pt-gps-icon" />
            <span>{locating ? "Đang dò vệ tinh…" : coords ? "Lấy lại GPS" : "Định vị vườn"}</span>
          </button>
        </div>

        <MultiPhotoField
          id="pj-photo-input"
          label={isSprayActivity ? "Hình ảnh hiện trường phun thuốc và công việc" : "Hình ảnh, video thực hiện công việc"}
          picker={media}
          required
          liveCamera
          cameraLabel="Chụp ảnh hiện trường"
          galleryLabel="Chọn từ bộ sưu tập"
          videoLabel="Thêm video"
          disabled={saving}
        />

        <InlineError message={error} />
      </form>

      {pickerMode === "pesticide" && (
        <VisualCatalogPickerSheet
          title="Chọn thuốc bảo vệ thực vật"
          hint="Vuốt sang ngang và chạm vào đúng hình chai hoặc gói thuốc đã dùng"
          searchPlaceholder="Tìm nhanh tên thuốc hoặc hoạt chất..."
          options={pesticidePickerOptions}
          selectedId={pesticideId}
          loading={pesticides.loading}
          onSelect={(id) => {
            setPesticideId(id);
            setError(null);
          }}
          onClose={() => setPickerMode(null)}
        />
      )}

      {pickerMode === "fertilizer" && (
        <VisualCatalogPickerSheet
          title="Chọn loại phân bón"
          hint="Vuốt sang ngang và chạm vào đúng hình bao hoặc chai phân bón đã dùng"
          searchPlaceholder="Tìm nhanh tên phân bón hoặc công thức..."
          options={fertilizerPickerOptions}
          selectedId={fertilizerId}
          loading={fertilizersCatalog.loading}
          onSelect={(id) => {
            setFertilizerId(id);
            setError(null);
          }}
          onClose={() => setPickerMode(null)}
        />
      )}
    </Sheet>
  );
}
