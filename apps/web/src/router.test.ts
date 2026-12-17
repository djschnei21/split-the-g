import { describe, expect, it } from "vitest";
import { matchPath, navigate } from "./router";

describe("router", () => {
  it("matches only the three routes and normalizes codes", () => {
    expect(matchPath("/")).toEqual({ name: "home" });
    expect(matchPath("/join/ab2c")).toEqual({ name: "join", code: "AB2C" });
    expect(matchPath("/room/2345")).toEqual({ name: "room", code: "2345" });
    expect(matchPath("/join/ab1c").name).toBe("unknown");
    expect(matchPath("/api/rooms").name).toBe("unknown");
    expect(matchPath("/join/2345/extra").name).toBe("unknown");
  });

  it("changes history without putting a secret in the url", () => {
    navigate("/room/2345");
    expect(window.location.pathname).toBe("/room/2345");
    expect(window.location.search).toBe("");
    expect(window.location.href).not.toContain("token");
  });
});
