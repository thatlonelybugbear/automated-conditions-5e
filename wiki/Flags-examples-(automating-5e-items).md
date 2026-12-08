## Table of Contents

Examples include AC5E `v14.605.2+` features. Older syntax variants are labelled where applicable.

- [Assassinate 2024](#assassinate-2024)
- [Aura of Protection](#aura-of-protection)
- [Blood Frenzy](#blood-frenzy)
- [Bloodied Frenzy](#bloodied-frenzy)
- [Bugbear's Surprise Attack](#bugbears-surprise-attack)
- [Charger (incomplete)](#charger-incomplete)
- [Cloak of Flies](#cloak-of-flies)
- [Conjuration Adept (Persistent Conjuration)](#conjuration-adept-persistent-conjuration)
- [Danger Sense 2024](#danger-sense-2024)
- [Disciple of Life 2014](#disciple-of-life-2014)
- [Divine Fury](#divine-fury)
- [Divine Smite 2014](#divine-smite-2014)
- [Divine Smite 2024](#divine-smite-2024)
- [Dwarven Resilience 2014](#dwarven-resilience-2014)
- [Dwarven Resilience 2024](#dwarven-resilience-2024)
- [Great Weapon Fighting 2024](#great-weapon-fighting-2024)
- [Healer feat 2024](#healer-feat-2024)
- [Hexblade's Curse](#hexblades-curse)
- [Hunter's Mark 2024](#hunters-mark-2024)
- [Lantern of Revealing](#lantern-of-revealing)
- [Magic Resistance](#magic-resistance)
- [Pack Tactics](#pack-tactics)
- [Potent Spellcasting](#potent-spellcasting)
- [Protection from Evil and Good](#protection-from-evil-and-good)
- [Sure Footed](#sure-footed)
- [Thrown Weapon Fighting Style](#thrown-weapon-fighting-style)
- [True Strike 2024](#true-strike-2024)
- [Venomous Strike](#venomous-strike)
- [Random Examples of Functionality](#random-examples-of-functionality)
  - [Aura of Save Disadvantage](#aura-of-save-disadvantage)
- [New Syntax Examples](#new-syntax-examples)
- [Enforced Roll Mode](#enforced-roll-mode)
- [Modified Save DC](#modified-save-dc)
<hr>

> Use **AC5E** mode for module flag changes on D&D5e v6, otherwise **CUSTOM**.

## Assassinate 2024

Add these three changes. The initiative change uses dnd5e's native roll mode; the extra damage requires your Sneak Attack opt-in to use `optinId=sneak-attack`.

```
// Initiative advantage (dnd5e 5.0+)
key: system.attributes.init.roll.mode
mode: Add
value: 1

// Surprising Strikes: attack advantage before the target's first turn
key: flags.automated-conditions-5e.attack.advantage

value: combat.active && combat.round === 1 && opponentActor.combatTurn > combat.turn

// Surprising Strikes: extra damage with Sneak Attack in the first round
key: flags.automated-conditions-5e.damage.bonus

value: bonus=rollingActor.classes.rogue.levels; combat.active && combat.round === 1 && optinSelected['sneak-attack']
```

## Aura of Protection

### AC5e 14.610.1 and later

```
key: flags.automated-conditions-5e.aura.save.bonus

value: bonus=max(1, auraActor.abilities.cha.mod); radius=((auraActor.classes?.paladin?.levels ?? 0) < 18 ? 10 : 30); allies; singleAura; includeSelf; !auraActor.statuses.incapacitated;
```

### Before AC5e 14.610.1

Omit the parentheses around the full radius expression. AC5e wraps the expression internally, and older versions could skip a conditional inside the extra pair.

```
key: flags.automated-conditions-5e.aura.save.bonus

value: bonus=max(1, auraActor.abilities.cha.mod); radius=auraActor.classes.paladin.levels < 18 ? 10 : 30; allies; singleAura; includeSelf; !auraActor.statuses.incapacitated;
```

## Blood Frenzy

```
key: flags.automated-conditions-5e.attack.advantage

value: opponentActor.attributes.hp.pct < 100
```

## Bloodied Frenzy

```
//entry one
key: flags.automated-conditions-5e.attack.advantage

value: rollingActor.statuses.bloodied || rollingActor.attributes.hp.pct <= 50

//entry two
key: flags.automated-conditions-5e.save.advantage

value: rollingActor.statuses.bloodied || rollingActor.attributes.hp.pct <= 50
```

## Bugbear's Surprise Attack

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=2d6; hasAttack && combat.round === 1 && rollingActor.combatTurn < opponentActor.combatTurn
```

## Charger (incomplete)

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=1d8; actionType.mwak && movementLastSegment >= 10; oncePerTurn
```

## Cloak of Flies

Needs two active effects

```
=== Effect 1 ===
key: flags.automated-conditions-5e.check.disadvantage

value: ability.cha && !skill.itm

=== Effect 2 ===
key: flags.automated-conditions-5e.check.advantage

value: ability.cha && skill.itm
```

## Conjuration Adept (Persistent Conjuration)

Requires AC5E v14.606.4.5+. Add this change to an effect on the feat and enable **Apply to Actor**. This example uses Wisdom; replace `wis` with `int` or `cha` to match the ability score increased by the feat.

```text
key: flags.automated-conditions-5e.concentration.bonus
mode: AC5E
value: bonus=rollingActor.abilities.wis.mod; ac5e.hasItem(rollingActor.uuid, null, { type: 'spell', concentrating: true, school: 'con' })
```

The condition checks all currently concentrated items. If your rules allow simultaneous concentration on spells of different schools, it grants the bonus to any concentration save while a Conjuration spell is active; it does not identify which spell the save maintains.

## Danger Sense 2024

The 2014 version additionally requires an effect you can see and does not work while Blinded or Deafened.

```
key: flags.automated-conditions-5e.save.advantage

value: ability.dex && !rollingActor.statuses.incapacitated
```

## Disciple of Life 2014

For the 2024 version, the spell must be cast with a spell slot, and the extra healing applies only on the turn of casting. The example below does not enforce those 2024 restrictions.

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=2 + castingLevel; isSpell && defaultDamageType.healing //pre v14.533.11
value: bonus=2 + castingLevel; isHeal && isSpell && defaultDamageType.healing //v14.533.11+
```

## Divine Fury

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=1d6 + floor(rollingActor.classes.barbarian.levels / 2)[necrotic, radiant]; oncePerTurn; isTurn && (unarmed || weapon)
```

## Divine Smite 2014

```
// v14.605.2+
key: flags.automated-conditions-5e.damage.bonus

value: bonus=((opponentActor.creatureType.includes('fiend') || opponentActor.creatureType.includes('undead')) ? (2 + optinScale) : (1 + optinScale))d8[radiant]; usesCount=spell[slot,pact], { min: 1, max: 4, step: 1 }; name=Divine Smite; optinId=divine-smite; optin; mwak && !unarmed;
```

## Divine Smite 2024

This opt-in automates damage and slot consumption. `oncePerTurn` and `rollingActor.isTurn` restrict its timing; the Bonus Action cost and other spellcasting restrictions must be handled separately.

```
// v14.605.2+
key: flags.automated-conditions-5e.damage.bonus

value: bonus=((opponentActor.creatureType.includes('fiend') || opponentActor.creatureType.includes('undead')) ? (2 + optinScale) : (1 + optinScale))d8[radiant]; usesCount=spell[slot,pact], { min: 1, max: 9, step: 1 }; name=Divine Smite; optinId=divine-smite; oncePerTurn; optin; mwak && rollingActor.isTurn;
```

## Dwarven Resilience 2014

This example covers saves against poison when the activity exposes Poison damage or the Poisoned condition. Configure Poison damage resistance on the actor separately.

```text
key: flags.automated-conditions-5e.save.advantage
mode: AC5E
value: riderStatuses.poisoned || damageTypes.poison
```

## Dwarven Resilience 2024

This example covers saves to avoid or end the Poisoned condition when that condition is supplied in `riderStatuses`. Configure Poison damage resistance on the actor separately. The 2014 version also grants advantage on saves against poison that only deals damage.

```
key: flags.automated-conditions-5e.save.advantage

value: riderStatuses.poisoned
```

## Great Weapon Fighting 2024

```
key: flags.automated-conditions-5e.damage.modifier

value: modifier=min3;twoHanded && mwak
```

## Healer feat 2024

This example covers the Healing Rerolls benefit for spells. Battle Medic healing requires separate configuration. The 2014 feat does not grant this spell-healing reroll benefit.

```
key: flags.automated-conditions-5e.damage.modifier

value: modifier=r1;healing && isSpell //pre v14.533.11
value: modifier=r1;isHeal && healing && isSpell //v14.533.11+
```

## Hexblade's Curse

```
key: flags.automated-conditions-5e.grants.attack.criticalThreshold
value: set=19; effectOriginTokenId === tokenId

key: flags.automated-conditions-5e.grants.damage.bonus
value: bonus=rollingActor.attributes.prof; effectOriginTokenId === tokenId;
```

## Hunter's Mark 2024

The example uses the 2024 spell's Force damage. It automates the marked-target damage bonus; casting, Concentration, and moving the mark are handled separately.

```
key: flags.automated-conditions-5e.grants.damage.bonus

value: bonus=1d6[force]; effectOriginTokenId === tokenId && hasAttack;

setup: Activity applies an Active Effect on a target, then the source actor can get a bonus to damage rolls against their mark!
```

## Lantern of Revealing

```
key: flags.automated-conditions-5e.aura.noInvisible

value: radius=30
```

## Magic Resistance

```
key: flags.automated-conditions-5e.save.advantage

value: mgc
```

## Pack Tactics

```
key: flags.automated-conditions-5e.attack.advantage

value: checkNearby(opponentId, 'different', 5, {count:(distance <= 5 ? 2 : 1)})
```

## Potent Spellcasting

```
key: flags.automated-conditions-5e.damage.bonus

//pre D&D5e v5.3
value: bonus=rollingActor.abilities.wis.mod; item.sourceClass === 'cleric' && isCantrip;

//post D&D5e v5.3
value: bonus=rollingActor.abilities.wis.mod; item.classIdentifier === 'cleric' && isCantrip;
```

## Protection from Evil and Good

```
key: flags.automated-conditions-5e.grants.attack.disadvantage

value: ['aberration', 'celestial', 'elemental', 'fey', 'fiend', 'undead'].some(type => rollingActor.creatureType.includes(type));
```

## Sure Footed

```
key: flags.automated-conditions-5e.save.advantage

Either - value: riderStatuses.prone && ['dex', 'str'].some(a=>ability[a]);
Or - value: riderStatuses.prone && ['dex', 'str'].includes(options.ability);
```

## Thrown Weapon Fighting Style by @Michael

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=2; activity.attackMode.includes('thrown');
```

## True Strike 2024

Use these three Active Effect changes on an automated True Strike effect. Selecting the attack opt-in uses the activity's spellcasting ability, or the actor's primary spellcasting ability when the activity does not provide one. The damage bonus then applies automatically, while the damage-type choice remains optional.

```
//change row 0
key: flags.automated-conditions-5e.abilityOverride

value: override=spellcasting; optinId=true-strike-0; optin; oncePerRound; name=True Strike; weapon

//change row 1
key: flags.automated-conditions-5e.damage.typeOverride

value: override=radiant; name=Radiant Damage Override; optinId=true-strike-1; optin; optinSelected['true-strike-0']

//change row 2
key: flags.automated-conditions-5e.damage.bonus

value: bonus=(rollingActor.details.level >= 17 ? 3 : (rollingActor.details.level >= 11 ? 2 : 1))d6[radiant]; optinSelected['true-strike-0'] && rollingActor.details.level >= 5
```

## Venomous Strike

This is a custom damage-part targeting example, not an implementation of the 2024 Assassin's Envenom Weapons feature. Adjust the fixed Sneak Attack dice and eligibility to suit the actor.

Use this with an opted-in Sneak Attack bonus. Selecting Venomous Strike moves only the selected Sneak Attack dice into a poison synthetic damage part and upgrades those dice from d6 to d8.

```
//change row 0
key: flags.automated-conditions-5e.damage.bonus

value: bonus=8d6; optinId=sneak-attack; optin; name=Sneak Attack

//change row 1
key: flags.automated-conditions-5e.damage.typeOverride

value: override=poison; optinId=venomous-strike-1; addTo=optin(sneak-attack); optin; optinSelected['sneak-attack']; name=Venomous Strike

//change row 2
key: flags.automated-conditions-5e.damage.diceUpgrade

value: bonus=1; addTo=optin(sneak-attack); optinSelected['venomous-strike-1']
```

From `14.533.14` onward, prefer `damage.modifyDenomination` for new effects:

```
key: flags.automated-conditions-5e.damage.modifyDenomination

value: modify=1; addTo=optin(sneak-attack); optinSelected['venomous-strike-1']
```

## Random Examples of Functionality

### Aura of save disadvantage

If an enemy creature within 60 units of distance rolls a save associated with an activity doing Fire or Radiant damage, they get disadvantage;

```
key: flags.automated-conditions-5e.aura.save.disadvantage

value: radius=60; enemies; ['fire', 'radiant'].some(d=>damageTypes[d])
//or
value: radius=60; enemies; fire; radiant;
```

## New Syntax Examples (v13.5250.5)

### Range override using the shared `range` flag

```
key: flags.automated-conditions-5e.range

value: short=120; noLongDisadvantage
```

### Optional attack bonus with cadence and custom text

```
key: flags.automated-conditions-5e.attack.bonus

value: bonus=2; optin; oncePerTurn; name=Precise Strike; description=Add +2 to the attack roll.
```

### Damage bonus targeted by damage type

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=2d6[acid]; addTo=fire;
```

### Bonus damage with multiple offered types

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=1d4[fire, lightning, thunder];
```

### Override a base damage part to a single type

```
key: flags.automated-conditions-5e.damage.typeOverride

value: override=fire;
```

### Override a base damage part to a selected type from multiple options

```
key: flags.automated-conditions-5e.damage.typeOverride

value: override=fire, lightning, thunder; addTo=fire;
```

Notes:

- Use `addTo=base` to target base/native damage parts, or `addTo=bonus` to target synthetic bonus rolls.
- Use `addTo=optin(identifier)` to target a specific opted-in bonus damage part, as shown in Venomous Strike.
- `set=...` is still supported for backwards compatibility, but `override=...` is the preferred syntax.

### Extra dice multiplier on matching damage types

```
key: flags.automated-conditions-5e.damage.extraDice

value: bonus=^2; addTo=fire;
```

### Crit-only extra dice multiplier that scales with the base dice term

```
key: flags.automated-conditions-5e.damage.extraDice

value: criticalStatic; bonus=x2;
```

### Localized critical on damage

```
key: flags.automated-conditions-5e.damage.critical

value: optin; addTo=fire; name=Critical Fire;
```

### Finishing blow death-fail pressure with partial capped consume

```
key: flags.automated-conditions-5e.damage.bonus

value: bonus=info; usesCount=death.fail,(isCritical ? 2 : 1); partialConsume; name=Finishing Blow; opponentActor.attributes.hp.value === 0 && opponentActor.statuses.unconscious;
```

### Chance-gated use fail

```
key: flags.automated-conditions-5e.use.fail

value: chance=25; rollingActor.effects.some(e => e.name === "Dazed"); description=Reaction disrupted.
```

### Actor update instruction

This example will not respect damage types currently, but showcases the idea of an informational entry that applies an actor update instruction on use, which could be used for things like a monster's reactive damage trait that reduces the attacker's HP when triggered.

```
key: flags.automated-conditions-5e.grants.damage.info

value: update=rollingActor.hp,-3d6; name=Heated Body; description=A creature that hits it with a melee attack while within 5 feet of it takes 10 (3d6) fire damage;
```

## Enforced Roll Mode

### Force advantage from an informational entry

```
key: flags.automated-conditions-5e.attack.info

value: enforceMode=advantage; name=Steady Aim;
```

### Force normal mode after other d20-state calculations

```
key: flags.automated-conditions-5e.save.info

value: enforceMode=normal; name=Unshakable Focus;
```

Notes:

- `enforceMode` belongs in the Active Effect value field.
- Accepted values are `advantage`, `disadvantage`, `normal`, plus short aliases `adv`, `dis`, `norm`.
- When `enforceMode` wins, overridden pure d20-state entries do not consume `once`, cadence, or `usesCount`.

## Modified Save DC

### Increase save DC by 2

```
key: flags.automated-conditions-5e.save.modifyDC

value: bonus=2;
```

Behavior:

- For save/check activities, AC5E applies the DC change during activity use so the created chat message already shows the resolved DC.
- This does not create duplicate DC buttons on the chat card. AC5E rewrites the normal save/check button to the final resolved DC.

### Set save DC to a fixed value when a condition matches

```
key: flags.automated-conditions-5e.save.modifyDC

value: set=17; rollingActor.attributes.hp.pct < 50;
```

### Optional save DC increase chosen in the usage dialog

```
key: flags.automated-conditions-5e.save.modifyDC

value: bonus=15; optin; isSpell; name=New Effect;
```

Notes:

- For save/check activities, `optin` `modifyDC` entries are selected in D&D 5e's normal usage dialog.
- They are not shown again in the later save/check roll configuration dialog.
- The usage dialog `Cast Spell` button and the final activity-card DC button both show AC5E tooltip attribution for the resolved DC change.

MidiQOL note:

- AC5E updates the visible MidiQOL save/check item-card DC label after final `modifyDC` resolution.
- If one shared card represents mixed per-target modified DCs, the visible label is marked as `DC X (*)` and the per-target attribution tooltip shows the detailed source.
