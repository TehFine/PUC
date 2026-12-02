import type { BaseLayer, Mode } from "./map-types";

interface MapToolbarProps {
  baseLayer: BaseLayer;
  mode: Mode;
  ready: boolean;
  canCompare: boolean;
  canEditShape?: boolean;
  importing: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onBaseLayerChange: (layer: BaseLayer) => void;
  onDraw: () => void;
  onGps: () => void;
  onCompare: () => void;
  onEditShape?: () => void;
  onImport: () => void;
}

export default function MapToolbar({
  baseLayer,
  mode,
  ready,
  canCompare,
  canEditShape = false,
  importing,
  sidebarCollapsed = false,
  onToggleSidebar,
  onBaseLayerChange,
  onDraw,
  onGps,
  onCompare,
  onEditShape,
  onImport,
}: MapToolbarProps) {
  return (
    <div className="plotmap-toolbar">
      {onToggleSidebar && (
        <div className="map-toolgroup map-toolgroup-sidebar-toggle">
          <button
            type="button"
            className={`map-tool ${sidebarCollapsed ? "active" : ""}`}
            onClick={onToggleSidebar}
            title={
              sidebarCollapsed
                ? "Hiện lại bảng thống kê vùng trồng bên trái"
                : "Ẩn bảng thống kê bên trái để xem bản đồ rộng toàn màn hình"
            }
          >
            {sidebarCollapsed ? "Mở bảng vùng" : "Ẩn bảng vùng"}
          </button>
        </div>
      )}
      <div className="map-toolgroup">
        <button
          type="button"
          className={`map-tool ${baseLayer === "satellite" ? "active" : ""}`}
          onClick={() => onBaseLayerChange("satellite")}
          title="Ảnh vệ tinh Maxar Vivid cập nhật mới nhất kèm tên đường và thôn buôn tiếng Việt"
        >
          Vệ tinh mới
        </button>
        <button
          type="button"
          className={`map-tool ${baseLayer === "satellite-google" ? "active" : ""}`}
          onClick={() => onBaseLayerChange("satellite-google")}
          title="Ảnh vệ tinh Google hỗ trợ phóng sâu tới Z22 soi rõ tán cây"
        >
          Google HD
        </button>
        <button
          type="button"
          className={`map-tool ${baseLayer === "streets" ? "active" : ""}`}
          onClick={() => onBaseLayerChange("streets")}
          title="Bản đồ giao thông và địa hình chi tiết"
        >
          Giao thông
        </button>
      </div>
      <div className="map-toolgroup map-toolgroup-col">
        {onEditShape && (
          <button
            type="button"
            className={`map-tool ${mode === "edit" ? "active" : ""}`}
            onClick={onEditShape}
            disabled={!ready || (!canEditShape && mode !== "edit")}
            title="Chọn một thửa đất trên bản đồ rồi bấm để chỉnh sửa hình dạng ranh giới"
          >
            Sửa hình dạng
          </button>
        )}
        <button
          type="button"
          className={`map-tool ${mode === "draw" ? "active" : ""}`}
          onClick={onDraw}
          disabled={!ready}
        >
          Vẽ thửa
        </button>
        <button
          type="button"
          className={`map-tool ${mode === "gps" ? "active" : ""}`}
          onClick={onGps}
          disabled={!ready}
        >
          Đo GPS
        </button>
        <button
          type="button"
          className={`map-tool ${mode === "compare" ? "active" : ""}`}
          onClick={onCompare}
          disabled={!canCompare}
        >
          Đối chiếu
        </button>
        <button type="button" className="map-tool" onClick={onImport} disabled={importing}>
          {importing ? "Đang nhập…" : "Nhập địa chính"}
        </button>
      </div>
    </div>
  );
}
