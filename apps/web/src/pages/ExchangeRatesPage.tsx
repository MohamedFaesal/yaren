import { useEffect, useState } from "react";
import { api, type ExchangeRate, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { Card, Page, Section, messageOf, secondary } from "./ui";

type RatesResponse = {
  current: ExchangeRate[];
  history: (ExchangeRate & { set_by_name: string | null })[];
  reference?: { label: string; url: string; source: string };
  sync?: {
    ok: boolean;
    checked_at: string;
    updated: string[];
    error?: string;
  } | null;
};

const names: Record<string, string> = { USD: "US Dollar ($)", EGP: "Egyptian Pound (E£)", GBP: "British Pound (£)" };
const xeUrl = "https://www.xe.com/ar/currencyconverter/";

/** Clinic exchange rates (1 EUR = …) used to convert payments. Synced hourly with XE.com as the reference. */
export function ExchangeRatesPage({ token, actor }: { token: string; actor: User }) {
  const toast = useToast();
  const [data, setData] = useState<RatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const canRefresh = canAct(actor, "finance", "create");
  const reference = data?.reference ?? { label: "XE.com Currency Converter", url: xeUrl, source: "" };

  function load() {
    api<RatesResponse>("/api/exchange-rates", {}, token).then(setData).catch((caught) => setError(messageOf(caught)));
  }
  useEffect(load, [token]);

  async function syncNow() {
    setSyncing(true);
    try {
      const result = await api<RatesResponse>("/api/exchange-rates/sync", { method: "POST" }, token);
      setData((current) => ({
        current: result.current,
        history: current?.history ?? [],
        reference: result.reference ?? reference,
        sync: result.sync,
      }));
      load();
      const updated = result.sync?.updated?.length ?? 0;
      toast.success(
        "Rates refreshed",
        updated > 0 ? `Updated ${updated} rate${updated === 1 ? "" : "s"} from the hourly mid-market feed.` : "Rates already match the latest mid-market feed.",
      );
    } catch (caught) {
      toast.error("Couldn't refresh rates", messageOf(caught));
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Page
      title="Exchange Rates"
      description="Clinic rates used to convert payments into the invoice currency. Each payment keeps the rate it used."
      crumbs={[{ label: "Billing" }, { label: "Exchange Rates" }]}
      action={canRefresh ? (
        <button type="button" className={secondary} disabled={syncing} onClick={() => void syncNow()}>
          {syncing ? "Refreshing…" : "Refresh now"}
        </button>
      ) : null}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}

      <div className="mb-5 rounded-2xl border border-panel-strong bg-panel px-4 py-3 text-sm text-ink">
        <p className="font-semibold text-blue">Reference</p>
        <p className="mt-1 text-muted-strong">
          Rates refresh automatically every hour from a mid-market EUR feed. The clinic reference for these rates is{" "}
          <a className="font-semibold text-blue underline-offset-2 hover:underline" href={reference.url} target="_blank" rel="noreferrer">
            {reference.label}
          </a>
          {" "}({reference.url.replace(/^https?:\/\//, "")}).
        </p>
        {data?.sync ? (
          <p className="mt-2 text-xs text-muted">
            Last automatic check:{" "}
            {new Date(data.sync.checked_at).toLocaleString("en-GB", {
              day: "2-digit",
              month: "short",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
            {data.sync.ok ? "" : ` · last sync failed${data.sync.error ? `: ${data.sync.error}` : ""}`}
          </p>
        ) : null}
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <Section index="1" title="Current rates (1 EUR =)" />
          <div className="divide-y divide-line-soft rounded-xl border border-line">
            {(data?.current ?? []).map((row) => (
              <div key={row.currency} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-semibold text-ink">{names[row.currency] ?? row.currency}</p>
                  <p className="text-xs text-muted">
                    Updated {new Date(row.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {row.set_by_name ? ` by ${row.set_by_name}` : " · automatic sync"}
                    {row.source ? ` · ${row.source}` : ""}
                  </p>
                </div>
                <span className="min-w-28 text-right text-lg font-bold tabular-nums text-ink">
                  {row.rate.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 })}
                </span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <Section index="2" title="Recent changes" />
          <ol className="space-y-2 text-sm">
            {(data?.history ?? []).slice(0, 20).map((row, index) => (
              <li key={`${row.currency}-${row.created_at}-${index}`} className="flex justify-between gap-3">
                <span>
                  <b>{row.currency}</b> {row.rate}
                  {row.set_by_name ? <span className="text-muted"> · {row.set_by_name}</span> : <span className="text-muted"> · sync</span>}
                </span>
                <span className="shrink-0 text-xs text-muted">
                  {new Date(row.created_at).toLocaleString("en-US", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                    hour12: true,
                  })}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </Page>
  );
}
