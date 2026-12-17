import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CaptureFrame } from "../lib/camera";
import { CameraCapture, SHUTTER_HOLD_MS } from "./CameraCapture";

afterEach(() => cleanup());

describe("CameraCapture", () => {
  it("does not open the camera until the button is pressed", () => {
    const getUserMedia = vi.fn(async () => new Promise(() => undefined));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<CameraCapture title="Full pint check" after={false} busy={false} onShot={async () => undefined} />);
    expect(screen.getByText("Photo 1 of 2")).toBeTruthy();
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
      <CameraCapture title="Photograph the split" after retake busy={false} onShot={async () => undefined} />,
    );
    expect(screen.getByText("Photo 2 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retake photo" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/permission/i);
    expect(container.querySelector("input[type=file]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry camera" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("keeps a tap on the live shutter as the camera snap", async () => {
    const onShot = vi.fn(async () => undefined);
    await renderLive(onShot);
    const picks = spyFilePicker();
    fireEvent.click(screen.getByRole("button", { name: "Snap the pint" }));
    expect(picks).not.toHaveBeenCalled();
    expect((await screen.findByRole("alert")).textContent).toMatch(/snap again|ready/i);
    expect(onShot).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open camera" })).toBeTruthy();
  });

  it("opens a hidden picker when the live shutter is held", async () => {
    const onShot = vi.fn(async (_shot: CaptureFrame) => undefined);
    const { container } = await renderLive(onShot);
    const picks = spyFilePicker();
    const shutter = screen.getByRole("button", { name: "Snap the pint" });
    const picker = container.querySelector('input[type="file"]');
    expect(picker).toBeTruthy();
    expect(picker?.getAttribute("aria-hidden")).toBe("true");

    fireEvent.pointerDown(shutter, { button: 0 });
    fireEvent.pointerUp(shutter, { button: 0 });
    expect(picks).not.toHaveBeenCalled();

    fireEvent.pointerDown(shutter, { button: 0 });
    await new Promise((resolve) => setTimeout(resolve, SHUTTER_HOLD_MS + 40));
    fireEvent.pointerUp(shutter, { button: 0 });
    fireEvent.click(shutter);
    expect(picks).toHaveBeenCalledOnce();
    expect(onShot).not.toHaveBeenCalled();

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("undecodable");
      }),
    );
    fireEvent.change(picker as HTMLInputElement, {
      target: { files: [new File([Uint8Array.from([1, 2, 3, 4]).buffer], "notes.jpg", { type: "image/jpeg" })] },
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(/snap again/i);
    expect(onShot).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Snap the pint" })).toBeTruthy();

    const jpeg = tinyJpeg();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 2, height: 2, close() {} })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage() {},
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      `data:image/jpeg;base64,${btoa(String.fromCharCode(...jpeg))}`,
    );
    const copy = new ArrayBuffer(jpeg.byteLength);
    new Uint8Array(copy).set(jpeg);
    fireEvent.change(picker as HTMLInputElement, {
      target: { files: [new File([copy], "pint.jpg", { type: "image/jpeg" })] },
    });
    await waitFor(() => expect(onShot).toHaveBeenCalledOnce());
    const shot = onShot.mock.calls[0]?.[0];
    expect(shot?.canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(Array.from(shot?.bytes ?? [])).toEqual(Array.from(jpeg));
  });
});

function spyFilePicker() {
  return vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
    if (this.type !== "file") HTMLElement.prototype.click.call(this);
  });
}

async function renderLive(onShot: (shot: CaptureFrame) => Promise<void>) {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementation(() => undefined);
  const track = { readyState: "live", muted: false, stop() {}, getSettings: () => ({}) };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getVideoTracks: () => [track],
        getTracks: () => [track],
      })),
    },
  });
  const view = render(<CameraCapture title="Full pint check" after={false} busy={false} onShot={onShot} />);
  fireEvent.click(screen.getByRole("button", { name: "Open camera" }));
  await screen.findByRole("button", { name: "Snap the pint" });
  return view;
}

function tinyJpeg(): Uint8Array {
  return Uint8Array.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x02, 0x03, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00,
    0x08, 0x01, 0x00, 0x00, 0x00, 0x3f, 0x00, 0xff, 0xd9,
  ]);
}
