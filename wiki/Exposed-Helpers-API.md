# Exposed Helpers API

AC5E exposes helper functions on the global `ac5e` object for macros, module integrations, and advanced condition authoring.

## Standalone condition authoring

See the [Condition Authoring API](Condition-Authoring-API) for the versioned `ac5e.conditions` editor, syntax validation, contextual suggestions, and `ac5e.ready` lifecycle hook.

## Chat tooltip visibility

`ac5e.canSeeChatTooltip(roll)` returns whether the current client may display AC5E attribution for a roll. It respects the user's Show AC5E Tooltips setting and the world's Show Chat Tooltips to Players for setting. GMs bypass only the world filter. Player ownership checks use the roll's AC5E context; missing context fails those checks.

```js
const roll = message.rolls[index];
const tooltip = ac5e.canSeeChatTooltip(roll)
  ? roll.options['automated-conditions-5e']?.chatTooltip
  : null;
button.dataset.tooltip = tooltip || rerollLabel;
```

## Roll and scene helpers

```js
ac5e.checkArmor(actor)
ac5e.checkCreatureType(actor, dataType = "race")
ac5e.checkDistance(tokenA, tokenB, includeUnits = false, overrideMidi = true, checkCollision = false, includeHeight = true)
ac5e.getDistanceMeasurement(tokenA, tokenB, options = {})
ac5e.checkNearby(tokenId, disposition, distance, options = {})
ac5e.checkRanged(activity, sourceToken, targetToken, options = {})
ac5e.checkVisibility(sourceToken, targetToken)
ac5e.getLightLevel(token, options = {})
```

`ac5e.getDistanceMeasurement()` returns `{ status, distance }` with a status of `measured`, `blocked`, or `unavailable`. Distance is in scene units and is `null` when it cannot be measured. The options are `includeHeight` (default `true`), `checkCollision` (default `false`, or a Foundry collision type such as `'sight'`), and `applyRangeRules` (default `true`). Set `applyRangeRules: false` to measure without AC5E's melee distance allowances.

Both distance helpers measure between two tokens. The inputs determine which tokens they use.

- A Token document, Token UUID, or token ID selects that token. Bare token IDs are looked up in the current scene.
- A synthetic Actor document or UUID selects the unlinked token that owns that actor.
- A world Actor document or UUID selects one of that actor's tokens in the other token's scene. If both inputs are world Actors, each resolves through its active tokens in the current scene. AC5E prefers a rendered token when several match.

Pass Token UUIDs when you need to control exactly which instances are measured. If the inputs cannot resolve to two tokens in the same scene, `checkDistance()` returns `Infinity` and `getDistanceMeasurement()` returns `{ status: 'unavailable', distance: null }`.

`ac5e.checkRanged(activity, sourceToken, targetToken, { strict: true })` checks the activity's numeric range or melee reach independently of range automation settings, feats, and AC5E range flags. It converts recognized D&D5e distance units and returns `{ status, inRange, range, distance }`. A measured result has a range of `'normal'` for melee reach, `'short'`, `'long'`, or `false` when out of range. An activity without a measurable range returns `status: 'unavailable'`. For activities that require sight, call `ac5e.checkVisibility()` separately.

`ac5e.checkNearby(token, disposition, distance, options)` supports in the options object:
```js
{
  count: false,
  includeToken: false,
  includeIncapacitated: false,
  includeHidden: false,
  hasEffects: [],
  hasItems: [],
  itemOptions: {},
  hasStatuses: [],
  partyMember: false,
  canSee: false,
  creatureTypes: []
}
```

Nearby searches use the reference Token's owning Scene, including TokenDocuments on unrendered Levels. Short Token IDs resolve only in the viewed Scene; use a Token UUID or TokenDocument for another Scene. Distance checks use the Scene grid and token elevations. A distance of `0` removes the distance limit.

With `count` omitted or `false`, results are an array of rendered Tokens where available and TokenDocuments otherwise. Use `entry.document ?? entry` to access each result's document. Missing references return `[]`. With `count: true`, the result is a number (`0` for a missing reference); a numeric `count` returns whether that many matches exist and returns `false` for a missing reference. Check `.length` when testing an array for matches.

`canSee: true` still requires rendered source and target Tokens; unavailable visibility does not count as visible. Hidden and incapacitated creatures remain excluded unless enabled through the corresponding options.

Use `canSee: true` to return only tokens visible to the source token:
```js
ac5e.checkNearby(token.id, '!enemy', 0, { canSee: true })
```

Use `creatureTypes` to filter by creature type:
```js
ac5e.checkNearby(token.id, '!enemy', 0, { canSee: true, creatureTypes: ['dragon'], count: 1 })
ac5e.checkNearby(token.id, '!enemy', 0, { creatureTypes: ['dragon', 'fiend'] })
```

`ac5e.getLightLevel(token, options)` returns:
- `bright`
- `dim`
- `darkness`

Compatibility option:
```js
ac5e.getLightLevel(token, { considerSceneDarkness: true })
```

In Foundry v14, light level checks use canvas lighting, including point-sensitive darkness, global illumination, darkness sources, bright and dim radii, and token/light elevation.

Global illumination follows Foundry's configured darkness range and bright/dim setting. Scene darkness alone does not supply illumination. `considerSceneDarkness` remains accepted, but no longer converts darkness percentages into fixed bright/dim/darkness bands; both calls above use the actual lighting state.

For troubleshooting, use the separate diagnostic method:
```js
console.log(ac5e.debug.getLightLevel()); // Selected token
console.log(ac5e.debug.getLightLevel(token));
```

It returns the light level, global illumination baseline, sample points and their darkness levels, scene settings, token elevation, and light/darkness source containment checks. `globalIllumination.level` describes the baseline at the first sample before local lights or darkness sources; each sample also reports its own `globalLightLevel`. The brightest token sample determines the final level. These are illumination checks, not darkvision or GM visibility checks. This method does not change lighting, enable debug logging, or alter the string returned by `ac5e.getLightLevel()`.

## Item helpers

```js
ac5e.getItem(source, itemIdentifier, options = {})
ac5e.getItems(source, itemIdentifier, options = {})
ac5e.hasItem(source, itemIdentifier, options = {})
ac5e.getItemOrActivity(itemID, activityID, actor)
```

`source` can be an actor, token, token ID, token UUID, actor ID, or actor UUID.

`getItemOrActivity` matches an Item by name, identifier, ID, or UUID on the supplied actor. When an activity lookup is provided, an exact activity name, ID, identifier, or UUID takes precedence over a type match. Otherwise it returns the first result of `item.system.activities.getByType(type)`. Type lookup selects the first matching activity in collection order; it does not skip activities whose uses are exhausted.

Examples:
```js
ac5e.getItem(actor, "arts-dice")
ac5e.getItems(token.id, ["arts-dice", "Superiority Die"], { getProperty: "system.uses.value" })
ac5e.getItems(actor, null, { properties: "mgc" })
ac5e.hasItem(token, "shield", { type: "spell" })
ac5e.hasItem(actor, null, { type: "spell", concentrating: true, school: "con" })
```

Since v14.606.4.5, all three item lookup helpers accept `concentrating: true` or `false` to filter by active concentration and `school` to match a spell school key, such as `con` (Conjuration) or `nec` (Necromancy). The concentration filter checks the actor's current concentrated items, rather than whether a spell requires concentration. Pass `null` as the item identifier to match any item satisfying the filters, including with `hasItem`.

## Evaluation helpers

```js
ac5e.evaluationData({ subjectToken, opponentToken, auraActor, auraToken, options })
ac5e.safeEval({ expression, sandbox, mode, debug })
ac5e.resolveEffectOriginContext(effect, options = {})
```

Pass `auraActor`, `auraToken`, or both to supply an aura owner. Use the exact TokenDocuments for the attacker (`subjectToken`), creature hit (`opponentToken`), and aura owner (`auraToken`). The sandbox measures `auraActorToOpponentDistance` and `auraActorToRollingActorDistance` lazily. Each has a matching `Available` suffix probe. Missing tokens and pairs on different scenes yield an unavailable distance. The condition editor accepts per-field overrides in `context.availability`.

These are intended for debugging, integrations, and advanced macros. Their object shapes can change more often than the simpler helpers above.

## Related API pages

- [Cadence API](<https://github.com/thatlonelybugbear/automated-conditions-5e/wiki/Cadence-API>)
- [Context Keywords API](<https://github.com/thatlonelybugbear/automated-conditions-5e/wiki/Context-Keywords-API>)
- [Status Effects Overrides API](<https://github.com/thatlonelybugbear/automated-conditions-5e/wiki/Status-Effects-Overrides-API>)
- [Troubleshooter API](<https://github.com/thatlonelybugbear/automated-conditions-5e/wiki/Troubleshooter-API>)
- [Usage Rules API](<https://github.com/thatlonelybugbear/automated-conditions-5e/wiki/Usage-Rules-API>)
