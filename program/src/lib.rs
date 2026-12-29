//! Brainblox Card Hunt escrow.
//! Card NFTs sit in token accounts owned by the hunt's config PDA. A card leaves only when the hunt
//! server signs a claim and the winner's wallet holds at least `min_hold` of the gate token.
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};
use solana_system_interface::{instruction as system, program as system_program};

const TOKEN: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

const CORE: Pubkey = pubkey!("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
const SEED: &[u8] = b"hunt";
/// admin 32 | claim_authority 32 | gate_mint 32 | min_hold 8 | ends_at 8 | bump 1
const CONFIG_LEN: usize = 113;

#[derive(Clone, Copy)]
pub enum Error {
    NotAdmin = 0,
    NotClaimAuthority = 1,
    NotAWallet = 2,
    HoldTooLow = 3,
    BadTokenAccount = 4,
    NotAnNft = 5,
    HuntStillRunning = 6,
    HuntOver = 7,
}
impl From<Error> for ProgramError {
    fn from(e: Error) -> Self {
        ProgramError::Custom(e as u32)
    }
}

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process);

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        0 => init(program_id, accounts, rest),
        1 => set_min_hold(program_id, accounts, rest),
        2 => claim(program_id, accounts),
        3 => withdraw(program_id, accounts),
        4 => claim_core(program_id, accounts),
        5 => withdraw_core(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn bytes32(d: &[u8], at: usize) -> Result<Pubkey, ProgramError> {
    let s = d.get(at..at + 32).ok_or(ProgramError::InvalidInstructionData)?;
    Ok(Pubkey::new_from_array(s.try_into().unwrap()))
}
fn u64_at(d: &[u8], at: usize) -> Result<u64, ProgramError> {
    let s = d.get(at..at + 8).ok_or(ProgramError::InvalidInstructionData)?;
    Ok(u64::from_le_bytes(s.try_into().unwrap()))
}

struct Config {
    admin: Pubkey,
    claim_authority: Pubkey,
    gate_mint: Pubkey,
    min_hold: u64,
    ends_at: i64,
    bump: u8,
}

fn load(program_id: &Pubkey, account: &AccountInfo) -> Result<Config, ProgramError> {
    if account.owner != program_id {
        return Err(ProgramError::IllegalOwner);
    }
    let d = account.try_borrow_data()?;
    if d.len() != CONFIG_LEN {
        return Err(ProgramError::UninitializedAccount);
    }
    Ok(Config {
        admin: bytes32(&d, 0)?,
        claim_authority: bytes32(&d, 32)?,
        gate_mint: bytes32(&d, 64)?,
        min_hold: u64_at(&d, 96)?,
        ends_at: u64_at(&d, 104)? as i64,
        bump: d[112],
    })
}

/// data: claim_authority 32 | gate_mint 32 | min_hold u64 | ends_at i64
/// accounts: admin (signer, writable), config (writable), system program
fn init(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let admin = next_account_info(it)?;
    let config = next_account_info(it)?;
    let system_info = next_account_info(it)?;
    if !admin.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let (address, bump) = Pubkey::find_program_address(&[SEED, admin.key.as_ref()], program_id);
    if config.key != &address || system_info.key != &system_program::ID {
        return Err(ProgramError::InvalidSeeds);
    }
    if config.owner == program_id {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    if data.len() != 80 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let seeds: &[&[u8]] = &[SEED, admin.key.as_ref(), &[bump]];
    // Works even if someone sent lamports to the address first.
    let need = Rent::get()?.minimum_balance(CONFIG_LEN).saturating_sub(config.lamports());
    if need > 0 {
        invoke(&system::transfer(admin.key, config.key, need), &[admin.clone(), config.clone(), system_info.clone()])?;
    }
    invoke_signed(&system::allocate(config.key, CONFIG_LEN as u64), &[config.clone(), system_info.clone()], &[seeds])?;
    invoke_signed(&system::assign(config.key, program_id), &[config.clone(), system_info.clone()], &[seeds])?;
    let mut d = config.try_borrow_mut_data()?;
    d[0..32].copy_from_slice(admin.key.as_ref());
    d[32..112].copy_from_slice(data);
    d[112] = bump;
    Ok(())
}

/// data: min_hold u64. accounts: admin (signer), config (writable)
fn set_min_hold(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter();
    let admin = next_account_info(it)?;
    let config = next_account_info(it)?;
    let c = load(program_id, config)?;
    if !admin.is_signer || admin.key != &c.admin {
        return Err(Error::NotAdmin.into());
    }
    let min = u64_at(data, 0)?;
    config.try_borrow_mut_data()?[96..104].copy_from_slice(&min.to_le_bytes());
    msg!("min hold is now {}", min);
    Ok(())
}

fn is_token_program(key: &Pubkey) -> bool {
    key == &TOKEN || key == &TOKEN_2022
}

/// (mint, owner, amount) of an initialized token account.
fn token_account(a: &AccountInfo) -> Result<(Pubkey, Pubkey, u64), ProgramError> {
    if !is_token_program(a.owner) {
        return Err(Error::BadTokenAccount.into());
    }
    let d = a.try_borrow_data()?;
    let is_account = d.len() == 165 || (d.len() > 165 && d[165] == 2);
    if !is_account || d[108] == 0 {
        return Err(Error::BadTokenAccount.into());
    }
    Ok((bytes32(&d, 0)?, bytes32(&d, 32)?, u64_at(&d, 64)?))
}

/// Moves the one NFT out of the vault into `to`'s associated token account (created if missing).
#[allow(clippy::too_many_arguments)]
fn release<'a>(
    c: &Config,
    config: &AccountInfo<'a>,
    payer: &AccountInfo<'a>,
    mint: &AccountInfo<'a>,
    vault: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    to_account: &AccountInfo<'a>,
    token_program: &AccountInfo<'a>,
    ata_program: &AccountInfo<'a>,
    system_info: &AccountInfo<'a>,
) -> ProgramResult {
    if !is_token_program(token_program.key) || mint.owner != token_program.key || ata_program.key != &ATA_PROGRAM {
        return Err(ProgramError::IncorrectProgramId);
    }
    {
        let m = mint.try_borrow_data()?;
        // supply at 36..44, decimals at 44: a card is one token with no decimals
        if m.len() < 82 || u64_at(&m, 36)? != 1 || m[44] != 0 {
            return Err(Error::NotAnNft.into());
        }
    }
    let (vault_mint, vault_owner, amount) = token_account(vault)?;
    if vault_mint != *mint.key || vault_owner != *config.key || amount != 1 {
        return Err(Error::BadTokenAccount.into());
    }
    invoke(
        &Instruction {
            program_id: ATA_PROGRAM,
            accounts: vec![
                AccountMeta::new(*payer.key, true),
                AccountMeta::new(*to_account.key, false),
                AccountMeta::new_readonly(*to.key, false),
                AccountMeta::new_readonly(*mint.key, false),
                AccountMeta::new_readonly(system_program::ID, false),
                AccountMeta::new_readonly(*token_program.key, false),
            ],
            data: vec![1], // CreateIdempotent
        },
        &[payer.clone(), to_account.clone(), to.clone(), mint.clone(), system_info.clone(), token_program.clone()],
    )?;
    let mut data = vec![12u8]; // TransferChecked
    data.extend_from_slice(&1u64.to_le_bytes());
    data.push(0);
    invoke_signed(
        &Instruction {
            program_id: *token_program.key,
            accounts: vec![
                AccountMeta::new(*vault.key, false),
                AccountMeta::new_readonly(*mint.key, false),
                AccountMeta::new(*to_account.key, false),
                AccountMeta::new_readonly(*config.key, true),
            ],
            data,
        },
        &[vault.clone(), mint.clone(), to_account.clone(), config.clone()],
        &[&[SEED, c.admin.as_ref(), &[c.bump]]],
    )
}

/// The claim is signed by the hunt server before the end time, and the winner is a wallet holding enough of the gate token.
fn check_claim(program_id: &Pubkey, authority: &AccountInfo, config: &AccountInfo, winner: &AccountInfo, gates: &[AccountInfo]) -> Result<Config, ProgramError> {
    let c = load(program_id, config)?;
    if !authority.is_signer || authority.key != &c.claim_authority {
        return Err(Error::NotClaimAuthority.into());
    }
    if Clock::get()?.unix_timestamp >= c.ends_at {
        return Err(Error::HuntOver.into());
    }
    // A person's wallet is a point on the ed25519 curve. Pool and program addresses are not.
    let on_curve = solana_curve25519::edwards::validate_edwards(&solana_curve25519::edwards::PodEdwardsPoint(winner.key.to_bytes()));
    if !on_curve || winner.owner != &system_program::ID || winner.executable {
        return Err(Error::NotAWallet.into());
    }
    let mut held: u64 = 0;
    for (i, a) in gates.iter().enumerate() {
        if gates[..i].iter().any(|b| b.key == a.key) {
            return Err(Error::BadTokenAccount.into());
        }
        let (gate_mint, owner, amount) = token_account(a)?;
        if gate_mint != c.gate_mint || owner != *winner.key {
            return Err(Error::BadTokenAccount.into());
        }
        held = held.saturating_add(amount);
    }
    if held < c.min_hold {
        return Err(Error::HoldTooLow.into());
    }
    Ok(c)
}

/// The admin may take a card back only after the hunt has ended.
fn check_withdraw(program_id: &Pubkey, admin: &AccountInfo, config: &AccountInfo) -> Result<Config, ProgramError> {
    let c = load(program_id, config)?;
    if !admin.is_signer || admin.key != &c.admin {
        return Err(Error::NotAdmin.into());
    }
    if Clock::get()?.unix_timestamp < c.ends_at {
        return Err(Error::HuntStillRunning.into());
    }
    Ok(c)
}

/// accounts: claim authority (signer, writable, pays), config, winner wallet, nft mint, vault token account,
/// winner nft account, token program, ATA program, system program, then 1+ gate token accounts of the winner
fn claim(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    if accounts.len() < 10 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (fixed, gates) = accounts.split_at(9);
    let [authority, config, winner, mint, vault, winner_account, token_program, ata_program, system_info] = fixed else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let c = check_claim(program_id, authority, config, winner, gates)?;
    release(&c, config, authority, mint, vault, winner, winner_account, token_program, ata_program, system_info)?;
    msg!("card {} claimed by {}", mint.key, winner.key);
    Ok(())
}

/// Unclaimed cards go back to the admin, only after the hunt has ended.
/// accounts: admin (signer, writable), config, nft mint, vault token account, admin nft account,
/// token program, ATA program, system program
fn withdraw(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [admin, config, mint, vault, admin_account, token_program, ata_program, system_info] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let c = check_withdraw(program_id, admin, config)?;
    release(&c, config, admin, mint, vault, admin, admin_account, token_program, ata_program, system_info)
}

/// Moves a Metaplex Core asset owned by the config address to `to`. Core itself enforces the asset's and
/// collection's plugins, and rejects a wrong collection account.
#[allow(clippy::too_many_arguments)]
fn release_core<'a>(
    c: &Config,
    config: &AccountInfo<'a>,
    payer: &AccountInfo<'a>,
    asset: &AccountInfo<'a>,
    collection: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    core_program: &AccountInfo<'a>,
    system_info: &AccountInfo<'a>,
) -> ProgramResult {
    if core_program.key != &CORE || asset.owner != &CORE || system_info.key != &system_program::ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    {
        let d = asset.try_borrow_data()?;
        // key byte 1 = AssetV1, then the owner
        if d.first() != Some(&1) || bytes32(&d, 1)? != *config.key {
            return Err(Error::BadTokenAccount.into());
        }
    }
    // Core uses its own program id to mean "no account" for the optional collection and log wrapper.
    let collection_meta = AccountMeta::new_readonly(*collection.key, false);
    invoke_signed(
        &Instruction {
            program_id: CORE,
            accounts: vec![
                AccountMeta::new(*asset.key, false),
                collection_meta,
                AccountMeta::new(*payer.key, true),
                AccountMeta::new_readonly(*config.key, true),
                AccountMeta::new_readonly(*to.key, false),
                AccountMeta::new_readonly(system_program::ID, false),
                AccountMeta::new_readonly(CORE, false),
            ],
            data: vec![14, 0], // TransferV1, no compression proof
        },
        &[asset.clone(), collection.clone(), payer.clone(), config.clone(), to.clone(), system_info.clone(), core_program.clone()],
        &[&[SEED, c.admin.as_ref(), &[c.bump]]],
    )
}

/// accounts: claim authority (signer, writable, pays), config, winner wallet, asset, collection (or the Core
/// program id), Core program, system program, then 1+ gate token accounts of the winner
fn claim_core(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    if accounts.len() < 8 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (fixed, gates) = accounts.split_at(7);
    let [authority, config, winner, asset, collection, core_program, system_info] = fixed else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let c = check_claim(program_id, authority, config, winner, gates)?;
    release_core(&c, config, authority, asset, collection, winner, core_program, system_info)?;
    msg!("card {} claimed by {}", asset.key, winner.key);
    Ok(())
}

/// accounts: admin (signer, writable), config, asset, collection (or the Core program id), Core program, system program
fn withdraw_core(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [admin, config, asset, collection, core_program, system_info] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let c = check_withdraw(program_id, admin, config)?;
    release_core(&c, config, admin, asset, collection, admin, core_program, system_info)
}
