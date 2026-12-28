import type { CommandHandler, CommandContext } from "./dispatch.js";
import type { ShopTemplate } from "../types/templates.js";
import type { PlayerDatabase } from "../data/database.js";
import { C } from "./colors.js";
import { deductCopper, addCopper, cleanupCurrency, canAfford, formatCurrency } from "./currency.js";
import { atol, properCurrencyName } from "./get.js";
import { givenName } from "../player/names.js";
import { sysopOptions } from "../data/sysopOptions.js";
import { dllLine } from "../originals/text.js";
import type { BankBook } from "@lazarus/protocol/messages";

/**
 * A bankbook's balance as the game reads it: `get_bankbook_data` caps a book it loads at the sysop's
 * MAXIMUM_BANK_BALANCE (0 = no limit; unsigned compares). The DLL caps on the cache load and a cached book was capped
 * already, so capping every read is the same end state (ADR-0015: the cache is host work). SYS-banking/max-balance-option.
 */
export function bookBalance(balance: number): number {
  const max = sysopOptions.MAXBANKBAL;
  return max > 0 && balance > max ? max : balance;
}

const U32 = 0x100000000;

/**
 * The most a book can hold: MAXIMUM_BANK_BALANCE when set, else the largest u32 a deposit can reach (it refuses a sum that
 * carries). A merge of a deleted bank's books (SYS-platform-beta/editor-bank-merge-cap) clamps to it: host work
 * with no vanilla analogue (the DLL never deletes a bank), and a read would show no more (`bookBalance`).
 */
export function bookCap(): number {
  const max = sysopOptions.MAXBANKBAL;
  return max > 0 ? max : U32 - 1;
}

/** `_MARGV[1..]` words of the command line (MARGC = words + 1). */
function words(args: string): string[] {
  return args.split(/\s+/).filter((w) => w.length > 0);
}

/**
 * Shared argument stage of `_CMD_DEPOSIT` / `_CMD_WITHDRAW`: `STRLEN(MARGV[1]) < 10`
 * gates `ATOL(MARGV[1])`, else 0. Returns null for 0 (
 * ); otherwise the 32-bit *unsigned* amount handed to `_DEPOSIT_GOLD`/`_WITHDRAW_GOLD`
 * (a negative `atol` wraps huge and then fails their funds checks silently).
 */
function parseAmount(arg: string): number | null {
  const n = arg.length < 10 ? atol(arg) : 0;
  return n === 0 ? null : (n + U32) % U32;
}

/**
 * `_DISPLAY_BANK_BALANCE`: `PRF(12cb)` colour, then
 *  = copper count (`%lu`), `_PROPER_CURRENCY_NAME(bal,0)`
 * bright-white SGR, whole gold (`bal / 100` via : thousands commas), the remainder as
 * `%02d`, a space, SGR reset, `_PROPER_CURRENCY_NAME(bal,2)`. The name keys on the *copper*
 * balance == 1, not on the whole part (line). `%02d` zero-pads; the
 * oracle's space-padded "0. 1" was an MBBSEmu printf bug (the `0` flag was parsed but ignored), fixed in
 * the patched build — see mmud/docs/oracle-repairs.md.
 */
function bankBalanceText(bank: ShopTemplate, balance: number): string {
  const whole = Math.floor(balance / 100);
  const frac = String(balance - whole * 100).padStart(2, "0");
  const wholeText = whole.toLocaleString("en-US");
  return (
    `${C.white}${dllLine("1160:2717", bank.name, `${bank.id}`)}\n` +
    dllLine("1160:2735", `${balance}`, properCurrencyName(balance, 0), C.bWhite, wholeText, frac, C.reset, properCurrencyName(balance, 2))
  );
}



/** The `bankBook` frame's entry for a printed book: the heading's name and number, the balance line's copper. */
const bookOf = (bank: ShopTemplate, balance: number): BankBook => ({
  bank: bank.name, id: bank.id, copper: balance,
  line: bankBalanceText(bank, balance).split("\n")[1]!.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, ""),
});

function getBank(ctx: CommandContext): ShopTemplate | null {
  // `_CMD_DEPOSIT`/`_CMD_WITHDRAW`: the room must be a shop room (room+0x43c == 1) whose shop is
  // type 7 — room 41 "Bank Vault" names shop 8 but is roomType 0, and vanilla refuses there (n4b-bank-vault).
  const room = ctx.world.getRoom(ctx.player.room);
  if (!room || room.template.roomType !== 1 || room.template.shopNum <= 0) return null;
  const shop = ctx.gameData.shops.get(room.template.shopNum);
  if (!shop || shop.shopType !== 7) return null;
  return shop;
}

export function createBankCommands(playerDb: PlayerDatabase) {
  const depositCommand: CommandHandler = {
    name: "deposit",
    priority: 10,
    execute(ctx) {
      const bank = getBank(ctx);
      if (!bank) {
        ctx.send(`${C.bRed}${dllLine("11e8:2355")}`); // (oracle 1;31;40)
        return;
      }

      const argv = words(ctx.args);
      if (argv.length < 1) {
        ctx.send(`${C.bRed}${dllLine("11e8:22de")}`); // (MARGC < 2)
        return;
      }
      // "doing business ends sneaking and hiding": cmd_deposit, inside a bank once the syntax test (margc >= 2) passes, before the amount
      // test (driven valid-arg-clears.json B-bank-deposit_*: `deposit 10 gold` clears too, a bare `deposit` and a non-bank room do not)
      ctx.player.sneaking = false;
      ctx.player.hidden = false;
      const amount = parseAmount(argv[0]);
      if (amount === null) {
        ctx.send(`${C.bRed}${dllLine("11e8:232b")}`);
        return;
      }

      // `_DEPOSIT_GOLD`: `_CHECK_CURRENCY` failing is SILENT (nothing is said to the actor)
      // the bystander line is sent regardless of outcome.
      // The bystander line's leading colour PRF(0x130) is not in the string dump -> sent uncoloured
      // (no-finding: actor-only diff, bystander SGR unobserved).
      // The bystander `_TELL_ROOM` is the command's first flush: it carries the PRF residue and the actor's line does
      // not (prf-residue census; live golden n4c-bank-godfrey: "You deposit" without it).
      ctx.sendToRoom(dllLine("11e8:230d", givenName(ctx.player)), true);
      if (atol(argv[0]) > 0 && canAfford(ctx.player, amount)) { // a negative (about 2^32 copper) is never affordable, whatever the purse
        const balance = bookBalance(playerDb.getBankBalance(ctx.player.id, bank.id));
        if (balance + amount >= U32) {
          // — the u32 balance add would carry; nothing is deducted.
          ctx.send(`${C.cyanNb}${dllLine("1118:1a3b")}`);
        } else if (deductCopper(ctx.player, amount)) { // credited only when the coins were taken (SYS-banking/wallet-two-totals)
          // `_DEDUCT_CURRENCY` (makes change) prints "You deposit" + the coins taken (' %s %s').
          playerDb.setBankBalance(ctx.player.id, bank.id, balance + amount);
          ctx.send(`${C.cyanNb}You deposit ${formatCurrency(amount)}.`);
        }
        cleanupCurrency(ctx.player);
        ctx.player.dirty = true;
        // SYS-persistence/event-saves: `_DEPOSIT_GOLD` `_SAVE_PLAYER(param_3)` (the actor) after
        // `_CLEANUP_CURRENCY`, inside the `_CHECK_CURRENCY`-ok branch: the overflow refusal saves too.
        playerDb.savePlayerNow(ctx.player); // paired with the bank book written above: on disk together (save-writer-background)
      }
    },
  };

  const withdrawCommand: CommandHandler = {
    name: "withdraw",
    priority: 10,
    execute(ctx) {
      const bank = getBank(ctx);
      if (!bank) {
        ctx.send(`${C.bRed}${dllLine("11e8:23d5")}`); // (oracle 1;31;40)
        return;
      }

      const argv = words(ctx.args);
      if (argv.length !== 1) {
        ctx.send(`${C.bRed}${dllLine("11e8:2383")}`); // (MARGC != 2)
        return;
      }
      // cmd_withdraw: the same clear inside a bank once margc == 2 (`withdraw 10 gold` is the syntax line and keeps both)
      ctx.player.sneaking = false;
      ctx.player.hidden = false;
      const amount = parseAmount(argv[0]);
      if (amount === null) {
        ctx.send(`${C.bRed}${dllLine("11e8:232b")}`);
        return;
      }

      // `_WITHDRAW_GOLD`: balance < amount is SILENT; bystander line regardless.
      // The bystander line is the first flush, as DEPOSIT's (prf-residue census: R first).
      ctx.sendToRoom(dllLine("11e8:23b4", givenName(ctx.player)), true);
      const balance = bookBalance(playerDb.getBankBalance(ctx.player.id, bank.id));
      if (balance >= amount) {
        playerDb.setBankBalance(ctx.player.id, bank.id, balance - amount);
        addCopper(ctx.player, amount);
        cleanupCurrency(ctx.player);
        ctx.player.dirty = true;
        // SYS-persistence/event-saves: `_WITHDRAW_GOLD` `_SAVE_PLAYER(param_3)` (the actor) after
        // `_CLEANUP_CURRENCY`, success path only (an insufficient balance is silent and does not save).
        playerDb.savePlayerNow(ctx.player); // paired with the bank book written above: on disk together (save-writer-background)
        // 'You withdrew %s %s.' = `%lu` + `_PROPER_CURRENCY_NAME(amount, 0)`, cyan.
        ctx.send(`${C.cyanNb}${dllLine("1118:1a6e", `${amount}`, properCurrencyName(amount, 0))}`);
      }
    },
  };

  const bankbookCommand: CommandHandler = {
    name: "bankbook",
    priority: 10,
    execute(ctx) {
      const bank = getBank(ctx);
      if (!bank) {
        // cmd_bankbook away from a bank: MARGC != 2 lists every saved book (display_users_bankbooks
        // bank-number order, MAXBOOKS 30); `bankbook <n>` shows bank atol(n) (display_bank_balance
        // ), which prints nothing unless shop n is a bank, and otherwise a blank book's 0 balance
        // (get_bankbook_data creates a missing one). Live s213 (fixtures/live/s213): a char with no
        // saved book printed nothing; `bankbook 8` / `bankbook 156` printed 0 balances; after deposits the bare form
        // listed #8 then #83, a book withdrawn to 0 still listed; `bankbook 999`, `bankbook 8 9`, `bankbook abc` nothing.
        const argv = words(ctx.args);
        const printed: BankBook[] = [];
        const show = (shop: ShopTemplate, balance: number) => {
          ctx.send(bankBalanceText(shop, balance));
          printed.push(bookOf(shop, balance));
        };
        if (argv.length !== 1) {
          for (const book of playerDb.listBankAccounts(ctx.player.id)) {
            const shop = ctx.gameData.shops.get(book.shopId);
            if (shop && shop.shopType === 7) show(shop, bookBalance(book.balance));
          }
        } else {
          const shop = ctx.gameData.shops.get(atol(argv[0]));
          if (shop && shop.shopType === 7) show(shop, bookBalance(playerDb.getBankBalance(ctx.player.id, shop.id)));
        }
        // SYS-platform-beta/v15-bank-frame: exactly what printed. The bare form (the Bank screen's) always answers, an empty list when
        // no book printed (the screen can say so instead of waiting); `bankbook <n>` only when it printed one.
        if (argv.length !== 1 || printed.length) ctx.bankShown?.({ type: "bankBook", inBank: false, books: printed });
        return;
      }

      // `_CMD_BANKBOOK`: in a bank, MARGC != 1 ->.
      if (words(ctx.args).length > 0) {
        ctx.send(`${C.bRed}${dllLine("11e8:2404")}`);
        return;
      }

      const balance = bookBalance(playerDb.getBankBalance(ctx.player.id, bank.id));
      ctx.send(bankBalanceText(bank, balance));
      ctx.bankShown?.({ type: "bankBook", inBank: true, books: [bookOf(bank, balance)] }); // SYS-platform-beta/v15-bank-frame
    },
  };

  return { depositCommand, withdrawCommand, bankbookCommand };
}
