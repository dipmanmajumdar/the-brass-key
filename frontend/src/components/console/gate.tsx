"use client";

import { ShieldAlert } from "lucide-react";
import { EmptyState } from "@/components/shared/states";
import { useAuth } from "@/lib/auth";

/** Shows the page only if the user holds one of the permissions (the API enforces this too). */
export function Gate({ perms, children }: { perms: string[]; children: React.ReactNode }) {
  const { can } = useAuth();
  if (!can(...perms)) {
    return (
      <EmptyState icon={ShieldAlert} title="You don't have access to this area" className="mt-10">
        Your role does not include the permission needed here. An administrator can grant it from Roles & access.
      </EmptyState>
    );
  }
  return <>{children}</>;
}
