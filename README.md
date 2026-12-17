# Copper (COP)

Copper is a lightweight UTXO proof-of-work cryptocurrency node with Ed25519 signatures, a REST peer sync API, a command-line wallet/miner, and an interactive node explorer web interface.

## Protocol Specifications

- **Ticker**: `COP`
- **Base Units**: `1 COP = 100,000,000 units`
- **Initial Block Reward**: `50 COP` (`5,000,000,000` units)
- **Halving Interval**: `210,000` blocks
- **Cryptography**: Ed25519 raw keypairs (`cryptography`) and SHA-256 addresses & block headers

## Quick Start (Python Node)

```bash
pip install -r requirements.txt
python app.py --host 127.0.0.1 --port 5000 --difficulty 3
```

Open `http://127.0.0.1:5000` to view the Copper node dashboard served from `templates/index.html`.

## CLI Usage

```bash
# Generate a new wallet
python cli.py wallet

# Mine a block to an address
python cli.py mine <address>

# Check address balance (in base units)
python cli.py balance <address>

# Send Copper units
python cli.py send <private_key_hex> <recipient_address> <amount_units>
```

## Web Preview (Vite + React)

```bash
npm install
npm run dev
```
