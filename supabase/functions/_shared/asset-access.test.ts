import { describe, expect, it } from "vitest";
import { ownRunInputImagePath } from "./asset-access.ts";

const USER = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-8888-7777-6666-555555555555";
const url = (path: string) =>
  `https://ykrrwgkxgidoavtzcumk.supabase.co/storage/v1/object/public/fuse-assets/${path}`;

describe("ownRunInputImagePath", () => {
  it("accepts the caller's own uploaded image", () => {
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/sheet.png`), USER))
      .toBe(`${USER}/run-inputs/sheet.png`);
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/nested/logo.WEBP`), USER))
      .toBe(`${USER}/run-inputs/nested/logo.WEBP`);
  });

  it("refuses somebody else's upload", () => {
    expect(ownRunInputImagePath(url(`${OTHER}/run-inputs/sheet.png`), USER)).toBeNull();
  });

  it("refuses anything outside run-inputs", () => {
    expect(ownRunInputImagePath(url(`${USER}/outputs/sheet.png`), USER)).toBeNull();
    expect(ownRunInputImagePath(url("previews/sheet.png"), USER)).toBeNull();
  });

  it("refuses traversal and backslashes", () => {
    for (const path of [
      `${USER}/run-inputs/../../secret.png`,
      `${USER}/run-inputs/./sheet.png`,
      `${USER}/run-inputs//sheet.png`,
      `${USER}/run-inputs/sheet\\evil.png`,
    ]) {
      expect(ownRunInputImagePath(url(path), USER), path).toBeNull();
    }
  });

  // extractFuseAssetPath decodes the ref, so %2E%2E%2F arrives as ../ and is
  // caught by the segment check above. A percent-encoded slash therefore just
  // nests one folder deeper inside the caller's own run-inputs, which is fine.
  it("checks traversal after decoding, not before", () => {
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/%2E%2E%2Fsecret.png`), USER)).toBeNull();
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/sub%2Fsheet.png`), USER))
      .toBe(`${USER}/run-inputs/sub/sheet.png`);
  });

  it("refuses non-images and non-refs", () => {
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/sheet.svg`), USER)).toBeNull();
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/sheet.mp4`), USER)).toBeNull();
    expect(ownRunInputImagePath("data:image/png;base64,AAAA", USER)).toBeNull();
    expect(ownRunInputImagePath(null, USER)).toBeNull();
    expect(ownRunInputImagePath(42, USER)).toBeNull();
  });

  it("refuses when there is no caller", () => {
    expect(ownRunInputImagePath(url(`${USER}/run-inputs/sheet.png`), "")).toBeNull();
  });
});
