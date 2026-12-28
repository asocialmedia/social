import { lemmyPageNumbers } from "@asm/protocols/contracts";
import { Button } from "@asm/ui/shadui/button";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@asm/ui/shadui/pagination";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function LemmyPagination({
  page,
  lastKnown,
  onChange,
}: {
  page: number;
  lastKnown: number;
  onChange: (page: number) => void;
}) {
  return (
    <Pagination aria-label="Community posts">
      <PaginationContent>
        <PaginationItem>
          <Button
            type="button"
            variant="premium-neutral"
            className="h-9 gap-1 rounded-xl! px-2 sm:px-3"
            disabled={page === 1}
            onClick={() => onChange(page - 1)}
          >
            <ChevronLeft aria-hidden />
            <span className="sr-only sm:not-sr-only">Previous</span>
          </Button>
        </PaginationItem>
        {lemmyPageNumbers(page, lastKnown).map((number) => (
          <PaginationItem key={number}>
            <Button
              type="button"
              className="size-9 rounded-xl! p-0 tabular-nums"
              aria-label={`Page ${number}`}
              aria-current={page === number ? "page" : undefined}
              variant={page === number ? "premium" : "ghost"}
              onClick={() => onChange(number)}
            >
              {number}
            </Button>
          </PaginationItem>
        ))}
        <PaginationItem>
          <Button
            type="button"
            variant="premium-neutral"
            className="h-9 gap-1 rounded-xl! px-2 sm:px-3"
            disabled={page === lastKnown}
            onClick={() => onChange(page + 1)}
          >
            <span className="sr-only sm:not-sr-only">Next</span>
            <ChevronRight aria-hidden />
          </Button>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
