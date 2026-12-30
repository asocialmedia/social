import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Download, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { socialPreview } from "@/lib/seo/social-preview";

import { MediaVerifier } from "./media-verifier";

export const metadata: Metadata = {
  ...socialPreview("verify"),
  title: "Verify media",
  description:
    "Check a file’s embedded C2PA signature against the Asocialmedia signing authority in your browser.",
  alternates: { canonical: "/verify" },
};

// The trust anchor is public and fixed for the lifetime of this build.
const pem = readFileSync(
  path.join(process.cwd(), "public", "asocialmedia-root.pem"),
  "utf-8"
);
const root = new X509Certificate(pem);
export default function VerifyPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-5 pb-12 sm:px-8">
      <header className="flex items-center justify-between border-b py-5">
        <Link
          href="/"
          className="flex items-center gap-2 font-semibold tracking-tight"
        >
          <Image src="/favicon/favicon.svg" alt="" width={26} height={26} />
          asocialmedia
        </Link>
        <Link
          href="/support"
          className="text-muted-foreground text-sm hover:underline"
        >
          Support
        </Link>
      </header>
      <div className="pt-12 pb-7 sm:pt-20">
        <span className="text-primary flex items-center gap-2 text-xs font-semibold tracking-widest uppercase">
          <ShieldCheck className="size-4" aria-hidden />
          Content credentials
        </span>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
          Verify media
        </h1>
        <p className="text-muted-foreground mt-4 max-w-xl text-base leading-relaxed">
          Check whether Asocialmedia signed a file and whether its signed
          content has changed since then.
        </p>
      </div>
      <MediaVerifier root={pem} />
      <section className="mt-9 space-y-3 text-sm leading-relaxed">
        <h2 className="text-base font-semibold">
          What a verified result means
        </h2>
        <p className="text-muted-foreground">
          The file matches a C2PA signature issued under our private certificate
          authority. This check cannot establish who created the media or
          whether it depicts a real event. Other services may not trust our
          authority.
        </p>
        <p className="text-muted-foreground">
          Use the original download. Screenshots, previews and re-encoded copies
          can lose their credentials.
        </p>
        <details className="mt-6 border-y py-4">
          <summary className="cursor-pointer font-medium">
            Asocialmedia root certificate
          </summary>
          <p className="text-muted-foreground mt-4 text-xs">
            SHA-256 fingerprint
          </p>
          <code className="mt-1 block font-mono text-xs leading-5 break-all">
            {root.fingerprint256}
          </code>
          <a
            href="/asocialmedia-root.pem"
            download
            className="text-primary mt-4 inline-flex items-center gap-2 font-medium hover:underline"
          >
            <Download className="size-4" aria-hidden />
            Download public certificate
          </a>
        </details>
      </section>
    </main>
  );
}
