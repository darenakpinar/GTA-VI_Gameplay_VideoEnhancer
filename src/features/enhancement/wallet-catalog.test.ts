import { describe, expect, it } from "vitest";
import { catalogWalletFor, WALLET_CATALOG, walletChoices } from "./wallet-catalog";

const provider = { request: async () => null };

describe("wallet catalog", () => {
  it("lists Robinhood Wallet first, with its official page and the QR path", () => {
    const [first] = WALLET_CATALOG;
    expect(first).toMatchObject({ id: "robinhood", name: "Robinhood Wallet", downloadUrl: "https://robinhood.com/web3-wallet/" });
    // WalletConnect QR, not the "open in the wallet's browser" note used for Base.
    expect(first.mobileBrowser).toBeUndefined();
    // No logo file yet: the picker falls back to its generic wallet icon.
    expect(first.icon).toBeUndefined();
  });

  it("recognises Robinhood Wallet's injected provider by name", () => {
    expect(catalogWalletFor("Robinhood Wallet")?.id).toBe("robinhood");
    expect(catalogWalletFor("MetaMask")?.id).toBe("metamask");
    expect(catalogWalletFor("Some Other Wallet")).toBeUndefined();
  });

  it("offers Robinhood Wallet when it isn't installed, and doesn't duplicate it when it is", () => {
    expect(walletChoices([]).map((wallet) => wallet.id)).toContain("robinhood");
    const installed = walletChoices([{ id: "eip6963-rh", name: "Robinhood Wallet", provider }]);
    expect(installed.filter((wallet) => wallet.name === "Robinhood Wallet")).toHaveLength(1);
    expect(installed[0].id).toBe("eip6963-rh");
  });

  it("keeps catalog ids unique", () => {
    const ids = WALLET_CATALOG.map((wallet) => wallet.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
