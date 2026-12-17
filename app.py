import argparse
import os
import json
import threading
import time
import urllib.error
import urllib.request
from flask import Flask, Response, jsonify, render_template, request

from blockchain import Blockchain, Transaction, TxInput, TxOutput, Wallet


def create_app(blockchain: Blockchain) -> Flask:
    app = Flask(__name__)

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/status")
    def status():
        with blockchain.lock:
            utxos = blockchain.unspent_outputs()
            supply = sum(u["amount"] for u in utxos.values())
            height = len(blockchain.chain)
            return jsonify({
                "name": "Copper",
                "symbol": "COP",
                "height": height,
                "difficulty": blockchain.difficulty,
                "mempool": len(blockchain.mempool),
                "reward": blockchain.block_reward(height),
                "supply": supply,
                "valid": blockchain.validate_chain(blockchain.chain),
            })

    @app.get("/chain")
    def chain():
        with blockchain.lock:
            return jsonify({"length": len(blockchain.chain), "chain": blockchain.to_list()})

    @app.get("/chain/export")
    def export_chain():
        with blockchain.lock:
            payload = json.dumps(blockchain.to_list(), indent=2)
        return Response(
            payload,
            mimetype="application/json",
            headers={"Content-Disposition": 'attachment; filename="chain.json"'},
        )

    @app.get("/balance/<address>")
    def balance(address):
        return jsonify({"address": address, "balance": blockchain.balance(address)})

    @app.get("/utxos")
    def all_utxos():
        with blockchain.lock:
            return jsonify(list(blockchain.unspent_outputs().values()))

    @app.get("/utxos/<address>")
    def address_utxos(address):
        with blockchain.lock:
            utxos = [
                u for u in blockchain.unspent_outputs().values()
                if u["address"] == address
            ]
        return jsonify({"address": address, "utxos": utxos})

    @app.get("/mempool")
    def mempool():
        with blockchain.lock:
            return jsonify([tx.to_dict() for tx in blockchain.mempool.values()])

    @app.post("/wallet")
    def new_wallet():
        wallet = Wallet()
        return jsonify({
            "address": wallet.address,
            "private_key": wallet.export_private_key(),
        })

    @app.post("/wallet/import")
    def import_wallet():
        body = request.get_json(silent=True) or {}
        private_key = str(body.get("private_key", "")).strip()
        try:
            wallet = Wallet.from_private_key_hex(private_key)
        except (ValueError, TypeError):
            return jsonify({"error": "Invalid Ed25519 private key hex (expected 64 hex chars)"}), 400
        return jsonify({
            "address": wallet.address,
            "private_key": wallet.export_private_key(),
        })

    @app.post("/verify")
    def verify_chain():
        with blockchain.lock:
            valid = blockchain.validate_chain(blockchain.chain)
            height = len(blockchain.chain)
        return jsonify({"valid": valid, "height": height})

    @app.post("/difficulty")
    def set_difficulty():
        body = request.get_json(silent=True) or {}
        try:
            difficulty = int(body.get("difficulty"))
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid difficulty"}), 400
        if difficulty < 1 or difficulty > 4:
            return jsonify({"error": "Difficulty must be between 1 and 4"}), 400
        with blockchain.lock:
            blockchain.difficulty = difficulty
        return jsonify({"difficulty": blockchain.difficulty})

    @app.post("/transactions")
    def send_transaction():
        body = request.get_json(force=True)
        try:
            wallet = Wallet.from_private_key_hex(body["private_key"].strip())
            recipient = str(body["recipient"]).strip()
            amount = int(body["amount"])
        except (KeyError, ValueError, AttributeError):
            return jsonify({"error": "Invalid request"}), 400
        if amount <= 0:
            return jsonify({"error": "Amount must be positive"}), 400
        if recipient == wallet.address:
            return jsonify({"error": "Cannot send to self"}), 400

        amount_units = amount
        with blockchain.lock:
            pending_spent = {
                (inp.txid, inp.index)
                for pending in blockchain.mempool.values()
                for inp in pending.inputs
            }
            utxos = [
                utxo for utxo in blockchain.unspent_outputs().values()
                if utxo["address"] == wallet.address
                and (utxo["txid"], utxo["index"]) not in pending_spent
            ]
        selected = []
        total = 0
        for utxo in utxos:
            selected.append(utxo)
            total += utxo["amount"]
            if total >= amount_units:
                break
        if total < amount_units:
            return jsonify({"error": "Insufficient unspent funds (or locked in mempool)"}), 400

        inputs = [
            TxInput(txid=utxo["txid"], index=utxo["index"])
            for utxo in selected
        ]
        outputs = [TxOutput(address=recipient, amount=amount_units)]
        if total > amount_units:
            outputs.append(
                TxOutput(address=wallet.address, amount=total - amount_units)
            )
        tx = Transaction(inputs=inputs, outputs=outputs, timestamp=time.time())
        tx.sign(wallet.private_key, sha_public_key(wallet))
        accepted, message = blockchain.add_transaction(tx)
        if not accepted:
            return jsonify({"error": message}), 400
        broadcast_transaction(tx)
        return jsonify({"txid": tx.txid(), "message": message})

    @app.post("/mine")
    def mine():
        body = request.get_json(silent=True) or {}
        address = body.get("address")
        if not address:
            return jsonify({"error": "address is required"}), 400
        block = blockchain.mine_block(address)
        broadcast_block(block)
        return jsonify(block.to_dict())

    @app.post("/peers")
    def add_peer():
        body = request.get_json(force=True)
        peer = body.get("url", "").rstrip("/")
        if not peer:
            return jsonify({"error": "url is required"}), 400
        blockchain.peer_urls.add(peer)
        return jsonify({"peers": sorted(blockchain.peer_urls)})

    @app.get("/peers")
    def peers():
        return jsonify(sorted(blockchain.peer_urls))

    @app.post("/receive/transaction")
    def receive_transaction():
        tx = Transaction.from_dict(request.get_json(force=True))
        accepted, message = blockchain.add_transaction(tx)
        return jsonify({"accepted": accepted, "message": message}), 200 if accepted else 400

    @app.post("/receive/block")
    def receive_block():
        value = request.get_json(force=True)
        block = __import__("blockchain").Block.from_dict(value)
        candidate = [*blockchain.chain, block]
        accepted = blockchain.replace_chain(candidate)
        return jsonify({"accepted": accepted})

    def sha_public_key(wallet: Wallet) -> str:
        from blockchain import public_key_bytes
        return public_key_bytes(wallet.public_key)

    def broadcast_transaction(tx):
        payload = __import__("json").dumps(tx.to_dict()).encode()
        broadcast("/receive/transaction", payload)

    def broadcast_block(block):
        payload = __import__("json").dumps(block.to_dict()).encode()
        broadcast("/receive/block", payload)

    def broadcast(path, payload):
        for peer in list(blockchain.peer_urls):
            try:
                request = urllib.request.Request(
                    peer + path,
                    data=payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                urllib.request.urlopen(request, timeout=2).read()
            except (urllib.error.URLError, TimeoutError):
                pass

    return app


def sync_loop(blockchain: Blockchain):
    while True:
        time.sleep(10)
        for peer in list(blockchain.peer_urls):
            try:
                with urllib.request.urlopen(peer + "/chain", timeout=3) as response:
                    data = __import__("json").loads(response.read())
                candidate = [
                    __import__("blockchain").Block.from_dict(value)
                    for value in data["chain"]
                ]
                blockchain.replace_chain(candidate)
            except (urllib.error.URLError, TimeoutError, ValueError, KeyError):
                pass


def main():
    parser = argparse.ArgumentParser(description="Copper cryptocurrency node")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--difficulty", type=int, default=3)
    parser.add_argument("--data", default="chain.json")
    parser.add_argument("--peer", action="append", default=[], help="Peer node URL")
    args = parser.parse_args()

    blockchain = Blockchain(difficulty=args.difficulty, data_file=args.data)
    blockchain.peer_urls.update(url.rstrip("/") for url in args.peer)
    threading.Thread(target=sync_loop, args=(blockchain,), daemon=True).start()
    create_app(blockchain).run(host=args.host, port=args.port, debug=False)


if __name__ == "__main__":
    main()
