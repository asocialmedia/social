import { SafetyFailureError } from "./safety-error";

export const SAFETY_EVIDENCE_LIFETIME = 30 * 86_400_000;

export const queueFilters = [
  "All reports",
  "Global posts",
  "Unassigned",
  "Assigned to me",
  "Pending review",
  "Under review",
  "Escalated",
  "High priority",
  "Resolved",
  "Dismissed",
  "Appeals",
  "Community reports",
  "External networks",
] as const;
export const queueTargets = [
  "account",
  "post",
  "communityPost",
  "reply",
  "externalReply",
  "worldReply",
  "gust",
  "message",
  "chat",
  "community",
  "did",
  "at",
] as const;
export const queueAges = [
  "Any time",
  "Past day",
  "Past week",
  "Over a week",
] as const;
export type QueueFilter = (typeof queueFilters)[number];
export const reasons: Record<string, string[]> = {
  Spam: [
    "Advertising and unsolicited promotion",
    "Bot activity",
    "Platform manipulation",
    "Other spam",
  ],
  "Scams and fraud": [
    "Malicious links and phishing",
    "Financial fraud",
    "Impersonation",
  ],
  "Harassment and bullying": [
    "Targeted abuse",
    "Unwanted contact",
    "Hate speech",
  ],
  "Threats and violence": [
    "Threats or incitement",
    "Graphic violence",
    "Dangerous or illegal activity",
  ],
  "Sexual content": [
    "Non-consensual intimate content",
    "Unwanted sexual content",
  ],
  "Child safety": ["Exploitation or grooming", "Other child safety concerns"],
  "Self-harm and suicide": ["Immediate concern", "Promotion of self-harm"],
  Privacy: ["Doxxing", "Other privacy violations"],
  "Copyright and intellectual property": ["Copyright", "Trademark"],
  "Misleading information": ["Deceptive media", "False claims"],
  "Community rules": ["Rule violation"],
  Other: ["Other concern"],
};
export function replyReportKind(id: string, postId: string) {
  if (id.startsWith("at://") || id.startsWith("https://")) {
    return "external";
  }
  if (postId.startsWith("world:")) {
    return "worldReply";
  }
  return postId.startsWith("at://") || postId.startsWith("https://")
    ? "externalReply"
    : "reply";
}
export function reportReasons(kind: string) {
  return Object.keys(reasons).filter(
    (key) =>
      key !== "Community rules" ||
      kind === "community" ||
      kind === "communityPost" ||
      kind === "chat"
  );
}
export function validReason(kind: string, category: string, detail: string) {
  return (
    reportReasons(kind).includes(category) &&
    reasons[category]?.includes(detail)
  );
}
export const restrictionActions = [
  "restrictPosting",
  "restrictComments",
  "restrictMessaging",
  "restrictCommunity",
] as const;
export type RestrictionAction = (typeof restrictionActions)[number];
export const restrictionLifetime = 7 * 86_400_000;
export function isRestriction(action: string): action is RestrictionAction {
  return restrictionActions.some((value) => value === action);
}
function actionLabel(action: string) {
  if (action === "sensitive") {
    return "Label sensitive content";
  }
  if (action === "lockReplies") {
    return "Lock replies";
  }
  if (action === "hideLocal") {
    return "Hide on Asocialmedia";
  }
  if (action === "restoreLocal") {
    return "Restore on Asocialmedia";
  }
  if (action === "escalateAppeal") {
    return "Escalate appeal to an administrator";
  }
  if (action === "requestContext") {
    return "Request more context";
  }
  if (action === "provideContext") {
    return "Respond to reviewer";
  }
  if (action === "assign") {
    return "Assign moderator";
  }
  if (action === "note") {
    return "Add internal note";
  }
  const labels: Record<RestrictionAction, string> = {
    restrictPosting: "Restrict posting",
    restrictComments: "Restrict replies and comments",
    restrictMessaging: "Restrict messaging",
    restrictCommunity: "Restrict community posting and chat",
  };
  return isRestriction(action)
    ? `${labels[action]} for 7 days`
    : action.charAt(0).toUpperCase() + action.slice(1);
}
export interface SafetyRow {
  communityOnly?: boolean;
  communityName?: string;
  subjectId?: string;
  relatedCount?: number;
  recentCount?: number;
  restriction?: string;
  expiresAt?: string;
  decidedAt?: string;
  history?: { action: string; createdAt: string }[];
  id: string;
  version: number;
  status: string;
  category: string;
  target: string;
  createdAt: string;
  detail?: string;
  explanation?: string;
  decision?: string | null;
  assignedToMe?: boolean;
  canReassign?: boolean;
  canEscalateAppeal?: boolean;
  canRestrict?: boolean;
  internalNotes?: string[];
  assignedTo?: string | null;
  appeal?: string;
  question?: string;
  response?: string;
  outcome?: string;
}
export function caseActions(
  row: Pick<
    SafetyRow,
    | "target"
    | "status"
    | "question"
    | "response"
    | "assignedToMe"
    | "communityOnly"
    | "canReassign"
    | "canEscalateAppeal"
    | "canRestrict"
  >,
  view: string
) {
  if (view === "account") {
    if (
      row.status === "restricted" ||
      row.status === "warned" ||
      row.status === "labeled" ||
      row.status === "locked" ||
      row.status === "removed"
    ) {
      return ["appeal"];
    }
    if (row.status !== "appealed") {
      return [];
    }
    return row.question && !row.response
      ? ["provideContext", "withdraw"]
      : ["withdraw"];
  }
  if (view !== "queue") {
    return [];
  }
  if (row.communityOnly) {
    if (row.status === "pending") {
      return ["claim"];
    }
    if (row.status !== "reviewing" || !row.assignedToMe) {
      return [];
    }
    return [
      "release",
      "escalate",
      "dismiss",
      ...(/^(?:communityPost|gust):/u.test(row.target)
        ? ["lockReplies", "remove"]
        : []),
    ];
  }
  switch (row.status) {
    case "pending":
    case "escalated": {
      return ["claim", "assign"];
    }
    case "reviewing": {
      if (row.assignedToMe === false) {
        return row.canReassign ? ["assign"] : [];
      }
      const choices = ["release", "assign", "note", "escalate", "dismiss"];
      if (
        !row.target.startsWith("https://") &&
        !row.target.startsWith("at://") &&
        !row.target.startsWith("did:")
      ) {
        choices.push("warn");
        if (row.canRestrict !== false) {
          choices.push(...restrictionActions);
        }
      }
      if (/^(?:post|gust|communityPost):/u.test(row.target)) {
        choices.push("remove", "lockReplies", "sensitive");
      }
      if (
        row.canRestrict !== false &&
        /^(?:https:\/\/|at:\/\/|did:)/u.test(row.target)
      ) {
        choices.push("hideLocal");
      }
      return choices;
    }
    case "hidden": {
      return row.canRestrict === false ? [] : ["restoreLocal"];
    }
    case "dismissed": {
      return ["reopen"];
    }
    case "appealed": {
      return [
        ...(row.question ? [] : ["requestContext"]),
        ...(row.canEscalateAppeal ? ["escalateAppeal"] : []),
        "accept",
        "reject",
      ];
    }
    default: {
      return [];
    }
  }
}

export interface SafetyIdentity {
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
}
export function blockPresentation(
  account: SafetyIdentity,
  mode: "block" | "unblock" | "blocked",
  external = false
) {
  let handle = account.username ?? "";
  if (handle && !handle.startsWith("did:")) {
    handle = `@${handle}`;
  }
  const name = account.displayName?.trim() || handle || "this account";
  const subject = handle || name;
  const blocking = mode === "block";
  const complete = mode === "blocked";
  const localEffects = blocking
    ? [
        "Neither of you can send direct messages.",
        "You’ll unfollow each other. Unblocking won’t restore follows.",
        "You’ll both stay in shared groups.",
      ]
    : [
        "You can message each other again unless another block applies.",
        "Previous follows and revoked message keys won’t be restored.",
      ];
  const action = blocking ? "Block" : "Unblock";
  return {
    account,
    mode,
    action,
    title: complete ? "Account blocked" : `${action} ${subject}?`,
    subtitle: name === subject ? "" : name,
    description: complete
      ? `You can unblock ${subject} in Blocked accounts.`
      : "They won’t be notified.",
    effects: external
      ? [
          blocking
            ? "Hide this author from discovery and search on Asocialmedia."
            : "This author can appear in discovery and search again.",
          blocking
            ? "You’ll stop following them here. Your Bluesky account won’t change."
            : "Previous follows won’t be restored. Your Bluesky account won’t change.",
        ]
      : localEffects,
  };
}
interface NearbyText {
  id: string;
  text: string;
  position: "previous" | "next";
}

export function nearbyMessageText(
  rows: readonly {
    id: string;
    senderId: string | null;
    deletedAt?: unknown;
    expiresAt?: unknown;
  }[],
  selectedId: string,
  read: (id: string) => string | undefined
): NearbyText[] {
  const index = rows.findIndex((row) => row.id === selectedId);
  const selected = rows[index];
  if (!selected?.senderId || selected.expiresAt || selected.deletedAt) {
    return [];
  }
  const choices: NearbyText[] = [];
  for (const offset of [-1, 1]) {
    const row = rows[index + offset];
    if (
      !row ||
      row.senderId !== selected.senderId ||
      row.deletedAt ||
      row.expiresAt ||
      row.id === selectedId
    ) {
      continue;
    }
    const text = read(row.id);
    if (text && text.length <= 1000) {
      choices.push({
        id: row.id,
        text,
        position: offset === -1 ? "previous" : "next",
      });
    }
  }
  return choices;
}
export interface SafetyTarget {
  platformBan?: boolean;
  membership?: { slug: string; onLeave: () => void };
  onProfileBlockChange?: (id: string, active: boolean) => void;
  nearby?: NearbyText[];
  account?: SafetyIdentity;
  id: string;
  kind: string;
  label: string;
  evidence?: string;
  authorId?: string;
}
interface BlockedProfile {
  username: string;
  id: string;
  displayName: string;
  blockedAt: string;
  avatarUrl?: string | null;
}
interface ManagedAccount extends SafetyIdentity {
  id: string;
  username: string;
  displayName: string;
  role: string;
  banned: boolean;
  safetyVersion: number;
}
const managementLabels: Record<string, string> = {
  user: "Remove staff access",
  safety_moderator: "Appoint moderator",
  safety_reviewer: "Appoint appeals reviewer",
  suspend: "Suspend platform access",
  reinstate: "Reinstate platform access",
};
function queueTitle(local?: boolean) {
  return local ? "Community review" : "Review queue";
}
function roleName(account: ManagedAccount) {
  if (account.banned) {
    return "Suspended";
  }
  if (account.role === "safety_moderator") {
    return "Moderator";
  }
  return account.role === "safety_reviewer" ? "Appeals reviewer" : "Member";
}
interface Result {
  admin?: boolean;
  communityOnly?: boolean;
  accounts?: ManagedAccount[];
  changes?: { createdAt: string; action: string; reason: string }[];
  membership?: { status: string } | null;
  blocked?: boolean;
  blockedUsers?: BlockedProfile[];
  version?: number;
  evidence?: string;
  id?: string;
  ok?: boolean;
  status?: string;
  cursor?: string;
  staff?: boolean;
  rows?: SafetyRow[];
}
const staffHints: Record<string, string> = {
  safety_moderator: "Review routine reports and moderate content",
  safety_reviewer: "Review appeals independently",
  user: "Return assigned cases to the queue",
  suspend: "Revoke sessions and prevent sign-in",
  reinstate: "Allow sign-in without restoring staff access",
};
interface Control {
  managementAction?: string;
  hint?: string;
  row?: SafetyRow;
  managed?: ManagedAccount;
  account?: BlockedProfile;
  label: string;
  press: () => void;
  destructive?: boolean;
  primary?: boolean;
}
export function safetyTargetName(target: string) {
  const names: Record<string, string> = {
    account: "Account",
    post: "Post",
    gust: "Gust",
    reply: "Reply",
    communityPost: "Community post",
    community: "Community",
    chat: "Community chat",
    message: "Private message",
    externalReply: "Reply on Bluesky",
    worldReply: "Reply on World",
    at: "Bluesky post",
    external: "Bluesky post",
    did: "Bluesky account",
  };
  return names[target.split(":")[0]] ?? "Content";
}
export interface SafetyScreen {
  empty?: { title: string; description: string };
  identity?: ManagedAccount & { badge: string };
  activity?: { label: string; date: string; reason: string }[];
  maxLength?: number;
  step?: number;
  preview?: string;
  navigation?: Control[];
  queues?: Control[];
  filter?: string;
  summary?: SafetyRow;
  review?: { category: string; detail: string; note: string };
  historyView?: string;
  search?: () => void;
  confirmation?: ReturnType<typeof blockPresentation>;
  title: string;
  text: string[];
  controls: Control[];
  choices?: string[];
  selected?: string;
  select?: (choice: string) => void;
  input?: string;
}
export class SafetyWorkflow {
  private readonly request: (
    path: string,
    body?: object,
    method?: string
  ) => Promise<Result>;
  private readonly render: () => void;
  private readonly close: () => void;
  private readonly onVisibilityChange?: (
    id: string,
    suspended: boolean
  ) => void;
  private readonly onBlockChange?: (id: string, active: boolean) => void;
  constructor(
    request: (path: string, body?: object, method?: string) => Promise<Result>,
    render: () => void,
    close: () => void,
    onBlockChange?: (id: string, active: boolean) => void,
    onVisibilityChange?: (id: string, suspended: boolean) => void
  ) {
    this.request = request;
    this.onBlockChange = onBlockChange;
    this.onVisibilityChange = onVisibilityChange;
    this.render = render;
    this.close = close;
  }
  setNote(note: string) {
    this.note = note;
    this.render();
  }
  busy = false;
  error = "";
  note = "";
  private startedBlocking = false;
  private target?: SafetyTarget;
  private category = "";
  private detail = "";
  private view = "reports";
  private list: Result = {};
  private stage = "history";
  private selected?: SafetyRow;
  private action = "";
  private receipt = "";
  private previous = "";
  private blocked?: BlockedProfile;
  private query = "";
  private network = "asm";
  private directory: Result = {};
  private managed?: ManagedAccount;
  private directoryQuery = "";
  private async loadDirectory(query = "list=staff", cursor = "") {
    const result = await this.request(
      `/api/safety?view=management&${query}&cursor=${encodeURIComponent(cursor)}`
    );
    if (!result.accounts) {
      throw new TypeError("Missing accounts");
    }
    this.directory = result;
    this.directoryQuery = query;
    this.note = "";
    this.managed = undefined;
    if (
      (query.startsWith("subject=") || query.startsWith("username=")) &&
      result.accounts.length === 1
    ) {
      const [entry] = result.accounts;
      this.managed = entry;
      this.move("manageAccount");
      return;
    }
    this.move("management");
  }
  private async applyManagement(account: ManagedAccount) {
    const result = await this.request("/api/safety", {
      manage: this.action,
      id: account.id,
      version: account.safetyVersion,
      reason: this.note.trim(),
    });
    if (!result.ok) {
      throw new TypeError("Missing confirmation");
    }
    this.note = "";
    this.move("managed");
    if (this.action === "suspend" || this.action === "reinstate") {
      this.onVisibilityChange?.(account.id, this.action === "suspend");
    }
  }
  openBlocks() {
    return this.run(async () => {
      this.note = "";
      this.move("blocks");
      await this.loadBlocks();
    });
  }
  private async loadBlocks(cursor = "", network = this.network) {
    const result = await this.request(
      `/api/messages/blocks?network=${network}&q=${encodeURIComponent(this.note)}&cursor=${encodeURIComponent(cursor)}`
    );
    if (!result.blockedUsers) {
      throw new Error("Missing block list");
    }
    this.network = network;
    this.query = this.note;
    this.list = { ...result, staff: this.list.staff };
    this.move("blocks");
  }
  private blockList(): SafetyScreen {
    const controls: Control[] = [
      {
        label:
          this.network === "asm" ? "View Bluesky blocks" : "View ASM blocks",
        press: () =>
          this.run(async () => {
            this.note = "";
            await this.loadBlocks(
              "",
              this.network === "asm" ? "bluesky" : "asm"
            );
          }),
      },
    ];
    for (const account of this.list.blockedUsers ?? []) {
      controls.push({
        account,
        label:
          this.network === "bluesky"
            ? `Bluesky · ${account.id} · ${new Date(account.blockedAt).toLocaleDateString()}`
            : `${account.displayName || account.username} · @${account.username} · ASM · ${new Date(account.blockedAt).toLocaleDateString()}`,
        press: () => {
          this.blocked = account;
          this.move("unblock");
        },
      });
    }
    if (this.list.cursor) {
      controls.push({
        label: "Next page",
        press: () => this.run(() => this.loadBlocks(this.list.cursor)),
      });
    }
    controls.push({ label: "Back", press: () => this.history() });
    let empty: SafetyScreen["empty"];
    if (!this.busy && !this.error && this.list.blockedUsers?.length === 0) {
      const network = this.network === "bluesky" ? "Bluesky" : "ASM";
      empty = this.query
        ? {
            title: "No matches",
            description: "Check the spelling or clear your search.",
          }
        : {
            title: `No blocked ${network} accounts`,
            description: "Accounts you block on Asocialmedia will appear here.",
          };
    }
    return {
      title: "Blocked accounts",
      search: () => this.run(() => this.loadBlocks()),
      input: this.network === "bluesky" ? "Search by DID" : "Name or username",
      controls,
      text: this.list.blockedUsers?.length
        ? ["Choose an account to unblock."]
        : [],
      empty,
    };
  }

  private contextIds = new Set<string>();
  private consent = false;
  private evidence = "";
  start(target: SafetyTarget, block = false) {
    if (
      this.target?.id === target.id &&
      this.target.kind === target.kind &&
      this.target.platformBan === target.platformBan &&
      this.target.authorId === target.authorId &&
      this.target.evidence === target.evidence &&
      JSON.stringify(this.target.nearby) === JSON.stringify(target.nearby) &&
      this.startedBlocking === block
    ) {
      return;
    }
    this.startedBlocking = block;
    this.note = "";
    this.previous = "";
    this.category = "";
    this.detail = "";
    this.error = "";
    this.contextIds.clear();
    this.consent = false;
    this.target = target;
    if (target.platformBan && target.kind === "account") {
      void this.checkPlatformAccount(target.id);
      return;
    }
    if (block && target.onProfileBlockChange && target.authorId) {
      this.stage = "checkingBlock";
      void this.checkBlock(target, target.authorId);
      return;
    }
    this.stage = block ? "block" : "reason";
    this.render();
  }
  private checkPlatformAccount(id: string) {
    this.stage = "checkingAccount";
    return this.run(async () => {
      const result = await this.request(
        `/api/safety?view=management&subject=${encodeURIComponent(id)}`
      );
      if (!this.target?.platformBan || this.target.id !== id) {
        return;
      }
      const account = result.accounts?.find((entry) => entry.id === id);
      if (
        !account ||
        account.banned ||
        account.role === "admin" ||
        id.startsWith("sys-")
      ) {
        throw new SafetyFailureError(
          "Account unavailable or already suspended."
        );
      }
      this.managed = account;
      this.action = "suspend";
      this.note = "";
      this.move("confirmManagement");
    });
  }
  private checkBlock(target: SafetyTarget, id: string) {
    return this.run(async () => {
      const result = await this.request(
        `/api/messages/blocks/${encodeURIComponent(id)}`
      );
      if (typeof result.blocked !== "boolean") {
        throw new TypeError("Missing block state");
      }
      if (this.target !== target) {
        return;
      }
      target.onProfileBlockChange?.(id, result.blocked);
      if (result.blocked) {
        this.blocked = {
          id,
          username: target.account?.username ?? id,
          displayName: target.account?.displayName ?? target.label,
          avatarUrl: target.account?.avatarUrl,
          blockedAt: "",
        };
        this.previous = "profile";
        this.move("unblock");
      } else {
        this.move("block");
      }
    });
  }
  back() {
    if (this.busy) {
      return;
    }
    if (this.target?.platformBan) {
      this.close();
      return;
    }
    const destination: Record<string, string> = {
      management: "history",
      manageAccount: "management",
      confirmManagement: "manageAccount",
      managed: "history",
      detail: "reason",
      review: "detail",
      details: "case",
      action: "case",
      case: "history",
      filters: "history",
      categories: "filters",
      targets: "filters",
      ages: "filters",
      unblock: this.previous === "profile" ? "" : "blocks",
      leave: "done",
      block: this.previous,
    };
    if (this.stage === "details") {
      this.evidence = "";
    }
    if (
      ["management", "manageAccount", "confirmManagement"].includes(this.stage)
    ) {
      this.note = "";
    }
    if (this.stage === "blocks") {
      void this.history();
      return;
    }
    const previous = destination[this.stage];
    if (previous) {
      this.move(previous);
    } else {
      this.close();
    }
  }
  private move(stage: string) {
    this.stage = stage;
    this.error = "";
    this.render();
  }
  private async run(work: () => Promise<void>) {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.error = "";
    this.render();
    try {
      await work();
    } catch (error) {
      this.error =
        error instanceof SafetyFailureError
          ? error.message
          : "Could not connect. Check your connection and retry.";
    } finally {
      this.busy = false;
      this.render();
    }
  }
  private filter: QueueFilter = "All reports";
  private facets = { category: "", kind: "", age: "Any time", sort: "Newest" };
  private async load(
    view: string,
    cursor = "",
    filter = this.filter,
    facets = this.facets
  ) {
    const query =
      view === "queue" ? `&${new URLSearchParams(facets).toString()}` : "";
    const result = await this.request(
      `/api/safety?view=${view}&filter=${encodeURIComponent(filter)}&cursor=${encodeURIComponent(cursor)}${query}`
    );
    if (!result.rows) {
      throw new Error("Invalid safety response");
    }
    this.evidence = "";
    this.selected = undefined;
    this.list = result;
    this.filter = filter;
    this.facets = facets;
    this.view = view;
    this.note = "";
    this.move("history");
  }
  openCase(caseId: string) {
    return this.run(async () => {
      const find = async (view: string) => {
        const result = await this.request(
          `/api/safety?view=${view}&caseId=${encodeURIComponent(caseId)}`
        );
        const row = result.rows?.find((entry) => entry.id === caseId);
        if (!row) {
          return false;
        }
        this.view = view;
        this.list = result;
        this.selected = row;
        this.move("case");
        return true;
      };
      if (
        (await find("reports")) ||
        (await find("account")) ||
        (await find("queue"))
      ) {
        return;
      }
      throw new Error("This case is no longer available.");
    });
  }
  history(view = "reports", cursor = "") {
    return this.run(() => this.load(view, cursor));
  }
  private async submit() {
    const { target } = this;
    if (!target) {
      return;
    }
    const context = target.nearby
      ?.filter((row) => this.contextIds.has(row.id))
      .map(({ id, text }) => ({ id, text }));
    const result = await this.request("/api/safety", {
      kind: target.kind,
      id: target.id,
      category: this.category,
      detail: this.detail,
      explanation: this.note,
      ...(this.consent && target.kind === "message" && target.evidence
        ? {
            evidence: {
              consent: true,
              text: target.evidence,
              ...(context?.length ? { context } : {}),
            },
          }
        : {}),
    });
    if (!result.id) {
      throw new Error("Invalid safety response");
    }
    this.receipt = result.id;
    this.note = "";
    this.move("done");
  }
  private async decide() {
    if (!this.selected) {
      return;
    }
    const { id, version } = this.selected;
    const result = await this.request("/api/safety", {
      id,
      version,
      action: this.action,
      reason: this.note,
    });
    if (!result.status) {
      throw new Error("Invalid safety response");
    }
    this.note = "";
    this.move("saved");
  }
  snapshot() {
    return {
      screen: this.screen(),
      note: this.note,
      busy: this.busy,
      error: this.error,
    };
  }
  screen(): SafetyScreen {
    const controls: Control[] = [];
    const add = (
      label: string,
      press: () => void,
      primary = false,
      destructive = false
    ) => controls.push({ label, press, primary, destructive });
    const text: string[] = [];
    const { target } = this;
    const base = { controls, text };
    if (this.stage === "checkingAccount" && target) {
      if (!this.busy) {
        add("Retry", () => this.checkPlatformAccount(target.id));
      }
      return {
        ...base,
        title: "Checking platform access",
      };
    }
    if (this.stage === "managed") {
      if (target?.platformBan) {
        text.push(
          `@${this.managed?.username} can no longer sign in. Their posts are hidden. Restore access from Administration.`
        );
        add("Done", this.close, true);
        return { ...base, title: "Account banned" };
      }
      text.push(
        `${managementLabels[this.action]} · @${this.managed?.username}`
      );
      add(
        "Return to administration",
        () => this.run(() => this.loadDirectory()),
        true
      );
      add("Safety center", () => this.history());
      return { ...base, title: "Account updated" };
    }
    if (this.stage === "management") {
      add(
        "Moderators",
        () => this.run(() => this.loadDirectory()),
        this.directoryQuery === "list=staff"
      );
      add(
        "Suspended accounts",
        () => this.run(() => this.loadDirectory("list=suspended")),
        this.directoryQuery === "list=suspended"
      );
      const navigation = controls.splice(0);
      if (!this.directory.accounts?.length) {
        text.push("No matching accounts.");
      }
      for (const managed of this.directory.accounts ?? []) {
        controls.push({
          managed,
          label: roleName(managed),
          press: () =>
            this.run(() =>
              this.loadDirectory(`subject=${encodeURIComponent(managed.id)}`)
            ),
        });
      }
      if (this.directory.cursor) {
        add("Next page", () =>
          this.run(() =>
            this.loadDirectory(this.directoryQuery, this.directory.cursor)
          )
        );
      }
      add("Back", () => this.back());
      return {
        ...base,
        title: "Administration",
        navigation,
        input: "Find an account by username",
        search: () =>
          this.run(() =>
            this.loadDirectory(
              `username=${encodeURIComponent(this.note.trim())}`
            )
          ),
      };
    }
    const { managed } = this;
    if (managed && this.stage === "manageAccount") {
      const activity = this.directory.changes?.map((change) => ({
        label: managementLabels[change.action] ?? change.action,
        date: change.createdAt,
        reason: change.reason,
      }));
      const actions = managed.banned
        ? ["reinstate"]
        : ["safety_moderator", "safety_reviewer", "user", "suspend"];
      for (const action of actions) {
        if (action !== managed.role) {
          controls.push({
            managementAction: action,
            hint: staffHints[action],
            label: managementLabels[action],
            press: () => {
              this.action = action;
              this.note = "";
              this.move("confirmManagement");
            },
            destructive: action === "suspend" || action === "user",
          });
        }
      }
      add("Back", () => this.run(() => this.loadDirectory()));
      return {
        ...base,
        identity: { ...managed, badge: roleName(managed) },
        activity,
        title: "Manage account",
      };
    }
    if (managed && this.stage === "confirmManagement") {
      const warnings: Record<string, string> = {
        suspend:
          "This hides their posts from discovery without deleting them and revokes all sessions and platform staff access. Sign-in stays disabled until reinstatement. The reason is shown at sign-in. Do not identify the reporter.",
        reinstate:
          "This lifts the platform suspension. Other restrictions and personal blocks stay in place. Staff roles require a separate appointment.",
        user: "This removes platform review access and returns assigned cases to the queue.",
        safety_moderator:
          "This grants platform-wide access to routine reports and content actions. It replaces the current staff role.",
        safety_reviewer:
          "This grants access to appeal explanations and independent appeal decisions. It replaces the current staff role.",
      };
      text.push(warnings[this.action]);
      if (this.note.trim().length >= 3 && this.note.trim().length <= 500) {
        add(
          "Confirm change",
          () => this.run(() => this.applyManagement(managed)),
          true,
          this.action === "suspend"
        );
      }
      add("Cancel", () => this.back());
      if (target?.platformBan) {
        add("Refresh account", () => this.checkPlatformAccount(target.id));
      } else {
        add("Refresh account", () =>
          this.run(() =>
            this.loadDirectory(`subject=${encodeURIComponent(managed.id)}`)
          )
        );
      }
      return {
        ...base,
        identity: { ...managed, badge: roleName(managed) },
        title: target?.platformBan
          ? "Ban from platform?"
          : managementLabels[this.action],
        input: "Policy or reason (3–500 characters)",
        maxLength: 500,
      };
    }
    if (this.stage === "checkingBlock" && target?.authorId) {
      const id = target.authorId;
      if (this.error) {
        add("Retry", () => this.checkBlock(target, id));
      }
      return { ...base, title: "Checking block status" };
    }
    if (this.stage === "blocks") {
      return this.blockList();
    }
    const account = this.blocked;
    if (this.stage === "unblock" && account) {
      add(
        "Unblock",
        () =>
          this.run(async () => {
            const response = await this.request(
              `/api/messages/blocks/${encodeURIComponent(account.id)}`,
              undefined,
              "DELETE"
            );
            if (!response.ok) {
              throw new Error("Unblock failed");
            }
            this.onBlockChange?.(account.id, false);
            if (this.previous === "profile") {
              target?.onProfileBlockChange?.(account.id, false);
              this.move("unblocked");
              return;
            }
            this.note = this.query;
            await this.loadBlocks();
          }),
        true
      );
      add("Cancel", () =>
        this.previous === "profile" ? this.close() : this.move("blocks")
      );
      return {
        ...base,
        confirmation: blockPresentation(
          account,
          "unblock",
          account.id.startsWith("did:")
        ),
        title: `Unblock @${account.username}?`,
        text: [
          "This account can contact you again unless another block applies. Follows and revoked message keys will not be restored.",
        ],
      };
    }
    if (
      this.stage === "categories" ||
      this.stage === "targets" ||
      this.stage === "ages"
    ) {
      const facet = (
        { categories: "category", targets: "kind", ages: "age" } as const
      )[this.stage];
      const options = {
        category: ["", ...Object.keys(reasons)],
        kind: ["", ...queueTargets],
        age: queueAges,
      }[facet];
      for (const value of options) {
        const labels: Record<string, string> = {
          at: "Bluesky posts",
          did: "Bluesky accounts",
          externalReply: "Local replies on Bluesky posts",
          worldReply: "Replies on World stories",
          communityPost: "Community posts",
          chat: "Community chat",
          message: "Private messages",
        };
        add(
          value ? (labels[value] ?? actionLabel(value)) : "All",
          () =>
            this.run(() =>
              this.load("queue", "", this.filter, {
                ...this.facets,
                [facet]: value,
              })
            ),
          this.facets[facet] === value
        );
      }
      add("Cancel", () => this.move("filters"));
      return {
        ...base,
        title: `Filter by ${facet === "kind" ? "target" : facet}`,
      };
    }
    if (this.stage === "filters") {
      add(`Category · ${this.facets.category || "All"}`, () =>
        this.move("categories")
      );
      add(`Target · ${this.facets.kind || "All"}`, () => this.move("targets"));
      add(`Submitted · ${this.facets.age}`, () => this.move("ages"));
      const sort = this.facets.sort === "Oldest" ? "Newest" : "Oldest";
      add(`Show ${sort.toLowerCase()} first`, () =>
        this.run(() =>
          this.load("queue", "", this.filter, { ...this.facets, sort })
        )
      );
      add("Reset filters", () =>
        this.run(() =>
          this.load("queue", "", "All reports", {
            category: "",
            kind: "",
            age: "Any time",
            sort: "Newest",
          })
        )
      );

      add("Cancel", () => this.move("history"));
      return { ...base, title: "Filter reports" };
    }
    if (this.stage === "history") {
      add("Blocked accounts", () => this.openBlocks());
      add("My reports", () => this.history(), this.view === "reports");
      add(
        "Account status",
        () => this.history("account"),
        this.view === "account"
      );
      if (this.list.staff) {
        add("Review queue", () => this.history("queue"), this.view === "queue");
      }
      if (this.list.admin) {
        add("Administration", () => this.run(() => this.loadDirectory()));
      }
      const navigation = controls.splice(0);
      const queues: Control[] = [];
      if (this.view === "queue") {
        for (const label of queueFilters) {
          if (
            this.list.communityOnly &&
            ![
              "All reports",
              "Unassigned",
              "Assigned to me",
              "Pending review",
              "Under review",
              "High priority",
            ].includes(label)
          ) {
            continue;
          }
          queues.push({
            label,
            primary: label === this.filter,
            press: () => this.run(() => this.load("queue", "", label)),
          });
        }
        add("Filters", () => this.move("filters"));
      }
      let empty: SafetyScreen["empty"];
      if (!this.busy && !this.error && this.list.rows?.length === 0) {
        if (this.view === "queue") {
          empty = {
            title: "No matching reports",
            description: "Try another queue or change the filters.",
          };
        } else if (this.view === "account") {
          empty = {
            title: "No account actions",
            description:
              "If we take action on your account or content, you can review it and appeal here.",
          };
        } else {
          empty = {
            title: "No reports yet",
            description:
              "When you report a post, message or account, you can track its progress here.",
          };
        }
      }
      for (const row of this.list.rows ?? []) {
        controls.push({
          row,
          label: [row.category, row.status, row.target, row.id].join(" · "),
          press: () => {
            this.selected = row;
            this.move("case");
          },
        });
      }
      if (this.list.cursor) {
        add("Next page", () => this.history(this.view, this.list.cursor));
      }
      return {
        ...base,
        navigation,
        queues,
        filter: this.filter,
        empty,
        historyView: this.view,
        title:
          this.view === "queue"
            ? queueTitle(this.list.communityOnly)
            : "Safety center",
      };
    }
    const row = this.selected;
    if (row && this.stage === "case") {
      text.push(
        new Date(row.createdAt).toLocaleString(),
        `Reference ${row.id}`
      );
      if (row.communityName) {
        text.push(row.communityName);
      }
      if (row.subjectId && this.view === "queue") {
        add("Manage reported account", () =>
          this.run(() =>
            this.loadDirectory(
              `subject=${encodeURIComponent(row.subjectId ?? "")}`
            )
          )
        );
      }
      if (row.relatedCount && row.relatedCount > 1) {
        text.push(
          `${row.relatedCount} reports for this target · ${row.recentCount ?? 0} in the past hour`,
          "Check for coordinated reporting. Assess the evidence independently of report volume."
        );
      }
      if (row.decidedAt) {
        text.push(`Decided · ${new Date(row.decidedAt).toLocaleString()}`);
      }
      if (row.restriction && row.expiresAt) {
        const end = new Date(row.expiresAt);
        let state = end.getTime() > Date.now() ? "Active until" : "Expired";
        if (row.status === "reversed") {
          state = "Reversed";
        }
        text.push(
          actionLabel(row.restriction),
          state === "Reversed" ? state : `${state} · ${end.toLocaleString()}`
        );
      }
      for (const event of row.history ?? []) {
        text.push(
          `${new Date(event.createdAt).toLocaleString()} · ${actionLabel(event.action)}`
        );
      }
      if (row.assignedTo) {
        text.push(
          row.assignedToMe ? "Assigned to you" : "Assigned to another moderator"
        );
      }
      if (row.decision) {
        text.push(`Decision · ${row.decision}`);
      }
      if (row.question) {
        text.push("Reviewer question", row.question);
      }
      if (row.response) {
        text.push("Additional context", row.response);
      }
      if (row.outcome) {
        text.push("Appeal outcome", row.outcome);
      }
      if (row.detail) {
        text.push(row.detail);
      }
      if (
        /^(?:message|post|communityPost|gust|reply|externalReply|worldReply|chat):/u.test(
          row.target
        ) &&
        this.view === "queue" &&
        row.status === "reviewing" &&
        row.assignedToMe
      ) {
        add("Request selected evidence", () =>
          this.run(async () => {
            const response = await this.request("/api/safety", {
              readEvidence: row.id,
            });
            if (response.version !== undefined) {
              row.version = response.version;
            }
            this.evidence = response.evidence ?? "No evidence available";
            this.move("details");
          })
        );
      }
      if (row.explanation || row.appeal || row.internalNotes?.length) {
        add("Show private details", () => this.move("details"));
      }
      for (const action of caseActions(row, this.view)) {
        add(actionLabel(action), () => {
          this.action = action;
          this.note = "";
          this.move("action");
        });
      }
      add("Back", () => this.move("history"));
      return { ...base, summary: row, title: "Case details" };
    }
    if (row && this.stage === "details") {
      text.push(
        ...(row.explanation ? ["Reporter explanation", row.explanation] : []),
        ...(row.appeal ? ["Appeal explanation", row.appeal] : []),
        ...(row.internalNotes?.length
          ? ["Internal notes", ...row.internalNotes]
          : []),
        ...(this.evidence
          ? [
              row.target.startsWith("message:")
                ? "Reporter-provided text · not independently verified"
                : "Original text recorded by Asocialmedia · up to 2,000 characters",
              this.evidence,
            ]
          : [])
      );
      add("Conceal", () => {
        this.evidence = "";
        this.move("case");
      });
      return { ...base, title: "Private details" };
    }
    if (this.stage === "action") {
      const inputLabel =
        this.action === "assign" ? "Moderator username" : "Explanation";
      const needsNote = !["release", "claim", "withdraw"].includes(this.action);
      if (
        isRestriction(this.action) ||
        this.action === "warn" ||
        this.action === "sensitive" ||
        this.action === "lockReplies" ||
        this.action === "remove"
      ) {
        text.push(
          "The account holder will see this decision. Explain the policy without identifying the reporter."
        );
      }
      if (["requestContext", "accept", "reject"].includes(this.action)) {
        text.push(
          "The account holder will see your explanation. Keep reporter details and internal notes private."
        );
      }
      if (["hideLocal", "restoreLocal"].includes(this.action)) {
        text.push(
          "This affects Asocialmedia only. The original Bluesky account or post stays on Bluesky. Other restrictions remain in effect."
        );
      }
      if (this.action === "provideContext") {
        text.push(
          "This response goes to appeal reviewers. Leave out unrelated personal information and private messages."
        );
      }
      if (this.action === "assign") {
        text.push(
          "Enter the username of an eligible moderator or administrator. The assignee will receive a private notification."
        );
      }
      if (this.action === "note") {
        text.push(
          "Internal notes are visible to platform administrators. Leave out private messages and identifying details."
        );
      }
      if (!needsNote || this.note.trim()) {
        add(
          `Confirm · ${actionLabel(this.action)}`,
          () => this.run(() => this.decide()),
          true
        );
      }
      add("Cancel", () => this.move("case"));
      add("Refresh", () => this.history(this.view));
      return {
        ...base,
        title: "Review action",
        input: needsNote ? inputLabel : undefined,
      };
    }
    if (this.stage === "saved") {
      add("Return to history", () => this.history(this.view));
      return { ...base, title: "Decision saved" };
    }
    if (!target) {
      return { ...base, title: "Safety" };
    }
    if (!["reason", "detail", "review"].includes(this.stage)) {
      text.push(target.label);
    }
    const identity =
      target.account ??
      (target.kind === "account" && target.label.startsWith("@")
        ? { username: target.label.slice(1) }
        : {});
    if (this.stage === "block") {
      text.push(
        "This prevents direct messages and removes follows in both directions. Shared groups stay intact. Unblocking won’t restore follows or revoked keys."
      );
      add(
        "Block account",
        () =>
          this.run(async () => {
            const result = await this.request("/api/messages/blocks", {
              userId: target.authorId,
            });
            if (!result.ok) {
              throw new Error("Invalid safety response");
            }
            if (target.authorId) {
              this.onBlockChange?.(target.authorId, true);
              target.onProfileBlockChange?.(target.authorId, true);
            }
            this.move("blocked");
          }),
        false,
        true
      );
      add("Cancel", () =>
        this.previous ? this.move(this.previous) : this.close()
      );
      return {
        ...base,
        confirmation: blockPresentation(
          identity,
          "block",
          target.authorId?.startsWith("did:")
        ),
        title: "Block this account?",
      };
    }
    if (this.stage === "unblocked") {
      return {
        ...base,
        title: "Account unblocked",
        text: ["Previous follows have not been restored."],
      };
    }
    if (this.stage === "blocked") {
      return {
        ...base,
        confirmation: blockPresentation(
          identity,
          "blocked",
          target.authorId?.startsWith("did:")
        ),
        title: "Account blocked",
      };
    }
    const membership =
      target.kind === "community" ? target.membership : undefined;
    if (this.stage === "leave" && membership) {
      text.push(
        "You’ll lose member access to posts and chat. You may need approval to rejoin. Leaving won’t withdraw your report."
      );
      add(
        "Confirm leave",
        () =>
          this.run(async () => {
            const result = await this.request(
              `/api/communities/${encodeURIComponent(membership.slug)}/membership`,
              undefined,
              "DELETE"
            );
            if (result.membership !== null) {
              throw new SafetyFailureError(
                "Could not confirm that you left. Check your membership before retrying."
              );
            }
            this.close();
            membership.onLeave();
          }),
        false,
        true
      );
      add("Cancel", () => this.move("done"));
      return { ...base, title: "Leave this community?" };
    }
    if (this.stage === "done") {
      if (membership) {
        add("Leave community", () => this.move("leave"));
      }
      text.push(`Reference ${this.receipt}`);
      add("View my reports", () => this.history(), true);
      if (target.authorId) {
        add("Block account", () => {
          this.previous = "done";
          this.move("block");
        });
      }
      return { ...base, title: "Report received" };
    }
    if (this.stage === "reason") {
      if (this.category) {
        add("Continue", () => this.move("detail"), true);
      }
      return {
        ...base,
        step: 1,
        preview: target.label,
        title: `Report ${safetyTargetName(target.kind).toLowerCase()}`,
        choices: reportReasons(target.kind),
        selected: this.category,
        select: (choice) => {
          this.category = choice;
          this.detail = "";
          this.render();
        },
      };
    }
    if (this.stage === "detail") {
      if (this.detail) {
        add("Review", () => this.move("review"), true);
      }
      add("Back", () => this.move("reason"));
      text.push(
        this.category,
        "Avoid personal details. Only share information needed for review."
      );
      return {
        ...base,
        step: 2,
        preview: target.label,
        title: "Add details",
        input: "Optional explanation",
        choices: reasons[this.category],
        selected: this.detail,
        select: (choice) => {
          this.detail = choice;
          this.render();
        },
      };
    }
    text.push(
      "This report goes to Asocialmedia. Reporting does not block the account."
    );
    if (target.kind === "message") {
      if (target.evidence && target.evidence.length <= 2000) {
        text.push("Selected text · private until you opt in", target.evidence);
        add(
          this.consent
            ? "Remove selected text"
            : "I consent to share this text",
          () => {
            this.contextIds.clear();
            this.consent = !this.consent;
            this.render();
          }
        );
      }
      if (this.consent) {
        for (const neighbor of target.nearby ?? []) {
          const selected = this.contextIds.has(neighbor.id);
          text.push(
            `${selected ? "Included" : "Not shared"} · ${neighbor.position} message from this sender`,
            neighbor.text
          );
          add(
            `${selected ? "Remove" : "Include"} ${neighbor.position} message`,
            () => {
              if (selected) {
                this.contextIds.delete(neighbor.id);
              } else {
                this.contextIds.add(neighbor.id);
              }
              this.render();
            }
          );
        }
      }
      text.push(
        this.consent
          ? "Only the selected message and messages marked Included will be shared as reporter-provided evidence. Authorized reviewers can access it for 30 days."
          : "Only the message reference, reason and your explanation will be sent. No message text or attachments."
      );
    }
    add("Submit report", () => this.run(() => this.submit()), true);
    add("Back", () => this.move("detail"));
    return {
      ...base,
      step: 3,
      review: { category: this.category, detail: this.detail, note: this.note },
      preview: target.label,
      title: "Review report",
    };
  }
}

export async function safetyRequest(
  base: string,
  headers: Record<string, string>,
  path: string,
  body?: object,
  method?: string
): Promise<Result> {
  const response = await fetch(base + path, {
    headers: { ...headers, "Content-Type": "application/json" },
    method: method ?? (body ? "POST" : "GET"),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    if (response.status === 503) {
      throw new SafetyFailureError(
        "Evidence storage unavailable. Retry later or remove the selected text."
      );
    }
    if (response.status === 401) {
      throw new SafetyFailureError("Sign in again to continue.");
    }
    if (response.status === 409) {
      throw new SafetyFailureError(
        "This case changed. Refresh before continuing."
      );
    }
    if (response.status === 429) {
      throw new SafetyFailureError(
        "Too many submissions. Please try again later."
      );
    }
    if (response.status === 404) {
      throw new SafetyFailureError("This item is no longer available.");
    }
    throw new SafetyFailureError(
      "Could not complete this action. Please retry."
    );
  }
  return response.json();
}
