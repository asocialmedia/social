import type { CommentData } from "@asm/db";
import { replyReportKind } from "@asm/messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import { Ban, Flag, MoreHorizontal, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";

import { SafetyDialog } from "@/components/lazy-safety-dialog";
import { setPopupOpen } from "@/lib/popup-tracker";
import { cn } from "@/lib/utils";

import DeleteCommentDialog from "./delete-comment-dialog";

interface CommentMoreButtonProps {
  own?: boolean;
  controller?: { pending: boolean; delete: () => Promise<boolean> };
  applyDeleted: (comment: CommentData) => void;
  className?: string;
  comment: CommentData;
}

export default function CommentMoreButton({
  own,
  applyDeleted,
  comment,
  className,
  controller,
}: CommentMoreButtonProps) {
  const [safety, setSafety] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const handleOpenChange = useCallback((open: boolean) => {
    setIsOpen(open);
    setPopupOpen(open);
  }, []);

  const handleDeleteClick = useCallback(() => {
    setShowDeleteDialog(true);
    setPopupOpen(true);
  }, []);

  const handleCloseDialog = useCallback(() => {
    setShowDeleteDialog(false);
    setPopupOpen(false);
  }, []);

  return (
    <>
      <DropdownMenu onOpenChange={handleOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            aria-label="Comment options"
            className={cn(
              "pill-3d-hover group text-muted-foreground inline-flex h-8 w-8 items-center justify-center rounded-full border-0 p-0 active:translate-y-px",
              className,
              isOpen ? "opacity-100" : undefined
            )}
            type="button"
          >
            <MoreHorizontal className="size-5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="rounded-2xl! p-2">
          {own ? (
            <DropdownMenuItem
              className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
              onClick={handleDeleteClick}
            >
              <Trash2 className="size-4" />
              Delete
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem
                className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
                onSelect={() => setSafety("report")}
              >
                <Flag className="size-4" />
                Report reply
              </DropdownMenuItem>
              {comment.user ? (
                <DropdownMenuItem
                  className="pill-3d-hover gap-3 rounded-lg px-2 py-2"
                  onSelect={() => setSafety("block")}
                >
                  <Ban className="size-4" />
                  Block author
                </DropdownMenuItem>
              ) : null}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {safety ? (
        <SafetyDialog
          block={safety === "block"}
          close={() => setSafety(null)}
          target={{
            kind: replyReportKind(comment.id, comment.postId),
            id: comment.id,
            label: comment.content.slice(0, 100),
            account: comment.user ?? undefined,
            authorId: comment.user?.id,
          }}
        />
      ) : null}
      <DeleteCommentDialog
        controller={controller}
        applyDeleted={applyDeleted}
        comment={comment}
        onClose={handleCloseDialog}
        open={showDeleteDialog}
      />
    </>
  );
}
