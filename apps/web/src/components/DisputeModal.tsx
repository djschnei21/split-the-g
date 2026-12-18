import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { computeSplitScore, formatScore, type RoomSnapshot } from "@split-the-g/shared";
import { nudgeCommand, stepLineY } from "../lib/nudge-geometry";
import { canProposeNudge, myAttempt, seatById } from "../lib/room-view";
import { REVIEW_WINDOW_MS } from "../lib/timings";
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
  const [editing, setEditing] = useState(false);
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
  const canAdjust = canProposeNudge(room, nowMs);
  if (!canAdjust && openProposals.length === 0) return null;
  const end = (room.round.reviewStartedAt ?? 0) + REVIEW_WINDOW_MS;
  return (
    <section className="panel stack" aria-label="Line adjustment">
      {openProposals.map((item) => {
        const proposal = item.proposal;
        if (!proposal) return null;
        const owner = seatById(room, item.playerId);
        return (
          <div key={item.id} className="stack inset">
            <p className="eyebrow">Table vote · {Math.max(0, Math.ceil((proposal.expiresAt - nowMs) / 1000))}s left</p>
            <h2>
              {owner?.nickname ?? "Player"} proposes {formatScore(proposal.proposedQ)}
            </h2>
            <p className="muted">
              Approvals {proposal.approvals} of {proposal.votesNeeded} · Rejections {proposal.rejections}
            </p>
            {proposal.myVote ? <p>You voted {proposal.myVote}.</p> : null}
            {proposal.canVote ? (
              <div className="actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void onVote(item.id, { proposalIndex: proposal.index, vote: "approve" })}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void onVote(item.id, { proposalIndex: proposal.index, vote: "reject" })}
                >
                  Reject
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
      {attempt && inputs && line !== null && canAdjust ? (
        <h2>
          <button type="button" className="adjust-toggle row" aria-expanded={editing} onClick={() => setEditing(!editing)}>
            Adjust the line
            <span className="muted">{Math.ceil((end - nowMs) / 1000)}s left</span>
            <ChevronDown />
          </button>
        </h2>
      ) : null}
      {editing && attempt && inputs && line !== null && canAdjust ? (
        <>
          <p className="muted">
            Gold is your target. Blue is the measured foam edge. Drag to propose a correction for a table vote.
          </p>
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
          {preview ? (
            <p className="row">
              Provisional score <strong className="score">{formatScore(preview.scoreQ)}</strong>
            </p>
          ) : null}
          {line !== (inputs.approvedY ?? inputs.detectedY) ? (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void onNudge(nudgeCommand(attempt.nudgeCount + 1, line))}
            >
              Propose adjustment
            </button>
          ) : null}
        </>
      ) : null}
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
      <div className="row inset">
        <div className="diagram" aria-hidden="true">
          <span className="target" style={{ top: `${review.targetY * 100}%` }} />
          <span className="measured" style={{ top: `${review.detectedY * 100}%` }} />
          <span className="proposed" style={{ top: `${proposedY * 100}%` }} />
        </div>
        <ul className="line-key space-y-3">
          <li className="target">Target {review.targetY.toFixed(3)}</li>
          <li className="measured">Measured {review.detectedY.toFixed(3)}</li>
          <li className="proposed">Proposed {proposedY.toFixed(3)}</li>
        </ul>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => onProposedY(stepLineY(proposedY, -1, review.gHeight, review.nudgeMinY, review.nudgeMaxY))}
        >
          Move line up
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => onProposedY(stepLineY(proposedY, 1, review.gHeight, review.nudgeMinY, review.nudgeMaxY))}
        >
          Move line down
        </button>
      </div>
    </div>
  );
}
