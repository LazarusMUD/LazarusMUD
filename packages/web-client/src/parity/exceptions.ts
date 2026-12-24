import type { ParityException } from "./parityMatrix.js";

/**
 * SYS-platform-beta/client-parity-matrix: the differences the owner has approved (style guide §2 1a/1b). Each entry cites the
 * owner decision it rests on; a difference with no decision stays a failure and goes to the owner through main. Never add one
 * on our own judgement: arranging is ours, a control or piece of information one cell lacks is the owner's call.
 *
 * Seeded s813 (U) only from decisions written down (owner s814 added the wholesale entry and the map switch below): every entry is something Lazarus ADDS (owner s699: v1.5 is opt-in, Original
 * stays as it is; owner s801, style guide §7.1 rule 5: "Lazarus keeps its own screens, bars and arrangement"). Nothing Lazarus
 * lacks, and nothing that touches a basic tool (map, Travel, loops, runner: rule 5), is excused here.
 */
const LAZ = { axis: "interface", has: "lazarus", lacks: "original" } as const;

export const PARITY_EXCEPTIONS: readonly ParityException[] = [
  {
    ...LAZ, kind: "screen", screen: ["pack", "stat-sheet", "spell-book", "spell-book-empty", "shop", "training-hall", "bank", "bank-away"],
    decision: "Lazarus's own screens (Pack, Stat Sheet, Spell Book, Shop with its Training page in a training hall, Bank): owner s699 (v1.5 opt-in, mmud/docs/ideas/ui-v15-talk.md) + owner s801 (client-style-guide §7.1 rule 5); the Training page on the Shop tab is the owner's s863 pick (mmud/docs/ideas/lazarus-training-panel-s905.md)",
  },
  {
    ...LAZ, kind: "control", name: ["empty slot", "locked · edit bars"],
    decision: "Action Bars are Lazarus's (owner s699 AB choices; owner s801 §7.1 rule 5 'its own ... bars')",
  },
  {
    ...LAZ, kind: "control", name: "find in terminal",
    decision: "Find in Terminal is a Lazarus terminal tool (owner choices b + d s724, client-style-guide §6 glossary)",
  },
  {
    ...LAZ, kind: "control", name: /: help target$/,
    decision: "Help Target is Lazarus (owner choice E s732, client-style-guide §6 glossary)",
  },
  {
    ...LAZ, kind: "control", name: "cancel invite",
    decision: "Cancel Invite on the Party view is Lazarus (owner choice 4X1 s734, client-style-guide §6 glossary)",
  },
  // Owner s810 pick (tappable exits + the foot's exit buttons): the Lazarus phone moves by the room's exits only, no compass pad.
  {
    kind: "control", name: ["n", "ne", "e", "se", "s", "sw", "w", "nw", "up", "down"], lacks: "lazarus/phone",
    decision: "The Lazarus phone moves by the room's exits only (owner s810 pick: tappable exits + foot exit buttons; parity run 3)",
  },
  // Main s816: a phone has no keyboard, so Keyboard Shortcuts and its editor are computer-only (CharacterView: `keys` off a phone).
  {
    axis: "device", kind: "control", has: "computer", lacks: "phone",
    name: /^(keyboard shortcuts|add shortcut|reset to defaults|command for .+|key for .+|remove (f\d+|num #|option\+.+|ctrl\+.+|alt\+.+|shift\+.+))$/,
    decision: "Keyboard Shortcuts are computer-only: a phone has no keyboard (main s816, parity run 3)",
  },
  // Main s823 ruling: the Lazarus phone sets its bars up in Settings' Action Bars place (reached on the phone), not in place on the
  // play screen; the thumb bar only presses (ActionBars.tsx PhoneThumbBarView).
  {
    axis: "device", kind: "control", name: ["empty slot", "locked · edit bars"], has: "lazarus/computer", lacks: "lazarus/phone",
    decision: "Lazarus phone bars are set up in Settings' Action Bars, not on the play screen (owner s699 AB5 A thumb bar + AB7 one Bars editor in Settings; relayed s817, main s823)",
  },
  // Main s823 ruling: an input-method difference, like the Keyboard Shortcuts one (main s816).
  {
    axis: "device", kind: "control", name: "send", has: ["original/phone", "lazarus/phone"], lacks: ["original/computer", "lazarus/computer"],
    decision: "The phone chat's Send button is the computer's Enter key: an input-method difference (main s823, as main s816; Original too, main s851)",
  },
  {
    axis: "device", kind: "control", screen: "chat", name: "hide", has: "original/computer", lacks: "original/phone",
    decision: "Original's phone closes its chat drawer to the Chat chip, which is what Hide does on a computer (owner s437, client-chat-hide-to-chip; main s851)",
  },
  {
    axis: "device", kind: "control", screen: "chat", name: "enlarge chat", has: "lazarus/computer", lacks: "lazarus/phone",
    decision: "Enlarge Chat (owner s766, choice 2A) is not on the Lazarus phone, where Chat has a page to itself (owner s854)",
  },
  // Owner s816: "edit layout is desktop only, and only for original at that".
  {
    kind: "control", name: /^edit layout/, has: ["original/computer", "original/tablet"],
    decision: "Edit Layout is desktop only and Original only (owner s816)",
  },
  // Owner s814 (triage s813 B2): the map's Picture / Map switch (main s793, vellum-picture-map-switch) and the book's Map tab.
  // Listed before the wholesale entry below, which leaves the map out as a basic tool.
  {
    ...LAZ, kind: "control", name: ["picture", "map"],
    decision: "The Picture / Map switch and the Map tab: owner s814 (parity triage s813 B2; main s793 vellum-picture-map-switch)",
  },
  // Owner s814 (triage s813 B1): what Lazarus adds over Original is approved wholesale (owner s699 v1.5 opt-in; owner s801
  // §7.1 rule 5 "Lazarus keeps its own screens, bars and arrangement"), EXCEPT the basic tools of style guide §2 1a (map,
  // Travel, loops, runner): a Lazarus-only control or fact naming one of those stays a failure for the owner.
  {
    ...LAZ, kind: ["control", "fact"], name: /^(?!.*\b(map|travel|loops?|runner|autopilot|trip)\b)/,
    decision: "Lazarus additions approved wholesale except the basic tools (map, Travel, loops, runner): owner s814 (parity triage s813 B1; owner s699 + s801 §7.1 rule 5)",
  },
];

/**
 * Differences nobody has decided yet: each is with the owner, and the gate passes on it meanwhile. Not a place for a new
 * difference: `parityMatrix.test.ts` holds the count, which only goes down. An answer moves the entry to the exceptions above
 * (cited) or gets the control built; either way it leaves this list.
 */
export const OPEN_WITH_OWNER: readonly ParityException[] = [];
