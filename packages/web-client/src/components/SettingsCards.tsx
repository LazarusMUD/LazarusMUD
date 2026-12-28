import { useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Icon } from "./Icon.js";
import { useScreenSocket } from "../interface/screen.js";
import { useQuery } from "../interface/useQuery.js";
import { currencies } from "@lazarus/automation/model/currency";
import { healItemCap } from "@lazarus/automation/automation/profile";
import { curesParty } from "@lazarus/automation/automation/partyCure";
import { BANK_ASKS_MAX, bankAtCap, type MartialVerb } from "../automation/profile.js";
import { type Automation } from "../automation/useAutomation.js";
import { type BuffWait } from "@lazarus/automation/automation/buffs";
import { type TravelSettings } from "@lazarus/automation/nav/travel";
import { type Travel } from "../nav/useTravel.js";
import { coinsLeft, groupSummary, hiddenLine, sectionSummary, spellsFor, visibleGroups, visibleSections, GROUP_TITLE, type GroupId, type SectionId, type SettingsContext } from "@lazarus/automation/nav/settingsModel";
import { Check, ItemPicker, Num, titleWords } from "./settings/atoms.js";
import { MarkerBar, Marks } from "./settings/MarkerBar.js";
import { CureFields, InviteList, ItemList, ItemUseList, JoinRank, LeaveFields, MonsterRules, StatGoalFields, TrainAfterNum } from "./settings/listFields.js";
import { AttackSpellFields, BuffFields, HealFields, HealKeep, RoomSpellFields } from "./settings/spellFields.js";
import { MenuButton, PresetBar, PresetState, displayName, usePresets } from "./settings/presets.js";

/**
 * The loop and travel settings as summary cards (`SYS-platform-beta/nav-settings-redesign`, owner pick A 2026-11-01; model in
 * `nav/settingsModel.ts`): one column of sections, each read as a sentence and opened in place, one at a time. What can't
 * apply to this character is hidden (its value kept) and named in one line at the foot. Shared by Settings → Automation
 * (`AutomationSettings`) and the confirmation's "Change settings".
 */
export function SettingsCards({ travel, automation, loop }: { travel: Travel; automation: Automation; loop: boolean }) {
  const ctx: SettingsContext = { ...travel.context, loop };
  const s = travel.settings;
  useQuery(useScreenSocket(), "pack"); // the weapon and item pickers offer what is carried now
  const [open, setOpen] = useState<SectionId | null>(null);
  const presets = usePresets(travel, automation, ctx);
  const set = useSave(travel, automation, presets.clearUndo);
  const baseId = useId();
  const extra = { monsters: travel.monsters, loot: travel.loot, lootLimits: travel.lootLimits };
  const sections = visibleSections(ctx);
  const hidden = hiddenLine(ctx);

  return (
    <div className="settings-cards">
      <PresetBar p={presets} />
      {sections.map((sec) => {
        const isOpen = open === sec.id;
        const bodyId = `${baseId}-${sec.id}`;
        const groups = visibleGroups(sec, ctx);
        return (
          <section key={sec.id} className="settings-card" data-open={isOpen ? "1" : "0"}>
            <button type="button" className="settings-card-head" aria-expanded={isOpen} aria-controls={bodyId}
              onClick={() => setOpen(isOpen ? null : sec.id)}>
              <span className="settings-card-title">{sec.title}</span>
              <span className="settings-card-sum">{sectionSummary(sec, s, ctx, extra)}</span>
              <span className="settings-card-chev" aria-hidden="true"><Icon name={isOpen ? "minus" : "plus"} size={14} /></span>
            </button>
            {isOpen && (
              <div id={bodyId} className="settings-card-body">
                {groups.map((g) => (
                  <div key={g} className="settings-group">
                    {groups.length > 1 && <h5>{GROUP_TITLE[g]}</h5>}
                    {groups.length > 1 && <p className="settings-group-sum">{groupSummary(g, s, ctx, extra)}</p>}
                    <GroupEditor g={g} travel={travel} ctx={ctx} set={set} buffWaits={buffWaitsOf(travel, automation)} />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {hidden && <p className="settings-hidden">{hidden}</p>}
    </div>
  );
}

/**
 * Settings → Automation on a wider screen (`SYS-platform-beta/ux-automation-sidebar`, canvas pages Ansi-, Modern- and
 * Ironbound-Automation): the header holds Start From, Copy From… and Done; a sidebar lists the sections, each with its
 * summary, and the state with Undo at its foot; the chosen section's groups fill the right. The same model, editors and
 * saves as the cards (a phone keeps the cards).
 */
export function SettingsPanes({ travel, automation, titleId, subtitle, doneRef, onDone }: {
  travel: Travel; automation: Automation; titleId: string; subtitle: string;
  doneRef: Ref<HTMLButtonElement>; onDone: () => void;
}) {
  const a = useAutomationPanes(travel, automation);
  const navRef = useRef<HTMLElement>(null);
  const paneId = useId();
  return (
    <>
      <header className="automation-head">
        <div className="automation-head-text">
          <h2 id={titleId}>Automation</h2>
          <p className="hint">{subtitle}</p>
        </div>
        {a.menus}
        <button ref={doneRef} type="button" className="tbtn primary" onClick={onDone}>
          Done
        </button>
      </header>
      <div className="automation-body">
        <nav ref={navRef} className="settings-nav" aria-label="Automation Sections" onKeyDown={(e) => navKeys(e, navRef.current)}>
          {a.sections.map((x) => (
            <button key={x.id} type="button" className="settings-nav-item" aria-current={x.id === a.chosen ? "true" : undefined}
              aria-controls={paneId} onClick={() => a.choose(x.id)}>
              <span className="settings-nav-title">{x.title}</span>
              <span className="settings-nav-sum">{x.summary}</span>
            </button>
          ))}
          <div className="settings-nav-fill" />
          {a.presetState}
        </nav>
        <div id={paneId} className="settings-pane" role="region" aria-label={a.title}>
          {a.pane}
        </div>
      </div>
    </>
  );
}

/** Up and Down move between a sidebar's items, as in a list; Home and End go to the ends. */
export function navKeys(e: KeyboardEvent<HTMLElement>, nav: HTMLElement | null, across = false) {
  const items = [...(nav?.querySelectorAll<HTMLButtonElement>(".settings-nav-item") ?? [])];
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const [fwd, back] = across ? ["ArrowRight", "ArrowLeft"] : ["ArrowDown", "ArrowUp"];
  const to = e.key === fwd ? at + 1 : e.key === back ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : null;
  if (to === null) return;
  e.preventDefault();
  const next = items[Math.max(0, Math.min(items.length - 1, to))];
  next.focus();
  next.click();
}

/**
 * Automation's sections, its Start From / Copy From menus and the chosen section's pane, for `SettingsPanes` and the one
 * Settings window (v15-settings-one-window), which lists the sections in a list inside its Automation tab.
 */
export function useAutomationPanes(travel: Travel, automation: Automation) {
  useQuery(useScreenSocket(), "pack"); // as SettingsCards
  const ctx: SettingsContext = { ...travel.context, loop: true };
  const s = travel.settings;
  const presets = usePresets(travel, automation, ctx);
  const set = useSave(travel, automation, presets.clearUndo);
  const extra = { monsters: travel.monsters, loot: travel.loot, lootLimits: travel.lootLimits };
  const visible = visibleSections(ctx);
  const hidden = hiddenLine(ctx);
  const [chosen, setChosen] = useState<SectionId | null>(null);
  const sec = visible.find((x) => x.id === chosen) ?? visible[0];
  const groups = sec ? visibleGroups(sec, ctx) : [];
  const menus = (
    <>
      <MenuButton label={presets.current ? `Start From: ${presets.current.label}` : "Start From"} menuLabel="Start From">
        {(close) => presets.presets.map((p) => (
          <button key={p.id} type="button" role="menuitemradio" className="settings-menu-item"
            aria-checked={presets.current?.id === p.id && presets.intact}
            onClick={() => { presets.start(p); close(); }}>
            <span className="settings-menu-tick">{presets.current?.id === p.id && presets.intact && <Icon name="check" size={14} />}</span>
            {p.label}
          </button>
        ))}
      </MenuButton>
      {presets.copySources.length > 0 && (
        <MenuButton label="Copy From…" menuLabel="Copy Another Character's Settings">
          {(close) => presets.copySources.map((name) => (
            <button key={name} type="button" role="menuitem" className="settings-menu-item"
              title={`${displayName(name)}'s settings, monster rules, and items`}
              onClick={() => { presets.copy(name); close(); }}>
              <span className="settings-menu-tick" />
              {displayName(name)}
            </button>
          ))}
        </MenuButton>
      )}
    </>
  );
  const pane = (
    <>
      {groups.map((g) => (
        <section key={g} className="settings-pane-group">
          <h3>{groups.length > 1 ? GROUP_TITLE[g] : sec!.title}</h3>
          <div className="settings-pane-box">
            <GroupEditor g={g} travel={travel} ctx={ctx} set={set} buffWaits={buffWaitsOf(travel, automation)} />
          </div>
        </section>
      ))}
      {hidden && <p className="settings-hidden">{hidden}</p>}
    </>
  );
  return {
    sections: visible.map((x) => ({ id: x.id, title: x.title, summary: sectionSummary(x, s, ctx, extra) })),
    chosen: sec?.id ?? null,
    title: sec?.title,
    choose: setChosen,
    menus,
    presetState: <PresetState p={presets} />,
    pane,
  };
}

/** The buff waits of whichever run is going (travel or paths), for the Buffs group. */
const buffWaitsOf = (travel: Travel, automation: Automation) =>
  travel.status?.running ? travel.status.buffWaits : automation.status?.running ? automation.status.buffWaits : undefined;

/** Saves the settings; the paths runner keeps its own copy of the HP marks and laps (spec §2). An edit ends Undo. */
function useSave(travel: Travel, automation: Automation, clearUndo: () => void) {
  return (change: Partial<TravelSettings>) => {
    const next = { ...travel.settings, ...change };
    travel.setSettings(next);
    automation.setSettings({ restBelow: next.restBelow, restUntil: next.restUntil, runBelow: next.runBelow, laps: next.laps });
    clearUndo();
  };
}

/** One group's controls. */
export function GroupEditor({ g, travel, ctx, set, buffWaits }: { g: GroupId; travel: Travel; ctx: SettingsContext; set: (c: Partial<TravelSettings>) => void; buffWaits?: readonly BuffWait[] }) {
  const s = travel.settings;
  const book = ctx.spellbook ?? [];
  const poolWord = ctx.pool === "kai" ? "Kai" : "Mana";
  switch (g) {
    case "leave":
      return <LeaveFields s={s} ctx={ctx} set={set} />;
    case "hpbar":
      return <MarkerBar kind="hp" s={s} ctx={ctx} set={set} />;
    case "manabar":
      return (
        <>
          {/* Keep Mana for N Heals moved to Healing (U47 healing layout A); this card points there. */}
          {s.healSpells && spellsFor.heal(book).length > 0 && <p className="hint">Mana kept for heals: in <b><i>Healing</i></b></p>}
          <h4 className="settings-sub">Between Fights</h4>
          <MarkerBar kind="mana" s={s} set={set} pool={ctx.pool === "kai" ? "kai" : "mana"} />
          <div className="automation-settings">
            <label>
              Recover {ctx.pool === "kai" ? "Kai" : "Mana"} By
              <select aria-label="Recover Mana By" value={s.recoverWith} onChange={(e) => set({ recoverWith: e.target.value as "auto" | "rest", recoverWithV: 2 })}>
                <option value="auto">Best Way: Meditate Once You Can, Else Rest</option>
                <option value="rest">Always Rest</option>
              </select>
            </label>
            <p className="hint">Rests until HP reaches Rest Until, then meditates</p>
          </div>
        </>
      );
    case "heals": {
      // The card shows for everyone (Heal Items / Cure Items, owner picks H-A + C-A, s684); the spell parts need a heal spell.
      // Order (U47 healing layout A): Heal With Spells, My Heals, Keep Mana, Cures, Members Down, Items.
      const healer = travel.spellbook === null || spellsFor.heal(book).length > 0;
      const cureSpells = spellsFor.selfCure(book).length > 0 || spellsFor.memberCure(book).length > 0;
      // U47 pick 2 D: Cure Party Members shows with a spell that cures, frees or clears a member's sight (or no spellbook yet).
      const memberCures = travel.spellbook === null || spellsFor.memberCure(book).length > 0 || curesParty(true, book).frees || curesParty(true, book).clearsSight;
      const memberHeals = travel.spellbook === null || spellsFor.memberHeal(book).length > 0;
      return (
        <>
          {healer && <Check checked={s.healSpells} onChange={(v) => set({ healSpells: v })} label="Heal With Spells (in fights and between them)" />}
          {/* U47 pick 3 F (owner s739): one switch for the whole list; off = no member heals. */}
          {healer && s.healSpells && memberHeals && (
            <>
              <Check checked={s.partyHeal} onChange={(v) => set({ partyHeal: v })} label="Heal Party Members" />
              <p className="hint">Same heals, by their own HP</p>
            </>
          )}
          {healer && s.healSpells && <HealFields travel={travel} />}
          {healer && s.healSpells && <HealKeep travel={travel} set={set} maxMa={ctx.maxMa ?? null} />}
          {/* U47 pick 2 D (owner s739): three cure switches. Your own poison has no switch: a cure spell with Heal With Spells on (combat.ts selfCure), or a Cure Item (cureItem). */}
          <h4 className="settings-sub">Cures</h4>
          <CureFields s={s} set={set} cureSpells={cureSpells} memberCures={memberCures} />
          {ctx.party !== "none" && (
            <>
              <h4 className="settings-sub">Members Down</h4>
              <Check checked={s.partyAid} onChange={(v) => set({ partyAid: v })} label="Aid a Member Here Who Is Down, in a Fight Too" />
              {/* Audit fix (U47): Aid names its back-up mark, so a follower knows which mark it is. */}
              <p className="hint">{ctx.party === "lead"
                ? `Until they reach your Wait for Members mark (${s.partyWaitHp}%)`
                : "Until they reach your leader's Wait for Members mark"}</p>
            </>
          )}
          <h4 className="settings-sub">Items</h4>
          <ItemUseList kind="heal" travel={travel} value={s.healItems} onChange={(healItems) => set({ healItems })}>
            <div className="automation-settings">
              {/* Audit fix (U47): kept above Leave the Fight's HP Below (healItemCap), so the items are used before you leave. */}
              <Num label="Use Heal Items Below HP %" hint="In fights · Above Leave the Fight's HP Below" value={s.healItemBelow}
                // cap: budget a percent of HP, 1 to 100 (0 would turn the list off; an empty list does that)
                min={1} onChange={(healItemBelow) => set({ healItemBelow: healItemCap(healItemBelow, s.runBelow) })} />
            </div>
          </ItemUseList>
          <ItemUseList kind="cure" travel={travel} value={s.cureItems} onChange={(cureItems) => set({ cureItems })} />
          <p className="hint">Used on you only</p>
        </>
      );
    }
    case "sneak":
      return <Check checked={s.stealth} onChange={(v) => set({ stealth: v })} label="Sneak Before Moving" />;
    case "backstab":
      return (
        <>
          <Check checked={s.backstab} disabled={!s.stealth} onChange={(v) => set({ backstab: v })}
            label="Backstab While Sneaking" />
          {!s.stealth && <p className="hint">Needs <b><i>Sneak Before Moving</i></b></p>}
          <div className="automation-settings">
            <ItemPicker label="Backstab Weapon" hint="Wielded before you sneak" value={s.backstabWeapon} choices={travel.itemChoices} want="backstab"
              disabled={!s.stealth || !s.backstab} onChange={(v) => set({ backstabWeapon: v })} />
          </div>
        </>
      );
    case "martial":
      return (
        <div className="automation-settings">
          <label>
            Attack With
            <select aria-label="Attack With" value={s.martial} onChange={(e) => set({ martial: e.target.value as MartialVerb })}>
              <option value="">A Normal Attack (a)</option>
              <option value="punch">Punches (punch)</option>
              <option value="kick">Kicks (kick)</option>
              <option value="jumpkick">Jumpkicks (jumpkick)</option>
            </select>
            <small>After any backstab</small>
          </label>
        </div>
      );
    case "weapons":
      return (
        <div className="automation-settings">
          <ItemPicker label="Fight Weapon" hint="Two-handed: removes your shield" value={s.fightWeapon} choices={travel.itemChoices}
            onChange={(v) => set({ fightWeapon: v })} />
          {/* automation-no-effect-handling: label and hint as the owner picked them (s683, the no-effect picks page) */}
          <ItemPicker label="Backup Weapon" hint="When your fight weapon can't hurt a monster" value={s.altWeapon ?? ""}
            choices={travel.itemChoices} want="backup" onChange={(v) => set({ altWeapon: v })} />
          <label>
            After a Fight
            <select value={s.afterFight} onChange={(e) => set({ afterFight: e.target.value as "keep" | "restore" })}>
              <option value="keep">Keep the Weapon You Fought With</option>
              <option value="restore">Re-Wield the Previous Weapon and Shield</option>
            </select>
          </label>
        </div>
      );
    case "crowd":
      return (
        <div className="automation-settings">
          {/* cap: source NROOMMONS 15, the game holds at most 15 active monsters in a room */}
          <Num label="Most Monsters to Fight Alone" hint="Loops and Travel · +1 per party member here · 0 = no limit" max={15} value={s.crowdCap} onChange={(v) => set({ crowdCap: v })} />
        </div>
      );
    case "deadly":
      return (
        <div className="automation-settings">
          <Check checked={s.aroundDeadly} label="Go Around Deadly Rooms" onChange={(v) => set({ aroundDeadly: v })} />
          <small className="settings-note">Where one round can down you or a party you lead · Not a loop's own rooms</small>
        </div>
      );
    case "attacked":
      return (
        <div className="automation-settings">
          <label>
            Attacked on the Way
            <select value={s.attacked} onChange={(e) => set({ attacked: e.target.value as "fight" | "walk" | "all" })}>
              <option value="fight">Fight Back, Then Carry On</option>
              <option value="all">Fight Everything on the Way</option>
              <option value="walk">Don&apos;t Fight, Walk Away</option>
            </select>
          </label>
          <small className="settings-note">Trips only: loops always fight</small>
        </div>
      );
    case "monsters":
      return <MonsterRules travel={travel} />;
    case "attackSp":
      return <AttackSpellFields travel={travel} set={set} pool={poolWord} />;
    case "roomSp":
      // The mana floor lives in Attack Spells; with no attack spell known (that group is hidden) it shows here instead.
      return <RoomSpellFields travel={travel} set={set} pool={poolWord} floorHere={spellsFor.attack(book).length === 0} />;
    case "buffs":
      return <BuffFields travel={travel} waits={buffWaits} pool={poolWord} />;
    case "laps":
      // cap: budget laps is a typing bound of 999 (0 = until stopped is the real no-limit); owner may raise
      return <div className="automation-settings"><Num label="Laps" hint="0 = until stopped" max={999} value={s.laps} onChange={(v) => set({ laps: v })} /></div>;
    case "pickup":
      return (
        <>
          <div className="automation-settings">
            {/* cap: source percent of carrying capacity, 100 = full: the game takes a pick-up or buy up to exactly 100% and refuses only past the max (s644 capture, mmud/docs/ideas/client-caps-audit-s643.md; SYS-platform-beta/client-encumbrance-100) */}
            <Num label="Pick Up While Carrying ≤ %" hint="Best under 33%, for fighting" max={100} value={s.pickupLimit} onChange={(v) => set({ pickupLimit: v, bankAt: bankAtCap(s.bankAt, v) })} />
            <label>
              Pickups That Won&apos;t Fit
              <select value={s.overLimit} onChange={(e) => set({ overLimit: e.target.value as "skip" | "stop" })}>
                <option value="skip">Take What Fits, Carry On</option>
                <option value="stop">Stop the Loop</option>
              </select>
              {s.overLimit === "stop" && <small>Loops only</small>}
            </label>
          </div>
          {/* loop-coin-pickup-leave-coins: coin types loops and auto-combat never pick up (default none); the game's coin names.
              Closed by default, its header the summary (owner s694), so the card stays short. */}
          <details className="coins-leave">
            <summary>Coins to Leave: {coinsLeft(s.leaveCoins)}</summary>
            <div className="automation-settings" role="group" aria-label="Coins to Leave">
              {currencies().map((c) => (
                <Check key={c.key} checked={s.leaveCoins.includes(c.key)} label={`Leave ${titleWords(c.plural)}`}
                  onChange={(v) => set({ leaveCoins: currencies().map((x) => x.key).filter((k) => (k === c.key ? v : s.leaveCoins.includes(k))) })} />
              ))}
            </div>
          </details>
          <ItemList travel={travel} />
        </>
      );
    case "bank":
      return (
        <div className="automation-settings">
          <small className="settings-note">Loops only</small>
          {/* cap: source percent of carrying capacity, 100 = full, as the pick-up limit (s644 capture, mmud/docs/ideas/client-caps-audit-s643.md; SYS-platform-beta/client-encumbrance-100) */}
          <Num label="Bank Coins at Carrying ≥ %" hint="0 = never" max={100} value={s.bankAt} onChange={(v) => set({ bankAt: bankAtCap(v, s.pickupLimit) })} />
          {/* cap: budget bank within 999 steps: a lap is at most 500 steps (LoopMaker), so no bank is farther; owner may raise */}
          {s.bankAt > 0 && <Num label="…If a Bank Is Within (Steps)" hint="0 = any distance" max={999} value={s.bankWithin} onChange={(v) => set({ bankWithin: v })} />}
          {/* cap: source packages/engine/src/commands/bank.ts:43 a deposit reads nine digits of copper, so 9,999,999 gold (x100 copper) is the most a purse can hold to keep */}
          {s.bankAt > 0 && <Num label="…and Keep This Much Gold" hint="Or a lap's tolls, if more" max={9_999_999} value={s.bankKeep} onChange={(v) => set({ bankKeep: v })} />}
        </div>
      );
    case "train":
      return (
        <>
          <p className="hint">Loops only</p>
          <Check checked={s.trainOnLevel} onChange={(v) => set({ trainOnLevel: v })} label="Train When You Can Level" />
          <div className="automation-settings">
            <TrainAfterNum s={s} ctx={ctx} set={set} off={!s.trainOnLevel} />
          </div>
          {s.trainOnLevel && <StatGoalFields travel={travel} />}
        </>
      );
    case "partyWait":
      return (
        <>
          <div className="automation-settings">
            <Num label="Wait for Members Below HP %" hint="When you lead." value={s.partyWaitHp} onChange={(v) => set({ partyWaitHp: v })} />
            <Num label="Wait for Members Below Mana %" hint="When you lead." value={s.partyWaitMana} onChange={(v) => set({ partyWaitMana: v })} />
          </div>
          <Check checked={s.partyWaitResting} onChange={(v) => set({ partyWaitResting: v })} label="Wait for Members Resting" />
          <p className="hint">When you lead.</p>
          <Check checked={s.partySignal} onChange={(v) => set({ partySignal: v })} label="Ask to Wait While Recovering" />
          <p className="hint">And hear your leader&apos;s wait calls</p>
          <div className="automation-settings">
            {/* cap: budget a wait request over 60 minutes is stale; owner may raise */}
            <Num label="Waits Last (Minutes)" hint="Leading or following." max={60} value={s.partyWaitMinutes} onChange={(v) => set({ partyWaitMinutes: v })} />
          </div>
        </>
      );
    case "partyShare":
      return (
        <>
          <Check checked={s.partyShare} onChange={(v) => set({ partyShare: v })} label="Share Coin Pickups" />
          <p className="hint">{ctx.party === "lead" ? "Members share at each lap end" : "You share when asked"}</p>
          <div className="automation-settings">
            <Num label="Bank Requests per Hour" hint="When you lead · 0 = none" max={BANK_ASKS_MAX} value={s.partyBankAsks} onChange={(v) => set({ partyBankAsks: v })} />
          </div>
        </>
      );
    case "partyTrain":
      return (
        <>
          <Check checked={s.partyTrain} onChange={(v) => set({ partyTrain: v })} label="Trainer Trips" />
          <p className="hint">{ctx.party === "lead" ? "You take members who ask" : "You ask when you can level"}</p>
          <div className="automation-settings">
            <TrainAfterNum s={s} ctx={ctx} set={set} off={!s.partyTrain} />
          </div>
        </>
      );
    case "partyAccept":
      return (
        <>
          <JoinRank account={travel.account} name={ctx.name} />
          <InviteList from={s.partyAcceptFrom} now={s.partyJoinNow} onChange={(partyAcceptFrom, partyJoinNow) => set({ partyAcceptFrom, partyJoinNow })} />
        </>
      );
  }
}
