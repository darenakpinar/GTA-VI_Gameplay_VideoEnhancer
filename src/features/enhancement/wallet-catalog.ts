import type { WalletOption } from "./browser-wallets";

export interface CatalogWallet extends WalletOption {
  downloadUrl: string;
  matches: (name: string) => boolean;
  mobileBrowser?: boolean;
}

export const WALLET_CATALOG: CatalogWallet[] = [
  // First: $FORGE is on Robinhood Chain, which Robinhood Wallet supports natively. Mobile only
  // (no browser extension): visitors scan the WalletConnect QR or use the app's dapp browser.
  // No logo file yet, so the picker shows its generic wallet icon.
  { id: "robinhood", name: "Robinhood Wallet", downloadUrl: "https://robinhood.com/web3-wallet/", matches: (name) => name === "robinhoodwallet" || name === "robinhood" },
  { id: "metamask", name: "MetaMask", icon: "/wallets/metamask.svg", downloadUrl: "https://metamask.io/download/", matches: (name) => name === "metamask" },
  { id: "trust", name: "Trust Wallet", icon: "/wallets/trust.svg", downloadUrl: "https://trustwallet.com/download", matches: (name) => name === "trustwallet" },
  { id: "coinbase", name: "Coinbase Wallet", icon: "/wallets/coinbase.svg", downloadUrl: "https://www.coinbase.com/wallet/downloads", matches: (name) => name === "coinbasewallet" || name === "baseapp", mobileBrowser: true },
  { id: "binance", name: "Binance Wallet", icon: "/wallets/binance.svg", downloadUrl: "https://www.binance.com/en/support/faq/detail/ebfa9f504ec548968bf0c1ed591a3eaa", matches: (name) => name.startsWith("binance") },
  { id: "rainbow", name: "Rainbow", icon: "/wallets/rainbow.svg", downloadUrl: "https://rainbow.me/", matches: (name) => name === "rainbow" || name === "rainbowwallet" },
  { id: "rabby", name: "Rabby Wallet", icon: "/wallets/rabby.svg", downloadUrl: "https://rabby.io/", matches: (name) => name === "rabbywallet" || name === "rabby" },
];

export function catalogWalletFor(name: string) {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return WALLET_CATALOG.find((wallet) => wallet.matches(normalized));
}

export function walletChoices(installed: WalletOption[]) {
  const browserWallets = installed.map((wallet) => {
    const catalogEntry = catalogWalletFor(wallet.name);
    return { ...wallet, icon: catalogEntry?.icon ?? wallet.icon };
  });
  const uninstalled = WALLET_CATALOG.filter(
    (catalogEntry) => !installed.some((wallet) => catalogWalletFor(wallet.name)?.id === catalogEntry.id),
  );
  return [...browserWallets, ...uninstalled];
}
