import { expect, it } from "vitest";
import { studioWindowBounds } from "../studioWindow";

it("centers the studio within 98% of the work area, including offset taskbars", () => {
  expect(studioWindowBounds({ x: -1920, y: 40, width: 1920, height: 1040 })).toEqual({
    x: -1901, y: 50, width: 1882, height: 1019, minWidth: 640, minHeight: 480
  });
});

it("keeps the minimum size inside a small work area", () => {
  expect(studioWindowBounds({ x: 0, y: 0, width: 600, height: 400 })).toEqual({
    x: 6, y: 4, width: 588, height: 392, minWidth: 588, minHeight: 392
  });
});
