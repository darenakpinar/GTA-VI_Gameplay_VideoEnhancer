"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Wallet } from "lucide-react";
import { WalletPicker } from "@/components/studio/wallet-picker";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { disconnectHolder, networkName, useHolderPolicy, useHolderVerification, verifyHolder } from "@/features/enhancement/holder-access";
import type { WalletOption } from "@/features/enhancement/browser-wallets";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";

const PREVIEW_TIERS = [
  { name: "Your GPU", minimum: "€6.99", allowance: "Unlimited processing for 7 days" },
  { name: "FORGE Cloud GPU", minimum: "€9.99", allowance: "Limited cloud credits" },
] as const;

function subscribeToHashChange(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function isLocalWalletPreview() {
  const { hostname, hash } = window.location;
  return (hostname === "127.0.0.1" || hostname === "localhost") && hash === "#wallet-preview";
}

export function PricingHolderAccess() {
  const preview = useSyncExternalStore(subscribeToHashChange, isLocalWalletPreview, () => false);
  const showPreview = process.env.NODE_ENV === "development" && preview;
  return <HolderConnection key={String(showPreview)} preview={showPreview} />;
}

function HolderConnection({ preview }: { preview: boolean }) {
  const livePolicy = useHolderPolicy();
  const policy = preview ? { enabled: true, minimum: null, chainId: 1, tokenAddress: null } : livePolicy;
  const [verification, setVerification] = useHolderVerification(!preview && policy?.enabled === true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingWallet, setPendingWallet] = useState<string | null>(null);
  const [error, setError] = useState("");
  const connectButton = useRef<HTMLButtonElement>(null);
  const studioLink = useRef<HTMLAnchorElement>(null);

  if (policy === undefined) {
    return <p role="status" className="mt-5 text-sm text-muted-foreground">Checking holder access…</p>;
  }
  if (policy === null) {
    return <p role="status" className="mt-5 text-sm text-muted-foreground">Holder access is temporarily unavailable. Refresh to try again.</p>;
  }
  if (!policy.enabled) {
    return (
      <div className="mt-5 space-y-3">
        <StatusPill tone="blue">Coming soon</StatusPill>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Longer exports open after the FORGE token launches. You can export clips up to {FREE_CLIP_SECONDS} seconds for free today.
        </p>
      </div>
    );
  }

  const connect = async ({ id, provider }: WalletOption) => {
    if (process.env.NODE_ENV === "development" && preview) {
      setVerification({ address: "0x1234567890abcdef1234567890abcdef12347890", expiresAt: 0 });
      setPickerOpen(false);
      return;
    }
    if (!provider) return;
    setPendingWallet(id);
    setError("");
    try {
      setVerification(await verifyHolder(policy, provider));
      setPickerOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Wallet verification failed. Try again.");
    } finally {
      setPendingWallet(null);
    }
  };

  return (
    <div className="mt-5 flex flex-col items-start gap-3">
      {preview && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill tone="blue">Wallet preview</StatusPill>
          <a href="#clip-access" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">Close preview</a>
        </div>
      )}
      {preview && (
        <>
          <p className="text-sm text-muted-foreground">Example minimum balances, shown as the euro value of the FORGE tokens you’d hold.</p>
          <dl className="grid w-full gap-2" aria-label="Sample holder tiers">
            {PREVIEW_TIERS.map((tier) => (
              <div key={tier.name} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 rounded-xl border border-border bg-background px-3.5 py-3 text-sm">
                <dt className="font-medium">{tier.name}</dt>
                <dd className="text-right font-semibold text-primary">{tier.minimum} worth of FORGE</dd>
                <dd className="col-span-2 text-xs text-muted-foreground">{tier.allowance}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">Cloud credit allowance will be set at launch.</p>
        </>
      )}
      <dl className="w-full divide-y divide-border rounded-xl border border-border bg-background px-3.5 text-sm">
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
          <dt className="text-muted-foreground">{preview ? "Sample network" : "Network"}</dt>
          <dd>{networkName(policy.chainId)}</dd>
        </div>
        {!preview && (
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
            <dt className="text-muted-foreground">Minimum balance</dt>
            <dd className="font-medium">{policy.minimum} FORGE</dd>
          </div>
        )}
      </dl>
      {!preview && <p className="text-sm text-muted-foreground">Sign a message to verify ownership. Your tokens stay in your wallet.</p>}
      {verification ? (
        <>
          <div role="status" className="flex flex-wrap items-center gap-2">
            <StatusPill tone="green" dot>{preview ? "Sample wallet verified" : "Holder access verified"}</StatusPill>
            <span className="font-mono text-xs text-muted-foreground" title={verification.address}>
              {verification.address.slice(0, 6)}…{verification.address.slice(-4)}
            </span>
          </div>
          {!preview && <Button variant="outline" onClick={async () => {
            try {
              await disconnectHolder();
              setVerification(null);
            } catch {
              setError("Could not disconnect. Try again.");
            }
          }}>Disconnect wallet</Button>}
          {error && <p role="alert">{error}</p>}
          <Button asChild>
            <Link ref={studioLink} href="/studio#gameplay-workspace">Open Studio <ArrowRight /></Link>
          </Button>
        </>
      ) : (
        <Button ref={connectButton} type="button" aria-haspopup="dialog" onClick={() => {
          setError("");
          setPickerOpen(true);
        }} disabled={!preview && verification === undefined}>
          <Wallet />
          Connect wallet
        </Button>
      )}
      <WalletPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={connect}
        network={networkName(policy.chainId)}
        chainId={policy.chainId}
        pendingWallet={pendingWallet}
        error={error}
        preview={preview}
        returnFocus={() => (connectButton.current ?? studioLink.current)?.focus({ preventScroll: true })}
      />
    </div>
  );
}
