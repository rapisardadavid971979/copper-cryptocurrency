import { useEffect, useMemo, useState } from 'react';
import {
  Blocks,
  Check,
  Copy,
  Download,
  Hammer,
  KeyRound,
  LayoutDashboard,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  COIN,
  blockReward,
  createGenesisBlock,
  createSignedTransaction,
  formatCop,
  generateWallet,
  getAddressBalance,
  getUnspentOutputs,
  importWallet,
  mineBlock,
  validateChain,
  type BlockData,
  type TransactionData,
  type WalletRecord,
} from './lib/copper';

type TabKey = 'overview' | 'wallets' | 'send' | 'explorer' | 'reference';

const STORAGE_CHAIN_KEY = 'copper_node_chain_v1';
const STORAGE_MEMPOOL_KEY = 'copper_node_mempool_v1';
const STORAGE_WALLETS_KEY = 'copper_node_wallets_v1';
const STORAGE_DIFFICULTY_KEY = 'copper_node_difficulty_v1';

function truncateHex(value: string, head = 10, tail = 8): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

function formatUnixTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [chain, setChain] = useState<BlockData[]>([]);
  const [mempool, setMempool] = useState<TransactionData[]>([]);
  const [wallets, setWallets] = useState<WalletRecord[]>([]);
  const [activeWalletId, setActiveWalletId] = useState<string>('');
  const [difficulty, setDifficulty] = useState<number>(3);
  const [isInitializing, setIsInitializing] = useState<boolean>(true);
  const [isMining, setIsMining] = useState<boolean>(false);
  const [chainValid, setChainValid] = useState<boolean>(true);

  const [copiedKey, setCopiedKey] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'neutral' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Wallet import form
  const [walletLabel, setWalletLabel] = useState<string>('');
  const [importHex, setImportHex] = useState<string>('');
  const [showPrivateKeys, setShowPrivateKeys] = useState<Record<string, boolean>>({});

  // Send transaction form
  const [recipientAddress, setRecipientAddress] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('10');
  const [unitMode, setUnitMode] = useState<'COP' | 'UNITS'>('COP');

  // Explorer search & selected block
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedBlockIndex, setSelectedBlockIndex] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      try {
        const rawDiff = localStorage.getItem(STORAGE_DIFFICULTY_KEY);
        const initialDiff = rawDiff ? Math.min(4, Math.max(1, Number(rawDiff) || 3)) : 3;

        const rawChain = localStorage.getItem(STORAGE_CHAIN_KEY);
        let loadedChain: BlockData[] = [];
        if (rawChain) {
          const parsed = JSON.parse(rawChain) as BlockData[];
          if (Array.isArray(parsed) && parsed.length > 0 && (await validateChain(parsed))) {
            loadedChain = parsed;
          }
        }
        if (loadedChain.length === 0) {
          loadedChain = [await createGenesisBlock(initialDiff)];
        }

        const rawMempool = localStorage.getItem(STORAGE_MEMPOOL_KEY);
        const loadedMempool: TransactionData[] = rawMempool ? JSON.parse(rawMempool) : [];

        const rawWallets = localStorage.getItem(STORAGE_WALLETS_KEY);
        let loadedWallets: WalletRecord[] = rawWallets ? JSON.parse(rawWallets) : [];
        if (loadedWallets.length === 0) {
          const primary = await generateWallet('Primary Node Wallet');
          const secondary = await generateWallet('Treasury Wallet');
          loadedWallets = [primary, secondary];
        }

        if (!cancelled) {
          setDifficulty(initialDiff);
          setChain(loadedChain);
          setMempool(Array.isArray(loadedMempool) ? loadedMempool : []);
          setWallets(loadedWallets);
          setActiveWalletId(loadedWallets[0]?.id ?? '');
          setSelectedBlockIndex(loadedChain[loadedChain.length - 1]?.index ?? 0);
          setChainValid(true);
          setIsInitializing(false);
        }
      } catch {
        if (!cancelled) {
          const genesis = await createGenesisBlock(3);
          const primary = await generateWallet('Primary Node Wallet');
          setChain([genesis]);
          setWallets([primary]);
          setActiveWalletId(primary.id);
          setSelectedBlockIndex(0);
          setIsInitializing(false);
        }
      }
    }
    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isInitializing && chain.length > 0) {
      localStorage.setItem(STORAGE_CHAIN_KEY, JSON.stringify(chain));
    }
  }, [chain, isInitializing]);

  useEffect(() => {
    if (!isInitializing) {
      localStorage.setItem(STORAGE_MEMPOOL_KEY, JSON.stringify(mempool));
    }
  }, [mempool, isInitializing]);

  useEffect(() => {
    if (!isInitializing && wallets.length > 0) {
      localStorage.setItem(STORAGE_WALLETS_KEY, JSON.stringify(wallets));
    }
  }, [wallets, isInitializing]);

  useEffect(() => {
    if (!isInitializing) {
      localStorage.setItem(STORAGE_DIFFICULTY_KEY, String(difficulty));
    }
  }, [difficulty, isInitializing]);

  const activeWallet = useMemo(
    () => wallets.find((w) => w.id === activeWalletId) ?? wallets[0] ?? null,
    [wallets, activeWalletId],
  );

  const allUtxos = useMemo(() => getUnspentOutputs(chain), [chain]);

  const activeWalletBalance = useMemo(
    () => (activeWallet ? getAddressBalance(chain, activeWallet.address) : 0),
    [chain, activeWallet],
  );

  const activeWalletUtxos = useMemo(
    () => (activeWallet ? allUtxos.filter((u) => u.address === activeWallet.address) : []),
    [allUtxos, activeWallet],
  );

  const totalCirculatingSupply = useMemo(
    () => allUtxos.reduce((sum, u) => sum + u.amount, 0),
    [allUtxos],
  );

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const reversed = [...chain].reverse();
    if (!q) return reversed;
    return reversed.filter((block) => {
      if (String(block.index) === q) return true;
      if (block.hash.toLowerCase().includes(q)) return true;
      if (block.previous_hash.toLowerCase().includes(q)) return true;
      return block.transactions.some(
        (tx) =>
          tx.txid.toLowerCase().includes(q) ||
          tx.outputs.some((out) => out.address.toLowerCase().includes(q)),
      );
    });
  }, [chain, searchQuery]);

  const inspectedBlock = useMemo(
    () => chain.find((b) => b.index === selectedBlockIndex) ?? chain[chain.length - 1] ?? null,
    [chain, selectedBlockIndex],
  );

  function copyValue(id: string, value: string) {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(id);
    setTimeout(() => {
      setCopiedKey((curr) => (curr === id ? '' : curr));
    }, 1500);
  }

  async function handleMineBlock() {
    if (!activeWallet || isMining || chain.length === 0) return;
    setIsMining(true);
    setStatusNotice({
      tone: 'neutral',
      text: `Mining block #${chain.length} at difficulty ${difficulty}...`,
    });
    try {
      const mined = await mineBlock({
        chain,
        mempool,
        minerAddress: activeWallet.address,
        difficulty,
      });
      const candidate = [...chain, mined];
      const valid = await validateChain(candidate);
      if (!valid) {
        setStatusNotice({ tone: 'error', text: 'Mined block failed consensus verification.' });
        setIsMining(false);
        return;
      }
      setChain(candidate);
      setMempool([]);
      setChainValid(true);
      setSelectedBlockIndex(mined.index);
      setStatusNotice({
        tone: 'success',
        text: `Block #${mined.index} mined (nonce ${mined.nonce}) · Reward ${formatCop(blockReward(mined.index))} COP`,
      });
    } catch {
      setStatusNotice({ tone: 'error', text: 'Mining interrupted.' });
    } finally {
      setIsMining(false);
    }
  }

  async function handleCreateWallet() {
    const label = walletLabel.trim() || `Wallet ${wallets.length + 1}`;
    const created = await generateWallet(label);
    setWallets((prev) => [...prev, created]);
    setActiveWalletId(created.id);
    setWalletLabel('');
    setStatusNotice({
      tone: 'success',
      text: `Generated Ed25519 wallet "${created.label}" (${truncateHex(created.address)})`,
    });
  }

  async function handleImportWallet(e: React.FormEvent) {
    e.preventDefault();
    try {
      const label = walletLabel.trim() || `Imported ${wallets.length + 1}`;
      const imported = await importWallet(importHex, label);
      const duplicate = wallets.find((w) => w.address === imported.address);
      if (duplicate) {
        setActiveWalletId(duplicate.id);
        setImportHex('');
        setStatusNotice({ tone: 'neutral', text: `Switched to existing wallet "${duplicate.label}".` });
        return;
      }
      setWallets((prev) => [...prev, imported]);
      setActiveWalletId(imported.id);
      setWalletLabel('');
      setImportHex('');
      setStatusNotice({
        tone: 'success',
        text: `Imported wallet "${imported.label}" (${truncateHex(imported.address)})`,
      });
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Invalid Ed25519 private key hex.',
      });
    }
  }

  async function handleSendTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWallet) return;
    const numeric = Number(amountInput);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setStatusNotice({ tone: 'error', text: 'Enter a positive transfer amount.' });
      return;
    }
    const amountUnits = unitMode === 'COP' ? Math.round(numeric * COIN) : Math.round(numeric);
    const result = await createSignedTransaction({
      chain,
      mempool,
      senderWallet: activeWallet,
      recipientAddress,
      amountUnits,
    });
    if (!result.ok) {
      setStatusNotice({ tone: 'error', text: result.error });
      return;
    }
    setMempool((prev) => [...prev, result.tx]);
    setStatusNotice({
      tone: 'success',
      text: `Signed & queued transaction ${truncateHex(result.tx.txid)} in mempool. Mine a block to confirm.`,
    });
  }

  async function handleVerifyChain() {
    const valid = await validateChain(chain);
    setChainValid(valid);
    setStatusNotice({
      tone: valid ? 'success' : 'error',
      text: valid
        ? `Consensus check passed across all ${chain.length} blocks.`
        : 'Chain integrity verification failed.',
    });
  }

  async function handleResetChain() {
    const genesis = await createGenesisBlock(difficulty);
    setChain([genesis]);
    setMempool([]);
    setSelectedBlockIndex(0);
    setChainValid(true);
    setStatusNotice({
      tone: 'neutral',
      text: `Reset local chain to genesis block (difficulty ${difficulty}).`,
    });
  }

  function handleExportChainJson() {
    const blob = new Blob([JSON.stringify(chain, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'chain.json';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const navItems: { key: TabKey; label: string; icon: typeof LayoutDashboard }[] = [
    { key: 'overview', label: 'Overview', icon: LayoutDashboard },
    { key: 'wallets', label: 'Wallets & UTXOs', icon: KeyRound },
    { key: 'send', label: 'Send COP', icon: Send },
    { key: 'explorer', label: 'Block Explorer', icon: Blocks },
    { key: 'reference', label: 'Node API & CLI', icon: Terminal },
  ];

  const tabTitles: Record<TabKey, string> = {
    overview: 'Overview',
    wallets: 'Wallets & UTXOs',
    send: 'Send Transaction',
    explorer: 'Block Explorer',
    reference: 'Node API & CLI',
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-[#E6EDF5] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 bg-[#0F131B] border-b lg:border-b-0 lg:border-r border-[#1E2634] flex flex-col">
        <div className="px-5 py-4 border-b border-[#1E2634] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#C86D3B] text-white font-display text-sm font-bold">
              Cu
            </span>
            <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
              Copper
            </span>
          </div>
          <span className="font-mono text-xs text-slate-400">COP</span>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#1A212E] text-white border border-[#2C374B]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-[#141A24] border border-transparent'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#D97D4A]' : 'text-slate-500'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-4 border-t border-[#1E2634] space-y-3">
          <div>
            <div className="text-xs text-slate-400 mb-1">Active Miner / Sender</div>
            <select
              aria-label="Active Wallet"
              value={activeWallet?.id ?? ''}
              onChange={(e) => setActiveWalletId(e.target.value)}
              className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#C86D3B]"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>Balance</span>
            <span className="font-mono text-slate-200 font-medium">
              {formatCop(activeWalletBalance)} COP
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="px-6 py-4 bg-[#0F131B] border-b border-[#1E2634] flex items-center justify-between gap-8">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">Copper Node</span>
            <span className="text-slate-600" aria-hidden="true">/</span>
            <h1 className="font-display font-semibold text-white truncate">
              {tabTitles[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleMineBlock}
              disabled={isMining || isInitializing || !activeWallet}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#C86D3B] hover:bg-[#B45E30] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>{isMining ? 'Mining Block...' : 'Mine Block'}</span>
            </button>
          </div>
        </header>

        {/* Notice Banner */}
        {statusNotice && (
          <div
            role="status"
            className={`px-6 py-2.5 text-xs border-b border-[#1E2634] flex items-center justify-between gap-4 ${
              statusNotice.tone === 'success'
                ? 'bg-emerald-950/30 text-emerald-300'
                : statusNotice.tone === 'error'
                  ? 'bg-red-950/30 text-red-300'
                  : 'bg-[#121721] text-slate-300'
            }`}
          >
            <span className="font-mono">{statusNotice.text}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-slate-400 hover:text-white text-xs whitespace-nowrap cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto space-y-6">
          {/* Overview */}
          {activeTab === 'overview' && (
            <>
              <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-4">
                  <div className="text-xs text-slate-400 mb-1">Chain Height</div>
                  <div className="font-mono text-2xl font-semibold text-white">
                    {isInitializing ? '—' : chain.length}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    {chainValid ? 'Consensus valid' : 'Validation error'} · PoW SHA-256
                  </div>
                </div>

                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-4">
                  <div className="text-xs text-slate-400 mb-1">Active Wallet Balance</div>
                  <div className="font-mono text-2xl font-semibold text-white">
                    {formatCop(activeWalletBalance)}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    COP · {activeWalletUtxos.length} spendable UTXOs
                  </div>
                </div>

                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-4">
                  <div className="text-xs text-slate-400 mb-1">Mempool Queue</div>
                  <div className="font-mono text-2xl font-semibold text-white">{mempool.length}</div>
                  <div className="text-xs text-slate-400 mt-1">
                    Pending signed transactions
                  </div>
                </div>

                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-4">
                  <div className="text-xs text-slate-400 mb-1">Next Block Reward</div>
                  <div className="font-mono text-2xl font-semibold text-white">
                    {formatCop(blockReward(chain.length))}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    COP · Supply {formatCop(totalCirculatingSupply)} COP
                  </div>
                </div>
              </section>

              <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Active Wallet Summary */}
                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Active Node Wallet
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('wallets')}
                      className="text-xs text-[#D97D4A] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Manage Wallets
                    </button>
                  </div>

                  {activeWallet && (
                    <div className="space-y-3">
                      <div>
                        <div className="text-xs text-slate-400 mb-1">Wallet Label</div>
                        <div className="text-sm font-medium text-white">{activeWallet.label}</div>
                      </div>
                      <div>
                        <div className="text-xs text-slate-400 mb-1">Copper Address (SHA-256)</div>
                        <div className="flex items-center justify-between gap-2 bg-[#0B0E14] border border-[#1E2634] rounded-md px-3 py-2">
                          <span className="font-mono text-xs text-slate-200 truncate">
                            {activeWallet.address}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyValue('ov-addr', activeWallet.address)}
                            className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                            aria-label="Copy address"
                          >
                            {copiedKey === 'ov-addr' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                      <div className="pt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleMineBlock}
                          disabled={isMining}
                          className="px-3.5 py-2 rounded-md bg-[#C86D3B] hover:bg-[#B45E30] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                        >
                          {isMining ? 'Mining...' : 'Mine Reward to Wallet'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('send')}
                          className="px-3.5 py-2 rounded-md bg-[#1A212E] hover:bg-[#222B3B] border border-[#2C374B] text-slate-200 text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          Send COP
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Node Controls */}
                <div className="lg:col-span-2 bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Node Parameters &amp; Chain Tools
                    </h2>
                    <div className="text-xs text-slate-400">
                      1 COP = {COIN.toLocaleString('en-US')} base units
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="diff-select" className="block text-xs text-slate-400 mb-1.5">
                        Mining Difficulty (Leading Zeros)
                      </label>
                      <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-[#1E2634] rounded-md">
                        {[1, 2, 3, 4].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setDifficulty(d)}
                            className={`flex-1 py-1.5 text-xs font-mono rounded transition-colors cursor-pointer ${
                              difficulty === d
                                ? 'bg-[#C86D3B] text-white font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col justify-end">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleVerifyChain}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#1A212E] hover:bg-[#222B3B] border border-[#2C374B] text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Verify Chain</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleExportChainJson}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#1A212E] hover:bg-[#222B3B] border border-[#2C374B] text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5 text-slate-400" />
                          <span>Export chain.json</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleResetChain}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#1A212E] hover:bg-red-950/50 border border-[#2C374B] text-xs font-medium text-slate-300 hover:text-red-200 whitespace-nowrap cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Reset Chain</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Recent Blocks Table */}
              <section className="bg-[#121721] border border-[#1E2634] rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#1E2634] flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">Latest Blocks</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('explorer')}
                    className="text-xs text-[#D97D4A] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Open Full Explorer
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1E2634] text-slate-400">
                        <th className="px-5 py-2.5 font-medium">Height</th>
                        <th className="px-5 py-2.5 font-medium">Block Hash</th>
                        <th className="px-5 py-2.5 font-medium">Transactions</th>
                        <th className="px-5 py-2.5 font-medium">Difficulty</th>
                        <th className="px-5 py-2.5 font-medium text-right">Nonce</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...chain]
                        .reverse()
                        .slice(0, 6)
                        .map((block) => (
                          <tr
                            key={block.hash}
                            onClick={() => {
                              setSelectedBlockIndex(block.index);
                              setActiveTab('explorer');
                            }}
                            className="border-b border-[#1E2634]/60 hover:bg-[#171E2B] cursor-pointer transition-colors"
                          >
                            <td className="px-5 py-2.5 font-mono text-white font-medium">
                              #{block.index}
                            </td>
                            <td className="px-5 py-2.5 font-mono text-slate-300">
                              {truncateHex(block.hash, 14, 10)}
                            </td>
                            <td className="px-5 py-2.5 font-mono text-slate-300">
                              {block.transactions.length}
                            </td>
                            <td className="px-5 py-2.5 font-mono text-slate-300">
                              {block.difficulty}
                            </td>
                            <td className="px-5 py-2.5 font-mono text-slate-300 text-right">
                              {block.nonce.toLocaleString('en-US')}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* Wallets & UTXOs */}
          {activeTab === 'wallets' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-4">
                <div className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-3">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Create Ed25519 Wallet
                  </h2>
                  <input
                    type="text"
                    value={walletLabel}
                    onChange={(e) => setWalletLabel(e.target.value)}
                    placeholder="Wallet label (optional)"
                    className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C86D3B]"
                  />
                  <button
                    type="button"
                    onClick={handleCreateWallet}
                    className="w-full px-4 py-2 rounded-md bg-[#C86D3B] hover:bg-[#B45E30] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Generate New Keypair
                  </button>
                </div>

                <form
                  onSubmit={handleImportWallet}
                  className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-3"
                >
                  <h2 className="font-display text-sm font-semibold text-white">
                    Import Private Key Hex
                  </h2>
                  <input
                    type="text"
                    value={importHex}
                    onChange={(e) => setImportHex(e.target.value)}
                    placeholder="64-char Ed25519 raw private key hex"
                    className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-[#C86D3B]"
                  />
                  <button
                    type="submit"
                    className="w-full px-4 py-2 rounded-md bg-[#1A212E] hover:bg-[#222B3B] border border-[#2C374B] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                  >
                    Import Wallet
                  </button>
                </form>
              </div>

              <div className="lg:col-span-2 space-y-6">
                <section className="bg-[#121721] border border-[#1E2634] rounded-lg overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#1E2634] flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Local Keyring ({wallets.length})
                    </h2>
                  </div>
                  <div className="divide-y divide-[#1E2634]">
                    {wallets.map((w) => {
                      const bal = getAddressBalance(chain, w.address);
                      const isActive = w.id === activeWallet?.id;
                      const keyVisible = Boolean(showPrivateKeys[w.id]);
                      return (
                        <div key={w.id} className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <span className="text-sm font-semibold text-white">{w.label}</span>
                              {isActive && (
                                <span className="text-xs text-[#D97D4A] font-medium">
                                  · Active
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="font-mono text-sm font-semibold text-white">
                                {formatCop(bal)} COP
                              </span>
                              {!isActive && (
                                <button
                                  type="button"
                                  onClick={() => setActiveWalletId(w.id)}
                                  className="px-2.5 py-1 rounded bg-[#1A212E] hover:bg-[#222B3B] border border-[#2C374B] text-xs text-slate-200 cursor-pointer"
                                >
                                  Set Active
                                </button>
                              )}
                              {wallets.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const remaining = wallets.filter((item) => item.id !== w.id);
                                    setWallets(remaining);
                                    if (isActive && remaining[0]) {
                                      setActiveWalletId(remaining[0].id);
                                    }
                                  }}
                                  aria-label={`Remove ${w.label}`}
                                  className="text-slate-500 hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2 bg-[#0B0E14] border border-[#1E2634] rounded px-3 py-1.5">
                              <span className="text-slate-400 shrink-0">Address</span>
                              <span className="font-mono text-slate-200 truncate">{w.address}</span>
                              <button
                                type="button"
                                onClick={() => copyValue(`addr-${w.id}`, w.address)}
                                className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                              >
                                {copiedKey === `addr-${w.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>

                            <div className="flex items-center justify-between gap-2 bg-[#0B0E14] border border-[#1E2634] rounded px-3 py-1.5">
                              <span className="text-slate-400 shrink-0">Private Key</span>
                              <span className="font-mono text-slate-300 truncate">
                                {keyVisible ? w.privateKeyHex : '••••••••••••••••••••••••••••••••'}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowPrivateKeys((prev) => ({
                                      ...prev,
                                      [w.id]: !prev[w.id],
                                    }))
                                  }
                                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                                >
                                  {keyVisible ? 'Hide' : 'Reveal'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => copyValue(`priv-${w.id}`, w.privateKeyHex)}
                                  className="text-slate-400 hover:text-white cursor-pointer"
                                >
                                  {copiedKey === `priv-${w.id}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Active Wallet UTXO Set */}
                <section className="bg-[#121721] border border-[#1E2634] rounded-lg overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#1E2634]">
                    <h2 className="font-display text-sm font-semibold text-white">
                      Spendable UTXOs for {activeWallet?.label}
                    </h2>
                  </div>
                  {activeWalletUtxos.length === 0 ? (
                    <div className="p-6 text-xs text-slate-400 flex items-center justify-between gap-4">
                      <span>No unspent outputs yet. Mine a block to earn the 50 COP coinbase reward.</span>
                      <button
                        type="button"
                        onClick={handleMineBlock}
                        disabled={isMining}
                        className="px-3 py-1.5 rounded bg-[#C86D3B] hover:bg-[#B45E30] text-white font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Mine First Block
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#1E2634] text-slate-400">
                            <th className="px-5 py-2.5 font-medium">Outpoint (txid:index)</th>
                            <th className="px-5 py-2.5 font-medium text-right">Amount (COP)</th>
                            <th className="px-5 py-2.5 font-medium text-right">Base Units</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeWalletUtxos.map((u) => (
                            <tr
                              key={`${u.txid}:${u.index}`}
                              className="border-b border-[#1E2634]/60"
                            >
                              <td className="px-5 py-2.5 font-mono text-slate-200">
                                {truncateHex(u.txid, 16, 10)}:{u.index}
                              </td>
                              <td className="px-5 py-2.5 font-mono text-white text-right">
                                {formatCop(u.amount)} COP
                              </td>
                              <td className="px-5 py-2.5 font-mono text-slate-400 text-right">
                                {u.amount.toLocaleString('en-US')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* Send COP */}
          {activeTab === 'send' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleSendTransaction}
                className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Create &amp; Sign UTXO Transaction
                  </h2>
                  <span className="font-mono text-xs text-slate-400">
                    Available: {formatCop(activeWalletBalance)} COP
                  </span>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Sender Wallet</label>
                  <select
                    value={activeWallet?.id ?? ''}
                    onChange={(e) => setActiveWalletId(e.target.value)}
                    className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#C86D3B]"
                  >
                    {wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label} ({formatCop(getAddressBalance(chain, w.address))} COP)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-slate-400">Recipient Copper Address</label>
                    {wallets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const other = wallets.find((w) => w.id !== activeWallet?.id);
                          if (other) setRecipientAddress(other.address);
                        }}
                        className="text-xs text-[#D97D4A] hover:underline cursor-pointer"
                      >
                        Fill Other Local Wallet
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={recipientAddress}
                    onChange={(e) => setRecipientAddress(e.target.value)}
                    placeholder="64-character SHA-256 address"
                    className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-[#C86D3B]"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label className="block text-xs text-slate-400 mb-1.5">Amount</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      required
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className="w-full rounded-md bg-[#0B0E14] border border-[#263042] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#C86D3B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1.5">Unit</label>
                    <div className="flex p-1 bg-[#0B0E14] border border-[#263042] rounded-md">
                      {(['COP', 'UNITS'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setUnitMode(mode)}
                          className={`flex-1 py-1 text-xs font-mono rounded cursor-pointer ${
                            unitMode === mode ? 'bg-[#C86D3B] text-white' : 'text-slate-400'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full px-4 py-2.5 rounded-md bg-[#C86D3B] hover:bg-[#B45E30] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Sign &amp; Queue to Mempool
                </button>
              </form>

              {/* Mempool View */}
              <section className="bg-[#121721] border border-[#1E2634] rounded-lg overflow-hidden flex flex-col">
                <div className="px-5 py-3.5 border-b border-[#1E2634] flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Mempool ({mempool.length})
                  </h2>
                  {mempool.length > 0 && (
                    <button
                      type="button"
                      onClick={handleMineBlock}
                      disabled={isMining}
                      className="text-xs text-[#D97D4A] hover:underline font-medium cursor-pointer"
                    >
                      Confirm in Next Block
                    </button>
                  )}
                </div>

                {mempool.length === 0 ? (
                  <div className="p-6 text-xs text-slate-400">
                    Mempool is empty. Signed transactions appear here until mined into a block.
                  </div>
                ) : (
                  <div className="divide-y divide-[#1E2634]">
                    {mempool.map((tx) => (
                      <div key={tx.txid} className="p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-white">
                            {truncateHex(tx.txid, 14, 10)}
                          </span>
                          <span className="text-slate-400">{formatUnixTime(tx.timestamp)}</span>
                        </div>
                        <div className="space-y-1">
                          {tx.outputs.map((out, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between text-slate-300 font-mono"
                            >
                              <span>→ {truncateHex(out.address, 12, 8)}</span>
                              <span>{formatCop(out.amount)} COP</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Explorer */}
          {activeTab === 'explorer' && (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <div className="lg:col-span-2 bg-[#121721] border border-[#1E2634] rounded-lg overflow-hidden flex flex-col">
                <div className="p-3.5 border-b border-[#1E2634]">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter by height, hash, txid, address..."
                      className="w-full rounded-md bg-[#0B0E14] border border-[#263042] pl-8 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#C86D3B]"
                    />
                  </div>
                </div>

                <div className="divide-y divide-[#1E2634] max-h-[560px] overflow-y-auto">
                  {filteredBlocks.length === 0 ? (
                    <div className="p-6 text-xs text-slate-400">
                      No blocks match "{searchQuery}".
                    </div>
                  ) : (
                    filteredBlocks.map((b) => {
                      const active = inspectedBlock?.index === b.index;
                      return (
                        <button
                          key={b.hash}
                          type="button"
                          onClick={() => setSelectedBlockIndex(b.index)}
                          className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                            active ? 'bg-[#1A212E]' : 'hover:bg-[#161C27]'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="font-mono font-semibold text-white">
                              Block #{b.index}
                            </span>
                            <span className="text-slate-400">
                              {b.transactions.length} tx · nonce {b.nonce}
                            </span>
                          </div>
                          <div className="font-mono text-xs text-slate-400 truncate">{b.hash}</div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-3 bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-5">
                {inspectedBlock ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1E2634]">
                      <div>
                        <h2 className="font-display text-base font-semibold text-white">
                          Block #{inspectedBlock.index}
                        </h2>
                        <div className="text-xs text-slate-400">
                          {formatUnixTime(inspectedBlock.timestamp)} · Difficulty{' '}
                          {inspectedBlock.difficulty} · Nonce {inspectedBlock.nonce}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyValue(`blk-${inspectedBlock.index}`, inspectedBlock.hash)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1A212E] border border-[#2C374B] text-xs text-slate-200 cursor-pointer"
                      >
                        {copiedKey === `blk-${inspectedBlock.index}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>Copy Hash</span>
                      </button>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div>
                        <span className="text-slate-400 block mb-0.5">Hash</span>
                        <code className="block bg-[#0B0E14] border border-[#1E2634] rounded px-3 py-2 text-slate-200 break-all">
                          {inspectedBlock.hash}
                        </code>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Previous Hash</span>
                        <code className="block bg-[#0B0E14] border border-[#1E2634] rounded px-3 py-2 text-slate-400 break-all">
                          {inspectedBlock.previous_hash}
                        </code>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h3 className="font-display text-sm font-semibold text-white">
                        Transactions ({inspectedBlock.transactions.length})
                      </h3>
                      {inspectedBlock.transactions.length === 0 ? (
                        <div className="text-xs text-slate-400">
                          Genesis block contains 0 transactions.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {inspectedBlock.transactions.map((tx, idx) => (
                            <div
                              key={tx.txid}
                              className="bg-[#0B0E14] border border-[#1E2634] rounded-md p-3.5 space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono text-white">
                                  {idx === 0 && tx.inputs[0]?.txid === 'coinbase'
                                    ? 'Coinbase · '
                                    : ''}
                                  {truncateHex(tx.txid, 16, 12)}
                                </span>
                                <span className="text-slate-400">
                                  {tx.inputs.length} in / {tx.outputs.length} out
                                </span>
                              </div>
                              <div className="space-y-1 pt-1 border-t border-[#1E2634]">
                                {tx.outputs.map((out, oIdx) => (
                                  <div
                                    key={oIdx}
                                    className="flex items-center justify-between gap-4 font-mono text-slate-300"
                                  >
                                    <span className="truncate">{out.address}</span>
                                    <span className="text-white shrink-0">
                                      {formatCop(out.amount)} COP
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-400">Select a block to inspect.</div>
                )}
              </div>
            </div>
          )}

          {/* Reference */}
          {activeTab === 'reference' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-3">
                <h2 className="font-display text-sm font-semibold text-white">
                  Python Node &amp; CLI Quickstart
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  This repository includes the full Python Flask node (<code>app.py</code>),
                  consensus engine (<code>blockchain.py</code>), and command-line interface (
                  <code>cli.py</code>).
                </p>
                <pre className="bg-[#0B0E14] border border-[#1E2634] rounded-md p-3.5 text-xs text-slate-200 overflow-x-auto">{`pip install -r requirements.txt
python app.py --host 127.0.0.1 --port 5000 --difficulty 3

# CLI commands
python cli.py wallet
python cli.py mine <address>
python cli.py balance <address>
python cli.py send <private_key> <recipient> <amount_units>`}</pre>
              </section>

              <section className="bg-[#121721] border border-[#1E2634] rounded-lg p-5 space-y-3">
                <h2 className="font-display text-sm font-semibold text-white">
                  Flask HTTP Endpoints
                </h2>
                <div className="divide-y divide-[#1E2634] text-xs">
                  {[
                    ['GET /status', 'Node name, symbol (COP), height, difficulty, mempool size'],
                    ['GET /chain', 'Full block chain array'],
                    ['GET /balance/<address>', 'Total unspent balance in base units'],
                    ['POST /wallet', 'Generate a new Ed25519 address and raw private key hex'],
                    ['POST /transactions', 'Sign and broadcast a UTXO transaction'],
                    ['POST /mine', 'Mine a block with coinbase reward to address'],
                    ['GET / POST /peers', 'List or register peer node URLs for sync'],
                  ].map(([endpoint, desc]) => (
                    <div key={endpoint} className="py-2.5 flex flex-col gap-0.5">
                      <code className="text-[#D97D4A] font-medium">{endpoint}</code>
                      <span className="text-slate-400">{desc}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
