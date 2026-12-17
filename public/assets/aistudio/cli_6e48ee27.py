import argparse

from blockchain import Blockchain, public_key_bytes, sha256, Transaction, TxInput, TxOutput, Wallet


def main():
    parser = argparse.ArgumentParser(description="Copper CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("wallet")

    send = sub.add_parser("send")
    send.add_argument("private_key")
    send.add_argument("recipient")
    send.add_argument("amount", type=int)
    send.add_argument("--data", default="chain.json")

    balance = sub.add_parser("balance")
    balance.add_argument("address")
    balance.add_argument("--data", default="chain.json")

    mine = sub.add_parser("mine")
    mine.add_argument("address")
    mine.add_argument("--data", default="chain.json")
    mine.add_argument("--difficulty", type=int, default=3)

    args = parser.parse_args()

    if args.command == "wallet":
        wallet = Wallet()
        print("Address:", wallet.address)
        print("Private key:", wallet.export_private_key())
        return

    blockchain = Blockchain(
        difficulty=args.difficulty if args.command == "mine" else 3,
        data_file=args.data,
    )

    if args.command == "balance":
        print(blockchain.balance(args.address))
    elif args.command == "mine":
        block = blockchain.mine_block(args.address)
        print("Mined block", block.index)
        print("Hash:", block.hash())
    elif args.command == "send":
        wallet = Wallet.from_private_key_hex(args.private_key)
        utxos = [
            utxo for utxo in blockchain.unspent_outputs().values()
            if utxo["address"] == wallet.address
        ]
        selected, total = [], 0
        for utxo in utxos:
            selected.append(utxo)
            total += utxo["amount"]
            if total >= args.amount:
                break
        if total < args.amount:
            raise SystemExit("Insufficient funds")

        import time
        tx = Transaction(
            inputs=[TxInput(txid=u["txid"], index=u["index"]) for u in selected],
            outputs=[TxOutput(args.recipient, args.amount)],
            timestamp=time.time(),
        )
        if total > args.amount:
            tx.outputs.append(TxOutput(wallet.address, total - args.amount))
        tx.sign(wallet.private_key, public_key_bytes(wallet.public_key))
        accepted, message = blockchain.add_transaction(tx)
        if accepted:
            print(tx.txid())
        else:
            raise SystemExit(message)


if __name__ == "__main__":
    main()
