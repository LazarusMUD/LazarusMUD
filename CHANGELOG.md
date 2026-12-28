# Release notes

Newest release first. Each release is a tagged commit, such as `v0.1.55`, in the repo you installed from. To update,
fetch the new tag, check it out, and follow "Updating" in the setup guide. A release that changes the database says so
under its notes, and names any change that removes or renames something.

## v0.1.58

For players:
- A backstab now always lands before anyone in the room can strike back that round.
- Casting a spell between combat rounds now makes your swings in the next round cost a little more energy, as in the original.
- A monster left at exactly 0 health now heals again, so it can be killed instead of fighting on forever.
- Looking into the next room now goes by the light in that room: a lit torch there shows it, and a companion's torch beside you does not.
- Commands you type ahead no longer answer a question a command asks, such as whether to disband your gang. The question waits for the next line you type.
- A line that starts with a space is now always spoken, also when you type it ahead.
- When your party leader moves on, you now stop resting even if you cannot follow, and a passage that carries you along no longer leaves you resting on the other side.
- Selling a lit torch now puts it out, so the next item in your pack no longer burns away.
- Searching towards a hidden exit that is already open no longer finds it a second time.
- When you type two lines ahead and the first is longer, the second is now said as you typed it, without the end of the first line added.
- A player sent off for being idle is no longer treated as a dropped connection: no announcement, no penalty, and the character stays where it stood.
- If the server was off when the nightly cleanup was due, the cleanup now runs once when the server starts.
- Chat can no longer carry invisible characters or characters that reverse the text around them.
- A stat spell that lands while you are training your stats is no longer lost, or left behind after it ends, when you save.
- With more than about 4,294 runic in your purse, banks and shops now count and take your money correctly.
- Monsters that appear while the game is running now follow you, and strike as you leave, as readily as the first ones did.
- Travel no longer lists a room as dangerous because a monster followed you into it. When a monster set to Leave on Sight follows you, a trip now walks on instead of turning back.
- Loops and trips now pick up a key that drops when a monster dies. Before, the key could be missed and left on the floor.
- A path that steps back at low HP now goes on stepping back while a monster follows you. A loop that met only a monster trailing you now counts the lap as empty, and waits for new monsters once you have lost it.

For sysops:
- Two game servers can no longer run on the same player database, where each saved over the other. The second one waits a minute for the first to stop, then stops and says why.
- Shops in a large custom world all restock now. Before, only the first 1,000 shelf slots were visited, so the lowest-numbered shops never refilled.

## v0.1.57

For players:
- On a phone in Lazarus, held sideways, a tap at the top of the command line no longer attacks the monster beside you.
- With two characters open, pressing the button of the one already on screen puts typing back on its command line.
- Two confusing or paralysing effects at once no longer add up: the stronger one decides how often a command is refused.
- Automation, Travel and Auto-Combat try again when confusion or paralysis swallows a command. This covers heals, cures and aid for party members, buffs, lights, sneaking, changing weapons and getting items. It also covers doors, traps, levers, party joins and invites, and coin sharing.
- A party member who is confused or paralysed as the leader goes through a typed exit now follows as soon as they can act, instead of staying behind.
- On a loop where the monsters never stop coming, a party member who needs the bank or a trainer no longer waits forever: the leader takes the party, if the leader's settings allow it.
- After killing a monster in the dark, automation no longer sends one more attack that your character says aloud in the room.
- A loop's details now show the temple in Silvermere when your alignment lets you in, instead of saying no temple is in reach.

For sysops:
- After Make Live, the Worlds card shows its steps and Open the Game without a reload, and stops saying the game is closed once you open it.
- A world you make live again is no longer called "Live world until" and an old date.
- The Backup List and the Restore dialog show how many characters each backup holds.
- Stopping the server while it prepares its map data no longer ends in a crash.
- Stopping the server while the editor starts to publish or check a change no longer ends in a crash.
- The installer, update, restore and restart commands now run when the game folder is reached through a link. Before, they did nothing and showed no error.
- On Windows, the watchdog now runs when the game folder is reached through a link (a junction). Before, it stopped at once and showed no error. The game's control commands now work through a link on every system.
- On Ubuntu and Debian, install-prereqs.sh no longer installs build tools (a compiler and make): the game does not need them.
- On Linux, the installer now says before its first question if you must sign in again before the game's background jobs can use Docker. Before, it asked everything first and then stopped near the end.
- Content editor: a quest made with New Quest no longer ends with a line that says "nothing here (skipped)".
- Content editor: Quests says "no script needs it" of an item no script asks for. A door may still need the item.
- Content editor: the Quests list names the person, room, item or spell each quest starts at.
- Content editor: a room opened in Quests no longer shows the script of a room with the same number on another map.
- Content editor: the New Quest forms show the name of what you chose under its number.
- Content editor: a room's Highest Spawn Index now counts the monsters your open draft adds.
- Content editor: Quests names an answer by the words a player asks about.
- Content editor: Quests is in the list at the left.
- Server: in the content editor, two quests on different maps are no longer one row in the Quests list because their rooms share a number. This comes with the server, not with the editor add-on.
- Content editor: changing an exit's type no longer keeps the old type's numbers as the new type's settings.
- Content editor: a Normal exit you send to another map in the room form becomes a Map Change exit, as on the map.
- Content editor: a section of a form no longer folds shut when you put right its last problem.

## v0.1.56

For sysops:
- Security updates: the game now runs on Node.js 26.15.1 and Caddy 2.11.9. The computer the game runs on needs Node.js 26.15.1 or a later 26 version too, so update it first. This update restarts the player connection once, and players reconnect on their own.
- After a death, a **bot** of level 4 or higher now buys a weapon, armour and a light again before it hunts. As long as it has no weapon in hand, for whatever reason, it hunts only the weakest monsters.
- **Bots** now give way to players. A bot leaves a loop when a player hunts there, and in the starting area each player under level 4 takes one bot's place.

For players:
- When you're poisoned and a monster shows up, your character now uses a Cure Item before casting the attack spell that starts the fight. Before, it cast the attack spell first.
- Starting or resuming one of your saved paths while your character is still walking now waits for that step to finish. Before, the path could set off the wrong way and stop.
- On a phone in Lazarus, the small keys in Chat, Shop and Travel are easier to tap, and Chat and Shop show a little more.
- On a short phone in Lazarus, Mute, Save and Clear in Chat hide while you're under attack and come back when it ends, so the chat has room to show.
- On a phone in Lazarus, held upright, the Attack button no longer takes taps meant for your experience or the command line.
- On a phone in Original, with the ANSI Revival theme, the word Attack is no longer cut off when your Hits and Mana are both 1,000 or more.
- Content editor: click an area's name on the map to go to the area and mark its rooms. Edit, beside the name, opens its settings.
- Content editor: New Message on the map's exit panel makes the message without leaving the panel.

## v0.1.55

For sysops:
- On **Game › Live Ops › Rates**, saving one thing no longer erases text you typed in another box. A **Banner Text** or **Server Notice** you typed but did not set says so.
- New installs no longer make an empty `avatars` folder. An existing server can leave its folder alone.

For players:
- Travel, when you're badly hurt while walking, now runs from the room you're in. Before, it could run the wrong way or stop next to a safe room.
