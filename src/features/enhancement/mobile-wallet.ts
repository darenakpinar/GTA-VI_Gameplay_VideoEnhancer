import type SignClient from "@walletconnect/sign-client";
import type { BrowserWallet } from "./browser-wallets";

export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim();

let clientPromise: Promise<SignClient> | undefined;

function getClient(projectId: string) {
  clientPromise ??= import("@walletconnect/sign-client")
    .then(({ SignClient }) => SignClient.init({
      projectId,
      metadata: {
        name: "FORGE",
        description: "Verify holder access for longer video exports",
        url: window.location.origin,
        icons: [new URL("/icon.svg", window.location.origin).href],
      },
    }))
    .catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  return clientPromise;
}

export async function pairMobileWallet(
  chainId: number,
  signal: AbortSignal,
  showUri: (uri: string) => void,
): Promise<BrowserWallet> {
  if (!WALLETCONNECT_PROJECT_ID) throw new Error("Mobile pairing is unavailable.");
  const client = await getClient(WALLETCONNECT_PROJECT_ID);
  signal.throwIfAborted();
  const chain = `eip155:${chainId}`;
  const { uri, approval } = await client.connect({
    requiredNamespaces: { eip155: { chains: [chain], methods: ["personal_sign"], events: [] } },
  });
  const pairingTopic = uri?.match(/^wc:([a-f0-9]+)@2\?/i)?.[1];
  const closePairing = () => {
    if (pairingTopic) void client.core.pairing.disconnect({ topic: pairingTopic }).catch(() => {});
  };
  signal.addEventListener("abort", closePairing, { once: true });
  if (signal.aborted) closePairing();
  else if (uri) showUri(uri);

  const session = await approval();
  const closeSession = () => {
    void client.disconnect({
      topic: session.topic,
      reason: { code: 6000, message: "FORGE wallet verification ended" },
    }).catch(() => {});
  };
  if (signal.aborted) closeSession();
  signal.throwIfAborted();
  signal.addEventListener("abort", closeSession, { once: true });

  const prefix = `${chain}:`;
  const accounts = Object.values(session.namespaces)
    .flatMap((entry) => entry.accounts)
    .filter((account) => account.startsWith(prefix))
    .map((account) => account.slice(prefix.length));
  if (accounts.length === 0) {
    closeSession();
    throw new Error("Your wallet did not approve an account on the required network.");
  }

  return {
    request: async ({ method, params }) => {
      signal.throwIfAborted();
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts": return accounts;
        case "eth_chainId": return `0x${chainId.toString(16)}`;
        case "personal_sign":
          return client.request({ topic: session.topic, chainId: chain, request: { method, params } });
        default: throw new Error("Unsupported wallet request.");
      }
    },
  };
}
