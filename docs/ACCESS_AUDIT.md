# Guest and holder access audit

## Access decisions

| Operation | Server decision |
| --- | --- |
| Open Dashboard, Studio or Pricing | Public page. Anonymous history reads return an empty list and create no database row. |
| Upload a video or submit a short cloud job | The first write provisions a guest. The API measures the uploaded file, checks its owner and applies admission limits. |
| Submit a cloud job longer than 10 seconds | All processing modes require a current wallet proof for this guest credential and a new server-side token balance check. |
| List, inspect, cancel or delete jobs | The active guest must own the record. |
| Read originals, previews or results | GET, HEAD and byte ranges require the asset owner's active cookie. Previously issued signed links also require the cookie. |
| Use local GPU or demo rendering | Code and computation run on the visitor's device. These paths grant no cloud access. |
| Billing, credit balances or transfers | The API has no such operations. Pricing's sample allowances represent planned features. |

## Guest identity and privacy

The API generates 32 random bytes and stores the SHA-256 digest of the cookie in SQL. It checks expiry and revocation on each authenticated request. The host-only, HttpOnly, SameSite=Lax cookie requires Secure in production. The default absolute lifetime is 30 days. Activity updates last-seen time without extending this deadline. Expiry or clearing cookies starts a separate history on the next creating request. A wallet cannot recover a previous guest's files.

Every mutation requires an exact allowlisted Origin before the route executes, including multipart uploads and disconnect. Non-browser API clients must also send the configured frontend origin. Deploy the frontend and API on the same HTTPS site, and set the public media base to the API host that issues the cookie. Responses carry private, no-store cache controls. The default limits per ten minutes are 30 session creations per IP, 12 uploads per owner, 36 uploads per IP, and 30 job admissions per owner. The defaults also cap storage at 2 GiB and unfinished jobs at two per owner. If Redis cannot enforce rate limits, metered writes return a retryable 503. Trust forwarded IP headers only from the deployment's own proxy.

An unlocked browser profile represents one guest, including when a different person opens it. Disconnecting a wallet preserves that guest's history. Use separate profiles for separate guests on a shared device. Someone who obtains a current cookie can act as that guest until rotation, revocation or expiry. Securing the browser, TLS and trusted application origins remains necessary. Anonymous quotas limit bursts and concurrency, with no lifetime allowance per human.

## Wallet verification and upgrade

1. Connecting a provider selects an address. The server issues its exact sign-in message with an allowlisted domain and URI, chain ID, 128-bit random nonce, issue time and five-minute expiration. Starting a challenge rotates the credential for the same SQL owner and invalidates access through the previous credential.
2. Verification atomically consumes the server-stored challenge through Redis GETDEL. Its lookup includes the current session, address, origin and configured chain, contract and minimum. The API recovers an externally owned account from the Ethereum personal signature over those exact bytes. Cancelling or failing a challenge leaves the guest without a new grant.
3. Successful balance verification rotates the cookie again and binds the grant to the replacement credential for 15 minutes. The SQL update requires the old digest to still be current. Rotation preserves the original session deadline. A failure between Redis and SQL leaves a grant bound to an unusable credential if the SQL transaction rolls back.
4. FORGE disconnect rotates the cookie and preserves job ownership. During a live injected-wallet connection the frontend requests disconnect on account, chain or provider-disconnect events. Browser reloads, closed tabs, mobile one-shot pairing and offline clients can prevent event delivery. The server relies on the signed, bounded session and rechecks the bound address at job admission. The address shown by status identifies the signed session and does not certify a continuing wallet connection.

The message follows the SIWE field order and uses EIP-191 signing for externally owned accounts. The implementation accepts only 65-byte signatures and provides no ERC-1271 verification for contract wallets. Token transfers and allowances are outside the signed message. [ERC-4361](https://eips.ethereum.org/EIPS/eip-4361) and [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271).

## Token deployment and remaining trust

All four holder settings come from the backend. Missing configuration closes the longer-clip gate. The API verifies the RPC chain ID, calls the configured ERC-20 contract's decimals and balanceOf methods at the finalized block tag, and compares integer base units against the whole-token threshold. A malformed response, network failure, chain mismatch or unsupported finalized tag denies the operation. A finalized outgoing transfer below the threshold blocks the next longer job even while the signature session remains valid. A transfer can still be pending finality, and previously admitted work continues.

At audit time this checkout had all four holder settings unset. The token source specifies 18 decimals. The token deployment README proposes Ethereum mainnet and calls for confirming deployment before configuration. The repository does not supply an independently approved live chain/contract pair or threshold. A trusted operator must match these to the approved deployment and supply a trusted HTTPS RPC that supports finalized reads. Another valid ERC-20 at a misconfigured address could otherwise satisfy the same interface. The application does not discover token identity by symbol. The local tests use synthetic accounts and RPC responses.

## Verification

Run the backend integration suite from backend with `.venv/bin/python -m pytest`. It exercises the real API, database, cookie and EOA verification paths using isolated SQLite, in-memory Redis and private temporary storage. Optional S3 and PostgreSQL integrations require separately configured services.

For the production Chromium regression, build with `NEXT_PUBLIC_FORGE_API_URL=http://127.0.0.1:18380 npm run build` and run `npx playwright test -c playwright.security.config.ts`. The test starts Next in production mode and supplies guest policy/status responses through Playwright. Backend tests separately verify real authorization. Development wallet-preview presentation is gated by the build mode and a loopback hostname. Client-side DOM or storage edits carry no server authority.
