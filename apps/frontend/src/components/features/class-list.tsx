"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ClassMark } from "./class-mark";
import { CopyTextButton } from "./copy-text-button";

export interface ClassListItem {
  id: string;
  name: string;
  subject: string | null;
  enrollmentKey?: string;
  dosen?: { name: string };
  _count: { enrollments: number; assignments: number };
}

const actionLink =
  "inline-flex min-h-9 items-center rounded-md px-3 text-small font-semibold whitespace-nowrap pointer-coarse:min-h-11";

/**
 * Classes as one table: the class (mark, name, subject), its join code for the lecturer, the
 * people and tasks in it, and the actions. Below 768 px each row stacks into a block.
 */
export function ClassList({ classes, isDosen }: { classes: ClassListItem[]; isDosen: boolean }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <table className="w-full border-collapse text-body max-md:block">
        <caption className="sr-only">Daftar kelas</caption>
        <thead className="max-md:hidden">
          <tr className="border-b border-border text-left text-small text-muted-foreground">
            <th scope="col" className="w-[40%] px-4 py-3 font-medium">
              Kelas
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {isDosen ? "Kode gabung" : "Dosen"}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Isi kelas
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Aksi</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {classes.map((c) => (
            <tr
              key={c.id}
              className="border-b border-border last:border-b-0 hover:bg-muted/50 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-2 max-md:px-4 max-md:py-3"
            >
              <td className="px-4 py-3 max-md:w-full max-md:p-0">
                <div className="flex items-center gap-3">
                  <ClassMark classId={c.id} name={c.name} />
                  <div className="min-w-0">
                    <Link
                      href={`/classes/${c.id}`}
                      className="block truncate text-lead font-semibold text-foreground hover:underline"
                    >
                      {c.name}
                    </Link>
                    <span className="block truncate text-small text-muted-foreground">
                      {c.subject || "Mata kuliah"}
                    </span>
                  </div>
                </div>
              </td>
              <td className="px-4 py-3 max-md:p-0">
                {isDosen && c.enrollmentKey ? (
                  <span className="inline-flex items-center gap-1">
                    <span className="font-mono text-body tracking-wider">{c.enrollmentKey}</span>
                    <CopyTextButton text={c.enrollmentKey} label={`kode kelas ${c.name}`} />
                  </span>
                ) : (
                  <span className="text-muted-foreground">{c.dosen?.name || "Dosen"}</span>
                )}
              </td>
              <td className="px-4 py-3 text-muted-foreground tabular-nums max-md:p-0">
                {c._count.enrollments} mahasiswa, {c._count.assignments} tugas
              </td>
              <td className="px-4 py-3 text-right max-md:ml-auto max-md:p-0">
                <div className="inline-flex items-center gap-1">
                  <Link
                    href={`/classes/${c.id}/assignments`}
                    aria-label={`Lihat tugas ${c.name}`}
                    className={`${actionLink} text-primary hover:bg-muted`}
                  >
                    Tugas
                  </Link>
                  <Link
                    href={`/classes/${c.id}`}
                    className={`${actionLink} border border-border bg-card text-foreground hover:bg-muted`}
                  >
                    Buka kelas
                  </Link>
                  {isDosen && (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        aria-label={`Menu kelas ${c.name}`}
                        className="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-11"
                      >
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-44">
                        <DropdownMenuItem render={<Link href={`/classes/${c.id}`} />}>
                          Buka kelas
                        </DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/classes/${c.id}/assignments`} />}>
                          Lihat tugas
                        </DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/classes/${c.id}/rubrics`} />}>
                          Kelola rubrik
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
