"use client";

import { useEffect, useRef, useState } from "react";
import { API_BASE_URL, browserApiUrl } from "@/lib/config/site";
import { defaultBrowserWallet, type BrowserWallet } from "./browser-wallets";

interface WalletStatus {
  address: string | null;
  expiresInMs: number;
}

interface HolderVerification {
  address: string;
  expiresAt: number;
}

interface HolderPolicy {
  enabled: boolean;
  minimum: string | null;
  chainId: number | null;
  tokenAddress: string | null;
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

export function useHolderVerification(enabled: boolean) {
  const [verification, setVerification] = useState<HolderVerification | null>();
  const generation = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const requestGeneration = generation.current;
    function applyStatus(value: HolderVerification | null) {
      if (active && requestGeneration === generation.current) setVerification(value);
    }
    getHolderVerification().then(applyStatus, () => applyStatus(null));
    return () => { active = false; };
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
  if (!provider) throw new Error("Enable your Ethereum-compatible wallet extension or open FORGE in your wallet browser.");
  const accounts = await requestWallet(provider, { method: "eth_requestAccounts" });
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string") throw new Error("Choose a wallet account to continue.");
  const address = accounts[0];
  const chain = await requestWallet(provider, { method: "eth_chainId" });
  if (Number(chain) !== policy.chainId) throw new Error(`Switch your wallet to ${networkName(policy.chainId)} and try again.`);
  const { message } = await walletApi<{ message: string }>("challenge", { address });
  const bytes = Array.from(new TextEncoder().encode(message), byte => byte.toString(16).padStart(2, "0")).join("");
  const signature = await requestWallet(provider, { method: "personal_sign", params: ["0x" + bytes, address] });
  const proof = await walletApi<{ address: string; expiresInMs: number }>("verify", { address, signature });
  return { address: proof.address, expiresAt: Date.now() + proof.expiresInMs };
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
