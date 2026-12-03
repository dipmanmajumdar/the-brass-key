"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { LifeBuoy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadingBlock, Spinner } from "@/components/shared/states";
import { TicketThread } from "@/components/shared/ticket-thread";
import { api, fetcher } from "@/lib/api";
import { PRIORITIES, TICKET_CATEGORIES } from "@/lib/constants";
import { ago, label } from "@/lib/format";
import type { Reservation } from "@/lib/types";

type Ticket = { id: number; code: string; subject: string; category: string; status: string; priority: string; createdAt: string; updatedAt: string };

function SupportInner() {
  const preselect = useSearchParams().get("reservation") ?? "";
  const { data, mutate } = useSWR<{ items: Ticket[] }>("/tickets/mine", fetcher);
  const { data: res } = useSWR<{ items: Reservation[] }>("/reservations/mine", fetcher);
  const [reservationId, setReservationId] = useState(preselect);
  const [category, setCategory] = useState("ROOM");
  const [priority, setPriority] = useState("NORMAL");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setBusy(true);
    try {
      await api("/tickets", { body: { reservationId: reservationId && reservationId !== "none" ? reservationId : null, category, priority, subject: fd.get("subject"), description: fd.get("description"), evidenceUrl: fd.get("evidenceUrl") || null } });
      toast.success("Ticket submitted — we'll update you here and in your notifications");
      form.reset();
      void mutate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_24rem]">
      <div>
        <p className="eyebrow mb-2">Help & complaints</p>
        <h1 className="display text-4xl text-ink">Your tickets</h1>
        <div className="mt-6">
          {!data ? <LoadingBlock rows={3} /> : !data.items.length ? <EmptyState icon={LifeBuoy} title="No tickets">If anything about your stay isn’t right, tell us here.</EmptyState> : (
            <ul className="surface divide-y">
              {data.items.map((t) => (
                <li key={t.id}>
                  <button onClick={() => setOpen(t.id)} className="flex w-full flex-wrap items-center gap-3 px-5 py-4 text-left hover:bg-muted/40">
                    <span className="font-medium">{t.subject}</span>
                    <StatusBadge status={t.status} />
                    <span className="ml-auto text-xs text-muted-foreground">{t.code} · {label(t.category)} · updated {ago(t.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <form onSubmit={submit} className="surface grid content-start gap-4 p-6">
        <h2 className="font-display text-2xl text-ink">Raise a ticket</h2>
        <Field label="Related reservation">
          {() => (
            <Select value={reservationId || "none"} onValueChange={setReservationId}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not about a specific stay</SelectItem>
                {res?.items.map((r) => <SelectItem key={r.id} value={r.id}>{r.code} · {r.typeName}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">{() => (
            <Select value={category} onValueChange={setCategory}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{TICKET_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent></Select>
          )}</Field>
          <Field label="Priority">{() => (
            <Select value={priority} onValueChange={setPriority}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent></Select>
          )}</Field>
        </div>
        <Field label="Subject">{(id) => <Input id={id} name="subject" required minLength={4} maxLength={120} />}</Field>
        <Field label="What happened?">{(id) => <Textarea id={id} name="description" required minLength={10} rows={4} />}</Field>
        <Field label="Evidence link (optional)" hint="A link to a photo or document">{(id) => <Input id={id} name="evidenceUrl" type="url" placeholder="https://" />}</Field>
        <Button type="submit" disabled={busy}>{busy && <Spinner />} Submit ticket</Button>
      </form>
      <Sheet open={open != null} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader><SheetTitle>Ticket</SheetTitle></SheetHeader>
          <div className="px-4 pb-6">{open != null && <TicketThread id={open} onChange={() => void mutate()} />}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default function SupportPage() {
  return <Suspense fallback={null}><SupportInner /></Suspense>;
}
