"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { Spinner } from "./states";

/** Client-side guard. The API enforces authorization independently; this only manages navigation. */
export function RequireAuth({ children, staff = false }: { children: React.ReactNode; staff?: boolean }) {
  const { user, loading, isStaff } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (staff && !isStaff) router.replace("/account");
  }, [loading, user, isStaff, staff, router, pathname]);

  if (loading || !user || (staff && !isStaff)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Loading…
      </div>
    );
  }
  return <>{children}</>;
}
