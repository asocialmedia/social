import type { ResumeState } from "./app-resume";

export function shouldMountHome(
  visited: boolean,
  focused: boolean,
  presented: boolean,
  resumePath: string | null
): boolean {
  if (visited) {
    return true;
  }
  return focused && (presented || resumePath === null || resumePath === "/");
}

// Keep unrelated snapshots off the critical path. The common stores are
// warmed after presentation for the reader's next navigation.
export function launchCaches(path: string) {
  if (path === "/") {
    return ["home"] as const;
  }
  if (path.startsWith("/posts/")) {
    return ["feed", "post"] as const;
  }
  if (path.startsWith("/users/")) {
    return ["profile"] as const;
  }
  if (path === "/discover") {
    return ["explore"] as const;
  }
  if (path === "/hackernews") {
    return ["hn"] as const;
  }
  return [] as const;
}

// Launch waits for local state only. A broken storage bridge must not hold
// the splash indefinitely, and a late read must never navigate over the user.
export async function prepareStartup(
  tasks: readonly (() => Promise<unknown>)[],
  timeoutMs = 2500
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(tasks.map((task) => Promise.resolve().then(task))),
      // oxlint-disable-next-line promise/avoid-new -- native IO needs a cancellable launch deadline
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function startupDestination(
  currentPath: string,
  resume: ResumeState | null
): string {
  return currentPath === "/" ? (resume?.pathname ?? currentPath) : currentPath;
}

export function resumeHref(resume: ResumeState): string {
  const query = Object.entries(resume.params ?? {})
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`
    )
    .join("&");
  return query ? `${resume.pathname}?${query}` : resume.pathname;
}
