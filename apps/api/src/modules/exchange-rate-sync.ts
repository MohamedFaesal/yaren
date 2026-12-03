import type pg from "pg";

/** Clinic rates are “1 EUR = rate <currency>”. */
export const exchangeRateCurrencies = ["USD", "EGP", "GBP"] as const;
export type SyncedExchangeCurrency = (typeof exchangeRateCurrencies)[number];

/** Shown in history/source and on the Exchange Rates page. */
export const XE_RATE_REFERENCE = {
  label: "XE.com Currency Converter",
  url: "https://www.xe.com/ar/currencyconverter/",
  source: "Hourly mid-market sync · Reference: XE.com Currency Converter",
} as const;

const HOUR_MS = 60 * 60 * 1000;
/** Mid-market EUR feed used because XE’s converter API is not publicly available. */
const FEED_URL = "https://open.er-api.com/v6/latest/EUR";

type SyncResult = {
  ok: boolean;
  checked_at: string;
  updated: SyncedExchangeCurrency[];
  rates: Record<SyncedExchangeCurrency, number>;
  error?: string;
};

let lastSync: SyncResult | null = null;
let running: Promise<SyncResult> | null = null;

export function lastExchangeRateSync() {
  return lastSync;
}

export function startExchangeRateSync(pool: pg.Pool) {
  void syncExchangeRates(pool);
  const timer = setInterval(() => {
    void syncExchangeRates(pool);
  }, HOUR_MS);
  timer.unref?.();
  return timer;
}

export async function syncExchangeRates(pool: pg.Pool): Promise<SyncResult> {
  if (running) return running;
  running = runSync(pool).finally(() => {
    running = null;
  });
  return running;
}

async function runSync(pool: pg.Pool): Promise<SyncResult> {
  const checkedAt = new Date().toISOString();
  try {
    const rates = await fetchMidMarketRates();
    const current = await pool.query<{ currency: string; rate: number }>(
      `SELECT DISTINCT ON (currency) currency, rate::float8 AS rate
       FROM exchange_rates
       ORDER BY currency, created_at DESC`,
    );
    const byCurrency = new Map(current.rows.map((row) => [row.currency, Number(row.rate)]));
    const updated: SyncedExchangeCurrency[] = [];

    for (const currency of exchangeRateCurrencies) {
      const next = rates[currency];
      const previous = byCurrency.get(currency);
      if (previous != null && Math.abs(previous - next) < 0.00005) continue;
      await pool.query(
        "INSERT INTO exchange_rates (currency, rate, source, set_by) VALUES ($1, $2, $3, NULL)",
        [currency, next, XE_RATE_REFERENCE.source],
      );
      updated.push(currency);
    }

    lastSync = { ok: true, checked_at: checkedAt, updated, rates };
    if (updated.length > 0) {
      console.info(`Exchange rates synced from mid-market feed (XE reference): ${updated.join(", ")}`);
    }
    return lastSync;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Exchange rate sync failed";
    lastSync = {
      ok: false,
      checked_at: checkedAt,
      updated: [],
      rates: lastSync?.rates ?? { USD: 0, EGP: 0, GBP: 0 },
      error: message,
    };
    console.error("Exchange rate sync failed:", message);
    return lastSync;
  }
}

async function fetchMidMarketRates(): Promise<Record<SyncedExchangeCurrency, number>> {
  const response = await fetch(FEED_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Rate feed returned HTTP ${response.status}`);
  const body = await response.json() as {
    result?: string;
    rates?: Record<string, number>;
  };
  if (body.result !== "success" || !body.rates) throw new Error("Rate feed returned an unexpected payload");

  const rates = {} as Record<SyncedExchangeCurrency, number>;
  for (const currency of exchangeRateCurrencies) {
    const value = Number(body.rates[currency]);
    if (!(value > 0) || !Number.isFinite(value)) throw new Error(`Missing ${currency} rate in feed`);
    rates[currency] = Math.round(value * 1_000_000) / 1_000_000;
  }
  return rates;
}
