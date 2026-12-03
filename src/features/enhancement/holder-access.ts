"use client";

import { useEffect, useRef, useState } from "react";
import { API_BASE_URL, browserApiUrl } from "@/lib/config/site";
import { defaultBrowserWallet, type BrowserWallet } from "./browser-wallets";
import { ensureWalletChain } from "./wallet-chain";

interface WalletStatus {
  address: string | null;
  expiresInMs: number;
}

interface HolderVerification {
  address: string;
  expiresAt: number;
}

export type HolderTier = "local" | "cloud";

export interface HolderPrice {
  /** Price of one token in euros and US dollars. */
  eur: number;
  usd: number;
  /** ISO time the price was read. */
  updatedAt: string;
  source: string;
}

export interface HolderPolicy {
  enabled: boolean;
  /** Local-tier minimum in whole tokens (kept for older API responses). */
  minimum: string | null;
  chainId: number | null;
  tokenAddress: string | null;
  /** Whole-token minimums per tier; follow the live EUR price when `price` is set. */
  minimums?: Record<HolderTier, string> | null;
  /** Euro value each tier requires. */
  valueEur?: Record<HolderTier, number>;
  /** Live price, or null until the token has a priced pool (minimums then use the fixed floor). */
  price?: HolderPrice | null;
}

/** Whole tokens a tier needs, falling back to the single `minimum` from older APIs. */
export function tierMinimum(policy: HolderPolicy, tier: HolderTier): string | null {
  return policy.minimums?.[tier] ?? policy.minimum;
}

async function walletApi<T>(path: string, body?: object): Promise<T> {
  const baseUrl = browserApiUrl();
  if (!baseUrl) throw new Error("Wallet verification is unavailable.");
  const response = await fetch(`${baseUrl}/api/v1/wallet/${path}`, {
    method: body ? "POST" : "GET",
    credentials: "include",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? "Wallet verification is unavailable.");
  return data;
}

export function useHolderPolicy() {
  const [policy, setPolicy] = useState<HolderPolicy | null>();
  useEffect(() => {
    if (!API_BASE_URL) return;
    let active = true;
    walletApi<HolderPolicy>("policy").then(value => {
      if (active) setPolicy(value);
    }).catch(() => {
      if (active) setPolicy(null);
    });
    return () => { active = false; };
  }, []);
  return API_BASE_URL ? policy : { enabled: false, minimum: null, chainId: null, tokenAddress: null };
}

export async function getHolderVerification(): Promise<HolderVerification | null> {
  const { address, expiresInMs } = await walletApi<WalletStatus>("status");
  return address && expiresInMs > 0 ? { address, expiresAt: Date.now() + expiresInMs } : null;
}

export async function disconnectHolder() {
  await walletApi("disconnect", {});
  stopWatchingWallet?.();
  window.dispatchEvent(new Event("forge:holder-disconnected"));
}

let stopWatchingWallet: (() => void) | undefined;

export function useHolderVerification(enabled: boolean) {
  const [verification, setVerification] = useState<HolderVerification | null>();
  const generation = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    function clear() {
      generation.current += 1;
      setVerification(null);
    }
    window.addEventListener("forge:holder-disconnected", clear);
    const requestGeneration = generation.current;
    function applyStatus(value: HolderVerification | null) {
      if (active && requestGeneration === generation.current) setVerification(value);
    }
    getHolderVerification().then(applyStatus, () => applyStatus(null));
    return () => {
      active = false;
      window.removeEventListener("forge:holder-disconnected", clear);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !verification) return;
    const timeout = window.setTimeout(() => setVerification(null), verification.expiresAt - Date.now());
    return () => window.clearTimeout(timeout);
  }, [enabled, verification]);

  function rememberVerification(value: HolderVerification | null) {
    generation.current += 1;
    setVerification(value);
  }

  return [verification, rememberVerification] as const;
}

export function networkName(chainId: number | null) {
  if (chainId === 1) return "Ethereum mainnet";
  if (chainId === 4663) return "Robinhood Chain";
  return `chain ${chainId}`;
}

export async function verifyHolder(policy: HolderPolicy, provider = defaultBrowserWallet()) {
  if (!provider) throw new Error("Enable a wallet extension that supports Robinhood Chain, or open FORGE in your wallet's browser.");
  const accounts = await requestWallet(provider, { method: "eth_requestAccounts" });
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw new Error("Choose a wallet account to continue.");
  const address = accounts[0];
  if (policy.chainId === null) throw new Error("Holder verification is unavailable right now.");
  // Switch the wallet to the token's network, offering to add it if the wallet doesn't know it.
  await ensureWalletChain(provider, policy.chainId, networkName(policy.chainId));
  const { message } = await walletApi<{ message: string }>("challenge", { address });
  const bytes = Array.from(new TextEncoder().encode(message), byte => byte.toString(16).padStart(2, "0")).join("");
  const signature = await requestWallet(provider, { method: "personal_sign", params: ["0x" + bytes, address] });
  // Watch before the final account check so a switch during the API call is observed.
  stopWatchingWallet?.();
  const events = ["accountsChanged", "chainChanged", "disconnect"];
  let changed = false;
  let verified = false;
  const forget = () => {
    for (const event of events) provider.removeListener?.(event, revoke);
    if (stopWatchingWallet === forget) stopWatchingWallet = undefined;
  };
  const revoke = () => {
    changed = true;
    forget();
    if (verified) {
      window.dispatchEvent(new Event("forge:holder-disconnected"));
      void disconnectHolder().catch(() => {});
    }
  };
  if (provider.on && provider.removeListener) {
    for (const event of events) provider.on(event, revoke);
    stopWatchingWallet = forget;
  }
  const changedMessage = "Your wallet changed. Connect again to verify the selected account.";
  try {
    const current = await requestWallet(provider, { method: "eth_accounts" });
    const currentChain = await requestWallet(provider, { method: "eth_chainId" });
    if (changed || !Array.isArray(current) || String(current[0]).toLowerCase() !== address.toLowerCase() ||
        Number(currentChain) !== policy.chainId) throw new Error(changedMessage);

    const proof = await walletApi<WalletStatus>("verify", { address, signature });
    if (changed || !proof.address) {
      await disconnectHolder();
      throw new Error(changedMessage);
    }
    verified = true;
    return { address: proof.address, expiresAt: Date.now() + proof.expiresInMs };
  } catch (error) {
    forget();
    throw error;
  }
}

async function requestWallet(provider: BrowserWallet, args: Parameters<BrowserWallet["request"]>[0]) {
  try {
    return await provider.request(args);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
    if (code === 4001) throw new Error("You canceled the wallet request. Try again when you’re ready.");
    if (code === -32002) throw new Error("Open your wallet to finish the request already in progress.");
    throw new Error("The wallet request failed. Open your wallet and try again.");
  }
}
