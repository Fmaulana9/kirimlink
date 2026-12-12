"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Lib = require("../lib.js");

// Real testnet addresses (public keys only).
const RECIPIENT = "GBXJNMZAYVOJEZWT6HYD5K2XFIY55HF5J6SXSHBCOXRVVWXBTRHM4QGZ";
const USDC_ISSUER = Lib.USDC_TESTNET_ISSUER;

test("address validation accepts real G-addresses, rejects junk", () => {
  assert.equal(Lib.isValidStellarAddress(RECIPIENT), true);
  assert.equal(Lib.isValidStellarAddress(USDC_ISSUER), true);
  assert.equal(Lib.isValidStellarAddress("G" + "A".repeat(55)), false); // bad checksum
  assert.equal(Lib.isValidStellarAddress(RECIPIENT.slice(0, 55)), false); // too short
  assert.equal(Lib.isValidStellarAddress("S" + RECIPIENT.slice(1)), false); // secret key shape
  assert.equal(Lib.isValidStellarAddress(""), false);
  assert.equal(Lib.isValidStellarAddress(null), false);
  // single-character corruption must fail the CRC
  const corrupted = RECIPIENT.slice(0, 10) + (RECIPIENT[10] === "A" ? "B" : "A") + RECIPIENT.slice(11);
  assert.equal(Lib.isValidStellarAddress(corrupted), false);
});

test("memo byte limit is 28 UTF-8 bytes", () => {
  assert.equal(Lib.isValidMemo("INV-2026-001"), true);
  assert.equal(Lib.isValidMemo("x".repeat(28)), true);
  assert.equal(Lib.isValidMemo("x".repeat(29)), false);
  assert.equal(Lib.memoByteLength("é".repeat(14)), 28); // 2 bytes each
  assert.equal(Lib.isValidMemo("é".repeat(15)), false);
  assert.equal(Lib.isValidMemo(""), true);
});

test("amount validation", () => {
  assert.equal(Lib.isValidAmount("25"), true);
  assert.equal(Lib.isValidAmount("0.0000001"), true);
  assert.equal(Lib.isValidAmount("0"), false);
  assert.equal(Lib.isValidAmount("-5"), false);
  assert.equal(Lib.isValidAmount("1.12345678"), false); // 8 decimals
  assert.equal(Lib.isValidAmount("abc"), false);
  assert.equal(Lib.normalizeAmount("25.5000000"), "25.5");
  assert.equal(Lib.normalizeAmount("25.0000000"), "25");
});

test("invoice link encode/decode round-trip", () => {
  const inv = {
    to: RECIPIENT, amount: "25.50", asset: "XLM",
    memo: "INV-2026-001", name: "Sari — illustrator, Bandung",
    note: "Logo design, final payment",
  };
  const url = Lib.buildPaymentLink("https://example.github.io/kirimlink/?old=1#x", inv);
  const back = Lib.decodeInvoiceParams(new URL(url).search);
  assert.equal(back.to, inv.to);
  assert.equal(back.amount, "25.5");
  assert.equal(back.asset, "XLM");
  assert.equal(back.memo, inv.memo);
  assert.equal(back.name, inv.name);
  assert.equal(back.note, inv.note);
  assert.equal(Lib.decodeInvoiceParams(""), null);
  assert.deepEqual(Lib.validateInvoice(inv), []);
});

test("validateInvoice flags bad input", () => {
  const errors = Lib.validateInvoice({
    to: "nope", amount: "-1", asset: "BTC", memo: "x".repeat(40),
  });
  assert.equal(errors.length, 4);
});

test("SEP-0007 URI construction", () => {
  const xlm = Lib.buildSep7Uri({ to: RECIPIENT, amount: "25", asset: "XLM", memo: "INV-1", name: "Sari" });
  assert.ok(xlm.startsWith("web+stellar:pay?"));
  const p = new URLSearchParams(xlm.split("?")[1]);
  assert.equal(p.get("destination"), RECIPIENT);
  assert.equal(p.get("amount"), "25");
  assert.equal(p.get("memo"), "INV-1");
  assert.equal(p.get("memo_type"), "MEMO_TEXT");
  assert.equal(p.get("asset_code"), null); // native XLM omits asset fields

  const usdc = Lib.buildSep7Uri({ to: RECIPIENT, amount: "50", asset: "USDC", memo: "", note: "Retainer" });
  const q = new URLSearchParams(usdc.split("?")[1]);
  assert.equal(q.get("asset_code"), "USDC");
  assert.equal(q.get("asset_issuer"), USDC_ISSUER);
  assert.equal(q.get("memo"), null);
});

test("payment matching against Horizon-shaped records", () => {
  const inv = { to: RECIPIENT, amount: "25", asset: "XLM", memo: "INV-1" };
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "payment", to: RECIPIENT, amount: "25.0000000", asset_type: "native" }, inv), true);
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "payment", to: RECIPIENT, amount: "24.0000000", asset_type: "native" }, inv), false);
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "payment", to: RECIPIENT, amount: "25.0000000", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER }, inv), false);
  // create_account first payment
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "create_account", account: RECIPIENT, starting_balance: "25.0000000" }, inv), true);

  const usdcInv = { to: RECIPIENT, amount: "50", asset: "USDC", memo: "" };
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "payment", to: RECIPIENT, amount: "50.0000000", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER }, usdcInv), true);
  assert.equal(Lib.paymentMatchesInvoice(
    { type: "payment", to: RECIPIENT, amount: "50.0000000", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: RECIPIENT }, usdcInv), false);
});
