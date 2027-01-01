import type { Rectangle } from "electron";

export function studioWindowBounds(area: Rectangle) {
  const width = Math.max(1, Math.round(area.width * 0.997));
  const height = Math.max(1, area.height);
  return {
    x: area.x, y: area.y, width, height,
    minWidth: Math.min(640, width),
    minHeight: Math.min(480, height)
  };
}
