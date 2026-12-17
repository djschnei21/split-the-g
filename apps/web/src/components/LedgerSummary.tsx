import { formatMinor, type RoomSnapshot } from "@split-the-g/shared";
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
  const when = new Date(room.expiresAt).toLocaleString();
  return (
    <section className="space-y-3 rounded-2xl border border-gold/40 p-4" aria-label="Settle up">
      <h2 className="text-xl font-semibold">Who owes whom</h2>
      <p className="text-sm">
        One night, in {settings.potUnitLabel}. The room expires {when}. Settle privately before then. This is a suggestion, not a payment.
      </p>
      {room.transfers.length === 0 ? <p>Nobody owes a transfer right now.</p> : null}
      <ul className="space-y-2">
        {room.transfers.map((transfer) => (
          <li key={`${transfer.fromPlayerId}-${transfer.toPlayerId}-${transfer.amountMinor}`}>
            {seatById(room, transfer.fromPlayerId)?.nickname ?? "Player"} owes {seatById(room, transfer.toPlayerId)?.nickname ?? "Player"} {money(transfer.amountMinor)}
          </li>
        ))}
      </ul>
      {room.balances.length > 0 ? (
        <ul className="space-y-1 text-sm" aria-label="Balances">
          {room.balances.map((balance) => (
            <li key={balance.playerId}>
              {seatById(room, balance.playerId)?.nickname ?? "Player"}: {money(balance.netMinor)}
            </li>
          ))}
        </ul>
      ) : null}
      {room.lastSettlement ? (
        <div>
          <h3 className="font-semibold">Latest round</h3>
          <ul className="space-y-1 text-sm">
            {room.lastSettlement.entries.map((entry, index) => (
              <li key={`${entry.playerId}-${entry.reason}-${index}`}>
                {seatById(room, entry.playerId)?.nickname ?? "Player"} · {REASONS[entry.reason] ?? entry.reason} · {money(entry.deltaMinor)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
