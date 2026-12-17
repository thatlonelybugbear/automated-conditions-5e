import { _filterOptinEntries, _getOptinSelectionScale, _isOptinSelectionActive, _safeFromUuidSync } from '../ac5e-helpers.mjs';
import { _addToAllowsAnySelectedType, _addToAllowsRollType, _resolveAddToSpec, _shouldApplyAddToRoll } from '../ac5e-addTo.mjs';
import Constants from '../ac5e-constants.mjs';
import { getTokenPlaceable } from '../helpers/ac5e-helpers-token.mjs';
import { _buildRollEvaluationData } from '../ac5e-runtimeLogic.mjs';

export function doDialogDamageRender(dialog, elem, getConfigAC5E, deps) {
	if (dialog._ac5eDamageRenderInProgress) return;
	dialog._ac5eDamageRenderInProgress = true;
	try {
		if (!Array.isArray(dialog?.config?.rolls) || !dialog.config.rolls.length) return;
		debugTypeOverrideBreakpoint('render-enter-before-restore', {
			rolls: summarizeDamageRolls(dialog?.config?.rolls),
			ac5e: summarizeTypeOverrideState(getConfigAC5E),
		});
		deps.restoreDamageConfigFromFrozenBaseline(getConfigAC5E, dialog.config);
		debugTypeOverrideBreakpoint('render-after-restore', {
			rolls: summarizeDamageRolls(dialog?.config?.rolls),
			ac5e: summarizeTypeOverrideState(getConfigAC5E),
		});
		const frozenDamageBaseline = getConfigAC5E?.preAC5eConfig?.frozenDamageBaseline ?? getConfigAC5E?.frozenDamageBaseline;
		renderOptionalBonusesDamage(dialog, elem, getConfigAC5E, deps);
		deps.setOptinSelections(getConfigAC5E, deps.readOptinSelections(elem, getConfigAC5E));
		applyOptinCriticalToDamageConfig(getConfigAC5E, dialog.config);
		const currentCritical = getConfigAC5E.isCritical ?? dialog.config.isCritical ?? false;
		ensureDamagePreservedInitialData(getConfigAC5E, frozenDamageBaseline, dialog?.config?.rolls, currentCritical);
		captureBaseCriticalBonusDamage(getConfigAC5E, dialog?.config?.rolls);
		captureBaseDamageTypeData(getConfigAC5E, dialog?.config?.rolls, frozenDamageBaseline);
		const previousCritical = getConfigAC5E._lastOptinCritical;
		getConfigAC5E._lastOptinCritical = currentCritical;
		if (previousCritical !== undefined && previousCritical !== currentCritical) {
			refreshDamageDialog(dialog);
			return;
		}
		const currentRolls = Array.isArray(dialog?.config?.rolls) ? dialog.config.rolls : [];
		const baseRolls = getNonSyntheticDamageRolls(currentRolls);
		const rollsLength = baseRolls.length;
		const previousRollCount = getConfigAC5E._lastDamageRollCount ?? rollsLength;
		const baseFormulas = getConfigAC5E.preservedInitialData?.formulas ?? (getConfigAC5E.isCritical ? baseRolls.map((roll) => roll?.parts?.join(' + ') ?? roll?.formula).filter(Boolean) : undefined);
		const damageTypesByIndex = getDamageTypesByIndex(dialog, elem);
		const selectedDamageTypesByIndex = Array.fromRange(rollsLength).map((el) => {
			const selected =
				getConfigAC5E.preservedInitialData?.activeDamageTypeByRoll?.[el] ??
				damageTypesByIndex?.[el] ??
				elem.querySelector(`select[name="roll.${el}.damageType"]`)?.value ??
				currentRolls?.[el]?.options?.type;
			return selected ? selected.toLowerCase() : undefined;
		});
		const selects = selectedDamageTypesByIndex.filter(Boolean);
		const domFormulas = Array.from(elem.querySelectorAll('.formula'))
			.map((el) => el.textContent?.trim())
			.filter(Boolean);
		const configFormulas = baseRolls
			.map((roll) => roll?.formula ?? (Array.isArray(roll?.parts) ? roll.parts.join(' + ') : undefined))
			.filter((formula) => typeof formula === 'string' && formula.trim().length)
			.map((formula) => formula.trim());
		const formulas = configFormulas.length >= rollsLength || configFormulas.length > domFormulas.length ? configFormulas : domFormulas;
		const rollCountChanged = rollsLength !== previousRollCount;
		getConfigAC5E._lastDamageRollCount = rollsLength;
		if (rollCountChanged) {
			getConfigAC5E.options.selectedDamageTypes = selects;
			getConfigAC5E.options.selectedDamageTypesByIndex = selectedDamageTypesByIndex;
			const currentFormulas = formulas;
			if (getConfigAC5E.preservedInitialData) {
				const preserved = getConfigAC5E.preservedInitialData;
				const preservedLength = preserved.formulas.length;
				if (currentFormulas.length > preservedLength) {
					const newFormulas = currentFormulas.slice(preservedLength);
					preserved.formulas = preserved.formulas.concat(newFormulas);
					preserved.modified = preserved.modified.concat(newFormulas);
					const newZeros = newFormulas.map(() => 0);
					const newOnes = newFormulas.map(() => 1);
					const newArrays = newFormulas.map(() => []);
					const newStrings = newFormulas.map(() => '');
					const newNulls = newFormulas.map(() => null);
					preserved.activeExtraDice = (Array.isArray(preserved.activeExtraDice) ? preserved.activeExtraDice : []).concat(newZeros);
					preserved.activeCriticalStaticExtraDice = (Array.isArray(preserved.activeCriticalStaticExtraDice) ? preserved.activeCriticalStaticExtraDice : []).concat(newZeros);
					preserved.activeCriticalStaticExtraDiceMultipliers = (Array.isArray(preserved.activeCriticalStaticExtraDiceMultipliers) ? preserved.activeCriticalStaticExtraDiceMultipliers : []).concat(
						newOnes,
					);
					preserved.activeExtraDiceMultipliers = (Array.isArray(preserved.activeExtraDiceMultipliers) ? preserved.activeExtraDiceMultipliers : []).concat(newOnes);
					preserved.activeDiceSteps = (Array.isArray(preserved.activeDiceSteps) ? preserved.activeDiceSteps : []).concat(newZeros);
					preserved.activeFormulaOperators = (Array.isArray(preserved.activeFormulaOperators) ? preserved.activeFormulaOperators : []).concat(newArrays);
					preserved.activeOptinBonusParts = (Array.isArray(preserved.activeOptinBonusParts) ? preserved.activeOptinBonusParts : []).concat(newArrays);
					preserved.activeCriticalBonusDamageByRoll = (Array.isArray(preserved.activeCriticalBonusDamageByRoll) ? preserved.activeCriticalBonusDamageByRoll : []).concat(newStrings);
					preserved.baseCriticalBonusDamageByRoll = (Array.isArray(preserved.baseCriticalBonusDamageByRoll) ? preserved.baseCriticalBonusDamageByRoll : []).concat(newNulls);
					preserved.baseDamageTypeByRoll = (Array.isArray(preserved.baseDamageTypeByRoll) ? preserved.baseDamageTypeByRoll : []).concat(newNulls);
					preserved.baseDamageTypesByRoll = (Array.isArray(preserved.baseDamageTypesByRoll) ? preserved.baseDamageTypesByRoll : []).concat(newArrays);
					preserved.activeDamageTypeByRoll = (Array.isArray(preserved.activeDamageTypeByRoll) ? preserved.activeDamageTypeByRoll : []).concat(newNulls);
					preserved.activeDamageTypesByRoll = (Array.isArray(preserved.activeDamageTypesByRoll) ? preserved.activeDamageTypesByRoll : []).concat(newArrays);
				} else if (currentFormulas.length < preservedLength) {
					const trim = (value) => (Array.isArray(value) ? value.slice(0, currentFormulas.length) : value);
					preserved.formulas = preserved.formulas.slice(0, currentFormulas.length);
					preserved.modified = preserved.modified.slice(0, currentFormulas.length);
					preserved.activeExtraDice = trim(preserved.activeExtraDice);
					preserved.activeCriticalStaticExtraDice = trim(preserved.activeCriticalStaticExtraDice);
					preserved.activeCriticalStaticExtraDiceMultipliers = trim(preserved.activeCriticalStaticExtraDiceMultipliers);
					preserved.activeExtraDiceMultipliers = trim(preserved.activeExtraDiceMultipliers);
					preserved.activeDiceSteps = trim(preserved.activeDiceSteps);
					preserved.activeFormulaOperators = trim(preserved.activeFormulaOperators);
					preserved.activeOptinBonusParts = trim(preserved.activeOptinBonusParts);
					preserved.activeCriticalBonusDamageByRoll = trim(preserved.activeCriticalBonusDamageByRoll);
					preserved.baseCriticalBonusDamageByRoll = trim(preserved.baseCriticalBonusDamageByRoll);
					preserved.baseDamageTypeByRoll = trim(preserved.baseDamageTypeByRoll);
					preserved.baseDamageTypesByRoll = trim(preserved.baseDamageTypesByRoll);
					preserved.activeDamageTypeByRoll = trim(preserved.activeDamageTypeByRoll);
					preserved.activeDamageTypesByRoll = trim(preserved.activeDamageTypesByRoll);
				}
			} else if (currentFormulas.length) {
				getConfigAC5E.preservedInitialData = buildDamagePreservedInitialData(currentFormulas);
			}
			syncDamageRollModifierOptions(getConfigAC5E, dialog?.config?.rolls);
			syncCriticalStaticBonusDamageRollOptions(getConfigAC5E, dialog?.config?.rolls);
			if (!dialog._ac5eDamageRollCountRefreshQueued) {
				dialog._ac5eDamageRollCountRefreshQueued = true;
				Promise.resolve().then(() => {
					dialog._ac5eDamageRollCountRefreshQueued = false;
					refreshDamageDialog(dialog);
				});
			}
			return;
		}
		const changed = applyOrResetFormulaChanges(elem, getConfigAC5E, 'apply', baseFormulas, damageTypesByIndex, dialog.config);
		const effectiveFormulas = getConfigAC5E.preservedInitialData?.modified ?? formulas;
		syncAppendedBonusRolls(dialog, getConfigAC5E, effectiveFormulas);
		if (shouldTriggerBaseRollPreviewResync(dialog, effectiveFormulas.length)) {
			Promise.resolve().then(() => {
				refreshDamageDialog(dialog);
			});
			return;
		}
		syncDamageRollTypeOverrideOptions(getConfigAC5E, dialog?.config?.rolls);
		syncDamageRollModifierOptions(getConfigAC5E, dialog?.config?.rolls);
		syncCriticalStaticBonusDamageRollOptions(getConfigAC5E, dialog?.config?.rolls);
		const effectiveBaseRolls = getNonSyntheticDamageRolls(dialog.config.rolls);
		const effectiveDamageTypesByIndex = effectiveBaseRolls.map((roll, index) => {
			const activeType = getConfigAC5E?.preservedInitialData?.activeDamageTypeByRoll?.[index];
			if (typeof activeType === 'string' && activeType.trim().length) return activeType.toLowerCase();
			const type = roll?.options?.type;
			return typeof type === 'string' && type.trim().length ? type.toLowerCase() : undefined;
		});
		const effectiveSelects = effectiveDamageTypesByIndex.filter(Boolean);
		const compared = compareArrays(getConfigAC5E.options.selectedDamageTypesByIndex, effectiveDamageTypesByIndex);
		const damageTypesChanged = !compared.equal;
		if (!damageTypesChanged && changed) {
			refreshDamageDialog(dialog);
			return;
		}
		if (!damageTypesChanged && !changed) {
			const firstRoll = dialog?.config?.rolls?.[0];
			const moduleId = deps?.Constants?.MODULE_ID;
			if (firstRoll && typeof firstRoll === 'object' && firstRoll.options && moduleId && firstRoll.options[moduleId]) {
				firstRoll.options[moduleId].usedParts ??= firstRoll.options[moduleId].parts;
			}
			return;
		}
		const newConfig = dialog.config;
		newConfig.rolls = [...baseRolls];
		const currentRollsSnapshot = baseRolls.map((roll) => ({
			parts: Array.isArray(roll?.parts) ? [...roll.parts] : [],
			formula: roll?.formula,
			options: { maximum: roll?.options?.maximum, minimum: roll?.options?.minimum, maximize: roll?.options?.maximize, minimize: roll?.options?.minimize },
		}));
		getConfigAC5E.options.defaultDamageType = undefined;
		getConfigAC5E.options.damageTypes = undefined;
		getConfigAC5E.options.selectedDamageTypes = undefined;
		getConfigAC5E.options.selectedDamageTypesByIndex = undefined;
		const currentOptinSelections = deps.readOptinSelections(elem, getConfigAC5E);
		deps.setOptinSelections(getConfigAC5E, currentOptinSelections);
		applyOptinCriticalToDamageConfig(getConfigAC5E, newConfig);
		const reEval = getConfigAC5E.reEval ?? {};
		reEval.initialDamages = getConfigAC5E.reEval?.initialDamages ?? selectedDamageTypesByIndex;
		reEval.initialRolls =
			getConfigAC5E.reEval?.initialRolls ??
			baseRolls.map((roll) => ({
				parts: Array.isArray(roll?.parts) ? roll.parts : [],
				options: { maximum: roll?.options?.maximum, minimum: roll?.options?.minimum, maximize: roll?.options?.maximize, minimize: roll?.options?.minimize },
			}));
		reEval.initialFormulas = getConfigAC5E.reEval?.initialFormulas ?? formulas;
		const comparedRollOptions = newConfig.rolls?.[compared.index]?.options;
		const comparedSelectedValue = typeof compared.selectedValue === 'string' ? compared.selectedValue.toLowerCase() : '';
		const comparedAvailableTypes = Array.isArray(comparedRollOptions?.types) ? comparedRollOptions.types.map((type) => String(type ?? '').toLowerCase()) : [];
		if (comparedRollOptions && comparedSelectedValue && (!comparedAvailableTypes.length || comparedAvailableTypes.includes(comparedSelectedValue))) {
			comparedRollOptions.type = compared.selectedValue;
		}
		const effectiveCritical = newConfig.isCritical ?? getConfigAC5E.isCritical ?? getConfigAC5E.preAC5eConfig?.wasCritical ?? false;
		if (newConfig.midiOptions) newConfig.midiOptions.isCritical = effectiveCritical;
		const rollCriticalByIndex = Array.isArray(getConfigAC5E.damageRollCriticalByIndex) ? getConfigAC5E.damageRollCriticalByIndex : [];
		const preservedBaseFormulas = Array.isArray(getConfigAC5E.preservedInitialData?.formulas) ? getConfigAC5E.preservedInitialData.formulas : [];
		for (let i = 0; i < rollsLength; i++) {
			const roll = newConfig.rolls[i];
			if (!roll) continue;
			const baseFormula = preservedBaseFormulas?.[i] ?? reEval.initialFormulas?.[i] ?? currentRollsSnapshot?.[i]?.formula;
			if (typeof baseFormula === 'string' && baseFormula.trim().length) {
				roll.formula = baseFormula.includes('@ruleBonus') ? resolveDamageFormulaDataReferences(baseFormula, roll.data) : baseFormula;
				roll.parts = baseFormula
					.split('+')
					.map((part) => part.trim())
					.filter(Boolean);
			} else {
				const initialParts = Array.isArray(reEval.initialRolls?.[i]?.parts) ? [...reEval.initialRolls[i].parts] : [];
				const currentParts = Array.isArray(currentRollsSnapshot?.[i]?.parts) ? [...currentRollsSnapshot[i].parts] : [];
				roll.parts = initialParts.length ? initialParts : currentParts;
				if (roll.parts.length) roll.formula = roll.parts.join(' + ');
			}
			if (roll.options) {
				roll.options.maximum = currentRollsSnapshot?.[i]?.options?.maximum ?? reEval.initialRolls?.[i]?.options?.maximum;
				roll.options.minimum = currentRollsSnapshot?.[i]?.options?.minimum ?? reEval.initialRolls?.[i]?.options?.minimum;
				roll.options.maximize = currentRollsSnapshot?.[i]?.options?.maximize ?? reEval.initialRolls?.[i]?.options?.maximize;
				roll.options.minimize = currentRollsSnapshot?.[i]?.options?.minimize ?? reEval.initialRolls?.[i]?.options?.minimize;
				roll.options.isCritical = rollCriticalByIndex[i] ?? effectiveCritical;
			}
		}
		syncDamageRollTypeOverrideOptions(getConfigAC5E, newConfig.rolls);
		const newDialog = { options: { window: { title: dialog.message.flavor }, isCritical: effectiveCritical, defaultButton: effectiveCritical ? 'critical' : 'normal' } };
		const preservedDamageBaselineState = snapshotDamageBaselineState(getConfigAC5E);
		deps.setOptinSelections(getConfigAC5E, {});
		debugTypeOverrideLog('before-preroll-rebuild', {
			effectiveDamageTypesByIndex,
			nextDamageTypesByIndex: effectiveDamageTypesByIndex,
			dialogRollTypes: getNonSyntheticDamageRolls(newConfig.rolls).map((roll) => roll?.options?.type),
		});
		getConfigAC5E = deps.preRollDamage(newConfig, newDialog, dialog.message, 'damage', reEval);
		debugTypeOverrideLog('after-preroll-rebuild', {
			selectedDamageTypesByIndex: getConfigAC5E?.options?.selectedDamageTypesByIndex,
			selectedDamageTypes: getConfigAC5E?.options?.selectedDamageTypes,
			dialogRollTypes: getNonSyntheticDamageRolls(newConfig.rolls).map((roll) => roll?.options?.type),
		});
		restoreDamageBaselineState(getConfigAC5E, preservedDamageBaselineState);
		deps.setOptinSelections(getConfigAC5E, currentOptinSelections);
		applyOptinCriticalToDamageConfig(getConfigAC5E, dialog.config);
		const nextDamageTypesByIndex = [...effectiveDamageTypesByIndex];
		getConfigAC5E.options.selectedDamageTypes = effectiveSelects;
		getConfigAC5E.options.selectedDamageTypesByIndex = nextDamageTypesByIndex;
		applyOrResetFormulaChanges(elem, getConfigAC5E, 'apply', baseFormulas, nextDamageTypesByIndex, dialog.config);
		syncDamageRollTypeOverrideOptions(getConfigAC5E, dialog?.config?.rolls);
		syncCriticalStaticBonusDamageRollOptions(getConfigAC5E, dialog?.config?.rolls);
		refreshDamageDialog(dialog);
		return getConfigAC5E;
	} finally {
		dialog._ac5eDamageRenderInProgress = false;
	}
}

export function handleDamageOptinSelectionsChanged(dialog, ac5eConfig, deps = {}) {
	if (ac5eConfig?.hookType !== 'damage') return false;
	if (dialog?._ac5eOptinReevalInProgress) return false;
	debugTypeOverrideBreakpoint('optin-change-enter', {
		rolls: summarizeDamageRolls(dialog?.config?.rolls),
		ac5e: summarizeTypeOverrideState(ac5eConfig),
	});
	dialog._ac5eOptinReevalInProgress = true;
	try {
		if (dialog?.config && deps?.preRollDamage instanceof Function) {
			const preservedDamageBaselineState = snapshotDamageBaselineState(ac5eConfig);
			// Re-evaluate from the frozen baseline to avoid compounding bonus parts
			// when opt-in scale sliders change repeatedly.
			deps.restoreDamageConfigFromFrozenBaseline?.(ac5eConfig, dialog.config);
			syncDamageRollTypeOverrideOptions(ac5eConfig, dialog.config.rolls);
			const transientDialog = { options: { window: { title: dialog?.message?.flavor }, isCritical: !!dialog?.config?.isCritical, defaultButton: dialog?.config?.isCritical ? 'critical' : 'normal' } };
			const reEval = ac5eConfig?.reEval;
			ac5eConfig = deps.preRollDamage(dialog.config, transientDialog, dialog.message, 'damage', reEval) ?? ac5eConfig;
			restoreDamageBaselineState(ac5eConfig, preservedDamageBaselineState);
			syncDamageRollTypeOverrideOptions(ac5eConfig, dialog.config.rolls);
			dialog.config.options ??= {};
			dialog.config.options[Constants.MODULE_ID] = ac5eConfig;
			if (dialog.config.rolls?.[0]?.options) dialog.config.rolls[0].options[Constants.MODULE_ID] = ac5eConfig;
			dialog.config[Constants.MODULE_ID] = ac5eConfig;
		}
		debugTypeOverrideBreakpoint('optin-change-before-refresh', {
			rolls: summarizeDamageRolls(dialog?.config?.rolls),
			ac5e: summarizeTypeOverrideState(ac5eConfig),
		});
		refreshDamageDialog(dialog);
		return true;
	} finally {
		queueMicrotask(() => {
			dialog._ac5eOptinReevalInProgress = false;
		});
	}
}

function refreshDamageDialog(dialog) {
	debugTypeOverrideBreakpoint('refresh-damage-dialog', {
		queuedRollCountRefresh: !!dialog?._ac5eDamageRollCountRefreshQueued,
		optinReevalInProgress: !!dialog?._ac5eOptinReevalInProgress,
		damageRenderInProgress: !!dialog?._ac5eDamageRenderInProgress,
		rolls: summarizeDamageRolls(dialog?.config?.rolls),
		ac5e: summarizeTypeOverrideState(dialog?.config?.options?.[Constants.MODULE_ID] ?? dialog?.config?.[Constants.MODULE_ID]),
	});
	dialog.rebuild();
	debugTypeOverrideBreakpoint('refresh-damage-dialog-after-rebuild', {
		rolls: summarizeDamageRolls(dialog?.config?.rolls),
		ac5e: summarizeTypeOverrideState(dialog?.config?.options?.[Constants.MODULE_ID] ?? dialog?.config?.[Constants.MODULE_ID]),
	});
	queueMicrotask(() => {
		debugTypeOverrideBreakpoint('refresh-damage-dialog-after-microtask', {
			rolls: summarizeDamageRolls(dialog?.config?.rolls),
			ac5e: summarizeTypeOverrideState(dialog?.config?.options?.[Constants.MODULE_ID] ?? dialog?.config?.[Constants.MODULE_ID]),
		});
	});
}

export function renderOptionalBonusesDamage(dialog, elem, ac5eConfig, deps) {
	const selectedTypes = getSelectedDamageTypesFromDialog(dialog, elem);
	const entries = [
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'bonus'),
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'extraDice'),
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'typeOverride'),
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'diceUpgrade'),
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'diceDowngrade'),
		...getDamageEntriesByMode(ac5eConfig, selectedTypes, 'modifyDenomination'),
		...getDamageNonBonusOptinEntries(ac5eConfig, selectedTypes),
	]
		.filter((entry) => entry?.optin || entry?.forceOptin)
		.filter((entry, index, arr) => {
			const id = entry?.id;
			if (!id) return true;
			return arr.findIndex((candidate) => candidate?.id === id) === index;
		});
	if (ac5e?.debug?.auraCadenceOptins) {
		const auraEntries = entries.filter((entry) => entry?.isAura || String(entry?.id ?? '').includes(':aura:'));
		if (auraEntries.length) {
			console.warn('AC5E aura damage optins rendered', {
				selectedTypes,
				optinSelected: ac5eConfig?.optinSelected ?? {},
				entries: auraEntries.map((entry) => ({
					id: entry?.id,
					label: entry?.label ?? entry?.name,
					mode: entry?.mode,
					cadence: entry?.cadence,
					optin: entry?.optin,
					forceOptin: entry?.forceOptin,
					auraTokenUuid: entry?.auraTokenUuid,
					requiredDamageTypes: entry?.requiredDamageTypes,
				})),
			});
		}
	}
	deps.renderOptionalBonusesFieldset(dialog, elem, ac5eConfig, entries, deps);
}

function buildDamagePreservedInitialData(formulas, rolls = []) {
	return {
		formulas: [...formulas],
		baseFormulas: formulas.map((formula, index) => Array.isArray(rolls[index]?.parts) && rolls[index].parts.length ? rolls[index].parts[0] : formula),
		modified: [...formulas],
		activeModifiers: formulas.map(() => ''),
		activeExtraDice: formulas.map(() => 0),
		activeCriticalStaticExtraDice: formulas.map(() => 0),
		activeCriticalStaticExtraDiceMultipliers: formulas.map(() => 1),
		activeExtraDiceMultipliers: formulas.map(() => 1),
		activeDiceSteps: formulas.map(() => 0),
		activeFormulaOperators: formulas.map(() => []),
		activeOptinBonusParts: formulas.map(() => []),
		activeAppendedBonusRolls: [],
		activeCriticalBonusDamageByRoll: formulas.map(() => ''),
		baseCriticalBonusDamageByRoll: formulas.map(() => null),
		baseDamageTypeByRoll: formulas.map(() => undefined),
		baseDamageTypesByRoll: formulas.map(() => []),
		activeDamageTypeByRoll: formulas.map(() => undefined),
		activeDamageTypesByRoll: formulas.map(() => []),
		activeMaximize: formulas.map(() => false),
		activeMinimize: formulas.map(() => false),
		activeAdvDis: formulas.map(() => ''),
	};
}

function isSyntheticBonusRoll(roll) {
	return !!roll?.options?.[Constants.MODULE_ID]?.syntheticBonusRoll;
}

function getNonSyntheticDamageRolls(rolls = []) {
	return (Array.isArray(rolls) ? rolls : []).filter((roll) => roll && (typeof roll === 'object') && !isSyntheticBonusRoll(roll));
}

function normalizeDamageTypeList(types) {
	const source =
		types instanceof Set ? [...types]
		: Array.isArray(types) ? types
		: typeof types === 'string' ? types.split(',')
		: [];
	const normalized = [];
	for (const value of source) {
		const token = String(value ?? '')
			.trim()
			.toLowerCase();
		if (!token || normalized.includes(token)) continue;
		normalized.push(token);
	}
	return normalized;
}

function debugTypeOverrideLog(stage, payload = {}) {
	if (!ac5e?.debug?.typeOverride) return;
	if (ac5e.debug.typeOverride !== 'verbose' && stage !== 'roll config snapshot') return;
	const slug = String(stage ?? '')
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	const compact = (value) => {
		if (Array.isArray(value)) return value.map((entry) => compact(entry)).join('|');
		if (value && typeof value === 'object') {
			return Object.entries(value)
				.map(([key, entry]) => `${key}=${compact(entry)}`)
				.join(' ');
		}
		return String(value ?? '');
	};
	console.warn(`AC5E typeOverride ${slug} ${compact(payload)}`.trim());
}

function stringifyTypeOverridePayload(payload = {}) {
	try {
		return JSON.stringify(payload, (_key, value) => {
			if (value instanceof Set) return [...value];
			if (value instanceof Map) return Object.fromEntries(value.entries());
			return value;
		});
	} catch (_err) {
		return String(payload);
	}
}

function summarizeDamageRolls(rolls = []) {
	return (Array.isArray(rolls) ? rolls : []).map((roll, index) => ({
		index,
		synthetic: isSyntheticBonusRoll(roll),
		formula:
			typeof roll?.formula === 'string' ? roll.formula
			: Array.isArray(roll?.parts) ? roll.parts.join(' + ')
			: undefined,
		type: roll?.options?.type,
		types: normalizeDamageTypeList(roll?.options?.types),
	}));
}

function summarizeTypeOverrideState(ac5eConfig) {
	const preserved = ac5eConfig?.preservedInitialData ?? {};
	return {
		optinSelected: ac5eConfig?.optinSelected,
		selectedDamageTypes: ac5eConfig?.options?.selectedDamageTypes,
		selectedDamageTypesByIndex: ac5eConfig?.options?.selectedDamageTypesByIndex,
		baseDamageTypeByRoll: preserved.baseDamageTypeByRoll,
		baseDamageTypesByRoll: preserved.baseDamageTypesByRoll,
		activeDamageTypeByRoll: preserved.activeDamageTypeByRoll,
		activeDamageTypesByRoll: preserved.activeDamageTypesByRoll,
		activeAppendedBonusRolls: preserved.activeAppendedBonusRolls,
	};
}

function debugTypeOverrideBreakpoint(stage, payload = {}) {
	if (!ac5e?.debug?.typeOverride) return;
	const snapshot = {
		stage,
		...payload,
	};
	console.warn(`AC5E typeOverride breakpoint ${stage} ${stringifyTypeOverridePayload(snapshot)}`);
	if (ac5e?.debug?.typeOverrideBreakpoints) debugger;
}

function captureBaseDamageTypeData(ac5eConfig, rolls, baseline) {
	const preserved = ac5eConfig?.preservedInitialData;
	if (!preserved || !Array.isArray(rolls)) return;
	const baseRolls = getNonSyntheticDamageRolls(rolls);
	const baselineRolls = Array.isArray(baseline?.rolls) ? baseline.rolls : [];
	const baseTypesByRoll = Array.isArray(preserved.baseDamageTypesByRoll) ? [...preserved.baseDamageTypesByRoll] : [];
	const baseTypeByRoll = Array.isArray(preserved.baseDamageTypeByRoll) ? [...preserved.baseDamageTypeByRoll] : [];
	const activeTypesByRoll = Array.isArray(preserved.activeDamageTypesByRoll) ? [...preserved.activeDamageTypesByRoll] : [];
	const activeTypeByRoll = Array.isArray(preserved.activeDamageTypeByRoll) ? [...preserved.activeDamageTypeByRoll] : [];
	for (let index = 0; index < baseRolls.length; index++) {
		const roll = baseRolls[index];
		const baselineRoll = baselineRolls[index];
		const baselineTypes = normalizeDamageTypeList(baselineRoll?.types);
		const initialTypes = normalizeDamageTypeList(ac5eConfig?.reEval?.initialDamages?.[index]);
		const liveTypes = normalizeDamageTypeList(roll?.options?.types);
		const normalizedTypes = baselineTypes.length ? baselineTypes : initialTypes.length ? initialTypes : liveTypes;
		const normalizedType =
			typeof baselineRoll?.type === 'string' && baselineRoll.type.trim() ? baselineRoll.type.trim().toLowerCase()
			: initialTypes[0] ?? (typeof roll?.options?.type === 'string' && roll.options.type.trim() ? roll.options.type.trim().toLowerCase() : normalizedTypes[0]);
		if (!baseTypesByRoll[index]?.length) baseTypesByRoll[index] = normalizedTypes;
		if (baseTypeByRoll[index] === undefined) baseTypeByRoll[index] = normalizedType;
		if (!activeTypesByRoll[index]?.length && baseTypesByRoll[index]?.length) activeTypesByRoll[index] = [...baseTypesByRoll[index]];
		if (activeTypeByRoll[index] === undefined && baseTypeByRoll[index] !== undefined) activeTypeByRoll[index] = baseTypeByRoll[index];
	}
	if (baseTypesByRoll.length > baseRolls.length) baseTypesByRoll.length = baseRolls.length;
	if (baseTypeByRoll.length > baseRolls.length) baseTypeByRoll.length = baseRolls.length;
	if (activeTypesByRoll.length > baseRolls.length) activeTypesByRoll.length = baseRolls.length;
	if (activeTypeByRoll.length > baseRolls.length) activeTypeByRoll.length = baseRolls.length;
	preserved.baseDamageTypesByRoll = baseTypesByRoll;
	preserved.baseDamageTypeByRoll = baseTypeByRoll;
	preserved.activeDamageTypesByRoll = activeTypesByRoll;
	preserved.activeDamageTypeByRoll = activeTypeByRoll;
}

function syncDamageRollTypeOverrideOptions(ac5eConfig, rolls) {
	if (!ac5eConfig?.preservedInitialData || !Array.isArray(rolls)) return;
	captureBaseDamageTypeData(ac5eConfig, rolls, ac5eConfig?.preAC5eConfig?.frozenDamageBaseline ?? ac5eConfig?.frozenDamageBaseline);
	const preserved = ac5eConfig.preservedInitialData;
	const baseRolls = getNonSyntheticDamageRolls(rolls);
	const activeTypesByRoll = Array.isArray(preserved.activeDamageTypesByRoll) ? preserved.activeDamageTypesByRoll : [];
	const activeTypeByRoll = Array.isArray(preserved.activeDamageTypeByRoll) ? preserved.activeDamageTypeByRoll : [];
	const baseTypesByRoll = Array.isArray(preserved.baseDamageTypesByRoll) ? preserved.baseDamageTypesByRoll : [];
	const baseTypeByRoll = Array.isArray(preserved.baseDamageTypeByRoll) ? preserved.baseDamageTypeByRoll : [];
	for (let index = 0; index < baseRolls.length; index++) {
		const roll = baseRolls[index];
		if (!roll || typeof roll !== 'object') continue;
		roll.options ??= {};
		const resolvedTypes =
			normalizeDamageTypeList(activeTypesByRoll[index]).length ? normalizeDamageTypeList(activeTypesByRoll[index])
			: normalizeDamageTypeList(baseTypesByRoll[index]);
		const resolvedType =
			typeof activeTypeByRoll[index] === 'string' && activeTypeByRoll[index].trim() ? activeTypeByRoll[index].trim().toLowerCase()
			: typeof baseTypeByRoll[index] === 'string' && baseTypeByRoll[index].trim() ? baseTypeByRoll[index].trim().toLowerCase()
			: resolvedTypes[0];
		if (resolvedTypes.length) roll.options.types = [...resolvedTypes];
		else if (Object.hasOwn(roll.options, 'types')) delete roll.options.types;
		if (resolvedType) roll.options.type = resolvedType;
		else if (Object.hasOwn(roll.options, 'type')) delete roll.options.type;
		debugTypeOverrideLog('sync roll option', {
			index,
			resolvedType,
			resolvedTypes,
			rollFormula: typeof roll?.formula === 'string' ? roll.formula : Array.isArray(roll?.parts) ? roll.parts.join(' + ') : undefined,
		});
	}
}

function parseDamageTypeOverrideSet(value, currentTypes = []) {
	const validOverrideTypes = new Set([
		...Object.keys(CONFIG?.DND5E?.damageTypes ?? {}),
		...Object.keys(CONFIG?.DND5E?.healingTypes ?? {}),
	].map((key) => key.toLowerCase()));
	const raw = String(value ?? '').trim();
	const addedTypes = raw.startsWith('+') ? normalizeDamageTypeList(currentTypes) : [];
	return [...addedTypes, ...raw.replace(/^\+/, '')
		.split(',')
		.map((part) => String(part ?? '').trim().toLowerCase())
		.filter((part) => part && validOverrideTypes.has(part))]
		.filter((part, index, arr) => arr.indexOf(part) === index);
}

function snapshotDamageBaselineState(ac5eConfig) {
	return {
		frozenDamageBaseline:
			ac5eConfig?.preAC5eConfig?.frozenDamageBaseline ? foundry.utils.duplicate(ac5eConfig.preAC5eConfig.frozenDamageBaseline)
			: ac5eConfig?.frozenDamageBaseline ? foundry.utils.duplicate(ac5eConfig.frozenDamageBaseline)
			: undefined,
		frozenDamageBaselineByProfile:
			ac5eConfig?.preAC5eConfig?.frozenDamageBaselineByProfile ? foundry.utils.duplicate(ac5eConfig.preAC5eConfig.frozenDamageBaselineByProfile) : undefined,
		activeDamageRollProfileKey: ac5eConfig?.preAC5eConfig?.activeDamageRollProfileKey,
		preservedInitialData: ac5eConfig?.preservedInitialData ? foundry.utils.duplicate(ac5eConfig.preservedInitialData) : undefined,
		preservedInitialDataProfileKey: ac5eConfig?._preservedInitialDataProfileKey,
	};
}

function restoreDamageBaselineState(ac5eConfig, snapshot) {
	if (!ac5eConfig || !snapshot) return;
	ac5eConfig.preAC5eConfig ??= {};
	if (snapshot.frozenDamageBaselineByProfile) ac5eConfig.preAC5eConfig.frozenDamageBaselineByProfile = foundry.utils.duplicate(snapshot.frozenDamageBaselineByProfile);
	if (snapshot.activeDamageRollProfileKey !== undefined) ac5eConfig.preAC5eConfig.activeDamageRollProfileKey = snapshot.activeDamageRollProfileKey;
	if (snapshot.frozenDamageBaseline) {
		ac5eConfig.preAC5eConfig.frozenDamageBaseline = foundry.utils.duplicate(snapshot.frozenDamageBaseline);
		ac5eConfig.frozenDamageBaseline = foundry.utils.duplicate(snapshot.frozenDamageBaseline);
	}
	if (snapshot.preservedInitialData) ac5eConfig.preservedInitialData = foundry.utils.duplicate(snapshot.preservedInitialData);
	if (snapshot.preservedInitialDataProfileKey !== undefined) ac5eConfig._preservedInitialDataProfileKey = snapshot.preservedInitialDataProfileKey;
}

function getDamageBaselineFormulas(baseline) {
	const rolls = Array.isArray(baseline?.rolls) ? baseline.rolls : [];
	return rolls
		.map((roll) =>
			roll?.parts?.includes('@ruleBonus') ? roll.parts.join(' + ')
			: typeof roll?.formula === 'string' ? roll.formula
			: Array.isArray(roll?.parts) && roll.parts.length ? roll.parts.join(' + ')
			: undefined,
		)
		.filter((formula) => typeof formula === 'string' && formula.trim().length);
}

function getDamageFormulasFromRolls(rolls = []) {
	return getNonSyntheticDamageRolls(rolls)
		.map((roll) =>
			roll?.parts?.includes('@ruleBonus') ? roll.parts.join(' + ')
			: typeof roll?.formula === 'string' ? roll.formula
			: Array.isArray(roll?.parts) && roll.parts.length ? roll.parts.join(' + ')
			: undefined,
		)
		.filter((formula) => typeof formula === 'string' && formula.trim().length);
}

export function ensureDamagePreservedInitialData(ac5eConfig, baseline, currentRolls = [], isCritical = false) {
	if (!ac5eConfig) return;
	const baselineFormulas = isCritical ? getDamageFormulasFromRolls(currentRolls) : getDamageBaselineFormulas(baseline);
	const baselineRolls = isCritical ? getNonSyntheticDamageRolls(currentRolls) : (Array.isArray(baseline?.rolls) ? baseline.rolls : []);
	if (!baselineFormulas.length) return;
	const profileKey = `${baseline?.profileKey ?? '__default__'}:${isCritical ? 'critical' : 'normal'}`;
	const previousProfileKey = ac5eConfig._preservedInitialDataProfileKey ?? '__default__';
	const existingLength = Array.isArray(ac5eConfig?.preservedInitialData?.formulas) ? ac5eConfig.preservedInitialData.formulas.length : 0;
	if (ac5eConfig.preservedInitialData && previousProfileKey === profileKey && existingLength >= baselineFormulas.length) {
		ac5eConfig.preservedInitialData.baseFormulas = baselineFormulas.map((formula, index) => Array.isArray(baselineRolls[index]?.parts) && baselineRolls[index].parts.length ? baselineRolls[index].parts[0] : formula);
		return;
	}
	ac5eConfig.preservedInitialData = buildDamagePreservedInitialData(baselineFormulas, baselineRolls);
	ac5eConfig._preservedInitialDataProfileKey = profileKey;
}

export function applyOptinCriticalToDamageConfig(ac5eConfig, config, formData) {
	if (!ac5eConfig || !config) return;
	ac5eConfig.preAC5eConfig ??= {};
	const isAttributionOnlyCriticalEntry = (entry) => {
		if (typeof entry !== 'string') return false;
		const normalized = entry.trim().toLowerCase();
		if (!normalized) return false;
		// Attribution breadcrumbs (for example "Core flags") should not re-force critical
		// after optin critical has been toggled off.
		return normalized === 'core flags' || normalized.endsWith(' flags');
	};
	const optionBaseCritical = config?.options?.[Constants.MODULE_ID]?.baseCritical ?? config?.rolls?.[0]?.options?.[Constants.MODULE_ID]?.baseCritical;
	const hasNoCritical = _filterOptinEntries([...(ac5eConfig.subject?.noCritical ?? []), ...(ac5eConfig.opponent?.noCritical ?? [])], ac5eConfig.optinSelected).length > 0;
	const allCriticalEntries = _filterOptinEntries([...(ac5eConfig.subject?.critical ?? []), ...(ac5eConfig.opponent?.critical ?? [])], ac5eConfig.optinSelected).filter(Boolean);
	const globalCriticalEntries = allCriticalEntries.filter((entry) => {
		if (!entry || typeof entry !== 'object') return true;
		const addTo = resolveEntryAddTo(entry, 'global');
		return !addTo.includeTypes.length && !addTo.excludeTypes.length && addTo.parts !== 'bonus';
	});
	const localizedCriticalEntries = allCriticalEntries.filter((entry) => {
		if (!entry || typeof entry !== 'object') return false;
		const addTo = resolveEntryAddTo(entry, 'global');
		return addTo.includeTypes.length > 0 || addTo.excludeTypes.length > 0 || addTo.parts === 'bonus';
	});
	const forcingGlobalCriticalEntries = globalCriticalEntries.filter((entry) => !isAttributionOnlyCriticalEntry(entry));
	const hasGlobalCritical = forcingGlobalCriticalEntries.length > 0;
	const wasOptinForced = !!ac5eConfig.optinForcedCritical;
	const currentCritical = config.isCritical ?? config.midiOptions?.isCritical ?? false;
	const fallbackBaseCritical = optionBaseCritical ?? ac5eConfig.preAC5eConfig?.baseCritical ?? ac5eConfig.preAC5eConfig?.wasCritical ?? false;
	if (ac5eConfig.optinBaseCritical === undefined) ac5eConfig.optinBaseCritical = fallbackBaseCritical;
	const baseCritical = ac5eConfig.optinBaseCritical ?? fallbackBaseCritical ?? currentCritical ?? false;
	if (ac5eConfig.preAC5eConfig?.baseCritical === undefined) {
		ac5eConfig.preAC5eConfig.baseCritical = baseCritical;
	}
	if (optionBaseCritical === undefined) {
		const options = config?.options;
		if (options && Object.isExtensible(options)) {
			options[Constants.MODULE_ID] ??= {};
			options[Constants.MODULE_ID].baseCritical = baseCritical;
		}
		const roll0Options = config?.rolls?.[0]?.options;
		if (roll0Options && Object.isExtensible(roll0Options)) {
			roll0Options[Constants.MODULE_ID] ??= {};
			roll0Options[Constants.MODULE_ID].baseCritical = baseCritical;
		}
	}

	if (hasGlobalCritical && !hasNoCritical) {
		if (!wasOptinForced && ac5eConfig.optinBaseCritical === undefined) {
			ac5eConfig.optinBaseCritical = baseCritical;
		}
		ac5eConfig.optinForcedCritical = true;
		ac5eConfig.isCritical = true;
		config.isCritical = true;
		ac5eConfig.options.isCritical = true;
		if (config.midiOptions) config.midiOptions.isCritical = true;
	} else {
		ac5eConfig.isCritical = !hasNoCritical && baseCritical;
		config.isCritical = ac5eConfig.isCritical;
		ac5eConfig.options.isCritical = ac5eConfig.isCritical;
		if (config.midiOptions) config.midiOptions.isCritical = ac5eConfig.isCritical;
		ac5eConfig.optinForcedCritical = false;
	}
	if (ac5eConfig.isCritical === undefined && config.isCritical !== undefined) {
		ac5eConfig.isCritical = config.isCritical;
	}
	const override = ac5eConfig.explicitModeOverride;
	const explicitCritical = override?.family === 'damage' && override.replacesCalculatedMode && ['critical', 'normal'].includes(override.action) ? override.action === 'critical' : undefined;
	if (explicitCritical !== undefined) {
		config.isCritical = ac5eConfig.isCritical = explicitCritical;
		ac5eConfig.options.isCritical = explicitCritical;
		if (config.midiOptions) config.midiOptions.isCritical = explicitCritical;
	}
	// Build hooks receive an individual roll configuration rather than the process.
	if (!Array.isArray(config.rolls) && config.options && explicitCritical !== undefined) config.options.isCritical = explicitCritical;

	if (Array.isArray(config.rolls)) {
		const rollCriticalByIndex = [];
		const allTypes = new Set(
			getNonSyntheticDamageRolls(config.rolls)
				.map((roll, index) => {
					const rollType =
						typeof roll?.options?.type === 'string' && roll.options.type.trim() ?
							String(roll.options.type).toLowerCase()
						:	(getRollDamageTypeFromForm(formData, config, index) ?? getDamageRollTypeAtIndex(ac5eConfig, undefined, index));
					return typeof rollType === 'string' && rollType.trim().length ? rollType : null;
				})
				.filter(Boolean),
		);
		for (let i = 0; i < config.rolls.length; i++) {
			const roll = config.rolls[i];
			if (!roll?.options) continue;
			const rollType =
				typeof roll?.options?.type === 'string' && roll.options.type.trim() ?
					roll.options.type.toLowerCase()
				:	(getRollDamageTypeFromForm(formData, config, i) ?? getDamageRollTypeAtIndex(ac5eConfig, undefined, i));
			const localizedCritical = localizedCriticalEntries.some((entry) => shouldApplyCriticalToRoll(entry, i, rollType, allTypes));
			const effectiveRollCritical = explicitCritical ?? (!hasNoCritical && (config.isCritical || localizedCritical));
			roll.options.isCritical = effectiveRollCritical;
			rollCriticalByIndex[i] = effectiveRollCritical;
		}
		ac5eConfig.damageRollCriticalByIndex = rollCriticalByIndex;
	}
}

export function getSelectedDamageTypesFromDialog(dialog, elem) {
	const types = new Set();
	const selects = elem?.querySelectorAll?.('select[name^="roll."][name$=".damageType"]') ?? [];
	selects.forEach((select, index) => {
		const value = select?.value ?? dialog?.config?.rolls?.[index]?.options?.type;
		if (value) types.add(String(value).toLowerCase());
	});
	if (dialog?.config?.rolls?.length) {
		for (const roll of dialog.config.rolls) {
			if (isSyntheticBonusRoll(roll)) continue;
			if (roll?.options?.type) types.add(String(roll.options.type).toLowerCase());
		}
	}
	return types;
}

export function getDamageTypesByIndex(dialog, elem) {
	const types = [];
	const rolls = Array.isArray(dialog?.config?.rolls) ? dialog.config.rolls : [];
	const selects = elem?.querySelectorAll?.('select[name^="roll."][name$=".damageType"]') ?? [];
	selects.forEach((select) => {
		const name = select?.getAttribute?.('name') ?? '';
		const match = name.match(/roll\.(\d+)\.damageType/);
		const index = match ? Number(match[1]) : undefined;
		if (!Number.isInteger(index)) return;
		if (isSyntheticBonusRoll(rolls[index])) return;
		types[index] = select?.value ?? rolls?.[index]?.options?.type;
	});
	getNonSyntheticDamageRolls(rolls).forEach((roll, index) => {
		if (types[index] === undefined && roll?.options?.type) types[index] = roll.options.type;
	});
	return types;
}

export function getRollDamageTypeFromForm(formData, rollConfig, index) {
	const directKey = `roll.${index}.damageType`;
	const directValue = formData?.[directKey];
	if (typeof directValue === 'string' && directValue.trim()) return directValue.toLowerCase();
	const nestedValue = formData?.roll?.[index]?.damageType;
	if (typeof nestedValue === 'string' && nestedValue.trim()) return nestedValue.toLowerCase();
	const configValue = rollConfig?.rolls?.[index]?.options?.type;
	if (typeof configValue === 'string' && configValue.trim()) return configValue.toLowerCase();
	return undefined;
}

export function getDamageRollTypeAtIndex(ac5eConfig, damageTypesByIndex, index) {
	const directType = damageTypesByIndex?.[index];
	if (typeof directType === 'string' && directType.trim()) {
		debugTypeOverrideLog('roll-type-source', { index, source: 'damageTypesByIndex', value: directType.toLowerCase() });
		return directType.toLowerCase();
	}
	const selectedByIndex = ac5eConfig?.options?.selectedDamageTypesByIndex?.[index];
	if (typeof selectedByIndex === 'string' && selectedByIndex.trim()) {
		debugTypeOverrideLog('roll-type-source', { index, source: 'selectedDamageTypesByIndex', value: selectedByIndex.toLowerCase() });
		return selectedByIndex.toLowerCase();
	}
	const selectedType = ac5eConfig?.options?.selectedDamageTypes?.[index];
	if (typeof selectedType === 'string' && selectedType.trim()) {
		debugTypeOverrideLog('roll-type-source', { index, source: 'selectedDamageTypes', value: selectedType.toLowerCase() });
		return selectedType.toLowerCase();
	}
	return undefined;
}

export function resolveEntryAddTo(entry, defaultMode = 'base') {
	return _resolveAddToSpec(entry?.addTo, defaultMode);
}

function hasRequiredDamageTypes(entry, selectedTypes) {
	if (!Array.isArray(entry?.requiredDamageTypes) || !entry.requiredDamageTypes.length) return true;
	if (!selectedTypes?.size) return false;
	return entry.requiredDamageTypes.every((t) => selectedTypes.has(String(t).toLowerCase()));
}

function isDamageEntryEligibleForSelectedTypes(entry, selectedTypes) {
	if (!hasRequiredDamageTypes(entry, selectedTypes)) return false;
	const addTo = resolveEntryAddTo(entry);
	return _addToAllowsAnySelectedType(addTo, selectedTypes);
}

function shouldApplyDamageEntryToRoll(entry, rollIndex, rollType, { defaultMode = 'base', selectedTypes = undefined } = {}) {
	if (selectedTypes && !hasRequiredDamageTypes(entry, selectedTypes)) return false;
	const addTo = resolveEntryAddTo(entry, defaultMode);
	const applies = !(entry?.mode === 'extraDice' && addTo.optinId) && _shouldApplyAddToRoll(addTo, rollIndex, rollType, defaultMode);
	debugTypeOverrideLog('base roll gate', {
		label: entry?.label ?? entry?.name,
		mode: entry?.mode,
		rollIndex,
		rollType,
		addTo,
		applies,
	});
	return applies;
}

function hasExplicitAddTo(entry) {
	return entry?.addTo !== undefined && entry?.addTo !== null;
}

export function shouldApplyCriticalToRoll(entry, rollIndex, rollType, selectedTypes) {
	return shouldApplyDamageEntryToRoll(entry, rollIndex, rollType, { defaultMode: 'global', selectedTypes });
}

function isCriticalStaticExtraDiceEntry(entry) {
	return !!entry?.criticalStatic;
}

function isCriticalStaticBonusEntry(entry) {
	return entry?.mode === 'bonus' && !!entry?.criticalStatic;
}

function isRollCriticalForExtraDice(ac5eConfig, rollIndex) {
	const byRoll = Array.isArray(ac5eConfig?.damageRollCriticalByIndex) ? ac5eConfig.damageRollCriticalByIndex : [];
	if (typeof byRoll?.[rollIndex] === 'boolean') return byRoll[rollIndex];
	return !!(ac5eConfig?.isCritical ?? ac5eConfig?.preAC5eConfig?.wasCritical ?? false);
}

function isFormulaOperatorDamageModifier(value) {
	return typeof value === 'string' && /^[*/]/.test(value.trim());
}

function isDiceTermSuffixDamageModifier(value) {
	if (typeof value !== 'string') return false;
	const normalized = value.trim().replace(/\s+/g, '');
	if (!normalized || /^(?:max|min|maximize|minimize)$/i.test(normalized)) return false;
	if (globalThis.dnd5e?.utils?.isValidDieModifier?.(normalized)) return true;
	return /^(?:min|max)\s*-?\d+$/i.test(normalized);
}

function normalizeDiceTermModifier(value) {
	if (!isDiceTermSuffixDamageModifier(value)) return '';
	return value.trim().replace(/\s+/g, '');
}

function getDamageRollOptionModifierState(values = []) {
	const normalized = values
		.filter((value) => typeof value === 'string')
		.map((value) => value.trim().toLowerCase().replace(/\s+/g, ''));
	return {
		maximize: normalized.includes('max') || normalized.includes('maximize'),
		minimize: normalized.includes('min') || normalized.includes('minimize'),
	};
}

function getDamageExtremeDieModifier(rollOptionModifierState, sides) {
	if (!rollOptionModifierState || !Number.isFinite(Number(sides))) return '';
	if (rollOptionModifierState.maximize) return `min${Number(sides)}`;
	if (rollOptionModifierState.minimize) return 'max1';
	return '';
}

function getDamageAdvantageModifierToken(hasAdvantage, hasDisadvantage) {
	if (hasAdvantage && hasDisadvantage) return '';
	if (hasAdvantage) return 'adv';
	if (hasDisadvantage) return 'dis';
	return '';
}

function addDamageAdvantageModifier(existingModifiers = '', advDis = '') {
	if (!advDis) return String(existingModifiers ?? '');
	const existing = String(existingModifiers ?? '');
	if (/(?:^|[^a-z])(adv|dis)\d*/i.test(existing)) return existing;
	return `${existing}${advDis}`;
}

function syncDamageRollModifierOptions(ac5eConfig, rolls) {
	if (!Array.isArray(rolls)) return;
	const preserved = ac5eConfig?.preservedInitialData ?? {};
	const maximizeByRoll = Array.isArray(preserved.activeMaximize) ? preserved.activeMaximize : Array.isArray(rolls) ? rolls.map(() => !!preserved.activeMaximize) : [];
	const minimizeByRoll = Array.isArray(preserved.activeMinimize) ? preserved.activeMinimize : Array.isArray(rolls) ? rolls.map(() => !!preserved.activeMinimize) : [];
	const appendedRolls = Array.isArray(preserved.activeAppendedBonusRolls) ? preserved.activeAppendedBonusRolls : [];
	const baseCount = Array.isArray(preserved.formulas) ? preserved.formulas.length : Math.max(0, rolls.length - appendedRolls.length);
	for (let index = 0; index < rolls.length; index++) {
		const roll = rolls[index];
		if (!roll || typeof roll !== 'object') continue;
		roll.options ??= {};
		const syntheticIndex = index - baseCount;
		const syntheticEntry = syntheticIndex >= 0 ? appendedRolls[syntheticIndex] : undefined;
		const maximize = syntheticEntry ? !!syntheticEntry.maximize : !!maximizeByRoll[index];
		const minimize = syntheticEntry ? !!syntheticEntry.minimize : !!minimizeByRoll[index];
		if (maximize) roll.options.maximize = true;
		else if ('maximize' in roll.options) delete roll.options.maximize;
		if (minimize) roll.options.minimize = true;
		else if ('minimize' in roll.options) delete roll.options.minimize;
	}
}

function normalizeFormulaOperatorDamageModifier(value) {
	if (typeof value !== 'string') return '';
	const match = value.trim().match(/^([*/])\s*(.+)$/);
	if (!match) return '';
	const operator = match[1];
	const operand = match[2]?.trim();
	if (!operand) return '';
	return `${operator} ${operand}`;
}

function parseFormulaOperatorToken(token) {
	if (typeof token !== 'string') return null;
	const match = token.trim().match(/^([*/])\s*(.+)$/);
	if (!match) return null;
	const operator = match[1];
	const operand = match[2]?.trim();
	if (!operand) return null;
	if (/^\d+(?:\.\d+)?(?:min|max)\d+/i.test(operand.replace(/\s+/g, ''))) return null;
	return { operator, operand };
}

function isUnaryTopLevelSign(formula, index) {
	for (let i = index - 1; i >= 0; i--) {
		const ch = formula[i];
		if (/\s/.test(ch)) continue;
		return ['+', '-', '*', '/', '^', '(', '{', '[', ','].includes(ch);
	}
	return true;
}

function splitTopLevelSignedTerms(formula) {
	const terms = [];
	let current = '';
	let currentSign = '';
	let parenDepth = 0;
	let braceDepth = 0;
	let bracketDepth = 0;
	for (let i = 0; i < formula.length; i++) {
		const ch = formula[i];
		if (ch === '(') parenDepth++;
		else if (ch === ')' && parenDepth > 0) parenDepth--;
		else if (ch === '{') braceDepth++;
		else if (ch === '}' && braceDepth > 0) braceDepth--;
		else if (ch === '[') bracketDepth++;
		else if (ch === ']' && bracketDepth > 0) bracketDepth--;
		if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && (ch === '+' || ch === '-')) {
			if (isUnaryTopLevelSign(formula, i)) {
				current += ch;
				continue;
			}
			terms.push({ sign: currentSign, expression: current });
			currentSign = ch;
			current = '';
			continue;
		}
		current += ch;
	}
	terms.push({ sign: currentSign, expression: current });
	return terms;
}

function applyFormulaOperatorToAllTerms(formula, token) {
	if (typeof formula !== 'string') return formula;
	const parsed = parseFormulaOperatorToken(token);
	if (!parsed) return formula;
	// Retain the original factor so post-build can restore it after critical scaling.
	const operand = Number.isFinite(Number(parsed.operand)) ? `${parsed.operand}[ac5eStaticFactor:${parsed.operand}]` : parsed.operand;
	const transformed = splitTopLevelSignedTerms(formula)
		.map((term, index) => {
			const rawExpression = String(term.expression ?? '').trim();
			if (!rawExpression) return '';
			const nextExpression = `${rawExpression} ${parsed.operator} ${operand}`;
			if (index === 0) return term.sign === '-' ? `- ${nextExpression}` : nextExpression;
			return `${term.sign} ${nextExpression}`;
		})
		.filter(Boolean)
		.join(' ');
	return transformed || formula;
}

function wrapDamageFormulaAdvantage(formula, advDis = '') {
	if (!formula || !advDis) return formula;
	const knownTypes = new Set([
		...Object.keys(CONFIG?.DND5E?.damageTypes ?? {}),
		...Object.keys(CONFIG?.DND5E?.healingTypes ?? {}),
	].map((type) => type.toLowerCase()));
	const groups = new Map();
	for (const term of splitTopLevelSignedTerms(formula)) {
		let expression = String(term.expression ?? '').trim();
		const flavorMatch = expression.match(/\[([^\]]+)\]\s*$/);
		const type = flavorMatch && knownTypes.has(flavorMatch[1].trim().toLowerCase()) ? flavorMatch[1].trim().toLowerCase() : '';
		if (type) expression = expression.slice(0, flavorMatch.index).trim();
		if (!groups.has(type)) groups.set(type, []);
		groups.get(type).push({ sign: term.sign, expression });
	}
	if ([...groups.keys()].some(Boolean)) {
		return [...groups.entries()].map(([type, terms]) => {
			const groupedFormula = terms.map((term, index) => {
				if (index === 0) return term.sign === '-' ? `- ${term.expression}` : term.expression;
				return `${term.sign} ${term.expression}`;
			}).join(' ');
			return `{${groupedFormula}, ${groupedFormula}}k${advDis === 'adv' ? 'h' : 'l'}${type ? `[${type}]` : ''}`;
		}).join(' + ');
	}
	return `{${formula}, ${formula}}k${advDis === 'adv' ? 'h' : 'l'}`;
}

function getDamageFormulaReplacementData(ac5eConfig) {
	const subjectToken = ac5eConfig?.options?.sourceTokenUuid ? getTokenPlaceable(ac5eConfig.options.sourceTokenUuid) : canvas?.tokens?.get(ac5eConfig?.tokenId);
	return _buildRollEvaluationData({
		subjectToken,
		sourceActor: _safeFromUuidSync(ac5eConfig?.options?.sourceActorUuid),
		options: ac5eConfig?.options,
	})?.formulaData;
}

function resolveDamageFormulaDataReferences(formula, replacementData) {
	if (typeof formula !== 'string' || !formula.includes('@')) return formula;
	if (!replacementData || typeof Roll?.replaceFormulaData !== 'function') return formula;
	const resolved = Roll.replaceFormulaData(formula, replacementData, { warn: false });
	if (typeof resolved !== 'string' || /[^\x20-\x7E]/.test(resolved)) return formula;
	return resolved;
}

function normalizeDamageModifierEntries(ac5eConfig) {
	const rawEntries = Array.isArray(ac5eConfig?.damageModifiers) ? ac5eConfig.damageModifiers : [];
	const selectedIds = new Set(Object.keys(ac5eConfig?.optinSelected ?? {}).filter((key) => _isOptinSelectionActive(ac5eConfig.optinSelected[key])));
	return rawEntries
		.map((entry) => {
			if (typeof entry === 'string') return { id: undefined, value: entry, optin: false, forceOptin: false, addTo: undefined, requiredDamageTypes: [] };
			if (!entry || typeof entry !== 'object') return null;
			const value =
				typeof entry.value === 'string' ? entry.value
				: typeof entry.modifier === 'string' ? entry.modifier
				: undefined;
			if (!value) return null;
			return {
				id: entry.id,
				value,
				optin: !!entry.optin,
				forceOptin: !!entry.forceOptin,
				addTo: entry.addTo,
				requiredDamageTypes: Array.isArray(entry.requiredDamageTypes) ? entry.requiredDamageTypes : [],
			};
		})
		.filter((entry) => entry && (!(entry.optin || entry.forceOptin) || entry.forceOptin || selectedIds.has(entry.id)));
}

function areStringArraysEqual(a = [], b = []) {
	if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

function areStringMatrixEqual(a = [], b = []) {
	if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (!areStringArraysEqual(a[i] ?? [], b[i] ?? [])) return false;
	return true;
}

export function getDamageBonusEntries(ac5eConfig, selectedTypes) {
	return getCollectedDamageEntries(ac5eConfig, 'bonus', { selectedTypes });
}

export function getDamageEntriesByMode(ac5eConfig, selectedTypes, mode) {
	return getCollectedDamageEntries(ac5eConfig, mode, { selectedTypes });
}

function getCollectedDamageEntries(ac5eConfig, mode, { selectedTypes = undefined, optinOnly = false, raw = false } = {}) {
	const subjectEntries = Array.isArray(ac5eConfig?.subject?.[mode]) ? ac5eConfig.subject[mode] : [];
	const opponentEntries = Array.isArray(ac5eConfig?.opponent?.[mode]) ? ac5eConfig.opponent[mode] : [];
	const entries = subjectEntries.concat(opponentEntries).filter((entry) => {
		if (!entry || typeof entry !== 'object' || (entry.hook && entry.hook !== 'damage')) return false;
		if (optinOnly && !entry.optin) return false;
		return raw || entry.mode === mode;
	});
	if (raw || !selectedTypes) return entries;
	const availableTypes = getDamageTypesWithBonuses(ac5eConfig, selectedTypes);
	return entries.filter((entry) => isDamageEntryEligibleForSelectedTypes(entry, availableTypes));
}

export function getDamageNonBonusOptinEntries(ac5eConfig, selectedTypes) {
	const modes = ['advantage', 'disadvantage', 'modifiers', 'noAdvantage', 'noDisadvantage', 'critical', 'noCritical', 'fail', 'fumble', 'success', 'info', 'extraDice', 'typeOverride', 'diceUpgrade', 'diceDowngrade', 'modifyDenomination'];
	const availableTypes = getDamageTypesWithBonuses(ac5eConfig, selectedTypes);
	return modes.flatMap((mode) => getCollectedDamageEntries(ac5eConfig, mode, { optinOnly: true })).filter((entry) => isDamageEntryEligibleForSelectedTypes(entry, availableTypes));
}

function getDamageTypesWithBonuses(ac5eConfig, selectedTypes) {
	const types = new Set(selectedTypes ?? []);
	let pending = getCollectedDamageEntries(ac5eConfig, 'bonus', { raw: true }).filter((entry) =>
		!(entry.optin || entry.forceOptin) || entry.forceOptin || _isOptinSelectionActive(ac5eConfig.optinSelected?.[entry.id]),
	);
	// Resolve dependencies without counting unselected bonuses or modifying the base types.
	let previousSize;
	do {
		previousSize = types.size;
		pending = pending.filter((entry) => {
			if (!isDamageEntryEligibleForSelectedTypes(entry, types)) return true;
			const addTo = resolveEntryAddTo(entry);
			const parts = (entry.values ?? []).map(extractImplicitBonusDamageType).filter((part) => part.formula);
			const usesInlineTypes = !hasExplicitAddTo(entry) || (addTo.parts === 'all' && !addTo.includeTypes.length && parts.every((part) => part.type));
			for (const part of parts) {
				for (const type of part.types) {
					if (usesInlineTypes || (addTo.includeTypes.length && _addToAllowsRollType(addTo, type))) types.add(type);
				}
			}
			return false;
		});
	} while (pending.length && types.size !== previousSize);
	return types;
}

function getOptinExtraDiceAdjustments(ac5eConfig, selectedTypes, optins, rollIndex, rollType, isCriticalRoll) {
	const entries = getDamageEntriesByMode(ac5eConfig, selectedTypes, 'extraDice').filter(
		(entry) => (entry?.optin || entry?.forceOptin) && shouldApplyDamageEntryToRoll(entry, rollIndex, rollType),
	);
	if (!entries.length) return { additive: 0, multiplier: 1, criticalStaticAdditive: 0, criticalStaticMultiplier: 1 };
	const selectedIds = new Set(Object.keys(optins ?? {}).filter((key) => _isOptinSelectionActive(optins[key])));
	let additive = 0;
	let multiplier = 1;
	let criticalStaticAdditive = 0;
	let criticalStaticMultiplier = 1;
	for (const entry of entries) {
		if (!entry.forceOptin && !selectedIds.has(entry.id)) continue;
		if (ac5e?.debug?.damageExtraDice) {
			console.warn('AC5E extraDice optin', {
				label: entry?.label ?? entry?.name,
				id: entry?.id,
				requiredDamageTypes: entry?.requiredDamageTypes,
				addTo: resolveEntryAddTo(entry),
				rollIndex,
				rollType,
				selected: true,
			});
		}
		const criticalStatic = isCriticalStaticExtraDiceEntry(entry);
		const values = Array.isArray(entry.values) ? entry.values : [];
		for (const value of values) {
			const parsed = _parseExtraDiceValue(value);
			if (criticalStatic && isCriticalRoll) {
				criticalStaticAdditive += parsed.additive;
				criticalStaticMultiplier *= parsed.multiplier;
				continue;
			}
			additive += parsed.additive;
			multiplier *= parsed.multiplier;
		}
	}
	return { additive, multiplier, criticalStaticAdditive, criticalStaticMultiplier };
}

function _parseExtraDiceValue(value) {
	const raw = String(value ?? '').trim();
	if (!raw) return { additive: 0, multiplier: 1 };
	const multiplierMatch = raw.match(/^\+?\s*(?:x|\^)\s*(-?\d+)\s*$/i);
	if (multiplierMatch) {
		const parsedMultiplier = Number(multiplierMatch[1]);
		if (!Number.isNaN(parsedMultiplier) && Number.isInteger(parsedMultiplier)) return { additive: 0, multiplier: parsedMultiplier };
		return { additive: 0, multiplier: 1 };
	}
	const parsedAdditive = Number(raw.replace('+', '').trim());
	if (Number.isNaN(parsedAdditive)) return { additive: 0, multiplier: 1 };
	return { additive: parsedAdditive, multiplier: 1 };
}

function normalizeCriticalBonusDamageFormula(value) {
	return typeof value === 'string' && value.trim().length ? value.trim() : '';
}

function applyCriticalStaticDiceCount(count, adjustment, sides, suffix, critical, criticalParts) {
	if (adjustment >= 0) {
		if (adjustment > 0) criticalParts.push(`${adjustment}d${sides}${suffix}`);
		return count;
	}

	const multiplier = Math.max(1, critical.multiplier ?? 2);
	if (critical.powerfulCritical) {
		const copies = Math.max(1, multiplier - 1);
		const remaining = Math.max(0, count * (1 + copies) + adjustment);
		const rolled = Math.min(count, remaining);
		const maximized = remaining - rolled;
		const scaledCount = Math.floor(maximized / copies);
		if (rolled > scaledCount) criticalParts.push(`${rolled - scaledCount}d${sides}${suffix}`);
		if (maximized % copies) criticalParts.push(String((maximized % copies) * Number(sides)));
		return scaledCount;
	}

	// Let dnd5e multiply the whole groups, then roll the remainder once.
	const remaining = Math.max(0, count * multiplier + adjustment);
	const remainder = remaining % multiplier;
	if (remainder) criticalParts.push(`${remainder}d${sides}${suffix}`);
	return Math.floor(remaining / multiplier);
}

function hasBaseRollPreviewDesync(dialog, baseCount = 0) {
	const renderedRolls = Array.isArray(dialog?.rolls) ? dialog.rolls : [];
	const configuredRolls = Array.isArray(dialog?.config?.rolls) ? dialog.config.rolls : [];
	if (!renderedRolls.length || !configuredRolls.length) return false;
	const count = Math.min(baseCount || configuredRolls.length, renderedRolls.length, configuredRolls.length);
	for (let index = 0; index < count; index++) {
		const rendered = renderedRolls[index];
		const configured = configuredRolls[index];
		if (!rendered || !configured) continue;
		const renderedFormula = rendered.formula?.trim?.() ?? '';
		const configuredFormula = configured.formula?.trim?.() ?? '';
		if (renderedFormula && configuredFormula && renderedFormula !== configuredFormula) return true;
		const renderedCritical = !!rendered.isCritical;
		const configuredCritical = !!configured?.options?.isCritical;
		if (renderedCritical !== configuredCritical) return true;
	}
	return false;
}

function getBaseRollPreviewDesyncKey(dialog, baseCount = 0) {
	const renderedRolls = Array.isArray(dialog?.rolls) ? dialog.rolls : [];
	const configuredRolls = Array.isArray(dialog?.config?.rolls) ? dialog.config.rolls : [];
	const count = Math.min(baseCount || configuredRolls.length, renderedRolls.length, configuredRolls.length);
	const slices = [];
	for (let index = 0; index < count; index++) {
		const rendered = renderedRolls[index];
		const configured = configuredRolls[index];
		slices.push(
			[
				rendered?.formula?.trim?.() ?? '',
				configured?.formula?.trim?.() ?? '',
				!!rendered?.isCritical,
				!!configured?.options?.isCritical,
			].join('|'),
		);
	}
	return slices.join('||');
}

function shouldTriggerBaseRollPreviewResync(dialog, baseCount = 0) {
	if (!hasBaseRollPreviewDesync(dialog, baseCount)) {
		dialog._ac5eLastPreviewDesyncKey = undefined;
		dialog._ac5ePreviewResyncAttempts = 0;
		return false;
	}
	const key = getBaseRollPreviewDesyncKey(dialog, baseCount);
	if (dialog._ac5eLastPreviewDesyncKey !== key) {
		dialog._ac5eLastPreviewDesyncKey = key;
		dialog._ac5ePreviewResyncAttempts = 0;
	}
	const attempts = dialog._ac5ePreviewResyncAttempts ?? 0;
	if (attempts >= 1) return false;
	dialog._ac5ePreviewResyncAttempts = attempts + 1;
	return true;
}

function extractImplicitBonusDamageType(value) {
	const raw = String(value ?? '').trim();
	if (!raw) return { formula: '', type: undefined, types: [] };
	const validBonusTypes = new Set([
		...Object.keys(CONFIG?.DND5E?.damageTypes ?? {}),
		...Object.keys(CONFIG?.DND5E?.healingTypes ?? {}),
	].map((key) => key.toLowerCase()));
	const detectedTypes = [];
	const formula = raw.replace(/\[([^\]]+)\]/g, (match, inner) => {
		const normalizedTypes = String(inner ?? '')
			.split(',')
			.map((part) => String(part ?? '').trim().toLowerCase())
			.filter(Boolean)
			.filter((part) => validBonusTypes.has(part));
		if (!normalizedTypes.length) return match;
		for (const normalized of normalizedTypes) {
			if (!detectedTypes.includes(normalized)) detectedTypes.push(normalized);
		}
		return '';
	});
	const detectedType = detectedTypes[0];
	return {
		formula: formula.replace(/\s{2,}/g, ' ').trim() || raw,
		type: detectedType,
		types: detectedTypes,
	};
}

function areBonusRollEntriesEqual(a, b) {
	const safeA = Array.isArray(a) ? a : [];
	const safeB = Array.isArray(b) ? b : [];
	if (safeA.length !== safeB.length) return false;
	for (let index = 0; index < safeA.length; index++) {
		const left = safeA[index] ?? {};
		const right = safeB[index] ?? {};
		if ((left.formula ?? '') !== (right.formula ?? '')) return false;
		if ((left.criticalFormula ?? '') !== (right.criticalFormula ?? '')) return false;
		if (!!left.criticalStatic !== !!right.criticalStatic) return false;
		if ((left.type ?? '') !== (right.type ?? '')) return false;
		if (!!left.maximize !== !!right.maximize) return false;
		if (!!left.minimize !== !!right.minimize) return false;
		if ((left.modifierSuffix ?? '') !== (right.modifierSuffix ?? '')) return false;
		const leftTypes = Array.isArray(left.types) ? left.types : [];
		const rightTypes = Array.isArray(right.types) ? right.types : [];
		if (leftTypes.length !== rightTypes.length) return false;
		for (let typeIndex = 0; typeIndex < leftTypes.length; typeIndex++) {
			if ((leftTypes[typeIndex] ?? '') !== (rightTypes[typeIndex] ?? '')) return false;
		}
		const leftOperators = Array.isArray(left.formulaOperators) ? left.formulaOperators : [];
		const rightOperators = Array.isArray(right.formulaOperators) ? right.formulaOperators : [];
		if (leftOperators.length !== rightOperators.length) return false;
		for (let operatorIndex = 0; operatorIndex < leftOperators.length; operatorIndex++) {
			if ((leftOperators[operatorIndex] ?? '') !== (rightOperators[operatorIndex] ?? '')) return false;
		}
	}
	return true;
}

function shouldApplyDamageEntryToSyntheticRoll(entry, rollType, rollTypes = [], { selectedTypes = undefined } = {}) {
	if (selectedTypes && !hasRequiredDamageTypes(entry, selectedTypes)) return false;
	const addTo = resolveEntryAddTo(entry);
	if (!['all', 'bonus', 'global'].includes(addTo.parts)) return false;
	if (!rollType) return false;
	const normalizedRollTypes = new Set(
		[rollType, ...(Array.isArray(rollTypes) ? rollTypes : [])].map((type) => String(type ?? '').trim().toLowerCase()).filter(Boolean),
	);
	return [...normalizedRollTypes].some((type) => _addToAllowsRollType(addTo, type));
}

export function applyDamageFormulaModifiers(formula, modifierValues = [], { advDis = '', diceStepTotal = 0 } = {}) {
	const suffix = modifierValues
		.filter((value) => isDiceTermSuffixDamageModifier(value))
		.map((value) => normalizeDiceTermModifier(value))
		.filter(Boolean)
		.join('');
	const rollOptionModifierState = getDamageRollOptionModifierState(modifierValues);
	const formulaOperatorTokens = modifierValues.filter((value) => isFormulaOperatorDamageModifier(value)).map((value) => normalizeFormulaOperatorDamageModifier(value)).filter(Boolean);
	const diceRegex = /(\d*)d(\d+)([a-z0-9]*)?/gi;
	const diceProgression = _getDamageDiceStepProgression();
	let nextFormula = String(formula ?? '').trim();
	if (nextFormula) {
		nextFormula = nextFormula.replace(diceRegex, (match, count, sides, existing = '') => {
			const shiftedSides = _shiftDamageDieSize(sides, diceStepTotal, diceProgression);
			const appliedModifiers = addDamageAdvantageModifier(existing, advDis);
			return `${count || ''}d${shiftedSides}${suffix}${appliedModifiers}${getDamageExtremeDieModifier(rollOptionModifierState, shiftedSides)}`;
		});
		for (const op of formulaOperatorTokens) nextFormula = applyFormulaOperatorToAllTerms(nextFormula, op);
	}
	return {
		formula: nextFormula,
		modifierSuffix: suffix,
		maximize: !!rollOptionModifierState.maximize,
		minimize: !!rollOptionModifierState.minimize,
		formulaOperators: formulaOperatorTokens,
	};
}

function syncAppendedBonusRolls(dialog, ac5eConfig, formulas = []) {
	const rolls = Array.isArray(dialog?.config?.rolls) ? dialog.config.rolls : [];
	const preserved = ac5eConfig?.preservedInitialData ?? {};
	const appended = Array.isArray(preserved.activeAppendedBonusRolls) ? preserved.activeAppendedBonusRolls : [];
	const baseCount = formulas.length;
	const targetCount = baseCount + appended.length;
	if (rolls.length > targetCount) rolls.length = targetCount;
	for (let index = 0; index < baseCount; index++) {
		const roll = rolls[index];
		if (!roll || !formulas[index]) continue;
		roll.formula = formulas[index].includes('@ruleBonus') ? resolveDamageFormulaDataReferences(formulas[index], roll.data) : formulas[index];
		roll.options ??= {};
		roll.options[Constants.MODULE_ID] ??= {};
		roll.options[Constants.MODULE_ID].displayFormula = roll.formula;
		const activeTypes = normalizeDamageTypeList(preserved.activeDamageTypesByRoll?.[index]);
		const activeType = typeof preserved.activeDamageTypeByRoll?.[index] === 'string' ? preserved.activeDamageTypeByRoll[index].trim().toLowerCase() : undefined;
		if (activeTypes.length) roll.options.types = [...activeTypes];
		if (activeType) roll.options.type = activeType;
		roll.parts = formulas[index]
			.split('+')
			.map((part) => part.trim())
			.filter(Boolean);
	}
	for (let offset = 0; offset < appended.length; offset++) {
		const rollIndex = baseCount + offset;
		const bonusRoll = appended[offset] ?? {};
		const existingRoll = rolls[rollIndex];
		const roll = existingRoll && typeof existingRoll === 'object' ? existingRoll : {};
		roll.options = foundry.utils.duplicate(roll.options ?? {});
		roll.options[Constants.MODULE_ID] ??= {};
		roll.options[Constants.MODULE_ID].syntheticBonusRoll = true;
		delete roll.options.isCritical;
		delete roll.options.configured;
		delete roll.options.damageTypes;
		delete roll.options.defaultDamageType;
		delete roll.options.riderStatuses;
		roll.formula = bonusRoll.formula;
		roll.parts = String(bonusRoll.formula ?? '')
			.split('+')
			.map((part) => part.trim())
			.filter(Boolean);
		const validTypes = Array.isArray(bonusRoll.types) ? bonusRoll.types.filter(Boolean) : [];
		if (validTypes.length) roll.options.types = [...validTypes];
		else if (Object.hasOwn(roll.options, 'types')) delete roll.options.types;
		const existingSelectedType = typeof existingRoll?.options?.type === 'string' ? existingRoll.options.type : undefined;
		const resolvedSelectedType = validTypes.includes(existingSelectedType) ? existingSelectedType : bonusRoll.type;
		if (resolvedSelectedType) roll.options.type = resolvedSelectedType;
		else if (Object.hasOwn(roll.options, 'type')) delete roll.options.type;
		if (bonusRoll.maximize) roll.options.maximize = true;
		else if ('maximize' in roll.options) delete roll.options.maximize;
		if (bonusRoll.minimize) roll.options.minimize = true;
		else if ('minimize' in roll.options) delete roll.options.minimize;
		const syntheticCriticalBonus = normalizeCriticalBonusDamageFormula(bonusRoll.criticalFormula);
		if (syntheticCriticalBonus) {
			roll.options.critical ??= {};
			roll.options.critical.bonusDamage = syntheticCriticalBonus;
		} else if (roll.options.critical && typeof roll.options.critical === 'object' && Object.hasOwn(roll.options.critical, 'bonusDamage')) {
			delete roll.options.critical.bonusDamage;
		}
		if (bonusRoll.criticalStatic) {
			roll.options.critical ??= {};
			roll.options.critical.multiplier = 1;
			roll.options.critical.bonusDice = 0;
			roll.options.critical.powerfulCritical = false;
			roll.options.critical.multiplyNumeric = false;
		} else if (roll.options.critical && typeof roll.options.critical === 'object') {
			for (const key of ['multiplier', 'bonusDice', 'powerfulCritical', 'multiplyNumeric']) delete roll.options.critical[key];
		}
		roll.data ??= {};
		rolls[rollIndex] = roll;
	}
}

export function captureBaseCriticalBonusDamage(ac5eConfig, rolls) {
	const preserved = ac5eConfig?.preservedInitialData;
	if (!preserved || !Array.isArray(rolls)) return;
	const baseByRoll = Array.isArray(preserved.baseCriticalBonusDamageByRoll) ? [...preserved.baseCriticalBonusDamageByRoll] : [];
	const baseRolls = getNonSyntheticDamageRolls(rolls);
	for (let index = 0; index < baseRolls.length; index++) {
		if (typeof baseByRoll[index] === 'string') continue;
		baseByRoll[index] = normalizeCriticalBonusDamageFormula(baseRolls[index]?.options?.critical?.bonusDamage);
	}
	if (baseByRoll.length > baseRolls.length) baseByRoll.length = baseRolls.length;
	preserved.baseCriticalBonusDamageByRoll = baseByRoll;
}

export function syncCriticalStaticBonusDamageRollOptions(ac5eConfig, rolls) {
	if (!ac5eConfig?.preservedInitialData || !Array.isArray(rolls)) return;
	captureBaseCriticalBonusDamage(ac5eConfig, rolls);
	const preserved = ac5eConfig.preservedInitialData;
	const baseByRoll = Array.isArray(preserved.baseCriticalBonusDamageByRoll) ? preserved.baseCriticalBonusDamageByRoll : [];
	const activeByRoll = Array.isArray(preserved.activeCriticalBonusDamageByRoll) ? preserved.activeCriticalBonusDamageByRoll : [];
	const activeAdvDisByRoll = Array.isArray(preserved.activeAdvDis) ? preserved.activeAdvDis : Array.isArray(rolls) ? rolls.map(() => preserved.activeAdvDis ?? '') : [];
	for (let index = 0; index < rolls.length; index++) {
		const roll = rolls[index];
		if (!roll || typeof roll !== 'object') continue;
		if (isSyntheticBonusRoll(roll)) continue;
		roll.options ??= {};
		const foldBaseCriticalIntoFormula = !!activeAdvDisByRoll[index];
		const baseBonus = foldBaseCriticalIntoFormula ? '' : normalizeCriticalBonusDamageFormula(baseByRoll[index]);
		const ac5eBonus = normalizeCriticalBonusDamageFormula(activeByRoll[index]);
		const combined = [baseBonus, ac5eBonus].filter(Boolean).join(' + ');
		if (combined) {
			roll.options.critical ??= {};
			roll.options.critical.bonusDamage = combined;
		} else if (roll.options.critical && typeof roll.options.critical === 'object' && Object.hasOwn(roll.options.critical, 'bonusDamage')) {
			delete roll.options.critical.bonusDamage;
		}
	}
}

function _getDamageDiceStepFromEntry(entry, value) {
	const parsed = Number(
		String(value ?? '')
			.replace('+', '')
			.trim(),
	);
	if (Number.isNaN(parsed)) return 0;
	if (entry?.mode === 'diceDowngrade') return parsed > 0 ? -parsed : parsed;
	return parsed;
}

function _getDamageDiceSetFromEntry(entry) {
	const match = entry.values
		.find((value) => typeof value === 'string' && /^d\d+$/i.test(value))
		?.match(/^d(\d+)$/i);
	return match ? parseInt(match[1], 10) : null;
}

function _applyDamageDiceAlteration(sides, { steps = 0, setSides = null } = {}, progression) {
	return setSides ?? _shiftDamageDieSize(sides, steps, progression);
}

function _getDamageDiceAlterationEntries(config, types) {
	return [...getDamageEntriesByMode(config, types, 'diceUpgrade'), ...getDamageEntriesByMode(config, types, 'diceDowngrade'), ...getDamageEntriesByMode(config, types, 'modifyDenomination')];
}

function _getDamageDiceStepProgression() {
	const dice = CONFIG?.Dice?.fulfillment?.dice ?? {};
	const sizes = Object.keys(dice)
		.map((key) => key.match(/^d(\d+)$/i)?.[1])
		.filter(Boolean)
		.map((n) => Number(n))
		.filter((n) => Number.isInteger(n) && n > 0)
		.sort((a, b) => a - b);
	return sizes.length ? sizes : [4, 6, 8, 10, 12, 20, 100];
}

function _shiftDamageDieSize(sides, steps, progression) {
	const current = Number(sides);
	if (!Number.isInteger(current) || !Number.isFinite(steps) || steps === 0) return current;
	const index = progression.indexOf(current);
	if (index < 0) return current;
	const nextIndex = Math.max(0, Math.min(progression.length - 1, index + steps));
	return progression[nextIndex] ?? current;
}

export function applyOrResetFormulaChanges(elem, getConfigAC5E, mode = 'apply', baseFormulas, damageTypesByIndex = [], rollConfig) {
	const formulas =
		Array.isArray(baseFormulas) && baseFormulas.length ?
			baseFormulas
		:	Array.from(elem?.querySelectorAll?.('.formula') ?? [])
				.map((el) => el.textContent?.trim())
				.filter(Boolean);
	if (!formulas.length) return false;
	const damageModifierEntries = normalizeDamageModifierEntries(getConfigAC5E);
	const formulaOperatorEntries = damageModifierEntries.filter((entry) => isFormulaOperatorDamageModifier(entry.value));
	const allTypes = new Set(damageTypesByIndex.filter(Boolean).map((type) => String(type).toLowerCase()));
	const selectedOptinIds = new Set(Object.keys(getConfigAC5E.optinSelected ?? {}).filter((key) => _isOptinSelectionActive(getConfigAC5E.optinSelected[key])));
	const isOptinEntrySelected = (entry) => entry?.forceOptin || (entry?.id && selectedOptinIds.has(entry.id));
	const resolveEntryOptinScaleValue = (rawValue, entry) => {
		if (typeof rawValue !== 'string' || !/(?:\(optinScale\)|\boptinScale\b|\(bonusScale\)|\bbonusScale\b)/i.test(rawValue)) return rawValue;
		const selection = getConfigAC5E?.optinSelected?.[entry?.id];
		const scale = _getOptinSelectionScale(selection);
		if (!Number.isFinite(scale)) return rawValue;
		return rawValue
			.replace(/\(optinScale\)/gi, scale)
			.replace(/\boptinScale\b/gi, scale)
			.replace(/\(bonusScale\)/gi, scale)
			.replace(/\bbonusScale\b/gi, scale);
	};
	const damageBonusEntries = getCollectedDamageEntries(getConfigAC5E, 'bonus', { raw: true }).filter((entry) => !(entry?.optin || entry?.forceOptin) || isOptinEntrySelected(entry));
	const damageTypeOverrideEntries = getCollectedDamageEntries(getConfigAC5E, 'typeOverride', { raw: true }).filter(
		(entry) => !(entry?.optin || entry?.forceOptin) || isOptinEntrySelected(entry),
	);
	const targetedDamageTypeOverrideEntries = damageTypeOverrideEntries.filter((entry) => resolveEntryAddTo(entry).optinId);
	const baseDamageTypeOverrideEntries = damageTypeOverrideEntries.filter((entry) => !resolveEntryAddTo(entry).optinId);
	debugTypeOverrideLog('collected entries', damageTypeOverrideEntries.map((entry) => ({
		label: entry?.label ?? entry?.name,
		id: entry?.id,
		set: entry?.set,
		addTo: entry?.addTo,
		requiredDamageTypes: entry?.requiredDamageTypes,
		optin: entry?.optin,
		forceOptin: entry?.forceOptin,
	})));
	const subjectAdvantage = _filterOptinEntries(getConfigAC5E.subject.advantage, getConfigAC5E.optinSelected);
	const opponentAdvantage = _filterOptinEntries(getConfigAC5E.opponent.advantage, getConfigAC5E.optinSelected);
	const subjectDisadvantage = _filterOptinEntries(getConfigAC5E.subject.disadvantage, getConfigAC5E.optinSelected);
	const opponentDisadvantage = _filterOptinEntries(getConfigAC5E.opponent.disadvantage, getConfigAC5E.optinSelected);
	if (!getConfigAC5E.preservedInitialData) getConfigAC5E.preservedInitialData = buildDamagePreservedInitialData(formulas);
	const {
		formulas: originals,
		activeModifiers,
		activeExtraDice,
		activeCriticalStaticExtraDice,
		activeCriticalStaticExtraDiceMultipliers,
		activeExtraDiceMultipliers,
		activeDiceSteps,
		activeFormulaOperators,
		activeOptinBonusParts,
		activeAppendedBonusRolls,
		activeMaximize,
		activeMinimize,
		activeAdvDis,
		baseDamageTypeByRoll,
		baseDamageTypesByRoll,
		activeDamageTypeByRoll,
		activeDamageTypesByRoll,
	} = getConfigAC5E.preservedInitialData;
	const baseDamageTypeArray = Array.isArray(baseDamageTypeByRoll) ? baseDamageTypeByRoll : formulas.map(() => undefined);
	const baseDamageTypesArray = Array.isArray(baseDamageTypesByRoll) ? baseDamageTypesByRoll.map((types) => normalizeDamageTypeList(types)) : formulas.map(() => []);
	const bonusPartsByRoll = formulas.map(() => []);
	const bonusPartOptinIdsByRoll = formulas.map(() => []);
	const getBonusPartOptinId = (entry) => String(entry?.optinId ?? entry?.id ?? '').trim().toLowerCase();
	const addBonusPart = (index, part, entry) => {
		bonusPartsByRoll[index].push(part);
		bonusPartOptinIdsByRoll[index].push(getBonusPartOptinId(entry));
	};
	const criticalBonusPartsByRoll = formulas.map(() => []);
	const activeDamageTypesArray = Array.isArray(activeDamageTypesByRoll) ? activeDamageTypesByRoll.map((types) => normalizeDamageTypeList(types)) : originals.map(() => []);
	const effectiveDamageTypeStateByRoll = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index) ?? baseDamageTypeArray[index];
		const baselineTypes = normalizeDamageTypeList(baseDamageTypesArray[index]);
		const baselineType =
			typeof baseDamageTypeArray[index] === 'string' && baseDamageTypeArray[index].trim() ? baseDamageTypeArray[index].trim().toLowerCase()
			: baselineTypes[0];
		let nextTypes = baselineTypes.length ? [...baselineTypes] : [];
		let nextType = baselineType;
		for (const entry of baseDamageTypeOverrideEntries) {
			const typeOverrideSelectedTypes = new Set([...allTypes, ...baselineTypes, baselineType].filter(Boolean));
			const typeOverrideGateType = baselineType ?? rollType;
			const applies = shouldApplyDamageEntryToRoll(entry, index, typeOverrideGateType, { selectedTypes: typeOverrideSelectedTypes });
			debugTypeOverrideBreakpoint('base-override-decision', {
				index,
				label: entry?.label ?? entry?.name,
				id: entry?.id,
				rollType,
				typeOverrideGateType,
				baselineType,
				baselineTypes,
				currentTypes: nextTypes,
				overrideSet: entry?.set,
				addTo: entry?.addTo,
				requiredDamageTypes: entry?.requiredDamageTypes,
				selectedTypes: [...typeOverrideSelectedTypes],
				applies,
			});
			if (!applies) continue;
			const overrideTypes = parseDamageTypeOverrideSet(entry?.set, nextTypes.length ? nextTypes : [nextType]);
			if (!overrideTypes.length) continue;
			const currentSelectedType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
			const activityRef = getConfigAC5E.options?.activity;
			const activity = activityRef?.item ? activityRef : _safeFromUuidSync(activityRef?.uuid ?? activityRef ?? getConfigAC5E.options?.damageActivityUuid);
			const lastType = activity?.id ? activity.item?.getFlag?.('dnd5e', `last.${activity.id}.damageType.${index}`) : undefined;
			nextTypes = [...overrideTypes];
			nextType =
				areStringArraysEqual(activeDamageTypesArray[index], overrideTypes) && overrideTypes.includes(currentSelectedType) ? currentSelectedType
				: String(entry?.set ?? '').trim().startsWith('+') && overrideTypes.includes(nextType) ? nextType
				: overrideTypes.includes(lastType) ? lastType
				: overrideTypes[0];
			debugTypeOverrideLog('apply base override', {
				index,
				label: entry?.label ?? entry?.name,
				rollType,
				currentSelectedType,
				lastType,
				activityUuid: activity?.uuid,
				overrideTypes,
				nextType,
			});
		}
		const resolved = { type: nextType, types: nextTypes };
		debugTypeOverrideLog('resolved base roll state', {
			index,
			rollType,
			baselineType,
			baselineTypes,
			resolved,
		});
		return resolved;
	});
	const getEffectiveDamageRollType = (index) => effectiveDamageTypeStateByRoll[index]?.type;
	const existingRollIndexByType = new Map();
	formulas.forEach((_, index) => {
		const rollType = getEffectiveDamageRollType(index);
		if (rollType && !existingRollIndexByType.has(rollType)) existingRollIndexByType.set(rollType, index);
	});
	const damageModifierValuesByRoll = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		return damageModifierEntries
			.filter((entry) => shouldApplyDamageEntryToRoll(entry, index, rollType, { selectedTypes: allTypes }))
			.map((entry) => entry.value)
			.filter((value) => typeof value === 'string');
	});
	const rollOptionModifierStateByRoll = damageModifierValuesByRoll.map((values) => getDamageRollOptionModifierState(values));
	const suffixesByRoll = damageModifierValuesByRoll.map((values) =>
		values
			.filter((value) => isDiceTermSuffixDamageModifier(value))
			.map((value) => normalizeDiceTermModifier(value))
			.filter(Boolean)
			.join('')
	);
	const baseSuffixesByRoll = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		return damageModifierEntries
			.filter((entry) => resolveEntryAddTo(entry).parts === 'base' && shouldApplyDamageEntryToRoll(entry, index, rollType, { selectedTypes: allTypes }))
			.map((entry) => entry.value)
			.filter((value) => isDiceTermSuffixDamageModifier(value))
			.map((value) => normalizeDiceTermModifier(value))
			.filter(Boolean)
			.join('');
	});
	const bundledBonusSuffixesByRoll = formulas.map((_, index) => {
		if (index !== 0) return '';
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		return damageModifierEntries
			.filter((entry) => {
				const addTo = resolveEntryAddTo(entry);
				return addTo.parts === 'bonus' && hasRequiredDamageTypes(entry, allTypes) && _addToAllowsRollType(addTo, rollType);
			})
			.map((entry) => entry.value)
			.filter((value) => isDiceTermSuffixDamageModifier(value))
			.map((value) => normalizeDiceTermModifier(value))
			.filter(Boolean)
			.join('');
	});
	const activeModifierStateByRoll = suffixesByRoll.map((suffix, index) => {
		const bonusSuffix = bundledBonusSuffixesByRoll[index] ?? '';
		return suffix || bonusSuffix ? `${suffix}|${bonusSuffix}` : '';
	});
	const appendedBonusRollsByKey = new Map();
	const appendedCriticalBonusRollsByKey = new Map();
	const getSyntheticBonusRollKey = (types = []) => {
		const normalizedTypes = types.map((type) => String(type ?? '').trim().toLowerCase()).filter(Boolean);
		if (!normalizedTypes.length) return '';
		return normalizedTypes.join('|');
	};
	const addSyntheticBonusRollPart = (types, part, criticalStatic, entry) => {
		const normalizedTypes = types.map((type) => String(type ?? '').trim().toLowerCase()).filter(Boolean);
		if (!part) return false;
		const key = getSyntheticBonusRollKey(normalizedTypes);
		if (!key && !criticalStatic) return false;
		const targetMap = criticalStatic ? appendedCriticalBonusRollsByKey : appendedBonusRollsByKey;
		const existing = targetMap.get(key) ?? {
			type: normalizedTypes[0],
			types: [...normalizedTypes],
			parts: [],
			optinIds: [],
		};
		existing.parts.push(part);
		existing.optinIds.push(getBonusPartOptinId(entry));
		targetMap.set(key, existing);
		const discoveredNewType = normalizedTypes.some((type) => !allTypes.has(type));
		for (const type of normalizedTypes) allTypes.add(type);
		return discoveredNewType;
	};
	const applyBonusPartToType = (rollType, part, criticalStatic = false, entry = null) => {
		if (!part || !rollType) return false;
		const normalizedType = String(rollType).toLowerCase();
		if (criticalStatic) return addSyntheticBonusRollPart([normalizedType], part, true, entry);
		const targetIndex = existingRollIndexByType.get(normalizedType);
		if (Number.isInteger(targetIndex)) {
			addBonusPart(targetIndex, part, entry);
			return false;
		}
		return addSyntheticBonusRollPart([normalizedType], part, false, entry);
	};
	const applyExplicitBonusEntry = (entry, values) => {
		let discoveredNewType = false;
		const addTo = resolveEntryAddTo(entry);
		const parsedParts = values
			.map((value) => extractImplicitBonusDamageType(resolveEntryOptinScaleValue(String(value ?? '').trim(), entry)))
			.filter((part) => part.formula);
		const parts = parsedParts.map((part) => part.formula);
		if (!parsedParts.length) return discoveredNewType;
		if (addTo.parts === 'all' && !addTo.includeTypes.length && parsedParts.every((part) => part.type)) {
			formulas.forEach((_, index) => {
				const rollType = getEffectiveDamageRollType(index);
				if (!shouldApplyDamageEntryToRoll(entry, index, rollType, { selectedTypes: allTypes })) return;
				const criticalOnly = isCriticalStaticBonusEntry(entry);
				for (const part of parsedParts) {
					const types = normalizeDamageTypeList(part.types);
					if (types.length > 1) {
						discoveredNewType = addSyntheticBonusRollPart(types, part.formula, criticalOnly, entry) || discoveredNewType;
						continue;
					}
					discoveredNewType = applyBonusPartToType(part.type, part.formula, criticalOnly, entry) || discoveredNewType;
				}
			});
			return discoveredNewType;
		}
		if (addTo.includeTypes.length) {
			const matchedTypes = new Set();
			for (const parsedPart of parsedParts) {
				const inlineTypes = normalizeDamageTypeList(parsedPart.types);
				if (inlineTypes.length > 1) {
					const allowedTypes = inlineTypes.filter((type) => _addToAllowsRollType(addTo, type));
					if (allowedTypes.length) discoveredNewType = addSyntheticBonusRollPart(allowedTypes, parsedPart.formula, isCriticalStaticBonusEntry(entry), entry) || discoveredNewType;
					for (const type of allowedTypes) matchedTypes.add(type);
					continue;
				}
				if (parsedPart.type) {
					const normalizedType = String(parsedPart.type).toLowerCase();
					if (!_addToAllowsRollType(addTo, normalizedType)) continue;
					discoveredNewType = applyBonusPartToType(normalizedType, parsedPart.formula, isCriticalStaticBonusEntry(entry), entry) || discoveredNewType;
					matchedTypes.add(normalizedType);
					continue;
				}
				for (const type of addTo.includeTypes) {
					const normalizedType = String(type).toLowerCase();
					const targetIndex = existingRollIndexByType.get(normalizedType);
					if (Number.isInteger(targetIndex)) {
						const rollType = getEffectiveDamageRollType(targetIndex);
						if (!shouldApplyDamageEntryToRoll(entry, targetIndex, rollType, { selectedTypes: allTypes })) continue;
						const criticalOnly = isCriticalStaticBonusEntry(entry);
						if (criticalOnly) discoveredNewType = addSyntheticBonusRollPart([normalizedType], parsedPart.formula, true, entry) || discoveredNewType;
						else addBonusPart(targetIndex, parsedPart.formula, entry);
						matchedTypes.add(normalizedType);
					}
				}
			}
			if (addTo.parts !== 'base') {
				for (const key of new Set([...appendedBonusRollsByKey.keys(), ...appendedCriticalBonusRollsByKey.keys()])) {
					if (matchedTypes.has(String(key).toLowerCase())) continue;
					if (!_addToAllowsRollType(addTo, key)) continue;
					for (const part of parts) discoveredNewType = applyBonusPartToType(key, part, isCriticalStaticBonusEntry(entry), entry) || discoveredNewType;
				}
			}
			return discoveredNewType;
		}
		formulas.forEach((_, index) => {
			const rollType = getEffectiveDamageRollType(index);
			if (!shouldApplyDamageEntryToRoll(entry, index, rollType, { selectedTypes: allTypes })) return;
				const criticalOnly = isCriticalStaticBonusEntry(entry);
			for (const part of parts) {
				if (criticalOnly) discoveredNewType = addSyntheticBonusRollPart([rollType], part, true, entry) || discoveredNewType;
				else addBonusPart(index, part, entry);
			}
		});
		if (addTo.parts !== 'base') {
			const targetMap = isCriticalStaticBonusEntry(entry) ? appendedCriticalBonusRollsByKey : appendedBonusRollsByKey;
			for (const key of new Set([...appendedBonusRollsByKey.keys(), ...appendedCriticalBonusRollsByKey.keys()])) {
				const existing = targetMap.get(key);
				if (!existing) continue;
				if (!_addToAllowsRollType(addTo, key)) continue;
				existing.parts.push(...parts);
				existing.optinIds.push(...parts.map(() => getBonusPartOptinId(entry)));
				targetMap.set(key, existing);
			}
		}
		return discoveredNewType;
	};
	let pendingDamageBonusEntries = [...damageBonusEntries];
	let shouldRetryPendingBonusEntries = true;
	while (pendingDamageBonusEntries.length && shouldRetryPendingBonusEntries) {
		shouldRetryPendingBonusEntries = false;
		const nextPendingDamageBonusEntries = [];
		for (const entry of pendingDamageBonusEntries) {
			if (!isDamageEntryEligibleForSelectedTypes(entry, allTypes)) {
				nextPendingDamageBonusEntries.push(entry);
				continue;
			}
			const values = Array.isArray(entry.values) ? entry.values : [];
			if (hasExplicitAddTo(entry)) {
				const discoveredNewType = applyExplicitBonusEntry(entry, values);
				shouldRetryPendingBonusEntries ||= discoveredNewType;
				continue;
			}
			for (const value of values) {
				const resolvedValue = resolveEntryOptinScaleValue(value, entry);
				const { formula: part, type: inlineDamageType, types: inlineDamageTypes } = extractImplicitBonusDamageType(resolvedValue);
				if (!part) continue;
			const criticalOnly = isCriticalStaticBonusEntry(entry);
				if (inlineDamageTypes.length > 1) {
					shouldRetryPendingBonusEntries = addSyntheticBonusRollPart(inlineDamageTypes, part, criticalOnly, entry) || shouldRetryPendingBonusEntries;
					continue;
				}
				if (!inlineDamageType) {
					if (bonusPartsByRoll.length) {
					const rollType = getEffectiveDamageRollType(0);
						if (criticalOnly) shouldRetryPendingBonusEntries = addSyntheticBonusRollPart([rollType], part, true, entry) || shouldRetryPendingBonusEntries;
						else addBonusPart(0, part, entry);
					}
					continue;
				}
				shouldRetryPendingBonusEntries = applyBonusPartToType(inlineDamageType, part, criticalOnly, entry) || shouldRetryPendingBonusEntries;
			}
		}
		pendingDamageBonusEntries = nextPendingDamageBonusEntries;
	}
	const targetedDiceStepsByOptinId = new Map();
	for (const entry of _getDamageDiceAlterationEntries(getConfigAC5E, allTypes)) {
		if ((entry.optin || entry.forceOptin) && !isOptinEntrySelected(entry)) continue;
		const optinId = resolveEntryAddTo(entry).optinId;
		if (!optinId) continue;
		const current = targetedDiceStepsByOptinId.get(optinId) ?? { steps: 0, setSides: null };
		current.steps += (Array.isArray(entry.values) ? entry.values : []).reduce((total, value) => total + _getDamageDiceStepFromEntry(entry, value), 0);
		current.setSides = _getDamageDiceSetFromEntry(entry) ?? current.setSides;
		targetedDiceStepsByOptinId.set(optinId, current);
	}
	const targetedExtraDiceByOptinId = new Map();
	for (const entry of getDamageEntriesByMode(getConfigAC5E, allTypes, 'extraDice')) {
		const { optinId } = resolveEntryAddTo(entry);
		if (!optinId || ((entry.optin || entry.forceOptin) && !isOptinEntrySelected(entry))) continue;
		const adjustments = targetedExtraDiceByOptinId.get(optinId) ?? [];
		for (const value of entry.values ?? []) {
			adjustments.push({ ..._parseExtraDiceValue(value), criticalStatic: isCriticalStaticExtraDiceEntry(entry) });
		}
		targetedExtraDiceByOptinId.set(optinId, adjustments);
	}
	const formulaReplacementData = getDamageFormulaReplacementData(getConfigAC5E);
	const criticalOptions = (index) => ({
		...rollConfig?.critical,
		...(index < formulas.length ? rollConfig?.rolls?.[index]?.options?.critical : {}),
	});
	const modifyTargetedExtraDice = (formula, optinId, isCriticalRoll, criticalParts, critical) => {
		const adjustments = targetedExtraDiceByOptinId.get(optinId);
		const alteration = targetedDiceStepsByOptinId.get(optinId);
		if (!adjustments?.length && !alteration) return formula;
		let additive = 0;
		let multiplier = 1;
		let criticalAdditive = 0;
		let criticalMultiplier = 1;
		for (const adjustment of adjustments ?? []) {
			if (adjustment.criticalStatic && isCriticalRoll) {
				criticalAdditive += adjustment.additive;
				criticalMultiplier *= adjustment.multiplier;
			} else {
				additive += adjustment.additive;
				multiplier *= adjustment.multiplier;
			}
		}
		const source = adjustments?.length ? resolveDamageFormulaDataReferences(formula, formulaReplacementData) : formula;
		return source.replace(/(\d*)d(\d+)([a-z0-9]*)?/gi, (match, count, sides, suffix = '') => {
			const originalCount = Number(count || 1);
			const modifiedCount = Math.max(0, originalCount * multiplier + additive);
			const nextSides = alteration ? _applyDamageDiceAlteration(sides, alteration, _getDamageDiceStepProgression()) : sides;
			const criticalCount = originalCount * Math.max(0, criticalMultiplier - 1) + criticalAdditive;
			const nextCount = applyCriticalStaticDiceCount(modifiedCount, criticalCount, nextSides, suffix, critical, criticalParts);
			return `${count || nextCount !== 1 ? nextCount : ''}d${nextSides}${suffix}`;
		});
	};
	const targetedBonusRollsByKey = new Map();
	for (let index = 0; index < bonusPartsByRoll.length; index++) {
		const retainedParts = [];
		const retainedOptinIds = [];
		for (let partIndex = 0; partIndex < bonusPartsByRoll[index].length; partIndex++) {
			const part = bonusPartsByRoll[index][partIndex];
			const optinId = bonusPartOptinIdsByRoll[index][partIndex];
			const overrideEntry = targetedDamageTypeOverrideEntries.find((entry) => resolveEntryAddTo(entry).optinId === optinId);
			const baseType = getEffectiveDamageRollType(index);
			const overrideTypes = parseDamageTypeOverrideSet(overrideEntry?.set, [baseType]);
			if (!overrideTypes.length || (overrideTypes.length === 1 && overrideTypes[0] === baseType)) {
				retainedParts.push(part);
				retainedOptinIds.push(optinId);
				continue;
			}
			const key = overrideTypes.join('|');
			const synthetic = targetedBonusRollsByKey.get(key) ?? { type: overrideTypes[0], types: overrideTypes, parts: [], optinIds: [] };
			synthetic.parts.push(part);
			synthetic.optinIds.push(optinId);
			targetedBonusRollsByKey.set(key, synthetic);
		}
		bonusPartsByRoll[index] = retainedParts;
		bonusPartOptinIdsByRoll[index] = retainedOptinIds;
	}
	// Preserve identical bonus parts from distinct sources. Rerender stability is handled
	// by the preserved baseline/state machinery, so value-based dedupe would under-apply
	// cases like two separate +1 damage bonuses.
	const appendedBonusRollEntries = [
		...targetedBonusRollsByKey.values().map((entry) => ({ entry, criticalStatic: false })),
		...appendedBonusRollsByKey.values().map((entry) => ({ entry, criticalStatic: false })),
		...appendedCriticalBonusRollsByKey.values().map((entry) => ({ entry, criticalStatic: true })),
	];
	const appendedBonusRolls = appendedBonusRollEntries.map(({ entry, criticalStatic }, offset) => {
		let syntheticRollTypes = Array.isArray(entry.types) ? normalizeDamageTypeList(entry.types) : [];
		let syntheticRollType = typeof entry.type === 'string' && entry.type.trim() ? entry.type.trim().toLowerCase() : syntheticRollTypes[0];
		for (const typeOverrideEntry of baseDamageTypeOverrideEntries) {
			if (!shouldApplyDamageEntryToSyntheticRoll(typeOverrideEntry, syntheticRollType, syntheticRollTypes, { selectedTypes: allTypes })) continue;
			const overrideTypes = parseDamageTypeOverrideSet(typeOverrideEntry?.set, syntheticRollTypes.length ? syntheticRollTypes : [syntheticRollType]);
			if (!overrideTypes.length) continue;
			syntheticRollTypes = [...overrideTypes];
			syntheticRollType = overrideTypes.includes(syntheticRollType) ? syntheticRollType : overrideTypes[0];
		}
		const modifierValues = damageModifierEntries
			.filter((modifierEntry) => shouldApplyDamageEntryToSyntheticRoll(modifierEntry, syntheticRollType, syntheticRollTypes, { selectedTypes: allTypes }))
			.map((modifierEntry) => modifierEntry.value)
			.filter((value) => typeof value === 'string');
		const hasAdvantage = [...subjectAdvantage, ...opponentAdvantage]
			.some((advantageEntry) => shouldApplyDamageEntryToSyntheticRoll(advantageEntry, syntheticRollType, syntheticRollTypes, { selectedTypes: allTypes }));
		const hasDisadvantage = [...subjectDisadvantage, ...opponentDisadvantage]
			.some((disadvantageEntry) => shouldApplyDamageEntryToSyntheticRoll(disadvantageEntry, syntheticRollType, syntheticRollTypes, { selectedTypes: allTypes }));
		const criticalParts = [];
		const rollIndex = formulas.length + offset;
		const isCriticalRoll = !criticalStatic && isRollCriticalForExtraDice(getConfigAC5E, rollIndex);
		const critical = criticalOptions(rollIndex);
		let baseFormula = entry.parts?.length ? entry.parts.map((part, index) =>
			modifyTargetedExtraDice(part, entry.optinIds?.[index], isCriticalRoll, criticalParts, critical)
		).join(' + ') : '0';
		const appliesToSynthetic = (change) => (!(change.optin || change.forceOptin) || isOptinEntrySelected(change))
			&& !resolveEntryAddTo(change).optinId
			&& shouldApplyDamageEntryToSyntheticRoll(change, syntheticRollType, syntheticRollTypes, { selectedTypes: allTypes });
		const alteration = { steps: 0, setSides: null };
		for (const change of _getDamageDiceAlterationEntries(getConfigAC5E, allTypes).filter(appliesToSynthetic)) {
			for (const value of change.values ?? []) alteration.steps += _getDamageDiceStepFromEntry(change, value);
			alteration.setSides = _getDamageDiceSetFromEntry(change) ?? alteration.setSides;
		}
		const extraDice = { additive: 0, multiplier: 1, criticalStaticAdditive: 0, criticalStaticMultiplier: 1 };
		for (const change of getDamageEntriesByMode(getConfigAC5E, allTypes, 'extraDice').filter(appliesToSynthetic)) {
			for (const value of change.values ?? []) {
				const parsed = _parseExtraDiceValue(value);
				if (change.criticalStatic && isCriticalRoll) {
					extraDice.criticalStaticAdditive += parsed.additive;
					extraDice.criticalStaticMultiplier *= parsed.multiplier;
				} else {
					extraDice.additive += parsed.additive;
					extraDice.multiplier *= parsed.multiplier;
				}
			}
		}
		baseFormula = baseFormula.replace(/(\d*)d(\d+)([a-z0-9]*)?/gi, (match, count, sides, existing = '') => {
			const originalCount = Number(count || 1);
			const modifiedCount = Math.max(0, originalCount * extraDice.multiplier + extraDice.additive);
			const nextSides = _applyDamageDiceAlteration(sides, alteration, _getDamageDiceStepProgression());
			const criticalCount = originalCount * Math.max(0, extraDice.criticalStaticMultiplier - 1) + extraDice.criticalStaticAdditive;
			const nextCount = applyCriticalStaticDiceCount(modifiedCount, criticalCount, nextSides, existing, critical, criticalParts);
			return `${count || nextCount !== 1 ? nextCount : ''}d${nextSides}${existing}`;
		});
		// Keep leading negative dice at the top level for the system's damage breakdown.
		const formulaState = applyDamageFormulaModifiers(baseFormula.startsWith('-') ? `0 ${baseFormula}` : baseFormula, modifierValues);
		const criticalFormula = applyDamageFormulaModifiers(criticalParts.join(' + '), modifierValues).formula;
		return {
			formula: wrapDamageFormulaAdvantage(formulaState.formula, getDamageAdvantageModifierToken(hasAdvantage, hasDisadvantage)),
			criticalFormula: wrapDamageFormulaAdvantage(criticalFormula, getDamageAdvantageModifierToken(hasAdvantage, hasDisadvantage)),
			type: syntheticRollType,
			types: [...syntheticRollTypes],
			maximize: formulaState.maximize,
			minimize: formulaState.minimize,
			modifierSuffix: formulaState.modifierSuffix,
			formulaOperators: [...formulaState.formulaOperators],
			criticalStatic,
		};
	});
	const extraDiceAdjustments = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		const isCriticalRoll = isRollCriticalForExtraDice(getConfigAC5E, index);
		const entries = getDamageEntriesByMode(getConfigAC5E, allTypes, 'extraDice');
		let baseAdditive = 0;
		let baseMultiplier = 1;
		let baseCriticalStaticAdditive = 0;
		let baseCriticalStaticMultiplier = 1;
		for (const entry of entries) {
			if (entry.optin) continue;
			const appliesToRoll = shouldApplyDamageEntryToRoll(entry, index, rollType);
			if (ac5e?.debug?.damageExtraDice)
				console.warn('AC5E extraDice base', {
					label: entry?.label ?? entry?.name,
					id: entry?.id,
					requiredDamageTypes: entry?.requiredDamageTypes,
					addTo: resolveEntryAddTo(entry),
					rollIndex: index,
					rollType,
					appliesToRoll,
				});
			if (!appliesToRoll) continue;
			const criticalStatic = isCriticalStaticExtraDiceEntry(entry);
			for (const value of Array.isArray(entry.values) ? entry.values : []) {
				const parsed = _parseExtraDiceValue(value);
				if (criticalStatic && isCriticalRoll) {
					baseCriticalStaticAdditive += parsed.additive;
					baseCriticalStaticMultiplier *= parsed.multiplier;
					continue;
				}
				baseAdditive += parsed.additive;
				baseMultiplier *= parsed.multiplier;
			}
		}
		const optinAdjustments = getOptinExtraDiceAdjustments(getConfigAC5E, allTypes, getConfigAC5E.optinSelected, index, rollType, isCriticalRoll);
		return {
			additive: baseAdditive + optinAdjustments.additive,
			multiplier: baseMultiplier * optinAdjustments.multiplier,
			criticalStaticAdditive: baseCriticalStaticAdditive + optinAdjustments.criticalStaticAdditive,
			criticalStaticMultiplier: baseCriticalStaticMultiplier * optinAdjustments.criticalStaticMultiplier,
		};
	});
	const diceStepTotals = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		const entries = _getDamageDiceAlterationEntries(getConfigAC5E, allTypes);
		const alteration = { steps: 0, setSides: null };
		for (const entry of entries) {
			if ((entry.optin || entry.forceOptin) && !isOptinEntrySelected(entry)) continue;
			if (resolveEntryAddTo(entry).optinId) continue;
			if (!shouldApplyDamageEntryToRoll(entry, index, rollType)) continue;
			for (const value of Array.isArray(entry.values) ? entry.values : []) alteration.steps += _getDamageDiceStepFromEntry(entry, value);
			alteration.setSides = _getDamageDiceSetFromEntry(entry) ?? alteration.setSides;
		}
		return alteration;
	});
	const formulaOperatorTokensByRoll = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		const tokens = [];
		for (const entry of formulaOperatorEntries) {
			if (!shouldApplyDamageEntryToRoll(entry, index, rollType, { selectedTypes: allTypes })) continue;
			const token = normalizeFormulaOperatorDamageModifier(entry.value);
			if (token) tokens.push(token);
		}
		return tokens;
	});
	const getScopedAdvDis = (index, scope) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		if (scope === 'base' && index !== 0) return '';
		const appliesToScope = (entry) => {
			if (!hasRequiredDamageTypes(entry, allTypes)) return false;
			const addTo = resolveEntryAddTo(entry);
			if (!_addToAllowsRollType(addTo, rollType)) return false;
			return addTo.parts === 'all' || addTo.parts === 'global' || addTo.parts === scope;
		};
		const hasAdv =
			subjectAdvantage.some(appliesToScope) || opponentAdvantage.some(appliesToScope);
		const hasDis =
			subjectDisadvantage.some(appliesToScope) || opponentDisadvantage.some(appliesToScope);
		return getDamageAdvantageModifierToken(hasAdv, hasDis);
	};
	const baseAdvDisByRoll = formulas.map((_, index) => getScopedAdvDis(index, 'base'));
	const bonusAdvDisByRoll = formulas.map((_, index) => getScopedAdvDis(index, 'bonus'));
	const wholeAdvDisByRoll = formulas.map((_, index) => {
		const rollType = getDamageRollTypeAtIndex(getConfigAC5E, damageTypesByIndex, index);
		const appliesToWhole = (entry) => {
			if (!hasRequiredDamageTypes(entry, allTypes)) return false;
			const addTo = resolveEntryAddTo(entry);
			return ['all', 'global'].includes(addTo.parts) && _addToAllowsRollType(addTo, rollType);
		};
		return getDamageAdvantageModifierToken(
			[...subjectAdvantage, ...opponentAdvantage].some(appliesToWhole),
			[...subjectDisadvantage, ...opponentDisadvantage].some(appliesToWhole),
		);
	});
	const advDisByRoll = formulas.map((_, index) => {
		const base = baseAdvDisByRoll[index] ?? '';
		const bonus = bonusAdvDisByRoll[index] ?? '';
		return base || bonus ? `${base}|${bonus}` : '';
	});
	const activeExtraDiceArray = Array.isArray(activeExtraDice) ? activeExtraDice : originals.map(() => activeExtraDice ?? 0);
	const activeCriticalStaticExtraDiceArray = Array.isArray(activeCriticalStaticExtraDice) ? activeCriticalStaticExtraDice : originals.map(() => activeCriticalStaticExtraDice ?? 0);
	const activeCriticalStaticExtraDiceMultiplierArray =
		Array.isArray(activeCriticalStaticExtraDiceMultipliers) ? activeCriticalStaticExtraDiceMultipliers : originals.map(() => activeCriticalStaticExtraDiceMultipliers ?? 1);
	const activeExtraDiceMultiplierArray = Array.isArray(activeExtraDiceMultipliers) ? activeExtraDiceMultipliers : originals.map(() => activeExtraDiceMultipliers ?? 1);
	const activeDiceStepsArray = Array.isArray(activeDiceSteps) ? activeDiceSteps : originals.map(() => activeDiceSteps ?? 0);
	const activeFormulaOperatorsArray = Array.isArray(activeFormulaOperators) ? activeFormulaOperators.map((ops) => (Array.isArray(ops) ? [...ops] : [])) : originals.map(() => []);
	const activeOptinBonusPartsArray = Array.isArray(activeOptinBonusParts) ? activeOptinBonusParts.map((parts) => (Array.isArray(parts) ? [...parts] : [])) : originals.map(() => []);
	const activeModifiersArray = Array.isArray(activeModifiers) ? activeModifiers : originals.map(() => activeModifiers ?? '');
	const activeMaximizeArray = Array.isArray(activeMaximize) ? activeMaximize.map((value) => !!value) : originals.map(() => !!activeMaximize);
	const activeMinimizeArray = Array.isArray(activeMinimize) ? activeMinimize.map((value) => !!value) : originals.map(() => !!activeMinimize);
	const activeAdvDisArray = Array.isArray(activeAdvDis) ? activeAdvDis : originals.map(() => activeAdvDis ?? '');
	const activeDamageTypeArray = Array.isArray(activeDamageTypeByRoll) ? activeDamageTypeByRoll : originals.map(() => undefined);
	const diceRegex = /(\d*)d(\d+)([a-z0-9]*)?/gi;
	const diceProgression = _getDamageDiceStepProgression();
	const targetedCriticalPartsByRoll = originals.map(() => []);
	const displayedBonusPartsByRoll = bonusPartsByRoll.map((parts, index) => parts.map((part, partIndex) => {
		const optinId = bonusPartOptinIdsByRoll[index]?.[partIndex];
		return modifyTargetedExtraDice(part, optinId, isRollCriticalForExtraDice(getConfigAC5E, index), targetedCriticalPartsByRoll[index], criticalOptions(index));
	}));
	const criticalBonusDamageByRoll = originals.map(() => '');
	getConfigAC5E.preservedInitialData.modified = originals.map((formula, index) => {
		// dnd5e must retain this standalone part to refresh its applied rule bonus.
		const formulaParts = formula.split('+').map((part) => part.trim());
		const hasRuleBonus = formulaParts.includes('@ruleBonus');
		if (hasRuleBonus) formula = formulaParts.filter((part) => part !== '@ruleBonus').join(' + ');
		const optinBonusParts = displayedBonusPartsByRoll[index] ?? [];
		const baseCriticalBonusDamage = normalizeCriticalBonusDamageFormula(getConfigAC5E.preservedInitialData?.baseCriticalBonusDamageByRoll?.[index]);
		const baseAdvDis = baseAdvDisByRoll[index] ?? '';
		const bonusAdvDis = bonusAdvDisByRoll[index] ?? '';
		const suffix = suffixesByRoll[index] ?? '';
		const baseSuffix = baseSuffixesByRoll[index] ?? '';
		const bonusSuffix = `${suffix.replace(baseSuffix, '')}${bundledBonusSuffixesByRoll[index] ?? ''}`;
		const baseFormula = getConfigAC5E.preservedInitialData.baseFormulas?.[index];
		const resolvedBaseFormula = resolveDamageFormulaDataReferences(String(baseFormula ?? formula), formulaReplacementData);
		const baseFormulaLength = resolvedBaseFormula.length;
		const rollOptionModifierState = rollOptionModifierStateByRoll[index] ?? {};
		const formulaSource = (baseAdvDis || bonusAdvDis) && baseCriticalBonusDamage ? `${formula} + ${baseCriticalBonusDamage}` : formula;
		const resolvedFormula = resolveDamageFormulaDataReferences(formulaSource, formulaReplacementData);
		const extraDiceAdditive = extraDiceAdjustments[index]?.additive ?? 0;
		const extraDiceCriticalStaticAdditive = extraDiceAdjustments[index]?.criticalStaticAdditive ?? 0;
		const extraDiceCriticalStaticMultiplier = extraDiceAdjustments[index]?.criticalStaticMultiplier ?? 1;
		const extraDiceMultiplier = extraDiceAdjustments[index]?.multiplier ?? 1;
		const diceAlteration = diceStepTotals[index] ?? { steps: 0, setSides: null };
		const criticalStaticParts = [];
		const critical = criticalOptions(index);
		const transformFormula = (source, partSuffix) => source.replace(diceRegex, (match, count, sides, existing = '') => {
			const baseCount = parseInt(count || '1', 10);
			const newCount = baseCount * extraDiceMultiplier + extraDiceAdditive;
			if (newCount <= 0) return `0d${sides}${existing}`;
			const shiftedSides = _applyDamageDiceAlteration(sides, diceAlteration, diceProgression);
			const extremeModifier = getDamageExtremeDieModifier(rollOptionModifierState, shiftedSides);
			const criticalStaticCount = baseCount * Math.max(0, extraDiceCriticalStaticMultiplier - 1) + extraDiceCriticalStaticAdditive;
			const dieSuffix = `${partSuffix}${existing}${extremeModifier}`;
			const adjustedCount = applyCriticalStaticDiceCount(newCount, criticalStaticCount, shiftedSides, dieSuffix, critical, criticalStaticParts);
			const nextCount = count || adjustedCount !== 1 || extraDiceMultiplier !== 1 || extraDiceAdditive !== 0 ? adjustedCount : '';
			return `${nextCount}d${shiftedSides}${dieSuffix}`;
		});
		let baseDamageFormula = index === 0 ? transformFormula(resolvedFormula.slice(0, baseFormulaLength), suffix) : '';
		let bonusDamageFormula = transformFormula(
			(index === 0 ? resolvedFormula.slice(baseFormulaLength).replace(/^\s*\+\s*/, '') : resolvedFormula),
			bonusSuffix,
		);
		const resolvedBonusParts = optinBonusParts
			.map((part) => resolveDamageFormulaDataReferences(part, formulaReplacementData))
			.map((part) =>
				part.replace(diceRegex, (match, count, sides, existing = '') => {
					const baseCount = parseInt(count || '1', 10);
					const shiftedSides = _applyDamageDiceAlteration(sides, diceAlteration, diceProgression);
					const nextCount = count || baseCount !== 1 ? baseCount : '';
					return `${nextCount}d${shiftedSides}${bonusSuffix}${existing}${getDamageExtremeDieModifier(rollOptionModifierState, shiftedSides)}`;
				}),
			);
		if (resolvedBonusParts.length) bonusDamageFormula = bonusDamageFormula ? `${bonusDamageFormula} + ${resolvedBonusParts.join(' + ')}` : resolvedBonusParts.join(' + ');
		for (const op of formulaOperatorTokensByRoll[index] ?? []) {
			baseDamageFormula = applyFormulaOperatorToAllTerms(baseDamageFormula, op);
			bonusDamageFormula = applyFormulaOperatorToAllTerms(bonusDamageFormula, op);
		}
		const wholeAdvDis = wholeAdvDisByRoll[index] ?? '';
		let nextFormula;
		if (baseDamageFormula && bonusDamageFormula && wholeAdvDis && baseAdvDis === wholeAdvDis && bonusAdvDis === wholeAdvDis) {
			nextFormula = wrapDamageFormulaAdvantage(`${baseDamageFormula} + ${bonusDamageFormula}`, wholeAdvDis);
		} else {
			baseDamageFormula = wrapDamageFormulaAdvantage(baseDamageFormula, baseAdvDis);
			bonusDamageFormula = wrapDamageFormulaAdvantage(bonusDamageFormula, bonusAdvDis);
			nextFormula = [baseDamageFormula, bonusDamageFormula].filter(Boolean).join(' + ');
		}
		let criticalBonusDamage = [...criticalStaticParts, ...targetedCriticalPartsByRoll[index], ...(criticalBonusPartsByRoll[index] ?? [])].filter(Boolean).join(' + ');
		for (const op of formulaOperatorTokensByRoll[index] ?? []) criticalBonusDamage = applyFormulaOperatorToAllTerms(criticalBonusDamage, op);
		criticalBonusDamageByRoll[index] = criticalBonusDamage;
		return hasRuleBonus ? [nextFormula, '@ruleBonus'].filter(Boolean).join(' + ') : nextFormula;
	});
	for (const entry of appendedBonusRolls) criticalBonusDamageByRoll.push(entry.criticalFormula ?? '');
	const suffixChanged = !areStringArraysEqual(activeModifiersArray, activeModifierStateByRoll);
	const additiveChanged = extraDiceAdjustments.some((adj, index) => activeExtraDiceArray[index] !== adj.additive);
	const criticalStaticChanged = extraDiceAdjustments.some((adj, index) => activeCriticalStaticExtraDiceArray[index] !== (adj.criticalStaticAdditive ?? 0));
	const criticalStaticMultiplierChanged = extraDiceAdjustments.some((adj, index) => activeCriticalStaticExtraDiceMultiplierArray[index] !== (adj.criticalStaticMultiplier ?? 1));
	const multiplierChanged = extraDiceAdjustments.some((adj, index) => activeExtraDiceMultiplierArray[index] !== adj.multiplier);
	const diceStepChanged = diceStepTotals.some((alteration, index) => activeDiceStepsArray[index] !== alteration.steps || getConfigAC5E.preservedInitialData.activeDiceSets?.[index] !== alteration.setSides);
	const formulaOperatorChanged = !areStringMatrixEqual(activeFormulaOperatorsArray, formulaOperatorTokensByRoll);
	const optinBonusChanged = !areStringMatrixEqual(activeOptinBonusPartsArray, displayedBonusPartsByRoll);
	const appendedBonusChanged = !areBonusRollEntriesEqual(activeAppendedBonusRolls, appendedBonusRolls);
	const activeCriticalBonusDamageArray =
		Array.isArray(getConfigAC5E.preservedInitialData.activeCriticalBonusDamageByRoll) ? getConfigAC5E.preservedInitialData.activeCriticalBonusDamageByRoll : originals.map(() => '');
	const criticalBonusChanged =
		activeCriticalBonusDamageArray.length !== criticalBonusDamageByRoll.length ||
		activeCriticalBonusDamageArray.some((value, index) => normalizeCriticalBonusDamageFormula(value) !== normalizeCriticalBonusDamageFormula(criticalBonusDamageByRoll[index]));
	const maximizeByRoll = rollOptionModifierStateByRoll.map((state) => !!state?.maximize);
	const minimizeByRoll = rollOptionModifierStateByRoll.map((state) => !!state?.minimize);
	const maximizeChanged = maximizeByRoll.some((value, index) => activeMaximizeArray[index] !== value);
	const minimizeChanged = minimizeByRoll.some((value, index) => activeMinimizeArray[index] !== value);
	const advDisChanged = !areStringArraysEqual(activeAdvDisArray, advDisByRoll);
	const damageTypeOverrideChanged =
		!areStringArraysEqual(activeDamageTypeArray, effectiveDamageTypeStateByRoll.map((entry) => entry.type)) ||
		!areStringMatrixEqual(activeDamageTypesArray, effectiveDamageTypeStateByRoll.map((entry) => entry.types));
	if (
		mode === 'apply' &&
		!suffixChanged &&
		!additiveChanged &&
		!criticalStaticChanged &&
		!criticalStaticMultiplierChanged &&
		!multiplierChanged &&
		!diceStepChanged &&
		!formulaOperatorChanged &&
		!optinBonusChanged &&
		!appendedBonusChanged &&
		!criticalBonusChanged &&
		!maximizeChanged &&
		!minimizeChanged &&
		!advDisChanged &&
		!damageTypeOverrideChanged
	)
		return false;
	if (
		mode === 'reset' ||
		(!activeModifierStateByRoll.some(Boolean) &&
			extraDiceAdjustments.every((adj) => adj.additive === 0 && (adj.criticalStaticAdditive ?? 0) === 0 && (adj.criticalStaticMultiplier ?? 1) === 1 && adj.multiplier === 1) &&
			diceStepTotals.every((alteration) => alteration.steps === 0 && alteration.setSides === null) &&
			formulaOperatorTokensByRoll.every((tokens) => !tokens.length) &&
			bonusPartsByRoll.every((parts) => !parts.length) &&
			!appendedBonusRolls.length &&
			!criticalBonusDamageByRoll.some(Boolean) &&
			!maximizeByRoll.some(Boolean) &&
			!minimizeByRoll.some(Boolean) &&
			!advDisByRoll.some(Boolean) &&
			effectiveDamageTypeStateByRoll.every((entry, index) => areStringArraysEqual(entry.types, baseDamageTypesArray[index]) && (entry.type ?? '') === (baseDamageTypeArray[index] ?? '')))
	) {
		getConfigAC5E.preservedInitialData.modified = [...originals];
		getConfigAC5E.preservedInitialData.activeModifiers = originals.map(() => '');
		getConfigAC5E.preservedInitialData.activeExtraDice = originals.map(() => 0);
		getConfigAC5E.preservedInitialData.activeCriticalStaticExtraDice = originals.map(() => 0);
		getConfigAC5E.preservedInitialData.activeCriticalStaticExtraDiceMultipliers = originals.map(() => 1);
		getConfigAC5E.preservedInitialData.activeExtraDiceMultipliers = originals.map(() => 1);
		getConfigAC5E.preservedInitialData.activeDiceSteps = originals.map(() => 0);
		getConfigAC5E.preservedInitialData.activeDiceSets = originals.map(() => null);
		getConfigAC5E.preservedInitialData.activeFormulaOperators = originals.map(() => []);
		getConfigAC5E.preservedInitialData.activeOptinBonusParts = originals.map(() => []);
		getConfigAC5E.preservedInitialData.activeAppendedBonusRolls = [];
		getConfigAC5E.preservedInitialData.activeCriticalBonusDamageByRoll = originals.map(() => '');
		getConfigAC5E.preservedInitialData.activeMaximize = originals.map(() => false);
		getConfigAC5E.preservedInitialData.activeMinimize = originals.map(() => false);
		getConfigAC5E.preservedInitialData.activeAdvDis = originals.map(() => '');
		getConfigAC5E.preservedInitialData.activeDamageTypeByRoll = [...baseDamageTypeArray];
		getConfigAC5E.preservedInitialData.activeDamageTypesByRoll = baseDamageTypesArray.map((types) => [...types]);
		debugTypeOverrideLog('reset-active-state', {
			activeDamageTypeByRoll: getConfigAC5E.preservedInitialData.activeDamageTypeByRoll,
			activeDamageTypesByRoll: getConfigAC5E.preservedInitialData.activeDamageTypesByRoll,
		});
		return true;
	}
	getConfigAC5E.preservedInitialData.activeModifiers = [...activeModifierStateByRoll];
	getConfigAC5E.preservedInitialData.activeExtraDice = extraDiceAdjustments.map((adj) => adj.additive);
	getConfigAC5E.preservedInitialData.activeCriticalStaticExtraDice = extraDiceAdjustments.map((adj) => adj.criticalStaticAdditive ?? 0);
	getConfigAC5E.preservedInitialData.activeCriticalStaticExtraDiceMultipliers = extraDiceAdjustments.map((adj) => adj.criticalStaticMultiplier ?? 1);
	getConfigAC5E.preservedInitialData.activeExtraDiceMultipliers = extraDiceAdjustments.map((adj) => adj.multiplier);
	getConfigAC5E.preservedInitialData.activeDiceSteps = diceStepTotals.map((alteration) => alteration.steps);
	getConfigAC5E.preservedInitialData.activeDiceSets = diceStepTotals.map((alteration) => alteration.setSides);
	getConfigAC5E.preservedInitialData.activeFormulaOperators = formulaOperatorTokensByRoll.map((tokens) => [...tokens]);
	getConfigAC5E.preservedInitialData.activeOptinBonusParts = displayedBonusPartsByRoll.map((parts) => [...parts]);
	getConfigAC5E.preservedInitialData.activeAppendedBonusRolls = appendedBonusRolls.map((entry) => ({
		...entry,
		types: Array.isArray(entry.types) ? [...entry.types] : [],
		formulaOperators: Array.isArray(entry.formulaOperators) ? [...entry.formulaOperators] : [],
	}));
	getConfigAC5E.preservedInitialData.activeCriticalBonusDamageByRoll = criticalBonusDamageByRoll;
	getConfigAC5E.preservedInitialData.activeMaximize = maximizeByRoll;
	getConfigAC5E.preservedInitialData.activeMinimize = minimizeByRoll;
	getConfigAC5E.preservedInitialData.activeAdvDis = [...advDisByRoll];
	getConfigAC5E.preservedInitialData.activeDamageTypeByRoll = effectiveDamageTypeStateByRoll.map((entry) => entry.type);
	getConfigAC5E.preservedInitialData.activeDamageTypesByRoll = effectiveDamageTypeStateByRoll.map((entry) => [...entry.types]);
	debugTypeOverrideLog('store-active-state', {
		activeDamageTypeByRoll: getConfigAC5E.preservedInitialData.activeDamageTypeByRoll,
		activeDamageTypesByRoll: getConfigAC5E.preservedInitialData.activeDamageTypesByRoll,
	});
	debugTypeOverrideBreakpoint('store-active-state', {
		effectiveDamageTypeStateByRoll,
		ac5e: summarizeTypeOverrideState(getConfigAC5E),
	});
	return true;
}

export function compareArrays(a, b) {
	const safeA = Array.isArray(a) ? a : [];
	const safeB = Array.isArray(b) ? b : [];
	const len = Math.max(safeA.length, safeB.length);
	for (let i = 0; i < len; i++) {
		if (safeA[i] !== safeB[i]) return { equal: false, index: i, initialValue: safeA[i], selectedValue: safeB[i] };
	}
	return { equal: true };
}

export function applyDamageFormulaStateToConfig(ac5eConfig, config) {
	if (!ac5eConfig || !config || !Array.isArray(config.rolls)) return false;
	const frozenDamageBaseline = ac5eConfig?.preAC5eConfig?.frozenDamageBaseline ?? ac5eConfig?.frozenDamageBaseline;
	const currentCritical = ac5eConfig.isCritical ?? config.isCritical ?? false;
	ensureDamagePreservedInitialData(ac5eConfig, frozenDamageBaseline, config.rolls, currentCritical);
	captureBaseCriticalBonusDamage(ac5eConfig, config.rolls);
	captureBaseDamageTypeData(ac5eConfig, config.rolls, frozenDamageBaseline);
	const baseRolls = getNonSyntheticDamageRolls(config.rolls);
	const baseFormulas =
		ac5eConfig.preservedInitialData?.formulas ??
		baseRolls
			.map((roll) =>
				typeof roll?.formula === 'string' ? roll.formula
				: Array.isArray(roll?.parts) && roll.parts.length ? roll.parts.join(' + ')
				: undefined,
			)
			.filter((formula) => typeof formula === 'string' && formula.trim().length);
	const damageTypesByIndex = baseRolls.map((roll) => {
		const type = roll?.options?.type;
		return typeof type === 'string' && type.trim().length ? type.toLowerCase() : undefined;
	});
	ac5eConfig.options ??= {};
	applyOrResetFormulaChanges(null, ac5eConfig, 'apply', baseFormulas, damageTypesByIndex, config);
	syncAppendedBonusRolls({ config }, ac5eConfig, ac5eConfig.preservedInitialData?.modified ?? baseFormulas);
	syncDamageRollTypeOverrideOptions(ac5eConfig, config.rolls);
	const syncedBaseRolls = getNonSyntheticDamageRolls(config.rolls);
	const syncedDamageTypesByIndex = syncedBaseRolls.map((roll, index) => {
		const activeType = ac5eConfig?.preservedInitialData?.activeDamageTypeByRoll?.[index];
		if (typeof activeType === 'string' && activeType.trim().length) return activeType.toLowerCase();
		const type = roll?.options?.type;
		return typeof type === 'string' && type.trim().length ? type.toLowerCase() : undefined;
	});
	ac5eConfig.options.selectedDamageTypesByIndex = syncedDamageTypesByIndex;
	ac5eConfig.options.selectedDamageTypes = syncedDamageTypesByIndex.filter(Boolean);
	debugTypeOverrideLog('roll config snapshot', {
		baseDamageTypeByRoll: ac5eConfig?.preservedInitialData?.baseDamageTypeByRoll,
		baseDamageTypesByRoll: ac5eConfig?.preservedInitialData?.baseDamageTypesByRoll,
		activeDamageTypeByRoll: ac5eConfig?.preservedInitialData?.activeDamageTypeByRoll,
		activeDamageTypesByRoll: ac5eConfig?.preservedInitialData?.activeDamageTypesByRoll,
		selectedDamageTypesByIndex: ac5eConfig?.options?.selectedDamageTypesByIndex,
		rolls: syncedBaseRolls.map((roll, index) => ({
			index,
			formula: typeof roll?.formula === 'string' ? roll.formula : Array.isArray(roll?.parts) ? roll.parts.join(' + ') : undefined,
			type: roll?.options?.type,
			types: roll?.options?.types,
		})),
	});
	debugTypeOverrideBreakpoint('apply-config-final', {
		rolls: summarizeDamageRolls(config.rolls),
		ac5e: summarizeTypeOverrideState(ac5eConfig),
	});
	syncDamageRollModifierOptions(ac5eConfig, config.rolls);
	syncCriticalStaticBonusDamageRollOptions(ac5eConfig, config.rolls);
	return true;
}
