export const CODE_SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18] as const;
export const DEFAULT_CODE_SIZE = 12;

export const codeSizeOptions = CODE_SIZES.map((size) => ({
  size,
  value: String(size),
  label: size === DEFAULT_CODE_SIZE ? `${size}px (default)` : `${size}px`,
}));

/** Webview zoom scales every pixel. Compensate only inside code cells. */
export function codeMetrics(size: number, zoom: number) {
  const scale = zoom > 0 ? zoom : 1;
  return { fontSize: size / scale, lineHeight: Math.floor(size * 5 / 3) / scale };
}
