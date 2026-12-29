// Keep the two mobile menus in the same order.
export const profileNavigation = [
  { label: "Profile", icon: "UserRound", href: null },
  { label: "Bookmarks", icon: "Bookmark", href: "/bookmarks" },
  { label: "Messages", icon: "MessagesSquare", href: "/messages" },
  { label: "Communities", icon: "Users", href: "/communities" },
] as const;
