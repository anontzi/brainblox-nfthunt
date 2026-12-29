# brainblox-nfthunt

Solana escrow program for the Brainblox Card Hunt. Card NFTs sit in the contract and go to winners holding $BBLX.

**Status: work in progress. Not audited. Not deployed. Do not put valuable cards in it yet.**

## How a claim works

1. The admin creates a hunt and deposits the cards into token accounts owned by the hunt's program address.
2. A player finds a card in the game and pastes a wallet address. No wallet connect, no signature from the player.
3. The hunt server confirms the find and sends the `claim` transaction, paying the fee.
4. The program checks that the address is a wallet (not a pool or program address) and holds at least the minimum of the gate token, then moves the card to it. Otherwise the transaction fails and the card stays in the contract.

## Instructions

| Tag | Instruction | Who can call it |
|-----|-------------|-----------------|
| 0 | create a hunt: claim authority, gate mint, minimum holding, end time | the admin, for their own hunt |
| 1 | change the minimum holding | admin |
| 2 | claim a card to a wallet | claim authority (the hunt server) |
| 3 | withdraw an unclaimed card, after the end time only | admin |

## What you have to trust

- **The hunt server** decides who found a card. It can send a card to any wallet that meets the minimum, including its own.
- **The admin** can raise or lower the minimum at any time, and takes back unclaimed cards after the end time.
- **The upgrade authority** of a deployment can replace the program, unless it has been removed.
- A pasted address is not proof of ownership. Someone can send a card to another holder's wallet, though not to themselves.
- The holding is checked at the moment of the claim. The same tokens can be moved and used again from another wallet.

## Supported cards

Plain SPL Token or Token-2022 NFTs (supply 1, 0 decimals). Compressed NFTs, programmable NFTs, Metaplex Core assets and Token-2022 mints with transfer hooks are **not** supported.

## Build and test

Needs the Solana CLI tools and `cargo-build-sbf`.

```
cd program && cargo-build-sbf && cd ..
npm install
npm test
```

The test starts a local validator and uses throwaway keys and test tokens.

## Not in this repository

The hunt server, card positions and any private keys.
