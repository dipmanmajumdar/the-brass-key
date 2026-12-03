"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, ArrowDownToLine, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field } from "@/components/shared/field";
import { PageHeader, StatCard } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { fmtDate, fmtDateTime, hotelToday, inr, label } from "@/lib/format";

type Item = { id: number; sku: string; name: string; category: string; unit: string; quantity: number; reorderLevel: number; unitCost: number; supplierId: number | null; supplierName: string | null; lowStock: boolean; active: boolean };
type Txn = { id: number; itemName: string; unit: string; txnType: string; quantity: number; balanceAfter: number; reference: string | null; reason: string; txnDate: string; createdByName: string | null; createdAt: string };
type Supplier = { id: number; name: string; contactPerson: string; phone: string; email: string };

export default function InventoryPage() {
  const [cat, setCat] = useState("");
  const { data, mutate } = useSWR<{ items: Item[]; categories: string[] }>(`/inventory/items${cat ? `?category=${cat}` : ""}`, fetcher);
  const { data: txns, mutate: mutateTxns } = useSWR<{ items: Txn[] }>("/inventory/transactions", fetcher);
  const { data: suppliers, mutate: mutateSup } = useSWR<{ items: Supplier[] }>("/inventory/suppliers", fetcher);
  const [moving, setMoving] = useState<Item | null>(null);
  const [newItem, setNewItem] = useState(false);
  const items = data?.items ?? [];
  const low = items.filter((i) => i.lowStock);
  const refresh = () => { void mutate(); void mutateTxns(); };

  return (
    <Gate perms={["inventory.manage"]}>
      <PageHeader eyebrow="Stores" title="Inventory" description="Linen, toiletries, food, beverages and housekeeping supplies." actions={<Button onClick={() => setNewItem(true)}><Plus /> Stock item</Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Stock items" value={items.length} />
        <StatCard label="Stock value" value={inr(items.reduce((a, i) => a + i.quantity * i.unitCost, 0))} tone="brass" />
        <StatCard label="Below reorder level" value={low.length} tone={low.length ? "alert" : "patina"} icon={AlertTriangle} hint={low.slice(0, 3).map((l) => l.name).join(", ")} />
      </div>
      <Tabs defaultValue="stock">
        <TabsList><TabsTrigger value="stock">Stock</TabsTrigger><TabsTrigger value="txns">Transactions</TabsTrigger><TabsTrigger value="suppliers">Suppliers</TabsTrigger></TabsList>
        <TabsContent value="stock" className="mt-4">
          <FilterChips value={cat} onChange={setCat} options={[{ value: "", label: "All" }, ...(data?.categories ?? []).map((c) => ({ value: c, label: label(c) }))]} />
          <DataTable className="mt-4" rows={data?.items} rowKey={(i) => i.id} columns={[
            { key: "n", header: "Item", cell: (i) => <div><p className="font-medium">{i.name}</p><p className="font-mono text-xs text-muted-foreground">{i.sku}</p></div> },
            { key: "c", header: "Category", cell: (i) => label(i.category), hideOnMobile: true },
            { key: "q", header: "On hand", cell: (i) => <span className={i.lowStock ? "font-medium text-rose-600" : ""}>{i.quantity} {i.unit}</span> },
            { key: "r", header: "Reorder at", cell: (i) => i.reorderLevel, hideOnMobile: true },
            { key: "v", header: "Value", cell: (i) => inr(i.quantity * i.unitCost), hideOnMobile: true },
            { key: "s", header: "Supplier", cell: (i) => i.supplierName ?? "—", hideOnMobile: true },
            { key: "l", header: "", cell: (i) => i.lowStock && <StatusBadge status="URGENT">Low stock</StatusBadge> },
            { key: "a", header: "", cell: (i) => <Button size="sm" variant="outline" onClick={() => setMoving(i)}><ArrowDownToLine /> Move stock</Button> },
          ]} />
        </TabsContent>
        <TabsContent value="txns" className="mt-4">
          <DataTable rows={txns?.items} rowKey={(t) => t.id} columns={[
            { key: "d", header: "Date", cell: (t) => fmtDate(t.txnDate) },
            { key: "i", header: "Item", cell: (t) => t.itemName },
            { key: "t", header: "Type", cell: (t) => <StatusBadge status={t.txnType === "RECEIPT" ? "SUCCESS" : t.txnType === "ISSUE" ? "PENDING" : "NORMAL"}>{label(t.txnType)}</StatusBadge> },
            { key: "q", header: "Qty", cell: (t) => <span className={t.quantity < 0 ? "text-rose-600" : "text-patina"}>{t.quantity > 0 ? "+" : ""}{t.quantity} {t.unit}</span> },
            { key: "b", header: "Balance", cell: (t) => t.balanceAfter },
            { key: "r", header: "Ref / reason", cell: (t) => <span className="text-xs">{[t.reference, t.reason].filter(Boolean).join(" · ")}</span>, hideOnMobile: true },
            { key: "u", header: "By", cell: (t) => <span className="text-xs">{t.createdByName} · {fmtDateTime(t.createdAt)}</span>, hideOnMobile: true },
          ]} />
        </TabsContent>
        <TabsContent value="suppliers" className="mt-4">
          <SupplierForm onDone={() => void mutateSup()} />
          <DataTable className="mt-4" rows={suppliers?.items} rowKey={(s) => s.id} columns={[
            { key: "n", header: "Supplier", cell: (s) => s.name },
            { key: "c", header: "Contact", cell: (s) => s.contactPerson },
            { key: "p", header: "Phone", cell: (s) => s.phone },
            { key: "e", header: "Email", cell: (s) => s.email, hideOnMobile: true },
          ]} />
        </TabsContent>
      </Tabs>
      <MoveStock item={moving} onClose={() => setMoving(null)} onDone={refresh} />
      <NewItem open={newItem} suppliers={suppliers?.items ?? []} categories={data?.categories ?? []} onClose={() => setNewItem(false)} onDone={refresh} />
    </Gate>
  );
}

function MoveStock({ item, onClose, onDone }: { item: Item | null; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState("ISSUE");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const res = await api<{ balance: number; lowStock: boolean }>("/inventory/transactions", { body: { itemId: item!.id, txnType: type, quantity: Number(f.get("quantity")), unitCost: f.get("unitCost") ? Number(f.get("unitCost")) : undefined, reference: f.get("reference") || undefined, reason: f.get("reason"), txnDate: f.get("txnDate") } });
      toast.success(`Stock updated: ${res.balance} ${item!.unit} on hand`, { description: res.lowStock ? "Below reorder level — managers have been alerted." : undefined });
      onDone(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {item && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{item.name}</DialogTitle><DialogDescription>On hand: {item.quantity} {item.unit} · reorder at {item.reorderLevel}</DialogDescription></DialogHeader>
            <div className="my-5 grid grid-cols-2 gap-3">
              <Field label="Transaction" className="col-span-2">{() => (
                <Select value={type} onValueChange={setType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="RECEIPT">Receipt (stock in)</SelectItem><SelectItem value="ISSUE">Issue (stock out)</SelectItem><SelectItem value="ADJUSTMENT">Adjustment (±)</SelectItem></SelectContent></Select>
              )}</Field>
              <Field label={type === "ADJUSTMENT" ? "Quantity (+/−)" : "Quantity"}>{(i) => <Input id={i} name="quantity" type="number" step="0.01" required />}</Field>
              {type === "RECEIPT" ? <Field label="Unit cost (₹)">{(i) => <Input id={i} name="unitCost" type="number" step="0.01" defaultValue={item.unitCost} />}</Field> : <Field label="Date">{(i) => <Input id={i} name="txnDate" type="date" max={hotelToday()} defaultValue={hotelToday()} />}</Field>}
              {type === "RECEIPT" && <Field label="Date">{(i) => <Input id={i} name="txnDate" type="date" max={hotelToday()} defaultValue={hotelToday()} />}</Field>}
              <Field label="Reference" hint="GRN / requisition no. — duplicates are rejected">{(i) => <Input id={i} name="reference" />}</Field>
              <Field label="Reason" className="col-span-2">{(i) => <Input id={i} name="reason" required={type === "ADJUSTMENT"} />}</Field>
            </div>
            <DialogFooter><Button type="submit">Record</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewItem({ open, suppliers, categories, onClose, onDone }: { open: boolean; suppliers: Supplier[]; categories: string[]; onClose: () => void; onDone: () => void }) {
  const [category, setCategory] = useState("HOUSEKEEPING");
  const [supplierId, setSupplierId] = useState("");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/inventory/items", { body: { sku: f.get("sku"), name: f.get("name"), category, unit: f.get("unit"), reorderLevel: Number(f.get("reorderLevel")), unitCost: Number(f.get("unitCost")), supplierId: supplierId ? Number(supplierId) : null } });
      toast.success("Item added. Record a receipt to bring stock in.");
      onDone(); onClose();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader><DialogTitle>New stock item</DialogTitle></DialogHeader>
          <div className="my-5 grid grid-cols-2 gap-3">
            <Field label="SKU">{(i) => <Input id={i} name="sku" required />}</Field>
            <Field label="Unit">{(i) => <Input id={i} name="unit" placeholder="pcs, kg…" required />}</Field>
            <Field label="Name" className="col-span-2">{(i) => <Input id={i} name="name" required />}</Field>
            <Field label="Category">{() => (<Select value={category} onValueChange={setCategory}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{categories.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Supplier">{() => (<Select value={supplierId} onValueChange={setSupplierId}><SelectTrigger className="w-full"><SelectValue placeholder="Optional" /></SelectTrigger><SelectContent>{suppliers.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent></Select>)}</Field>
            <Field label="Reorder level">{(i) => <Input id={i} name="reorderLevel" type="number" min={0} required />}</Field>
            <Field label="Unit cost (₹)">{(i) => <Input id={i} name="unitCost" type="number" min={0} step="0.01" required />}</Field>
          </div>
          <DialogFooter><Button type="submit">Add item</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SupplierForm({ onDone }: { onDone: () => void }) {
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try { await api("/inventory/suppliers", { body: Object.fromEntries(f.entries()) }); toast.success("Supplier added"); form.reset(); onDone(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <form onSubmit={submit} className="surface grid gap-2 p-3 sm:grid-cols-[1fr_1fr_10rem_1fr_auto]">
      <Input name="name" placeholder="Supplier name" required /><Input name="contactPerson" placeholder="Contact person" /><Input name="phone" placeholder="Phone" /><Input name="email" type="email" placeholder="Email" />
      <Button type="submit" variant="outline"><Plus /> Add</Button>
    </form>
  );
}
