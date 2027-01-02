"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, KeyRound, LogOut, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useState } from "react";
import {
  ApiClientError,
  apiFetch,
  formatNumber,
  formatRelativeTime,
  roleBadgeClass,
} from "@/lib/format";
import type { AdminUserItem, UserDependencies, UsersListResponse } from "@/lib/types";

type RoleOption = "DOSEN" | "MAHASISWA" | "ADMIN";

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            aria-label="Tutup dialog"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function UsersView() {
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 30;

  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<AdminUserItem | null>(null);
  const [resetUser, setResetUser] = useState<AdminUserItem | null>(null);
  const [deleteUser, setDeleteUser] = useState<AdminUserItem | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<UserDependencies | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Create form state
  const [cName, setCName] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cRole, setCRole] = useState<RoleOption>("DOSEN");
  const [cPassword, setCPassword] = useState("");
  const [cActive, setCActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit form state
  const [eName, setEName] = useState("");
  const [eEmail, setEEmail] = useState("");
  const [eRole, setERole] = useState<RoleOption>("DOSEN");
  const [eActive, setEActive] = useState(true);

  // Reset password state
  const [newPassword, setNewPassword] = useState("");

  const showToast = (kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    setTimeout(() => setToast(null), 4000);
  };

  const qs = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(roleFilter ? { role: roleFilter } : {}),
    ...(activeFilter ? { isActive: activeFilter } : {}),
  }).toString();

  const list = useQuery({
    queryKey: ["admin-users", qs],
    queryFn: () => apiFetch<UsersListResponse>(`/api/admin/users?${qs}`),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-overview"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-activity"] });
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({
          name: cName.trim(),
          email: cEmail.trim().toLowerCase(),
          role: cRole,
          password: cPassword,
          isActive: cActive,
        }),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setCName("");
      setCEmail("");
      setCPassword("");
      setFormError(null);
      invalidate();
      showToast("ok", "Pengguna baru berhasil ditambahkan.");
    },
    onError: (err) => setFormError(err instanceof Error ? err.message : "Gagal membuat pengguna."),
  });

  const updateMut = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { name?: string; email?: string; role?: RoleOption; isActive?: boolean };
    }) =>
      apiFetch(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setEditUser(null);
      setDeleteUser(null);
      setDeleteDeps(null);
      setDeleteError(null);
      setFormError(null);
      invalidate();
      showToast("ok", "Perubahan akun berhasil disimpan.");
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Gagal memperbarui pengguna.";
      setFormError(msg);
      showToast("err", msg);
    },
  });

  const resetMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/admin/users/${resetUser!.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ newPassword }),
      }),
    onSuccess: () => {
      setResetUser(null);
      setNewPassword("");
      setFormError(null);
      invalidate();
      showToast("ok", "Kata sandi diperbarui dan seluruh sesi lama diakhiri.");
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : "Gagal mereset kata sandi."),
  });

  const logoutMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/users/${id}/force-logout`, { method: "POST" }),
    onSuccess: () => {
      invalidate();
      showToast("ok", "Seluruh sesi aktif pengguna telah diakhiri.");
    },
    onError: (err) =>
      showToast("err", err instanceof Error ? err.message : "Gagal melakukan paksa logout."),
  });

  const deleteMut = useMutation({
    mutationFn: ({ id, force }: { id: string; force: boolean }) =>
      apiFetch(`/api/admin/users/${id}${force ? "?force=true" : ""}`, { method: "DELETE" }),
    onSuccess: () => {
      setDeleteUser(null);
      setDeleteDeps(null);
      setDeleteError(null);
      invalidate();
      showToast("ok", "Akun pengguna berhasil dihapus.");
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.status === 409 && err.body.dependencies) {
        setDeleteDeps(err.body.dependencies as UserDependencies);
        setDeleteError(err.message);
      } else {
        setDeleteError(err instanceof Error ? err.message : "Gagal menghapus pengguna.");
      }
    },
  });

  const openEdit = (u: AdminUserItem) => {
    setEditUser(u);
    setEName(u.name);
    setEEmail(u.email);
    setERole(u.role);
    setEActive(u.isActive);
    setFormError(null);
  };

  const summary = list.data?.summary;

  return (
    <div className="space-y-5">
      {toast && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-2.5 text-sm font-medium ${
            toast.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Summary strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total", value: summary?.total },
          { label: "Aktif", value: summary?.active },
          { label: "Nonaktif", value: summary?.inactive },
          { label: "Dosen", value: summary?.dosen },
          { label: "Mahasiswa", value: summary?.mahasiswa },
          { label: "Admin", value: summary?.admin },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {card.label}
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {card.value !== undefined ? formatNumber(card.value) : "—"}
            </p>
          </div>
        ))}
      </div>

      {/* Filters & create button */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="absolute top-3 left-3 text-slate-400" />
          <input
            type="text"
            placeholder="Cari nama atau email pengguna..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
            className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-emerald-500"
          />
        </div>
        <select
          aria-label="Filter role"
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value="">Semua Role</option>
          <option value="DOSEN">DOSEN</option>
          <option value="MAHASISWA">MAHASISWA</option>
          <option value="ADMIN">ADMIN</option>
        </select>
        <select
          aria-label="Filter status aktif"
          value={activeFilter}
          onChange={(e) => {
            setActiveFilter(e.target.value);
            setOffset(0);
          }}
          className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-emerald-500"
        >
          <option value="">Semua Status</option>
          <option value="true">Aktif</option>
          <option value="false">Nonaktif</option>
        </select>
        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setCreateOpen(true);
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-500"
        >
          <Plus size={16} />
          Tambah Pengguna
        </button>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Pengguna</th>
                <th className="px-4 py-3">Role / Status</th>
                <th className="px-4 py-3">Data Akademik</th>
                <th className="px-4 py-3">Login Terakhir</th>
                <th className="px-4 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Memuat daftar pengguna...
                  </td>
                </tr>
              )}
              {!list.isLoading && list.data?.items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada pengguna ditemukan.
                  </td>
                </tr>
              )}
              {list.data?.items.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900">{u.name}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${roleBadgeClass(u.role)}`}
                      >
                        {u.role}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          u.isActive
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-rose-200 bg-rose-50 text-rose-700"
                        }`}
                      >
                        {u.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 tabular-nums">
                    {u.role === "DOSEN"
                      ? `${u.ownedClassesCount} kelas · ${u.gradedCount} nilai`
                      : u.role === "MAHASISWA"
                        ? `${u.enrollmentsCount} kelas · ${u.submissionsCount} kumpul`
                        : "Akun Administrator"}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {formatRelativeTime(u.lastLoginAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        title="Edit pengguna"
                        onClick={() => openEdit(u)}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        title="Reset kata sandi"
                        onClick={() => {
                          setResetUser(u);
                          setNewPassword("");
                          setFormError(null);
                        }}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                      >
                        <KeyRound size={14} />
                      </button>
                      <button
                        type="button"
                        title="Paksa logout semua sesi"
                        onClick={() => {
                          if (window.confirm(`Akhiri semua sesi aktif milik ${u.name}?`)) {
                            logoutMut.mutate(u.id);
                          }
                        }}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-sky-50 hover:text-sky-700"
                      >
                        <LogOut size={14} />
                      </button>
                      <button
                        type="button"
                        title="Hapus pengguna"
                        onClick={() => {
                          setDeleteUser(u);
                          setDeleteDeps(null);
                          setDeleteError(null);
                        }}
                        className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {list.data && list.data.total > limit && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Menampilkan {offset + 1}–{Math.min(offset + limit, list.data.total)} dari{" "}
              {formatNumber(list.data.total)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="rounded border border-slate-200 px-3 py-1 font-medium disabled:opacity-50"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={offset + limit >= list.data.total}
                onClick={() => setOffset(offset + limit)}
                className="rounded border border-slate-200 px-3 py-1 font-medium disabled:opacity-50"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create user modal */}
      {createOpen && (
        <ModalFrame title="Tambah Pengguna Baru" onClose={() => setCreateOpen(false)}>
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              createMut.mutate();
            }}
          >
            {formError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {formError}
              </p>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nama Lengkap</label>
              <input
                type="text"
                required
                minLength={2}
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={cEmail}
                onChange={(e) => setCEmail(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Role</label>
              <select
                value={cRole}
                onChange={(e) => setCRole(e.target.value as RoleOption)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-emerald-500"
              >
                <option value="DOSEN">DOSEN</option>
                <option value="MAHASISWA">MAHASISWA</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Kata Sandi {cRole === "ADMIN" ? "(min. 12 karakter)" : "(min. 8 karakter)"}
              </label>
              <input
                type="password"
                required
                minLength={cRole === "ADMIN" ? 12 : 8}
                value={cPassword}
                onChange={(e) => setCPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={cActive}
                onChange={(e) => setCActive(e.target.checked)}
                className="accent-emerald-600"
              />
              Akun langsung aktif
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={createMut.isPending}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {createMut.isPending ? "Menyimpan..." : "Simpan"}
              </button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Edit user modal */}
      {editUser && (
        <ModalFrame title={`Edit Akun: ${editUser.name}`} onClose={() => setEditUser(null)}>
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              updateMut.mutate({
                id: editUser.id,
                payload: {
                  name: eName.trim(),
                  email: eEmail.trim().toLowerCase(),
                  role: eRole,
                  isActive: eActive,
                },
              });
            }}
          >
            {formError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {formError}
              </p>
            )}
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nama Lengkap</label>
              <input
                type="text"
                required
                minLength={2}
                value={eName}
                onChange={(e) => setEName(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={eEmail}
                onChange={(e) => setEEmail(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Role</label>
              <select
                value={eRole}
                onChange={(e) => setERole(e.target.value as RoleOption)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-emerald-500"
              >
                <option value="DOSEN">DOSEN</option>
                <option value="MAHASISWA">MAHASISWA</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={eActive}
                onChange={(e) => setEActive(e.target.checked)}
                className="accent-emerald-600"
              />
              Akun aktif (menonaktifkan atau mengubah role akan mengakhiri sesi lama)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={updateMut.isPending}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {updateMut.isPending ? "Menyimpan..." : "Simpan Perubahan"}
              </button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Reset password modal */}
      {resetUser && (
        <ModalFrame
          title={`Reset Kata Sandi: ${resetUser.name}`}
          onClose={() => setResetUser(null)}
        >
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              resetMut.mutate();
            }}
          >
            {formError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {formError}
              </p>
            )}
            <p className="text-xs text-slate-600">
              Semua sesi aktif milik <strong>{resetUser.email}</strong> akan otomatis berakhir
              setelah kata sandi diganti.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Kata Sandi Baru{" "}
                {resetUser.role === "ADMIN" ? "(min. 12 karakter)" : "(min. 8 karakter)"}
              </label>
              <input
                type="password"
                required
                minLength={resetUser.role === "ADMIN" ? 12 : 8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetUser(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={resetMut.isPending}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-60"
              >
                {resetMut.isPending ? "Memproses..." : "Reset & Logout Sesi"}
              </button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Delete user modal */}
      {deleteUser && (
        <ModalFrame title={`Hapus Akun: ${deleteUser.name}`} onClose={() => setDeleteUser(null)}>
          <div className="space-y-4">
            {deleteError ? (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle size={14} />
                  Peringatan Data Akademik Terkait
                </p>
                <p>{deleteError}</p>
                {deleteDeps && (
                  <ul className="list-disc space-y-0.5 pl-4">
                    <li>Kelas dimiliki: {deleteDeps.ownedClasses}</li>
                    <li>Pendaftaran kelas: {deleteDeps.enrollments}</li>
                    <li>Pengumpulan tugas: {deleteDeps.submissions}</li>
                    <li>Revisi nilai: {deleteDeps.gradedRevisions}</li>
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Anda yakin ingin menghapus akun <strong>{deleteUser.email}</strong> (
                {deleteUser.role})?
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteUser(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              {deleteDeps && deleteUser.isActive && (
                <button
                  type="button"
                  disabled={updateMut.isPending}
                  onClick={() =>
                    updateMut.mutate({ id: deleteUser.id, payload: { isActive: false } })
                  }
                  className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  Nonaktifkan Akun Saja
                </button>
              )}
              <button
                type="button"
                disabled={deleteMut.isPending}
                onClick={() => deleteMut.mutate({ id: deleteUser.id, force: Boolean(deleteDeps) })}
                className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {deleteDeps ? "Hapus Permanen (force)" : "Hapus Akun"}
              </button>
            </div>
          </div>
        </ModalFrame>
      )}
    </div>
  );
}
