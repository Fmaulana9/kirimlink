# KirimLink — Stellar payment links for Indonesian freelancers

**Live demo:** https://fmaulana9.github.io/kirimlink/
**Try a demo invoice:** open the live demo and click **“Try a demo invoice”**, then **“Pay with demo account”** — a throwaway testnet account is created in your browser, funded by Friendbot, and pays the invoice. The page verifies the payment live via Horizon and shows a receipt with the transaction hash. Zero setup, ~10 seconds end to end.

*Kirim* means “send” in Indonesian. KirimLink is an entry for **Stellar Hacks: Full Orbit** (DoraHacks), built solo. Everything runs on **Stellar testnet**.

## What it is, and who it's for

Indonesian freelancers and creators invoice foreign clients and then wait: Wise takes 1–2 business days and ~0.6% (and Indonesian residents can't hold a USD balance with Wise, so the client must send straight to a rupiah account); Western Union hides its cost in the exchange rate. Indonesia received **$16.0 billion in personal remittances in 2024, 13th highest in the world** (World Bank, World Development Indicators, indicator BX.TRF.PWKR.CD.DT). Freelance income rides the same expensive rails.

KirimLink turns a Stellar address into a shareable payment link:

1. **Freelancer** fills in recipient address, amount, asset (XLM or USDC), and an invoice memo. No account, no backend — the whole invoice is encoded in the URL.
2. **Client** opens the link and pays: scan the QR code (SEP-0007 URI), pay with the Freighter wallet, follow manual instructions, or use the built-in zero-setup demo payer.
3. **Verification** polls Horizon for a payment matching amount + asset + memo and renders a receipt: tx hash, ledger, timestamp, and a stellar.expert explorer link. Both sides can prove payment happened.

The pay page also shows a live XLM/USD/IDR spot price (CoinGecko public API), the live network fee from Horizon `/fee_stats`, and a corridor comparison against Wise/Western Union with cited figures.

## Run it

Static site, no build step, no dependencies to install:

```bash
git clone https://github.com/Fmaulana9/kirimlink
cd kirimlink
python3 -m http.server 8000
# open http://localhost:8000
```

Tests (pure-logic suite, Node ≥ 18, no packages needed):

```bash
node --test test/lib.test.js
```

## How Stellar is used

| Piece | Implementation |
|---|---|
| Network | Stellar **testnet** (`Test SDF Network ; September 2015` passphrase, explicit in code) |
| Horizon | `https://horizon-testnet.stellar.org` — account loading, `/fee_stats`, payment polling for live verification, tx submission |
| SDK | `@stellar/stellar-sdk@17.5.0` via pinned CDN — keypair generation, transaction building/signing |
| SEP-0007 | `web+stellar:pay?...` URIs rendered as QR codes and copyable links for any Stellar wallet |
| Freighter | `@stellar/freighter-api@6.0.1` via pinned CDN — detect, request access, sign, submit |
| Friendbot | Funds the ephemeral in-browser demo payer so judges see the full flow with zero setup |
| Assets | Native XLM; USDC from Circle's testnet issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (per Circle/Stellar docs) |
| First payment | If the recipient account doesn't exist yet, the payer flow automatically uses `createAccount` instead of `payment` |

Architecture: `index.html` + `styles.css` + `app.js` (UI + Stellar integration) + `lib.js` (pure logic: StrKey validation with CRC16-XModem, memo byte limit, invoice URL encode/decode, SEP-7 construction, payment matching — shared verbatim with the Node test suite). QR codes via `qrcodejs@1.0.0` (cdnjs, pinned).

## Verified on testnet (12 Dec 2026)

Real transactions executed through the same code paths the page uses (demo-payer flow: fresh keypair → Friendbot → build/sign/submit → Horizon payment polling matched with `lib.js` logic):

| What | Tx hash | Ledger |
|---|---|---|
| 25 XLM payment, memo `INV-VERIFY-001`, to demo recipient | [`b235f070…39c04`](https://stellar.expert/explorer/testnet/tx/b235f070f2d8f549aa2521a79a88bb835ad89c2a48f5eeb792d093f21fd39c04) | 6211865 |
| 10 XLM `createAccount` first payment, memo `INV-VERIFY-002` | [`91efdf72…ace22`](https://stellar.expert/explorer/testnet/tx/91efdf7235ea89c3f3e320d867c6055fa62640498d37019cc7e03866d5face22) | 6211866 |
| USDC trustline added to demo recipient | [`2903672f…c9ce`](https://stellar.expert/explorer/testnet/tx/2903672fd564405a32213c5bceee213f829eff4ba171fd3ece80867a602cc9ce) | 6211867 |

Demo recipient account: [`GBXJNMZA…HM4QGZ`](https://stellar.expert/explorer/testnet/account/GBXJNMZAYVOJEZWT6HYD5K2XFIY55HF5J6SXSHBCOXRVVWXBTRHM4QGZ) (throwaway testnet account; its secret is not published, testnet funds sent there simply park). Network fee observed live from `/fee_stats`: mode 100 stroops = 0.00001 XLM.

## Corridor figures and sources

- **Stellar:** fee computed live in the page from Horizon `/fee_stats` (testnet; mainnet base fee is the same 100 stroops). Settlement ~5 seconds.
- **Wise (US → Indonesian bank):** December 2026 quotes put total cost at ≈ $3.47–$3.76 on $500 (~0.6–0.75%), 1–2 business days (transferfees.io Indonesia guide, data collected 1–12 Dec 2026; RemitCheap WU-vs-Wise comparison, 12 Dec 2026). Wise does not offer USD balances/account details to Indonesian residents (checked Oct 2026), so clients must send directly to a rupiah account.
- **Western Union:** cost is mostly exchange-rate margin; the 12 Dec 2026 $500 bank-deposit quote delivered ≈ IDR 30,000 less than Wise (RemitCheap). All-in cost typically 1–5% depending on payment/delivery method — presented in the UI as a range, not false precision.
- **Market size:** Indonesia personal remittances received $16.0B in 2024, rank 13 globally (World Bank WDI).

## Honest limitations

- **Testnet only.** No mainnet mode in this build; amounts are testnet assets with no value.
- **USDC needs trustlines** on both accounts, and testnet USDC comes from the Circle faucet (captcha, manual). The demo payer therefore pays XLM invoices only; USDC invoices verify live the same way once paid via Freighter/manual. The page warns if the recipient lacks a USDC trustline.
- **No backend, by design:** the invoice lives in the URL, so anyone with the link sees amount/memo. Payment detection matches amount + asset + memo among the recipient's 25 most recent payments — an identical earlier payment with the same memo would also satisfy the page (use unique invoice numbers, as the demo preset does).
- **Price display** depends on the CoinGecko public API and degrades gracefully (hidden) if rate-limited/offline. It never affects the invoice amount.
- **Off-ramp not solved:** converting XLM/USDC to rupiah still requires an exchange/anchor and costs something. KirimLink removes the slow, percentage-priced transfer leg; anchors (SEP-24) are the natural next step.
- Demo payer keys exist only in page memory and are discarded; nothing is stored in localStorage or sent anywhere except the signed transaction to Horizon.

## License

MIT — see [LICENSE](LICENSE).
