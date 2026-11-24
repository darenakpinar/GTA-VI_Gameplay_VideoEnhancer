# FORGE token

`ForgeToken` is a fixed-supply ERC-20 with the name and symbol `FORGE` and 18 decimals. The constructor mints the entire supply to a treasury address supplied at deployment. The treasury can distribute tokens using standard ERC-20 transfers.

## Build and test

From this directory, using Node.js 22:

```sh
npm ci
npm run build
npm test
```

Foundry uses Solidity 0.8.30 and targets Shanghai. The build produces the ABI and bytecode at `out/ForgeToken.sol/ForgeToken.json`.

## Deployment inputs

| Input | What to confirm |
| --- | --- |
| Network | Ethereum mainnet (chain ID 1). Rehearse on [Sepolia](https://ethereum.org/developers/docs/networks/#sepolia). |
| Treasury | Confirm the public address that will receive the entire initial allocation. |
| Total supply | Agree on the number of whole FORGE tokens. Multiply it by `10^18` for the constructor’s `initialSupply` argument. |

Rehearse the deployment on the chosen test network. Check the deployed name, symbol, decimals, total supply, and treasury balance. Verify the source on the network’s explorer and record the verified contract address before pointing ClipRescue at it.

## Connect to ClipRescue

The existing balance gate reads `balanceOf` and `decimals` from the token. Set `FORGE_HOLDER_CHAIN_ID`, `FORGE_HOLDER_TOKEN_ADDRESS`, `FORGE_HOLDER_MIN_TOKENS`, and `FORGE_HOLDER_RPC_URL` in the backend environment once the deployment and balance threshold are approved. Test the wallet flow with balances both below and at the threshold.

The proposed euro-denominated GPU tiers require separate application work for price quotes, pass expiry, and cloud credits. Keep holder access in the preview state until the launch rules and deployed token are ready.
