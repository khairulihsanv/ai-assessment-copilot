import { AlertTriangle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/shared/utils";

/** Page title row: h1, one line of context, and the page's actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-page text-foreground">{title}</h1>
        {description && <p className="mt-1 text-body text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Nothing to show yet: say why, and what the next real action is. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-start gap-2 px-5 py-8", className)}>
      {Icon && <Icon size={20} className="text-muted-foreground" aria-hidden="true" />}
      <h3 className="text-body font-semibold text-foreground">{title}</h3>
      {children && <p className="max-w-prose text-small text-muted-foreground">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Something failed to load. Announced to screen readers; states the next step. */
export function ErrorState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-xl border border-danger-border bg-danger-bg p-4 text-danger-fg",
        className,
      )}
    >
      <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <h2 className="text-body font-semibold">{title}</h2>
        {children && <p className="mt-0.5 text-small">{children}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}

/** A bordered panel with an optional heading row. Panels have no shadow. */
export function Panel({
  title,
  titleId,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  titleId?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn("min-w-0 rounded-xl border border-border bg-card", className)}
    >
      {title && (
        <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-4 py-2">
          <h2 id={titleId} className="text-body font-semibold text-foreground">
            {title}
          </h2>
          {action}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}
