"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Check, Copy, Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BrowserWallet, WalletOption } from "@/features/enhancement/browser-wallets";
import type { CatalogWallet } from "@/features/enhancement/wallet-catalog";
import { pairMobileWallet, WALLETCONNECT_PROJECT_ID } from "@/features/enhancement/mobile-wallet";

type Pairing = { uri?: string; provider?: BrowserWallet; error?: string };

function QRCode({ text, label }: { text: string; label: string }) {
  const [image, setImage] = useState<string | null>();

  useEffect(() => {
    let active = true;
    void import("qrcode").then(({ toDataURL }) => toDataURL(text, { width: 512, margin: 4, errorCorrectionLevel: "M" }))
      .then(
        (result) => { if (active) setImage(result); },
        () => { if (active) setImage(null); },
      );
    return () => { active = false; };
  }, [text]);

  if (image === null) return <p role="alert" className="text-sm text-red-200">The QR code couldn’t be rendered. Copy the link to continue.</p>;
  if (image === undefined) return <Loader2 aria-label="Loading QR code" className="mx-auto size-6 text-primary motion-safe:animate-spin" />;
  return <Image src={image} width={256} height={256} alt={label} unoptimized className="mx-auto h-auto w-full max-w-64 rounded-2xl border border-border" />;
}

function CopyLink({ text }: { text: string }) {
  const [result, setResult] = useState<"idle" | "copied" | "error">("idle");

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setResult("copied");
        } catch {
          setResult("error");
        }
      }}>
        {result === "copied" ? <Check /> : <Copy />}
        {result === "copied" ? "Copied" : "Copy link"}
      </Button>
      {result === "error" && <p role="alert" className="text-xs text-red-200">Couldn’t copy the link. Check your browser’s clipboard settings.</p>}
    </div>
  );
}

function MobilePairing({
  wallet, chainId, pending, onSelect,
}: {
  wallet: WalletOption;
  chainId: number;
  pending: boolean;
  onSelect: (wallet: WalletOption) => void;
}) {
  const [pairing, setPairing] = useState<Pairing>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void pairMobileWallet(chainId, controller.signal, (uri) => setPairing({ uri })).then(
      (provider) => { if (!controller.signal.aborted) setPairing({ provider }); },
      () => {
        if (!controller.signal.aborted) {
          setPairing({ error: "Mobile pairing ended. Generate a new code to try again." });
          controller.abort();
        }
      },
    );
    return () => controller.abort();
  }, [chainId, attempt]);

  if (pairing.error) return (
    <div className="space-y-3 py-4 text-center">
      <p role="alert" className="text-sm text-muted-foreground">{pairing.error}</p>
      <Button type="button" variant="outline" onClick={() => {
        setPairing({});
        setAttempt((current) => current + 1);
      }}>Generate new code</Button>
    </div>
  );

  if (pairing.provider) return (
    <div className="space-y-3 py-4 text-center">
      <p role="status" className="text-sm text-foreground">Mobile wallet connected</p>
      <Button type="button" disabled={pending} onClick={() => onSelect({ ...wallet, provider: pairing.provider })}>Verify wallet</Button>
    </div>
  );

  if (!pairing.uri) return <p role="status" className="py-4 text-center text-sm text-muted-foreground">Preparing a pairing code…</p>;

  return (
    <div className="space-y-3 text-center">
      <QRCode key={pairing.uri} text={pairing.uri} label="WalletConnect pairing QR code" />
      <p className="text-sm text-muted-foreground">Scan with the WalletConnect scanner in {wallet.name} and approve the connection.</p>
      <CopyLink text={pairing.uri} />
    </div>
  );
}

export function WalletMobile({
  wallet, catalog, chainId, pending, preview, onSelect,
}: {
  wallet: WalletOption;
  catalog?: CatalogWallet;
  chainId: number | null;
  pending: boolean;
  preview: boolean;
  onSelect: (wallet: WalletOption) => void;
}) {
  if (preview && catalog) return (
    <div className="space-y-3 text-center">
      <QRCode text={catalog.downloadUrl} label={`Sample QR code for ${wallet.name}`} />
      <p className="text-sm text-muted-foreground">This sample code opens the wallet’s official site.</p>
      <CopyLink text={catalog.downloadUrl} />
      <Button type="button" onClick={() => onSelect(wallet)}>Preview verification</Button>
    </div>
  );

  if (catalog?.mobileBrowser) return (
    <div className="space-y-3 py-4 text-center">
      <Smartphone aria-hidden className="mx-auto size-7 text-primary" />
      <p className="text-sm text-muted-foreground">Open FORGE in the Base app’s built-in browser and connect there.</p>
      <CopyLink text={new URL("/pricing", window.location.origin).href} />
    </div>
  );

  if (!WALLETCONNECT_PROJECT_ID || !chainId) {
    return <p className="py-4 text-center text-sm text-muted-foreground">Mobile pairing is unavailable. Choose Browser to connect an installed wallet.</p>;
  }

  return <MobilePairing wallet={wallet} chainId={chainId} pending={pending} onSelect={onSelect} />;
}
