import type { RoomSnapshot } from "@split-the-g/shared";
import { ApiError, type GlassPlacement, type SnapOutcome } from "./api-client";

export async function followSnap(args: {
  post: () => Promise<SnapOutcome>;
  resync: () => Promise<RoomSnapshot>;
  isCommitted: (room: RoomSnapshot) => boolean;
  sleep?: (ms: number) => Promise<void>;
}): Promise<{
  room: RoomSnapshot | null;
  status: "committed" | "retake" | "error";
  placement: GlassPlacement | null;
  error?: ApiError;
}> {
  const outcome = await args.post();
  if (outcome.ok) return { room: outcome.room, status: "committed", placement: outcome.placement };
  if (!outcome.ambiguous) {
    if (outcome.error.code !== "IN_FLIGHT") return { room: null, status: "error", placement: null, error: outcome.error };
  }
  const sleep = args.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const tries = !outcome.ok && !outcome.ambiguous && outcome.error.code === "IN_FLIGHT" ? 4 : 1;
  let latest: RoomSnapshot | null = null;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) await sleep(1000);
    try {
      latest = await args.resync();
      if (args.isCommitted(latest)) return { room: latest, status: "committed", placement: null };
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 410 || !error.retryable)) {
        return { room: null, status: "error", placement: null, error };
      }
    }
  }
  if (latest && args.isCommitted(latest)) return { room: latest, status: "committed", placement: null };
  return { room: latest, status: "retake", placement: null };
}
