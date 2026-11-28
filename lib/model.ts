// Token Radar: implied value for protocols that record no token yet.
//
// The model is calibrated on the snapshot itself, not on any list of names.
// Protocols that DO record a token (a market cap in the snapshot) are the
// calibration set: for each of them the market already priced a token
// against the protocol's TVL, so the ratio mcap / TVL is an observed
// multiple. The model takes the median multiple per category, falls back to
// the global median where a category has fewer than three tokened peers,
// and then adjusts the result with three bounded factors that all come from
// the protocol's own snapshot fields:
//
//   implied = TVL x multiple(category) x momentum(7d change)
//             x maturity(listed_at) x reach(chains)
//
//   momentum  = clamp(1 + 0.5 * change_7d / 100, 0.7, 1.4)   (1.0 if unreported)
//   maturity  = 0.85 + 0.30 * min(age_days, 1095) / 1095      (1.0 if listed_at unknown)
//   reach     = 1 + 0.02 * min(chains - 1, 5)                 (1.00 - 1.10)
//
// Every factor is bounded and every number the dashboard shows for a
// protocol is the number this file computed for it. No protocol name is
// ever special-cased: the same code scores every row.

/** One protocol exactly as the sealed snapshot carries it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One row of the calibration table the dashboard prints. */
export interface CalibrationRow {
  category: string;
  peers: number;
  median: number;
  q1: number;
  q3: number;
  used: 'category' | 'global';
}

/** The calibration: the global multiple and one row per tokened category. */
export interface Calibration {
  global_median: number;
  global_q1: number;
  global_q3: number;
  tokened_count: number;
  min_peers: number;
  rows: CalibrationRow[];
}

/** The factor breakdown one protocol was scored with. */
export interface ScoreBreakdown {
  multiple: number;
  multiple_source: 'category' | 'global';
  peers: number;
  momentum: number;
  maturity: number;
  reach: number;
  age_days: number | null;
  base_value: number;
}

/** One ranked row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  token_status: 'pre-token';
  implied_value_usd: number;
  model: ScoreBreakdown;
  confidence: 'High' | 'Medium' | 'Low';
  farm_steps: string[];
}

/** A tokened protocol, shown as the market's own value, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  mcap_tvl: number;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  calibration: Calibration;
  rows: BoardRow[];
  live: LiveRow[];
}

export const MODEL_VERSION = 'radar-calibrated-1';

/** A category multiple is trusted only with this many tokened peers. */
export const MIN_PEERS = 3;

/** How many extra pre-token protocols the board carries beyond the watchlist. */
export const EXTRA_ROWS = 160;

/** How many tokened protocols the calibration view carries, by market cap. */
export const LIVE_ROWS = 24;

/** Categories the watchlist rule itself leaves out: wrapped, staked, bridged
 *  products of a token that already trades, and exchanges. The board applies
 *  the same rule to the rows it adds below the floor, so no row is a pool of
 *  a protocol whose token already trades. */
const EXCLUDED_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** A name ending in a release marker is a pool of another protocol. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking marks a product, not a protocol. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Names beginning with an exchange's name are that exchange's product. */
const EXCHANGE_PREFIX =
  /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

const DAY_MS = 86_400_000;

/** The median of a sorted list of numbers. */
function medianOf(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whole days from `listedAt` to the snapshot date; null when unknown. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the snapshot records any token for this protocol. */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** Whether the board may rank this protocol: it records no token, and it is
 *  not an exchange, a versioned pool, or a wrapped/staked/bridged product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (hasToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/**
 * Calibrate on the snapshot's tokened protocols: the mcap/TVL ratio of
 * every protocol that records a token with a market cap above zero (a
 * zero market cap means no market value was recorded, not a value of
 * zero), grouped by category. A category's
 * median is used only when at least MIN_PEERS tokened protocols sit in it;
 * the global median is the fallback everywhere else.
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const tokened = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of tokened) {
    const ratio = p.mcap_usd! / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? '(no category)';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  all.sort((a, b) => a - b);
  const rows: CalibrationRow[] = [];
  for (const [category, ratios] of [...byCategory.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : 1,
  )) {
    const sorted = [...ratios].sort((a, b) => a - b);
    rows.push({
      category,
      peers: sorted.length,
      median: medianOf(sorted),
      q1: sorted[Math.floor(sorted.length / 4)]!,
      q3: sorted[Math.floor((3 * sorted.length) / 4)]!,
      used: sorted.length >= MIN_PEERS ? 'category' : 'global',
    });
  }
  return {
    global_median: medianOf(all),
    global_q1: all[Math.floor(all.length / 4)]!,
    global_q3: all[Math.floor((3 * all.length) / 4)]!,
    tokened_count: tokened.length,
    min_peers: MIN_PEERS,
    rows,
  };
}

/** The multiple one protocol is scored with, and where it came from. */
function multipleFor(
  p: SnapshotProtocol,
  cal: Calibration,
): { multiple: number; source: 'category' | 'global'; peers: number } {
  const key = p.category ?? '(no category)';
  const row = cal.rows.find((r) => r.category === key);
  if (row !== undefined && row.used === 'category') {
    return { multiple: row.median, source: 'category', peers: row.peers };
  }
  return {
    multiple: cal.global_median,
    source: 'global',
    peers: row !== undefined ? row.peers : 0,
  };
}

/** Momentum from the 7-day TVL change, bounded to 0.7 - 1.4. */
export function momentumFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  const f = 1 + 0.5 * (change7d / 100);
  return Math.min(1.4, Math.max(0.7, f));
}

/** Maturity from the tokenless track record, bounded to 0.85 - 1.15. */
export function maturityFactor(age: number | null): number {
  if (age === null) return 1;
  return 0.85 + 0.3 * (Math.min(Math.max(age, 0), 1095) / 1095);
}

/** Reach from the number of chains, bounded to 1.00 - 1.10. */
export function reachFactor(chainCount: number): number {
  return 1 + 0.02 * Math.min(Math.max(chainCount - 1, 0), 5);
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Score one protocol: the implied value and every factor behind it. */
export function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  cal: Calibration,
): { implied: number; breakdown: ScoreBreakdown } {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { multiple, source, peers } = multipleFor(p, cal);
  const momentum = momentumFactor(p.change_7d);
  const maturity = maturityFactor(age);
  const reach = reachFactor(p.chains.length);
  const base = p.tvl_usd * multiple;
  const implied = Math.max(
    1,
    Math.round(base * momentum * maturity * reach),
  );
  return {
    implied,
    breakdown: {
      multiple: round4(multiple),
      multiple_source: source,
      peers,
      momentum: round4(momentum),
      maturity: round4(maturity),
      reach: round4(reach),
      age_days: age,
      base_value: Math.round(base),
    },
  };
}

/** How much to trust one row's implied value, from what the snapshot says. */
function confidenceFor(
  source: 'category' | 'global',
  peers: number,
  change7d: number | null,
  age: number | null,
): 'High' | 'Medium' | 'Low' {
  if (source === 'category' && peers >= 8 && change7d !== null && age !== null)
    return 'High';
  if (source === 'global' && (change7d === null || age === null)) return 'Low';
  return 'Medium';
}

/** The protocols the board ranks: every watchlist slug, then the largest
 *  rankable protocols below the floor, up to EXTRA_ROWS more. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const cal = calibrate(snapshot);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const extras = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort(
      (a, b) =>
        b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
    )
    .slice(0, EXTRA_ROWS);
  for (const p of extras) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, breakdown } = scoreProtocol(p, snapshot, cal);
    return { p, implied, breakdown };
  });
  scored.sort(
    (a, b) =>
      b.implied - a.implied ||
      (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.breakdown.age_days,
    watchlist: snapshot.watchlist.includes(s.p.slug),
    token_status: 'pre-token' as const,
    implied_value_usd: s.implied,
    model: s.breakdown,
    confidence: confidenceFor(
      s.breakdown.multiple_source,
      s.breakdown.peers,
      s.p.change_7d,
      s.breakdown.age_days,
    ),
    farm_steps: farmSteps(s.p, s.breakdown.age_days),
  }));
}

/** The tokened protocols, by market cap: the calibration set the board
 *  was priced from, shown at their market values, never ranked. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => hasToken(p) && p.mcap_usd !== null && p.category !== 'CEX')
    .sort(
      (a, b) =>
        (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd,
    )
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      mcap_tvl: round4(p.mcap_usd! / p.tvl_usd),
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): {
  board: BoardRow[];
  radar: RadarData;
} {
  const board = buildBoard(snapshot);
  const cal = calibrate(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    calibration: cal,
    rows: board,
    live: liveRows(snapshot),
  };
  return { board, radar };
}

// ---------------------------------------------------------------- farm plans

/** Capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** Gas for one transaction on the protocol's first chain. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $12 of gas';
  if (chain === 'Solana') return 'under $1 of gas';
  const l2 = new Set([
    'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Unichain', 'Ink', 'Scroll',
    'Blast', 'Linea', 'Mode', 'zkSync Era', 'Mantle', 'Berachain', 'Sonic',
    'Katana', 'Stable', 'Plasma', 'Hyperliquid L1', 'BOB', 'Corn', 'Arc',
    'Tempo', 'Monad', 'Morph', 'Fluent', 'Citrea', 'Mezo', 'Flare',
  ]);
  if (l2.has(chain)) return 'about $2 of gas';
  return 'about $4 of gas';
}

/** How long to hold, from the protocol's age: younger protocols get a
 *  longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 30;
}

/** A stable pick among variants, from the slug alone. */
function pick(slug: string, n: number): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h % n;
}

const FIRST_CHAIN = (p: SnapshotProtocol): string =>
  p.chains.length > 0 ? p.chains[0]! : 'its main chain';

/** One step as a single string: the action, its cost and its time. */
function step(action: string, cost: string, time: string): string {
  let s = `${action} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  return s;
}

interface Playbook {
  open: (name: string, chain: string, capital: number) => string;
  weekly: (name: string, chain: string) => string;
}

/**
 * What farming means depends on what the protocol does. Each category gets
 * its own opening move and weekly action, written from the category's own
 * product: supplying, pooling, minting, curating, voting. The fallback is a
 * plain deposit for categories with no playbook of their own.
 */
function playbookFor(p: SnapshotProtocol): Playbook {
  const c = (p.category ?? '').toLowerCase();
  const has = (...words: string[]): boolean =>
    words.some((w) => c.includes(w));
  if (has('lend', 'cdp', 'collateral'))
    return {
      open: (n, ch, cap) =>
        `Supply $${cap} of USDC to ${n}'s lending market on ${ch} so the position earns interest and counts as active collateral.`,
      weekly: (n) =>
        `Borrow a small amount against the supply on ${n}, repay it the same week, and leave the supply in place.`,
    };
  if (has('dex'))
    return {
      open: (n, ch, cap) =>
        `Add $${cap} of liquidity to ${n}'s busiest pool on ${ch}, in the pair the pool already holds, and keep the LP tokens.`,
      weekly: (n, ch) =>
        `Route one swap a week through ${n} on ${ch} and collect the pool fees the position earns.`,
    };
  if (has('risk curator'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} into a ${n} curator vault on ${ch} and hold the vault shares while the curator allocates them.`,
      weekly: (n) =>
        `Check which markets ${n} moved the vault into this week and add a small top-up when a new market opens.`,
    };
  if (has('capital allocator'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} into a ${n} vault on ${ch} and hold the vault shares for the season.`,
      weekly: (n) =>
        `Review ${n}'s vault allocation once a week and move a small amount when a new strategy appears.`,
    };
  if (has('rwa'))
    return {
      open: (n, ch, cap) =>
        `Mint $${cap} of ${n}'s tokenised real-world asset on ${ch} and hold it in the farming wallet.`,
      weekly: (n) =>
        `Claim the yield ${n} pays out each week and restake it into the same asset.`,
    };
  if (has('basis'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} into ${n}'s basis strategy on ${ch}, which holds spot and shorts the future to capture the spread.`,
      weekly: (n) =>
        `Check ${n}'s funding rate once a week and add a small deposit when the spread widens.`,
    };
  if (has('derivative', 'perpetual', 'option'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} of USDC as margin on ${n} on ${ch} and open one small hedged position.`,
      weekly: (n) =>
        `Place one small trade a week on ${n} and close it the same day, keeping the margin deposited.`,
    };
  if (has('yield aggregator', 'yield', 'leveraged farm', 'farm'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} into ${n}'s highest-TVL vault on ${ch} and let it auto-compound.`,
      weekly: (n) =>
        `Harvest the vault rewards on ${n} once a week and compound them back into the vault.`,
    };
  if (has('restak', 'staking pool'))
    return {
      open: (n, ch, cap) =>
        `Stake $${cap} of the chain's staking asset through ${n} on ${ch} and keep the receipt token.`,
      weekly: (n) =>
        `Restake the staking rewards ${n} pays out each week instead of withdrawing them.`,
    };
  if (has('prediction'))
    return {
      open: (n, ch, cap) =>
        `Fund $${cap} on ${n} on ${ch} and take one position in a market that settles this month.`,
      weekly: (n) =>
        `Place one new market position a week on ${n} and let the settled ones pay out.`,
    };
  if (has('payment'))
    return {
      open: (n, ch, cap) =>
        `Move $${cap} through ${n} on ${ch} and hold the balance in its app for the season.`,
      weekly: (n) =>
        `Send one payment a week through ${n} so the account shows steady use.`,
    };
  if (has('insurance'))
    return {
      open: (n, ch, cap) =>
        `Buy $${cap} of cover from ${n} on ${ch} for a protocol you already use, and keep the policy active.`,
      weekly: (n) =>
        `Check ${n}'s open cover pools once a week and renew the policy before it lapses.`,
    };
  if (has('governance'))
    return {
      open: (n, ch, cap) =>
        `Lock $${cap} of the governance asset through ${n} on ${ch} so the wallet can vote.`,
      weekly: (n) =>
        `Vote on one live proposal a week through ${n} and keep the lock in place.`,
    };
  if (has('stablecoin', 'dual-token'))
    return {
      open: (n, ch, cap) =>
        `Mint $${cap} of the stable asset through ${n} on ${ch} and hold it in the farming wallet.`,
      weekly: (n) =>
        `Use the minted stable asset for one swap or deposit a week through ${n}.`,
    };
  if (has('liquidity manager'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} into a ${n} managed liquidity position on ${ch} and let it rebalance.`,
      weekly: (n) =>
        `Check the position's range on ${n} once a week and add a small top-up after a rebalance.`,
    };
  if (has('launchpad'))
    return {
      open: (n, ch, cap) =>
        `Stake $${cap} through ${n} on ${ch} to qualify for its launches and hold the stake.`,
      weekly: (n) =>
        `Join one launch a week on ${n} with a small allocation and keep the stake untouched.`,
    };
  if (has('index'))
    return {
      open: (n, ch, cap) =>
        `Buy $${cap} of ${n}'s index token on ${ch} and hold it in the farming wallet.`,
      weekly: (n) =>
        `Rebalance into ${n}'s index once a week with a small buy and hold the position.`,
    };
  if (has('chain'))
    return {
      open: (n, ch, cap) =>
        `Bridge $${cap} of USDC to ${n} on ${ch} and use it in one of the chain's own apps.`,
      weekly: (n) =>
        `Make one transaction a week on ${n}, such as a swap or a deposit in a native app.`,
    };
  if (has('privacy'))
    return {
      open: (n, ch, cap) =>
        `Deposit $${cap} through ${n}'s private pool on ${ch} and keep the shielded balance.`,
      weekly: (n) =>
        `Make one shielded transfer a week through ${n} so the wallet stays active.`,
    };
  if (has('nft'))
    return {
      open: (n, ch, cap) =>
        `List one item for sale on ${n} on ${ch} with $${cap} of inventory behind it.`,
      weekly: (n) =>
        `Make one trade a week on ${n} and keep at least one listing live.`,
    };
  return {
    open: (n, ch, cap) =>
      `Deposit $${cap} of USDC into ${n} on ${ch} and keep the position open for the season.`,
    weekly: (n) =>
      `Make one qualifying action a week on ${n}, such as a deposit, a swap or a vote.`,
  };
}

/**
 * A protocol's farm plan: five steps, each naming the protocol's own
 * product and chain, with a cost and a time. The plan is derived from the
 * protocol's record (category, chains, TVL, age), never from a list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = FIRST_CHAIN(p);
  const second = p.chains.length > 1 ? p.chains[1]! : null;
  const capital = capitalFor(p);
  const gas = gasFor(chain);
  const hold = holdDaysFor(age);
  const book = playbookFor(p);
  const v = pick(p.slug, 3);
  const wallet = [
    `Set up a fresh wallet that holds only the funds you plan to farm on ${p.name}, and keep its seed phrase offline.`,
    `Use a dedicated wallet for ${p.name} on ${chain}, funded with only the capital for this plan, and store its seed phrase offline.`,
    `Create a separate wallet for farming ${p.name}, move only this plan's funds into it, and back up the seed phrase offline.`,
  ][v]!;
  const extraChain =
    second !== null
      ? ` Repeat the same position on ${second} with a smaller amount when the protocol supports it, to show activity on a second chain.`
      : ` Keep the whole position on ${chain} and do not split it across wallets.`;
  const claim = [
    `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes, never from a link in a message.`,
    `When the season ends, check ${p.name}'s own rewards page for a claim, use only the link it publishes, and ignore claim links sent to you.`,
    `At claim time, open ${p.name}'s own site directly, find its rewards page, and claim only there.`,
  ][v]!;
  const holdText = [
    `Hold the ${p.name} position on ${chain} for at least ${hold} days so the activity is counted in more than one snapshot${age !== null && age < 180 ? ', and longer if the protocol is still young' : ''}.`,
    `Keep the ${p.name} position on ${chain} open for at least ${hold} days, checking it weekly, so the activity spans more than one snapshot.`,
    `Leave the ${p.name} deposit on ${chain} untouched for at least ${hold} days so the position is seen in several snapshots.`,
  ][v]!;
  return [
    step(wallet, 'nothing to set up, and under $3 of gas for the first transaction', '5 minutes'),
    step(book.open(p.name, chain, capital), `$${capital} of capital and ${gas}`, '15 minutes to set up'),
    step(
      `${book.weekly(p.name, chain)}${extraChain}`,
      'about $2 of gas a week',
      '10 minutes a week',
    ),
    step(
      holdText,
      `the $${capital} stays in the position`,
      `${hold} days`,
    ),
    step(
      `${claim} Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      'no fee to check, and never pay to claim',
      '10 minutes',
    ),
  ];
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new Error('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of))
    throw new Error('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new Error('snapshot.json has no source');
  if (
    typeof o.floor_usd !== 'number' ||
    !Number.isSafeInteger(o.floor_usd) ||
    o.floor_usd <= 0
  )
    throw new Error('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new Error('snapshot.json has no protocols array');
  if (
    !Array.isArray(o.watchlist) ||
    o.watchlist.some((s) => typeof s !== 'string')
  )
    throw new Error('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((value, i) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new Error(`snapshot.json's protocol ${i} is not an object`);
    const p = value as Record<string, unknown>;
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    )
      throw new Error(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains)
        ? p.chains.filter((c): c is string => typeof c === 'string')
        : [],
      tvl_usd: p.tvl_usd,
      change_7d:
        typeof p.change_7d === 'number' && Number.isFinite(p.change_7d)
          ? p.change_7d
          : null,
      mcap_usd:
        typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd)
          ? p.mcap_usd
          : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0)
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++)
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++)
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd)
      return `row ${i + 1} outranks row ${i} on implied value`;
  if (
    board.length >= 2 &&
    board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd
  )
    return `all ${board.length} rows share the same implied value`;
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12)
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps)
      if (s.trim().length < 20 || s.trim().length > 600)
        return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0)
      return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
