/**
 * Live category colors stay as stored. White, black, and neon are remapped
 * for display only so bars and swatches stay readable on paper.
 */

const WHITE_FALLBACK = "#8C6A4A";
const BLACK_FALLBACK = "#5C6B7A";

function hexToRgb(input: string): { r: number; g: number; b: number } | null {
  const hex = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return {
      r: parseInt(hex[0]! + hex[0], 16),
      g: parseInt(hex[1]! + hex[1], 16),
      b: parseInt(hex[2]! + hex[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  return null;
}

function luminance(r: number, g: number, b: number): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Pure screen colors (yellow, lime, cyan, magenta) that glow on paper.
 * A normal orange like #f97316 is saturated but not neon, so it stays.
 */
function neonFallback(r: number, g: number, b: number): string | null {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 250 || min > 15) return null;
  const channelsHigh = [r, g, b].filter((channel) => channel >= 250).length;
  const lum = luminance(r, g, b);
  if (channelsHigh < 2 && lum < 0.45) return null;
  if (r >= 250 && g >= 250 && b < 80) return "#A6842C";
  if (g >= 250 && r < 40 && b < 40) return "#2F7D4A";
  if (g >= 250 && b >= 250 && r < 40) return "#2A7A78";
  if (r >= 250 && b >= 250 && g < 40) return "#A14D73";
  if (b >= 250 && r < 40 && g < 80) return "#3D5A8A";
  return "#8A5A10";
}

export function displayCategoryColor(color: string | null | undefined): string {
  if (!color) return "#8A7E72";
  const rgb = hexToRgb(color);
  if (!rgb) return color;
  const neon = neonFallback(rgb.r, rgb.g, rgb.b);
  if (neon) return neon;
  const lum = luminance(rgb.r, rgb.g, rgb.b);
  if (lum >= 0.85) return WHITE_FALLBACK;
  // Near-black only. A navy like #1B3A4B is dark and still readable.
  if (lum <= 0.015) return BLACK_FALLBACK;
  return color;
}
