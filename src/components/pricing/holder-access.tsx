"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Wallet } from "lucide-react";
import { WalletPicker } from "@/components/studio/wallet-picker";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { disconnectHolder, networkName, tierMinimum, useHolderPolicy, useHolderVerification, verifyHolder, type HolderPolicy } from "@/features/enhancement/holder-access";
import type { WalletOption } from "@/features/enhancement/browser-wallets";
import { CLOUD_HOLDER_VALUE_EUR, CLOUD_PRICING_MAX_SECONDS, LOCAL_HOLDER_VALUE_EUR, LOCAL_PRICING_MAX_SECONDS } from "@/features/pricing/calculator";
import { FREE_CLIP_SECONDS } from "@/lib/config/limits";

const euros = (value: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(value);
// Token prices can be fractions of a cent; keep four significant digits.
const tokenPrice = (value: number) =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumSignificantDigits: 4 }).format(value);
const tokens = (value: string | null) => (value ? Number(value).toLocaleString("en-US") : "—");

const PREVIEW_TIERS = [
  { name: "Your GPU", minimum: euros(LOCAL_HOLDER_VALUE_EUR), allowance: `Clips up to ${LOCAL_PRICING_MAX_SECONDS} seconds` },
  { name: "FORGE Cloud GPU", minimum: euros(CLOUD_HOLDER_VALUE_EUR), allowance: `Clips up to ${CLOUD_PRICING_MAX_SECONDS} seconds` },
] as const;

/** Each tier's token minimum with its euro value, then the live price or a pending note. */
function HolderTiers({ policy }: { policy: HolderPolicy }) {
  const value = policy.valueEur ?? { local: LOCAL_HOLDER_VALUE_EUR, cloud: CLOUD_HOLDER_VALUE_EUR };
  const rows = [
    { tier: "local" as const, label: `Your GPU · up to ${LOCAL_PRICING_MAX_SECONDS} s` },
    { tier: "cloud" as const, label: `FORGE Cloud · up to ${CLOUD_PRICING_MAX_SECONDS} s` },
  ];
  const price = policy.price;
  return (
    <>
      {rows.map(({ tier, label }) => (
        <div key={tier} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right">
            <span className="font-medium">{tokens(tierMinimum(policy, tier))} FORGE</span>
            {price && <span className="text-muted-foreground"> ≈ {euros(value[tier])}</span>}
          </dd>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
        <dt className="text-muted-foreground">FORGE price</dt>
        <dd className="text-right">
          {price ? (
            <>
              <span className="font-medium">{tokenPrice(price.eur)}</span>
              <span className="block text-xs text-muted-foreground">
                Updated {new Date(price.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {price.source}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">Live price pending · fixed minimum until FORGE trades</span>
          )}
        </dd>
      </div>
    </>
  );
}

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
  // Robinhood Chain mainnet (4663) for the local design preview.
  const policy = preview ? { enabled: true, minimum: null, chainId: 4663, tokenAddress: null } : livePolicy;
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
        <StatusPill tone="neutral">Holder verification offline</StatusPill>
        <p className="text-sm leading-relaxed text-muted-foreground">
          You can export clips up to {FREE_CLIP_SECONDS} seconds for free today.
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
      {!preview && <StatusPill tone="green" dot>Holder verification active</StatusPill>}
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

        </>
      )}
      <dl className="w-full divide-y divide-border rounded-xl border border-border bg-background px-3.5 text-sm">
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2.5">
          <dt className="text-muted-foreground">{preview ? "Sample network" : "Network"}</dt>
          <dd>{networkName(policy.chainId)}</dd>
        </div>
        {!preview && <HolderTiers policy={policy} />}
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
