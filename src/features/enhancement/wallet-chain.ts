import type { BrowserWallet } from "./browser-wallets";

/** What a wallet needs to add a network it doesn't know yet (EIP-3085). */
export interface ChainDetails {
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: string[];
  blockExplorerUrls: string[];
}

/** Networks FORGE can offer to add. Values from chainid.network and the chain's own RPC. */
export const CHAIN_DETAILS: Record<number, ChainDetails> = {
  4663: {
    chainName: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"],
    blockExplorerUrls: ["https://robinhoodchain.blockscout.com"],
  },
};

const USER_REJECTED = 4001;
const REQUEST_PENDING = -32002;
const UNRECOGNIZED_CHAIN = 4902;

/** The EIP-1193 error code, including where some mobile wallets nest it. */
export function walletErrorCode(error: unknown): number | null {
  const read = (value: unknown) =>
    typeof value === "object" && value !== null && "code" in value && typeof value.code === "number" ? value.code : null;
  const outer = read(error);
  if (outer !== null && outer !== -32603) return outer;
  const data = typeof error === "object" && error !== null && "data" in error ? (error as { data?: unknown }).data : null;
  const nested =
    (typeof data === "object" && data !== null && "originalError" in data ? read((data as { originalError?: unknown }).originalError) : null) ??
    read(data);
  if (nested !== null) return nested;
  const message = typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message) : "";
  if (/unrecognized chain|chain .*not.*(added|found|recognized)/i.test(message)) return UNRECOGNIZED_CHAIN;
  return outer;
}

async function chainOf(provider: BrowserWallet): Promise<number> {
  try {
    return Number(await provider.request({ method: "eth_chainId" }));
  } catch {
    throw new Error("The wallet request failed. Open your wallet and try again.");
  }
}

async function switchTo(provider: BrowserWallet, hex: string) {
  await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
}

/**
 * Put the wallet on `chainId`: ask it to switch, and if it doesn't know the network,
 * offer to add it first. The visitor approves each step in their wallet.
 */
export async function ensureWalletChain(provider: BrowserWallet, chainId: number, name: string): Promise<void> {
  if ((await chainOf(provider)) === chainId) return;
  const hex = "0x" + chainId.toString(16);
  const switchManually = `Switch your wallet to ${name} and try again.`;
  try {
    await switchTo(provider, hex);
  } catch (error) {
    const code = walletErrorCode(error);
    if (code === USER_REJECTED) throw new Error(`Approve switching to ${name} in your wallet to continue.`);
    if (code === REQUEST_PENDING) throw new Error("Open your wallet to finish the request already in progress.");
    const details = CHAIN_DETAILS[chainId];
    if (code !== UNRECOGNIZED_CHAIN || !details) throw new Error(switchManually);
    try {
      await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, ...details }] });
    } catch (addError) {
      if (walletErrorCode(addError) === USER_REJECTED) throw new Error(`Approve adding ${name} to your wallet to continue.`);
      throw new Error(`Add ${name} to your wallet and try again.`);
    }
  }
  if ((await chainOf(provider)) === chainId) return;
  // Some wallets add a network without switching to it.
  try {
    await switchTo(provider, hex);
  } catch (error) {
    if (walletErrorCode(error) === USER_REJECTED) throw new Error(`Approve switching to ${name} in your wallet to continue.`);
    throw new Error(switchManually);
  }
  if ((await chainOf(provider)) !== chainId) throw new Error(switchManually);
}
