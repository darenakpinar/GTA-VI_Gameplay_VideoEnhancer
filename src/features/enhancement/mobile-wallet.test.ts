import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const walletConnect = vi.hoisted(() => ({
  init: vi.fn(),
  connect: vi.fn(),
  request: vi.fn(),
  disconnect: vi.fn(),
  closePairing: vi.fn(),
}));

vi.mock("@walletconnect/sign-client", () => ({ SignClient: { init: walletConnect.init } }));

const account = "0x1234567890abcdef1234567890abcdef12345678";
const uri = "wc:123abc@2?relay-protocol=irn";

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID", "test-project");
  vi.stubGlobal("window", { location: { origin: "https://forge.example" } });

  walletConnect.init.mockResolvedValue({
    connect: walletConnect.connect,
    request: walletConnect.request,
    disconnect: walletConnect.disconnect,
    core: { pairing: { disconnect: walletConnect.closePairing } },
  });
  walletConnect.disconnect.mockResolvedValue(undefined);
  walletConnect.closePairing.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function approvedSession() {
  return { topic: "session", namespaces: { eip155: { accounts: [`eip155:1:${account}`] } } };
}

describe("mobile holder verification", () => {
  it("requests a signature only on the configured chain and cleans up when closed", async () => {
    walletConnect.connect.mockResolvedValue({ uri, approval: async () => approvedSession() });
    walletConnect.request.mockResolvedValue("signature");

    const { pairMobileWallet } = await import("./mobile-wallet");
    const controller = new AbortController();
    const showUri = vi.fn();
    const wallet = await pairMobileWallet(1, controller.signal, showUri);

    expect(showUri).toHaveBeenCalledWith(uri);
    expect(walletConnect.connect).toHaveBeenCalledWith({
      requiredNamespaces: { eip155: { chains: ["eip155:1"], methods: ["personal_sign"], events: [] } },
    });
    expect(await wallet.request({ method: "eth_requestAccounts" })).toEqual([account]);
    expect(await wallet.request({ method: "eth_chainId" })).toBe("0x1");
    expect(await wallet.request({ method: "personal_sign", params: ["0x01", account] })).toBe("signature");
    expect(walletConnect.request).toHaveBeenCalledWith({
      topic: "session", chainId: "eip155:1", request: { method: "personal_sign", params: ["0x01", account] },
    });
    await expect(wallet.request({ method: "eth_sendTransaction" })).rejects.toThrow("Unsupported");

    controller.abort();
    expect(walletConnect.closePairing).toHaveBeenCalledWith({ topic: "123abc" });
    expect(walletConnect.disconnect).toHaveBeenCalledWith(expect.objectContaining({ topic: "session" }));
  });

  it("ignores a late approval after the user closes the QR view", async () => {
    const controller = new AbortController();
    walletConnect.connect.mockResolvedValue({
      uri,
      approval: async () => {
        controller.abort();
        return approvedSession();
      },
    });

    const { pairMobileWallet } = await import("./mobile-wallet");
    await expect(pairMobileWallet(1, controller.signal, vi.fn())).rejects.toThrow();
    expect(walletConnect.disconnect).toHaveBeenCalledWith(expect.objectContaining({ topic: "session" }));
    expect(walletConnect.request).not.toHaveBeenCalled();
  });
});
