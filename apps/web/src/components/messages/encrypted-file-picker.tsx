"use client";

import { FileCheck2, Upload, X } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { cn } from "@/lib/utils";

function formatFileSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function EncryptedFilePicker({
  accept = ".age",
  disabled = false,
  file,
  label,
  onClear,
  onSelect,
  resetAfterSelect = false,
}: {
  accept?: string;
  disabled?: boolean;
  file?: File;
  label: ReactNode;
  onClear?: () => void;
  onSelect: (file: File | undefined) => void;
  resetAfterSelect?: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const badgeLabel = accept.replace(/^\./, "").toUpperCase();
  const hasFile = Boolean(file);
  const showClear = hasFile && Boolean(onClear) && !disabled;

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <label
          className={cn(
            "block space-y-1.5",
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
          )}
        >
          <span className="text-foreground flex items-center gap-1.5 text-xs font-medium">
            {label}
          </span>
          <span className="relative block">
            <input
              accept={accept}
              className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              disabled={disabled}
              type="file"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (resetAfterSelect) {
                  event.target.value = "";
                }
                onSelect(chosen);
              }}
              onDragLeave={() => setDragging(false)}
              onDragOver={(event) => {
                if (disabled) {
                  return;
                }
                event.preventDefault();
                setDragging(true);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (disabled) {
                  return;
                }
                const [dropped] = event.dataTransfer.files;
                if (dropped) {
                  onSelect(dropped);
                }
              }}
            />
            <span
              className={cn(
                "group flex h-10 w-full items-center gap-2.5 rounded-xl px-1.5 transition-colors",
                "peer-focus-visible:outline-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2",
                showClear ? "pr-9" : "pr-2.5",
                dragging || hasFile
                  ? "well-3d-current"
                  : "well-3d peer-hover:border-foreground/20"
              )}
            >
              <span className="chip-3d-raised text-foreground flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors peer-hover:brightness-105">
                {hasFile ? (
                  <FileCheck2
                    aria-hidden="true"
                    className="text-primary size-3.5"
                  />
                ) : (
                  <Upload aria-hidden="true" className="size-3.5" />
                )}
                {hasFile ? "Replace" : "Choose file"}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-xs",
                  hasFile
                    ? "text-foreground font-mono font-medium"
                    : "text-muted-foreground"
                )}
              >
                {dragging && !hasFile
                  ? "Drop file here"
                  : (file?.name ?? "No file chosen")}
              </span>
              {file ? (
                <span className="text-muted-foreground shrink-0 font-mono text-[10px]">
                  {formatFileSize(file.size)}
                </span>
              ) : (
                <span className="chip-3d-raised text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium">
                  .{badgeLabel.toLowerCase()}
                </span>
              )}
            </span>
          </span>
        </label>
        {showClear ? (
          <button
            aria-label="Remove selected file"
            className="chip-3d-raised text-muted-foreground hover:text-foreground absolute right-2 bottom-2 z-20 flex size-6 cursor-pointer items-center justify-center rounded-lg transition-colors"
            type="button"
            onClick={onClear}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
