"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Check, Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, StatCard } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { fmtDate } from "@/lib/format";

type Review = { id: number; rating: number; roomRating: number; serviceRating: number; diningRating: number | null; title: string; body: string; status: string; moderationNote: string | null; guestName: string; reservationCode: string; typeName: string; createdAt: string };
type Data = { items: Review[]; summary: { average: number; room: number; service: number; dining: number; count: number } };

export default function ReviewsAdminPage() {
  const [status, setStatus] = useState("PENDING");
  const { data, mutate } = useSWR<Data>(`/reviews/moderation${status ? `?status=${status}` : ""}`, fetcher);
  const moderate = async (r: Review, s: "APPROVED" | "REJECTED") => {
    const note = s === "REJECTED" ? prompt("Reason for rejecting (kept internally)") ?? "" : undefined;
    try { await api(`/reviews/${r.id}/moderate`, { body: { status: s, note } }); toast.success(s === "APPROVED" ? "Published" : "Rejected"); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Gate perms={["reviews.moderate"]}>
      <PageHeader eyebrow="Reputation" title="Reviews" description="Only guests with a completed stay can review. Approved reviews appear on the website and in rating summaries." />
      {data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label="Published reviews" value={data.summary.count} />
          <StatCard label="Overall" value={data.summary.average.toFixed(2)} tone="brass" icon={Star} />
          <StatCard label="Room" value={data.summary.room.toFixed(2)} />
          <StatCard label="Service" value={data.summary.service.toFixed(2)} />
          <StatCard label="Dining" value={data.summary.dining ? data.summary.dining.toFixed(2) : "—"} />
        </div>
      )}
      <FilterChips value={status} onChange={setStatus} options={[{ value: "PENDING", label: "Awaiting moderation" }, { value: "APPROVED", label: "Published" }, { value: "REJECTED", label: "Rejected" }, { value: "", label: "All" }]} />
      <div className="mt-4">
        {!data ? <LoadingBlock /> : !data.items.length ? <EmptyState icon={Star} title="Nothing here" /> : (
          <div className="grid gap-3 lg:grid-cols-2">
            {data.items.map((r) => (
              <article key={r.id} className="surface p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex gap-0.5">{Array.from({ length: 5 }).map((_, k) => <Star key={k} className={`size-4 ${k < r.rating ? "fill-brass text-brass" : "text-border"}`} />)}</div>
                  <StatusBadge status={r.status} />
                </div>
                <p className="mt-2 font-medium">{r.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{r.body}</p>
                <p className="mt-3 text-xs text-muted-foreground">Room {r.roomRating} · Service {r.serviceRating}{r.diningRating ? ` · Dining ${r.diningRating}` : ""} · {r.guestName} · {r.typeName} · {r.reservationCode} · {fmtDate(r.createdAt)}</p>
                {r.moderationNote && <p className="mt-1 text-xs text-rose-600">Note: {r.moderationNote}</p>}
                {r.status !== "APPROVED" && <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => moderate(r, "APPROVED")}><Check /> Publish</Button>{r.status === "PENDING" && <Button size="sm" variant="ghost" onClick={() => moderate(r, "REJECTED")}><X /> Reject</Button>}</div>}
                {r.status === "APPROVED" && <Button size="sm" variant="ghost" className="mt-3" onClick={() => moderate(r, "REJECTED")}>Unpublish</Button>}
              </article>
            ))}
          </div>
        )}
      </div>
    </Gate>
  );
}
