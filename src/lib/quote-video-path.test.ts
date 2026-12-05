import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { isIssuedVideoPath, videoPath, standaloneVideoPath } = await import("./quote-storage");

const LOC = "11111111-1111-4111-8111-111111111111";
const OTHER_LOC = "22222222-2222-4222-8222-222222222222";
const JOB = "33333333-3333-4333-8333-333333333333";
const QUOTE = "44444444-4444-4444-8444-444444444444";

// AI Scan alerts #21, #22: a quote's video path came from the client and was
// only checked for existence in the shared bucket.
describe("isIssuedVideoPath", () => {
  it("accepts exactly the paths the upload step issues", () => {
    expect(isIssuedVideoPath(videoPath(LOC, JOB, QUOTE, "mp4"), { locationId: LOC, parent: JOB, quoteId: QUOTE })).toBe(true);
    expect(
      isIssuedVideoPath(standaloneVideoPath(LOC, QUOTE, "MOV"), { locationId: LOC, parent: "standalone", quoteId: QUOTE }),
    ).toBe(true);
  });

  it("rejects another branch's video", () => {
    const foreign = videoPath(OTHER_LOC, JOB, QUOTE, "mp4");
    expect(isIssuedVideoPath(foreign, { locationId: LOC, parent: JOB, quoteId: QUOTE })).toBe(false);
  });

  it("rejects a video issued for a different job or quote", () => {
    const path = videoPath(LOC, JOB, QUOTE, "mp4");
    expect(isIssuedVideoPath(path, { locationId: LOC, parent: "other-job", quoteId: QUOTE })).toBe(false);
    expect(isIssuedVideoPath(path, { locationId: LOC, parent: JOB, quoteId: "other-quote" })).toBe(false);
    expect(isIssuedVideoPath(path, { locationId: LOC, parent: "standalone", quoteId: QUOTE })).toBe(false);
  });

  it("rejects traversal and odd extensions", () => {
    const issued = { locationId: LOC, parent: JOB, quoteId: QUOTE };
    expect(isIssuedVideoPath(`${LOC}/${JOB}/${QUOTE}.mp4/../../${OTHER_LOC}/x.mp4`, issued)).toBe(false);
    expect(isIssuedVideoPath(`${LOC}/${JOB}/${QUOTE}.`, issued)).toBe(false);
    expect(isIssuedVideoPath(`${LOC}/${JOB}/${QUOTE}.toolongext`, issued)).toBe(false);
    expect(isIssuedVideoPath(`${LOC}/${JOB}/${QUOTE}.MP4`, issued)).toBe(false);
  });
});
