import type { FeatureCollection, Polygon } from "geojson";
import { api } from "@/lib/api-client";
import type { CreatedPlot } from "@/types/geo";

export const TRACE_REALTIME_CHANNEL = "puc-trace-realtime";
export const TRACE_REALTIME_STORAGE_KEY = "puc:trace:mutated_at";

export function emitTraceRealtimeMutation(reason: string): void {
  if (typeof window === "undefined") return;
  const ts = `${Date.now()}:${reason}`;
  try {
    if ("BroadcastChannel" in window) {
      const bc = new BroadcastChannel(TRACE_REALTIME_CHANNEL);
      bc.postMessage({ type: "trace-mutated", reason, ts });
      bc.close();
    }
  } catch {
    // Bỏ qua nếu trình duyệt không hỗ trợ BroadcastChannel
  }
  try {
    window.localStorage.setItem(TRACE_REALTIME_STORAGE_KEY, ts);
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

export async function createPlot(payload: Record<string, unknown>) {
  const res = await api.post<CreatedPlot>("/plots", payload);
  emitTraceRealtimeMutation("plot-create");
  return res;
}

export async function updatePlotGeometry(code: string, payload: { geometry: Polygon; updateArea?: boolean }) {
  const res = await api.patch<CreatedPlot>(`/plots/${encodeURIComponent(code)}/geometry`, payload);
  emitTraceRealtimeMutation(`plot-geometry:${code}`);
  return res;
}

export async function saveMeasurement(payload: Record<string, unknown>) {
  const res = await api.post<{ persisted?: boolean }>("/plots/measurements", payload);
  emitTraceRealtimeMutation("plot-measurement");
  return res;
}

export async function importCadastral(collection: FeatureCollection, sourceRef: string) {
  const res = await api.post<{ imported?: number; persisted?: boolean }>("/plots/import", {
    collection,
    sourceRef,
  });
  emitTraceRealtimeMutation("plot-import");
  return res;
}
