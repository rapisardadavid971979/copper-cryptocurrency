import hashlib
import json
import os
import threading
import time
from dataclasses import dataclass, asdict
from typing import Dict, Iterable, List, Optional

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)


COIN = 100_000_000
INITIAL_BLOCK_REWARD = 50 * COIN
HALVING_INTERVAL = 210_000


def public_key_bytes(public_key: Ed25519PublicKey) -> str:
    return public_key.public_bytes(
        serialization.Encoding.Raw,
        serialization.PublicFormat.Raw,
    ).hex()


def public_key_from_hex(value: str) -> Ed25519PublicKey:
    return Ed25519PublicKey.from_public_bytes(bytes.fromhex(value))


def canonical_json(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


@dataclass
class TxInput:
    txid: str
    index: int
    signature: str = ""
    public_key: str = ""

    def unsigned_payload(self) -> dict:
        return {"txid": self.txid, "index": self.index}


@dataclass
class TxOutput:
    address: str
    amount: int


@dataclass
class Transaction:
    inputs: List[TxInput]
    outputs: List[TxOutput]
    timestamp: float

    def payload(self) -> dict:
        return {
            "inputs": [item.unsigned_payload() for item in self.inputs],
            "outputs": [asdict(item) for item in self.outputs],
            "timestamp": self.timestamp,
        }

    def unsigned_bytes(self) -> bytes:
        return canonical_json(self.payload()).encode()

    def txid(self) -> str:
        return sha256(canonical_json(self.payload()))

    def sign(self, private_key: Ed25519PrivateKey, public_key_hex: str) -> None:
        message = self.unsigned_bytes()
        for tx_input in self.inputs:
            tx_input.signature = private_key.sign(message).hex()
            tx_input.public_key = public_key_hex

    def to_dict(self) -> dict:
        return {
            "txid": self.txid(),
            "inputs": [asdict(item) for item in self.inputs],
            "outputs": [asdict(item) for item in self.outputs],
            "timestamp": self.timestamp,
        }

    @staticmethod
    def from_dict(value: dict) -> "Transaction":
        return Transaction(
            inputs=[TxInput(**item) for item in value["inputs"]],
            outputs=[TxOutput(**item) for item in value["outputs"]],
            timestamp=value["timestamp"],
        )


@dataclass
class Block:
    index: int
    timestamp: float
    transactions: List[Transaction]
    previous_hash: str
    difficulty: int
    nonce: int = 0

    def header_payload(self) -> dict:
        return {
            "index": self.index,
            "timestamp": self.timestamp,
            "transactions": [tx.to_dict() for tx in self.transactions],
            "previous_hash": self.previous_hash,
            "difficulty": self.difficulty,
            "nonce": self.nonce,
        }

    def hash(self) -> str:
        return sha256(canonical_json(self.header_payload()))

    def to_dict(self) -> dict:
        return self.header_payload() | {"hash": self.hash()}

    @staticmethod
    def from_dict(value: dict) -> "Block":
        block = Block(
            index=value["index"],
            timestamp=value["timestamp"],
            transactions=[Transaction.from_dict(tx) for tx in value["transactions"]],
            previous_hash=value["previous_hash"],
            difficulty=value["difficulty"],
            nonce=value["nonce"],
        )
        return block


class Wallet:
    def __init__(self, private_key: Optional[Ed25519PrivateKey] = None):
        self.private_key = private_key or Ed25519PrivateKey.generate()
        self.public_key = self.private_key.public_key()
        self.address = sha256(public_key_bytes(self.public_key))

    def export_private_key(self) -> str:
        return self.private_key.private_bytes(
            serialization.Encoding.Raw,
            serialization.PrivateFormat.Raw,
            serialization.NoEncryption(),
        ).hex()

    @staticmethod
    def from_private_key_hex(value: str) -> "Wallet":
        return Wallet(
            Ed25519PrivateKey.from_private_bytes(bytes.fromhex(value))
        )


class Blockchain:
    def __init__(self, difficulty: int = 3, data_file: str = "chain.json"):
        self.difficulty = difficulty
        self.data_file = data_file
        self.chain: List[Block] = []
        self.mempool: Dict[str, Transaction] = {}
        self.lock = threading.RLock()
        self.peer_urls: set[str] = set()
        if os.path.exists(data_file):
            self.load()
        else:
            self.chain = [self.create_genesis_block()]
            self.save()

    def create_genesis_block(self) -> Block:
        genesis = Block(
            index=0,
            timestamp=1704067200,
            transactions=[],
            previous_hash="0" * 64,
            difficulty=self.difficulty,
        )
        while not genesis.hash().startswith("0" * self.difficulty):
            genesis.nonce += 1
        return genesis

    def latest_block(self) -> Block:
        return self.chain[-1]

    def block_reward(self, height: int) -> int:
        halvings = height // HALVING_INTERVAL
        return INITIAL_BLOCK_REWARD // (2 ** halvings)

    def unspent_outputs(self, chain: Optional[List[Block]] = None):
        chain = chain or self.chain
        utxos: Dict[str, Dict] = {}
        spent: set[tuple[str, int]] = set()
        for block in chain:
            for tx in block.transactions:
                for tx_input in tx.inputs:
                    spent.add((tx_input.txid, tx_input.index))
                for index, tx_output in enumerate(tx.outputs):
                    txid = tx.txid()
                    utxos[(txid, index)] = {
                        "txid": txid,
                        "index": index,
                        "address": tx_output.address,
                        "amount": tx_output.amount,
                    }
        for outpoint in spent:
            utxos.pop(outpoint, None)
        return utxos

    def balance(self, address: str) -> int:
        return sum(
            utxo["amount"]
            for utxo in self.unspent_outputs().values()
            if utxo["address"] == address
        )

    def create_coinbase(self, miner_address: str, height: int) -> Transaction:
        return Transaction(
            inputs=[TxInput(txid="coinbase", index=height)],
            outputs=[TxOutput(address=miner_address, amount=self.block_reward(height))],
            timestamp=time.time(),
        )

    def add_transaction(self, transaction: Transaction) -> tuple[bool, str]:
        with self.lock:
            txid = transaction.txid()
            if txid in self.mempool:
                return False, "Transaction already in mempool"
            return self.validate_transaction(transaction)

    def validate_transaction(self, transaction: Transaction, allow_mempool: bool = True) -> tuple[bool, str]:
        if not transaction.inputs or not transaction.outputs:
            return False, "Transaction requires inputs and outputs"
        if any(output.amount <= 0 for output in transaction.outputs):
            return False, "Output amount must be positive"

        utxos = self.unspent_outputs()
        input_total = 0
        seen: set[tuple[str, int]] = set()
        message = transaction.unsigned_bytes()

        for tx_input in transaction.inputs:
            if tx_input.txid == "coinbase":
                return False, "Coinbase cannot be spent in the mempool"
            outpoint = (tx_input.txid, tx_input.index)
            if outpoint in seen:
                return False, "Duplicate input"
            seen.add(outpoint)
            utxo = utxos.get(outpoint)
            if not utxo:
                return False, f"Unknown or already spent input: {tx_input.txid}:{tx_input.index}"
            if not tx_input.public_key or not tx_input.signature:
                return False, "Missing signature"
            try:
                public_key = public_key_from_hex(tx_input.public_key)
                if sha256(tx_input.public_key) != utxo["address"]:
                    return False, "Input does not belong to signing key"
                public_key.verify(bytes.fromhex(tx_input.signature), message)
            except (InvalidSignature, ValueError):
                return False, "Invalid transaction signature"
            input_total += utxo["amount"]

        output_total = sum(output.amount for output in transaction.outputs)
        if output_total > input_total:
            return False, "Insufficient funds"

        fee_output = input_total - output_total
        if fee_output < 0:
            return False, "Invalid fee"

        txid = transaction.txid()
        self.mempool[txid] = transaction
        return True, "Transaction accepted"

    def mine_block(self, miner_address: str) -> Block:
        with self.lock:
            height = len(self.chain)
            coinbase = self.create_coinbase(miner_address, height)
            transactions = [coinbase] + list(self.mempool.values())
            block = Block(
                index=height,
                timestamp=time.time(),
                transactions=transactions,
                previous_hash=self.latest_block().hash(),
                difficulty=self.difficulty,
            )
            while not block.hash().startswith("0" * self.difficulty):
                block.nonce += 1
            if self.validate_chain([*self.chain, block]):
                self.chain.append(block)
                self.mempool.clear()
                self.save()
                return block
            raise ValueError("Mined block failed validation")

    def validate_chain(self, chain: List[Block]) -> bool:
        if not chain:
            return False
        if chain[0].index != 0 or chain[0].previous_hash != "0" * 64:
            return False
        if not chain[0].hash().startswith("0" * chain[0].difficulty):
            return False

        utxos: Dict[str, Dict] = {}
        spent: set[tuple[str, int]] = set()
        for position, block in enumerate(chain):
            if position == 0:
                continue
            if block.index != position:
                return False
            if block.previous_hash != chain[position - 1].hash():
                return False
            if not block.hash().startswith("0" * block.difficulty):
                return False

            for tx_position, tx in enumerate(block.transactions):
                txid = tx.txid()
                if tx_position == 0:
                    if tx.inputs != [TxInput(txid="coinbase", index=block.index)]:
                        return False
                    if len(tx.outputs) != 1 or tx.outputs[0].amount != self.block_reward(block.index):
                        return False
                    for index, tx_output in enumerate(tx.outputs):
                        utxos[(txid, index)] = {
                            "address": tx_output.address,
                            "amount": tx_output.amount,
                        }
                    continue

                input_total = 0
                seen = set()
                for tx_input in tx.inputs:
                    outpoint = (tx_input.txid, tx_input.index)
                    if outpoint in seen or outpoint in spent:
                        return False
                    seen.add(outpoint)
                    utxo = utxos.get(outpoint)
                    if not utxo:
                        return False
                    if sha256(tx_input.public_key) != utxo["address"]:
                        return False
                    try:
                        public_key_from_hex(tx_input.public_key).verify(
                            bytes.fromhex(tx_input.signature),
                            tx.unsigned_bytes(),
                        )
                    except (InvalidSignature, ValueError):
                        return False
                    spent.add(outpoint)
                    input_total += utxo["amount"]

                output_total = sum(output.amount for output in tx.outputs)
                if output_total > input_total:
                    return False

                for index, tx_output in enumerate(tx.outputs):
                    utxos[(txid, index)] = {
                        "address": tx_output.address,
                        "amount": tx_output.amount,
                    }
        return True

    def replace_chain(self, candidate: List[Block]) -> bool:
        if len(candidate) <= len(self.chain):
            return False
        if not self.validate_chain(candidate):
            return False
        with self.lock:
            self.chain = candidate
            self.mempool.clear()
            self.save()
        return True

    def to_list(self) -> List[dict]:
        return [block.to_dict() for block in self.chain]

    def save(self) -> None:
        temp = f"{self.data_file}.tmp"
        with open(temp, "w", encoding="utf-8") as handle:
            json.dump(self.to_list(), handle, indent=2)
        os.replace(temp, self.data_file)

    def load(self) -> None:
        with open(self.data_file, "r", encoding="utf-8") as handle:
            values = json.load(handle)
        candidate = [Block.from_dict(value) for value in values]
        if not self.validate_chain(candidate):
            raise ValueError("Stored chain is invalid")
        self.chain = candidate

