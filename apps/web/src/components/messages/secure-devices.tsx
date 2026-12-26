"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@asm/ui/shadui/dialog";
import { Textarea } from "@asm/ui/shadui/textarea";
import { MonitorSmartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";

import type { deliveryClient } from "@/lib/messages/secure/delivery";

import { PreviousHistory, PrivateDirect } from "./private-direct";

type Client = ReturnType<ReturnType<typeof deliveryClient>>;
type Directory = Awaited<ReturnType<Client["devices"]>>["devices"];

async function openBrowser(actor: string) {
  const { currentBrowser } = await import("@/lib/messages/secure/enrollment");
  return currentBrowser(actor);
}

async function openSavedDen(actor: string, room: string) {
  const { departedDenHistory } =
    await import("@/lib/messages/secure/den-thread");
  return departedDenHistory(actor, room);
}

function SavedDenHistory({ actor, room }: { actor: string; room: string }) {
  const [history, setHistory] =
    useState<Awaited<ReturnType<typeof openSavedDen>>>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    setFailed(false);
    try {
      setHistory(await openSavedDen(actor, room));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          className="icon-btn-3d flex size-8 shrink-0 items-center justify-center rounded-full"
          type="button"
          aria-label="Read saved Den history"
        >
          <MonitorSmartphone className="size-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Saved Den history</DialogTitle>
          <DialogDescription>
            You're no longer a member. Only text saved on this browser is
            available to read or export.
          </DialogDescription>
        </DialogHeader>
        {history === undefined ? (
          <Button disabled={busy} onClick={load}>
            Read saved text
          </Button>
        ) : null}
        {history?.previousVersions.length ? (
          <PreviousHistory thread={history} community={false} />
        ) : null}
        {history !== undefined && !history?.previousVersions.length ? (
          <p>No saved memberships on this browser.</p>
        ) : null}
        {failed ? <p role="alert">Couldn’t open saved Den history.</p> : null}
      </DialogContent>
    </Dialog>
  );
}

export default function SecureDevices({
  actor,
  peer,
  den,
  room,
  membershipSeq = 0,
  departed = false,
  onActivated,
}: {
  membershipSeq?: number;
  departed?: boolean;
  onActivated?: () => void;
  actor: string;
  peer?: string;
  den?: import("@/lib/messages/secure/roster").DenMembership;
  room: string;
}) {
  const [active, setActive] = useState<{
    client: Client;
    id: string;
    code: string;
  } | null>(null);
  const [checkpoint, setCheckpoint] = useState<string>();
  const [devices, setDevices] = useState<Directory | null>(null);
  const [code, setCode] = useState("");
  const [revoke, setRevoke] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  function clearDeviceState() {
    setActive(null);
    setCheckpoint(undefined);
    setDevices(null);
    setRevoke("");
    setCode("");
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch {
      clearDeviceState();
      setNotice(
        "Couldn’t complete the request. Check your connection and close any other tab using this device."
      );
    }
    setBusy(false);
  }
  async function connect() {
    const browser = await openBrowser(actor);
    if (!browser.delivery) {
      throw new Error("No signing key");
    }
    const client = browser.delivery(room);
    const current = {
      client,
      id: browser.id,
      code: await client.pairingCode(),
    };
    try {
      await client.enroll();
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 403) {
        clearDeviceState();
        setActive(current);
        setNotice(
          "This device needs approval or has been revoked. A revoked device cannot be linked again."
        );
        return;
      }
      throw error;
    }
    try {
      const directory = await client.devices(actor, setCheckpoint);
      setActive(current);
      setDevices(directory.devices);
    } catch {
      clearDeviceState();
      setNotice(
        "Couldn’t verify this browser against the device list. Check your connection and verify your devices before trying again."
      );
    }
  }
  if (
    departed ||
    (den && !den.members.includes(actor) && !room.startsWith("thread_"))
  ) {
    return (
      <SavedDenHistory
        key={JSON.stringify([actor, room])}
        actor={actor}
        room={room}
      />
    );
  }
  const label = active ? "Refresh devices" : "Set up or open this browser";
  return (
    <Dialog
      onOpenChange={() => {
        clearDeviceState();
        setNotice("");
      }}
    >
      <DialogTrigger asChild>
        <button
          className="icon-btn-3d flex size-8 shrink-0 items-center justify-center rounded-full"
          type="button"
          aria-label="Manage encrypted devices"
        >
          <MonitorSmartphone className="size-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Encrypted devices</DialogTitle>
          <DialogDescription>
            {room.startsWith("thread_")
              ? "Only invited members with verified devices can participate here. The thread creator coordinates verification. Ordinary messages remain visible to community moderators."
              : "Private delivery pilot. Linking a device leaves existing chats and account recovery unchanged. Switch delivery only after everyone has verified their devices."}
          </DialogDescription>
        </DialogHeader>
        {notice ? <output className="text-sm">{notice}</output> : null}
        {active && !devices ? (
          <div className="space-y-2">
            <p className="text-sm">
              Use a linked device to approve this code in person. Only share it
              with your own devices.
            </p>
            <QRCodeSVG
              value={active.code}
              marginSize={4}
              size={224}
              className="mx-auto rounded-lg"
            />
            <Textarea
              readOnly
              aria-label="This browser’s linking code"
              value={active.code}
            />
          </div>
        ) : null}
        {devices && active ? (
          <div className="space-y-3">
            {checkpoint ? (
              <details className="text-sm">
                <summary className="cursor-pointer">
                  Verified directory checkpoint
                </summary>
                <p className="my-2">
                  Compare this with a trusted device. Matching versions must
                  have the same code. Use the offline auditor for different
                  versions.
                </p>
                <code className="block text-xs break-all select-all">
                  {checkpoint}
                </code>
              </details>
            ) : null}
            {devices.map((item) => (
              <div
                key={item.device}
                className="surface-3d space-y-2 rounded-xl p-3"
              >
                <div className="text-sm font-medium">
                  {item.device === active.id ? "This browser" : "Linked device"}
                </div>
                <code className="block text-xs break-all">{item.device}</code>
                <code className="text-muted-foreground block text-xs break-all">
                  {item.fingerprint}
                </code>
                {item.device === active.id ? null : (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (revoke !== item.device) {
                        setRevoke(item.device);
                        return;
                      }
                      run(async () => {
                        await active.client.revoke(item.device);
                        setRevoke("");
                        await connect();
                      });
                    }}
                  >
                    {revoke === item.device ? "Confirm revocation" : "Revoke"}
                  </Button>
                )}
              </div>
            ))}
            <label className="block text-sm">
              Link another browser
              <Textarea
                disabled={busy}
                value={code}
                maxLength={1024}
                onChange={(event) => setCode(event.target.value)}
                placeholder="Paste the code from your other device"
              />
            </label>
            <p className="text-muted-foreground text-xs">
              Only approve a code you collected directly from your own browser.
              Never approve a code sent in a message.
            </p>
            <Button
              disabled={busy || !code.trim()}
              onClick={() =>
                run(async () => {
                  await active.client.approve(code.trim());
                  setCode("");
                  setNotice(
                    "Approved for five minutes. Finish linking on the other browser."
                  );
                })
              }
            >
              Approve device
            </Button>
          </div>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => run(connect)}>
          {busy ? "Checking…" : label}
        </Button>
        {(peer || den) && active && devices ? (
          <PrivateDirect
            membershipSeq={membershipSeq}
            onActivated={onActivated}
            key={JSON.stringify([actor, room, peer, den?.version])}
            den={den}
            actor={actor}
            peer={peer}
            room={room}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
