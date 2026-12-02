"use client";
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ClipboardCopy, Info, Minus, Plus, RotateCcw, Sparkles, Wallet } from "lucide-react";

import { ICDAS_COLORS } from "@/lib/damage";
import { parseStyleNarrative } from "@/lib/report";
import {
  BUCKET_LABEL,
  CATALOG,
  DENTITION_MODES,
  affectedTeeth,
  buildOptions,
  defaultDentition,
  estimate,
  rupiah,
  sourceLabel,
} from "@/lib/treatment/plan";
import { cn } from "@/lib/utils";
import { CitationProvider, Md } from "@/components/result/report/Citations";

const STORE = (caseId) => `tf_plan_${caseId || "local"}`;

function readSaved(caseId) {
  try {
    const raw = localStorage.getItem(STORE(caseId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** The doctor's choices for this case survive a reload (per browser, never sent anywhere). */
function usePlanState(caseId, initial) {
  const [state, setState] = useState(initial);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const saved = readSaved(caseId);
    if (saved) setState((s) => ({ ...s, ...saved }));
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per case
  }, [caseId]);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORE(caseId), JSON.stringify(state));
    } catch {
      /* private browsing */
    }
  }, [caseId, state, loaded]);
  return [state, setState];
}

const DENTITION_LABEL = { sulung: "sulung", permanen: "permanen" };

function ToothDot({ fdi, grade, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Lihat gigi ${fdi} pada model`}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 bg-background text-xs font-semibold tabular-nums transition-transform hover:scale-105"
      style={{ borderColor: ICDAS_COLORS[grade] || "hsl(var(--border))" }}
    >
      {fdi}
    </button>
  );
}

function StyleCard({ option, narrative, selected, recommended, onSelect }) {
  const [open, setOpen] = useState(false);
  const text = narrative?.text;
  return (
    <div
      role="radio"
      aria-checked={selected}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        // keys pressed on the inner "Analisis AI" toggle belong to that button
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      data-testid={`style-option-${option.id}`}
      className={cn(
        "relative flex cursor-pointer flex-col rounded-2xl border bg-background p-4 text-left transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        selected ? "border-primary shadow-[0_10px_30px_-16px_rgba(15,47,87,0.7)] ring-1 ring-primary" : "hover:border-primary/40"
      )}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold",
            selected ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
          )}
        >
          {selected ? <Check className="h-4 w-4" /> : option.id}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Opsi {option.id}</p>
          <h4 className="text-sm font-semibold leading-snug">{option.name}</h4>
        </div>
      </div>
      {recommended && (
        <span className="mt-2 inline-flex w-fit items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
          <Sparkles className="h-3 w-3" />
          Rekomendasi AI
        </span>
      )}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{option.tagline}</p>
      <div className="mb-3" />

      {text && (
        <div className="mt-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpen((v) => !v);
            }}
            aria-expanded={open}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary"
          >
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
            {open ? "Sembunyikan analisis AI" : "Analisis AI untuk pasien ini"}
          </button>
          {open && <Md className="mt-1.5 text-[13px]">{text}</Md>}
        </div>
      )}

      <div className="mt-auto flex items-end justify-between gap-2 border-t pt-3">
        <div>
          <p className="text-[11px] text-muted-foreground">Estimasi biaya</p>
          <p className="text-base font-bold tabular-nums tracking-tight" data-testid={`style-total-${option.id}`}>
            {rupiah(option.total)}
          </p>
        </div>
        <p className="text-right text-[11px] text-muted-foreground">±{option.visits} kunjungan</p>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-muted-foreground/80">
        <span className="font-medium text-muted-foreground">Dasar: </span>
        {option.basis}
      </p>
    </div>
  );
}

function Stepper({ value, onChange, min = 1, label }) {
  return (
    <div className="inline-flex items-center rounded-full border bg-background" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Kurangi ${label}`} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-muted">
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-[2ch] text-center text-xs font-semibold tabular-nums" data-testid="visit-count">
        {value}
      </span>
      <button type="button" onClick={() => onChange(value + 1)} aria-label={`Tambah ${label}`} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-muted">
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function summaryText({ patientName, result, mode }) {
  const lines = [
    `Estimasi biaya perawatan${patientName ? ` — ${patientName}` : ""}`,
    `Opsi ${result.style.id}: ${result.style.name}`,
    `Perhitungan gigi: ${DENTITION_MODES.find((m) => m.id === mode)?.label}`,
    "",
  ];
  for (const t of result.plans) {
    lines.push(
      `Gigi ${t.fdi} (D${t.grade}${t.styleId !== result.style.id ? `, opsi ${t.styleId}` : ""}): ` +
        t.items.map((i) => `${i.label}${i.qty !== 1 ? ` x${i.qty}` : ""}`).join(" + ") +
        ` = ${rupiah(t.subtotal)}`
    );
  }
  lines.push("");
  for (const i of result.items.filter((x) => x.on)) {
    lines.push(`${i.label} x${i.qty} = ${rupiah(i.subtotal)}`);
  }
  lines.push("", `TOTAL ESTIMASI: ${rupiah(result.total)}`, "", CATALOG.disclaimer);
  return lines.join("\n");
}

/**
 * Treatment options and cost estimate.
 *
 * The four styles (A–D) and every price come from `lib/treatment/plan.js` over the clinic
 * catalog; the language model's plan contributes only its reasoning about each style and which
 * one it recommends (`parseStyleNarrative`). The doctor picks a style, can move single teeth
 * to another style, untick items and adjust the visit count; the total follows immediately.
 */
export default function TreatmentPlanner({ caseId, patientName, detections, recommendationMd, onShowTooth }) {
  const narrative = useMemo(() => parseStyleNarrative(recommendationMd), [recommendationMd]);
  const teeth = useMemo(() => affectedTeeth(detections), [detections]);

  const [plan, setPlan] = usePlanState(caseId, {
    styleId: null,
    mode: defaultDentition(patientName),
    overrides: {},
    enabled: {},
    visits: null,
  });
  const styleId = plan.styleId || narrative?.recommended || "A";
  const options = useMemo(() => buildOptions(detections, { mode: plan.mode }), [detections, plan.mode]);
  const result = useMemo(
    () => estimate({ teeth, styleId, mode: plan.mode, overrides: plan.overrides, enabled: plan.enabled, visits: plan.visits }),
    [teeth, styleId, plan]
  );
  const [copied, setCopied] = useState(false);

  const update = (patch) => setPlan((p) => ({ ...p, ...patch }));
  const choose = (id) => update({ styleId: id, overrides: {}, enabled: {}, visits: null });
  const modeHint = DENTITION_MODES.find((m) => m.id === plan.mode)?.hint;
  const usedSources = [...new Set([...result.plans.flatMap((t) => t.items), ...result.items.filter((i) => i.on)].map((i) => i.source))];
  const estimates = [...result.plans.flatMap((t) => t.items), ...result.items].filter((i) => i.source === "estimasi");
  // The model often opens its reason by restating the option's name; the heading already says it.
  const recommendedName = CATALOG.styles.find((s) => s.id === narrative?.recommended)?.name || "";
  const rawReason = narrative?.reason || "";
  const reason =
    recommendedName && rawReason.toLowerCase().startsWith(recommendedName.toLowerCase())
      ? rawReason.slice(recommendedName.length).replace(/^[\s.:,—–-]+/, "")
      : rawReason;
  // Clinical caveats belong to a lesion depth, not a tooth: show each once, with its teeth.
  const notes = Object.values(
    result.plans.reduce((acc, t) => {
      if (!t.note) return acc;
      const key = `${t.styleId}|${t.bucket}`;
      (acc[key] ||= { key, note: t.note, bucket: t.bucket, teeth: [] }).teeth.push(t.fdi);
      return acc;
    }, {})
  );

  if (!teeth.length) {
    return (
      <div className="rounded-3xl border bg-card p-5">
        <Header />
        <p className="mt-4 text-sm text-muted-foreground">Tidak ada gigi berkaries yang memerlukan rencana biaya.</p>
      </div>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(summaryText({ patientName, result, mode: plan.mode }));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <CitationProvider sources={narrative?.sources || []}>
    <div className="space-y-6">
      {/* ── style choice ─────────────────────────────────────────────── */}
      <div className="rounded-3xl border bg-card p-4 shadow-sm sm:p-5">
        <Header />
        {narrative?.recommended && (
          <div className="mt-4 rounded-2xl bg-emerald-50/70 p-3 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/30">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
              Rekomendasi AI: Opsi {narrative.recommended}
            </p>
            {reason && <Md className="mt-1 text-[13px]">{reason}</Md>}
          </div>
        )}
        <div role="radiogroup" aria-label="Pilihan gaya perawatan" className="mt-4 grid gap-3 sm:grid-cols-2">
          {options.map((o) => (
            <StyleCard
              key={o.id}
              option={o}
              narrative={narrative?.options?.[o.id]}
              selected={o.id === styleId}
              recommended={narrative?.recommended === o.id}
              onSelect={() => choose(o.id)}
            />
          ))}
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-snug text-muted-foreground">
          <Info className="mt-px h-3.5 w-3.5 shrink-0" />
          Opsi disusun dari pola tindakan {CATALOG.patterns.n_doctors} dokter klinik ({CATALOG.patterns.n_clinical_procedures.toLocaleString("id-ID")} tindakan,{" "}
          {CATALOG.patterns.period}) dan SOP ICD-10/ICDAS. Kartu menampilkan biaya dengan pengaturan bawaan. Atur rinciannya di bawah.
        </p>
      </div>

      {/* ── cost estimate ────────────────────────────────────────────── */}
      <div className="rounded-3xl border bg-card p-4 shadow-sm sm:p-5" aria-label="Estimasi biaya">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">Estimasi Biaya</p>
            <h3 className="text-base font-semibold tracking-tight">
              Opsi {result.style.id} — {result.style.name}
            </h3>
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
              <ClipboardCopy className="h-3.5 w-3.5" />
              {copied ? "Tersalin" : "Salin"}
            </button>
            <button type="button" onClick={() => choose(styleId)} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
              <RotateCcw className="h-3.5 w-3.5" />
              Atur ulang
            </button>
          </div>
        </div>

        <label className="mt-4 block text-xs font-medium" htmlFor="dentition-mode">
          Perhitungan jenis gigi
        </label>
        <select
          id="dentition-mode"
          value={plan.mode}
          onChange={(e) => update({ mode: e.target.value, visits: null })}
          className="mt-1 w-full rounded-xl border bg-background px-3 py-2 text-sm sm:w-auto"
        >
          {DENTITION_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {modeHint && <p className="mt-1 text-[11px] text-muted-foreground">{modeHint}</p>}

        {notes.length > 0 && (
          <ul className="mt-4 space-y-1.5 rounded-2xl bg-amber-50/70 p-3 text-[11px] leading-snug text-amber-800 ring-1 ring-inset ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300">
            {notes.map((n) => (
              <li key={n.key}>
                <span className="font-semibold">
                  Lesi {BUCKET_LABEL[n.bucket]} (gigi {n.teeth.join(", ")}):
                </span>{" "}
                {n.note}
              </li>
            ))}
          </ul>
        )}

        {/* per tooth */}
        <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Tindakan per gigi ({result.plans.length})</h4>
        <ul className="divide-y rounded-2xl border">
          {result.plans.map((t) => (
            <li key={t.fdi} className="flex gap-3 p-3" data-testid={`cost-tooth-${t.fdi}`}>
              <ToothDot fdi={t.fdi} grade={t.grade} onClick={() => onShowTooth?.(t.fdi)} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-semibold">Gigi {t.fdi}</span>
                  <span className="text-[11px] font-semibold" style={{ color: ICDAS_COLORS[t.grade] }}>
                    D{t.grade}
                  </span>
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{DENTITION_LABEL[t.dentition]}</span>
                  {t.hidden && <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">lesi tersembunyi</span>}
                </div>
                <ul className="mt-1 space-y-0.5">
                  {t.items.map((i) => (
                    <li key={i.proc} className="flex justify-between gap-2 text-xs">
                      <span className="text-foreground/80">
                        {i.label}
                        {i.qty !== 1 ? ` ×${i.qty}` : ""}
                        {i.source === "estimasi" ? " *" : ""}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{rupiah(i.subtotal)}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <select
                    aria-label={`Gaya perawatan gigi ${t.fdi}`}
                    value={t.styleId}
                    onChange={(e) => {
                      const next = { ...plan.overrides };
                      if (e.target.value === styleId) delete next[t.fdi];
                      else next[t.fdi] = e.target.value;
                      update({ overrides: next, visits: null });
                    }}
                    className={cn(
                      "max-w-[70%] rounded-lg border bg-background px-2 py-1 text-[11px]",
                      t.styleId !== styleId && "border-primary text-primary"
                    )}
                  >
                    {CATALOG.styles.map((s) => (
                      <option key={s.id} value={s.id}>
                        Opsi {s.id}: {s.name}
                      </option>
                    ))}
                  </select>
                  <span className="text-sm font-semibold tabular-nums">{rupiah(t.subtotal)}</span>
                </div>
              </div>
            </li>
          ))}
        </ul>

        {/* case-level items */}
        <h4 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Kunjungan & tindakan umum</h4>
        <ul className="divide-y rounded-2xl border">
          {result.items.map((i) => (
            <li key={i.key} className="flex items-center gap-3 p-3">
              <input
                type="checkbox"
                id={`item-${i.key}`}
                checked={i.on}
                onChange={(e) => update({ enabled: { ...plan.enabled, [i.key]: e.target.checked } })}
                className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]"
              />
              <div className="min-w-0 flex-1">
                <label htmlFor={`item-${i.key}`} className="block cursor-pointer">
                  <span className={cn("block text-xs font-medium", !i.on && "text-muted-foreground line-through")}>
                    {i.label}
                    {i.source === "estimasi" ? " *" : ""}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {i.qty} {i.unit} × {rupiah(i.unitPrice)}
                  </span>
                </label>
                {i.key === "kunjungan" && (
                  <div className="mt-1.5">
                    <Stepper value={result.visits} onChange={(v) => update({ visits: v })} label="jumlah kunjungan" />
                  </div>
                )}
              </div>
              <span className={cn("w-24 shrink-0 text-right text-sm tabular-nums", i.on ? "font-semibold" : "text-muted-foreground")}>
                {rupiah(i.subtotal)}
              </span>
            </li>
          ))}
        </ul>
        {result.visits !== result.autoVisits && (
          <p className="mt-1 text-[11px] text-muted-foreground">Perkiraan sistem: {result.autoVisits} kunjungan.</p>
        )}

        {/* totals */}
        <dl className="mt-5 space-y-1.5 rounded-2xl bg-muted/50 p-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Tindakan per gigi</dt>
            <dd className="tabular-nums">{rupiah(result.teethTotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Kunjungan & tindakan umum</dt>
            <dd className="tabular-nums">{rupiah(result.caseTotal)}</dd>
          </div>
          <div className="flex items-baseline justify-between border-t pt-2">
            <dt className="flex items-center gap-1.5 font-semibold">
              <Wallet className="h-4 w-4 text-primary" />
              Total estimasi
            </dt>
            <dd className="text-xl font-bold tabular-nums tracking-tight text-primary" data-testid="cost-total">
              {rupiah(result.total)}
            </dd>
          </div>
        </dl>

        <div className="mt-3 space-y-1 text-[11px] leading-snug text-muted-foreground">
          <p>
            Sumber harga:{" "}
            {usedSources
              .filter((s) => s !== "tercakup")
              .map((s) => CATALOG.sources[s] || sourceLabel(s))
              .join(" · ")}
            .
          </p>
          {estimates.length > 0 && <p>* {estimates[0].sourceNote}</p>}
          <p>{CATALOG.disclaimer}</p>
        </div>
      </div>
    </div>
    </CitationProvider>
  );
}

function Header() {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Wallet className="h-5 w-5" />
      </span>
      <div>
        <h2 className="text-lg font-semibold leading-tight tracking-tight">Opsi Perawatan & Estimasi Biaya</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">Pilih gaya perawatan. Biaya dihitung dari tarif klinik.</p>
      </div>
    </div>
  );
}

