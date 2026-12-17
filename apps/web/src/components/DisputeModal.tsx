import { useState } from "react";
import { computeSplitScore, formatScore, type RoomSnapshot } from "@split-the-g/shared";
import { nudgeCommand, stepLineY } from "../lib/nudge-geometry";
import { canProposeNudge, myAttempt, seatById } from "../lib/room-view";
import { ProofOverlayCanvas } from "./ProofOverlayCanvas";

type Props = {
  room: RoomSnapshot;
  nowMs: number;
  frame: { canvas: HTMLCanvasElement; width: number; height: number } | null;
  busy: boolean;
  onNudge: (body: { proposalIndex: number; nudgedLineYNorm: number }) => Promise<void>;
  onVote: (attemptId: string, body: { proposalIndex: number; vote: "approve" | "reject" }) => Promise<void>;
};

export function DisputeModal({ room, nowMs, frame, busy, onNudge, onVote }: Props) {
  const attempt = myAttempt(room);
  const inputs = attempt?.ownReview ?? null;
  const [proposedY, setProposedY] = useState<number | null>(null);
  if (!room.round || room.round.status !== "REVIEW") return null;
  const line = proposedY ?? inputs?.approvedY ?? inputs?.detectedY ?? null;
  let preview: { signedDelta: number; scoreQ: number } | null = null;
  if (inputs && line !== null) {
    try {
      preview = computeSplitScore(inputs, line);
    } catch {
      preview = null;
    }
  }
  const openProposals = room.round.attempts.filter((item) => item.proposal);
  return (
    <section className="space-y-4" aria-label="Line adjustment">
      <h2 className="text-xl font-semibold">Adjust the line</h2>
      {attempt && inputs && line !== null && canProposeNudge(room, nowMs) ? (
        <div className="space-y-3">
          {frame && frame.canvas.width > 0 ? (
            <ProofOverlayCanvas
              source={frame.canvas}
              imageWidth={frame.width}
              imageHeight={frame.height}
              inputs={inputs}
              proposedY={line}
              onProposedY={setProposedY}
            />
          ) : (
            <LineDiagram inputs={inputs} proposedY={line} onProposedY={setProposedY} />
          )}
          {preview ? <p>Provisional score {formatScore(preview.scoreQ)}. The table has not accepted it.</p> : null}
          <button
            type="button"
            className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout disabled:opacity-50"
            disabled={busy || line === (inputs.approvedY ?? inputs.detectedY)}
            onClick={() => void onNudge(nudgeCommand(attempt.nudgeCount + 1, line))}
          >
            Propose adjustment
          </button>
        </div>
      ) : null}
      {openProposals.map((item) => {
        const proposal = item.proposal;
        if (!proposal) return null;
        const owner = seatById(room, item.playerId);
        return (
          <div key={item.id} className="space-y-2 rounded-xl border border-cream/20 p-3">
            <p>
              {owner?.nickname ?? "Player"} proposes {formatScore(proposal.proposedQ)}. Approvals {proposal.approvals} of {proposal.votesNeeded}. Rejections {proposal.rejections}.
            </p>
            {proposal.myVote ? <p>You voted {proposal.myVote}.</p> : null}
            {proposal.canVote ? (
              <div className="flex gap-2">
                <button type="button" className="min-h-11 rounded-full bg-gold px-4 font-semibold text-stout" disabled={busy} onClick={() => void onVote(item.id, { proposalIndex: proposal.index, vote: "approve" })}>
                  Approve
                </button>
                <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" disabled={busy} onClick={() => void onVote(item.id, { proposalIndex: proposal.index, vote: "reject" })}>
                  Reject
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function LineDiagram({
  inputs,
  proposedY,
  onProposedY,
}: {
  inputs: NonNullable<ReturnType<typeof myAttempt>>["ownReview"] & object;
  proposedY: number;
  onProposedY: (y: number) => void;
}) {
  const review = inputs;
  if (!review) return null;
  return (
    <div className="space-y-3">
      <p>Photo unavailable — compare the pint at the table.</p>
      <div className="relative mx-auto h-64 w-16 rounded-full border border-cream/40" aria-hidden="true">
        <Mark y={review.targetY} label="Target" />
        <Mark y={review.detectedY} label="Measured" />
        <Mark y={proposedY} label="Proposed" />
      </div>
      <ul className="text-sm">
        <li>Target {review.targetY.toFixed(3)}</li>
        <li>Measured {review.detectedY.toFixed(3)}</li>
        <li>Proposed {proposedY.toFixed(3)}</li>
      </ul>
      <div className="flex gap-2">
        <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" onClick={() => onProposedY(stepLineY(proposedY, -1, review.gHeight, review.nudgeMinY, review.nudgeMaxY))}>
          Move line up
        </button>
        <button type="button" className="min-h-11 rounded-full border border-cream/40 px-4" onClick={() => onProposedY(stepLineY(proposedY, 1, review.gHeight, review.nudgeMinY, review.nudgeMaxY))}>
          Move line down
        </button>
      </div>
    </div>
  );
}

function Mark({ y, label }: { y: number; label: string }) {
  return <span className="absolute left-0 text-xs" style={{ top: `${Math.min(100, Math.max(0, y * 100))}%` }}>{label}</span>;
}
