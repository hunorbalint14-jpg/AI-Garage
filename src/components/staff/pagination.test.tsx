// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Pagination } from "./pagination";
import { findActive, NAV_MODULES } from "./staff-modules";

afterEach(cleanup);

it("only links to pages that exist", () => {
  render(<Pagination page={1} pageSize={10} totalCount={15} basePath="/staff/quotes" />);
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/staff/quotes?page=2"]);
  cleanup();
  render(<Pagination page={2} pageSize={10} totalCount={15} basePath="/staff/quotes" />);
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/staff/quotes?page=1"]);
});

it("marks no menu item on a page that isn't in the menu", () => {
  expect(findActive("/staff/account", NAV_MODULES).item).toBeNull();
  expect(findActive("/staff/jobs/1", NAV_MODULES).item?.key).toBe("jobs");
});
