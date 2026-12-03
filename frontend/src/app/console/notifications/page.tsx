"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { fmtDateTime, label } from "@/lib/format";
import type { Notification, User } from "@/lib/types";

type Row = Notification & { recipientName: string; recipientRole: string };

export default function NotificationsAdminPage() {
  const [channel, setChannel] = useState("");
  const [page, setPage] = useState(1);
  const { data, mutate } = useSWR<{ items: Row[]; total: number; stats: { channel: string; status: string; n: number }[] }>(`/notifications?page=${page}&pageSize=30${channel ? `&channel=${channel}` : ""}`, fetcher);
  const [audience, setAudience] = useState<"ROLE" | "USER">("ROLE");
  const [role, setRole] = useState("GUEST");
  const [q, setQ] = useState("");
  const { data: guests } = useSWR<{ items: User[] }>(audience === "USER" && q.length >= 2 ? `/guests?q=${encodeURIComponent(q)}&pageSize=6` : null, fetcher);
  const [userId, setUserId] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ recipients: number }>("/notifications/send", { body: { audience, role, userId: userId || undefined, title, message } });
      toast.success(`Sent to ${res.recipients} recipient(s)`);
      setTitle(""); setMessage("");
      void mutate();
    } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <Gate perms={["notifications.send"]}>
      <PageHeader eyebrow="Communication" title="Notifications" description="Every system event creates an in-app notification. Email and SMS copies follow each user's preferences and are recorded as simulated, since no messaging provider is connected." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <FilterChips value={channel} onChange={(v) => { setChannel(v); setPage(1); }} options={[{ value: "", label: "All channels" }, { value: "IN_APP", label: "In-app" }, { value: "EMAIL", label: "Email" }, { value: "SMS", label: "SMS" }]} />
            <span className="text-xs text-muted-foreground">{data?.stats.map((s) => `${label(s.channel)} ${label(s.status).toLowerCase()}: ${s.n}`).join(" · ")}</span>
          </div>
          <DataTable rows={data?.items} rowKey={(n) => n.id} columns={[
            { key: "w", header: "When", cell: (n) => <span className="text-xs whitespace-nowrap">{fmtDateTime(n.createdAt)}</span> },
            { key: "r", header: "Recipient", cell: (n) => <div><p>{n.recipientName}</p><p className="text-xs text-muted-foreground">{label(n.recipientRole)}</p></div> },
            { key: "m", header: "Message", cell: (n) => <div><p className="font-medium">{n.title}</p><p className="max-w-xs truncate text-xs text-muted-foreground">{n.message}</p></div> },
            { key: "e", header: "Event", cell: (n) => <span className="text-xs">{label(n.eventType)}</span>, hideOnMobile: true },
            { key: "c", header: "Channel", cell: (n) => <span className="text-xs">{label(n.channel)}</span> },
            { key: "s", header: "Delivery", cell: (n) => <StatusBadge status={n.deliveryStatus} /> },
          ]} />
          {data && data.total > 30 && (
            <div className="mt-3 flex justify-end gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page * 30 >= data.total} onClick={() => setPage(page + 1)}>Next</Button></div>
          )}
        </div>
        <form onSubmit={send} className="surface grid content-start gap-3 p-5">
          <h2 className="font-display text-2xl text-ink">Send a message</h2>
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant={audience === "ROLE" ? "default" : "outline"} onClick={() => setAudience("ROLE")}>To a role</Button>
            <Button type="button" size="sm" variant={audience === "USER" ? "default" : "outline"} onClick={() => setAudience("USER")}>To a guest</Button>
          </div>
          {audience === "ROLE" ? (
            <Select value={role} onValueChange={setRole}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{["GUEST", "RECEPTIONIST", "HOUSEKEEPING", "RESTAURANT", "MAINTENANCE", "MANAGER", "ADMIN"].map((r) => <SelectItem key={r} value={r}>All {label(r).toLowerCase()}{r === "GUEST" ? "s" : " staff"}</SelectItem>)}</SelectContent></Select>
          ) : (
            <div className="grid gap-2">
              <Input placeholder="Search guest" value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="flex flex-wrap gap-1.5">{guests?.items.map((g) => <Button key={g.id} type="button" size="xs" variant={userId === g.id ? "default" : "outline"} onClick={() => setUserId(g.id)}>{g.fullName}</Button>)}</div>
            </div>
          )}
          <Field label="Title">{(i) => <Input id={i} value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} />}</Field>
          <Field label="Message">{(i) => <Textarea id={i} value={message} onChange={(e) => setMessage(e.target.value)} required minLength={5} rows={4} />}</Field>
          <Button type="submit" disabled={audience === "USER" && !userId}><Send /> Send</Button>
        </form>
      </div>
    </Gate>
  );
}
