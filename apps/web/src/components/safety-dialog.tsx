"use client";
import { SafetyWorkflow, safetyRequest } from "@asm/messages";
import type { SafetyTarget } from "@asm/messages";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
} from "@asm/ui/shadui/dialog";
import { RadioGroup, RadioGroupItem } from "@asm/ui/shadui/radio-group";
import { Textarea } from "@asm/ui/shadui/textarea";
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
        close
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
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogTitle>{screen.title}</DialogTitle>
        <DialogDescription>Asocialmedia · Trust &amp; Safety</DialogDescription>
        {screen.text.map((line, index) => (
          <p className="text-sm wrap-anywhere whitespace-pre-wrap" key={index}>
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
        {screen.input ? (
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
        <div className="grid gap-2">
          {screen.controls.map((control) => (
            <Button
              key={control.label}
              variant={buttonTone(control)}
              className="h-auto min-h-11 wrap-anywhere whitespace-normal"
              disabled={flow.busy}
              onClick={() => control.press()}
            >
              {control.label}
            </Button>
          ))}
          <Button variant="ghost" disabled={flow.busy} onClick={close}>
            Close
          </Button>
        </div>
      </DialogContent>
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
