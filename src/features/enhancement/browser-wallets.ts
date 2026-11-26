"use client";

import { useSyncExternalStore } from "react";

export type BrowserWallet = {
  on?(event: string, listener: () => void): void;
  removeListener?(event: string, listener: () => void): void;
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
};

export interface WalletOption {
  id: string;
  name: string;
  icon?: string;
  provider?: BrowserWallet;
}

type InjectedWallet = BrowserWallet & { providers?: BrowserWallet[] };

export function defaultBrowserWallet() {
  return (window as Window & { ethereum?: InjectedWallet }).ethereum;
}

let listening = false;
const announced = new Map<string, WalletOption>();
const listeners = new Set<() => void>();
const empty: WalletOption[] = [];
let wallets = empty;

function publishWallets() {
  const injected = defaultBrowserWallet();
  const legacy = injected?.providers?.length ? injected.providers : injected ? [injected] : [];
  const fallback = [...new Set(legacy)]
    .filter((provider) => typeof provider?.request === "function" &&
      !Array.from(announced.values()).some((wallet) => wallet.provider === provider))
    .map((provider, index, options) => ({
      id: `browser-${index}`,
      name: options.length === 1 ? "Browser wallet" : `Browser wallet ${index + 1}`,
      provider,
    }));
  wallets = [...announced.values(), ...fallback];
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!listening) {
    listening = true;
    // Keep this listener for the page lifetime so late wallet announcements are discoverable.
    window.addEventListener("eip6963:announceProvider", (event) => {
      const detail = (event as CustomEvent).detail;
      const { info, provider } = detail ?? {};
      if (typeof info?.uuid !== "string" || !info.uuid || typeof info.name !== "string" ||
        !info.name.trim() || typeof provider?.request !== "function" || announced.has(info.uuid)) return;

      // Wallet artwork is displayed as an image. Restrict inputs to image data URIs.
      const icon = typeof info.icon === "string" && /^data:image\/(png|webp|jpeg|gif|svg\+xml)[;,]/i.test(info.icon)
        ? info.icon
        : undefined;
      announced.set(info.uuid, { id: info.uuid, name: info.name.trim(), icon, provider });
      publishWallets();
    });
  }
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  publishWallets();
  return () => { listeners.delete(listener); };
}

const idleSubscribe = () => () => {};
const emptyWallets = () => empty;
const currentWallets = () => wallets;

export function useBrowserWallets(enabled: boolean) {
  return useSyncExternalStore(
    enabled ? subscribe : idleSubscribe,
    enabled ? currentWallets : emptyWallets,
    emptyWallets,
  );
}
