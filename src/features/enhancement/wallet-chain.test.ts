import { describe, expect, it } from "vitest";
import type { BrowserWallet } from "./browser-wallets";
import { CHAIN_DETAILS, ensureWalletChain, walletErrorCode } from "./wallet-chain";

const ROBINHOOD = 4663;
const NAME = "Robinhood Chain";

type Behaviour = {
  /** Chains the wallet already knows. */
  known?: number[];
  /** Error thrown by wallet_switchEthereumChain for an unknown chain. */
  unknownError?: (chain: string) => unknown;
  declineSwitch?: boolean;
  declineAdd?: boolean;
  /** The wallet adds a network without switching to it. */
  addWithoutSwitch?: boolean;
  /** The wallet doesn't support switching at all (e.g. a WalletConnect session). */
  noSwitchSupport?: boolean;
};

function fakeWallet(start: number, behaviour: Behaviour = {}) {
  let chain = start;
  const known = new Set(behaviour.known ?? [1, start]);
  const calls: { method: string; params?: unknown[] }[] = [];
  const provider: BrowserWallet = {
    async request({ method, params }) {
      calls.push({ method, params });
      if (method === "eth_chainId") return "0x" + chain.toString(16);
      if (method === "wallet_switchEthereumChain") {
        if (behaviour.noSwitchSupport) throw new Error("Unsupported wallet request.");
        if (behaviour.declineSwitch) throw { code: 4001, message: "User rejected the request." };
        const target = Number((params?.[0] as { chainId: string }).chainId);
        if (!known.has(target)) {
          throw behaviour.unknownError?.((params?.[0] as { chainId: string }).chainId) ??
            { code: 4902, message: "Unrecognized chain ID" };
        }
        chain = target;
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        if (behaviour.declineAdd) throw { code: 4001, message: "User rejected the request." };
        const target = Number((params?.[0] as { chainId: string }).chainId);
        known.add(target);
        if (!behaviour.addWithoutSwitch) chain = target;
        return null;
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  return { provider, calls, chain: () => chain };
}

const methods = (calls: { method: string }[]) => calls.map((call) => call.method);

describe("ensureWalletChain", () => {
  it("does nothing when the wallet is already on the chain", async () => {
    const wallet = fakeWallet(ROBINHOOD);
    await ensureWalletChain(wallet.provider, ROBINHOOD, NAME);
    expect(methods(wallet.calls)).toEqual(["eth_chainId"]);
  });

  it("switches a wallet that already knows the chain", async () => {
    const wallet = fakeWallet(1, { known: [1, ROBINHOOD] });
    await ensureWalletChain(wallet.provider, ROBINHOOD, NAME);
    expect(wallet.chain()).toBe(ROBINHOOD);
    expect(wallet.calls[1]).toEqual({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1237" }] });
    expect(methods(wallet.calls)).not.toContain("wallet_addEthereumChain");
  });

  it("adds Robinhood Chain with its official details when the wallet doesn't know it", async () => {
    const wallet = fakeWallet(1);
    await ensureWalletChain(wallet.provider, ROBINHOOD, NAME);
    expect(wallet.chain()).toBe(ROBINHOOD);
    const add = wallet.calls.find((call) => call.method === "wallet_addEthereumChain");
    expect(add?.params).toEqual([{ chainId: "0x1237", ...CHAIN_DETAILS[ROBINHOOD] }]);
    expect(CHAIN_DETAILS[ROBINHOOD]).toMatchObject({
      chainName: "Robinhood Chain",
      nativeCurrency: { symbol: "ETH", decimals: 18 },
      rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    });
  });

  it("recognises the unknown-chain error nested inside -32603 by mobile wallets", async () => {
    const wallet = fakeWallet(1, {
      unknownError: () => ({ code: -32603, message: "Internal error", data: { originalError: { code: 4902 } } }),
    });
    await ensureWalletChain(wallet.provider, ROBINHOOD, NAME);
    expect(wallet.chain()).toBe(ROBINHOOD);
  });

  it("switches after adding when the wallet only adds the network", async () => {
    const wallet = fakeWallet(1, { addWithoutSwitch: true });
    await ensureWalletChain(wallet.provider, ROBINHOOD, NAME);
    expect(wallet.chain()).toBe(ROBINHOOD);
    expect(methods(wallet.calls).filter((m) => m === "wallet_switchEthereumChain")).toHaveLength(2);
  });

  it("explains a declined switch", async () => {
    const wallet = fakeWallet(1, { known: [1, ROBINHOOD], declineSwitch: true });
    await expect(ensureWalletChain(wallet.provider, ROBINHOOD, NAME))
      .rejects.toThrow("Approve switching to Robinhood Chain in your wallet to continue.");
  });

  it("explains a declined add", async () => {
    const wallet = fakeWallet(1, { declineAdd: true });
    await expect(ensureWalletChain(wallet.provider, ROBINHOOD, NAME))
      .rejects.toThrow("Approve adding Robinhood Chain to your wallet to continue.");
  });

  it("asks for a manual switch when the wallet can't switch networks", async () => {
    const wallet = fakeWallet(1, { noSwitchSupport: true });
    await expect(ensureWalletChain(wallet.provider, ROBINHOOD, NAME))
      .rejects.toThrow("Switch your wallet to Robinhood Chain and try again.");
  });

  it("never invents details for a chain FORGE doesn't know", async () => {
    const wallet = fakeWallet(1);
    await expect(ensureWalletChain(wallet.provider, 999_999, "chain 999999"))
      .rejects.toThrow("Switch your wallet to chain 999999 and try again.");
    expect(methods(wallet.calls)).not.toContain("wallet_addEthereumChain");
  });
});

describe("walletErrorCode", () => {
  it.each([
    [{ code: 4001 }, 4001],
    [{ code: -32603, data: { originalError: { code: 4902 } } }, 4902],
    [{ code: -32603, data: { code: 4902 } }, 4902],
    [{ message: "Unrecognized chain ID \"0x1237\". Try adding the chain using wallet_addEthereumChain first." }, 4902],
    [{ code: -32603, message: "Internal error" }, -32603],
    [new Error("Unsupported wallet request."), null],
  ])("reads %j as %s", (error, code) => {
    expect(walletErrorCode(error)).toBe(code);
  });
});
