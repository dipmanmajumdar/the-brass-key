"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "./status-badge";
import { LoadingBlock, Spinner } from "./states";
import { api, fetcher } from "@/lib/api";
import { fmtDateTime, label } from "@/lib/format";
import { cn } from "@/lib/utils";

type Thread = {
  ticket: { id: number; code: string; subject: string; description: string; category: string; priority: string; status: string; escalationLevel: number; resolution: string; evidenceUrl: string | null; createdAt: string; assignedTo: string | null };
  updates: { id: number; note: string; status: string; actorName: string | null; actorRole: string | null; createdAt: string }[];
};

/** Conversation view for a complaint ticket. Staff see status/assignment controls. */
export function TicketThread({ id, staff = false, handlers = [], onChange }: { id: number; staff?: boolean; handlers?: { id: string; fullName: string }[]; onChange?: () => void }) {
  const { data, mutate } = useSWR<Thread>(`/tickets/${id}`, fetcher);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<string>("");
  const [assignee, setAssignee] = useState<string>("");
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data) return <LoadingBlock rows={3} />;
  const t = data.ticket;
  const send = async () => {
    setBusy(true);
    try {
      await api(`/tickets/${id}/update`, { body: { note, ...(status ? { status } : {}), ...(assignee ? { assignedTo: assignee } : {}), ...(resolution ? { resolution } : {}) } });
      setNote(""); setStatus(""); setResolution(""); setAssignee("");
      void mutate();
      onChange?.();
      toast.success("Update posted");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={t.status} /><StatusBadge status={t.priority} /><span className="text-xs text-muted-foreground">{t.code} · {label(t.category)}</span>
          {t.escalationLevel > 0 && <span className="text-xs text-rose-600">Escalated ×{t.escalationLevel}</span>}
        </div>
        <p className="mt-2 text-lg font-medium">{t.subject}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
        {t.evidenceUrl && <a href={t.evidenceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-sm text-brass-deep underline">View evidence</a>}
        {t.resolution && <p className="mt-3 rounded-xl bg-patina-soft px-3 py-2 text-sm text-patina"><span className="font-medium">Resolution:</span> {t.resolution}</p>}
      </div>
      <ol className="grid gap-3">
        {data.updates.map((u) => (
          <li key={u.id} className={cn("max-w-[85%] rounded-2xl px-4 py-2.5 text-sm", u.actorRole === "GUEST" ? "justify-self-start bg-muted" : "justify-self-end bg-brass-soft/60")}>
            <p>{u.note}</p>
            <p className="mt-1 text-[0.7rem] text-muted-foreground">{u.actorName} · {label(u.status)} · {fmtDateTime(u.createdAt)}</p>
          </li>
        ))}
      </ol>
      {t.status !== "CLOSED" && (
        <div className="grid gap-2 rounded-2xl border p-3">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={staff ? "Reply to the guest or add a note…" : "Add more details…"} rows={2} />
          {staff && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Change status (optional)" /></SelectTrigger>
                <SelectContent>{["IN_PROGRESS", "ESCALATED", "RESOLVED", "CLOSED"].map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={assignee} onValueChange={setAssignee}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Assign handler (optional)" /></SelectTrigger>
                <SelectContent>{handlers.map((h) => <SelectItem key={h.id} value={h.id}>{h.fullName}</SelectItem>)}</SelectContent>
              </Select>
              {status === "RESOLVED" && <Input className="sm:col-span-2" value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="Resolution notes (required)" />}
            </div>
          )}
          <Button onClick={send} disabled={busy || note.trim().length < 2} className="justify-self-end">{busy && <Spinner />} Post update</Button>
        </div>
      )}
    </div>
  );
}
