/*
 * KirimLink core logic — pure functions shared by the browser app and the
 * Node test suite. No network, no DOM, no secrets.
 *
 * An "invoice" is the full payment request encoded in a shareable URL:
 *   { to, amount, asset, memo, name, note }
 *   to     recipient Stellar public key (G...)
 *   amount decimal string, e.g. "25" or "12.5"
 *   asset  "XLM" (native) or "USDC" (Circle testnet issuer)
 *   memo   Stellar text memo, max 28 bytes UTF-8 (invoice number)
 *   name   optional payee display name
 *   note   optional human-readable description
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KirimLinkLib = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var USDC_TESTNET_ISSUER =
    "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
  var MEMO_MAX_BYTES = 28;

  /* ---------- StrKey validation (pure JS, no SDK needed) ---------- */
  // Stellar public keys are base32(version byte || 32-byte key || CRC16-XModem).
  var B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

  function base32Decode(str) {
    var bits = 0, value = 0, out = [];
    for (var i = 0; i < str.length; i++) {
      var idx = B32.indexOf(str[i]);
      if (idx === -1) return null;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return out;
  }

  function crc16Xmodem(bytes) {
    var crc = 0x0000;
    for (var i = 0; i < bytes.length; i++) {
      crc ^= bytes[i] << 8;
      for (var j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc;
  }

  function isValidStellarAddress(addr) {
    if (typeof addr !== "string" || addr.length !== 56 || addr[0] !== "G") return false;
    var raw = base32Decode(addr);
    if (!raw || raw.length !== 35) return false;
    if (raw[0] !== 0x30) return false; // version byte for ed25519 public key ("G")
    var expected = crc16Xmodem(raw.slice(0, 33));
    var actual = raw[33] | (raw[34] << 8); // little-endian checksum
    return expected === actual;
  }

  /* ---------- Memo ---------- */
  function memoByteLength(memo) {
    return new TextEncoder().encode(memo || "").length;
  }
  function isValidMemo(memo) {
    return memoByteLength(memo) <= MEMO_MAX_BYTES;
  }

  /* ---------- Amount ---------- */
  // Stellar amounts: positive, max 7 decimal places.
  function isValidAmount(amount) {
    if (typeof amount !== "string") amount = String(amount);
    if (!/^\d+(\.\d{1,7})?$/.test(amount.trim())) return false;
    return parseFloat(amount) > 0;
  }
  function normalizeAmount(amount) {
    // "25.5000000" -> "25.5"; Horizon returns 7-decimal strings.
    var s = String(amount).trim();
    if (s.indexOf(".") !== -1) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }

  /* ---------- Invoice encode / decode ---------- */
  function validateInvoice(inv) {
    var errors = [];
    if (!isValidStellarAddress(inv.to)) errors.push("Recipient is not a valid Stellar address (G...).");
    if (!isValidAmount(inv.amount)) errors.push("Amount must be a positive number with at most 7 decimals.");
    if (inv.asset !== "XLM" && inv.asset !== "USDC") errors.push("Asset must be XLM or USDC.");
    if (inv.memo && !isValidMemo(inv.memo)) errors.push("Memo is over the 28-byte Stellar limit.");
    return errors;
  }

  function encodeInvoiceParams(inv) {
    var p = new URLSearchParams();
    p.set("to", inv.to);
    p.set("amount", normalizeAmount(inv.amount));
    p.set("asset", inv.asset);
    if (inv.memo) p.set("memo", inv.memo);
    if (inv.name) p.set("name", inv.name);
    if (inv.note) p.set("note", inv.note);
    return p.toString();
  }

  function buildPaymentLink(baseUrl, inv) {
    var clean = baseUrl.split("?")[0].split("#")[0];
    return clean + "?" + encodeInvoiceParams(inv);
  }

  function decodeInvoiceParams(search) {
    var p = new URLSearchParams(search || "");
    if (!p.get("to")) return null;
    return {
      to: p.get("to") || "",
      amount: p.get("amount") || "",
      asset: (p.get("asset") || "XLM").toUpperCase(),
      memo: p.get("memo") || "",
      name: p.get("name") || "",
      note: p.get("note") || "",
    };
  }

  /* ---------- SEP-0007 payment URI ---------- */
  // web+stellar:pay?destination=...&amount=...&asset_code=...&asset_issuer=...
  //                &memo=...&memo_type=MEMO_TEXT&msg=...
  function buildSep7Uri(inv) {
    var p = new URLSearchParams();
    p.set("destination", inv.to);
    p.set("amount", normalizeAmount(inv.amount));
    if (inv.asset === "USDC") {
      p.set("asset_code", "USDC");
      p.set("asset_issuer", USDC_TESTNET_ISSUER);
    }
    if (inv.memo) {
      p.set("memo", inv.memo);
      p.set("memo_type", "MEMO_TEXT");
    }
    var msg = inv.note || (inv.name ? "Payment to " + inv.name : "KirimLink payment");
    p.set("msg", msg.slice(0, 300));
    return "web+stellar:pay?" + p.toString();
  }

  /* ---------- Payment matching (live verification) ---------- */
  // Horizon payment record -> does it satisfy this invoice?
  function paymentMatchesInvoice(payment, inv) {
    if (!payment) return false;
    // First payment to a brand-new account is a create_account operation.
    if (payment.type === "create_account" && inv.asset === "XLM") {
      return (
        payment.account === inv.to &&
        normalizeAmount(payment.starting_balance) === normalizeAmount(inv.amount)
      );
    }
    if (payment.type !== "payment") return false;
    if (payment.to !== inv.to) return false;
    if (normalizeAmount(payment.amount) !== normalizeAmount(inv.amount)) return false;
    if (inv.asset === "XLM") return payment.asset_type === "native";
    return (
      payment.asset_code === "USDC" && payment.asset_issuer === USDC_TESTNET_ISSUER
    );
  }

  return {
    USDC_TESTNET_ISSUER: USDC_TESTNET_ISSUER,
    MEMO_MAX_BYTES: MEMO_MAX_BYTES,
    isValidStellarAddress: isValidStellarAddress,
    memoByteLength: memoByteLength,
    isValidMemo: isValidMemo,
    isValidAmount: isValidAmount,
    normalizeAmount: normalizeAmount,
    validateInvoice: validateInvoice,
    encodeInvoiceParams: encodeInvoiceParams,
    buildPaymentLink: buildPaymentLink,
    decodeInvoiceParams: decodeInvoiceParams,
    buildSep7Uri: buildSep7Uri,
    paymentMatchesInvoice: paymentMatchesInvoice,
  };
});
