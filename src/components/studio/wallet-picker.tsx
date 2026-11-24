"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { Dialog, Tabs } from "radix-ui";
import { ArrowLeft, ExternalLink, Monitor, Search, Smartphone, Wallet, X } from "lucide-react";
import { LogoMark } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { useBrowserWallets, type WalletOption } from "@/features/enhancement/browser-wallets";
import { catalogWalletFor, WALLET_CATALOG, walletChoices } from "@/features/enhancement/wallet-catalog";
import { WalletMobile } from "./wallet-mobile";

interface WalletPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (wallet: WalletOption) => void;
  network: string;
  chainId: number | null;
  pendingWallet: string | null;
  error: string;
  preview?: boolean;
  returnFocus?: () => void;
}

function WalletIcon({ wallet }: { wallet: WalletOption }) {
  return (
    <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-primary/15 bg-primary/8 text-primary">
      {wallet.icon
        ? <Image src={wallet.icon} alt="" width={32} height={32} unoptimized className="size-8 object-contain" />
        : <Wallet aria-hidden className="size-5" />}
    </span>
  );
}

const tabStyle = "inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none data-[state=active]:bg-primary/18 data-[state=active]:text-foreground";

export function WalletPicker({
  open, onOpenChange, onSelect, network, chainId, pendingWallet, error, preview = false, returnFocus,
}: WalletPickerProps) {
  const installed = useBrowserWallets(open && !preview);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<WalletOption | null>(null);
  const [attempted, setAttempted] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const wallets = preview ? WALLET_CATALOG : walletChoices(installed);
  const visibleWallets = wallets.filter((wallet) => wallet.name.toLowerCase().includes(query.trim().toLowerCase()));
  const catalog = selected ? catalogWalletFor(selected.name) : undefined;
  const wallet = selected && (wallets.find((option) => option.id === selected.id) ??
    installed.find((option) => catalog && catalogWalletFor(option.name)?.id === catalog.id) ?? selected);
  const pending = Boolean(pendingWallet);

  function selectMethod(wallet: WalletOption) {
    setAttempted(true);
    onSelect(wallet);
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm motion-safe:animate-in motion-safe:fade-in-0" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-[71] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[27rem] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-primary/25 bg-card text-foreground shadow-[0_24px_96px_-28px_#000] outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95"
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            opener.current = active instanceof HTMLElement ? active : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            setQuery("");
            setSelected(null);
            setAttempted(false);
            if (returnFocus) returnFocus();
            else opener.current?.focus();
          }}
        >
          <header className="border-b border-border bg-gradient-to-br from-primary/10 to-transparent px-5 py-4 sm:px-6">
            <div className="mb-3 flex items-center justify-between gap-4">
              {wallet ? (
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to all wallets" disabled={pending} onClick={() => {
                  setSelected(null);
                  setAttempted(false);
                }}><ArrowLeft /></Button>
              ) : <LogoMark className="size-6" />}
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Close wallet picker" disabled={pending}><X /></Button>
              </Dialog.Close>
            </div>
            <div className="flex items-center gap-3">
              {wallet && <WalletIcon wallet={wallet} />}
              <div className="min-w-0">
                <Dialog.Title className="break-words text-2xl font-semibold tracking-tight">{wallet?.name ?? "Choose your wallet"}</Dialog.Title>
                <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                  {wallet ? "Connect on your phone or in this browser." : preview ? "Choose a wallet to preview the connection." : "Choose a wallet to verify FORGE holder access."}
                </Dialog.Description>
              </div>
            </div>
          </header>

          <div className="space-y-4 px-5 py-4 sm:px-6">
            {wallet ? (
              <Tabs.Root defaultValue={wallet.provider ? "browser" : "mobile"}>
                <Tabs.List aria-label="Connection method" className="mb-4 flex gap-1 rounded-xl border border-border bg-background p-1">
                  <Tabs.Trigger value="mobile" className={tabStyle} disabled={pending}><Smartphone aria-hidden className="size-4" />Mobile</Tabs.Trigger>
                  <Tabs.Trigger value="browser" className={tabStyle} disabled={pending}><Monitor aria-hidden className="size-4" />Browser</Tabs.Trigger>
                </Tabs.List>
                <Tabs.Content value="mobile" className="rounded-lg focus-visible:outline focus-visible:outline-primary">
                  <WalletMobile wallet={wallet} catalog={catalog} chainId={chainId} preview={preview} pending={pending} onSelect={selectMethod} />
                </Tabs.Content>
                <Tabs.Content value="browser" className="space-y-3 rounded-lg py-3 text-center focus-visible:outline focus-visible:outline-primary">
                  {wallet.provider || preview ? (
                    <>
                      <p className="text-sm text-muted-foreground">
                        {preview ? "Try the browser flow with a sample wallet." : "Approve the connection and sign the ownership message in your extension."}
                      </p>
                      <Button type="button" disabled={pending} onClick={() => selectMethod(wallet)}>
                        {preview ? "Try browser connection" : "Connect in browser"}
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium">{wallet.name} isn’t detected in this browser.</p>
                      {catalog && (
                        <Button variant="outline" asChild>
                          <a href={catalog.downloadUrl} target="_blank" rel="noopener noreferrer">Get {wallet.name} <ExternalLink /></a>
                        </Button>
                      )}
                    </>
                  )}
                </Tabs.Content>
              </Tabs.Root>
            ) : (
              <>
                <label className="flex items-center gap-2.5 rounded-xl border border-border bg-background px-3 py-2.5 text-muted-foreground focus-within:border-primary/55">
                  <Search aria-hidden className="size-4 shrink-0" />
                  <span className="sr-only">Search wallets</span>
                  <input className="w-full text-sm text-foreground outline-none placeholder:text-muted-foreground" value={query}
                    onChange={(event) => setQuery(event.target.value)} placeholder="Search wallets" />
                </label>
                <ul className="grid grid-cols-2 gap-2 min-[360px]:grid-cols-3" aria-label="All wallets">
                  {visibleWallets.map((option) => (
                    <li key={option.id} className="min-w-0">
                      <button type="button" onClick={() => { setSelected(option); setAttempted(false); }}
                        className="flex h-full min-h-25 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-border bg-background px-2 py-3 text-center transition hover:border-primary/40 hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none">
                        <WalletIcon wallet={option} />
                        <span className="text-xs leading-tight font-medium">{option.name}</span>
                        {option.provider && <span className="text-[0.65rem] text-muted-foreground">Detected</span>}
                      </button>
                    </li>
                  ))}
                </ul>
                {visibleWallets.length === 0 && <p role="status" className="py-3 text-sm text-muted-foreground">No wallets match your search.</p>}
              </>
            )}

            {pending && <p role="status" className="text-center text-sm text-muted-foreground">Continue in your wallet to verify access.</p>}
            {attempted && error && <p role="alert" className="rounded-lg border border-red-400/25 bg-red-950/30 px-3 py-2.5 text-sm text-red-200">{error}</p>}
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5 text-xs sm:px-6">
            <span className="text-muted-foreground">{preview ? "Sample network" : "Required network"}</span>
            <span className="font-mono text-accent-foreground">{network}</span>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
