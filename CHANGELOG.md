# Changelog

## 29 December 2026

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
