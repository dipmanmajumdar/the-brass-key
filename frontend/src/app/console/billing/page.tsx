"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { Check, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips, SearchInput } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, inr, label } from "@/lib/format";
import type { Invoice, Paginated, Payment, Refund } from "@/lib/types";

function BillingInner() {
  const { can } = useAuth();
  const tab = useSearchParams().get("tab") ?? (can("billing.manage") ? "invoices" : can("payments.process") ? "payments" : "refunds");
  const [q, setQ] = useState("");
  const [invStatus, setInvStatus] = useState("");
  const [refStatus, setRefStatus] = useState("PENDING");
  const [refundFor, setRefundFor] = useState<Payment | null>(null);
  const { data: invoices } = useSWR<Paginated<Invoice>>(can("billing.manage", "payments.process") ? `/billing/invoices?pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ""}${invStatus ? `&status=${invStatus}` : ""}` : null, fetcher);
  const { data: payments, mutate: mutatePayments } = useSWR<Paginated<Payment>>(can("payments.process", "billing.manage", "refunds.approve") ? `/billing/payments?pageSize=50${q ? `&q=${encodeURIComponent(q)}` : ""}` : null, fetcher);
  const { data: refunds, mutate: mutateRefunds } = useSWR<{ items: Refund[] }>(can("refunds.request", "refunds.approve") ? `/billing/refunds?pageSize=50${refStatus ? `&status=${refStatus}` : ""}` : null, fetcher);

  const decide = async (r: Refund, approve: boolean) => {
    const note = approve ? "" : prompt("Reason for rejecting this refund?") ?? "";
    if (!approve && !note) return;
    try {
      await api(`/billing/refunds/${r.id}/decision`, { body: { approve, note } });
      toast.success(approve ? `Refund ${r.reference} processed` : "Refund rejected");
      void mutateRefunds(); void mutatePayments();
    } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <Gate perms={["billing.manage", "payments.process", "refunds.approve", "refunds.request"]}>
      <PageHeader eyebrow="Finance" title="Billing & payments" description="Invoices, gateway transactions, deposits and refunds." />
      <Tabs defaultValue={tab}>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList>
            {can("billing.manage", "payments.process") && <TabsTrigger value="invoices">Invoices</TabsTrigger>}
            {can("payments.process", "billing.manage", "refunds.approve") && <TabsTrigger value="payments">Payments</TabsTrigger>}
            {can("refunds.request", "refunds.approve") && <TabsTrigger value="refunds">Refunds</TabsTrigger>}
          </TabsList>
          <SearchInput value={q} onChange={setQ} placeholder="Invoice, reference or guest" className="sm:w-72" />
        </div>
        <TabsContent value="invoices">
          <FilterChips value={invStatus} onChange={setInvStatus} options={[{ value: "", label: "All" }, { value: "DRAFT", label: "Open folios" }, { value: "ISSUED", label: "Unpaid" }, { value: "PAID", label: "Paid" }]} />
          <DataTable className="mt-4" rows={invoices?.items} rowKey={(i) => i.id} empty="No invoices" columns={[
            { key: "n", header: "Invoice", cell: (i) => i.status === "DRAFT" ? <span className="text-muted-foreground">Draft</span> : <Link href={`/invoice/${i.id}`} className="font-mono text-xs underline-offset-4 hover:underline">{i.number}</Link> },
            { key: "g", header: "Guest", cell: (i) => <div><p>{i.guestName}</p><p className="text-xs text-muted-foreground">Room {i.roomNumber} · {i.reservationCode}</p></div> },
            { key: "t", header: "Total", cell: (i) => <span className="tabular-nums">{inr(i.total, true)}</span> },
            { key: "tax", header: "Tax", cell: (i) => <span className="text-muted-foreground tabular-nums">{inr(i.taxTotal, true)}</span>, hideOnMobile: true },
            { key: "b", header: "Balance", cell: (i) => <span className={i.balance > 0 ? "text-amber-700 tabular-nums" : "tabular-nums"}>{inr(i.balance, true)}</span> },
            { key: "s", header: "Status", cell: (i) => <StatusBadge status={i.status} /> },
            { key: "d", header: "Issued", cell: (i) => (i.issuedAt ? fmtDateTime(i.issuedAt) : "—"), hideOnMobile: true },
          ]} />
        </TabsContent>
        <TabsContent value="payments">
          <DataTable rows={payments?.items} rowKey={(p) => p.id} empty="No payments" columns={[
            { key: "r", header: "Reference", cell: (p) => <span className="font-mono text-xs">{p.reference}</span> },
            { key: "g", header: "Guest / booking", cell: (p) => <div><p>{p.guestName ?? "Restaurant diner"}</p><p className="text-xs text-muted-foreground">{p.reservationCode ?? ""}</p></div> },
            { key: "p", header: "Purpose", cell: (p) => label(p.purpose), hideOnMobile: true },
            { key: "m", header: "Method", cell: (p) => <span className="text-xs">{p.instrument}</span>, hideOnMobile: true },
            { key: "a", header: "Amount", cell: (p) => <span className="tabular-nums">{inr(p.amount, true)}{p.refundedAmount > 0 && <span className="block text-xs text-patina">−{inr(p.refundedAmount)} refunded</span>}</span> },
            { key: "s", header: "Status", cell: (p) => <div><StatusBadge status={p.status} />{p.failureReason && <p className="mt-0.5 max-w-48 text-xs text-destructive">{p.failureReason}</p>}</div> },
            { key: "d", header: "When", cell: (p) => fmtDateTime(p.createdAt), hideOnMobile: true },
            { key: "x", header: "", cell: (p) => p.status === "SUCCESS" && p.refundedAmount < p.amount && can("refunds.request") && <Button size="sm" variant="ghost" onClick={() => setRefundFor(p)}><Undo2 /> Refund</Button> },
          ]} />
        </TabsContent>
        <TabsContent value="refunds">
          <FilterChips value={refStatus} onChange={setRefStatus} options={[{ value: "PENDING", label: "Awaiting approval" }, { value: "PROCESSED", label: "Processed" }, { value: "REJECTED", label: "Rejected" }, { value: "", label: "All" }]} />
          <DataTable className="mt-4" rows={refunds?.items} rowKey={(r) => r.id} empty="No refunds" columns={[
            { key: "r", header: "Reference", cell: (r) => <span className="font-mono text-xs">{r.reference}</span> },
            { key: "g", header: "Guest", cell: (r) => <div><p>{r.guestName ?? "—"}</p><p className="text-xs text-muted-foreground">{r.reservationCode} · to {r.instrument}</p></div> },
            { key: "t", header: "Type", cell: (r) => <div><p className="text-xs">{label(r.refundType)}</p><p className="max-w-56 truncate text-xs text-muted-foreground">{r.reason}</p></div> },
            { key: "a", header: "Amount", cell: (r) => <span className="tabular-nums">{inr(r.amount, true)}</span> },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
            { key: "d", header: "Requested", cell: (r) => fmtDateTime(r.createdAt), hideOnMobile: true },
            { key: "x", header: "", cell: (r) => r.status === "PENDING" && can("refunds.approve") && (
              <div className="flex gap-1"><Button size="sm" onClick={() => decide(r, true)}><Check /> Approve</Button><Button size="sm" variant="ghost" onClick={() => decide(r, false)}><X /></Button></div>
            ) },
          ]} />
          {!can("refunds.approve") && <p className="mt-3 text-xs text-muted-foreground">Refunds you request are processed once a manager approves them.</p>}
        </TabsContent>
      </Tabs>
      <RefundDialog payment={refundFor} onClose={() => setRefundFor(null)} onDone={() => { void mutateRefunds(); void mutatePayments(); }} />
    </Gate>
  );
}

function RefundDialog({ payment, onClose, onDone }: { payment: Payment | null; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState("ADJUSTMENT");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/billing/refunds", { body: { paymentId: payment!.id, amount: Number(f.get("amount")), refundType: type, reason: f.get("reason") } });
      toast.success("Refund requested — awaiting approval");
      onDone(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!payment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {payment && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>Request refund</DialogTitle><DialogDescription>{payment.reference} · {payment.instrument} · {inr(payment.amount, true)} ({inr(payment.refundedAmount)} already refunded)</DialogDescription></DialogHeader>
            <div className="my-5 grid gap-3">
              <Field label="Amount (₹)">{(i) => <Input id={i} name="amount" type="number" step="0.01" min={1} max={payment.amount - payment.refundedAmount} defaultValue={payment.amount - payment.refundedAmount} required />}</Field>
              <Field label="Type">{() => (
                <Select value={type} onValueChange={setType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{["CANCELLATION", "OVERPAYMENT", "FAILED_TRANSACTION", "ADJUSTMENT"].map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent></Select>
              )}</Field>
              <Field label="Reason">{(i) => <Input id={i} name="reason" required minLength={5} />}</Field>
            </div>
            <DialogFooter><Button type="submit">Submit for approval</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function BillingPage() {
  return <Suspense fallback={null}><BillingInner /></Suspense>;
}
