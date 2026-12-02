import { useAutoCenterDock } from "@/lib/dock-scroll";
import type { BaseLayer, Mode } from "./map-types";

interface MapToolbarProps {
  baseLayer: BaseLayer;
  mode: Mode;
  ready: boolean;
  canEditShape?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onBaseLayerChange: (layer: BaseLayer) => void;
  onDraw: () => void;
  onGps: () => void;
  onEditShape?: () => void;
}

export default function MapToolbar({
  baseLayer,
  mode,
  ready,
  canEditShape = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  onBaseLayerChange,
  onDraw,
  onGps,
  onEditShape,
}: MapToolbarProps) {
  const dockTrackRef = useAutoCenterDock<HTMLDivElement>(
    `${baseLayer}:${mode}:${sidebarCollapsed ? "1" : "0"}`,
  );

  return (
    <div className="plotmap-toolbar">
      <div className="map-toolgroup plotmap-dock">
        <div className="plotmap-dock-viewport">
          <div ref={dockTrackRef} className="plotmap-dock-track">
            {onToggleSidebar && (
              <>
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
                <span className="map-tool-sep" aria-hidden="true" />
              </>
            )}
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
            <span className="map-tool-sep" aria-hidden="true" />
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
          </div>
        </div>
      </div>
    </div>
  );
}
