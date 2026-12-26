# Release notes

Newest release first. Each release is a tagged commit, such as `v0.1.0`, in the repo you installed from. To update,
fetch the new tag, check it out, and follow "Updating" in the setup guide. A release that changes the database says so
under its notes, and names any change that removes or renames something.

## v0.1.54

For players:
- The sign-in page says what the game is, and a shared link shows a picture and a description.
- The sign-in page and the character list show the server's notice once, without repeating the rates.

For sysops:
- **Game › Live Ops › Rates** has a new **Server Notice** for a standing message, such as a beta warning. It shows beside an event's name and never adds the rates.
- The sysop guide was checked line by line against the game. It now has commands for every download, says which steps the installer already did, corrects the steps for updating and going back by hand, and shows the console as it looks now.
- The guide says exactly what restoring a backup puts back.
- On Windows, you no longer need Visual Studio Build Tools or Python.

## v0.1.53

For players:
- **Travel** checks what you're carrying when you open it, or choose a destination, loop, or map room. It no longer says you need a light or a key you already have.
- A loop with a door your character can never get through is no longer suggested, and its row says why. Before, a run could fetch every key first and then stop at that door.
- **Test Connection** on the console's GitHub card no longer refuses a correct token because you also have public repositories.
- In the editor, Check now warns about a hidden exit that nobody can find or open.
- In the editor, Check now warns about a Protected room that makes monsters, because nobody can fight there.
- In the editor, "A key opens the way" now makes a locked door that the key opens, and Check warns about an exit that no key can pass.
- In the editor, linking two rooms on different maps now makes a Map Change exit each way, and Check warns about other exits that lead to another map.
- In the editor, dropping a monster on a room says how many of it can be there at once.
- In the editor, a test character can wear and carry items that only your draft has.
- In the editor, a test character you edited, or switched away from, can play the draft again without stopping it first.
- Entering the game, Travel, loops, Auto-Combat and party buying no longer print your inventory. Typing `i` still does.
- Travel opens faster the first time.
- Suggested loops no longer include places where your character would fight nothing, such as a town's guards.
- Nearby and For You now offers easier loops when none near your level suits your character. Before, characters past level 54 often got no loop at all.
- Notices, hints and messages across the client are shorter and plainer.
- Clearing a reply to a request or bug report on one character now clears it on all your characters in the game.
- A cure or healing item you were too confused or stunned to use is tried again as soon as you can act.
- After a death, Travel no longer sets out from the room you died in.
- Travel and Auto-Combat no longer fill the terminal with looks made only for themselves, and the others in the room no longer read that you look around.
- After a crash, your character comes back with the health, mana and spell time of the last save, at most 2 minutes old.

For sysops:
- The install guide says where to download LazarusMUD and which files a release needs. The About page and the console link to the project on GitHub.
- Installing or updating no longer compiles the database library, so it is quicker and prints no compiler warnings.
- The bot playtest no longer calls a room unreachable when a bot stood right before it, and says which field sets a monster's level.
- Builder tools: `record` can answer a record as your draft has it, so a second edit keeps the first.
- The editor asks before it closes a form with unsaved changes, and keeps what you typed on screen if somebody else publishes or deletes the draft. Its lists, their counts and Search Everything show the open draft's records.

## v0.1.52

For players:
- The Update button on the new version notice stays readable when you point at it, in every look.
- When a loop or path can't make a shop trip that your **Restock To** or **Sell Over** setting calls for, the status line says why.
- Ignore a player from their chat line or in Settings, and you stop seeing what they type. The list stays with your account.
- A loop with a jump you allowed goes on after you reload the page. Before, it could stop and say it didn't know your Agility.
- Casters attack at once, even right after a heal or a buff. Before, they could miss a short fight.
- The run line now says why loot is left behind or not sold: too heavy, refused by the game, or no shop buys it. Settings marks what only loops do.
- Travel pulls a winch or lever that can fail again until it opens the way. If it never does, Travel stops there and says which one.
- A loop, trip or path no longer stops itself when the connection drops for a moment in the middle of a move.
- A loop goes to buy more torches on time: torches that burn out are now counted correctly.
- A follower who heals in a fight right after entering a room attacks again right behind the heal.
- Following a leader, Auto-Combat attacks as soon as the new room shows, even if a share, sneak or pickup from the last room is still unanswered.
- On a phone held sideways, the run line takes less room when it shows a reason.
- On a small phone with a tab open, the buttons of the Path Saved message are no longer cut off.
- In Original on a phone, a long place or loop name no longer pushes the move keys down; +N More shows the whole name.
- A loop no longer stands in the dark when your torches run out: it checks your pack by itself, goes to buy more, and tries again later if the shop had none.
- A loop's trip to sell now goes on to a second shop when the first one doesn't buy everything you want sold.
- When you lead a party, the line above the game now shows which member needs the bank or wants to train.
- Trips and loops that fight for a key now find it when the monster gives no experience or dies in darkness, and no longer attack someone they came to ask for a key.
- When your last light burns out on a dark loop, the loop buys two more, from the bank's coins if need be. One may go past Pick Up While Carrying. If it can't, it stops somewhere safe and says why.
- While you're paralyzed or confused, trips, loops, paths, and **Auto-Combat** still try to fight, heal, or get away from danger instead of only waiting for the effect to wear off.

For sysops:
- Mute an account's chat from its Moderation tab, for a number of days or until you lift it. The player can still play.
- This release changes the player database when it first starts. To go back to v0.1.51, restore the backup from before the update.

## v0.1.51

For players:
- Lazarus: a Shop key on your bars now opens the Shop tab itself, with your coins, and the phone's Shop shows your Wealth under the coins.
- Lazarus: the Shop's Last Bought is now Shopkeeper Said. It shows the game's own answer to your last buy, sale or appraisal in that shop, on both the Buy and Sell tabs.
- Lazarus: the Shop's Sell list says "No shop here" in a room without a shop, instead of offering Sell and Appraise.
- The character list now shows a character's place among the Heroes as "4th on the Heroes list".
- Loop cards now count the monsters a leader brings along, so some bandit and orc loops show more monsters.
- A loop that has to pass through a boss's room with Skip the Boss ticked now walks on along its lap when the boss shows up, instead of going back and forth.
- The help page's FAQ, Game and Client tags are readable again on the light Vellum style.
- Lazarus on a tablet held upright: Chat now stands beside the open tab, so the game text gets about twice the height it had.
- The run line no longer leads with the last trip's "Done:" note while a path runs; what is running comes first.
- With Skip the Boss ticked, Castle and Inner Sanctum loops no longer stop at a lever behind the boss's room; the card shows the shorter lap.
- On the light Vellum look, the LazarusMUD banner is now clear with Reduce Motion on, and its spotlight shines gold instead of fading into the page.
- Auto-combat, loops and Travel no longer lose a round after a heal, buff or light cast in a fight: the attack is typed together with the spell.
- Auto-Combat and Travel attack the next monster right after a kill, even on a slow connection.
- Auto-Combat, Travel and saved paths no longer repeat an attack the game refuses three times at once: they try once a round, then stop as before.
- The command field's text no longer sits on its border in the Lazarus look.
- The gray mark by a shop, bank or training hall's name now explains itself on hover, or on a tap on a phone.
- Screen readers now read the name of every field on the Original interface's character creation and training screen.
- In a training hall, the Lazarus Shop tab is now a Training page: level, experience, CP, coins and price, with Train and Train Stats buttons.
- Console: if the restart after a Who Can Play switch fails, the card now shows Restart Again until it succeeds.
- A game server given less memory than the default no longer stops while it builds the map and Travel data. The build takes a smaller share there, and one that does not fit is tried again while the game stays up.
- The map and Travel data build needs about a third of the memory it did, and its memory limit now grows with the world. The console's Game Server card warns when a world has more rooms than the game server's memory holds, and the editor's Publish Preview says so before a draft takes the world past it.
- Console: headings, table heads, fold names, field labels and the remaining buttons are in Title Case (Test Connection, Back Up Now, Make Live and others).
- Lazarus: Settings, Look has a Pages choice (Light, Slate, Dark) in place of the Dark Mode switch. Slate is the dark look you had; Dark is a new near-black look.
- A loop no longer stands still under a monster its weapon can't hurt when that monster is hitting from out of sight: it walks on, as it does for one it can see. A loop waiting to open a fight that has sent nothing for fifteen seconds now walks on instead of standing there.
- Travel's Nearby and For You no longer offers a loop your character has outgrown (one behind a door for lower levels), which could not be started.
- Travel's loop lists no longer show steps to a loop your character has outgrown; the row says "no route, above its levels" and is hidden unless you tick Show Loops With No Route.
- Lazarus, Slate pages: dim words are easier to read (private messages, party ranks, the target's health, Automation's small print).
- Settings, Look: the App Icon choices show at once on a phone.
- A loop your character has outgrown now shows the levels it is for in Travel's lists, such as "no route, levels 1–10".
- A party leader moved away from a door its party was working now tells the members to stop, as it does when it gives the door up.
- The game page opens sooner after you sign in or reload.
- When your connection drops without warning, the game notices within about 3 seconds and reconnects, instead of sitting frozen for up to 25.
- When your connection goes silent without closing, the game shows Reconnecting within about 6 seconds, instead of looking live for up to 25.
- When your connection goes dead without closing, the game reconnects by itself within about 6 seconds, instead of showing Reconnecting for up to 25.
- A connection that drops out for half a minute no longer shows Connection Lost: the game tries again for 40 seconds before it asks you to reconnect.
- After a short connection drop the game is back within a few seconds of your connection returning, not up to eight.
- Auto-Combat now lights a torch or lantern you carry when a room is too dark to see and no light spell is ready.
- The Realm lists on the character page refresh as soon as you come back to the tab.
- Wealth in the Session panel now counts coins your party shares with you, less what you share out.
- Opening the keyboard on a tablet or phone no longer switches the screen to another layout.
- Lazarus on a tablet: with the keyboard open, the game text gets most of the screen; your tabs, Chat and keys return when it closes.
- When armour stops a thrown shuriken, knife, chakram or hammer, the fight text now reads properly, both for the thrower and for everyone else in the room.
- The character creation screen now explains the Lawful choice in clearer words.
- Travel no longer lists small loops of eight rooms or fewer that make few monsters.
- When a caster runs too low on mana for the first spell under Attack Spells, automation now casts the next one on the list that the mana covers. Before, it went straight to the weapon. For the old way, keep one spell on the list.
- A caster whose Attack Spells list was empty now casts every attack spell it knows, costliest first. For the weapon only, remove the spells under Attack Spells or choose Solo Melee.
- A caster now casts a heal that is due, its own or a party member's, before the attack spell that would open a fight. Before, the heal came a round later.
- Loops go to train even in a room that is never clear of monsters. Bots now train, bank and spend their points.
- The Caster preset no longer lists spells that go on a monster, such as slow, among the buffs to keep up.
- With Cure in Fights Too on, a caster now cures itself before the attack spell that would open a fight. Before, the cure came a round later.
- In a room that never clears of monsters, a loop now stops between fights to pick up coins and loot, and leaves for the bank or shop when your settings call for it.
- Travel's search lists names where your words start a word first, so "rat run" no longer puts the Ancient Ruin loop above a rat loop.
- Travel lights your next torch when the last one burns out, also on a loop with a single dark room.
- Travel has a cave worm loop in the Silvermere sewers. Suggested now counts the time to fight and rest when it puts loops in order.
- Suggested offers easier loops to a Mage, Priest, or Druid.
- A character with mana now keeps up its defensive spells, rests for mana, and leaves fights earlier by default. Settings you changed stay as they are.
- Suggested loops put those too hard for your level last.
- Travel leaves the desert heat before resting, unless you carry something that guards you or no safe room is in reach.
- Travel no longer stops in rooms that hurt you when a safe room is further off.
- Travel now keeps your saves in My Places and My Loops. Save This Place names the room you are in or one on the map.
- Settings no longer shows a version number.
- The action bar key editor now has a Close button.
- On a phone, the numbers in My Heals line up with the first line of each heal.
- The key editor, Give and the Automation pickers now list what you carry without sending an inventory command.
- Restock At, on each item a loop picks up, sets how few you have left when the loop goes to buy more.

For sysops:
- With more than 65 players connected at once, monsters now appear in every player's area, and a gang leader can promote or demote a member who connected after the 65th.
- Deleting every character (wipe --all) now also makes browsers forget the settings they kept for the old characters, as Reset World does.
- The build check (scripts/prod-smoke.sh) works on a fresh download.
- On Windows, the console install stops with a clear message when another program uses its port.
- On Windows, the console and the watchdog start again by themselves after a crash. Run both install scripts again to get all of it.
- Bots under level 4 now take turns in the starting area, a few at a time, because it has few monsters. The console's Bots page shows "Waiting for a turn" for the others.
- A bot's rest now runs on through a game server restart, so bots no longer all come back at once.
- On Windows, the daily off-site copy replaces a world backup whose copy was cut short.
- The importer can add the Lawful page's own words from your text files, also to a world you already have.
- An open console page no longer writes to the player database each time it asks the game who is playing.
- Moving to a new backup key works while the game is running on a computer that still holds the old key file.
- A restore of an encrypted backup says why when the console's folder has too long a path, instead of a system error.
- A Linux computer can now pull your server's backups every day, as a Mac already could.
- The installer now offers to install git, Node.js, or pnpm if one is missing. It shows the command and asks first. On a computer without Node.js, start with `deploy/get-tools.sh` (Mac, Linux) or `deploy\windows\get-tools.ps1` (Windows).

## v0.1.50

For players:
- Lazarus is now the interface you start with. If you chose Original before, you keep Original. You can switch in Settings, under Look, at any time.
- The large map now asks you first when a trip has a drop, a jump or a dark room.
- A stat spell now stays in effect when you sign out and back in, and your stats return to normal when it ends.
- In Lazarus on a phone held sideways, alerts from your other characters now show. Before, they stayed out of sight.
- The alert that a character has stopped following now goes away once it follows that leader again.
- Magic that teleports a whole party, such as the desert sandstorm, now takes the party along. Before, it took one character and left the others.
- On a trip, a party leader now waits for a member who was left behind, or goes back for them. When it can't tell, it asks you.
- When a sysop changes a spell while it is running on you, its end now takes off exactly what it gave you.
- Help and the Manual have a Back button that returns to the previous page. Close now shows an X instead of an arrow.
- With Heal Party Members on, a healer now also heals a party member knocked out in the same room, so the party waits less.
- When your party waits on a knocked-out member, everyone waiting now gets a warning before the game logs them out for inactivity.
- The Healing settings and the manual now say how your own poison is cured: by a cure spell with Heal With Spells on, or by a Cure Item. The death chapter now says which gear the client remembers and how many coins Pick Up All takes.
- The auto-combat manual and its settings now say which monsters it fights, when it moves you in a party, and which spells and items it uses in a fight.
- A party member in another room is no longer told its leader was knocked down; the leader comes back for them once up.
- With Heal With Spells off, automation casts no cures on party members either; as leader it asks another member to cure.
- The Paths and Loops chapter and the Automation hints for item pickups and Bank Coins now say what loops do, from danger dots to traps in a party.
- A party member who leaves or is put out of the party shortly before the leader is knocked down is no longer invited back.
- The world editor's History names who approved a publish, when someone did.
- Going somewhere from the large map now stops a saved path that is running, as Travel's Start does.
- On a phone held sideways, alerts now sit over the game text instead of covering the exits.
- In the Lazarus book held sideways on a phone, the Notices bell and its count stay on the screen.
- In the Lazarus book the place's name and your target's name always show whole, and a key for a typed command shows its word.
- On a computer, the top line of the book no longer cuts your character's name, race and class or the event's name short; it wraps instead.
- On a phone, while you travel, the run line always says whether Auto-Combat is on or off.
- In the Lazarus book on a computer, Tab from the command line now goes to the top of the page next, not through every tab and Chat control first.
- In the Lazarus book during a trip, the run line now shows the whole place name; short of space, its buttons move to their own row.
- Lazarus on a phone: a long place name in the head keeps two lines, then sets smaller, never three full-size lines.
- In Dark Mode, the book's exit keys on a tablet are easy to read again.
- On a phone, the run line now shows resting, steps left and low-healing warnings ahead of the lap and other plain notes.
- In Lazarus on a computer, Hide puts Chat away; a Chat button with the new-line count brings it back.
- Testers using the debug link now see the Stream Tap in the Lazarus interface too.
- On an installed phone app, the top of the Lazarus screen is no longer hidden under the status strip.
- In Lazarus, a caster whose maximum mana is zero still sees the Mana bar, as in Original.
- A refused email no longer writes the full address into the server log or the console's mail problems.
- After a password recovery, signing in with the new password works at once, every time.
- Help now says client instead of app, and three answers drop timings the game never shows.
- The Help answers on sneaking, backstab, the empty map and Autopilot now match how the game and the client behave.
- Loops skip long stretches of rooms where nothing ever appears: 73 laps are shorter, one lake loop from 598 steps to 228.
- Auto-Combat chooses the Backstab Weapon again for backstabs once you carry it again, without a restart.
- Travel now warns an evil character about town guards, and a loop's danger level counts the guards that would attack it.
- Help and the Manual take less of the screen on a phone held sideways.
- Under the Lazarus interface, Settings now says the Theme choice applies to the Original interface.
- Actions now fill in your name, his or her, and him or her wherever their text asks for them.
- A loop's hint now names the alignment a way in needs, where it said a stat.
- On light pages the LazarusMUD banner keeps its bright, colourful letters, each edged in a thin dark outline, instead of flat dark blocks.
- With several characters open in one page, Esc, Find, invites, away pop-ups and offline cards now act for their own character.
- A trip to a place no longer stops at its first fight when your Fight Weapon is gone: it fights with what is in hand and says so. A loop still stops.
- The Few Monsters tag on a loop now goes by what one character walking it meets, so more thin loops carry it.
- The Suggested order of loops now ranks them by the experience one character can earn on a lap, so long loops of ordinary rooms no longer jump the list.
- A loop made mostly of lairs no longer shows more monsters a minute than one character can meet.
- A loop with two or more bosses has Choose Bosses beside Skip the Boss: tick the bosses you want to fight, and the loop skips the rest.
- A loop whose rooms can roll a one-of-a-kind monster no longer counts that monster's share in its monsters a minute.

For sysops:
- The admin console has Test tools on each character. Move it to another room, give it items, or teach it spells.
- Test tools also set a character's stats, mana and evil points, list its abilities, and spawn a monster in a room.
- The setup guide now matches what the installer, the console, and the watchdog do, in the 22 places where it was wrong.
- The console's help, hints and result lines now match what the game server does, in the places where they were wrong.
- The console's Domain page can now move your game from your own computer to the internet and back, without running the installer again.
- The builder names every ability by what it does, groups them, and explains each one in the words of the record you are editing.

## v0.1.49

For sysops:
- Wiping an offline character puts its limited items back in the world's supply, as wiping one online already did.
- Reset world on the Danger zone restarts the game server and puts the world back as on its first start. Accounts, settings and your published world stay, and a backup is made first.
- The hint under each box in the console no longer touches the box.
- Wiping a character now also removes the evil points kept for the player's next character. Kept experience stays.
- Changing the server's world is now safe against a power cut. The next start runs the old game or the new world, never a mix.
- A restore that is cut short by a crash or power loss now finishes, or changes nothing, when the game server next starts.
- The Linux uninstall script now keeps Docker images, networks and volumes that something else on the computer uses, and says why.
- The Linux uninstall script's --everything now keeps release files, pnpm downloads and Docker settings that something else may use, and says how to clear them.
- Remote access and Remote builders now work when the server runs on a Mac or Windows computer. Run the installer again to get them.
- On Mac and Windows hosts, another program on the computer can no longer read or act through the admin console's connection to the game.

For players:
- In Lazarus, the Party view no longer hides its actions in a menu. Your own card has your rank and a button to leave or disband. Press a name under Invite to Party to invite that player.
- Trips, errands and loops now go around rooms where a monster can kill you in one round. Untick Go Around Deadly Rooms to take the short way.
- The map's skull, shop and bank letters are easy to read in Dark Mode, and the skull is bigger.
