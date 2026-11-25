import { useEffect, useState } from "react";
import { api, type ExchangeRate, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { Card, Page, Section, field, label, messageOf, primary } from "./ui";

type RatesResponse = { current: ExchangeRate[]; history: (ExchangeRate & { set_by_name: string | null })[] };

const names: Record<string, string> = { USD: "US Dollar ($)", EGP: "Egyptian Pound (E£)", GBP: "British Pound (£)" };

/** Clinic exchange rates (1 EUR = …) used to convert payments. Only finance managers can change them. */
export function ExchangeRatesPage({ token, actor }: { token: string; actor: User }) {
  const toast = useToast();
  const [data, setData] = useState<RatesResponse | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const canEdit = canAct(actor, "finance", "create");

  function load() {
    api<RatesResponse>("/api/exchange-rates", {}, token).then(setData).catch((caught) => setError(messageOf(caught)));
  }
  useEffect(load, [token]);

  async function save(currency: string) {
    const value = Number(drafts[currency]);
    if (!(value > 0)) {
      toast.error("Check the rate", "Enter a rate above 0.");
      return;
    }
    setSaving(currency);
    try {
      await api("/api/exchange-rates", { method: "POST", body: JSON.stringify({ currency, rate: value, source }) }, token);
      toast.success("Rate updated", `1 EUR = ${value} ${currency}. New payments use it; earlier payments keep their rate.`);
      setDrafts((current) => ({ ...current, [currency]: "" }));
      load();
    } catch (caught) {
      toast.error("Couldn't update the rate", messageOf(caught));
    } finally {
      setSaving(null);
    }
  }

  return (
    <Page title="Exchange Rates" description="Clinic rates used to convert payments into the invoice currency. Each payment keeps the rate it used." crumbs={[{ label: "System" }, { label: "Exchange Rates" }]}>
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <Section index="1" title="Current rates (1 EUR =)" />
          {canEdit ? (
            <label className="mb-4 block max-w-md">
              <span className={label}>Source of the new rates <span className="font-normal text-muted">Optional</span></span>
              <input className={`${field} mt-1`} value={source} maxLength={200} placeholder="e.g. CIB bank rate, 26 Nov 2026" onChange={(event) => setSource(event.target.value)} />
            </label>
          ) : <p className="mb-4 text-sm text-muted">Only finance managers can change these rates.</p>}
          <div className="divide-y divide-line-soft rounded-xl border border-line">
            {(data?.current ?? []).map((row) => (
              <div key={row.currency} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-semibold text-ink">{names[row.currency] ?? row.currency}</p>
                  <p className="text-xs text-muted">
                    Updated {new Date(row.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {row.set_by_name ? ` by ${row.set_by_name}` : ""}{row.source ? ` · ${row.source}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="min-w-28 text-right text-lg font-bold tabular-nums text-ink">{row.rate.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 })}</span>
                  {canEdit ? (
                    <>
                      <input className={`${field} w-32 py-2`} type="number" min="0" step="0.0001" placeholder="New rate" value={drafts[row.currency] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [row.currency]: event.target.value }))} aria-label={`New ${row.currency} rate`} />
                      <button type="button" className={primary} disabled={saving != null || !drafts[row.currency]} onClick={() => void save(row.currency)}>{saving === row.currency ? "Saving…" : "Update"}</button>
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <Section index="2" title="Recent changes" />
          <ol className="space-y-2 text-sm">
            {(data?.history ?? []).slice(0, 20).map((row, index) => (
              <li key={`${row.currency}-${row.created_at}-${index}`} className="flex justify-between gap-3">
                <span><b>{row.currency}</b> {row.rate}{row.set_by_name ? <span className="text-muted"> · {row.set_by_name}</span> : null}</span>
                <span className="text-xs text-muted">{new Date(row.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </Page>
  );
}
