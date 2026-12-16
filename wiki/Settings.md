Applies to version: `14.606.3` and later.
## Additional Automated Rules (default none selected)
Select each automation independently. Saved Boolean Expanded Conditions and Heavy settings are migrated once to the selection. Existing selections, including an empty selection, are preserved.
- `Dodging`: Attacker disadvantage when the target can see the attacker, can move, and is not incapacitated. With Hiding automation enabled, attacks from a Hiding attacker against an eligible dodger offer “Is the attacker hidden from the dodger?” The box starts checked unless Blindsight or Truesight detects the attacker. Checking the box removes Dodge's attack disadvantage.
  On a Dexterity save where native Dodge would grant advantage, a Hiding source offers “Is the source of the save hidden from the dodger?” when Hiding automation is enabled. The box starts checked if the dodger cannot see the source. Checking it removes only Dodge's advantage.
- `Hiding`: Advantage on attacks, disadvantage for attackers, and initiative advantage under modern rules.
- `Raging`: Spellcasting restrictions, following the Item Use Rules setting.
- `Underwater Combat`: Underwater weapon attack restrictions.
- `Heavy`: Under legacy rules, disadvantage for Tiny or Small actors. Under modern rules, disadvantage for melee weapon attacks with Strength below 13 or ranged weapon attacks with Dexterity below 13.

## Environmental Hazards (default off)
- `Burning`: A burning creature or object takes 1d4 Fire damage at the start of each of its turns.
- `Suffocating`:  A suffocating creature gains 1 Exhaustion level at the end of each of its turns.

## Armor automation (default off)
- Ability Checks, Saves and Attack Rolls for (STR || DEX) based rolls, if the Actor is not proficient in the equipped suit of Armor.
- Imposes disadvantage on Stealth checks when the relevant property of the Armor is selected.
  - From dnd5e v3.1.2 onwards, any Equipment type Item can impose stealth disadvantage too, not only suits of armor.

## Automate range checks (default none selected)
* `Melee diagonal reach`: All adjacent squares count as within reach no matter the diagonal rules.
* `Melee out of range`: Melee attacks further than weapon reach fail.
* `Ranged long disadvantage`: Ranged attacks beyond short range but within long range have disadvantage.
* `Ranged out of range`: Ranged attacks beyond long range fail.
* `Ranged nearby foes`: Hostiles adjacent to attacker impose disadvantage on ranged attacks.
* Special item or features:
  * `Crossbow Expert` (Ignores Nearby Foe disadvantage). To use add on the Actor, either:
    * AE with a `flags.automated-conditions-5e.crossbowExpert | Override | 1` or
    * Item named Crossbow Expert
  * `Sharpshooter` flag (Ignore Long Range disadvantage). To use add on the Actor, either:
    * AE with a `flags.automated-conditions-5e.sharpShooter | Override | 1` or
    * Item named Sharpshooter

## Show AC5e tooltips for both Roll Dialog and Chat messages or any combination of these (default both).

## Exhaustion automation (default on)
- Automates only 5e `legacy` exhaustion rules.

## Encumbrance automation (default off)
Dnd5e v3.x system offers a setting for Encumbrance rules. If that is set to Variant, and you turn this AC5e setting on, ability checks, attack rolls, and saving throws that use Strength, Dexterity, or Constitution will have disadvantage.

## Targeting options (default From source only)
When 0 or more than 1 targets are selected, AC5e will not be able by default to calculate correctly advantageMode/damageMode for Attack Rolls, and this is done based on the first of the game.user.targets only. There is now a setting for the GM to decide how AC5e will deal with targeting and rolling an Attack or Damage, or try to Use an Item that has an attack and Target any of the Individual target options in its details tab. The options are as follows:
- `Use only source actor conditions`: The advantageMode/damageMode will be calculated based on effects/conditions etc on the Source actor only (default option),
- `Cancel roll silently`: Will cancel the incoming Roll or Item use! (Use with caution).
- `Cancel roll with warning`: Will cancel the incoming Roll or Item use and display a warning!

## Show tokenless actor warning (default enabled)
A Boolean world setting to show a warning when rolling from a token-less actor (rolling from sidebar actors is not yet fully supported).

## For D&D5e v3.1+
Conditions affecting concentration saving throws.
- Exhaustion 3-5 applies disadvantage.
- Heavy Encumbrance applies disadvantage.
- War Caster named Item applies advantage.

## Hidden settings (API only)
These are internal AC5e settings (`config: false`) and are not shown in the UI.

### Show only D&D5E statuses (internal toggle)
Setting key: `displayOnly5eStatuses`

```js
await game.settings.set("automated-conditions-5e", "displayOnly5eStatuses", true);
await game.settings.set("automated-conditions-5e", "displayOnly5eStatuses", false);
```
