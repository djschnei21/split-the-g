import { formatMinor, type RoomSnapshot } from "@split-the-g/shared";
import { ChevronDown, ReceiptText } from "lucide-react";
import { seatById } from "../lib/room-view";

const REASONS: Record<string, string> = {
  pot_ante: "Ante",
  pot_win: "Pot",
  loser_round_pay: "Bought the round",
  loser_round_recv: "Round covered",
  side_bet_win: "Side bet won",
  side_bet_loss: "Side bet lost",
};

export function LedgerSummary({ room }: { room: RoomSnapshot }) {
  const { settings } = room;
  const money = (minor: number) => formatMinor(minor, settings.unitScale, settings.potUnitLabel);
  const when = new Date(room.expiresAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  const name = (id: string) => seatById(room, id)?.nickname ?? "Player";
  return (
    <section className="panel stack ledger" aria-label="Settle up">
      <h2>Who owes whom</h2>
      {room.transfers.length === 0 ? <p className="empty">All square. Nobody owes a transfer.</p> : null}
      <ul className="space-y-2">
        {room.transfers.map((transfer) => (
          <li className="row inset" key={`${transfer.fromPlayerId}-${transfer.toPlayerId}-${transfer.amountMinor}`}>
            <span>
              <strong>{name(transfer.fromPlayerId)}</strong> owes <strong>{name(transfer.toPlayerId)}</strong>
            </span>
            <strong className="amount">{money(transfer.amountMinor)}</strong>
          </li>
        ))}
      </ul>
      <p className="muted">
        Suggested totals for the night in {settings.potUnitLabel}. Settle privately before the room expires {when}.
      </p>
      {room.balances.length > 0 || room.lastSettlement ? (
        <details className="fold">
          <summary>
            <ReceiptText /> Round breakdown <ChevronDown />
          </summary>
          <div className="stack">
            {room.balances.length > 0 ? (
              <div>
                <h3 className="eyebrow">Night balances</h3>
                <ul className="space-y-2 mt-2" aria-label="Balances">
                  {room.balances.map((balance) => (
                    <li className="row" key={balance.playerId}>
                      <span>{name(balance.playerId)}</span>
                      <strong className="amount">{money(balance.netMinor)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {room.lastSettlement ? (
              <div>
                <h3 className="eyebrow">Latest round</h3>
                <ul className="space-y-2 mt-2">
                  {room.lastSettlement.entries.map((entry, index) => (
                    <li className="row" key={`${entry.playerId}-${entry.reason}-${index}`}>
                      <span>
                        {name(entry.playerId)} · {REASONS[entry.reason] ?? entry.reason}
                      </span>
                      <strong className="amount">{money(entry.deltaMinor)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </section>
  );
}
