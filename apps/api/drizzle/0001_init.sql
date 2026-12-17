CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  host_player_id TEXT,
  version INTEGER NOT NULL CHECK (version >= 1),
  status TEXT NOT NULL CHECK (status IN ('LOBBY', 'BEFORE_SNAP', 'DRINKING', 'REVIEW', 'SETTLED')),
  pot_unit_type TEXT NOT NULL CHECK (pot_unit_type IN ('points', 'currency', 'drinks', 'custom')),
  pot_unit_label TEXT NOT NULL CHECK (length(pot_unit_label) BETWEEN 1 AND 12),
  unit_scale INTEGER NOT NULL CHECK (unit_scale IN (1, 100)),
  payout_mode TEXT NOT NULL CHECK (payout_mode IN ('winner_takes_pot', 'loser_buys_round', 'side_bets')),
  default_ante_minor INTEGER NOT NULL,
  scoring_variant TEXT NOT NULL CHECK (scoring_variant IN ('g_crossbar', 'bottom_of_harp', 'top_of_guinness')),
  drink_window_sec INTEGER NOT NULL DEFAULT 180 CHECK (drink_window_sec BETWEEN 60 AND 600),
  simultaneous_reveal INTEGER NOT NULL DEFAULT 1 CHECK (simultaneous_reveal IN (0, 1)),
  current_round_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (
    (pot_unit_type = 'currency' AND unit_scale = 100 AND pot_unit_label IN ('$', '£', '€'))
    OR (pot_unit_type = 'points' AND unit_scale = 1 AND pot_unit_label = 'pts')
    OR (pot_unit_type = 'drinks' AND unit_scale = 1 AND pot_unit_label = 'pints')
    OR (pot_unit_type = 'custom' AND unit_scale = 1)
  ),
  CHECK (
    (payout_mode = 'side_bets' AND default_ante_minor = 0)
    OR (payout_mode <> 'side_bets' AND default_ante_minor BETWEEN 1 AND 1000000)
  )
);

CREATE INDEX rooms_expires_at_idx ON rooms (expires_at);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  avatar_emoji TEXT NOT NULL DEFAULT '🍺',
  nickname_key TEXT NOT NULL,
  session_token_hash TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  joined_at INTEGER NOT NULL,
  UNIQUE (room_id, nickname_key)
);

CREATE TABLE rounds (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  status TEXT NOT NULL CHECK (status IN ('BEFORE_SNAP', 'DRINKING', 'REVIEW', 'SETTLED', 'CANCELED')),
  payout_mode TEXT NOT NULL CHECK (payout_mode IN ('winner_takes_pot', 'loser_buys_round', 'side_bets')),
  scoring_variant TEXT NOT NULL CHECK (scoring_variant IN ('g_crossbar', 'bottom_of_harp', 'top_of_guinness')),
  ante_amount_minor INTEGER NOT NULL CHECK (ante_amount_minor BETWEEN 0 AND 1000000),
  drink_window_sec INTEGER NOT NULL CHECK (drink_window_sec BETWEEN 60 AND 600),
  simultaneous_reveal INTEGER NOT NULL CHECK (simultaneous_reveal IN (0, 1)),
  started_at INTEGER NOT NULL,
  drinking_started_at INTEGER,
  drink_deadline_at INTEGER,
  review_started_at INTEGER,
  settled_at INTEGER,
  UNIQUE (room_id, round_number)
);

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  before_verified INTEGER NOT NULL DEFAULT 0 CHECK (before_verified IN (0, 1)),
  before_verified_at INTEGER,
  is_guinness_00 INTEGER NOT NULL DEFAULT 0 CHECK (is_guinness_00 IN (0, 1)),
  wager_locked INTEGER NOT NULL DEFAULT 0 CHECK (wager_locked IN (0, 1)),
  wager_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK (wager_amount_minor BETWEEN 0 AND 1000000),
  wager_locked_at INTEGER,
  after_submitted INTEGER NOT NULL DEFAULT 0 CHECK (after_submitted IN (0, 1)),
  after_submitted_at INTEGER,
  score_q INTEGER CHECK (score_q IS NULL OR score_q BETWEEN 0 AND 10000),
  target_y REAL,
  g_height REAL,
  detected_y REAL,
  nudge_min_y REAL,
  nudge_max_y REAL,
  approved_y REAL,
  dispute_status TEXT NOT NULL DEFAULT 'none' CHECK (dispute_status IN ('none', 'pending', 'table_adjusted', 'rejected')),
  proposed_y REAL,
  proposal_expires_at INTEGER,
  proposal_host_id TEXT,
  nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count BETWEEN 0 AND 2),
  UNIQUE (round_id, player_id),
  CHECK (wager_locked = 0 OR before_verified = 1),
  CHECK (after_submitted = 0 OR (wager_locked = 1 AND score_q IS NOT NULL)),
  CHECK ((before_verified = 1) = (before_verified_at IS NOT NULL)),
  CHECK ((wager_locked = 1) = (wager_locked_at IS NOT NULL)),
  CHECK ((after_submitted = 1) = (after_submitted_at IS NOT NULL)),
  CHECK (
    (dispute_status = 'pending' AND proposed_y IS NOT NULL AND proposal_expires_at IS NOT NULL)
    OR (dispute_status <> 'pending' AND proposed_y IS NULL AND proposal_expires_at IS NULL AND proposal_host_id IS NULL)
  )
);

CREATE TABLE dispute_votes (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  voter_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  proposal_index INTEGER NOT NULL CHECK (proposal_index IN (1, 2)),
  vote TEXT NOT NULL CHECK (vote IN ('approve', 'reject')),
  created_at INTEGER NOT NULL,
  UNIQUE (attempt_id, voter_player_id, proposal_index)
);

CREATE TABLE side_bets (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  proposer_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  counterparty_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  bet_type TEXT NOT NULL CHECK (bet_type IN ('head_to_head', 'score_threshold')),
  target_player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
  threshold_q INTEGER,
  stake_amount_minor INTEGER NOT NULL CHECK (stake_amount_minor > 0 AND stake_amount_minor <= 1000000),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'declined', 'canceled', 'settled', 'voided')),
  winner_player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  CHECK (proposer_player_id <> counterparty_player_id),
  CHECK (
    (bet_type = 'head_to_head' AND target_player_id IS NULL AND threshold_q IS NULL)
    OR (bet_type = 'score_threshold' AND target_player_id IS NOT NULL AND threshold_q BETWEEN 0 AND 10000)
  ),
  CHECK (
    (status = 'settled' AND winner_player_id IS NOT NULL)
    OR (status <> 'settled' AND winner_player_id IS NULL)
  )
);

CREATE TABLE ledger_entries (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  round_id TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  delta_minor INTEGER NOT NULL,
  source_key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN (
    'pot_win', 'pot_ante', 'loser_round_pay', 'loser_round_recv', 'side_bet_win', 'side_bet_loss'
  )),
  adapter_type TEXT NOT NULL DEFAULT 'room_ledger',
  created_at INTEGER NOT NULL,
  UNIQUE (round_id, source_key, player_id, reason)
);

CREATE INDEX ledger_room_player_idx ON ledger_entries (room_id, player_id);

CREATE TABLE command_receipts (
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL,
  action_key TEXT NOT NULL,
  committed_version INTEGER NOT NULL,
  PRIMARY KEY (player_id, command_id)
);
