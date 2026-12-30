# Changelog

## 31 December 2026

- The first hunt is live until 2 January 2027, 13:26 UTC, and the README says so.

## 30 December 2026

- Fixed: card pictures can be drawn by the game on brainblox.world, not only by the game this server serves.
- Card hunt: the game on brainblox.world talks to the hunt server at hunt.brainblox.world, so keys and saved items stay on one site.
- Docs: the README says why the hunt has a server and what you trust it with.
- Card hunt: an optional Cloudflare Turnstile check, asked before letters show and every 10 minutes after.
- Added: a Dockerfile to host the hunt server with the game.
- Fixed: the hunt server now serves the Spark model file (.gguf), which the game needs for chat.
- Letter hunt: the X letters appear one by one at random times, none in the first 12 hours of a 3 day hunt.
- Letter hunt: letters a player picked up are kept until the hunt ends, instead of going back to the map after 2 days.
- Players in the Card Hunt see each other: the characters of the nearest players, up to 20 within 60 blocks. Nothing else about them is sent.
- The hunt server can run behind a hosting proxy (`HOST`, `PUBLIC_HOST`, `IP_HEADER`), so the two-games limit counts each player's own address.
- A hosted hunt server needs only the server key: the program and admin addresses can be given as `PROGRAM` and `ADMIN`.

## 29 December 2026

- A letter is now sent to the game from 5 blocks away instead of 25.
- Letter hunt: at most 3 cards per wallet in 24 hours; a wallet without enough $BBLX cannot play.
- First version of the escrow program: create a hunt, change the minimum holding, claim, withdraw after the end.
- Local validator test with 14 checks. Not audited, not deployed.
- Added Metaplex Core cards: claim and withdraw, with or without a collection. The test now has 22 checks, 8 of them for Core cards.
- Added the hunt server and admin tool for Metaplex Core cards.
- Added a Lean model of the escrow rules with proofs (`lean/Hunt.lean`).
- Claims are now refused once the end time is reached. The test has 24 checks, 9 of them for Core cards.
- Deployed on Solana mainnet as a verified build of commit `cabdf87`, with explorer metadata.
- Hunt server: no distance, direction or warmer/colder hints, no cards or claims while flying, and card pictures taken from the NFT metadata.
- Hunt server: slower map sweeping by scripts. Cards are sent from 25 blocks instead of 70, walking has its own speed limit, there is a 5 second wait after flying and at most 2 players per connection.
- Added the hunt client (`game/hunt.js`).
- The hunt client now matches the one in the game repository. The hunt is not open yet.
- Letter hunt: every card has its own letters B R A I N B L O X spread over the world, the X last. Collect them all to win the card. Unfinished sets go back after 2 days. One card per wallet. The program is unchanged.
- Added a "My NFT box" panel and a test of the letter rules (`test/letters.test.mjs`).
