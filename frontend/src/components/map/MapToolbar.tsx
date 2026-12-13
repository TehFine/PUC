import { useAutoCenterDock } from "@/lib/dock-scroll";
import type { BaseLayer, Mode } from "./map-types";

interface MapToolbarProps {
  baseLayer: BaseLayer;
  mode: Mode;
  ready: boolean;
  canEditShape?: boolean;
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
  onBaseLayerChange,
  onDraw,
  onGps,
  onEditShape,
}: MapToolbarProps) {
  const dockTrackRef = useAutoCenterDock<HTMLDivElement>(`${baseLayer}:${mode}`);

  return (
    <div className="plotmap-toolbar" role="toolbar" aria-label="Công cụ bản đồ vùng trồng">
      <div className="map-toolgroup plotmap-dock">
        <div className="plotmap-dock-viewport">
          <div ref={dockTrackRef} className="plotmap-dock-track">
            <div className="map-toolgroup map-tool-cluster" role="group" aria-label="Lớp nền bản đồ">
              <button
                type="button"
                className={`map-tool ${baseLayer === "satellite" ? "active" : ""}`}
                aria-pressed={baseLayer === "satellite"}
                onClick={() => onBaseLayerChange("satellite")}
                title="Ảnh vệ tinh Maxar Vivid cập nhật mới nhất kèm tên đường và thôn buôn tiếng Việt"
              >
                Vệ tinh mới
              </button>
              <button
                type="button"
                className={`map-tool ${baseLayer === "satellite-google" ? "active" : ""}`}
                aria-pressed={baseLayer === "satellite-google"}
                onClick={() => onBaseLayerChange("satellite-google")}
                title="Ảnh vệ tinh Google hỗ trợ phóng sâu tới Z22 soi rõ tán cây"
              >
                Google HD
              </button>
              <button
                type="button"
                className={`map-tool ${baseLayer === "streets" ? "active" : ""}`}
                aria-pressed={baseLayer === "streets"}
                onClick={() => onBaseLayerChange("streets")}
                title="Bản đồ giao thông và địa hình chi tiết"
              >
                Giao thông
              </button>
            </div>
            <span className="map-tool-sep" aria-hidden="true" />
            <div className="map-toolgroup map-tool-cluster" role="group" aria-label="Công cụ ranh giới thửa đất">
              {onEditShape && (
                <button
                  type="button"
                  className={`map-tool ${mode === "edit" ? "active" : ""}`}
                  aria-pressed={mode === "edit"}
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
                aria-pressed={mode === "draw"}
                onClick={onDraw}
                disabled={!ready}
              >
                Vẽ thửa
              </button>
              <button
                type="button"
                className={`map-tool ${mode === "gps" ? "active" : ""}`}
                aria-pressed={mode === "gps"}
                onClick={onGps}
                disabled={!ready}
              >
                Đo GPS
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
