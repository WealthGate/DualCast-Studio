import { expect, it } from "vitest";
import { studioWindowBounds } from "../studioWindow";

it.each([
  [0, 0, 1366, 728, 1362],
  [-1920, 40, 1920, 1040, 1914],
  [48, -1920, 1080, 1920, 1077],
  [2560, 0, 3840, 2100, 3828]
])("aligns to the work area at %i,%i with 99.7%% width and full height", (x, y, width, height, expected) => {
  expect(studioWindowBounds({ x, y, width, height })).toEqual({
    x, y, width: expected, height, minWidth: 640, minHeight: 480
  });
});

it("keeps the minimum size inside a small work area", () => {
  expect(studioWindowBounds({ x: 0, y: 0, width: 600, height: 400 })).toEqual({
    x: 0, y: 0, width: 598, height: 400, minWidth: 598, minHeight: 400
  });
});
