/**
 * TS Dashboard Types
 *
 * Dashboard *file* model: the cluster/page structures that persist to
 * `.ltdash.xml` and the helpers around them. The gauge configuration
 * itself (TsGaugeConfig, colors, painter enum) now lives in
 * `@libretune/gauge-core` — the rendering engine package — and is
 * re-exported here so existing importers keep working during the
 * phase-by-phase extraction.
 *
 * These types mirror the Rust dash::types structures exactly for full
 * compatibility with TS .dash and .gauge file formats.
 */

import type { TsColor, TsGaugeConfig } from '@libretune/gauge-core';

// Gauge model re-export (engine package owns it from Phase 0 of the gauge
// overhaul; the app-side dashboard file model keeps consuming it).
export type { TsColor, TsGaugeConfig, GaugePainter } from '@libretune/gauge-core';
export {
  tsColorToRgba,
  tsColorToHex,
  SUPPORTED_GAUGE_PAINTERS,
} from '@libretune/gauge-core';

/** Bibliography metadata */
export interface Bibliography {
  author: string;
  company: string;
  write_date: string;
}

/** Version information */
export interface VersionInfo {
  file_format: string;
  firmware_signature: string | null;
}

/** Resource type for embedded images/fonts */
export type ResourceType = 'Png' | 'Gif' | 'Ttf';

/** Embedded image/font resource */
export interface EmbeddedImage {
  file_name: string;
  image_id: string;
  resource_type: ResourceType;
  data: string; // Base64 encoded
}

/** Background image display style */
export type BackgroundStyle = 'Tile' | 'Stretch' | 'Center' | 'Fit';

/** Indicator painter type */
export type IndicatorPainter = 'BasicRectangleIndicator' | 'BulbIndicator' | 'Led';

export const SUPPORTED_INDICATOR_PAINTERS = [
  'BasicRectangleIndicator',
  'BulbIndicator',
  'Led',
] as const satisfies readonly IndicatorPainter[];

/** Indicator configuration */
export interface TsIndicatorConfig {
  id: string;
  indicator_painter: IndicatorPainter;
  output_channel: string;
  value: number;

  on_text: string;
  off_text: string;
  on_text_color: TsColor;
  off_text_color: TsColor;
  on_background_color: TsColor;
  off_background_color: TsColor;
  on_image_file_name: string | null;
  off_image_file_name: string | null;

  relative_x: number;
  relative_y: number;
  relative_width: number;
  relative_height: number;

  font_family: string;
  italic_font: boolean;
  antialiasing_on: boolean;

  short_click_action: string | null;
  long_click_action: string | null;
  ecu_configuration_name: string | null;

  // --- Plan v2 / D-1 lossless model additions (mirrors Rust IndicatorConfig) ---
  enabled_condition?: string | null;
  extra_attrs?: Record<string, string>;
}

/** Dashboard component - gauge or indicator */
export type DashComponent =
  | { Gauge: TsGaugeConfig }
  | { Indicator: TsIndicatorConfig };

/** Helper to check if component is a gauge */
export function isGauge(comp: DashComponent): comp is { Gauge: TsGaugeConfig } {
  return 'Gauge' in comp;
}

/** Helper to check if component is an indicator */
export function isIndicator(comp: DashComponent): comp is { Indicator: TsIndicatorConfig } {
  return 'Indicator' in comp;
}

/** Gauge cluster - container for dashboard components */
export interface GaugeCluster {
  anti_aliasing: boolean;
  force_aspect: boolean;
  force_aspect_width: number;
  force_aspect_height: number;
  background_dither_color: TsColor | null;
  cluster_background_color: TsColor;
  cluster_background_image_file_name: string | null;
  cluster_background_image_style: BackgroundStyle;
  embedded_images: EmbeddedImage[];
  components: DashComponent[];
  // --- Plan v2 / D-1 lossless model additions (mirrors Rust GaugeCluster) ---
  cluster_layout?: string | null;
  enabled_condition?: string | null;
  extra_attrs?: Record<string, string>;
}

/** Top-level dashboard file structure */
export interface DashFile {
  bibliography: Bibliography;
  version_info: VersionInfo;
  gauge_cluster: GaugeCluster;
  /** Multi-cluster support (Plan D-1). Empty for single-cluster dashboards. */
  additional_clusters?: GaugeCluster[];
  extra_attrs?: Record<string, string>;
}

/** Dashboard file info for listing */
export interface DashFileInfo {
  name: string;
  path: string;
  category: string; // "User", "Reference", "Bundled", etc.
}

/** Build embedded image map for quick lookup */
export function buildEmbeddedImageMap(images: EmbeddedImage[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const img of images) {
    const mimeType = img.resource_type === 'Png' ? 'image/png'
                   : img.resource_type === 'Gif' ? 'image/gif'
                   : 'font/ttf';
    const dataUrl = `data:${mimeType};base64,${img.data}`;
    map.set(img.image_id, dataUrl);
    // Also map by filename for convenience
    if (img.file_name) {
      map.set(img.file_name, dataUrl);
    }
  }
  return map;
}
