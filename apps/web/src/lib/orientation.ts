export type TiltView =
  | { visible: false; reason: "landscape" | "denied" | "missing" | "stale" }
  | { visible: true; level: "green" | "amber"; beta: number };

type OrientationCtor = {
  requestPermission?: () => Promise<"granted" | "denied">;
};

export function orientationMode(scope: { DeviceOrientationEvent?: OrientationCtor }): "unsupported" | "needs-gesture" | "listen" {
  if (!scope.DeviceOrientationEvent) return "unsupported";
  if (typeof scope.DeviceOrientationEvent.requestPermission === "function") return "needs-gesture";
  return "listen";
}

/** Call directly from a tap. The permission method must run before any await. */
export function requestOrientationPermission(scope: { DeviceOrientationEvent?: OrientationCtor }): Promise<"granted" | "denied" | "unsupported"> {
  const ctor = scope.DeviceOrientationEvent;
  if (!ctor) return Promise.resolve("unsupported");
  if (typeof ctor.requestPermission !== "function") return Promise.resolve("granted");
  return ctor.requestPermission();
}

export function classifyTilt(beta: number | null, portrait: boolean, fresh: boolean): TiltView {
  if (!portrait) return { visible: false, reason: "landscape" };
  if (!fresh) return { visible: false, reason: "stale" };
  if (beta === null || !Number.isFinite(beta)) return { visible: false, reason: "missing" };
  const level = beta >= 72 && beta <= 108 ? "green" : "amber";
  return { visible: true, level, beta };
}

export function isUprightPortrait(width: number, height: number): boolean {
  return height >= width;
}

export type TiltWatchDeps = {
  addEventListener?: (type: string, listener: (event: DeviceOrientationEvent) => void) => void;
  removeEventListener?: (type: string, listener: (event: DeviceOrientationEvent) => void) => void;
  width?: () => number;
  height?: () => number;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => number;
  clearSchedule?: (id: number) => void;
};

export function startTiltWatch(onChange: (view: TiltView) => void, deps: TiltWatchDeps = {}): () => void {
  const add = deps.addEventListener ?? ((type, listener) => window.addEventListener(type, listener as EventListener));
  const remove = deps.removeEventListener ?? ((type, listener) => window.removeEventListener(type, listener as EventListener));
  const width = deps.width ?? (() => window.innerWidth);
  const height = deps.height ?? (() => window.innerHeight);
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.schedule ?? ((fn, ms) => window.setTimeout(fn, ms));
  const clearSchedule = deps.clearSchedule ?? ((id) => window.clearTimeout(id));
  let lastBeta: number | null = null;
  let lastEventAt = 0;
  let stopped = false;

  const publish = () => {
    if (stopped) return;
    const fresh = lastEventAt > 0 && now() - lastEventAt <= 2000;
    onChange(classifyTilt(lastBeta, isUprightPortrait(width(), height()), fresh));
  };

  const onOrientation = (event: DeviceOrientationEvent) => {
    const beta = event.beta;
    if (typeof beta === "number" && Number.isFinite(beta)) {
      lastBeta = beta;
      lastEventAt = now();
    }
    publish();
  };
  const onResize = () => publish();
  add("deviceorientation", onOrientation);
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
  publish();
  const timer = schedule(() => {
    const tick = () => {
      publish();
      if (!stopped) schedule(tick, 500);
    };
    tick();
  }, 500);

  return () => {
    if (stopped) return;
    stopped = true;
    clearSchedule(timer);
    remove("deviceorientation", onOrientation);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("orientationchange", onResize);
  };
}
