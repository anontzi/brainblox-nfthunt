# brainblox-nfthunt

Solana escrow program for the Brainblox Card Hunt. Card NFTs sit in the contract and go to winners holding $BBLX.

**Status: deployed on Solana mainnet at [`543WhWFNKY1GQunwPjfXa6g6VrZCPb1WzSbczoACVJ5E`](https://explorer.solana.com/address/543WhWFNKY1GQunwPjfXa6g6VrZCPb1WzSbczoACVJ5E), verified build from commit `cabdf87`. The first Card Hunt is live until 2 January 2027, 13:26 UTC: 20 cards, hold 1.5M $BBLX, play at [brainblox.world/play](https://brainblox.world/play.html). Not audited, and still upgradeable.**

## Why the hunt has a server

The game and its AI run on your device. The Card Hunt is the one part with a referee: a server keeps the letter positions private, because a browser or a public chain would show everyone where they are. It decides who found a card and signs the claim. The Solana program still checks the end time and the minimum holding before the card moves.

That means you are trusting the server for who wins. It is not serverless.

## Mainnet addresses

| What | Address |
|------|---------|
| Program | [`543WhWFNKY1GQunwPjfXa6g6VrZCPb1WzSbczoACVJ5E`](https://explorer.solana.com/address/543WhWFNKY1GQunwPjfXa6g6VrZCPb1WzSbczoACVJ5E) |
| Upgrade authority | `Fd9ddvyFNMsT9VeLtwLUaaqt3L1wiP5WM92Rash8ndYd` |

Verification status: [verify.osec.io](https://verify.osec.io/status/543WhWFNKY1GQunwPjfXa6g6VrZCPb1WzSbczoACVJ5E). The on-chain program has hash `50849443f267c8dd2480b3b27fb4ede30eb1a5cb6573ef3cd31b8d156c880fce`, built from commit `cabdf87`.

## How a claim works

1. The admin creates a hunt and deposits the cards to the hunt's program address (a token account for SPL cards, an ordinary transfer for Metaplex Core cards).
2. A player pastes a wallet address, then collects the letters B R A I N B L O X of one card in the game. No wallet connect, no signature from the player.
3. Picking up the last letter wins the card: the hunt server sends the `claim` transaction, paying the fee.
4. The program checks that the hunt has not ended, that the address is a wallet (not a pool or program address) and holds at least the minimum of the gate token, then moves the card to it. Otherwise the transaction fails and the card stays in the contract.

## Instructions

| Tag | Instruction | Who can call it |
|-----|-------------|-----------------|
| 0 | create a hunt: claim authority, gate mint, minimum holding, end time | the admin, for their own hunt |
| 1 | change the minimum holding | admin |
| 2 | claim a card to a wallet, before the end time only | claim authority (the hunt server) |
| 3 | withdraw an unclaimed card, after the end time only | admin |
| 4 | claim a Metaplex Core card to a wallet, before the end time only | claim authority |
| 5 | withdraw an unclaimed Core card, after the end time only | admin |

## What you have to trust

- **The hunt server** decides who found a card. It can send a card to any wallet that meets the minimum, including its own.
- **The admin** can raise or lower the minimum at any time, and takes back unclaimed cards after the end time.
- **The upgrade authority** of a deployment can replace the program, unless it has been removed.
- A pasted address is not proof of ownership. Someone can send a card to another holder's wallet, though not to themselves.
- The holding is checked at the moment of the claim. The same tokens can be moved and used again from another wallet.

## Supported cards

- Plain SPL Token or Token-2022 NFTs (supply 1, 0 decimals).
- Metaplex Core assets, with or without a collection.

Compressed NFTs, programmable NFTs and Token-2022 mints with transfer hooks are **not** supported.

A Core collection or asset can carry rules that restrict or override transfers (royalty allow and deny lists, freeze or transfer delegates). The program cannot bypass them: a rule that blocks the hunt's address would block both claim and withdraw. Check the plugins of a card and its collection before depositing it. The local test covers a collection with royalties and no rule set, not any particular live collection.

## Hunt server

`server/` holds the server that keeps letter positions private, tracks who holds which letter and sends the won card, and `admin.mjs`, the admin tool. Keys and positions are stored in `~/brainblox-hunt` (or `HUNT_DIR`), not in the repository. It uses mpl-core cards only.

```
node server/admin.mjs keys                      # program, admin and server keys
node server/admin.mjs cost <program.so>         # rent for the deploy, and balances
node server/admin.mjs create <min BBLX> <hours>
node server/admin.mjs deposit <card address>    # the card must be in the admin wallet first
GAME_DIR=/path/to/brainblox node server/server.mjs
```

To host it, put it behind a proxy that does HTTPS and set `HOST=0.0.0.0`, `PUBLIC_HOST=<your domain>` and `IP_HEADER=<the header your proxy puts the player's address in, for example x-forwarded-for>`. Without `IP_HEADER` every player behind the proxy counts as one, and only two can play at once. Set `IP_HEADER` only behind a proxy that writes that header itself. `HUNT_DIR` must be on a disk that survives restarts. The hosted `HUNT_DIR` needs only `server.json` and `cards.json`: pass the program and admin addresses as `PROGRAM` and `ADMIN`, and keep `admin.json` and `program.json` off the host.

**Human check.** Make a free Turnstile widget at Cloudflare (dash.cloudflare.com, Turnstile), add the hunt's domain to it, and start the server with `TURNSTILE_SITE_KEY=<site key> TURNSTILE_SECRET=<secret key>`. Players then pass it before letters show, and again every 10 minutes. Without the two keys the check is off. Keep the secret key on the server only.

**Game on another site.** On `brainblox.world` the game calls `https://hunt.brainblox.world/api/`, so players stay on one address and keep the same saved keys and items.

**With Docker.** The `Dockerfile` builds the server and the game into one image. Keep `/data` on a volume that survives restarts: winners and letters are recorded there. Set `PROGRAM`, `ADMIN`, `PUBLIC_HOST`, `IP_HEADER`, `GAME_ORIGIN` (the site the game is on, such as `https://brainblox.world`), and the two secrets `HUNT_SERVER_KEY` and `HUNT_CARDS` (the contents of `server.json` and `cards.json`). The two secrets are written to `/data` on the first start only, so to change the cards later, remove `/data/cards.json` before restarting.

One admin key has one hunt, and its end time cannot be changed. For another hunt, use a new admin key. Restart the server after depositing cards.

`game/hunt.js` is the client that draws the hunt, the same file as `hunt.js` in [anontzi/brainblox](https://github.com/anontzi/brainblox). Point `GAME_DIR` at a clone of that repository.

### Letter rules

| Per card | On the map | One player can hold |
|---|---|---|
| B | 20 | 2 |
| R, A, I, N, L, O | 10 each | 1 each |
| X | 1 | 1 |

- A letter someone holds is off the map until the hunt ends. Letters are never taken back.
- The X is shown only to a player who has the other eight letters of that card.
- The X letters are not on the map at the start. Each card's X appears at its own random time, between 60 and 6 hours before the hunt ends, with uneven waits of about 40 minutes to 5 hours. In a 3 day hunt that means no X in the first 12 hours.
- A wallet can collect letters for at most 3 different cards in 24 hours.
- One card per wallet. The wallet must hold the minimum $BBLX to play; it is checked when you join and on every pickup. Without it the hunt asks you to buy first.
- The wallet is pasted, not signed: letters and cards always go to that address.
- Players see the characters of others nearby (up to 20 within 60 blocks), with no names, wallets or letters.
- There are no hints, and flying players see nothing. Who holds what is kept by the hunt server, not on chain.

The server reads each card's picture from its NFT metadata and the game draws it behind the letter.

A player's position and flying state come from their browser, so a script can fake them and search the map. The server only slows that down: a letter is sent from 5 blocks away, walking is limited to 9 blocks a second, a player who was flying sees letters only after 5 seconds on the ground, and one connection gets 2 players at a time. Someone using many connections can still sweep the map faster. With the human check below, a plain script sees no letters; a paid solving service or a person solving it by hand still gets through.

## Lean model

`lean/Hunt.lean` is a model of the on-chain rules, written by hand from `program/src/lib.rs`, with proofs checked by Lean 4.33.0 (no `sorry`):

- a card only leaves the escrow through a claim signed by the hunt server, before the end, to a wallet holding the minimum, or through an admin withdraw after the end
- nothing can be claimed once the end time is reached
- a claim moves exactly that card, and a claimed card cannot be claimed again
- the admin cannot withdraw before the end
- the admin, hunt server, gate token and end time never change; only the admin can change the minimum

Check it with `cd lean && lean Hunt.lean`.

The proofs cover the model, not the compiled program, the token programs or Metaplex Core. They do not cover `init`, or delegates on a card or its collection that can move it without this program. The admin can still change the minimum at any time.

## Build and test

Needs the Solana CLI tools and `cargo-build-sbf`.

```
cd program && cargo-build-sbf && cd ..
npm install
npm test
```

To include the Metaplex Core checks, set `MPL_CORE_SO` to a copy of the Core program binary, from the [mpl-core releases](https://github.com/metaplex-foundation/mpl-core/releases) or `solana program dump CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d mpl_core.so`.

The test starts a local validator and uses throwaway keys and test tokens.

## Not in this repository

The game itself (only the hunt client is in `game/`), card positions and any private keys.
