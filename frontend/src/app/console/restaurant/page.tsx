"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { ChefHat, Leaf, Minus, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { PaymentForm, type PaymentInput } from "@/components/shared/payment-form";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { cleanPayment } from "@/components/site/reservation-actions";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { ago, inr, label } from "@/lib/format";
import type { MenuItem } from "@/lib/types";

type Order = { id: number; code: string; orderType: string; tableNumber: string | null; roomNumber: string | null; guestName: string; subtotal: number; taxTotal: number; total: number; status: string; billing: string; paymentStatus: string; notes: string; createdAt: string; items: { id: number; name: string; quantity: number; amount: number }[] };
const NEXT: Record<string, string> = { PLACED: "PREPARING", PREPARING: "READY", READY: "SERVED" };

export default function RestaurantPage() {
  const [filter, setFilter] = useState("PLACED,PREPARING,READY");
  const { data, mutate } = useSWR<{ items: Order[] }>(`/restaurant/orders${filter ? `?status=${filter}` : ""}`, fetcher, { refreshInterval: 20_000 });
  const { data: menu, mutate: mutateMenu } = useSWR<{ items: MenuItem[]; categories: string[] }>("/restaurant/menu?all=1", fetcher);
  const [paying, setPaying] = useState<Order | null>(null);
  const [editing, setEditing] = useState<Partial<MenuItem> | null>(null);

  const advance = async (o: Order, status: string) => {
    try { await api(`/restaurant/orders/${o.id}/status`, { body: { status } }); toast.success(`${o.code}: ${label(status)}${status === "SERVED" && o.billing === "ROOM_CHARGE" ? " · posted to room bill" : ""}`); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <Gate perms={["restaurant.manage"]}>
      <PageHeader eyebrow="Brass & Bloom" title="Restaurant" description="Dine-in and in-room dining orders. Room-charge orders post to the guest folio when served." />
      <Tabs defaultValue="orders">
        <TabsList>
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="new">New order</TabsTrigger>
          <TabsTrigger value="menu">Menu</TabsTrigger>
        </TabsList>
        <TabsContent value="orders" className="mt-4">
          <FilterChips value={filter} onChange={setFilter} options={[{ value: "PLACED,PREPARING,READY", label: "Kitchen queue" }, { value: "SERVED", label: "Served" }, { value: "CANCELLED", label: "Cancelled" }, { value: "", label: "All" }]} />
          {!data ? <LoadingBlock /> : !data.items.length ? <EmptyState icon={ChefHat} title="No orders here" className="mt-4" /> : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {data.items.map((o) => (
                <article key={o.id} className="surface flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-display text-2xl leading-none text-ink">{o.orderType === "ROOM_SERVICE" ? `Room ${o.roomNumber}` : `Table ${o.tableNumber}`}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{o.code} · {o.guestName || "Guest"} · {ago(o.createdAt)}</p>
                    </div>
                    <StatusBadge status={o.status} />
                  </div>
                  <ul className="mt-3 grid gap-0.5 text-sm">{o.items.map((i) => <li key={i.id} className="flex justify-between"><span>{i.quantity} × {i.name}</span><span className="text-muted-foreground tabular-nums">{inr(i.amount)}</span></li>)}</ul>
                  {o.notes && <p className="mt-2 text-xs text-amber-700">Note: {o.notes}</p>}
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                    <span className="text-sm font-medium tabular-nums">{inr(o.total, true)}</span>
                    <StatusBadge status={o.paymentStatus} />
                    <span className="ml-auto flex gap-1.5">
                      {NEXT[o.status] && <Button size="sm" onClick={() => advance(o, NEXT[o.status])}>{label(NEXT[o.status])}</Button>}
                      {!["SERVED", "CANCELLED"].includes(o.status) && o.paymentStatus !== "PAID" && <Button size="sm" variant="ghost" onClick={() => advance(o, "CANCELLED")}>Cancel</Button>}
                      {o.billing === "DIRECT" && o.paymentStatus === "UNPAID" && o.status !== "CANCELLED" && <Button size="sm" variant="brass" onClick={() => setPaying(o)}>Take payment</Button>}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="new" className="mt-4"><Pos menu={menu?.items ?? []} onDone={() => void mutate()} /></TabsContent>
        <TabsContent value="menu" className="mt-4">
          <div className="mb-3 flex justify-end"><Button size="sm" onClick={() => setEditing({ category: "MAINS", available: true, vegetarian: false })}><Plus /> Menu item</Button></div>
          <DataTable rows={menu?.items} rowKey={(m) => m.id} columns={[
            { key: "n", header: "Dish", cell: (m) => <div><p className="flex items-center gap-1.5 font-medium">{m.name}{m.vegetarian && <Leaf className="size-3.5 text-patina" />}</p><p className="max-w-80 truncate text-xs text-muted-foreground">{m.description}</p></div> },
            { key: "c", header: "Category", cell: (m) => label(m.category), hideOnMobile: true },
            { key: "p", header: "Price", cell: (m) => inr(m.price) },
            { key: "a", header: "Available", cell: (m) => <Switch checked={m.available} onCheckedChange={async (available) => { try { await api(`/restaurant/menu/${m.id}`, { method: "PATCH", body: { available } }); void mutateMenu(); } catch (e) { toast.error((e as Error).message); } }} /> },
            { key: "e", header: "", cell: (m) => <Button size="sm" variant="ghost" onClick={() => setEditing(m)}><Pencil /></Button> },
          ]} />
        </TabsContent>
      </Tabs>
      <PayOrder order={paying} onClose={() => setPaying(null)} onDone={() => void mutate()} />
      <MenuDialog item={editing} categories={menu?.categories ?? []} onClose={() => setEditing(null)} onDone={() => void mutateMenu()} />
    </Gate>
  );
}

function Pos({ menu, onDone }: { menu: MenuItem[]; onDone: () => void }) {
  const { data: stays } = useSWR<{ items: { id: string; roomNumber: string; guestName: string }[] }>("/frontdesk/stays", fetcher);
  const [type, setType] = useState<"DINE_IN" | "ROOM_SERVICE">("DINE_IN");
  const [table, setTable] = useState("");
  const [stayId, setStayId] = useState("");
  const [billing, setBilling] = useState<"DIRECT" | "ROOM_CHARGE">("DIRECT");
  const [guestName, setGuestName] = useState("");
  const [cart, setCart] = useState<Record<number, number>>({});
  const lines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, q]) => ({ m: menu.find((x) => x.id === Number(id))!, q })).filter((l) => l.m);
  const subtotal = lines.reduce((a, l) => a + l.m.price * l.q, 0);
  const place = async () => {
    try {
      await api("/restaurant/orders", { body: { orderType: type, tableNumber: type === "DINE_IN" ? table : null, stayId: stayId || null, guestName, billing: type === "ROOM_SERVICE" ? "ROOM_CHARGE" : billing, items: lines.map((l) => ({ menuItemId: l.m.id, quantity: l.q, unitPrice: l.m.price })) } });
      toast.success("Order sent to the kitchen");
      setCart({}); setTable(""); setGuestName("");
      onDone();
    } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_20rem]">
      <div className="surface grid max-h-[34rem] gap-1 overflow-y-auto p-3">
        {menu.filter((m) => m.available).map((m) => (
          <div key={m.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-muted/50">
            <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
            <span className="text-sm text-muted-foreground tabular-nums">{inr(m.price)}</span>
            <Button size="icon-xs" variant="outline" onClick={() => setCart((c) => ({ ...c, [m.id]: Math.max(0, (c[m.id] ?? 0) - 1) }))} aria-label="Less"><Minus /></Button>
            <span className="w-5 text-center text-sm tabular-nums">{cart[m.id] ?? 0}</span>
            <Button size="icon-xs" variant="outline" onClick={() => setCart((c) => ({ ...c, [m.id]: (c[m.id] ?? 0) + 1 }))} aria-label="More"><Plus /></Button>
          </div>
        ))}
      </div>
      <div className="surface grid content-start gap-3 p-4">
        <div className="flex gap-1.5">
          <Button size="sm" variant={type === "DINE_IN" ? "default" : "outline"} onClick={() => setType("DINE_IN")}>Dine-in</Button>
          <Button size="sm" variant={type === "ROOM_SERVICE" ? "default" : "outline"} onClick={() => setType("ROOM_SERVICE")}>Room service</Button>
        </div>
        {type === "DINE_IN" && <Input placeholder="Table (e.g. T4)" value={table} onChange={(e) => setTable(e.target.value)} />}
        {type === "DINE_IN" && (
          <Select value={billing} onValueChange={(v) => setBilling(v as typeof billing)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="DIRECT">Pay at table</SelectItem><SelectItem value="ROOM_CHARGE">Charge to a room</SelectItem></SelectContent></Select>
        )}
        {(type === "ROOM_SERVICE" || billing === "ROOM_CHARGE") ? (
          <Select value={stayId} onValueChange={setStayId}><SelectTrigger className="w-full"><SelectValue placeholder="In-house guest" /></SelectTrigger>
            <SelectContent>{stays?.items.map((s) => <SelectItem key={s.id} value={s.id}>Room {s.roomNumber} · {s.guestName}</SelectItem>)}</SelectContent></Select>
        ) : <Input placeholder="Guest name (optional)" value={guestName} onChange={(e) => setGuestName(e.target.value)} />}
        <ul className="grid gap-1 text-sm">{lines.map((l) => <li key={l.m.id} className="flex justify-between"><span>{l.q} × {l.m.name}</span><span className="tabular-nums">{inr(l.m.price * l.q)}</span></li>)}</ul>
        <div className="flex justify-between border-t pt-2 text-sm font-medium"><span>Subtotal (+5% GST)</span><span>{inr(subtotal)}</span></div>
        <Button onClick={place} disabled={!lines.length}>Send to kitchen</Button>
      </div>
    </div>
  );
}

function PayOrder({ order, onClose, onDone }: { order: Order | null; onClose: () => void; onDone: () => void }) {
  const [payment, setPayment] = useState<PaymentInput>({ method: "CASH" });
  const pay = async () => {
    try { await api(`/restaurant/orders/${order!.id}/pay`, { body: cleanPayment(payment) }); toast.success("Payment received"); onDone(); onClose(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!order} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {order && (
          <>
            <DialogHeader><DialogTitle>Settle {order.code} · {inr(order.total, true)}</DialogTitle></DialogHeader>
            <PaymentForm value={payment} onChange={setPayment} allowCash />
            <DialogFooter><Button onClick={pay}>Take {inr(order.total, true)}</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MenuDialog({ item, categories, onClose, onDone }: { item: Partial<MenuItem> | null; categories: string[]; onClose: () => void; onDone: () => void }) {
  const [category, setCategory] = useState("");
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: f.get("name"), category: category || item?.category, description: f.get("description"), price: Number(f.get("price")), vegetarian: f.get("veg") === "on", available: f.get("available") === "on" };
    try { await api(item?.id ? `/restaurant/menu/${item.id}` : "/restaurant/menu", { method: item?.id ? "PATCH" : "POST", body }); toast.success("Menu saved"); onDone(); onClose(); } catch (err) { toast.error((err as Error).message); }
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => { if (!o) { onClose(); setCategory(""); } }}>
      <DialogContent className="sm:max-w-md">
        {item && (
          <form onSubmit={submit}>
            <DialogHeader><DialogTitle>{item.id ? "Edit dish" : "New dish"}</DialogTitle></DialogHeader>
            <div className="my-5 grid grid-cols-2 gap-3">
              <Field label="Name" className="col-span-2">{(i) => <Input id={i} name="name" defaultValue={item.name} required />}</Field>
              <Field label="Category">{() => (<Select value={category || item.category} onValueChange={setCategory}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{categories.map((c) => <SelectItem key={c} value={c}>{label(c)}</SelectItem>)}</SelectContent></Select>)}</Field>
              <Field label="Price (₹)">{(i) => <Input id={i} name="price" type="number" min={1} defaultValue={item.price} required />}</Field>
              <Field label="Description" className="col-span-2">{(i) => <Input id={i} name="description" defaultValue={item.description} />}</Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="veg" defaultChecked={item.vegetarian} className="accent-[var(--patina)]" /> Vegetarian</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="available" defaultChecked={item.available} className="accent-[var(--brass)]" /> Available</label>
            </div>
            <DialogFooter><Button type="submit">Save</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
