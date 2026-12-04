# Evaluation State Hook API

Applies to version: `14.533.15`

Integrations can publish namespaced condition data and set supported boolean evaluation-state entries before AC5E evaluates effects.

```js
Hooks.on("automated-conditions-5e.prepareEvaluationState", (extensionState, { activity } = {}) => {
  if (activity?.flags?.your-module?.magical) extensionState.isMagical = true;
});
```

The hook receives `(extensionState, { subjectToken, opponentToken, options, activity, item })`.

Conditions always receive an `extensionState` object. Publish under your module ID and read it with an expression such as `extensionState["your-module"]?.eligible === true`. AC5E copies plain data, including nested objects, arrays, and explicit `false`, `0`, and `null`. It skips live documents, functions, getters, and circular references.

The existing top-level boolean aliases are `isMagical`, `isSpell`, `isCantrip`, `isScroll`, `isHeal`, `isAoE`, `hasAttack`, `hasDamage`, `hasHealing`, `hasSave`, `hasCheck`, `requiresSpellSlot`, `canMove`, `canSee`, `isSeen`, `isTurn`, `isOpponentTurn`, `isTargetTurn`, and `singleTarget`.

When a condition has an associated evaluated d20 roll, the listener can read it from `options.roll`. Metadata produced after dice evaluation is available to downstream conditions that receive that roll.
