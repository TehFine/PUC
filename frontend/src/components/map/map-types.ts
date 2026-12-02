import type { Polygon } from "geojson";
import type { PlotSource } from "@/types/geo";

export type Mode = "idle" | "draw" | "gps" | "edit";
export type DrawStyle = "point" | "freehand";
export type BaseLayer = "satellite" | "satellite-google" | "streets" | "map";
export type MessageTone = "ok" | "error" | "info";

export interface DraftState {
  geometry: Polygon;
  areaHa: number;
  vertexCount: number;
}

export interface PreviewState {
  points: number;
  areaHa: number;
  areaSqm: number;
  perimeterKm: number;
  selfIntersections: number;
}

export interface PlotForm {
  code: string;
  sheet: string;
  parcel: string;
  owner: string;
  village: string;
  zone: string;
  variety: string;
  year: string;
  source: PlotSource;
}

export interface MapMessage {
  tone: MessageTone;
  text: string;
}
