import { createContext, memo, useContext } from "react";
import type { ReactNode } from "react";

export const SidebarMotionContext = createContext(false);
export const RightSidebarOpenContext = createContext(false);
// Defaults to true so standalone drawers and callers outside SidebarReveal keep their Back handler.
export const SidebarOpenContext = createContext(true);

function Content({ children }: { children: ReactNode; hold: boolean }) {
  return children;
}

const CommittedContent = memo(
  Content,
  (previous, next) => next.hold || previous.children === next.children
);

// Stores outside this boundary stay live. Reconcile their latest children once
// the slide settles. Key by viewer so a session switch always replaces the rows.
export function SidebarContent({
  children,
  pending = false,
}: {
  children: ReactNode;
  pending?: boolean;
}) {
  const moving = useContext(SidebarMotionContext);
  return (
    <CommittedContent hold={moving || pending}>{children}</CommittedContent>
  );
}
