"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { KeyRound, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/field";
import { PaymentForm, type PaymentInput } from "@/components/shared/payment-form";
import { Spinner } from "@/components/shared/states";
import { cleanPayment } from "@/components/site/reservation-actions";
import { api, ApiError, fetcher } from "@/lib/api";
import { ID_TYPES, idFormat } from "@/lib/constants";
import { addDays, hotelToday, inr, label } from "@/lib/format";
import type { Quote, Reservation, Room, RoomType, User } from "@/lib/types";

type FreeRoom = { id: number; number: string; floor: number; status: string };
const READY = ["VACANT", "INSPECTED", "RESERVED"];

/* ───────────── Check-in an arrival (FR 1.9, 1.10) ───────────── */

export function CheckInDialog({ reservation, onClose, onDone }: { reservation: Reservation | null; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={!!reservation} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        {reservation && <CheckInForm key={reservation.id} reservation={reservation} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function CheckInForm({ reservation, onClose, onDone }: { reservation: Reservation; onClose: () => void; onDone: () => void }) {
  const { data: free } = useSWR<{ items: FreeRoom[] }>(reservation ? `/reservations/${reservation.id}/free-rooms` : null, fetcher);
  const [roomId, setRoomId] = useState(reservation.roomId ? String(reservation.roomId) : "");
  const [useFile, setUseFile] = useState(true);
  const [idType, setIdType] = useState("AADHAAR");
  const [idNumber, setIdNumber] = useState("");
  const [payment, setPayment] = useState<PaymentInput>({ method: "CASH" });
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const due = Math.max(0, reservation.depositRequired - reservation.depositPaid);

  const rooms = (free?.items ?? []).filter((r) => READY.includes(r.status) || String(r.id) === roomId);
  const notReady = (free?.items ?? []).filter((r) => !READY.includes(r.status));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ room: { number: string } }>("/frontdesk/check-in", {
        body: {
          reservationId: reservation.id,
          roomId: Number(roomId),
          ...(useFile ? {} : { idType, idNumber }),
          ...(due > 0 ? { deposit: { ...cleanPayment(payment), amount: due } } : {}),
          remarks,
        },
      });
      toast.success(`${reservation.guestName} checked in to room ${res.room.number}`);
      onDone();
      onClose();
    } catch (err) {
      toast.error((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
          <form onSubmit={submit}>
            <DialogHeader>
              <DialogTitle>Check in {reservation.guestName}</DialogTitle>
              <DialogDescription>{reservation.code} · {reservation.typeName} · {reservation.checkIn} → {reservation.checkOut} · {reservation.adults + reservation.children} guests</DialogDescription>
            </DialogHeader>
            <div className="my-5 grid gap-4">
              <Field label="Room" hint={notReady.length ? `${notReady.length} free room(s) of this type are not ready yet (${notReady.map((r) => `${r.number}: ${label(r.status)}`).join(", ")})` : undefined}>
                {() => (
                  <Select value={roomId} onValueChange={setRoomId}>
                    <SelectTrigger className="w-full"><SelectValue placeholder={free ? (rooms.length ? "Choose a ready room" : "No ready rooms") : "Loading rooms…"} /></SelectTrigger>
                    <SelectContent>{rooms.map((r) => <SelectItem key={r.id} value={String(r.id)}>Room {r.number} · floor {r.floor} · {label(r.status)}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </Field>
              <div className="grid gap-2 rounded-xl border p-3">
                <label className="flex items-center gap-2 text-sm"><Checkbox checked={useFile} onCheckedChange={(v) => setUseFile(v === true)} /> Guest’s ID on file has been verified</label>
                {!useFile && (
                  <div className="grid grid-cols-[9rem_1fr] gap-2">
                    <Select value={idType} onValueChange={setIdType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{ID_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent></Select>
                    <Input placeholder={idFormat(idType)?.example ?? "Document number"} value={idNumber} onChange={(e) => setIdNumber(e.target.value)} required minLength={4} />
                  </div>
                )}
              </div>
              {due > 0 ? (
                <div className="grid gap-3 rounded-xl border border-brass/40 bg-brass-soft/30 p-3">
                  <p className="text-sm">Advance deposit due: <span className="font-semibold">{inr(due, true)}</span></p>
                  <PaymentForm value={payment} onChange={setPayment} allowCash />
                </div>
              ) : (
                <p className="rounded-xl bg-patina-soft px-3 py-2 text-sm text-patina">Deposit of {inr(reservation.depositPaid, true)} already received.</p>
              )}
              <Field label="Remarks (optional)">{(id) => <Input id={id} value={remarks} onChange={(e) => setRemarks(e.target.value)} />}</Field>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || !roomId}>{busy ? <Spinner /> : <KeyRound />} Complete check-in</Button>
            </DialogFooter>
          </form>
  );
}

/* ───────────── Walk-in ───────────── */

export function WalkInDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const today = hotelToday();
  const { data: types } = useSWR<{ items: RoomType[] }>(open ? "/rooms/types" : null, fetcher);
  const { data: rooms } = useSWR<{ items: Room[] }>(open ? "/rooms" : null, fetcher);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [q, setQ] = useState("");
  const { data: guests } = useSWR<{ items: User[] }>(open && mode === "existing" && q.length >= 2 ? `/guests?q=${encodeURIComponent(q)}&pageSize=8` : null, fetcher);
  const [guestId, setGuestId] = useState("");
  const [g, setG] = useState({ fullName: "", email: "", mobile: "" });
  const [roomTypeId, setRoomTypeId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [checkOut, setCheckOut] = useState(addDays(today, 1));
  const [adults, setAdults] = useState(2);
  const [idType, setIdType] = useState("AADHAAR");
  const [idNumber, setIdNumber] = useState("");
  const [payment, setPayment] = useState<PaymentInput>({ method: "CASH" });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!roomTypeId) return;
    api<Quote>("/reservations/quote", { body: { roomTypeId: Number(roomTypeId), checkIn: today, checkOut, adults, children: 0, ratePlan: "FLEXIBLE" } })
      .then(setQuote)
      .catch((e) => { setQuote(null); toast.error((e as Error).message); });
  }, [roomTypeId, checkOut, adults, today]);

  const readyRooms = (rooms?.items ?? []).filter((r) => String(r.roomTypeId) === roomTypeId && ["VACANT", "INSPECTED"].includes(r.status) && !r.current && !r.blocks.length);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api<{ room: { number: string }; temporaryPassword?: string }>("/frontdesk/walk-in", {
        body: {
          ...(mode === "existing" ? { guestId } : { newGuest: { ...g, mobile: g.mobile.replace(/[\s-]/g, "") } }),
          roomTypeId: Number(roomTypeId), roomId: Number(roomId), checkOut, adults, children: 0, idType, idNumber,
          ...(quote ? { deposit: { ...cleanPayment(payment), amount: quote.depositRequired } } : {}),
        },
      });
      toast.success(`Walk-in checked in to room ${res.room.number}`, { description: res.temporaryPassword ? `Guest account created. Temporary password: ${res.temporaryPassword}` : undefined, duration: 15000 });
      onDone();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Walk-in guest</DialogTitle>
            <DialogDescription>Creates the reservation and checks the guest in immediately.</DialogDescription>
          </DialogHeader>
          <div className="my-5 grid gap-4 sm:grid-cols-2">
            <div className="flex gap-1.5 sm:col-span-2">
              {(["new", "existing"] as const).map((m) => (
                <Button key={m} type="button" size="sm" variant={mode === m ? "default" : "outline"} onClick={() => setMode(m)}>{m === "new" ? "New guest" : "Existing guest"}</Button>
              ))}
            </div>
            {mode === "new" ? (
              <>
                <Field label="Full name">{(id) => <Input id={id} value={g.fullName} onChange={(e) => setG({ ...g, fullName: e.target.value })} required />}</Field>
                <Field label="Mobile">{(id) => <Input id={id} value={g.mobile} onChange={(e) => setG({ ...g, mobile: e.target.value })} required />}</Field>
                <Field label="Email" className="sm:col-span-2">{(id) => <Input id={id} type="email" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} required />}</Field>
              </>
            ) : (
              <Field label="Search guest" className="sm:col-span-2">
                {(id) => (
                  <div className="grid gap-2">
                    <Input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or mobile" />
                    <div className="flex flex-wrap gap-1.5">
                      {guests?.items.map((u) => (
                        <Button key={u.id} type="button" size="sm" variant={guestId === u.id ? "default" : "outline"} onClick={() => setGuestId(u.id)}>{u.fullName} · {u.mobile}</Button>
                      ))}
                    </div>
                  </div>
                )}
              </Field>
            )}
            <Field label="Room type">{() => (
              <Select value={roomTypeId} onValueChange={(v) => { setRoomTypeId(v); setRoomId(""); }}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{types?.items.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            )}</Field>
            <Field label="Room" hint={roomTypeId && !readyRooms.length ? "No ready rooms of this type" : undefined}>{() => (
              <Select value={roomId} onValueChange={setRoomId} disabled={!roomTypeId}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{readyRooms.map((r) => <SelectItem key={r.id} value={String(r.id)}>Room {r.number} · {label(r.status)}</SelectItem>)}</SelectContent>
              </Select>
            )}</Field>
            <Field label="Check-out date">{(id) => <Input id={id} type="date" min={addDays(today, 1)} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />}</Field>
            <Field label="Adults">{(id) => <Input id={id} type="number" min={1} max={6} value={adults} onChange={(e) => setAdults(Number(e.target.value))} />}</Field>
            <Field label="ID type">{() => (
              <Select value={idType} onValueChange={setIdType}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{ID_TYPES.map((t) => <SelectItem key={t.v} value={t.v}>{t.l}</SelectItem>)}</SelectContent></Select>
            )}</Field>
            <Field label="ID number">{(id) => <Input id={id} value={idNumber} onChange={(e) => setIdNumber(e.target.value)} required minLength={4} placeholder={idFormat(idType)?.example} />}</Field>
            {quote && (
              <div className="grid gap-3 rounded-xl border border-brass/40 bg-brass-soft/30 p-3 sm:col-span-2">
                <p className="text-sm">Stay total {inr(quote.grandTotal, true)} · deposit due now <span className="font-semibold">{inr(quote.depositRequired, true)}</span></p>
                <PaymentForm value={payment} onChange={setPayment} allowCash />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy || !roomId || (mode === "existing" && !guestId)}>{busy ? <Spinner /> : <UserPlus />} Register & check in</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
