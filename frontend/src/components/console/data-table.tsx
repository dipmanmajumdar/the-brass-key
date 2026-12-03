import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, LoadingBlock } from "@/components/shared/states";
import { cn } from "@/lib/utils";

export type Column<T> = { key: string; header: React.ReactNode; cell: (row: T) => React.ReactNode; className?: string; hideOnMobile?: boolean };

export function DataTable<T>({ rows, columns, rowKey, onRowClick, empty = "Nothing to show", loading, className }: {
  rows: T[] | undefined; columns: Column<T>[]; rowKey: (row: T) => string | number; onRowClick?: (row: T) => void; empty?: string; loading?: boolean; className?: string;
}) {
  if (loading || !rows) return <LoadingBlock rows={5} />;
  if (!rows.length) return <EmptyState title={empty} />;
  return (
    <div className={cn("surface overflow-hidden", className)}>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              {columns.map((c) => (
                <TableHead key={c.key} className={cn("h-10 text-[0.72rem] font-semibold tracking-wide text-muted-foreground uppercase", c.hideOnMobile && "hidden md:table-cell", c.className)}>{c.header}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cn(onRowClick && "cursor-pointer")}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={cn("py-3", c.hideOnMobile && "hidden md:table-cell", c.className)}>{c.cell(r)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
