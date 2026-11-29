"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { useHolderPolicy } from "@/features/enhancement/holder-access";

/**
 * The $FORGE contract address, read at runtime from the API's holder policy
 * (FORGE_HOLDER_TOKEN_ADDRESS), so publishing it needs no frontend rebuild.
 * `undefined` while loading, `null` when no address is configured.
 */
export function useTokenAddress(): string | null | undefined {
  return tokenAddressFrom(useHolderPolicy());
}

/** The validated contract address from an already-loaded policy. */
export function tokenAddressFrom(policy: { tokenAddress: string | null } | null | undefined): string | null | undefined {
  if (policy === undefined) return undefined;
  const address = policy?.tokenAddress ?? null;
  return address && /^0x[0-9a-fA-F]{40}$/.test(address) ? address : null;
}

/** "Active" once the contract address is published, otherwise "Contract pending". */
export function TokenStatusPill({ prefix }: { prefix?: string }) {
  const address = useTokenAddress();
  const active = typeof address === "string";
  return (
    <StatusPill tone={active ? "green" : "neutral"} dot>
      {prefix}{active ? "Active" : "Contract pending"}
    </StatusPill>
  );
}

/** The contract address with a copy button, or a pending note before it is published. */
export function TokenContractAddress() {
  const address = useTokenAddress();
  const [copied, setCopied] = useState<"idle" | "copied" | "error">("idle");

  if (address === undefined) {
    return <p role="status" className="text-sm text-muted-foreground">Checking the token contract…</p>;
  }
  if (address === null) {
    return <p className="text-sm text-muted-foreground">The official contract address has yet to be published.</p>;
  }
  return (
    <div className="w-full space-y-2">
      <p className="text-sm text-muted-foreground">Official $FORGE contract address</p>
      <div className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3.5 py-2.5">
        <code className="min-w-0 flex-1 font-mono text-xs break-all text-foreground sm:text-sm">{address}</code>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Copy the $FORGE contract address"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address);
              setCopied("copied");
            } catch {
              setCopied("error");
            }
          }}
        >
          {copied === "copied" ? <Check /> : <Copy />}
          {copied === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      {copied === "error" && <p role="alert" className="text-xs text-red-200">Couldn’t copy the address. Select it and copy it manually.</p>}
    </div>
  );
}
