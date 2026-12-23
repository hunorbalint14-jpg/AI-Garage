import { describe, it, expect, vi } from "vitest";
import { cleanFilename, jobDocumentPath, looksLikePdf, removeJobDocuments } from "./job-documents";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("jobDocumentPath", () => {
  it("files by branch, job and document id, never by the uploaded name", () => {
    expect(jobDocumentPath("loc", "job", "doc")).toBe("loc/job/doc.pdf");
  });
});

describe("cleanFilename", () => {
  it("drops folders", () => {
    expect(cleanFilename("C:\\Users\\sam\\report.pdf")).toBe("report.pdf");
    expect(cleanFilename("../../etc/report.pdf")).toBe("report.pdf");
  });
  it("drops control and invisible direction characters", () => {
    expect(cleanFilename("re\u0000po\u202Ert\n.pdf")).toBe("report.pdf");
  });
  it("keeps accents and spaces", () => {
    expect(cleanFilename("Garázs számla.pdf")).toBe("Garázs számla.pdf");
  });
  it("falls back when nothing is left", () => {
    expect(cleanFilename("  ")).toBe("document.pdf");
  });
  it("shortens a long name and keeps the extension", () => {
    const out = cleanFilename(`${"a".repeat(400)}.pdf`);
    expect(out).toHaveLength(150);
    expect(out.endsWith("a.pdf")).toBe(true);
  });
});

describe("looksLikePdf", () => {
  it("accepts a header at the start or shortly after", () => {
    expect(looksLikePdf(bytes("%PDF-1.7\n"))).toBe(true);
    expect(looksLikePdf(bytes(`${" ".repeat(500)}%PDF-1.4`))).toBe(true);
  });
  it("rejects other files, empty files and a header beyond 1024 bytes", () => {
    expect(looksLikePdf(bytes("<html></html>"))).toBe(false);
    expect(looksLikePdf(new Uint8Array())).toBe(false);
    expect(looksLikePdf(bytes(`${" ".repeat(1024)}%PDF-1.4`))).toBe(false);
  });
});

// Serves `pages` one select at a time and records what was removed, in order.
function fakeAdmin(
  pages: { id: string; storage_path: string }[][],
  fail: { storage?: string; rows?: string; select?: string } = {},
) {
  const log: string[] = [];
  const filters: unknown[][] = [];
  const remaining = [...pages];
  const admin = {
    from: () => {
      let deleting = false;
      const q = {
        select: () => q,
        limit: () => q,
        eq: (...a: unknown[]) => (filters.push(["eq", ...a]), q),
        lt: (...a: unknown[]) => (filters.push(["lt", ...a]), q),
        in: (col: string, ids: string[]) => {
          if (deleting) log.push(`rows:${ids.join(",")}`);
          else filters.push(["in", col, ids]);
          return q;
        },
        delete: () => ((deleting = true), q),
        then: (resolve: (v: unknown) => unknown) => {
          const message = deleting ? fail.rows : fail.select;
          const data = deleting || message ? null : (remaining.shift() ?? []);
          return Promise.resolve({ data, error: message ? { message } : null }).then(resolve);
        },
      };
      return q;
    },
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          log.push(`${bucket}:${paths.join(",")}`);
          return { data: null, error: fail.storage ? { message: fail.storage } : null };
        },
      }),
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { admin: admin as any, log, filters };
}

const row = (n: number) => ({ id: `d${n}`, storage_path: `p${n}` });

describe("removeJobDocuments", () => {
  it("removes the files before the rows", async () => {
    const { admin, log, filters } = fakeAdmin([[row(1), row(2)]]);
    expect(await removeJobDocuments(admin, { jobId: "j" })).toEqual({ removed: 2 });
    expect(log).toEqual(["job-documents:p1,p2", "rows:d1,d2"]);
    expect(filters).toEqual([["eq", "job_id", "j"]]);
  });

  it("keeps going past one batch", async () => {
    const first = Array.from({ length: 100 }, (_, i) => row(i));
    const { admin } = fakeAdmin([first, [row(100)]]);
    expect(await removeJobDocuments(admin, { jobId: "j" })).toEqual({ removed: 101 });
  });

  it("leaves the rows alone when storage fails, so it can be retried", async () => {
    const { admin, log } = fakeAdmin([[row(1)]], { storage: "down" });
    expect(await removeJobDocuments(admin, { jobId: "j" })).toEqual({ error: "down" });
    expect(log).toEqual(["job-documents:p1"]);
  });

  it("reports lookup and row-delete failures", async () => {
    expect(await removeJobDocuments(fakeAdmin([], { select: "no" }).admin, { jobId: "j" })).toEqual({ error: "no" });
    expect(await removeJobDocuments(fakeAdmin([[row(1)]], { rows: "no" }).admin, { jobId: "j" })).toEqual({ error: "no" });
  });

  it("finds a customer's documents through their jobs", async () => {
    const { admin, filters } = fakeAdmin([]);
    await removeJobDocuments(admin, { customerId: "c" });
    expect(filters).toEqual([["eq", "job.customer_id", "c"]]);
  });

  it("limits a demo wipe to demo jobs, and does nothing without branches", async () => {
    const some = fakeAdmin([]);
    await removeJobDocuments(some.admin, { demoLocationIds: ["l"] });
    expect(some.filters).toEqual([["in", "location_id", ["l"]], ["eq", "job.is_demo", true]]);
    const none = fakeAdmin([[row(1)]]);
    expect(await removeJobDocuments(none.admin, { demoLocationIds: [] })).toEqual({ removed: 0 });
    expect(none.log).toEqual([]);
  });

  it("only treats unfinished uploads over three hours old as abandoned", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
    const { admin, filters } = fakeAdmin([]);
    await removeJobDocuments(admin, { abandonedOnJob: "j" });
    vi.useRealTimers();
    expect(filters).toEqual([
      ["eq", "job_id", "j"],
      ["eq", "status", "uploading"],
      ["lt", "created_at", "2026-12-23T09:00:00.000Z"],
    ]);
  });
});
