import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraCapture } from "./CameraCapture";

afterEach(() => cleanup());

describe("CameraCapture", () => {
  it("does not open the camera until the button is pressed", () => {
    const getUserMedia = vi.fn(async () => new Promise(() => undefined));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<CameraCapture title="Full pint check" retain={false} busy={false} onShot={async () => undefined} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open camera" }));
    expect(getUserMedia).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Open camera" })).toBeTruthy();
  });

  it("gives a live-camera retry after denial without offering a stored photo", async () => {
    const getUserMedia = vi.fn(async () => {
      throw new DOMException("Blocked", "NotAllowedError");
    });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    const { container } = render(
      <CameraCapture title="Photograph the split" retain busy={false} onShot={async () => undefined} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open camera" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/permission/i);
    expect(container.querySelector("input[type=file]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry camera" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});
