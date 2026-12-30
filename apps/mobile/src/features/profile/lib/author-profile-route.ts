// A local username can contain dots. Only a source actor identifies an external profile.
export function authorProfileRoute(username: string, actor?: string) {
  return actor
    ? ({ pathname: "/external-profile", params: { actor } } as const)
    : ({ pathname: "/users/[username]", params: { username } } as const);
}
