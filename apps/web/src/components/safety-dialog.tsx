"use client";
import { safetyTargetName, SafetyWorkflow, safetyRequest } from "@asm/messages";
import type { blockPresentation, SafetyTarget } from "@asm/messages";
import { Avatar, AvatarFallback, AvatarImage } from "@asm/ui/shadui/avatar";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
} from "@asm/ui/shadui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@asm/ui/shadui/dropdown-menu";
import { Input } from "@asm/ui/shadui/input";
import { RadioGroup, RadioGroupItem } from "@asm/ui/shadui/radio-group";
import { Textarea } from "@asm/ui/shadui/textarea";
import {
  UserRoundCheck,
  Scale,
  ShieldCheck,
  Flag,
  SlidersHorizontal,
  ArrowRight,
  Inbox,
  Clock3,
  ChevronDown,
  ChevronRight,
  Search,
  Ban,
  Check,
  BellOff,
  MessageCircleOff,
  UsersRound,
  UserRoundMinus,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useReducer, useState, useEffect } from "react";

import { DropdownIndicator } from "@/components/dropdown-indicator";
import {
  SettingsActionRow,
  SettingsCard,
  SettingsCardHeading,
} from "@/components/settings/settings-section-card";

const managementIcons: Record<string, typeof ShieldCheck> = {
  safety_moderator: ShieldCheck,
  safety_reviewer: Scale,
  user: UserRoundMinus,
  suspend: Ban,
  reinstate: UserRoundCheck,
};
export function SafetyDialog({
  caseId,
  showBlocks,
  target,
  block,
  close,
  onBlocked,
}: {
  caseId?: string;
  showBlocks?: boolean;
  target?: SafetyTarget;
  block?: boolean;
  close: () => void;
  onBlocked?: () => void;
}) {
  const [snapshot, setSnapshot] =
    useState<ReturnType<SafetyWorkflow["snapshot"]>>();
  const [flow] = useReducer(
    (current: SafetyWorkflow) => current,
    undefined,
    () => {
      const workflow: SafetyWorkflow = new SafetyWorkflow(
        (path, body, method) => safetyRequest("", {}, path, body, method),
        () => setSnapshot(workflow.snapshot()),
        close,
        (_, active) => {
          if (active) {
            onBlocked?.();
          }
          window.dispatchEvent(new Event("asm:blocks-changed"));
        },
        () => window.dispatchEvent(new Event("asm:blocks-changed"))
      );
      return workflow;
    }
  );
  useEffect(() => {
    if (target) {
      flow.start(target, block);
    } else if (showBlocks) {
      void flow.openBlocks();
    } else if (caseId) {
      void flow.openCase(caseId);
    } else {
      void flow.history();
    }
  }, [flow, target, block, showBlocks, caseId]);
  const { screen, busy, note, error } = snapshot ?? flow.snapshot();
  const { identity, activity } = screen;
  const managementActions = screen.controls.filter((c) => c.managementAction);
  const { step, historyView, summary } = screen;
  const listIcon = historyView ? Inbox : Ban;
  const EmptyIcon = historyView === "account" ? ShieldCheck : listIcon;
  const queue = historyView === "queue";
  let width = step === 1 ? "max-w-[610px]" : "max-w-[500px]";
  if (historyView) {
    width = queue ? "max-w-[920px]" : "max-w-[700px]";
  }
  const rows = screen.controls.filter((c) => c.row);
  const next = screen.controls.find((c) => c.primary);
  const Icon = step ? Flag : ShieldCheck;
  const filters = screen.controls.find((c) => c.label === "Filters");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close();
        }
      }}
    >
      {screen.confirmation ? (
        <BlockPanel
          key={screen.confirmation.mode}
          model={screen.confirmation}
          busy={busy}
          error={error}
          cancel={screen.controls[1]?.press ?? close}
          confirm={screen.controls[0]?.press ?? close}
        />
      ) : (
        <DialogContent
          className={`flex! max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-[24px]! p-0 ${width}`}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex shrink-0 items-center gap-3 px-5 pt-5 pr-14 pb-4">
            <span className="btn-3d flex size-10 shrink-0 items-center justify-center rounded-[14px]!">
              <Icon aria-hidden size={20} />
            </span>
            <div className="min-w-0">
              <DialogTitle
                aria-live="polite"
                className="text-lg font-semibold tracking-tight"
              >
                {screen.title}
              </DialogTitle>
              <DialogDescription className="truncate text-xs">
                {step
                  ? `Step ${step} of 3 · ${screen.preview}`
                  : "Trust & Safety"}
              </DialogDescription>
            </div>
          </div>
          {step ? (
            <div className="mx-5 mb-3 flex gap-1.5" aria-hidden>
              {[1, 2, 3].map((n) => (
                <span
                  key={n}
                  className={`h-1 flex-1 rounded-full ${n <= step ? "bg-primary" : "bg-muted"}`}
                />
              ))}
            </div>
          ) : null}
          {screen.navigation ? (
            <nav
              aria-label="Safety center"
              className="bg-muted/60 mx-4 mb-3 grid shrink-0 grid-cols-2 gap-1 rounded-2xl p-1.5 sm:flex sm:flex-wrap"
            >
              {screen.navigation.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  aria-current={c.primary ? "page" : undefined}
                  disabled={busy}
                  onClick={() => c.press()}
                  className={`min-h-10 grow rounded-xl! px-1 text-xs font-semibold ${c.primary ? "surface-3d" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {c.label}
                </button>
              ))}
            </nav>
          ) : null}
          <div
            className={`min-h-0 ${queue ? "grid grid-rows-[minmax(0,1fr)] md:grid-cols-[198px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]" : "flex flex-col"}`}
          >
            {queue ? (
              <nav
                aria-label="Queues"
                className="border-border hidden [scrollbar-width:thin] gap-1 overflow-auto px-4 pb-3 md:flex md:flex-col md:border-r md:pb-5"
              >
                {screen.queues?.map((c) => (
                  <button
                    key={c.label}
                    disabled={busy}
                    type="button"
                    onClick={() => c.press()}
                    aria-current={c.primary ? "true" : undefined}
                    className={`min-h-10 rounded-xl! px-3 text-left text-[13px] font-medium whitespace-nowrap ${c.primary ? "btn-3d" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  >
                    {c.label}
                  </button>
                ))}
              </nav>
            ) : null}
            <div
              key={screen.title + screen.filter}
              className="flex min-h-0 min-w-0 [scrollbar-width:thin] flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4"
            >
              {filters ? (
                <div className="flex items-center justify-between gap-2">
                  <h3 className="hidden text-sm font-semibold md:block">
                    {screen.filter}{" "}
                    <span className="chip-3d ml-1 rounded-full px-2 py-0.5 text-xs">
                      {rows.length}
                    </span>
                  </h3>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="premium-neutral"
                        disabled={busy}
                        className="min-w-0 gap-1 px-3 text-xs! md:hidden"
                      >
                        <span className="truncate">{screen.filter}</span>
                        <ChevronDown size={14} />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="start"
                      className="z-[70] max-h-[52dvh] overflow-auto"
                    >
                      {screen.queues?.map((c) => (
                        <DropdownMenuItem
                          key={c.label}
                          className="min-h-11 justify-between"
                          onSelect={() => c.press()}
                        >
                          {c.label}
                          {c.primary ? <Check size={15} /> : null}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    variant="premium-neutral"
                    disabled={busy}
                    onClick={() => filters.press()}
                    className="h-9 gap-2 px-3 text-xs!"
                  >
                    <SlidersHorizontal size={14} />
                    Filters
                  </Button>
                </div>
              ) : null}
              {identity ? (
                <div className="surface-3d flex flex-wrap items-center gap-3 rounded-[18px]! p-3">
                  <div className="panel-3d rounded-2xl! p-1">
                    <Avatar className="size-11 rounded-xl">
                      {identity.avatarUrl ? (
                        <AvatarImage src={identity.avatarUrl} alt="" />
                      ) : null}
                      <AvatarFallback className="rounded-xl bg-linear-to-b from-indigo-400 to-indigo-600 font-semibold text-white">
                        {identity.displayName.slice(0, 1).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                  </div>
                  <div className="min-w-0 flex-1 basis-24">
                    <h3 className="text-base font-semibold wrap-anywhere">
                      {identity.displayName}
                    </h3>
                    <p className="text-muted-foreground text-sm wrap-anywhere">
                      @{identity.username}
                    </p>
                  </div>
                  <span className="chip-3d rounded-full px-3 py-1 text-xs font-medium">
                    {identity.badge}
                  </span>
                </div>
              ) : null}
              {managementActions.length ? (
                <div className="grid shrink-0 gap-2.5">
                  {managementActions.map((control) => {
                    const Glyph =
                      managementIcons[control.managementAction ?? ""] ??
                      ShieldCheck;
                    return (
                      <button
                        type="button"
                        key={control.label}
                        disabled={busy}
                        onClick={() => control.press()}
                        className="chip-3d-raised focus-visible:outline-ring flex min-h-[68px] w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-3 text-left hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 active:brightness-95 disabled:cursor-wait disabled:opacity-60 motion-safe:transition-[filter,translate] motion-safe:active:translate-y-px"
                      >
                        <span className="icon-btn-3d grid size-10 shrink-0 place-items-center rounded-xl!">
                          <Glyph
                            size={20}
                            aria-hidden
                            className={
                              control.destructive
                                ? "text-destructive"
                                : "text-primary"
                            }
                          />
                        </span>
                        <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
                          <span className="text-[15px] leading-5 font-semibold">
                            {control.label}
                          </span>
                          <span className="text-foreground/75 text-[13px] leading-[18px]">
                            {control.hint}
                          </span>
                        </span>
                        <ChevronRight
                          size={17}
                          aria-hidden
                          className="text-muted-foreground shrink-0"
                        />
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {activity?.length ? (
                <details className="surface-3d group/disclosure shrink-0 rounded-2xl! px-4 open:pb-3">
                  <summary className="focus-visible:outline-ring -mx-4 flex min-h-13 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 [&::-webkit-details-marker]:hidden">
                    Recent changes ({activity.length})
                    <DropdownIndicator />
                  </summary>
                  {activity.map((event, index) => (
                    <div
                      key={index}
                      className="border-border border-t pt-3 text-sm [&+div]:mt-3"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <strong>{event.label}</strong>
                        <time
                          className="text-muted-foreground text-xs"
                          dateTime={event.date}
                        >
                          {new Date(event.date).toLocaleString()}
                        </time>
                      </div>
                      <p className="mt-1 wrap-anywhere whitespace-pre-wrap">
                        {event.reason}
                      </p>
                    </div>
                  ))}
                </details>
              ) : null}
              {screen.review ? (
                <div className="surface-3d grid gap-1 rounded-2xl! p-4 text-sm">
                  <span className="text-muted-foreground text-xs">Reason</span>
                  <strong>{screen.review.category}</strong>
                  <span>{screen.review.detail}</span>
                  {screen.review.note ? (
                    <>
                      <span className="text-muted-foreground mt-3 text-xs">
                        Your explanation
                      </span>
                      <p className="wrap-anywhere whitespace-pre-wrap">
                        {screen.review.note}
                      </p>
                    </>
                  ) : null}
                </div>
              ) : null}
              {summary ? (
                <div className="surface-3d grid gap-1 rounded-2xl! p-4">
                  <span className="text-muted-foreground text-xs">
                    {safetyTargetName(summary.target)} · {summary.status}
                  </span>
                  <strong>{summary.category}</strong>
                  <span className="text-muted-foreground text-xs wrap-anywhere">
                    {summary.target}
                  </span>
                </div>
              ) : null}
              {step === 1 ? (
                <h3 className="text-sm font-medium">What’s wrong?</h3>
              ) : null}
              {screen.empty ? (
                <div
                  aria-live="polite"
                  className="flex flex-col items-center gap-2 px-5 py-10 text-center"
                >
                  <span className="icon-btn-3d mb-2 grid size-12 place-items-center text-orange-600">
                    <EmptyIcon />
                  </span>
                  <h3 className="font-semibold">{screen.empty.title}</h3>
                  <p className="text-muted-foreground max-w-xs text-sm">
                    {screen.empty.description}
                  </p>
                </div>
              ) : null}
              {screen.text.map((line, index) =>
                historyView ? (
                  <div
                    className="text-muted-foreground flex flex-col items-center gap-3 py-12 text-sm"
                    key={index}
                  >
                    <Inbox size={30} />
                    {line}
                  </div>
                ) : (
                  <p
                    className={`wrap-anywhere whitespace-pre-wrap ${step === 2 && index === 0 ? "text-base font-semibold" : "text-muted-foreground text-sm"}`}
                    key={index}
                  >
                    {line}
                  </p>
                )
              )}
              {screen.choices ? (
                <RadioGroup
                  aria-label={step === 1 ? "Reason" : "Subcategory"}
                  disabled={busy}
                  className={`surface-3d grid shrink-0 gap-1 rounded-2xl! p-1.5 ${step === 1 ? "sm:grid-cols-2" : ""}`}
                  value={screen.selected}
                  onValueChange={(value) => screen.select?.(value)}
                >
                  {screen.choices.map((choice) => (
                    <label
                      key={choice}
                      className="hover:bg-muted has-data-[state=checked]:bg-primary/10 has-data-[state=checked]:text-primary has-focus-visible:ring-primary flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium has-focus-visible:ring-2"
                    >
                      <RadioGroupItem value={choice} />
                      {choice}
                    </label>
                  ))}
                </RadioGroup>
              ) : null}
              {screen.search ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    screen.search?.();
                  }}
                >
                  <Input
                    type="search"
                    className="min-w-0 flex-1"
                    value={note}
                    aria-label={screen.input}
                    placeholder={screen.input}
                    maxLength={80}
                    onChange={(event) => flow.setNote(event.target.value)}
                  />
                  <Button
                    aria-label="Search"
                    type="submit"
                    variant="premium-neutral"
                    className="size-11 p-0"
                    disabled={busy}
                  >
                    <Search />
                  </Button>
                </form>
              ) : null}
              {screen.input && !screen.search ? (
                <label className="grid gap-2 text-sm">
                  {screen.input}
                  <Textarea
                    maxLength={screen.maxLength ?? 1000}
                    value={note}
                    onChange={(e) => {
                      flow.setNote(e.target.value);
                    }}
                  />
                  <span className="text-muted-foreground text-right text-xs">
                    {note.length}/{screen.maxLength ?? 1000}
                  </span>
                </label>
              ) : null}
              {error ? (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              ) : null}
              {busy ? <output>Working…</output> : null}
              {rows.length ? (
                <div className="surface-3d divide-border shrink-0 divide-y rounded-2xl! px-1.5">
                  {rows.map(({ row, press }) =>
                    row ? (
                      <button
                        key={row.id}
                        type="button"
                        disabled={busy}
                        onClick={press}
                        className="hover:bg-muted focus-visible:ring-ring grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-2 py-2.5 text-left focus-visible:ring-2"
                      >
                        <span className="grid min-w-0 gap-1">
                          <span className="text-muted-foreground text-xs">
                            {safetyTargetName(row.target)} ·{" "}
                            <span className="font-mono">
                              #{row.id.slice(0, 8)}
                            </span>
                          </span>
                          <span className="text-sm font-semibold">
                            {row.category}
                          </span>
                          <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                            <Clock3 size={12} />
                            <time dateTime={row.createdAt}>
                              {new Date(row.createdAt).toLocaleString(
                                undefined,
                                {
                                  month: "short",
                                  day: "numeric",
                                  hour: "numeric",
                                  minute: "2-digit",
                                }
                              )}
                            </time>
                            {row.assignedToMe ? " · Assigned to me" : ""}
                          </span>
                        </span>
                        <span
                          className={`chip-3d rounded-full px-2.5 py-1 text-xs font-medium capitalize ${["pending", "escalated", "appealed"].includes(row.status) ? "text-primary" : ""}`}
                        >
                          {row.status}
                        </span>
                        <ChevronRight
                          aria-hidden
                          className="text-muted-foreground size-4"
                        />
                      </button>
                    ) : null
                  )}
                </div>
              ) : null}
              <div
                className={
                  summary
                    ? "grid gap-2 sm:grid-cols-2"
                    : "grid gap-2 empty:hidden"
                }
              >
                {screen.controls
                  .filter(
                    (c) =>
                      !c.managementAction &&
                      !c.row &&
                      c !== filters &&
                      !(step && (c.primary || c.label === "Back"))
                  )
                  .map((control) => {
                    const account = control.account ?? control.managed;
                    if (account) {
                      const external = account.id.startsWith("did:");
                      return (
                        <div
                          key={account.id}
                          className="surface-3d flex flex-wrap items-center gap-3 rounded-2xl! p-3"
                        >
                          <Avatar className="size-10 rounded-xl">
                            {account.avatarUrl ? (
                              <AvatarImage src={account.avatarUrl} alt="" />
                            ) : null}
                            <AvatarFallback className="rounded-xl bg-linear-to-b from-indigo-400 to-indigo-600 font-semibold text-white">
                              {account.displayName.slice(0, 1).toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1 basis-28">
                            <p className="text-sm font-semibold wrap-anywhere">
                              {account.displayName}
                            </p>
                            <p className="text-muted-foreground text-xs wrap-anywhere">
                              {external ? account.id : `@${account.username}`}
                            </p>
                            <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                              <span className="chip-3d rounded-full px-2 py-0.5">
                                {external ? "Bluesky" : "ASM"}
                              </span>
                              {control.account
                                ? new Date(
                                    control.account.blockedAt
                                  ).toLocaleDateString()
                                : control.label}
                            </div>
                          </div>
                          <Button
                            variant="premium-neutral"
                            aria-label={`${control.managed ? "Manage" : "Unblock"} ${account.username}`}
                            className="min-h-11 px-3 text-xs"
                            disabled={busy}
                            onClick={() => control.press()}
                          >
                            {control.managed ? "Manage" : "Unblock"}
                          </Button>
                        </div>
                      );
                    }
                    return (
                      <Button
                        key={control.label}
                        variant={buttonTone(control)}
                        className={`${control.destructive ? "btn-3d-danger rounded-full!" : ""} h-auto min-h-11 px-2 text-sm! wrap-anywhere whitespace-normal ${screen.historyView && (control.label.startsWith("Filter") || control.label === "Next page") ? "col-span-full" : ""}`}
                        disabled={busy}
                        onClick={() => control.press()}
                      >
                        {control.label}
                      </Button>
                    );
                  })}
              </div>
            </div>
          </div>
          {step ? (
            <div className="border-border flex shrink-0 items-center justify-between gap-3 border-t px-5 py-4">
              <Button
                variant="premium-neutral"
                disabled={busy}
                onClick={() => flow.back()}
              >
                {step === 1 ? "Cancel" : "Back"}
              </Button>
              <Button
                variant="premium"
                disabled={!next || busy}
                onClick={next?.press}
                className="min-h-11 gap-2"
              >
                {next?.label ?? (step === 1 ? "Continue" : "Review")}
                <ArrowRight aria-hidden size={16} />
              </Button>
            </div>
          ) : null}
        </DialogContent>
      )}
    </Dialog>
  );
}
export function SafetyCenter() {
  const caseId = useSearchParams().get("caseId") ?? undefined;
  const [dismissed, setDismissed] = useState<string>();
  const request = caseId && dismissed !== caseId ? caseId : undefined;
  const [page, setPage] = useState<"blocks" | "reports" | null>(null);
  return (
    <>
      <SettingsCard id="settings-safety" className="space-y-4">
        <SettingsCardHeading
          icon={ShieldCheck}
          title="Safety center"
          description="Manage who can reach you and review account activity."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <SettingsActionRow
            accent="rose"
            icon={Ban}
            title="Blocked accounts"
            description="View or unblock accounts from ASM and Bluesky."
            onClick={() => setPage("blocks")}
          />
          <SettingsActionRow
            accent="amber"
            icon={Flag}
            title="Reports and account status"
            description="Track your reports, moderation decisions and appeals."
            onClick={() => setPage("reports")}
          />
        </div>
      </SettingsCard>
      {page || request ? (
        <SafetyDialog
          key={request}
          caseId={request}
          showBlocks={page === "blocks"}
          close={() => {
            setDismissed(caseId);
            setPage(null);
          }}
        />
      ) : null}
    </>
  );
}
function buttonTone(control: { destructive?: boolean; primary?: boolean }) {
  if (control.destructive) {
    return "premium-neutral";
  }
  return control.primary ? "premium" : "premium-neutral";
}
function BlockPanel({
  model,
  busy,
  error,
  cancel,
  confirm,
}: {
  model: ReturnType<typeof blockPresentation>;
  busy: boolean;
  error: string;
  cancel: () => void;
  confirm: () => void;
}) {
  const { account, title, subtitle, description, mode, effects, action } =
    model;
  const complete = mode === "blocked";
  const Badge = mode === "block" ? Ban : Check;
  const icons = [MessageCircleOff, UserRoundMinus, UsersRound];
  const initials = (account.displayName || account.username || "?")
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase();
  return (
    <DialogContent
      showCloseButton={false}
      className="max-h-[90dvh] max-w-[396px] gap-5 overflow-y-auto rounded-[24px]! p-5 sm:p-6"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="flex min-w-0 flex-col items-center text-center">
        <div
          aria-hidden
          className="surface-3d relative mb-4 rounded-[22px]! p-1"
        >
          <Avatar className="size-16 rounded-[18px]">
            {account.avatarUrl ? (
              <AvatarImage
                alt=""
                className="object-cover"
                src={account.avatarUrl}
              />
            ) : null}
            <AvatarFallback className="rounded-[18px] bg-linear-to-b from-indigo-400 to-indigo-600 text-xl font-semibold text-white">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span
            className={`absolute -right-1.5 -bottom-1.5 flex size-7 items-center justify-center rounded-full ${mode === "block" ? "btn-3d-danger" : "btn-3d"}`}
          >
            <Badge size={16} strokeWidth={2.5} />
          </span>
        </div>
        <DialogTitle className="max-w-full text-xl font-semibold tracking-tight wrap-anywhere">
          {title}
        </DialogTitle>
        {subtitle && !complete ? (
          <p className="text-muted-foreground mt-1 max-w-full text-sm wrap-anywhere">
            {subtitle}
          </p>
        ) : null}
        <DialogDescription
          className={complete ? "mt-2 wrap-anywhere" : "sr-only"}
        >
          {description}
        </DialogDescription>
      </div>
      {complete ? null : (
        <div>
          <ul className="surface-3d divide-border/60 divide-y rounded-2xl! px-4">
            {effects.map((effect, i) => {
              const Icon = icons[i];
              return (
                <li
                  key={effect}
                  className="flex items-start gap-3 py-3 text-sm leading-5"
                >
                  <Icon
                    aria-hidden
                    className="text-muted-foreground mt-0.5 size-4 shrink-0"
                  />
                  {effect}
                </li>
              );
            })}
          </ul>
          <p
            aria-hidden
            className="text-muted-foreground mt-4 flex items-center justify-center gap-1.5 text-xs"
          >
            <BellOff size={14} />
            {description}
          </p>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      {complete ? (
        <Button variant="premium-neutral" className="h-11" onClick={cancel}>
          Done
        </Button>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="premium-neutral"
            className="h-11 px-3 motion-reduce:transition-none!"
            disabled={busy}
            onClick={cancel}
          >
            Cancel
          </Button>
          <Button
            variant={mode === "block" ? "ghost" : "premium"}
            className={`h-11 rounded-full px-3 font-semibold motion-reduce:transition-none! ${mode === "block" ? "btn-3d-danger" : ""}`}
            disabled={busy}
            onClick={confirm}
          >
            {busy ? "Working…" : action}
          </Button>
        </div>
      )}
    </DialogContent>
  );
}
