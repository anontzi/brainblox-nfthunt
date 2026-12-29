/-
  A model of the Card Hunt escrow rules in `program/src/lib.rs`, with proofs.

  This proves things about the MODEL below, which was written by hand from the Rust code.
  It does not prove the compiled program, the token programs or Metaplex Core.
-/

namespace Hunt

abbrev Addr := Nat

/-- Fixed at `init`, except `minHold`. -/
structure Config where
  admin : Addr
  claimAuthority : Addr
  gateMint : Addr
  minHold : Nat
  endsAt : Int

structure State where
  config : Config
  /-- Current owner of each card. -/
  owner : Addr → Addr

/-- A gate token account handed to `claim`. -/
structure Gate where
  address : Addr
  mint : Addr
  owner : Addr
  amount : Nat

/-- What the chain tells the program during one instruction. -/
structure Env where
  now : Int
  signed : Addr → Bool
  /-- On the ed25519 curve, system owned, not executable. -/
  isWallet : Addr → Bool

def held (gs : List Gate) : Nat := (gs.map Gate.amount).sum

def gatesOk (c : Config) (winner : Addr) (gs : List Gate) : Prop :=
  (gs.map Gate.address).Nodup ∧ ∀ g ∈ gs, g.mint = c.gateMint ∧ g.owner = winner

instance (c : Config) (w : Addr) (gs : List Gate) : Decidable (gatesOk c w gs) := by
  unfold gatesOk; infer_instance

def move (f : Addr → Addr) (card to_ : Addr) : Addr → Addr :=
  fun x => if x = card then to_ else f x

inductive Instr where
  | setMinHold (signer : Addr) (min : Nat)
  | claim (signer winner card : Addr) (gates : List Gate)
  | withdraw (signer card : Addr)

/-- One instruction. `vault` is the config address that owns the cards. `none` means it failed. -/
def step (vault : Addr) (e : Env) (s : State) : Instr → Option State
  | .setMinHold a m =>
      if e.signed a = true ∧ a = s.config.admin then
        some { s with config := { s.config with minHold := m } }
      else none
  | .claim a w card gs =>
      if e.signed a = true ∧ a = s.config.claimAuthority ∧ e.isWallet w = true ∧
          gs ≠ [] ∧ gatesOk s.config w gs ∧ s.config.minHold ≤ held gs ∧ s.owner card = vault ∧ e.now < s.config.endsAt then
        some { s with owner := move s.owner card w }
      else none
  | .withdraw a card =>
      if e.signed a = true ∧ a = s.config.admin ∧ s.config.endsAt ≤ e.now ∧ s.owner card = vault then
        some { s with owner := move s.owner card a }
      else none

variable {vault : Addr} {e : Env} {s t : State}

/-- A successful claim happened before the end, was signed by the hunt server, went to a wallet that holds at least the
    minimum in its own distinct accounts of the gate token, and moved a card the vault owned. -/
theorem claim_requires {a w card : Addr} {gs : List Gate}
    (h : step vault e s (.claim a w card gs) = some t) :
    e.signed s.config.claimAuthority = true ∧ e.isWallet w = true ∧
    gatesOk s.config w gs ∧ s.config.minHold ≤ held gs ∧ s.owner card = vault ∧
    e.now < s.config.endsAt := by
  simp only [step] at h
  split at h
  · rename_i c
    obtain ⟨h1, h2, h3, _, h5, h6, h7, h8⟩ := c
    exact ⟨h2 ▸ h1, h3, h5, h6, h7, h8⟩
  · cases h

/-- A claim gives that card to the winner and leaves every other card where it was. -/
theorem claim_moves_one_card {a w card : Addr} {gs : List Gate}
    (h : step vault e s (.claim a w card gs) = some t) :
    t.owner card = w ∧ ∀ x, x ≠ card → t.owner x = s.owner x := by
  simp only [step] at h
  split at h
  · cases h
    refine ⟨by simp [move], fun x hx => by simp [move, hx]⟩
  · cases h

/-- A claimed card cannot be claimed again. -/
theorem no_double_claim {a w card : Addr} {gs : List Gate}
    (hv : e.isWallet vault = false)
    (h : step vault e s (.claim a w card gs) = some t)
    (e' : Env) (a' w' : Addr) (gs' : List Gate) :
    step vault e' t (.claim a' w' card gs') = none := by
  have hw := (claim_requires h).2.1
  have ht := (claim_moves_one_card h).1
  have ne : t.owner card ≠ vault := by
    rw [ht]; intro c; rw [c, hv] at hw; cases hw
  simp [step, ne]

/-- A withdraw needs the admin's signature, only works after the end, and only pays the admin. -/
theorem withdraw_requires {a card : Addr} (h : step vault e s (.withdraw a card) = some t) :
    e.signed s.config.admin = true ∧ s.config.endsAt ≤ e.now ∧ t.owner card = s.config.admin := by
  simp only [step] at h
  split at h
  · rename_i c
    obtain ⟨h1, h2, h3, _⟩ := c
    cases h
    exact ⟨h2 ▸ h1, h3, by simp [move, h2]⟩
  · cases h

/-- The main rule: whatever instruction runs, a card only leaves the vault through a claim signed
    by the hunt server, before the end, to a wallet holding the minimum, or an admin withdraw after
    the end. -/
theorem card_leaves_vault_only {i : Instr} {card : Addr}
    (h : step vault e s i = some t) (before : s.owner card = vault) (after : t.owner card ≠ vault) :
    (∃ a w gs, i = .claim a w card gs ∧ e.signed s.config.claimAuthority = true ∧
        e.isWallet w = true ∧ gatesOk s.config w gs ∧ s.config.minHold ≤ held gs ∧
        e.now < s.config.endsAt) ∨
    (∃ a, i = .withdraw a card ∧ e.signed s.config.admin = true ∧ s.config.endsAt ≤ e.now) := by
  cases i with
  | setMinHold a m =>
    simp only [step] at h
    split at h
    · cases h; exact absurd before after
    · cases h
  | claim a w c gs =>
    by_cases hc : card = c
    · subst hc
      have r := claim_requires h
      exact .inl ⟨a, w, gs, rfl, r.1, r.2.1, r.2.2.1, r.2.2.2.1, r.2.2.2.2.2⟩
    · exact absurd ((claim_moves_one_card h).2 card hc ▸ before) after
  | withdraw a c =>
    by_cases hc : card = c
    · subst hc
      have r := withdraw_requires h
      exact .inr ⟨a, rfl, r.1, r.2.1⟩
    · simp only [step] at h
      split at h
      · cases h; simp [move, hc] at after; exact absurd before after
      · cases h

/-- From the end time on, nothing can be claimed. -/
theorem no_claim_after_end {a w card : Addr} {gs : List Gate} (over : s.config.endsAt ≤ e.now) :
    step vault e s (.claim a w card gs) = none := by
  have : ¬ e.now < s.config.endsAt := by omega
  simp [step, this]

/-- Before the end, the admin cannot take a card back. -/
theorem no_withdraw_before_end {a card : Addr} (early : e.now < s.config.endsAt) :
    step vault e s (.withdraw a card) = none := by
  have : ¬ s.config.endsAt ≤ e.now := by omega
  simp [step, this]

/-- No instruction changes the admin, the hunt server, the gate token or the end time. -/
theorem config_fixed {i : Instr} (h : step vault e s i = some t) :
    t.config.admin = s.config.admin ∧ t.config.claimAuthority = s.config.claimAuthority ∧
    t.config.gateMint = s.config.gateMint ∧ t.config.endsAt = s.config.endsAt := by
  cases i <;> simp only [step] at h <;> split at h <;> cases h <;> exact ⟨rfl, rfl, rfl, rfl⟩

/-- Only the admin's signature can change the minimum holding. -/
theorem min_hold_admin_only {i : Instr} (h : step vault e s i = some t)
    (changed : t.config.minHold ≠ s.config.minHold) : e.signed s.config.admin = true := by
  cases i with
  | setMinHold a m =>
    simp only [step] at h
    split at h
    · rename_i c; exact c.2 ▸ c.1
    · cases h
  | claim a w c gs =>
    simp only [step] at h
    split at h
    · cases h; exact absurd rfl changed
    · cases h
  | withdraw a c =>
    simp only [step] at h
    split at h
    · cases h; exact absurd rfl changed
    · cases h

end Hunt

#print axioms Hunt.card_leaves_vault_only
#print axioms Hunt.no_double_claim
#print axioms Hunt.no_claim_after_end
