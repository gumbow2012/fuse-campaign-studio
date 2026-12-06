import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import FirstRunGuide from "./FirstRunGuide";
import { FIRST_RUN_DISMISSED_KEY, shouldShowFirstRunGuide } from "@/lib/firstRunGuide";

function mount(props: React.ComponentProps<typeof FirstRunGuide> = {}) {
  return render(<MemoryRouter><FirstRunGuide {...props} /></MemoryRouter>);
}

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("first-run guide", () => {
  it("shows for zero prior runs", () => expect(shouldShowFirstRunGuide(false, 0)).toBe(true));
  it("does not show for a prior run", () => expect(shouldShowFirstRunGuide(false, 1)).toBe(false));
  it("falls back to dismissal when a count is unavailable", () => expect(shouldShowFirstRunGuide(false)).toBe(true));
  it("dismissal overrides zero prior runs", () => expect(shouldShowFirstRunGuide(true, 0)).toBe(false));
  it("waits for existing history", () => {
    mount({ historyPending: true });
    expect(screen.queryByRole("region")).toBeNull();
  });
  it("hides on dismissal and stays hidden after remount", () => {
    const view = mount({ priorRunCount: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Skip getting started" }));
    expect(localStorage.getItem(FIRST_RUN_DISMISSED_KEY)).toBe("1");
    expect(screen.queryByRole("region")).toBeNull();
    view.unmount();
    mount({ priorRunCount: 0 });
    expect(screen.queryByRole("region")).toBeNull();
  });
  it("keeps working when storage reads and writes throw", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    mount();
    expect(screen.getByRole("region")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip getting started" }));
    expect(screen.queryByRole("region")).toBeNull();
  });
  it("links to the existing template, prompt, upload and free-template entries", () => {
    mount({ uploadHref: "/app/templates?template=chosen", generateHref: "/app/templates?template=free" });
    expect(screen.getByRole("link", { name: "Templates" })).toHaveAttribute("href", "/app/templates");
    expect(screen.getByRole("link", { name: "Start with a prompt" })).toHaveAttribute("href", "/app/lab/studio");
    expect(screen.getByRole("link", { name: "Add a photo" })).toHaveAttribute("href", "/app/templates?template=chosen");
    expect(screen.getByRole("link", { name: "Open video template" })).toHaveAttribute("href", "/app/templates?template=free");
  });
  it("only checks steps with existing selection and photo signals", () => {
    const view = mount();
    expect(screen.queryByLabelText("Step 1 complete")).toBeNull();
    expect(screen.queryByLabelText("Step 2 complete")).toBeNull();
    view.rerender(<MemoryRouter><FirstRunGuide templateSelected photoAdded /></MemoryRouter>);
    expect(screen.getByLabelText("Step 1 complete")).toBeTruthy();
    expect(screen.getByLabelText("Step 2 complete")).toBeTruthy();
    expect(screen.queryByLabelText("Step 3 complete")).toBeNull();
  });
  it("opens existing controls without starting generation", () => {
    const onOpenUploads = vi.fn();
    const onOpenGenerate = vi.fn();
    mount({ onOpenUploads, onOpenGenerate });
    fireEvent.click(screen.getByRole("button", { name: "Add a photo" }));
    expect(onOpenUploads).toHaveBeenCalledOnce();
    expect(onOpenGenerate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open video template" }));
    expect(onOpenGenerate).toHaveBeenCalledOnce();
  });
});