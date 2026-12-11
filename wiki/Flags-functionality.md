# Automated Conditions 5e: Roll Flags Guide

Applies to version: `14.610.1`

AC5e processes Active Effects with relevant module flags. If the effect's condition evaluates to `true`, it alters the relevant roll accordingly.

> 💡 Using in console `ac5e.logEvaluationData = true` outputs the available evaluation data in console after creation. A quick way to familiarize yourselves with what is available to use!

---

## Flag Types

### `flags.automated-conditions-5e.ACTIONTYPE.MODE`

Affects **rolls made by the actor** who has an Active effect with this flag.

Short alias is also accepted: `flags.ac5e.ACTIONTYPE.MODE`.

`d20` is a valid ACTIONTYPE for d20 roll families. It covers attack, check (+initiative), save (+concentration/death), but not damage or Hit Dice rolls.

Since v14.606.4.5, BM5E-generated Damage and Heal activities with `activity.flags.bm5e.disallowRecipientBonuses === true` skip outgoing AC5E damage/healing bonus and condition evaluation in the native DamageRoll pipeline, including dialog reevaluation. The exclusion requires the explicit boolean `true`; the presence of `flags.bm5e` alone does not enable it. Activity use, consumption, normal hook cancellation, target defenses, and healing-received adjustments retain their normal handling. Checks, saves, and attacks retain normal recipient modifiers.

These excluded activities retain AC5E button coloring and dialog/chat tooltips, subject to your display settings. A generic `BM5e Overtime: Activity name` attribution, without an `Info:` prefix, identifies the activity without evaluating outgoing bonuses or conditions.

---

### `flags.automated-conditions-5e.aura.ACTIONTYPE.MODE`

Affects **rolls made by other actors** whose token is within range of the source token.

#### Required:
- `radius=10;` — Sets the aura range in grid units.

#### Optional:
- `singleAura;` – Only one aura of the same name applies. For numeric bonuses, the highest bonus wins. Distance breaks ties.
- `includeSelf;` – Affects the aura source as well.
- `allies;` – Affects only allies of the aura source.
- `enemies;` – Affects only enemies of the aura source.
- `wallsBlock;` - Sight-blocking walls between the aura source and recipient block the aura, even without `radius`. Without a radius, distance is unlimited. The recipient is the rolling actor, or the opponent for `aura.modifyAC`.

If neither `allies` nor `enemies` is used, the aura affects all tokens in range.

---

### `flags.automated-conditions-5e.grants.ACTIONTYPE.MODE`

Affects **rolls made against the actor** (i.e., when the actor is the *target* of the roll).

---

### `flags.automated-conditions-5e.allowEffectApplication`

Controls whether an enabled Active Effect is allowed to be created on an Actor at initial application time.

When DAE is active, AC5E skips this check and leaves effect application to DAE. DAE performs stacking and replacement before AC5E's creation hook, so this flag cannot reliably prevent those operations.

- Evaluated in `preCreateActiveEffect`.
- If the expression evaluates to `false`, AC5E blocks the effect creation.
- If it evaluates to `true`, the effect is created normally.
- On hard evaluation failures, AC5E falls back to system-default behavior (effect creation proceeds).
- The full AC5E sandbox is available. `opponentActor` is the recipient Actor for each application, so `opponentActor.creatureType.includes('undead')` works with multiple targets.
- Token checks use the unlinked Actor's Token or the first active Token for a linked Actor. With multiple linked Tokens, that Token may differ from the selected one.
- Disabled effects and effects created on Items bypass this check. Later edits, enabling, and refreshes of existing effects do not evaluate it again.

Current scope notes:
- This check currently runs only for effect applications that resolve to an origin item context.
- Activity data is not guaranteed in `preCreateActiveEffect` with current dnd5e payloads and may be `null` in the sandbox.
- Cached roll results are matched to the effect's originating chat message and recipient (and activity when available). Without an originating message or matching cached result, roll-result variables are not populated from previous uses.
- Transfer effects and enchantment-style effects are currently excluded from this gate.

---

## How to Use

### Step 1: Choose `ACTIONTYPE`

Replace `ACTIONTYPE` with a roll type to affect:

#### General Types:
- `all`
- `d20`
- `attack`
- `check`
- `damage`
- `save`

#### Specific Types:
- `concentration`
- `death`
- `initiative`
- `hitDie` - Hit Dice healing rolls
- `skill`
- `tool`
- `use` (supported for `fail`)

---

### Step 2: Choose `MODE`

Replace `MODE` with one of the following:

- `advantage` - Grants advantage
- `noAdvantage` - Suppresses advantage
- `disadvantage` - Imposes disadvantage
- `noDisadvantage` - Suppresses disadvantage
  - On Hit Dice rolls, advantage/disadvantage applies to each die using the same dice modifiers as damage rolls. Advantage and disadvantage cancel each other after suppression.
- `critical` - Forces a critical success
  - For damage flags, `addTo=<damageType>` can localize critical application to matching damage parts.
- `noCritical` - Suppresses criticals
- `fumble` - Forces a critical failure  
- `success` - Treats the roll as a success  
- `fail` - Treats the roll as a failure  
- `bonus` - Adds a numeric or calculated bonus  
  - When a ternary is part of a larger formula, group any branch that contains arithmetic with parentheses. For example, `bonus=2 * (distance < 10 ? (mod + 1) : 1)` doubles the entire selected branch.
  - When using `MODE = bonus`, include: `bonus=XXX;` where XXX is:
    - A fixed number (e.g., bonus=2;)
    - A formula, referencing actors via:
      - `@` uses native D&D5e replacement data, e.g., `@abilities.cha.mod`. Use `rollingActor.cha.mod` for an explicit AC5e actor path.
      - `#` or `opponentActor` - e.g., `##attributes.spell.dc` or `opponentActor.concentration.effects.size`
      - `auraActor` - e.g., `auraActor.attributes.ac.value` for any aura related ones.
   - For damage rolls, `bonus=1d6[fire]` adds 1d6 fire damage, and `bonus=2[necrotic]` adds 2 flat necrotic damage, while `bonus=1d6` adds 1d6 damage of the same type as the relevant damage part, and `bonus=1d6[random]` adds 1d6 damage of a random type every time the roll is evaluated.
   - Multi-type inline damage is also supported, for example `bonus=1d4[fire, lightning, thunder]`. AC5E creates a synthetic bonus damage part and D&D 5e's native damage-type dropdown chooses which of the offered types that part will use.
   - For Hit Dice healing, use `flags.automated-conditions-5e.hitDie.bonus` with `bonus=5`, or `bonus=1d6; optin; name=Extra recovery` for an optional bonus. Conditions can restrict the denomination: `bonus=2; hitDieDenomination === 'd8'`.
- `modifier`:
   - Adds `max` or `min` modfiers to **d20 rolls**: `modifier=(rollingActor.attributes.hp.pct > 50 ? min15 : max10)` which will roll `1d20min15` when the rolling actor's health is above 50% and `1d20max10` otherwise
   - Adds [Foundry roll modifiers](https://foundryvtt.com/article/dice-modifiers/) to **damage rolls**.
   - D20 rolls (attacks, checks, saves, and initiative) also support reroll, explosion, keep/drop, and success/failure counting modifiers. `modifier=r9` rerolls an initial result of exactly 9 once; `modifier=r<=9` rerolls an initial result of 9 or lower once; `modifier=rr<=9` keeps rerolling matching results, subject to Foundry's recursion limit. These options are available as pills in the expanded modifier editor, including comparison variants with numeric placeholders.
   - Modifiers affect the primary d20, preserving native advantage/disadvantage and Halfling Lucky. AC5e inserts them before native minimum/maximum limits so Reliable Talent also applies to rerolled results. Optional selections are respected without accumulating duplicate AC5e modifiers.
   - Also applies to **Hit Dice rolls** through `flags.automated-conditions-5e.hitDie.modifier`: `modifier=min3` sets each die's minimum result to 3, `modifier=maximize` maximizes the dice, and `modifier=minimize` minimizes them. These dice modifiers leave the Constitution modifier unchanged.
      - Use `modifier=adv` for damage _advantage_ and `modifier=dis` for _disadvantage_.
      - Since v14.606.4.6, exploding-die caps and triggers can use parenthesized numeric expressions or dotted sandbox references: `modifier=x1=(baseDamage.denomination); addTo=base; isSpell` adds at most one matching die per base dice term when a die rolls its maximum.
      - `modifier=x(baseDamage.number * 2)=baseDamage.denomination; addTo=base; isCritical` resolves the cap and trigger before passing the modifier to Foundry. For base damage of `1d10`, this becomes `x2=10`.
      - Both `x` (recursive explosions) and `xo` (only original dice can trigger) accept these expressions. Resolved caps must be nonnegative integers, and explicit triggers must be positive integers; invalid expressions do not apply a modifier. Existing literal modifiers remain supported.
      - Caps apply independently to each dice term and each damage roll. These modifiers do not track a once-per-spell limit across multiple parts or repeated damage rolls.
- `extraDice` - Adds or multiplies dice count on damage terms.
   - Use `bonus=Number` to add dice count, for example `bonus=2` on `1d8` -> `3d8`.
   - Use `bonus=x2` or `bonus=^2` to multiply dice count, for example `2d12` -> `4d12`.
   - Add `criticalStatic` to make the extra dice not to be multiplied on a crit.
   - `criticalStatic; bonus=1` adds one extra matching die term.
     - `bonus=1` will be multiplied on a crit
- `diceUpgrade` - Upgrades damage dice step (`d6` -> `d8`) by the provided steps.
- `diceDowngrade` - Downgrades damage dice step (`d8` -> `d6`) by the provided steps.
- `modifyDenomination` - The preferred way to change damage dice from `14.533.14` onward.
  - Use `modify=1` to upgrade one configured die size, or `modify=-1` to downgrade one size.
  - Use `modify=dX` to set a specific die size, such as `modify=d12`.
- `typeOverride` - Replaces or extends the damage type set of matching damage rolls.
   - Include `override=fire` to force a single type.
   - Include `override=fire,lightning,thunder` to offer multiple damage types through D&D 5e's native dropdown.
   - Include `override=+fire; addTo=all` to add fire as a dropdown choice to every damage part while keeping each part's existing types.
   - `set=...` is still accepted for backwards compatibility.
   - `addTo=...` targeting works the same way as other damage-entry modes.
   - `addTo=optin(identifier)` targets an opted-in `damage.bonus` part with the matching `optinId`. When it changes that part to a different type, AC5E moves the part into a synthetic damage roll and preserves the base roll's type.
- `range` - Adjusts ranged profile values and ranged-penalty behavior.
   - Use the shared `flags.automated-conditions-5e.range` surface for range automation. Do not use legacy `...attack.range` paths for new flags.
   - You can use `bonus`, `short`, `long`, `reach`.
   - Canonical toggle keys for ranged checks are:
      - `longDisadvantage` / `noLongDisadvantage`
      - `nearbyFoeDisadvantage` / `noNearbyFoeDisadvantage`
      - `outOfRangeFail` / `noOutOfRangeFail`
   - Legacy aliases such as `fail`, `noFail`, `nearbyFoes`, and `noNearbyFoes` are still accepted for compatibility, but the canonical names above are preferred.
   - Example:
      - `key: flags.automated-conditions-5e.range`
      - `value: short=120; noLongDisadvantage` will set the short range to 120 and suppress long range disadvantage for the roll.
      - `value=+20; noLongDisadvantage` will add 20 to the short range and suppress long range disadvantage for the roll.
   - Granular keys such as `flags.automated-conditions-5e.range.short` are still supported when that shape is more convenient.
      - Use a direct value or expression there, for example `2` or `(rollingActor.statuses.prone ? +5 : 0)`, not packed `short=...; ...` syntax.
- Special case `modifyAC` - Adds a numeric or calculated bonus to the AC of actors.
   - Include `bonus=XXX` in the effect value, following the same logic as a normal bonus to be added or subtracted from the default roll's DC.
   - Or include `set=XXX` in the effect value to **set** the AC to the specified value (number or dice roll).
   - You do not need to select an ActionType for that mode, and it will always just affect attack rolls.
   - `flags.automated-conditions-5e.modifyAC` will modify the AC of the actor it has the affect on.
   - `flags.automated-conditions-5e.grants.modifyAC` will modify the AC of the target of an attack made by the actor that has the affect on.
   - `flags.automated-conditions-5e.aura.modifyAC` will modify the AC of the actors in the radius.
   - Caveat with MidiQOL: Midi may snapshot `flags.dnd5e.targets` during `preRollAttack` and not pick up later AC5e target rewrites. Validate `modifyAC` behavior in your Midi workflow setup.
- `modifyDC`: Adds a numeric or calculated bonus to the DC of the rolled action
   - Include `bonus=XXX` in the effect value, following the same logic as a normal bonus to be added or subtracted from the default roll's DC.
   - Or include `set=XXX` in the effect value to **set** the DC to the specified value (number or dice roll).
   - For `save` and `check` activities, AC5E resolves `modifyDC` during activity use so the created chat message shows the final DC directly.
   - `save.modifyDC` and `check.modifyDC` apply only during matching activity use, from the caster's effects or an applicable aura. They do not change DCs when rolling saves or checks directly from the character sheet or as an activity recipient. This restriction applies to both `bonus=` and `set=`.
   - `optin` `modifyDC` entries for `save` and `check` activities are chosen in D&D 5e's normal usage dialog, not later in the save/check roll configuration dialog.
   - The resulting activity card keeps a single final save/check DC button rather than creating duplicate alternative DC buttons.
   - With MidiQOL save/check cards, AC5E updates the displayed item-card DC after final resolution.
   - If a shared card represents mixed per-target modified DCs, the shared label is marked as `DC X (*)` and the per-target Midi attribution remains the detailed source of truth.
- `criticalThreshold` - Alters the threshold for critical on d20 attack rolls.
    - `threshold=(opponentActor.creatureType.includes('dragon') ? -2 : -1)` which, when the opponent is a Dragon, will reduce the critical threshold by `2`, otherwise it is reduced by 1. If you increase the critical threshold to more than 20, you won't be able to crit :wink:
    - You can also use dice rolls, `threshold=1d4` will add the result to the critical threhold
    - Or include `set=XXX` in the effect value to **set** the critical threshold to the specified value (number or dice roll).
    - `set=` also accepts numeric expressions with dice and math helpers such as `min(...)`, `max(...)`, `round(...)`, `floor(...)`, `ceil(...)`, and `abs(...)`.
      - Example: `set=min(4, 1d8)`
- `fumbleThreshold` - Alters the threshold for fumble on d20 attack rolls.
    - Same logic like the `criticalThreshold` flag above.
- `info` - Adds an informational AC5E entry without changing the rolled formula by itself.
   - Roll `info` entries can include `cancel` to stop the roll after configuration but before dice evaluation. The Effect Value Editor exposes this as **Cancel roll** under **Toggle Behavior**.
   - Cancellation requires the entry's conditions to pass and, for opt-ins, the entry to be selected. Selected `usesCount=` consumption and `update=` operations are still queued. A cancelled death save does not roll dice or change death-save counters.
   - Can be paired with `enforceMode=advantage`, `enforceMode=disadvantage`, or `enforceMode=normal` to force the final d20 or Hit Dice roll mode after other advantage/disadvantage calculations.
   - For Hit Dice, use `flags.automated-conditions-5e.hitDie.info` with `enforceMode=normal`, for example. The editor exposes an **Enforce Mode** selector, including **No override**. The highest-priority selected entry wins; later entries break ties.
   - Short aliases are also accepted: `adv`, `dis`, `norm`.
   - Canonical Active Effect usage:
     - `key: flags.automated-conditions-5e.attack.info`
     - `value: enforceMode=normal;`
   - When `enforceMode` wins, overridden pure d20-state entries (`advantage`, `disadvantage`, `noAdvantage`, `noDisadvantage`) do not consume `once`, cadence, or `usesCount`.


> 💡 For `criticalThreshold`, `fumbleThreshold`, `modifyAC` and `modifyDC` flags, you can use `set=` instead of the normal `threshold` or `bonus`, to **set** the value provided, instead of adding or subtracting from the actor values.

> 💡 For `modifyAC`, `modifyDC`, `criticalThreshold`, and `fumbleThreshold`, formulas can reference `baseValue` as a stable pre-AC5E baseline for that flag evaluation.

---


### Step 3: Add Conditions in the Effect's `value` Field

Conditions are **semicolon-separated** expressions evaluated using a dynamic "sandbox" of data relevant to the current roll.

> 💡 If **any one condition is true**, the roll is affected.

#### What Is the Evaluation Sandbox?

The sandbox contains detailed data about the actor performing the roll, potential targets, and other contextual information. This data can be referenced in condition expressions like so:

```js
rollingActor.abilities.cha.mod >= 4 &&  opponentActor.attributes.hp.pct < 50 && ['fire', 'cold'].some(type=>damageTypes[type]); opponentActor.statuses.incapacitated;
```

#### Keywords in effect's value field

| Key                    | Description |
|------------------------|-------------|
| `itemLimited`          | Limits the flag to rolls of its Item. For transferred Item effects, including enchantments, matches the Item carrying the effect; otherwise uses the resolved origin Item. UUIDs take precedence when both are available, with an ID fallback otherwise. A usable matching Item identity is required. |
| `enforceMode=normal/advantage/disadvantage` | For `info` entries on d20 or Hit Dice hooks, forces the final resolved roll mode |
| `cancel` | For roll `info` entries, cancels before dice evaluation while retaining selected consumption and updates |
| `once`                 | Will apply the effect once |
| `usesCount=Number`     | Will limit the effect to the number of uses provided |
| `usesCount=origin`     | For actor owned items, uses from the item or activity origin of the effect will be consumed |
| `usesCount=UUID`       | For actor owned items, uses from the item or activity retrivable by the UUID will be consumed |
| `usesCount=Item.ID.Activity.ID` | Item `ID` can be a name, identifier, ID, or UUID. The `Activity.ID` part is optional; omit it to use the Item's uses. Activity `ID` can be a name, identifier, ID, UUID, or activity type. Exact matches take priority; otherwise, the first activity of that type is used. |
| `usesCount=opponentActor.Item.ID.Activity.ID` | Actor-scoped Item/activity lookup. Supported prefixes: `rollingActor`, `opponentActor`, `effectActor`, `nonEffectActor`, `effectOriginActor`, and `auraActor`. The `Activity.ID` part is optional. |
| `usesCount=_, Number`  | If a comma separated Number is added, multiple uses will be consumed if available |
| `usesCount=ActorAttr, Number`   | Use consumable resources on the Actor instead of item/activity uses |
| `usesCount=opponentActor.hp, Number` | From 14.606.4.6, the actor prefixes listed above also apply to actor counters, including HP, hit dice, spell slots, flags, and other consumable resources. Examples: `effectOriginActor.hd.smallest,1`, `nonEffectActor.flags.points,-3`, and `opponentActor.spell[slot,pact],1`. |
| `usesCount=spell[slot,pact]` | For opt-ins, choose an available spell or Pact slot and consume one slot. Use `spell[slot]` or `spell[pact]` to restrict pools. |
| | `ActorAttr` can be `hp`, `hpmax`, `hptemp`, `hd`, `hdlargest`, `hdsmallest`, `abilityXYZ` (like `str`), `senseXYZ` (like `darkvision`), `currency` (like `gp`), `spellXYZ` (like `pact` or `spell3`), `movementXYZ` (like `walk`), `exhaustion`, `inspiration`, `resources` (like `primary`, `legact` etc), or any of the actor's `flags` . |
| | For any hp `ActorAttr` which would lead to hp loss (temp or current), using `noconc` (or `noconcentration`, `noconcentrationcheck`) will disable concentration checks on that loss. |
|                        | The `Number` is optional. If omitted 1 use or relevant value will be consumed by default! |
| `partialConsume`       | For bounded `usesCount` targets, consume only the remaining available amount instead of failing when the full requested amount would exceed the cap |
| `optin`                | Shows the flag as an optional checkbox in the relevant roll dialog |
| preselected          | Shows an optin checkbox as selected when the roll dialog opens |
| `optinId=identifier`   | Assigns an optional flag a stable selection identifier. Use it with `optin` when another flag needs to react to that selection. |
| `optinScale` / `bonusScale` | Formula tokens for scaled opt-ins. `optinScale` is the selected slider value. `bonusScale` is the resolved scale value (selected slider value when present, otherwise resolved fallback scale). |
| `addTo=all`            | Targets all damage parts (where supported, e.g. `bonus`, `extraDice`, `diceUpgrade`, `diceDowngrade`, `modifyDenomination`, `critical`) |
| `addTo=types(fire,cold)` | Targets only matching damage types |
| `addTo=optin(identifier)` | Targets the opted-in `damage.bonus` part with that `optinId` |
| `chance=Number`        | Applies only when a d100 roll is greater than or equal to the threshold |
| `name=Text`            | Replaces the Active Effect name for tooltips/dialog opt-in entries; use distinct names for otherwise similar opt-ins to keep them distinguishable |
| `description=Text`     | Custom opt-in description/reason text |
| `description=effectDescription` | Uses the Active Effect's own description as the opt-in tooltip text |
| `update=ActorAttr, Delta` | Applies an allowlisted actor update instruction. Delta is the default, and `=` sets an absolute value. Example: `update=opponentActor.hp,-5` or `update=rollingActor.hp,=1` |
| `oncePerTurn` / `oncePerRound` / `oncePerCombat` | Limits how often the effect change can be used. |
| `oncePerTurnPerTarget` / `oncePerRoundPerTarget` / `oncePerCombatPerTarget` | Give each resolved opponent actor its own use of this effect change. |
| `noProne` (and similar status keys) | Suppresses a specific status for roll automation while the effect is active. Current stable usage is boolean-style only, for example `true`. Conditional expressions and `optin` handling are reserved for later work. |

If multiple same-action-type entries are present on the same effect, AC5e disambiguates labels automatically (for example by appending `#2`).

`optinSelected['identifier']` is available in the evaluation sandbox. It is `true` when the matching `optinId` was selected and stays available to downstream roll phases, such as an attack opt-in enabling a damage opt-in or automatic damage bonus.

Save/check dialogs reevaluate conditions using `optinSelected` when selections change, preserving existing selections and replacing stale pending updates. Updates apply once on submission, never on checkbox changes or when closing the dialog without submitting.

Per-target cadence uses the opponent from the current evaluation. Two linked tokens for the same actor share a use, while each unlinked token has its own. An evaluation without a resolved opponent skips the entry. For example, `bonus=1d6; optin; oncePerTurnPerTarget` can be selected once against each opponent on the same turn.

#### Combining consumption, updates, and cancellation

`usesCount=` and `update=` can share one entry. Both validate before their operations are queued; an unavailable cost or invalid update prevents the entry from applying. For opt-ins, selecting the entry and submitting the dialog applies both operations. Closing the dialog without rolling does not apply them. `once` retains its existing precedence over these operations.

An unprefixed update target such as `hp` updates the actor carrying the effect. Use `rollingActor.hp` or `opponentActor.hp` to explicitly choose the roller or opponent. Update amounts accept sandbox property paths and expressions. Without `=`, the amount is added to the current value; `=` sets an absolute value:

```text
update=rollingActor.hp,=rollingActor.attributes.hp.max
```

The **Edit Update Target** dialog offers supported quick targets. Selecting an actor opens its supported paths, including `hp`, `hpTemp`, `hpMax`, death counters, ability values, and configured `statuses.<id>` paths. For status updates, positive values apply the status; zero or negative values remove it.

Example: consume one Channel Divinity use, restore half maximum HP (rounded down), and replace the death save. Add this change with mode **AC5E**:

```text
flags.ac5e.death.info | AC5E | usesCount=Item.channel-divinity,1; name=Resist Death; optinId=resist-death; optin; cancel; update=rollingActor.hp,=Math.floor(rollingActor.attributes.hp.max/2)
```

Add a separate change to remove Prone only when that opt-in is selected:

```text
flags.ac5e.death.info | AC5E | update=rollingActor.statuses.prone,0; optinSelected['resist-death']
```

Consumption, healing, and Prone removal complete asynchronously through AC5E's existing update queue on submission. This example does not automate damage to nearby creatures or blindness.

> When `enforceMode` forces the final d20 mode, AC5E and MidiQOL attribution surfaces show the forced result and suppress overridden d20-state reasons for clarity.

> When using `once` or `usesCount` and the uses are depleted, the effect will either be disabled or deleted, based on it being a transfer effect or not.

> When using comma separated Number in usesCount, the item or activity will need to have at least that Number of available uses for the effect to apply

> With `partialConsume`, bounded counters such as death saves, item/activity uses, and local effect counters can still apply by consuming only the remaining available amount.

> 💡 When using comma separated Number in usesCount, a negative value will recover uses!

> Recovery can start at zero: negative amounts (or `recover`) restore empty Item/activity uses up to their maximum. From 14.606.4.6, local effect counters and numeric actor resources (including spell slots) at zero also permit recovery. Positive consumption remains blocked when no uses are available.

> Examples:

> The Consumption Type editor has an actor selector above its input. It defaults to `effectActor` (the actor carrying the effect), and also offers `rollingActor`, `opponentActor`, `nonEffectActor`, `effectOriginActor`, and `auraActor`. Changing actor preserves the selected counter or Item path. Unprefixed targets retain their existing behavior. `origin`, literal UUIDs, and numeric local counters retain their fixed meaning; selecting another actor starts a new actor-scoped path for those targets. Missing explicit actors do not fall back to the effect owner.

>`usesCount=Scene.9gP78CMgo7ZmATt2.Token.B7sWVuLXxDn5v3gS.Actor.sa8PesDM1sZviqJ6.Item.42AGHJQzJZfUYxF9, 2`

> `usesCount=Item.Longsword.Activity.attack, 2` will consume two uses of the activity with the `attack` identifier from the first item that is named Longsword on the Actor that has the effect applied.

> Actor-scoped lookup, from 14.606.4.6: `usesCount=opponentActor.Item.Skill Points,-3; isHeal` restores three uses to the Skill Points Item on the current opponent. `usesCount=rollingActor.Item.Some Item.Activity.heal,1` consumes one use from an explicitly named/identified activity, or the first activity of type `heal` if there is no explicit match. It does not skip an exhausted first activity. Missing actors, Items, or activities make the entry unavailable. Scoped Item targets never fall back to a world Item UUID. Unprefixed `Item` targets continue to use `effect.target`. This syntax does not iterate over multiple targets.

> `usesCount=Item.Longsword, Ablaze` will consume one use from an item named `Longsword, Ablaze`

>`bonus=1d6[force]; once; itemLimited; opponentActor.attributes.hp.pct < 50 && opponentActor.statuses.prone`

> `bonus=(optinScale)d6[fire]; usesCount=hp,{min:2,max:8,step:2}; optin` uses the selected slider value directly.

> `bonus=(bonusScale)d6[fire]; usesCount=hp,{min:2,max:8,step:2}; optin` uses the resolved scale value token.

#### Actor Roles in the Sandbox

Depending on the type of roll, actors are categorized like this:

- **`effectActor`** - the actor that has the effect applied on.
  - Depending on the type of roll, this can be equal to `rollingActor` (attack, damage, use hooks), or `opponentActor` (checks, saves)
- **`nonEffectActor` - the actor that isn't the `effectActor` 😅 
- **`rollingActor`** – the actor performing the roll.
- **`opponentActor`** – the opposing actor (if any). For example:
  - During an **attack**, this is the target of the attack.
  - During a **saving throw**, this is the actor whose item or effect triggered the save.
    - `targetActor` for backwards compatibility only; use opponentActor instead.
- **`auraActor`** – only present if the roll is affected by an aura. Represents the aura's source.
- **`effectOriginActor`** - the actor that is the owner/source of the origin of an effect.
  - The Effect Value Editor offers this actor and its roll-data paths when the effect's source actor can be resolved.

---
#### What Data Can I Use?

Each actor type (`xyzActor`, matching the one mentioned just above, eg rollingActor, auraActor) includes the following

#### `system` Data (Actor's abilities, attributes, etc.)
This mirrors the Foundry system data structure. Example fields:
```js
xyzActor.abilities.cha.mod       // Charisma modifier
xyzActor.attributes.hp.value     // Current HP
```

Actor references in bonus formulas support quoted keys, numeric indexes, and dotted sandbox paths inside brackets:

```js
rollingActor.abilities['cha'].mod
rollingActor.abilities[options.ability].mod
```

`options.ability` is the current roll's ability key, such as `str`. Use `!!options.ability` in the flag's conditions before accessing its modifier. For example, this optional d20 bonus substitutes Charisma's modifier when it is higher than the original modifier:

```text
Type: AC5E
Key: flags.automated-conditions-5e.d20.bonus
Value: bonus=rollingActor.abilities.cha.mod - rollingActor.abilities[options.ability].mod; optin; name=Charisma Modifier; !!options.ability && rollingActor.abilities.cha.mod > rollingActor.abilities[options.ability].mod
```

The complete indexed reference resolves before roll parsing. Unresolved indexed references remain intact. Unquoted damage flavor tags remain separate: `rollingActor.abilities[options.ability].mod[fire]` becomes `2[fire]` when the selected ability's modifier is 2. General JavaScript expressions inside actor indexes are not supported; use a quoted key, numeric index, or dotted sandbox path.

#### `token` Data (from the active scene token)
Includes token-specific information:
```js
xyzActor.token.name
xyzActor.uuid                 // the token.actor.uuid
xyzActor.tokenSize            // token.width x token.height
xyzActor.tokenElevation       // token.document.elevation
xyzActor.tokenSenses          // List of token's detection modes
xyzActor.tokenUuid            // Unique token UUID
xyzActor.combatTurn           // If in combat, its combat turn (Number starting from 0, for the one with highest initiative)
xyzActor.isTurn               // If in combat, true if it is that actor's turn
xyzActor.movementTurn         // If in combat, the movement during its last turn
xyzActor.movementLastSegment  // If in combat, the distance travelled in the last segment (last 2 way points) of its movement during its last turn.
```

#### `effects` and equipment
```js
xyzActor.currencyWeight
xyzActor.concentrationItem          // Roll data for the first item the actor is concentrating on, or null
xyzActor.concentrationItem.school   // School of the concentrated spell, when available
xyzActor.effects                   // List of enabled active effects
xyzActor.equippedItems.names       // Array of equipped item names
xyzActor.equippedItems.identifiers // Array of equipped item identifiers
xyzActor.hasArmor                  // If the actor has a suit of armor equipped
xyzActor.hasArmorLight             // If the armor equipped is light
xyzActor.hasArmorMedium            // If the armor equipped is medium
xyzActor.hasArmorHeavy             // If the armor equipped is heavy
xyzActor.hasShield                 // If the actor has a shield equipped
xyzActor.items                     // Array of items (not the actual document)
xyzActor.level                     // Returns the level or the CR of the actor
```

#### `statuses`
Includes token statuses like `prone`, `bloodied`, etc.
```js
xyzActor.statuses.prone  // true if the rolling actor is prone
```

#### Creature Type
An Array of data, derived from race or custom type:
```js
xyzActor.creatureType.includes('elemental') || opponentActor.creatureType.includes('green')
```

#### Actor Transformations

`effectActor.isTransformed` checks for any active D&D5e transformation. `effectActor.isWildShaped` checks for the `wildshape` preset and `effectActor.isPolymorphed` checks for the `polymorph` preset. The native `effectActor.flags.dnd5e.isPolymorphed` flag indicates any active transformation. For custom presets, use the exact configured key, such as `effectActor.transformationPresets["custom-preset"]`.

### Global or Roll-Specific Context

In addition to actor data, some useful values are also available:

| Key                    | Description |
|------------------------|-------------|
| `actorId`              | The rolling actor's ID |
| `actorUuid`            | The rolling actor's UUID |
| `tokenId`              | Rolling actor's active token ID |
| `tokenUuid`            | Rolling actor's active token document UUID |
| `canMove`              | `true` if the rolling actor has at least a non zero movement type |
| `canSee`               | `true` if the rolling actor can see the target |
| `lightLevel`           | the rolling token's current light level: `bright`, `dim`, or `darkness` |
| `isTurn`               | `true` if it's currently the rolling actor's turn |
| `opponentActorId`      | The opponent actor's ID if any |
| `opponentActorUuid`    | The opponent actor's UUID if any |
| `opponentId`           | The opponent token's ID if any |
| `opponentUuid`         | The opponent token's document UUID if any |
| `opponentAC`           | The opponent actor's AC value |
| `isSeen`               | `true` if the opponent can see the rolling actor |
| `isOpponentTurn`       | `true` if it's the opponent's turn |
| `ability`              | the associated ability of a roll; usage `ability.str`. Use `ability.physical` or `ability.mental` for the system-configured ability category. Both are false when no ability is resolved. Use `ability.mental` for mental rolls: `!ability.physical` also matches rolls without an ability, such as death saves. |
| `skill`                | if relevant roll; usage `skill.acr` |
| `tool`                 | if relevant roll; usage `tool.thief` |
| `distance`             | Distance between rolling and target token if both available |
| `hasAttack`            | `true` if the activity has an attack |
| `hasAdvantage`         | `true` when the available d20 roll mode is advantage |
| `hasDisadvantage`      | `true` when the available d20 roll mode is disadvantage |
| `hasTransitAdvantage`  | `true` if AC5e found an advantage source while configuring the d20 roll. Can still be `true` if the roll ends up normal. |
| `hasTransitDisadvantage` | `true` if AC5e found a disadvantage source while configuring the d20 roll. Can still be `true` if the roll ends up normal. |
| `isCritical`           | `true` if the d20 roll was a critical |
| `isFumble`             | `true` if the d20 roll was a fumble |
| `hasDamage`            | `true` if the activity deals damage |
| `hasHealing`           | `true` if the activity heals |
| `hasSave`              | `true` if the activity is a save |
| `isConcentration`      | `true` if this is a concentration check |
| `isInitiative`         | `true` if this is an initiative roll |
| `isDeathSave`          | `true` if this is a death saving throw |
| `isHitDie`             | `true` if this is a Hit Dice healing roll |
| `hitDieDenomination`   | The Hit Die denomination, such as `d8`; use `hitDieDenomination === 'd8'` to restrict an entry to that die size |
| `isCantrip`            | `true` if the rolling item is a cantrip |
| `isSpell`              | `true` if the rolling item is a spell |
| `isMagical`            | `true` if the rolled item or ammunition has the magical (`mgc`) property |
| `magicAvailable`       | Whether the current item's magical properties are available; exposed as a condition pill. In D&D5e 6.0.6, equippable items must have a valid Magical (`mgc`) property and satisfy required attunement. D&D5e 6.1 extends this check to other item types and antimagic. Undefined when the roll has no applicable item/getter. This checks the current item, not the effect's `originItem`. |
| `ammunition`           | Selected ammunition's enriched item roll data on attack and damage rolls. Use fields directly, such as `ammunition.identifier === 'poison-arrow'`, `ammunition.quantity`, or `ammunition.flags`. The identifier includes its name-derived fallback. Undefined when no ammunition is selected. |
| `ammunitionName`       | Selected ammunition's exact item name, if any. For example: `ammunitionName === 'Poison-tipped Arrow'`. |
| `spellcastingAbility`  | the activity's spellcasting ability, falling back to the rolling actor's primary spellcasting ability |
| `spellcastingMod`      | the rolling actor's modifier for `spellcastingAbility` |
| `spellLevel`           | spell slot level used if relevant |
| `castingLevel`         | spell slot level used if relevant |
| `baseSpellLevel`       | the item's original spell level if relevant |
| `scaling`              | spell scaling data if relevant; use `scaling.value` for the dnd5e scale value |
| `scaling.increase`     | the difference between `spellLevel` and `baseSpellLevel` if relevant |
| `d20Total`             | if relevant, the resolved d20 roll total including modifiers |
| `d20Result`            | if relevant, the unmodified result shown on the d20 die |
| `targetValue`          | if relevant, the target AC for an attack or DC for a saving throw/check |
| `d20TotalOverTarget`   | if relevant, `d20Total - targetValue` |
| `attackRollTotal`      | if relevant, available only when an explicit attack roll has been made |
| `attackRollD20`        | if relevant, the attack die result from an explicit attack roll |
| `attackRollOverAC`     | the explicit attack roll total minus the opponent's AC, or undefined |
| `isSuccess`            | if relevant, `true` when the resolved roll succeeded |
| `isFail`               | if relevant, `true` when the resolved roll failed |
| `worldTime`            | Current world time in seconds |
| `combat`               | some combat data if one is active |
| `singleTarget`         | true if there is only 1 target selected |
| For v5.1.x             | |
| `movementLastSegment`  | when in combat, returns the distance of the rollingActor's token's last movement distance, between the 2 last waypoints |
| `movementTurn`         | when in combat returns the distance the rollingActor's token has travelled during that turn |
| `effectOriginTokenId`  | ID of the effect's origin active token |

Resolved-roll values are available:

- To damage conditions following an attack or saving throw when using the core D&D5e roller. With multiple targets, select one target before rolling damage to use that target's result; otherwise, AC5E uses the first recorded target.
- To `allowEffectApplication` conditions following a resolved attack, saving throw, ability check, skill check, or tool check.

`d20ResultOverTarget` remains available as a backwards-compatible alias for `d20TotalOverTarget`, but new conditions should use `d20TotalOverTarget`.

### Activity and Item Data

If the roll involves a specific action or item, you'll also have access to:

### `activity`
- `activity.name`
- `activity.activation.type` — e.g., `action`, `bonus`, `reaction`
- `activity.actionType` — e.g., `mwak`, `rsak`, `save`
- `activity.type` — activity type (e.g., `attack`, `check`, `save`, `use` etc.)
- `activity.damageTypes` — array of damage types involved

### `item`
- `item.name`, `item.school` (for spells), etc
- `item.identifier`
- `item.classIdentifier` - Stable system identifier for a class-linked item. Available since AC5E `13.5300.1`.
- `item.sourceClass` - The source class of a spell or item, such as `cleric`. Available since AC5E `13.5250.10`.
- `item.sourceItem`
- `activity.school`
- `originItem.classIdentifier`, `originItem.sourceItem`, `originItem.school`
- `originActivity.school`
- `item.properties` or `itemProperties`
- `item.type` is essentially an object that contains the basic data of the item rolled, for example: `{value: 'martialR', baseItem: 'longbow', label: 'Martial Ranged', identifier: 'Compendium.dnd5e.equipment24.Item.phbwepLongbow000'}`
- `itemType` is one of the following `equipment`, `feat`, `spell`, `tool`, `weapon` etc (full list in `CONFIG.Item.typeLabels`)

All these are accessible directly as paths. For example:
```text
(itemProperties.mgc && itemProperties.fin) || (itemName.Claw && damageTypes.poison)   // true if either an the roll involves a magical finesse weapon, or one named Claw and dealing poison damage
```

### Light level helper

AC5E exposes `ac5e.getLightLevel(token, options)` for checking a token's current light level.

It returns one of:
- `bright`
- `dim`
- `darkness`

In Foundry v14, AC5E samples token light using the canvas lighting system, including point-sensitive darkness, global illumination, darkness sources, bright and dim light radii, and token/light elevation.

Examples:
```js
ac5e.getLightLevel(token)
ac5e.getLightLevel(token, { considerSceneDarkness: true })
```

The same result is available in AC5E conditions as `lightLevel`.

Global illumination respects Foundry's configured darkness range and bright/dim setting. Darkness percentages alone do not imply illumination. `considerSceneDarkness` remains accepted for compatibility; it no longer applies AC5E-specific darkness thresholds.

### Effect Origin Data (`originItem` / `originActivity`)

AC5E also exposes origin-side item/activity data for cases where the currently rolled `item` is different from the effect's source context.

- `originItem` - roll-data style object for the effect origin item
- `originActivity` - roll-data style object for the effect origin activity
- `originItemType` - origin item's type key
- `originItemProperties` - origin item properties map, same style as `itemProperties`

Example checks:

```text
originItemType === 'weapon' && originItemProperties.mgc
```

```text
originActivity.hasAttack && damageTypes.fire
```

```text
itemLimited && originItem.hasLimitedUses
```

### Rider Statuses

`riderStatuses` contains statuses identified from the activity's applicable effects. Use `riderStatuses.poisoned` for a specific status, or `riderStatuses.any` for any enabled status.

This includes direct effect statuses, separate condition riders in `system.rider.statuses`, and implied conditions such as Prone from Unconscious. Separate riders are detected even when they can remain after the source effect is removed. Referenced effects must be available for synchronous resolution; unloaded compendium effects are not fetched during condition evaluation.

Example: advantage on saving throws against activities with condition riders:

```text
flags.automated-conditions-5e.save.advantage | AC5E | riderStatuses.any
```

Roll the save from the activity's chat card so AC5E can identify the originating activity; standalone character-sheet saves have no activity to inspect. Conditions described only in spell or item text are not detected. Bare `riderStatuses` is an object and remains truthy even when empty; use `.any` instead. The getter is excluded from `Object.keys(riderStatuses)`, preserving existing status counts.

### Damage Types
If the activity deals specific damage types, each one is added to the sandbox:
```text
damageTypes.cold || damageTypes.fire  // true if the damage type is either cold or fire
```

`isPhysicalDamage` is true when any reported damage type is marked physical in D&D5e. This includes bludgeoning, piercing, and slashing. It is false when no damage types are known. On a mixed-damage roll, the field checks for the presence of physical damage. It does not select which damage part receives a modifier.

`isOnlyPhysicalDamage` requires at least one reported damage type and is true when every reported type is physical.

### Action Types
If the activity has an action type (e.g., `mwak`, `rsak`, `save`, etc.), that is also flagged:
```text
actionType.mwak // true for Melee Weapon Attack
```
These work in combination with other flags:
```text
actionType.mwak && damageTypes.fire // true for fire-dealing melee weapon attacks
```

---

## Config and Utilities

The sandbox also exposes some config constants:
```js
CONFIG = {
  abilities, skills, tools, damageTypes, spellSchools,
  attackModes, actionTypes, itemProperties, etc.
}
```
And helpers like:
```js
checkDistance(), checkVisibility(), checkCreatureType(), checkArmor()
```

### Item lookup helpers

`ac5e.getItem(source, itemIdentifier, options = {})` returns the first matching actor item, while `ac5e.getItems(...)` returns all matches and `ac5e.hasItem(...)` returns a boolean. `source` can be an actor, token, token ID, token UUID, actor ID, or actor UUID.

By default, item lookup matches item ID, UUID, dnd5e identifier, or exact item name. The dnd5e identifier is the stored `system.identifier` value, such as `arts-dice`.

```js
ac5e.getItem(actor, 'arts-dice'); // returns the first item on the actor with a matching identifier of 'arts-dice'
ac5e.getItems(token.id, ['arts-dice', 'Superiority Die'], { getProperty: 'system.uses.value' }); // returns matching use values in actor item order, for example [4, 3]
ac5e.getItems(token.id, ['arts-dice', 'Superiority Die'], { getProperty: 'system.uses.value', match: 'name' }); // exact-name matching ignores 'arts-dice' and can return [3]
ac5e.getItems(actor, null, { properties: 'mgc' }); // returns all items with the magical property on the actor
ac5e.hasItem(token, 'shield', { type: 'spell' }); // returns true if the token.actor has the Shield spell
ac5e.hasItem(rollingActor.uuid, null, { type: 'spell', concentrating: true, school: 'con' }); // currently concentrating on any Conjuration spell
```

Useful options include `match: "name" | "identifier" | "id" | "uuid" | "any"`, `nameMode: "exact" | "partial"`, `type`, `properties`, `returnIds`, `returnUuids`, `returnIdentifiers`, and `getProperty`.

Use `concentrating: true` or `false` to filter by active concentration, and `school` to filter by a spell school key (for example, `con` for Conjuration). Pass `null` as the item identifier to match any item satisfying the filters, including with `hasItem`.

---

This sandbox gives you powerful control over **when** a specific AC5e module flags should apply, letting you create smart, context-sensitive automation with minimal code.

### Rolling without a scene Token

AC5E evaluates Actor flags, statuses, opt-ins, scaling, and resource updates when rolling from a sidebar Actor without a scene Token. `rollingActor` remains available. Token identifiers are absent, and automatic distance, visibility, cover, and aura rules require scene Tokens. Unlinked Actors use their own Token; linked Actors may use an active Token on the current scene.

### Spell-slot opt-in scaling

```text
flags.automated-conditions-5e.damage.bonus | AC5E | bonus=(optinScale)d8[radiant]; usesCount=spell[slot,pact],{min:1,max:4}; optin
```

The dropdown offers only the selected actor's available slots within the configured level bounds. It defaults to `effectActor`, the actor carrying the effect. From 14.606.4.6, use an actor prefix such as `usesCount=opponentActor.spell[slot,pact],1` to choose another actor's slots. The same item works for actors with spell slots, Pact slots, or both. Spell and Pact pools remain separate choices even when their levels match. Pact uses its actual level; bounds also apply to Pact slots. Omit the bounds to allow levels 1 through the maximum configured in `CONFIG.DND5E.spellLevels`. Bounds accept numbers or slot names such as `spell1` or `spell10`.

`optinScale` and `bonusScale` use the chosen slot's level, while consumption is always **one slot** from its selected pool. For example, selecting a level-3 Pact slot adds 3d8 and consumes one Pact slot. Exhausted pools are omitted; with no eligible slots the opt-in is unavailable. Availability is checked during flag evaluation and again immediately before consuming the slot, including GM-routed consumption. The dropdown's `Use <name>?` option disables the opt-in and does not consume a slot; choosing a slot enables it.

In the effect editor, choose `spell[slot,pact]`, `spell[slot]`, or `spell[pact]` from the consumption quick targets. Enable Scaling to configure level bounds. Existing fixed `spell1` through `spell9` and `pact` consumption retain their behavior. Slot selection requires `optin`; recovery, absolute setting, and consumption amounts other than one are unsupported for this syntax.

### Native formula references

Native `@path` references follow D&D5e system context. AC5e retains supplied roll data, falling back to activity, item, or actor `getRollData()`. For effects, `effect.getReplacementData(baseData)` supplies native overrides: actor fields come from base data, while item-linked effects can replace `item` and `scaling`. Recursive references (including `@scale` formulas) and missing references use the system resolver; missing values become `0`, and legitimate zeros follow normal formula simplification.

For effects applied to another actor, choose **Origin** in the change's **Replacement** dropdown when native `@` references must use the source's data at application time. For example, `bonus=@abilities.cha.mod` captures the source's Charisma modifier when the effect is applied. The system stores the substituted value; it does not keep reading the source on later rolls. **No Change** leaves references untouched at application time, so AC5e resolves them using the later roll's replacement context. Choose **Target** if application-time substitution should use the recipient's data. Use explicit `effectOriginActor` or `auraActor` paths to read those actors' current values during evaluation instead.

To migrate legacy formulas that assumed `@` meant the origin or aura actor, use explicit `effectOriginActor`, `auraActor`, `originItem`, or `originActivity` paths. `rollingActor` and `opponentActor` remain explicit actor choices. `##path` maps to `opponentActor.path` normally and `rollingActor.path` for auras, outside quoted strings. Saved effects are not automatically migrated. Bare AC5e spell-level and scaling keywords retain their existing meanings; native `@spellLevel`, `@castingLevel`, and `@scaling` use system data instead. Formula substitution is separate from JavaScript condition evaluation; use explicit paths in conditions.
