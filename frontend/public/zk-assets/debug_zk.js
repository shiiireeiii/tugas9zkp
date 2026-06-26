/**
 * debug_zk.js
 *
 * Script ini menjalankan ULANG seluruh proses ZK (generate proof + verify)
 * secara LOKAL di Node.js, terlepas dari blockchain/MetaMask, supaya kita
 * tahu pasti apakah masalahnya ada di:
 *   (A) proof/circuit itu sendiri (kalau verifyLocal = false -> masalah di sini)
 *   (B) komunikasi ke smart contract / network (kalau verifyLocal = true -> masalah di App.jsx atau di luar circuit)
 *
 * CARA PAKAI:
 * 1. Copy file ini ke folder yang sama dengan folder "auth_js" kamu
 *    (folder yang berisi auth.wasm) dan folder yang berisi auth_final.zkey
 *    dan verification_key.json
 * 2. Sesuaikan path di bagian CONFIG di bawah sesuai struktur folder kamu
 * 3. Jalankan: node debug_zk.js "USERNAME" "PASSWORD"
 *    Contoh:    node debug_zk.js ahmad rahasia123
 *
 * (npm install snarkjs circomlibjs harus sudah dilakukan di folder ini)
 */

const snarkjs = require("snarkjs");
const { buildPoseidon } = require("circomlibjs");
const fs = require("fs");

// ======================= CONFIG — SESUAIKAN PATH INI =======================
const WASM_PATH = "./auth.wasm"; // path ke auth.wasm
const ZKEY_PATH = "./auth_final.zkey"; // path ke auth_final.zkey
const VKEY_PATH = "./verification_key.json"; // path ke verification_key.json
// =============================================================================

function stringToBigInt(str) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(str);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return BigInt("0x" + hex);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.log("Usage: node debug_zk.js <password> [publicHashOverride]");
    console.log(
      "Jika publicHashOverride tidak diisi, script akan menghitung Poseidon hash dari password itu sendiri (simulasi register+login dengan password yang SAMA, harus selalu valid).",
    );
    process.exit(1);
  }
  const password = args[0];
  const publicHashOverride = args[1]; // optional: untuk simulasi savedHash dari localStorage yang beda

  console.log("\n=== STEP 1: Hitung Poseidon Hash ===");
  const poseidon = await buildPoseidon();
  const passwordBigInt = stringToBigInt(password);
  console.log("password:", password);
  console.log("passwordBigInt:", passwordBigInt.toString());

  const hash = poseidon([passwordBigInt]);
  const computedHash = poseidon.F.toString(hash);
  console.log("computedHash (Poseidon(password)):", computedHash);

  const publicHash = publicHashOverride || computedHash;
  console.log(
    "publicHash yang akan dipakai sebagai input sirkuit:",
    publicHash,
  );
  if (publicHashOverride) {
    console.log(
      "  (override manual dipakai — ini mensimulasikan savedHash dari localStorage)",
    );
    if (publicHashOverride !== computedHash) {
      console.log(
        "  PERINGATAN: publicHashOverride BERBEDA dengan computedHash. Proof PASTI akan gagal (witness tidak akan ketemu, snarkjs akan error saat fullProve).",
      );
    }
  }

  console.log("\n=== STEP 2: Generate Proof (groth16.fullProve) ===");
  let proof, publicSignals;
  try {
    const result = await snarkjs.groth16.fullProve(
      { password: passwordBigInt.toString(), publicHash: publicHash },
      WASM_PATH,
      ZKEY_PATH,
    );
    proof = result.proof;
    publicSignals = result.publicSignals;
    console.log("fullProve SUKSES.");
    console.log("publicSignals:", publicSignals);
    console.log("proof.pi_a:", proof.pi_a);
    console.log("proof.pi_b:", proof.pi_b);
    console.log("proof.pi_c:", proof.pi_c);
  } catch (err) {
    console.log("fullProve GAGAL dengan error:");
    console.log(err.message || err);
    console.log(
      "\n>> Ini berarti witness tidak bisa dihitung — biasanya karena publicHash yang dimasukkan TIDAK SAMA dengan Poseidon(password). Sirkuit menolak membuat proof untuk input yang tidak memenuhi constraint.",
    );
    process.exit(1);
  }

  console.log("\n=== STEP 3: Verify Proof Secara Lokal (snarkjs.groth16.verify) ===");
  const vKey = JSON.parse(fs.readFileSync(VKEY_PATH, "utf8"));
  const isValid = await snarkjs.groth16.verify(vKey, publicSignals, proof);
  console.log("HASIL VERIFIKASI LOKAL:", isValid ? "✅ VALID" : "❌ INVALID");

  console.log("\n=== STEP 4: Format Argumen untuk Smart Contract (Solidity) ===");
  const pA = [proof.pi_a[0], proof.pi_a[1]];
  const pB = [
    [proof.pi_b[0][1], proof.pi_b[0][0]],
    [proof.pi_b[1][1], proof.pi_b[1][0]],
  ];
  const pC = [proof.pi_c[0], proof.pi_c[1]];
  const pubSignalsForContract = publicSignals.map((s) => s.toString());

  console.log(JSON.stringify({ pA, pB, pC, pubSignals: pubSignalsForContract }, null, 2));

  console.log(
    "\n>> Copy blok JSON di atas (pA, pB, pC, pubSignals) untuk dites manual di Remix 'Deploy & Run Transactions' -> panggil verifyProof secara manual dengan 'call' (bukan transact), supaya kita tes tanpa MetaMask/ethers.js sama sekali.",
  );

  console.log("\n=== KESIMPULAN ===");
  if (isValid) {
    console.log(
      "Proof VALID secara matematis & lolos verifikasi LOKAL via snarkjs.",
    );
    console.log(
      "-> Jika di kontrak tetap revert/BAD_DATA, masalah ADA DI LUAR proof itu sendiri:",
    );
    console.log(
      "   kemungkinan: network mismatch, address kontrak salah, RPC/provider bermasalah,",
    );
    console.log(
      "   atau encoding ethers.js (pastikan semua angka dikirim sebagai string, bukan number JS biasa).",
    );
  } else {
    console.log(
      "Proof TIDAK VALID secara matematis. Ini PASTI alasan kontrak revert/gagal.",
    );
    console.log(
      "-> Periksa: apakah publicHash yang disimpan di localStorage (savedHash) BENAR-BENAR",
    );
    console.log(
      "   hasil dari Poseidon(password yang SAMA)? Coba register ulang dan login langsung",
    );
    console.log("   tanpa ganti password, lalu jalankan script ini lagi.");
  }
}

main().catch((e) => {
  console.error("Unexpected error:", e);
});
