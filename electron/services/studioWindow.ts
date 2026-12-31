import type { Rectangle } from "electron";

export function studioWindowBounds(area: Rectangle) {
  const width = Math.max(1, Math.round(area.width * 0.98));
  const height = Math.max(1, Math.round(area.height * 0.98));
  return {
    width, height,
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    minWidth: Math.min(640, width),
    minHeight: Math.min(480, height)
  };
}
