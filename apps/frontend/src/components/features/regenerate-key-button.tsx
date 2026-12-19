"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getErrorMessage } from "@/shared/utils/api-error";
import { CopyTextButton } from "./copy-text-button";

interface RegenerateKeyButtonProps {
  classId: string;
  initialKey: string;
}

export function RegenerateKeyButton({ classId, initialKey }: RegenerateKeyButtonProps) {
  const router = useRouter();
  const [currentKey, setCurrentKey] = useState(initialKey);
  const [loading, setLoading] = useState(false);

  const handleRegenerate = async () => {
    if (
      !confirm(
        "Apakah Anda yakin ingin membuat kode kelas baru? Mahasiswa yang belum mendaftar tidak akan bisa memakai kode lama.",
      )
    ) {
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/classes/${classId}/regenerate-key`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.enrollmentKey) {
        setCurrentKey(data.enrollmentKey);
        router.refresh();
      } else {
        alert(getErrorMessage(data, "Gagal memperbarui kode kelas"));
      }
    } catch {
      alert("Terjadi kesalahan jaringan");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex items-center gap-1">
      <span id="classEnrollmentKey" className="font-mono text-section font-semibold tracking-wider">
        {currentKey}
      </span>
      <CopyTextButton text={currentKey} label="kode kelas" />
      <button
        type="button"
        onClick={handleRegenerate}
        disabled={loading}
        aria-label="Buat ulang kode kelas"
        title="Buat ulang kode kelas"
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 pointer-coarse:size-11"
      >
        <RefreshCw size={16} className={loading ? "animate-spin" : undefined} aria-hidden="true" />
      </button>
    </div>
  );
}
