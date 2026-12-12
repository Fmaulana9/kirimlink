/*
 * KirimLink app — Stellar testnet payment links.
 * No backend, no stored secrets. The demo payer keypair is generated in page
 * memory, funded by Friendbot, used once, and discarded.
 */
(function () {
  "use strict";
  var Lib = window.KirimLinkLib;
  var Sdk = window.StellarSdk;

  var HORIZON_URL = "https://horizon-testnet.stellar.org";
  var FRIENDBOT_URL = "https://friendbot.stellar.org";
  var EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";
  var EXPLORER_ACCOUNT = "https://stellar.expert/explorer/testnet/account/";
  // Throwaway testnet recipient for the demo invoice (secret not published;
  // testnet XLM sent here is simply parked). Funded via Friendbot.
  var DEMO_RECIPIENT = "GBXJNMZAYVOJEZWT6HYD5K2XFIY55HF5J6SXSHBCOXRVVWXBTRHM4QGZ";

  var server = new Sdk.Horizon.Server(HORIZON_URL);
  var xlmPrice = null; // {usd, idr} from CoinGecko, may stay null offline
  var feeStroops = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function shortAddr(a) { return a.slice(0, 6) + "…" + a.slice(-6); }

  /* ---------------- live data: price + fee ---------------- */
  function loadPrice() {
    return fetch("https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd,idr")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.stellar) xlmPrice = { usd: j.stellar.usd, idr: j.stellar.idr };
      })
      .catch(function () { /* price is decorative; invoice works without it */ });
  }
  function loadFee() {
    return server.feeStats().then(function (stats) {
      feeStroops = parseInt(stats.fee_charged.mode, 10) || 100;
    }).catch(function () { feeStroops = 100; });
  }
  function feeText() {
    if (feeStroops == null) return "checking Horizon…";
    var xlm = feeStroops / 1e7;
    var s = feeStroops + " stroops (" + xlm.toFixed(7).replace(/0+$/, "").replace(/\.$/, "") + " XLM)";
    if (xlmPrice) s += " ≈ $" + (xlm * xlmPrice.usd).toFixed(6);
    return s;
  }
  function renderCorridorFees() {
    if (feeStroops == null) return;
    var xlm = feeStroops / 1e7;
    var txt = xlmPrice
      ? "≈ $" + (xlm * xlmPrice.usd).toFixed(6) + " network fee"
      : feeStroops + " stroops network fee";
    $("stellarFee100").textContent = txt;
    $("stellarFee500").textContent = txt + " (same, any amount)";
  }

  /* ---------------- QR + copy ---------------- */
  function renderQr(el, text) {
    el.innerHTML = "";
    new window.QRCode(el, { text: text, width: 168, height: 168, correctLevel: window.QRCode.CorrectLevel.M });
  }
  document.querySelectorAll("[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = $(btn.getAttribute("data-copy"));
      input.select();
      navigator.clipboard.writeText(input.value).then(function () {
        btn.textContent = "Copied";
        setTimeout(function () { btn.textContent = "Copy"; }, 1500);
      });
    });
  });

  /* ---------------- create view ---------------- */
  function currentFormInvoice() {
    return {
      to: $("fTo").value.trim(),
      amount: $("fAmount").value.trim(),
      asset: $("fAsset").value,
      memo: $("fMemo").value.trim(),
      name: $("fName").value.trim(),
      note: $("fNote").value.trim(),
    };
  }
  $("fMemo").addEventListener("input", function () {
    var n = Lib.memoByteLength($("fMemo").value.trim());
    $("memoCount").textContent = n + "/28 bytes" + (n > 28 ? " — too long!" : "");
  });
  function fillDemoForm() {
    $("fTo").value = DEMO_RECIPIENT;
    $("fAmount").value = "25";
    $("fAsset").value = "XLM";
    $("fMemo").value = "INV-DEMO-" + Math.random().toString(36).slice(2, 6).toUpperCase();
    $("fName").value = "Sari — illustrator, Bandung";
    $("fNote").value = "Logo design, final payment";
    $("fMemo").dispatchEvent(new Event("input"));
  }
  $("fillDemoBtn").addEventListener("click", fillDemoForm);
  $("demoInvoiceBtn").addEventListener("click", function () {
    var inv = {
      to: DEMO_RECIPIENT, amount: "25", asset: "XLM",
      memo: "INV-DEMO-" + Math.random().toString(36).slice(2, 6).toUpperCase(),
      name: "Sari — illustrator, Bandung", note: "Logo design, final payment",
    };
    window.location.href = Lib.buildPaymentLink(window.location.href, inv);
  });

  $("createForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var inv = currentFormInvoice();
    var errors = Lib.validateInvoice(inv);
    $("formError").textContent = errors.join(" ");
    if (errors.length) return;
    var url = Lib.buildPaymentLink(window.location.href, inv);
    $("outUrl").value = url;
    $("outSep7").value = Lib.buildSep7Uri(inv);
    $("openPayLink").href = url;
    renderQr($("linkQr"), Lib.buildSep7Uri(inv));
    $("linkResult").classList.remove("hidden");
    $("linkResult").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  /* ---------------- pay view ---------------- */
  var invoice = Lib.decodeInvoiceParams(window.location.search);
  var pollTimer = null;
  var paidShown = false;

  function assetOf(inv) {
    return inv.asset === "USDC"
      ? new Sdk.Asset("USDC", Lib.USDC_TESTNET_ISSUER)
      : Sdk.Asset.native();
  }

  function showReceipt(payment, tx) {
    if (paidShown) return;
    paidShown = true;
    if (pollTimer) clearInterval(pollTimer);
    var status = $("payStatus");
    status.className = "status paid";
    $("payStatusText").textContent = "Paid — verified on Stellar testnet.";
    var hash = payment.transaction_hash;
    $("receipt").innerHTML =
      "<strong>Receipt</strong><br>" +
      esc(Lib.normalizeAmount(invoice.amount)) + " " + esc(invoice.asset) +
      " → " + esc(shortAddr(invoice.to)) +
      (invoice.memo ? " · memo " + esc(invoice.memo) : "") + "<br>" +
      "Ledger " + esc(tx.ledger) + " · " + esc(new Date(tx.created_at).toLocaleString()) + "<br>" +
      'Tx <a class="mono break" target="_blank" rel="noopener" href="' + EXPLORER_TX + esc(hash) + '">' + esc(hash) + "</a><br>" +
      'Recipient account: <a class="mono" target="_blank" rel="noopener" href="' + EXPLORER_ACCOUNT + esc(invoice.to) + '">' + esc(shortAddr(invoice.to)) + "</a>";
    $("receipt").classList.remove("hidden");
  }

  function checkForPayment() {
    return server.payments().forAccount(invoice.to).order("desc").limit(25).call()
      .then(function (page) {
        var candidates = page.records.filter(function (p) {
          return Lib.paymentMatchesInvoice(p, invoice);
        });
        // Confirm memo on the transaction itself (payments don't carry it).
        var chain = Promise.resolve(false);
        candidates.forEach(function (p) {
          chain = chain.then(function (done) {
            if (done || paidShown) return true;
            return server.transactions().transaction(p.transaction_hash).call()
              .then(function (tx) {
                if (!tx.successful) return false;
                if (invoice.memo && (tx.memo || "") !== invoice.memo) return false;
                showReceipt(p, tx);
                return true;
              })
              .catch(function () { return false; });
          });
        });
        return chain;
      })
      .catch(function () { /* recipient may not exist yet; keep polling */ });
  }

  function buildPaymentTx(sourceAccount, inv) {
    var builder = new Sdk.TransactionBuilder(sourceAccount, {
      fee: String(Math.max(feeStroops || 100, 100)),
      networkPassphrase: Sdk.Networks.TESTNET,
    });
    return builder;
  }

  function addPaymentOp(builder, inv, recipientExists) {
    if (!recipientExists && inv.asset === "XLM") {
      builder.addOperation(Sdk.Operation.createAccount({
        destination: inv.to, startingBalance: Lib.normalizeAmount(inv.amount),
      }));
    } else {
      builder.addOperation(Sdk.Operation.payment({
        destination: inv.to, asset: assetOf(inv),
        amount: Lib.normalizeAmount(inv.amount),
      }));
    }
    if (inv.memo) builder.addMemo(Sdk.Memo.text(inv.memo));
    return builder.setTimeout(180).build();
  }

  function recipientExists() {
    return server.loadAccount(invoice.to).then(function () { return true; })
      .catch(function () { return false; });
  }

  function setDemoHint(msg) { $("demoPayHint").textContent = msg; }

  function demoPay() {
    if (invoice.asset === "USDC") {
      setDemoHint("Demo payer holds only testnet XLM. For USDC, fund a testnet account from the Circle faucet (faucet.circle.com) and pay manually or via Freighter — this page will still verify it live.");
      return;
    }
    var btn = $("demoPayBtn");
    btn.disabled = true;
    var kp = Sdk.Keypair.random();
    setDemoHint("Created demo account " + shortAddr(kp.publicKey()) + " — funding via Friendbot…");
    fetch(FRIENDBOT_URL + "?addr=" + kp.publicKey())
      .then(function (r) { if (!r.ok) throw new Error("Friendbot HTTP " + r.status); })
      .then(function () {
        setDemoHint("Funded. Building and signing payment…");
        return Promise.all([server.loadAccount(kp.publicKey()), recipientExists()]);
      })
      .then(function (res) {
        var tx = addPaymentOp(buildPaymentTx(res[0], invoice), invoice, res[1]);
        tx.sign(kp);
        return server.submitTransaction(tx);
      })
      .then(function (result) {
        setDemoHint("Submitted: " + result.hash.slice(0, 12) + "… verifying via Horizon…");
        return checkForPayment();
      })
      .catch(function (err) {
        var detail = err && err.response && err.response.data && err.response.data.extras
          ? JSON.stringify(err.response.data.extras.result_codes) : (err.message || err);
        setDemoHint("Demo payment failed: " + detail);
        btn.disabled = false;
      });
  }

  function freighterPay() {
    var api = window.freighterApi;
    var btn = $("freighterPayBtn");
    btn.disabled = true;
    api.requestAccess()
      .then(function (access) {
        if (access.error) throw new Error(access.error.message || access.error);
        return Promise.all([
          server.loadAccount(access.address), recipientExists(), access.address,
        ]);
      })
      .then(function (res) {
        var tx = addPaymentOp(buildPaymentTx(res[0], invoice), invoice, res[1]);
        return api.signTransaction(tx.toXDR(), {
          networkPassphrase: Sdk.Networks.TESTNET, address: res[2],
        });
      })
      .then(function (signed) {
        if (signed.error) throw new Error(signed.error.message || signed.error);
        var tx = Sdk.TransactionBuilder.fromXDR(signed.signedTxXdr, Sdk.Networks.TESTNET);
        return server.submitTransaction(tx);
      })
      .then(function () { return checkForPayment(); })
      .catch(function (err) {
        $("freighterHint").textContent = "Freighter payment failed: " + (err.message || err) +
          " (is Freighter set to testnet and funded?)";
        btn.disabled = false;
      });
  }

  function initPayView() {
    var errors = Lib.validateInvoice(invoice);
    $("payView").classList.remove("hidden");
    $("create").classList.add("hidden");
    if (errors.length) {
      $("payStatusText").textContent = "This payment link is invalid: " + errors.join(" ");
      return;
    }
    $("payAmount").textContent = Lib.normalizeAmount(invoice.amount) + " " + invoice.asset;
    $("payToName").textContent = invoice.name || shortAddr(invoice.to);
    $("payTo").textContent = invoice.to;
    $("payMemo").textContent = invoice.memo || "—";
    $("payNote").textContent = invoice.note || "—";
    $("manualAmount").textContent = Lib.normalizeAmount(invoice.amount) + " " + invoice.asset;
    $("sep7Uri").value = Lib.buildSep7Uri(invoice);
    renderQr($("payQr"), Lib.buildSep7Uri(invoice));
    $("demoPayBtn").addEventListener("click", demoPay);
    $("freighterPayBtn").addEventListener("click", freighterPay);

    // Freighter detection (v6 API returns {isConnected}).
    if (window.freighterApi && window.freighterApi.isConnected) {
      window.freighterApi.isConnected().then(function (res) {
        if (res && res.isConnected) {
          $("freighterHint").textContent = "Freighter detected. Make sure it is set to testnet and funded (Friendbot).";
          $("freighterPayBtn").disabled = false;
        } else {
          $("freighterHint").textContent = "Freighter not detected. Install it from freighter.app, or use the demo payer / QR code.";
        }
      }).catch(function () {
        $("freighterHint").textContent = "Freighter not detected. Install it from freighter.app, or use the demo payer / QR code.";
      });
    }

    if (invoice.asset === "USDC") {
      server.loadAccount(invoice.to).then(function (acc) {
        var hasTrust = acc.balances.some(function (b) {
          return b.asset_code === "USDC" && b.asset_issuer === Lib.USDC_TESTNET_ISSUER;
        });
        if (!hasTrust) {
          $("payStatusText").textContent =
            "Warning: recipient has no USDC trustline yet — a USDC payment will fail until they add one. Watching Horizon anyway…";
        }
      }).catch(function () {
        $("payStatusText").textContent =
          "Warning: recipient account does not exist on testnet yet. Watching Horizon anyway…";
      });
    }

    checkForPayment();
    pollTimer = setInterval(checkForPayment, 4000);
  }

  /* ---------------- boot ---------------- */
  Promise.all([loadPrice(), loadFee()]).then(function () {
    renderCorridorFees();
    if (invoice) {
      $("payFee").textContent = feeText() + " (Horizon fee_stats, mode)";
      if (xlmPrice && invoice.asset === "XLM") {
        var amt = parseFloat(invoice.amount);
        $("payAmountUsd").textContent =
          "≈ $" + (amt * xlmPrice.usd).toFixed(2) +
          " · ≈ Rp" + Math.round(amt * xlmPrice.idr).toLocaleString("id-ID") +
          " (CoinGecko spot)";
      } else if (invoice.asset === "USDC") {
        $("payAmountUsd").textContent = "≈ $" + parseFloat(invoice.amount).toFixed(2);
      }
    }
  });
  if (invoice) initPayView();
})();
