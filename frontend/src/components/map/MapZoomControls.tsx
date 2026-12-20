interface MapZoomControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onFocusSelected?: () => void;
  drawingActive?: boolean;
}

export default function MapZoomControls({
  onZoomIn,
  onZoomOut,
  onFit,
  onFocusSelected,
  drawingActive = false,
}: MapZoomControlsProps) {
  return (
    <div className="plotmap-zoom" role="toolbar" aria-label="Điều khiển khung nhìn bản đồ">
      {onFocusSelected && (
        <button
          type="button"
          className="map-tool"
          onClick={onFocusSelected}
          title="Phóng sát tới thửa đang chọn"
        >
          Sát thửa
        </button>
      )}
      <button
        type="button"
        className="map-tool"
        onClick={onZoomIn}
        title={drawingActive ? "Phóng to bản đồ, phím F1" : "Phóng to bản đồ"}
      >
        Phóng to
      </button>
      <button
        type="button"
        className="map-tool"
        onClick={onZoomOut}
        title={drawingActive ? "Thu nhỏ bản đồ, phím F2" : "Thu nhỏ bản đồ"}
      >
        Thu nhỏ
      </button>
      <button type="button" className="map-tool" onClick={onFit}>
        Toàn bộ
      </button>
    </div>
  );
}
