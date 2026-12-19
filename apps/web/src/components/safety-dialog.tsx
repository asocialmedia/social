"use client";
import { SafetyWorkflow, safetyRequest } from "@asm/messages";
import type { blockPresentation, SafetyTarget } from "@asm/messages";
import { Avatar, AvatarFallback, AvatarImage } from "@asm/ui/shadui/avatar";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { RadioGroup, RadioGroupItem } from "@asm/ui/shadui/radio-group";
import { Textarea } from "@asm/ui/shadui/textarea";
import {
  ChevronRight,
  Search,
  Ban,
  Check,
  BellOff,
  MessageCircleOff,
  UsersRound,
  UserRoundMinus,
} from "lucide-react";
import { useState, useReducer, useEffect } from "react";

export function SafetyDialog({
  target,
  block,
  close,
}: {
  target?: SafetyTarget;
  block?: boolean;
  close: () => void;
}) {
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const [flow] = useReducer(
    (current: SafetyWorkflow) => current,
    undefined,
    () =>
      new SafetyWorkflow(
        (path, body, method) => safetyRequest("", {}, path, body, method),
        refresh,
        close,
        () => {
          window.dispatchEvent(new Event("asm:blocks-changed"));
        }
      )
  );
  useEffect(() => {
    if (target) {
      flow.start(target, block);
    } else {
      void flow.history();
    }
  }, [flow, target, block]);
  const screen = flow.screen();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !flow.busy) {
          close();
        }
      }}
    >
      {screen.confirmation ? (
        <BlockPanel
          key={screen.confirmation.mode}
          model={screen.confirmation}
          busy={flow.busy}
          error={flow.error}
          cancel={screen.controls[1]?.press ?? close}
          confirm={screen.controls[0]?.press ?? close}
        />
      ) : (
        <DialogContent
          className={`max-h-[85dvh] overflow-y-auto rounded-[22px]! p-5 ${screen.historyView ? "sm:max-w-2xl" : "sm:max-w-md"}`}
        >
          <DialogTitle className="pr-10">{screen.title}</DialogTitle>
          <DialogDescription>
            Asocialmedia · Trust &amp; Safety
          </DialogDescription>
          {screen.text.map((line, index) => (
            <p
              className="text-sm wrap-anywhere whitespace-pre-wrap"
              key={index}
            >
              {line}
            </p>
          ))}
          {screen.choices ? (
            <RadioGroup
              aria-label="Reason"
              value={screen.selected}
              onValueChange={(value) => screen.select?.(value)}
            >
              {screen.choices.map((choice) => (
                <label
                  key={choice}
                  className="hover:bg-muted flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-sm"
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
                value={flow.note}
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
                disabled={flow.busy}
              >
                <Search />
              </Button>
            </form>
          ) : null}
          {screen.input && !screen.search ? (
            <label className="grid gap-2 text-sm">
              {screen.input}
              <Textarea
                maxLength={1000}
                value={flow.note}
                onChange={(e) => {
                  flow.setNote(e.target.value);
                  refresh();
                }}
              />
              <span className="text-muted-foreground text-right text-xs">
                {flow.note.length}/1000
              </span>
            </label>
          ) : null}
          {flow.error ? (
            <p role="alert" className="text-destructive text-sm">
              {flow.error}
            </p>
          ) : null}
          {flow.busy ? <output>Working…</output> : null}
          <div
            className={
              screen.historyView
                ? "grid grid-cols-2 gap-2 sm:grid-cols-4"
                : "grid gap-2"
            }
          >
            {screen.controls.map((control) => {
              const { account, row } = control;
              if (row) {
                return (
                  <button
                    key={row.id}
                    type="button"
                    disabled={flow.busy}
                    onClick={() => control.press()}
                    className="surface-3d hover:bg-muted focus-visible:ring-ring col-span-full grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl! px-4 py-3 text-left focus-visible:ring-2"
                  >
                    <span className="grid min-w-0 gap-1.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">
                          {row.category}
                        </span>
                        <span className="chip-3d rounded-full px-2 py-0.5 text-xs capitalize">
                          {row.status}
                        </span>
                        {row.assignedToMe ? (
                          <span className="text-primary text-xs font-semibold">
                            Assigned to me
                          </span>
                        ) : null}
                      </span>
                      <span
                        className="text-muted-foreground truncate text-xs"
                        title={row.target}
                      >
                        {row.target}
                      </span>
                      <span className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                        <time dateTime={row.createdAt}>
                          {new Date(row.createdAt).toLocaleString()}
                        </time>
                        <span className="font-mono">#{row.id.slice(0, 8)}</span>
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="text-muted-foreground size-4"
                    />
                  </button>
                );
              }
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
                        {new Date(account.blockedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <Button
                      variant="premium-neutral"
                      aria-label={`Unblock ${account.username}`}
                      className="min-h-11 px-3 text-xs"
                      disabled={flow.busy}
                      onClick={() => control.press()}
                    >
                      Unblock
                    </Button>
                  </div>
                );
              }
              return (
                <Button
                  key={control.label}
                  variant={buttonTone(control)}
                  className={`h-auto min-h-11 px-2 text-sm! wrap-anywhere whitespace-normal ${screen.historyView && (control.label.startsWith("Filter") || control.label === "Next page") ? "col-span-full" : ""}`}
                  disabled={flow.busy}
                  onClick={() => control.press()}
                >
                  {control.label}
                </Button>
              );
            })}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
export function SafetyCenter() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="premium" onClick={() => setOpen(true)}>
        Safety center · Reports and account status
      </Button>
      {open ? <SafetyDialog close={() => setOpen(false)} /> : null}
    </>
  );
}
function buttonTone(control: { destructive?: boolean; primary?: boolean }) {
  if (control.destructive) {
    return "destructive";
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
