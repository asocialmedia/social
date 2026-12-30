import { toastGlyph } from "./toast-symbols";

// White silhouettes share the same cutouts at badge and status-bar sizes.
export const notificationGlyphs = {
  ArrowBigUp: toastGlyph("Upvote", false).path,
  AtSign: toastGlyph("AtSign", false).path,
  Captions:
    "M4 3H20Q23 3 23 6V18Q23 21 20 21H4Q1 21 1 18V6Q1 3 4 3ZM4 10H9V12.5H4ZM11 10H20V12.5H11ZM4 14.5H13V17H4ZM15 14.5H20V17H15Z",
  CornerDownRight: "M2 2H7V10Q7 12 9 12H14V6L23 14.5L14 23V17H9Q2 17 2 10Z",
  LayoutGrid: "M2 2H11V11H2ZM13 2H22V11H13ZM2 13H11V22H2ZM13 13H22V22H13Z",
  MessageCircle:
    "M2 11A10 9 0 1 1 7 19L2 22L3 15Q2 13 2 11ZM6 10H8.5V12.5H6ZM11 10H13.5V12.5H11ZM16 10H18.5V12.5H16Z",
  ShieldAlert: toastGlyph("TriangleAlert", true).path,
  Sparkles: toastGlyph("Sparkles", false).path,
  UserPlus: toastGlyph("UserPlus", false).path,
  Users: toastGlyph("Users", false).path,
};
