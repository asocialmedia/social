import { savedLibrary } from "@/lib/posts/saved-library";

export function GET(request: Request) {
  return savedLibrary(request, "amplified");
}
