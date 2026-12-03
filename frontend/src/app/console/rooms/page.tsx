"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Lock, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { ROOM_STATUS_DOT, StatusBadge } from "@/components/shared/status-badge";
import { ErrorState, LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { FilterChips } from "@/components/console/toolbar";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { addDays, ago, fmtDate, hotelToday, label } from "@/lib/format";
import type { Room } from "@/lib/types";
import { cn } from "@/lib/utils";

type Block = { id: number; roomNumber: string; blockType: string; startDate: string; endDate: string; reason: string; active: boolean; createdByName: string | null; releasedAt: string | null };

export default function RoomBoardPage() {
  const { can } = useAuth();
  const { data, error, mutate } = useSWR<{ items: Room[]; statuses: string[] }>("/rooms", fetcher, { refreshInterval: 30_000 });
  const { data: blocks, mutate: mutateBlocks } = useSWR<{ items: Block[] }>(can("rooms.block", "rooms.manage") ? "/rooms/blocks/list" : null, fetcher);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Room | null>(null);
  const rooms = data?.items.filter((r) => !filter || r.status === filter) ?? [];
  const floors = [...new Set(rooms.map((r) => r.floor))].sort();
  const counts = Object.fromEntries((data?.statuses ?? []).map((s) => [s, data?.items.filter((r) => r.status === s).length ?? 0]));
  const refresh = () => { void mutate(); void mutateBlocks(); };

  return (
    <Gate perms={["rooms.status", "rooms.manage", "rooms.block"]}>
      <PageHeader eyebrow="Rooms" title="Room board" description="Live operational status of every room. Select a room to change its status, view history or block it." />
      {error ? <ErrorState error={error} /> : !data ? <LoadingBlock rows={6} /> : (
        <Tabs defaultValue="board">
          <TabsList>
            <TabsTrigger value="board">Board</TabsTrigger>
            {blocks && <TabsTrigger value="blocks">Blocks</TabsTrigger>}
          </TabsList>
          <TabsContent value="board" className="mt-4">
            <FilterChips value={filter} onChange={setFilter} options={[{ value: "", label: `All (${data.items.length})` }, ...data.statuses.map((s) => ({ value: s, label: `${label(s)} (${counts[s]})` }))]} />
            <div className="mt-5 grid gap-6">
              {floors.map((f) => (
                <div key={f}>
                  <p className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Floor {f}</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
                    {rooms.filter((r) => r.floor === f).map((r) => (
                      <button key={r.id} onClick={() => setSelected(r)} className={cn("surface group relative overflow-hidden p-4 text-left transition-all hover:-translate-y-0.5 hover:border-brass/50", !r.active && "opacity-50")}>
                        <span className={cn("absolute inset-x-0 top-0 h-1", ROOM_STATUS_DOT[r.status])} />
                        <div className="flex items-start justify-between">
                          <p className="font-display text-3xl leading-none text-ink">{r.number}</p>
                          <span className={cn("mt-1 size-2.5 rounded-full", ROOM_STATUS_DOT[r.status])} />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{r.typeName}</p>
                        <p className="mt-3 text-xs font-medium">{label(r.status)}</p>
                        {r.current && <p className="truncate text-xs text-muted-foreground">{r.current.guest} · to {fmtDate(r.current.check_out, "d MMM")}</p>}
                        {r.blocks.length > 0 && <p className="mt-1 flex items-center gap-1 text-[0.7rem] text-rose-600"><Lock className="size-3" /> {label(r.blocks[0].blockType)} block</p>}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>
          {blocks && (
            <TabsContent value="blocks" className="mt-4">
              <DataTable rows={blocks.items} rowKey={(b) => b.id} empty="No room blocks" columns={[
                { key: "room", header: "Room", cell: (b) => <span className="font-display text-xl">{b.roomNumber}</span> },
                { key: "type", header: "Type", cell: (b) => label(b.blockType) },
                { key: "period", header: "Period", cell: (b) => `${fmtDate(b.startDate, "d MMM")} → ${fmtDate(b.endDate, "d MMM yyyy")}` },
                { key: "reason", header: "Reason", cell: (b) => b.reason, hideOnMobile: true },
                { key: "by", header: "By", cell: (b) => b.createdByName, hideOnMobile: true },
                { key: "status", header: "Status", cell: (b) => <StatusBadge status={b.active ? "ACTIVE" : "CLOSED"}>{b.active ? "Active" : "Released"}</StatusBadge> },
                { key: "act", header: "", cell: (b) => b.active && can("rooms.block") && <Button size="sm" variant="outline" onClick={async () => { try { await api(`/rooms/blocks/${b.id}/release`, { body: {} }); toast.success("Block released"); refresh(); } catch (e) { toast.error((e as Error).message); } }}><Unlock /> Release</Button> },
              ]} />
            </TabsContent>
          )}
        </Tabs>
      )}
      <RoomSheet room={selected} onClose={() => setSelected(null)} onChanged={refresh} />
    </Gate>
  );
}

function RoomSheet({ room, onClose, onChanged }: { room: Room | null; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const { data: history, mutate } = useSWR<{ items: { id: number; fromStatus: string; toStatus: string; reason: string; changedByName: string | null; createdAt: string }[] }>(room ? `/rooms/${room.id}/history` : null, fetcher);
  const [status, setStatus] = useState("");
  const [reason, setReason] = useState("");
  const today = hotelToday();
  const [block, setBlock] = useState({ blockType: "MAINTENANCE", startDate: today, endDate: addDays(today, 1), reason: "" });

  const changeStatus = async () => {
    try {
      await api(`/rooms/${room!.id}/status`, { body: { status, reason } });
      toast.success(`Room ${room!.number} is now ${label(status).toLowerCase()}`);
      setStatus(""); setReason("");
      void mutate(); onChanged(); onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const addBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/rooms/blocks", { body: { ...block, roomId: room!.id } });
      toast.success("Room blocked");
      onChanged(); onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const transitions = (room?.allowedTransitions ?? []).filter((s) => s !== "OCCUPIED");

  return (
    <Sheet open={!!room} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {room && (
          <>
            <SheetHeader>
              <SheetTitle className="font-display text-4xl font-normal">Room {room.number}</SheetTitle>
              <SheetDescription>{room.typeName} · floor {room.floor} · currently <span className="font-medium text-ink">{label(room.status)}</span></SheetDescription>
            </SheetHeader>
            <div className="grid gap-6 px-4 pb-8">
              {room.current && <p className="rounded-xl bg-brass-soft/40 px-3 py-2 text-sm">{label(room.current.status)}: {room.current.guest} ({room.current.code}) until {fmtDate(room.current.check_out)}</p>}
              {can("rooms.status", "rooms.manage") && (
                <div className="grid gap-3 rounded-2xl border p-4">
                  <p className="text-sm font-medium">Change status</p>
                  {room.status === "OCCUPIED" ? <p className="text-sm text-muted-foreground">Occupied rooms are released through check-out at the front desk.</p> : (
                    <>
                      <Select value={status} onValueChange={setStatus}>
                        <SelectTrigger className="w-full"><SelectValue placeholder="New status" /></SelectTrigger>
                        <SelectContent>{transitions.map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}</SelectContent>
                      </Select>
                      <Input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                      <Button onClick={changeStatus} disabled={!status || reason.trim().length < 3}>Update status</Button>
                      <p className="text-xs text-muted-foreground">Only transitions allowed by the room-status rules are offered.</p>
                    </>
                  )}
                </div>
              )}
              {can("rooms.block") && (
                <form onSubmit={addBlock} className="grid gap-3 rounded-2xl border p-4">
                  <p className="text-sm font-medium">Block this room</p>
                  <Select value={block.blockType} onValueChange={(blockType) => setBlock({ ...block, blockType })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{["MAINTENANCE", "HOUSEKEEPING", "VIP", "ADMINISTRATIVE"].map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}</SelectContent>
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="From">{(id) => <Input id={id} type="date" min={today} value={block.startDate} onChange={(e) => setBlock({ ...block, startDate: e.target.value })} />}</Field>
                    <Field label="Until (exclusive)">{(id) => <Input id={id} type="date" min={addDays(block.startDate, 1)} value={block.endDate} onChange={(e) => setBlock({ ...block, endDate: e.target.value })} />}</Field>
                  </div>
                  <Input placeholder="Reason" value={block.reason} onChange={(e) => setBlock({ ...block, reason: e.target.value })} required minLength={3} />
                  <Button type="submit" variant="outline"><Lock /> Block room</Button>
                </form>
              )}
              <div>
                <p className="mb-2 text-sm font-medium">Status history</p>
                <ol className="grid gap-2 border-l pl-4">
                  {history?.items.map((h) => (
                    <li key={h.id} className="text-sm">
                      <p>{label(h.fromStatus)} → <span className="font-medium">{label(h.toStatus)}</span></p>
                      <p className="text-xs text-muted-foreground">{h.reason} · {h.changedByName ?? "System"} · {ago(h.createdAt)}</p>
                    </li>
                  ))}
                  {history && !history.items.length && <li className="text-sm text-muted-foreground">No changes recorded.</li>}
                </ol>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
