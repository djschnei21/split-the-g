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
  });
});
