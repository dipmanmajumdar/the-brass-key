"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Lock, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { LoadingBlock } from "@/components/shared/states";
import { Gate } from "@/components/console/gate";
import { DataTable } from "@/components/console/data-table";
import { api, fetcher } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { label } from "@/lib/format";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

type Role = { key: string; name: string; description: string; permissions: string[]; userCount: number };
type Data = { items: Role[]; permissions: { key: string; description: string }[]; mandatory: { ADMIN: string[] } };

export default function RolesPage() {
  const { refresh, user } = useAuth();
  const { data, mutate } = useSWR<Data>("/roles", fetcher);
  const { data: users, mutate: mutateUsers } = useSWR<{ items: User[] }>("/roles/users", fetcher);
  const [selected, setSelected] = useState("RECEPTIONIST");
  const role = data?.items.find((r) => r.key === selected);
  const [draft, setDraft] = useState<{ key: string; perms: string[] } | null>(null);
  const perms = draft && draft.key === selected ? draft.perms : (role?.permissions ?? []);
  const setPerms = (update: (prev: string[]) => string[]) => setDraft({ key: selected, perms: update(perms) });
  const dirty = role && JSON.stringify([...perms].sort()) !== JSON.stringify([...role.permissions].sort());
  const groups = data ? Object.entries(data.permissions.reduce<Record<string, { key: string; description: string }[]>>((acc, p) => { const g = p.key.split(".")[0]; (acc[g] ??= []).push(p); return acc; }, {})) : [];

  const save = async () => {
    try { await api(`/roles/${selected}`, { method: "PUT", body: { permissions: perms } }); toast.success(`${role?.name} permissions updated — effective within 30 seconds`); setDraft(null); void mutate(); void refresh(); } catch (err) { toast.error((err as Error).message); }
  };
  const assign = async (u: User, roleKey: string) => {
    try { await api("/roles/assign", { body: { userId: u.id, role: roleKey } }); toast.success(`${u.fullName} is now ${label(roleKey)}`); void mutateUsers(); void mutate(); } catch (err) { toast.error((err as Error).message); }
  };

  return (
    <Gate perms={["roles.manage"]}>
      <PageHeader eyebrow="Security" title="Roles & access" description="Role-based access control. Each role grants a set of permissions; the API checks them on every request." />
      {!data ? <LoadingBlock rows={6} /> : (
        <Tabs defaultValue="roles">
          <TabsList><TabsTrigger value="roles">Role permissions</TabsTrigger><TabsTrigger value="users">Staff role assignment</TabsTrigger></TabsList>
          <TabsContent value="roles" className="mt-4 grid gap-5 lg:grid-cols-[16rem_1fr]">
            <ul className="grid content-start gap-1.5">
              {data.items.map((r) => (
                <li key={r.key}>
                  <button onClick={() => setSelected(r.key)} className={cn("w-full rounded-2xl border px-4 py-3 text-left transition-colors", selected === r.key ? "border-ink bg-ink text-white" : "bg-card hover:border-brass/50")}>
                    <p className="font-medium">{r.name}</p>
                    <p className={cn("text-xs", selected === r.key ? "text-white/60" : "text-muted-foreground")}>{r.permissions.length} permissions · {r.userCount} users</p>
                  </button>
                </li>
              ))}
            </ul>
            {role && (
              <section className="surface p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div><h2 className="font-display text-2xl text-ink">{role.name}</h2><p className="text-sm text-muted-foreground">{role.description}</p></div>
                  <Button onClick={save} disabled={!dirty || role.key === "GUEST"}><Save /> Save changes</Button>
                </div>
                {role.key === "GUEST" ? <p className="text-sm text-muted-foreground">Guests use self-service features scoped to their own data and hold no staff permissions.</p> : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {groups.map(([group, list]) => (
                      <div key={group} className="rounded-2xl border p-3">
                        <p className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{group}</p>
                        <div className="grid gap-1.5">
                          {list.map((p) => {
                            const locked = role.key === "ADMIN" && data.mandatory.ADMIN.includes(p.key);
                            return (
                              <label key={p.key} className="flex items-start gap-2 text-sm">
                                <Checkbox className="mt-0.5" checked={perms.includes(p.key)} disabled={locked} onCheckedChange={(c) => setPerms((prev) => (c ? [...prev, p.key] : prev.filter((x) => x !== p.key)))} />
                                <span>{p.description}{locked && <Lock className="ml-1 inline size-3 text-brass-deep" />}<span className="block font-mono text-[0.65rem] text-muted-foreground">{p.key}</span></span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </TabsContent>
          <TabsContent value="users" className="mt-4">
            <DataTable rows={users?.items} rowKey={(u) => u.id} columns={[
              { key: "n", header: "Name", cell: (u) => <div><p className="font-medium">{u.fullName}</p><p className="text-xs text-muted-foreground">{u.email}</p></div> },
              { key: "s", header: "Account", cell: (u) => <StatusBadge status={u.accountStatus} /> },
              { key: "r", header: "Role", cell: (u) => (
                <Select value={u.role} onValueChange={(v) => assign(u, v)} disabled={u.id === user?.id}>
                  <SelectTrigger size="sm" className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>{data.items.filter((r) => r.key !== "GUEST").map((r) => <SelectItem key={r.key} value={r.key}>{r.name}</SelectItem>)}</SelectContent>
                </Select>
              ) },
            ]} />
          </TabsContent>
        </Tabs>
      )}
    </Gate>
  );
}
