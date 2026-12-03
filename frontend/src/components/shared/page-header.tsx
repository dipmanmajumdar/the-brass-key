import { cn } from "@/lib/utils";

export function PageHeader({ eyebrow, title, description, actions, className }: { eyebrow?: string; title: string; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="display text-3xl text-ink sm:text-[2.35rem]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = "default" }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ElementType; tone?: "default" | "brass" | "patina" | "alert" }) {
  return (
    <div className="surface flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <span className="text-[0.8rem] text-muted-foreground">{label}</span>
        {Icon && (
          <span className={cn("flex size-8 items-center justify-center rounded-full",
            tone === "brass" ? "bg-brass-soft text-brass-deep" : tone === "patina" ? "bg-patina-soft text-patina" : tone === "alert" ? "bg-rose-50 text-rose-600" : "bg-muted text-foreground/70")}>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className="display text-[2rem] leading-none text-ink">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
