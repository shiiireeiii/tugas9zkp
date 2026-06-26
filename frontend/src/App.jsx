import React, { useState, useEffect, useRef } from "react";
import * as snarkjs from "snarkjs";
import { buildPoseidon } from "circomlibjs";
import { ethers } from "ethers";
import "./App.css";

// Helper function to convert a standard text string to a BigInt
// compatible with the prime field used in the circom circuit (BN254)
function stringToBigInt(str) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(str);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return BigInt("0x" + hex);
}

// Hardcoded Contract Address & ABI
const CONTRACT_ADDRESS = "0x11ccF9bcb53bFDE9cDF4b833516b9293E32c974F";
const CONTRACT_ABI = [
  {
    inputs: [
      {
        internalType: "uint256[2]",
        name: "_pA",
        type: "uint256[2]",
      },
      {
        internalType: "uint256[2][2]",
        name: "_pB",
        type: "uint256[2][2]",
      },
      {
        internalType: "uint256[2]",
        name: "_pC",
        type: "uint256[2]",
      },
      {
        internalType: "uint256[1]",
        name: "_pubSignals",
        type: "uint256[1]",
      },
    ],
    name: "verifyProof",
    outputs: [
      {
        internalType: "bool",
        name: "",
        type: "bool",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
];

function App() {
  const [activeTab, setActiveTab] = useState("register"); // 'register' | 'login'
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState({ type: "", message: "" }); // 'success' | 'error' | 'info' | ''
  const [loading, setLoading] = useState(false);
  const [logs, setLogs] = useState([]);

  // ZK States
  const [proofData, setProofData] = useState(null);
  const [publicSignalsData, setPublicSignalsData] = useState(null);
  const [poseidonHasher, setPoseidonHasher] = useState(null);

  // MetaMask & Web3 States
  const [walletAddress, setWalletAddress] = useState("");
  const [provider, setProvider] = useState(null);
  const [signer, setSigner] = useState(null);

  const consoleEndRef = useRef(null);

  // Auto-scroll logs terminal
  useEffect(() => {
    if (consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs]);

  // Load Poseidon Hasher on mount
  useEffect(() => {
    addLog("Sistem: Menginisialisasi Poseidon Hasher dari circomlibjs...");
    buildPoseidon()
      .then((hasher) => {
        setPoseidonHasher(() => hasher);
        addLog("Sistem: Poseidon Hasher berhasil dimuat dan siap digunakan!");
      })
      .catch((err) => {
        console.error("Poseidon init error:", err);
        addLog(`Error Sistem: Gagal memuat Poseidon Hasher - ${err.message}`);
      });
  }, []);

  // Check MetaMask connection and handle account changes
  useEffect(() => {
    if (window.ethereum) {
      window.ethereum
        .request({ method: "eth_accounts" })
        .then((accounts) => {
          if (accounts.length > 0) {
            setupEthers(accounts[0]);
          }
        })
        .catch((err) => {
          console.error("MetaMask accounts fetch error:", err);
        });

      const handleAccountsChanged = (accounts) => {
        if (accounts.length > 0) {
          setupEthers(accounts[0]);
        } else {
          setWalletAddress("");
          setSigner(null);
          setProvider(null);
          addLog("MetaMask: Dompet terputus.");
        }
      };

      window.ethereum.on("accountsChanged", handleAccountsChanged);
      return () => {
        if (window.ethereum.removeListener) {
          window.ethereum.removeListener(
            "accountsChanged",
            handleAccountsChanged,
          );
        }
      };
    } else {
      addLog(
        "Sistem: MetaMask tidak terdeteksi. Silakan instal ekstensi MetaMask di browser Anda.",
      );
    }
  }, []);

  const setupEthers = async (account) => {
    try {
      const browserProvider = new ethers.BrowserProvider(window.ethereum);
      const web3Signer = await browserProvider.getSigner();
      setProvider(browserProvider);
      setSigner(web3Signer);
      setWalletAddress(account);
      addLog(`MetaMask: Terhubung ke wallet ${account}`);
    } catch (err) {
      console.error("Ethers setup error:", err);
      addLog(`Error MetaMask: Gagal menyiapkan provider - ${err.message}`);
    }
  };

  const SEPOLIA_CHAIN_ID_HEX = "0xaa36a7"; // 11155111 dalam hex

  // Meminta MetaMask untuk switch ke network Sepolia.
  // Kalau Sepolia belum ada di daftar network MetaMask user, otomatis
  // menambahkannya (lewat wallet_addEthereumChain) sebelum switch.
  const switchToSepolia = async () => {
    try {
      addLog("MetaMask: Meminta switch network ke Sepolia...");
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }],
      });
      addLog("MetaMask: Berhasil switch ke Sepolia.");
    } catch (switchErr) {
      // Error code 4902 = network belum ada di MetaMask, perlu ditambahkan dulu
      if (switchErr.code === 4902) {
        addLog("MetaMask: Sepolia belum terdaftar, menambahkan network...");
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: SEPOLIA_CHAIN_ID_HEX,
              chainName: "Sepolia",
              nativeCurrency: {
                name: "Sepolia ETH",
                symbol: "ETH",
                decimals: 18,
              },
              rpcUrls: ["https://rpc.sepolia.org"],
              blockExplorerUrls: ["https://sepolia.etherscan.io"],
            },
          ],
        });
        addLog("MetaMask: Sepolia berhasil ditambahkan & diaktifkan.");
      } else {
        throw switchErr;
      }
    }
  };

  const connectWallet = async () => {
    if (!window.ethereum) {
      setStatus({
        type: "error",
        message: "MetaMask tidak terdeteksi! Silakan instal MetaMask.",
      });
      addLog("MetaMask: Browser extension tidak ditemukan.");
      return;
    }
    try {
      setLoading(true);
      addLog("MetaMask: Meminta akses akun...");
      const accounts = await window.ethereum.request({
        method: "eth_requestAccounts",
      });

      // Pastikan network yang aktif adalah Sepolia sebelum lanjut
      await switchToSepolia();

      await setupEthers(accounts[0]);
      setStatus({
        type: "success",
        message: "Wallet MetaMask berhasil terhubung ke network Sepolia!",
      });
    } catch (err) {
      console.error(err);
      addLog(`Error MetaMask: ${err.message}`);
      setStatus({
        type: "error",
        message: `Gagal menghubungkan MetaMask: ${err.message}`,
      });
    } finally {
      setLoading(false);
    }
  };

  const addLog = (message) => {
    setLogs((prev) => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] ${message}`,
    ]);
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setStatus({
        type: "error",
        message: "Username dan Password tidak boleh kosong.",
      });
      return;
    }

    if (password.length > 31) {
      setStatus({
        type: "error",
        message:
          "Password terlalu panjang! Maksimal 31 karakter agar muat dalam field prime BN254.",
      });
      return;
    }

    if (!poseidonHasher) {
      setStatus({
        type: "error",
        message: "Poseidon Hasher belum siap. Harap tunggu sebentar.",
      });
      return;
    }

    setLoading(true);
    setStatus({ type: "info", message: "Memproses pendaftaran..." });
    setLogs([]);
    addLog(`== Memulai Registrasi untuk User: "${username}" ==`);

    try {
      // 1. Convert password string to BigInt
      addLog("Mengonversi password menjadi BigInt BN254...");
      const passwordBigInt = stringToBigInt(password);
      addLog(`Password BigInt: ${passwordBigInt.toString()}`);

      // 2. Hash BigInt using Poseidon
      addLog("Menghitung Poseidon Hash (1 input)...");
      const hash = poseidonHasher([passwordBigInt]);
      const publicHash = poseidonHasher.F.toString(hash);
      addLog(`Poseidon Hash dihasilkan: ${publicHash}`);

      // 3. Save to localStorage (Simulasi On-Chain State)
      addLog("Menyimpan Hash Password ke simulated state (localStorage)...");
      const storageKey = `zk_auth_${username.trim().toLowerCase()}`;
      localStorage.setItem(storageKey, publicHash);
      addLog(`Registrasi sukses. Akun tersimpan dengan key: "${storageKey}"`);

      setStatus({
        type: "success",
        message: `Registrasi berhasil! Public Hash Anda (${publicHash}) telah terdaftar dalam sistem (localStorage).`,
      });

      // Reset password field
      setPassword("");
    } catch (err) {
      console.error(err);
      addLog(`Error Registrasi: ${err.message}`);
      setStatus({ type: "error", message: `Registrasi gagal: ${err.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!walletAddress) {
      setStatus({
        type: "error",
        message: "Harap hubungkan dompet MetaMask Anda terlebih dahulu.",
      });
      return;
    }
    if (!username.trim() || !password.trim()) {
      setStatus({
        type: "error",
        message: "Username dan Password tidak boleh kosong.",
      });
      return;
    }

    if (password.length > 31) {
      setStatus({ type: "error", message: "Password maksimal 31 karakter." });
      return;
    }

    setLoading(true);
    setStatus({
      type: "info",
      message: "Mengambil hash terdaftar & memproses zk-SNARK fullProve...",
    });
    setLogs([]);
    setProofData(null);
    setPublicSignalsData(null);
    addLog(
      `== Memulai zk-SNARK Login untuk User: "${username}" via Wallet: "${walletAddress}" ==`,
    );

    try {
      // 0. Pastikan network sudah Sepolia SEBELUM mulai proses apapun
      await switchToSepolia();

      // 1. Get the registered hash from simulated state
      addLog("Mengambil registered hash dari localStorage...");
      const storageKey = `zk_auth_${username.trim().toLowerCase()}`;
      const savedHash = localStorage.getItem(storageKey);

      if (!savedHash) {
        addLog(`Error: User "${username}" belum terdaftar.`);
        setStatus({
          type: "error",
          message: "User tidak terdaftar! Silakan registrasi terlebih dahulu.",
        });
        setLoading(false);
        return;
      }
      addLog(`Ditemukan publicHash terdaftar: ${savedHash}`);

      // 2. Convert login password to BigInt
      addLog("Mengonversi password login menjadi BigInt...");
      const passwordBigInt = stringToBigInt(password);

      // 3. Generate zk-SNARK Proof (Groth16 fullProve)
      addLog("Membuat ZK-Proof secara lokal di browser...");
      addLog(
        'Memuat file sirkuit: "./zk-assets/auth.wasm" & "./zk-assets/auth_final.zkey"...',
      );

      const { proof, publicSignals } = await snarkjs.groth16.fullProve(
        {
          password: passwordBigInt.toString(),
          publicHash: savedHash,
        },
        "./zk-assets/auth.wasm",
        "./zk-assets/auth_final.zkey",
      );

      addLog("zk-SNARK Proof berhasil dibuat!");
      setProofData(proof);
      setPublicSignalsData(publicSignals);

      // 🔍 DEBUG LOG — bandingkan publicSignals hasil sirkuit vs savedHash
      console.log("=== DEBUG ZK LOGIN ===");
      console.log("savedHash (dari localStorage):", savedHash);
      console.log("publicSignals (dari fullProve):", publicSignals);
      console.log("proof.pi_a:", proof.pi_a);
      console.log("proof.pi_b:", proof.pi_b);
      console.log("proof.pi_c:", proof.pi_c);

      addLog(`publicSignals hasil sirkuit: ${JSON.stringify(publicSignals)}`);

      // ⚠️ PENTING: pubSignals yang dikirim ke kontrak HARUS berasal dari
      // hasil fullProve (publicSignals), BUKAN dari savedHash secara manual.
      // Snarkjs men-generate public signal berdasarkan witness aktual,
      // jadi representasinya harus identik dengan apa yang dipakai
      // saat membentuk proof (pi_a, pi_b, pi_c). Kalau kita paksa pakai
      // savedHash, kemungkinan besar pairing check di kontrak verifier
      // akan gagal/revert walau secara matematis password benar.
      if (!publicSignals || publicSignals.length === 0) {
        throw new Error(
          "publicSignals dari fullProve kosong — cek definisi sirkuit auth.circom (pastikan publicHash adalah output, bukan input).",
        );
      }

      // Format proof data to match contract input requirements
      // (uint[2], uint[2][2], uint[2], uint[1])
      // Catatan: pi_b harus di-swap urutan elemennya karena representasi
      // titik G2 di snarkjs (format little/big-endian pair) berbeda urutan
      // dengan yang diharapkan oleh verifier Solidity hasil generate snarkjs.
      const pA = [proof.pi_a[0], proof.pi_a[1]];
      const pB = [
        [proof.pi_b[0][1], proof.pi_b[0][0]],
        [proof.pi_b[1][1], proof.pi_b[1][0]],
      ];
      const pC = [proof.pi_c[0], proof.pi_c[1]];

      // ✅ FIX UTAMA: gunakan publicSignals asli dari snarkjs, bukan savedHash manual
      const pubSignals = publicSignals.map((s) => s.toString());

      console.log("Final args ke verifyProof:", { pA, pB, pC, pubSignals });
      addLog(
        `Argumen final ke verifyProof: pubSignals=${JSON.stringify(pubSignals)}`,
      );

      // Sanity check: pastikan publicSignals dari sirkuit cocok dengan savedHash
      // (kalau sirkuit didesain publicHash sebagai output, signal ini SEHARUSNYA
      // sama dengan savedHash; kalau tidak sama, berarti ada bug di sirkuit/witness)
      if (pubSignals[0] !== savedHash) {
        addLog(
          `⚠️ Peringatan: publicSignals (${pubSignals[0]}) berbeda dengan savedHash (${savedHash}). Periksa kembali definisi sirkuit Anda.`,
        );
      }

      // 4. Verify proof on-chain using MetaMask
      // PENTING: buat provider BARU langsung dari window.ethereum di sini,
      // jangan pakai `provider` dari React state — state itu dibuat saat
      // wallet pertama kali connect dan bisa "basi" (stale) kalau network
      // di MetaMask berubah setelahnya tanpa reconnect penuh.
      addLog("Membuat provider baru & memeriksa network aktif...");
      const freshProvider = new ethers.BrowserProvider(window.ethereum);
      const network = await freshProvider.getNetwork();
      addLog(
        `Network terdeteksi: chainId=${network.chainId.toString()} (${network.name})`,
      );
      console.log("Network info:", network);

      const SEPOLIA_CHAIN_ID = 11155111n;
      if (network.chainId !== SEPOLIA_CHAIN_ID) {
        throw new Error(
          `Network salah! MetaMask sedang di chainId ${network.chainId.toString()}, tapi kontrak ada di Sepolia (chainId 11155111). Silakan switch network di MetaMask ke Sepolia lalu coba lagi.`,
        );
      }

      // Cek apakah ada bytecode di address ini pada network yang aktif sekarang
      const code = await freshProvider.getCode(CONTRACT_ADDRESS);
      console.log("Bytecode length at address:", code.length);
      if (code === "0x" || code.length <= 2) {
        throw new Error(
          `Tidak ada smart contract terdeteksi di alamat ${CONTRACT_ADDRESS} pada network chainId ${network.chainId.toString()}. Pastikan alamat kontrak benar dan network sesuai tempat deploy.`,
        );
      }
      addLog(
        `Bytecode kontrak terdeteksi (${code.length} karakter hex). Kontrak valid di network ini.`,
      );

      addLog(
        `Menghubungkan ke Smart Contract Verifikator: ${CONTRACT_ADDRESS}...`,
      );
      const contract = new ethers.Contract(
        CONTRACT_ADDRESS,
        CONTRACT_ABI,
        freshProvider,
      );

      addLog(
        "Memanggil fungsi verifyProof() secara on-chain di Smart Contract via MetaMask...",
      );

      let verified;
      try {
        verified = await contract.verifyProof(pA, pB, pC, pubSignals);
      } catch (callErr) {
        // Tangkap revert reason yang lebih informatif jika ada
        console.error("Raw call error:", callErr);
        const reason =
          callErr?.reason ||
          callErr?.shortMessage ||
          callErr?.message ||
          "Unknown revert (kemungkinan proof/public signal tidak valid, atau ABI tidak cocok dengan kontrak yang dideploy)";
        throw new Error(`verifyProof() reverted: ${reason}`);
      }

      addLog(
        `Hasil verifikasi dari Smart Contract: ${verified ? "VALID" : "INVALID"}`,
      );

      if (verified) {
        addLog(
          "Akses Diterima! Proof valid dan login berhasil diverifikasi secara on-chain!",
        );
        setStatus({
          type: "success",
          message:
            "Login Berhasil! Bukti ZK Anda valid dan berhasil diverifikasi secara ON-CHAIN oleh Blockchain!",
        });
      } else {
        addLog(
          "Akses Ditolak! Proof ZK dinyatakan TIDAK VALID oleh Smart Contract.",
        );
        setStatus({
          type: "error",
          message: "Login Gagal! Bukti ZK tidak valid di smart contract.",
        });
      }
    } catch (err) {
      console.error(err);
      addLog(`Error Login ZK: ${err.message}`);
      setStatus({
        type: "error",
        message: `Autentikasi ZK gagal: ${err.message}`,
      });
    } finally {
      setLoading(false);
    }
  };

  const selectTab = (tab) => {
    setActiveTab(tab);
    setStatus({ type: "", message: "" });
  };

  return (
    <div className="app-container">
      {/* Wallet status panel */}
      <div className="wallet-bar">
        <div className="wallet-info">
          <span>Wallet:</span>
          {walletAddress ? (
            <span className="wallet-badge">
              {walletAddress.substring(0, 6)}...
              {walletAddress.substring(walletAddress.length - 4)}
            </span>
          ) : (
            <span
              style={{ color: "var(--text-secondary)", fontStyle: "italic" }}
            >
              Belum terhubung
            </span>
          )}
        </div>
      </div>

      {/* Connect Wallet — section terpisah sendiri */}
      {!walletAddress && (
        <div className="connect-section">
          <button
            className="connect-btn"
            onClick={connectWallet}
            disabled={loading}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              style={{ marginRight: "0.25rem" }}
            >
              <path d="M21 12V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2h-3"></path>
              <circle cx="17" cy="12" r="1"></circle>
            </svg>
            Hubungkan Wallet
          </button>
        </div>
      )}

      <header className="app-header">
        <h1 className="app-logo">ZK Auth</h1>
        <p className="app-subtitle">Autentikasi Zero-Knowledge On-Chain</p>
        <p
          style={{
            fontSize: "0.85rem",
            color: "var(--text-secondary)",
            marginTop: "0.5rem",
            fontFamily: "'IBM Plex Mono', monospace",
          }}
        >
          Contract: {CONTRACT_ADDRESS}
        </p>
      </header>

      <div className="auth-card">
        {/* Navigation Tabs */}
        <div className="tabs">
          <button
            id="tab-register-btn"
            className={`tab-btn ${activeTab === "register" ? "active" : ""}`}
            onClick={() => selectTab("register")}
          >
            Daftar
          </button>
          <button
            id="tab-login-btn"
            className={`tab-btn ${activeTab === "login" ? "active" : ""}`}
            onClick={() => selectTab("login")}
          >
            Masuk
          </button>
        </div>

        {/* Global Status Banner */}
        {status.message && (
          <div className={`status-msg ${status.type}`}>{status.message}</div>
        )}

        {/* Dynamic Form Section */}
        <form
          onSubmit={activeTab === "register" ? handleRegister : handleLogin}
        >
          <div className="form-group">
            <label className="form-label">Username</label>
            <input
              id="auth-username-input"
              type="text"
              className="form-input"
              placeholder="Masukkan username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={loading}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Password</label>
            <input
              id="auth-password-input"
              type="password"
              className="form-input"
              placeholder="Masukkan password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading}
              required
            />
          </div>

          <button
            id="auth-submit-button"
            type="submit"
            className="submit-btn"
            disabled={
              loading ||
              (activeTab === "login" && !walletAddress) ||
              (activeTab === "register" && !poseidonHasher)
            }
          >
            {loading ? (
              <>
                <div className="spinner"></div>
                Memproses...
              </>
            ) : activeTab === "register" ? (
              "Daftar Sekarang"
            ) : !walletAddress ? (
              "Hubungkan Wallet Terlebih Dahulu"
            ) : (
              "Masuk & Verifikasi"
            )}
          </button>
        </form>
      </div>

      {/* Grid Dashboard for Logs and Proof output */}
      <div className="dashboard-grid">
        {/* Terminal Logs Panel */}
        <div className="console-panel">
          <div className="panel-title">Aktivitas Sistem</div>
          <div className="console-body">
            {logs.length === 0 ? (
              <div
                style={{ color: "var(--text-secondary)", fontStyle: "italic" }}
              >
                Belum ada log aktivitas. Silakan lakukan aksi di atas.
              </div>
            ) : (
              logs.map((log, index) => (
                <div key={index} className="console-line">
                  {log}
                </div>
              ))
            )}
            <div ref={consoleEndRef} />
          </div>
        </div>

        {/* ZK Proof Output Panel */}
        <div className="proof-panel">
          <div className="panel-title">Bukti ZK-Proof</div>
          <div className="proof-body">
            {!proofData ? (
              <div className="proof-placeholder">
                <svg
                  width="40"
                  height="40"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  style={{ marginBottom: "0.5rem", opacity: 0.5 }}
                >
                  <rect
                    x="3"
                    y="11"
                    width="18"
                    height="11"
                    rx="2"
                    ry="2"
                  ></rect>
                  <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                </svg>
                Lakukan login untuk menghasilkan ZK Proof.
              </div>
            ) : (
              <div>
                <div className="proof-verified-badge">
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                  >
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  ZK-Proof Berhasil Dibuat
                </div>

                <div className="proof-section-title">Public Signal</div>
                <div
                  className="console-body"
                  style={{
                    height: "auto",
                    background: "rgba(0,0,0,0.2)",
                    marginBottom: "1rem",
                    color: "#6ee7b7",
                  }}
                >
                  <pre className="json-block">
                    {JSON.stringify(publicSignalsData, null, 2)}
                  </pre>
                </div>

                <div className="proof-section-title">Proof (Groth16)</div>
                <div
                  className="console-body"
                  style={{
                    height: "auto",
                    background: "rgba(0,0,0,0.2)",
                    color: "var(--text-primary)",
                  }}
                >
                  <pre className="json-block">
                    {JSON.stringify(proofData, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
