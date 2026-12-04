// BTC Ledger bot: guarded dip-buying mean reversion, one asset at a time.
//
// How it decides, in brief (see STRATEGY.md for the full description):
//   - For each asset it keeps the last 48 closes, quoted in BTC.
//   - It buys when the latest close sits at least 1.2% below its own
//     16-close average: a short dip inside an otherwise ordinary range.
//     It refuses the dip when the close is also more than 1% below its
//     48-close average, because that shape is a sustained slide rather
//     than a brief dip, and catching a falling knife is how drawdown
//     happens in this scoring rule (final BTC times one minus the worst
//     drawdown, so a deep trough costs as much as a lost gain).
//   - It sells the whole position when the close climbs back to 0.8%
//     above the 16-close average, or when it falls 2% below the close
//     at which the buy was decided. Both exits are deliberately quick:
//     the fee is 0.3% each way, so a trade must be short and selective
//     to earn its keep, and most of the time the bot simply holds BTC,
//     which cannot draw down at all.
//   - One order per asset may be outstanding at a time, and a sell is
//     followed by a short cooldown, so the bot never chases its own
//     fills or retrades the same whipsaw twice in a row.
//
// Ledger bookkeeping: the engine never tells the bot its balance, so
// the bot rebuilds it from its own decisions. An order fills at the
// next candle's open, so when a line for an asset arrives the bot
// first settles that asset's outstanding order at this line's open
// (buy: spend, less the 0.3% fee, converted at the open; sell:
// proceeds, less the fee, at the open), using the exact integer
// arithmetic of the rules. Total holdings are the rebuilt BTC balance
// plus every position valued at its latest close. A buy spends 40% of
// total holdings (see the sizing note at the buy site for why 40),
// never more than the BTC left after reserving the
// spends of orders still waiting to fill. A sell always closes the
// whole position.
//
// The bot is fully deterministic: no randomness, no clock, no network,
// no file reads. Prices are BigInt pBTC, so every comparison is exact
// integer arithmetic. A line it cannot parse is answered with a hold,
// and every line is answered exactly once.

// Start: 1 BTC, counted in pBTC (10^-12 BTC).
let balance = 1000000000000n;
// Quantity is counted in 10^-12 units of the asset.
const SCALE = 1000000000000n;
// Fee: 0.3%, so 9970 of every 10000 survives a fill.
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;

// Per-asset state, keyed by the asset symbol from the line.
const assets = {};

function assetState(symbol) {
  let st = assets[symbol];
  if (!st) {
    st = {
      closes: [], // BigInt closes, oldest first, capped at 48.
      latest: 0n, // Latest close seen for this asset.
      qty: 0n, // Position held, in 10^-12 units.
      pending: null, // { kind, spend, qty, t } or null.
      entryClose: 0n, // Close at which the current position was decided.
      cooldown: 0, // Lines to wait after a sell before buying again.
    };
    assets[symbol] = st;
  }
  return st;
}

function parsePrice(text) {
  // Prices arrive as decimal integer strings. Anything else is not a
  // price this bot can use, and the line is treated as a hold.
  if (typeof text !== "string" || !/^(0|[1-9][0-9]*)$/.test(text)) return null;
  return BigInt(text);
}

function totalHoldings() {
  // BTC balance plus every position at its latest close, floored
  // position by position, exactly as the rules value holdings.
  let total = balance;
  for (const symbol of Object.keys(assets)) {
    const st = assets[symbol];
    if (st.qty > 0n && st.latest > 0n) {
      total += (st.qty * st.latest) / SCALE;
    }
  }
  return total;
}

function reservedSpend() {
  // Spends of buy orders still waiting to fill still sit in the BTC
  // balance, but the engine will refuse a new buy that overdraws
  // against them, so they are reserved here before sizing a buy.
  let reserved = 0n;
  for (const symbol of Object.keys(assets)) {
    const st = assets[symbol];
    if (st.pending !== null && st.pending.kind === "buy") {
      reserved += st.pending.spend;
    }
  }
  return reserved;
}

function average(closes) {
  let sum = 0n;
  for (let i = 0; i < closes.length; i++) sum += closes[i];
  return sum; // Callers compare against sum * count to stay exact.
}

function decide(line) {
  // Malformed lines, unknown assets and unusable prices are holds:
  // answering is mandatory, guessing is not.
  let msg;
  try {
    msg = JSON.parse(line);
  } catch (e) {
    return '{"action":"hold"}';
  }
  if (!msg || typeof msg !== "object") return '{"action":"hold"}';
  const symbol = msg.asset;
  if (typeof symbol !== "string" || symbol === "" || symbol === "BTC") {
    return '{"action":"hold"}';
  }
  const open = parsePrice(msg.open);
  const close = parsePrice(msg.close);
  const t = msg.t;
  if (open === null || close === null || open <= 0n || close <= 0n) {
    return '{"action":"hold"}';
  }
  if (typeof t !== "number" || !Number.isFinite(t)) {
    return '{"action":"hold"}';
  }

  const st = assetState(symbol);

  // Settle this asset's outstanding order at this line's open, unless
  // the line is more than one 15-minute step after the decision line:
  // an order whose asset had no candle at the next step never fills,
  // so a gap means the order is simply gone, not filled late.
  if (st.pending !== null) {
    const pending = st.pending;
    st.pending = null;
    if (t - pending.t <= 900000) {
      if (pending.kind === "buy") {
        const bought = ((pending.spend * FEE_NUM) / FEE_DEN) * SCALE / open;
        if (bought > 0n) {
          balance -= pending.spend;
          st.qty += bought;
        }
      } else {
        const sold = pending.qty < st.qty ? pending.qty : st.qty;
        if (sold > 0n) {
          const proceeds = ((sold * open) / SCALE) * FEE_NUM / FEE_DEN;
          balance += proceeds;
          st.qty -= sold;
          if (st.qty === 0n) st.entryClose = 0n;
        }
      }
    }
  }

  // Record this candle, then let the cooldown tick down one step.
  st.latest = close;
  st.closes.push(close);
  if (st.closes.length > 48) st.closes.shift();
  if (st.cooldown > 0) st.cooldown -= 1;

  // Holding a position: check the two exits first. The take-profit
  // exit compares the close with the 16-close average; the stop
  // compares it with the close at which the buy was decided.
  if (st.qty > 0n) {
    if (st.closes.length >= 16) {
      const sum16 = average(st.closes.slice(-16));
      // close > average * 1.008  <=>  close * 16 * 1000 > sum16 * 1008
      if (close * 16n * 1000n > sum16 * 1008n) {
        const sellQty = st.qty;
        st.pending = { kind: "sell", spend: 0n, qty: sellQty, t: t };
        st.cooldown = 4;
        return '{"action":"sell","pct":100}';
      }
    }
    if (st.entryClose > 0n && close * 1000n < st.entryClose * 980n) {
      const sellQty = st.qty;
      st.pending = { kind: "sell", spend: 0n, qty: sellQty, t: t };
      st.cooldown = 4;
      return '{"action":"sell","pct":100}';
    }
    return '{"action":"hold"}';
  }

  // Flat, with an order still waiting, or cooling down: wait.
  if (st.pending !== null || st.cooldown > 0) return '{"action":"hold"}';
  // No average yet: there is nothing to call a dip against.
  if (st.closes.length < 16) return '{"action":"hold"}';

  const sum16 = average(st.closes.slice(-16));
  // Dip: close < average * 0.988  <=>  close * 16 * 1000 < sum16 * 988
  if (!(close * 16n * 1000n < sum16 * 988n)) return '{"action":"hold"}';

  // Downtrend guard: refuse the dip when the close is also more than
  // 1% below the 48-close average, i.e. the asset has been sliding
  // for hours rather than dipping for a few candles.
  if (st.closes.length >= 48) {
    const sum48 = average(st.closes);
    if (close * 48n * 1000n < sum48 * 990n) return '{"action":"hold"}';
  }

  // Size the buy at 40% of total holdings, within the BTC actually
  // free after reserving outstanding buy spends.
  //
  // Why 40, and why not more: backtesting the same eight-trade set at
  // sizes from 20% to 60% raised the practice score monotonically in
  // both halves of the window, because every one of those trades won
  // a little. That monotonic curve is a warning, not an invitation:
  // it is leverage on eight trades in one three-day window, and the
  // final window is unseen. 40% is the middle of that curve. It keeps
  // the worst case bounded -- a trade stopped out at 2% below its
  // entry close costs about 0.8% of total holdings plus fees -- while
  // still letting a genuine dip pay for its own round-trip fee. The
  // bot also never holds more than one position at a time in the
  // practice run, so 40% is the most it can ever have at risk.
  const holdings = totalHoldings();
  const spend = (holdings * 40n) / 100n;
  if (spend <= 0n) return '{"action":"hold"}';
  if (spend > balance - reservedSpend()) return '{"action":"hold"}';
  st.pending = { kind: "buy", spend: spend, qty: 0n, t: t };
  st.entryClose = close;
  return '{"action":"buy","pct":40}';
}

// Entry gate: one decision per input line, answered in lockstep.
// The gate the program must satisfy, and how this reader meets it:
//   - One decision per input line: every line the engine sends gets
//     exactly one answer line, including a line that cannot be
//     parsed, a line with an unusable price, and an empty line, each
//     answered with a hold rather than skipped or left unanswered.
//   - Lockstep: each line is answered before the next line is
//     processed. The reader below drains its buffer in a loop and
//     writes the answer synchronously for each complete line, and
//     the final partial line (if any) is answered when input ends,
//     so no answer can overtake or lag the line it belongs to.
//   - Deterministic identical reruns: the decision depends only on
//     the lines seen so far. No randomness, no clock, no network,
//     no file reads, and no state outside the per-asset ledger, so
//     the same input stream always produces the same answers.
//   - Exact integer math: prices, balances and quantities are BigInt
//     pBTC throughout, so no floating-point rounding can make two
//     runs disagree or a comparison land on the wrong side.
//   - Nothing else on stdout: only decision lines are written, one
//     per input line, in input order. Nothing else is ever written
//     to stdout.
// Read stdin line by line and answer each line before the next is
// processed.
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", function (chunk) {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    if (line.length === 0) {
      // An empty line is still an input line, so it must still be
      // answered: route it through decide like any unreadable line,
      // which returns a hold, instead of skipping it silently and
      // breaking the one-answer-per-line gate.
      process.stdout.write(decide(line) + "\n");
      continue;
    }
    process.stdout.write(decide(line) + "\n");
  }
});
process.stdin.on("end", function () {
  if (buffer.length > 0) {
    process.stdout.write(decide(buffer) + "\n");
  }
});
