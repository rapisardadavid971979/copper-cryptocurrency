import * as ed from '@noble/ed25519';

export const COIN = 100_000_000;
export const INITIAL_BLOCK_REWARD = 50 * COIN;
export const HALVING_INTERVAL = 210_000;

export interface TxInput {
  txid: string;
  index: number;
  signature: string;
  public_key: string;
}

export interface TxOutput {
  address: string;
  amount: number;
}

export interface TransactionData {
  txid: string;
  inputs: TxInput[];
  outputs: TxOutput[];
  timestamp: number;
}

export interface BlockData {
  index: number;
  timestamp: number;
  transactions: TransactionData[];
  previous_hash: string;
  difficulty: number;
  nonce: number;
  hash: string;
}

export interface WalletRecord {
  id: string;
  label: string;
  address: string;
  privateKeyHex: string;
  publicKeyHex: string;
  createdAt: number;
}

export interface Utxo {
  txid: string;
  index: number;
  address: string;
  amount: number;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortKeysDeep(record[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value));
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function formatCop(units: number): string {
  const whole = units / COIN;
  return whole.toLocaleString('en-US', {
    minimumFractionDigits: whole % 1 === 0 ? 2 : 4,
    maximumFractionDigits: 8,
  });
}

export function blockReward(height: number): number {
  const halvings = Math.floor(height / HALVING_INTERVAL);
  return Math.floor(INITIAL_BLOCK_REWARD / 2 ** halvings);
}

export function txUnsignedPayload(inputs: TxInput[], outputs: TxOutput[], timestamp: number) {
  return {
    inputs: inputs.map((item) => ({ txid: item.txid, index: item.index })),
    outputs: outputs.map((item) => ({ address: item.address, amount: item.amount })),
    timestamp,
  };
}

export async function computeTxId(
  inputs: TxInput[],
  outputs: TxOutput[],
  timestamp: number,
): Promise<string> {
  return sha256Hex(canonicalJson(txUnsignedPayload(inputs, outputs, timestamp)));
}

export async function computeBlockHash(block: Omit<BlockData, 'hash'>): Promise<string> {
  const headerPayload = {
    index: block.index,
    timestamp: block.timestamp,
    transactions: block.transactions,
    previous_hash: block.previous_hash,
    difficulty: block.difficulty,
    nonce: block.nonce,
  };
  return sha256Hex(canonicalJson(headerPayload));
}

export async function generateWallet(label: string): Promise<WalletRecord> {
  const privBytes = ed.utils.randomSecretKey();
  const pubBytes = await ed.getPublicKeyAsync(privBytes);
  const privateKeyHex = bytesToHex(privBytes);
  const publicKeyHex = bytesToHex(pubBytes);
  const address = await sha256Hex(publicKeyHex);
  return {
    id: crypto.randomUUID(),
    label,
    address,
    privateKeyHex,
    publicKeyHex,
    createdAt: Date.now(),
  };
}

export async function importWallet(privateKeyHex: string, label: string): Promise<WalletRecord> {
  const privBytes = hexToBytes(privateKeyHex);
  if (privBytes.length !== 32) {
    throw new Error('Ed25519 raw private key must be 32 bytes (64 hex chars)');
  }
  const pubBytes = await ed.getPublicKeyAsync(privBytes);
  const publicKeyHex = bytesToHex(pubBytes);
  const address = await sha256Hex(publicKeyHex);
  return {
    id: crypto.randomUUID(),
    label,
    address,
    privateKeyHex: bytesToHex(privBytes),
    publicKeyHex,
    createdAt: Date.now(),
  };
}

export function getUnspentOutputs(chain: BlockData[]): Utxo[] {
  const utxos = new Map<string, Utxo>();
  const spent = new Set<string>();

  for (const block of chain) {
    for (const tx of block.transactions) {
      for (const inp of tx.inputs) {
        spent.add(`${inp.txid}:${inp.index}`);
      }
      tx.outputs.forEach((out, index) => {
        const key = `${tx.txid}:${index}`;
        utxos.set(key, {
          txid: tx.txid,
          index,
          address: out.address,
          amount: out.amount,
        });
      });
    }
  }

  for (const key of spent) {
    utxos.delete(key);
  }

  return Array.from(utxos.values());
}

export function getAddressBalance(chain: BlockData[], address: string): number {
  return getUnspentOutputs(chain)
    .filter((u) => u.address === address)
    .reduce((sum, u) => sum + u.amount, 0);
}

export async function createGenesisBlock(difficulty = 3): Promise<BlockData> {
  const prefix = '0'.repeat(difficulty);
  let nonce = 0;
  const base = {
    index: 0,
    timestamp: 1704067200,
    transactions: [] as TransactionData[],
    previous_hash: '0'.repeat(64),
    difficulty,
  };
  while (true) {
    const hash = await computeBlockHash({ ...base, nonce });
    if (hash.startsWith(prefix)) {
      return { ...base, nonce, hash };
    }
    nonce += 1;
  }
}

export async function createSignedTransaction(params: {
  chain: BlockData[];
  mempool: TransactionData[];
  senderWallet: WalletRecord;
  recipientAddress: string;
  amountUnits: number;
}): Promise<{ ok: true; tx: TransactionData } | { ok: false; error: string }> {
  const { chain, mempool, senderWallet, recipientAddress, amountUnits } = params;

  if (!Number.isInteger(amountUnits) || amountUnits <= 0) {
    return { ok: false, error: 'Amount must be a positive integer in base units.' };
  }
  if (!/^[0-9a-f]{64}$/i.test(recipientAddress.trim())) {
    return { ok: false, error: 'Recipient must be a 64-character SHA-256 Copper address.' };
  }
  if (recipientAddress.trim().toLowerCase() === senderWallet.address.toLowerCase()) {
    return { ok: false, error: 'Cannot send to the same sender address.' };
  }

  const pendingSpent = new Set<string>();
  for (const pending of mempool) {
    for (const inp of pending.inputs) {
      pendingSpent.add(`${inp.txid}:${inp.index}`);
    }
  }

  const utxos = getUnspentOutputs(chain).filter(
    (u) => u.address === senderWallet.address && !pendingSpent.has(`${u.txid}:${u.index}`),
  );

  const selected: Utxo[] = [];
  let total = 0;
  for (const utxo of utxos) {
    selected.push(utxo);
    total += utxo.amount;
    if (total >= amountUnits) break;
  }

  if (total < amountUnits) {
    return { ok: false, error: 'Insufficient unspent funds (or funds locked in mempool).' };
  }

  const inputs: TxInput[] = selected.map((u) => ({
    txid: u.txid,
    index: u.index,
    signature: '',
    public_key: '',
  }));

  const outputs: TxOutput[] = [{ address: recipientAddress.trim().toLowerCase(), amount: amountUnits }];
  if (total > amountUnits) {
    outputs.push({ address: senderWallet.address, amount: total - amountUnits });
  }

  const timestamp = Date.now() / 1000;
  const unsigned = canonicalJson(txUnsignedPayload(inputs, outputs, timestamp));
  const messageBytes = new TextEncoder().encode(unsigned);
  const sigBytes = await ed.signAsync(messageBytes, hexToBytes(senderWallet.privateKeyHex));
  const signatureHex = bytesToHex(sigBytes);

  for (const inp of inputs) {
    inp.signature = signatureHex;
    inp.public_key = senderWallet.publicKeyHex;
  }

  const txid = await computeTxId(inputs, outputs, timestamp);
  return {
    ok: true,
    tx: { txid, inputs, outputs, timestamp },
  };
}

export async function validateChain(chain: BlockData[]): Promise<boolean> {
  if (chain.length === 0) return false;
  const g = chain[0];
  if (g.index !== 0 || g.previous_hash !== '0'.repeat(64)) return false;
  const gHash = await computeBlockHash(g);
  if (gHash !== g.hash || !gHash.startsWith('0'.repeat(g.difficulty))) return false;

  const utxos = new Map<string, { address: string; amount: number }>();
  const spent = new Set<string>();

  for (let pos = 1; pos < chain.length; pos += 1) {
    const block = chain[pos];
    if (block.index !== pos) return false;
    if (block.previous_hash !== chain[pos - 1].hash) return false;
    const bHash = await computeBlockHash(block);
    if (bHash !== block.hash || !bHash.startsWith('0'.repeat(block.difficulty))) return false;

    for (let txPos = 0; txPos < block.transactions.length; txPos += 1) {
      const tx = block.transactions[txPos];
      const expectedTxid = await computeTxId(tx.inputs, tx.outputs, tx.timestamp);
      if (tx.txid !== expectedTxid) return false;

      if (txPos === 0) {
        if (
          tx.inputs.length !== 1 ||
          tx.inputs[0].txid !== 'coinbase' ||
          tx.inputs[0].index !== block.index
        ) {
          return false;
        }
        if (tx.outputs.length !== 1 || tx.outputs[0].amount !== blockReward(block.index)) {
          return false;
        }
        tx.outputs.forEach((out, idx) => {
          utxos.set(`${tx.txid}:${idx}`, { address: out.address, amount: out.amount });
        });
        continue;
      }

      let inputTotal = 0;
      const seen = new Set<string>();
      const unsignedBytes = new TextEncoder().encode(
        canonicalJson(txUnsignedPayload(tx.inputs, tx.outputs, tx.timestamp)),
      );

      for (const inp of tx.inputs) {
        const key = `${inp.txid}:${inp.index}`;
        if (seen.has(key) || spent.has(key)) return false;
        seen.add(key);
        const utxo = utxos.get(key);
        if (!utxo) return false;
        if ((await sha256Hex(inp.public_key)) !== utxo.address) return false;
        try {
          const valid = await ed.verifyAsync(
            hexToBytes(inp.signature),
            unsignedBytes,
            hexToBytes(inp.public_key),
          );
          if (!valid) return false;
        } catch {
          return false;
        }
        spent.add(key);
        inputTotal += utxo.amount;
      }

      const outputTotal = tx.outputs.reduce((s, o) => s + o.amount, 0);
      if (outputTotal > inputTotal) return false;

      tx.outputs.forEach((out, idx) => {
        utxos.set(`${tx.txid}:${idx}`, { address: out.address, amount: out.amount });
      });
    }
  }
  return true;
}

export async function mineBlock(params: {
  chain: BlockData[];
  mempool: TransactionData[];
  minerAddress: string;
  difficulty: number;
}): Promise<BlockData> {
  const { chain, mempool, minerAddress, difficulty } = params;
  const height = chain.length;
  const coinbaseInputs: TxInput[] = [
    { txid: 'coinbase', index: height, signature: '', public_key: '' },
  ];
  const coinbaseOutputs: TxOutput[] = [
    { address: minerAddress, amount: blockReward(height) },
  ];
  const coinbaseTs = Date.now() / 1000;
  const coinbaseTx: TransactionData = {
    txid: await computeTxId(coinbaseInputs, coinbaseOutputs, coinbaseTs),
    inputs: coinbaseInputs,
    outputs: coinbaseOutputs,
    timestamp: coinbaseTs,
  };

  const transactions = [coinbaseTx, ...mempool];
  const base = {
    index: height,
    timestamp: Date.now() / 1000,
    transactions,
    previous_hash: chain[chain.length - 1].hash,
    difficulty,
  };

  const prefix = '0'.repeat(difficulty);
  let nonce = 0;
  while (true) {
    const hash = await computeBlockHash({ ...base, nonce });
    if (hash.startsWith(prefix)) {
      return { ...base, nonce, hash };
    }
    nonce += 1;
    if (nonce % 250 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}
