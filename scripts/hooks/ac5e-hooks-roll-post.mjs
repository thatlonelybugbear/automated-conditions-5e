import { isD20ModeSuppressed, isD20SuppressionNeeded, _filterOptinEntries, _isOptinSelectionActive, _activeModule, _getMessageFlagScope, _getTooltip, _setMessageFlagScope, debugRollStateMigration, getResolvedD20BooleansFromMode, getRollModeCounts } from '../ac5e-helpers.mjs';
import Constants from '../ac5e-constants.mjs';
import { _applyPendingUses } from '../ac5e-setpieces.mjs';
import { syncMidiResolvedAdvantageMode } from './ac5e-hooks-roll-midi.mjs';
import { getPersistedTargetsForHook, syncResolvedTargetsToMessage } from './ac5e-hooks-target-context.mjs';
import { refreshAttackTargetsForSubmission } from './ac5e-hooks-target-attack.mjs';
import { getExistingRoll, getExistingRollOptions } from './ac5e-hooks-ui-utils.mjs';

export function postRollConfiguration(rolls, config, dialog, message, hook, deps) {
	if (deps.buildDebug || deps.hookDebugEnabled('postRollConfigurationHook')) console.warn('AC5E._postRollConfiguration', { hook, rolls, config, dialog, message });
	if (!config) return true;
	syncRollReferencesToConfig(rolls, config);
	const options = config.options ?? {};
	const ac5eConfig = getPostRollAc5eConfig(rolls, config, dialog);
	if (rolls?.[0]?.options?.midiAutoResult) {
		applyPendingUsesIfNeeded(ac5eConfig, rolls);
		return true;
	}
	if (rolls?.length && _filterOptinEntries([
		...(ac5eConfig?.subject?.info ?? []),
		...(ac5eConfig?.opponent?.info ?? []),
	], ac5eConfig?.optinSelected).some((entry) => entry?.cancel && entry.hook === ac5eConfig.hookType)) {
		applyPendingUsesIfNeeded(ac5eConfig, rolls);
		return false;
	}
	applyDamageExtremeModifiers(ac5eConfig, rolls);
	syncOptinSelectionsToRolls(ac5eConfig, rolls);
	syncOptinSelectionsToMessage(ac5eConfig, message);
	syncAttackOptinSelectionsToWorkflow(ac5eConfig, config);
	const stableModeCounts = ac5eConfig?.modeCounts && typeof ac5eConfig.modeCounts === 'object' ? foundry.utils.duplicate(ac5eConfig.modeCounts) : null;
	reconcileResolvedD20Mode(ac5eConfig, config, rolls, message);
	applyLiteralD20AdvantageCounts(ac5eConfig, config, rolls);
	normalizeCollapsedMidiD20Mode(ac5eConfig, config, rolls, options, deps);
	syncMidiResolvedAdvantageMode(ac5eConfig, config, dialog, rolls, {
		hookDebugEnabled: deps.hookDebugEnabled,
		getExplicitModeOverride,
	});
	refreshAttackTargetsForSubmission(dialog, config, ac5eConfig, message, rolls, {
		calcAdvantageMode: deps.calcAdvantageMode,
		applyExplicitModeOverride,
	});
	applyLiteralD20Modifiers(ac5eConfig, config, rolls);
	syncChatRollPayloads(rolls, message, ac5eConfig, deps);
	syncPostRollTargets(ac5eConfig, config, rolls, message);
	applyPendingUsesIfNeeded(ac5eConfig, rolls);
	restoreStableModeCounts(ac5eConfig, config, rolls, stableModeCounts);
	debugRollStateMigration('postRoll', { hook, config, rolls, ac5eConfig, extra: { hasMessage: !!message } });
	return true;
}

const appliedD20Literals = new WeakMap();

function applyLiteralD20Modifiers(ac5eConfig, config, rolls) {
	if (!['attack', 'check', 'save', 'init', 'initiative'].includes(ac5eConfig?.hookType)) return;
	const literals = [...new Set((ac5eConfig.effectiveModifiers?.literals ?? []).filter((modifier) =>
		typeof modifier === 'string' && /^(?:rr?\d*(?:[<>=]+\d+)?|xo?\d*(?:[<>=]+\d+)?|[dk][hl]?\d*|c[sf](?:[<>=]+)?\d*)$/i.test(modifier)
		&& globalThis.dnd5e?.utils?.isValidDieModifier?.(modifier)))];
	for (const roll of new Set([rolls?.[0], config?.rolls?.[0]])) {
		if (!roll || roll._evaluated) continue;
		const die = roll.d20 ?? roll.dice?.find((term) => Number(term.faces) === 20);
		if (!die || Number(die.faces) !== 20 || !Array.isArray(die.modifiers) || die._evaluated) continue;
		const modifiers = [...die.modifiers];
		for (const previous of appliedD20Literals.get(die) ?? []) {
			const index = modifiers.lastIndexOf(previous);
			if (index >= 0) modifiers.splice(index, 1);
		}
		const added = literals.filter((modifier) => !modifiers.includes(modifier));
		// Reroll/explode before native limits so Reliable Talent also covers new results.
		const rangeIndex = modifiers.findIndex((modifier) => /^(?:min|max)\d/i.test(modifier));
		modifiers.splice(rangeIndex < 0 ? modifiers.length : rangeIndex, 0, ...added);
		appliedD20Literals.set(die, added);
		if (modifiers.length === die.modifiers.length && modifiers.every((modifier, index) => modifier === die.modifiers[index])) continue;
		die.modifiers = modifiers;
		roll.resetFormula?.();
	}
}

export function syncLiteralD20DialogFormula(dialog, element, ac5eConfig) {
	const roll = dialog?.rolls?.[0];
	if (!roll) return;
	const before = roll.formula;
	applyLiteralD20Modifiers(ac5eConfig, {}, dialog.rolls);
	if (roll.formula === before) return;
	const formula = element?.querySelector('.formulas .formula');
	if (formula) formula.textContent = roll.formula;
	return true;
}

function syncAttackOptinSelectionsToWorkflow(ac5eConfig, config) {
	if (ac5eConfig?.hookType !== 'attack' || !config?.workflow) return;
	config.workflow.ac5e ??= {};
	config.workflow.ac5e.attack ??= {};
	config.workflow.ac5e.attack.optinSelected = foundry.utils.duplicate(ac5eConfig.optinSelected ?? {});
}

function syncOptinSelectionsToRolls(ac5eConfig, rolls) {
	if (!ac5eConfig?.optinSelected || !Array.isArray(rolls)) return;
	for (const roll of rolls) {
		if (!roll?.options || typeof roll.options !== 'object') continue;
		roll.options[Constants.MODULE_ID] ??= {};
		roll.options[Constants.MODULE_ID].optinSelected = foundry.utils.duplicate(ac5eConfig.optinSelected);
	}
}

function syncOptinSelectionsToMessage(ac5eConfig, message) {
	if (!ac5eConfig?.optinSelected || !message?.data) return;
	foundry.utils.setProperty(
		message.data,
		`flags.${Constants.MODULE_ID}.optinSelected`,
		foundry.utils.duplicate(ac5eConfig.optinSelected),
	);
}

function applyLiteralD20AdvantageCounts(ac5eConfig, config, rolls) {
	if (!['attack', 'check', 'save'].includes(ac5eConfig?.hookType)) return;
	if (!Array.isArray(rolls) || !rolls[0]) return;
	const effectiveModifiers = ac5eConfig?.effectiveModifiers;
	const advCount = Number.isFinite(effectiveModifiers?.advantageCount) && effectiveModifiers.advantageCount > 0 ? effectiveModifiers.advantageCount : 0;
	const disCount = Number.isFinite(effectiveModifiers?.disadvantageCount) && effectiveModifiers.disadvantageCount > 0 ? effectiveModifiers.disadvantageCount : 0;
	const netAdvantage = advCount - disCount;
	if (!netAdvantage) return;
	const absCount = Math.abs(netAdvantage);
	const tokenBase = netAdvantage > 0 ? 'adv' : 'dis';
	const literalToken = `${tokenBase}${absCount > 1 ? absCount : ''}`;
	const rewriteRollD20 = (roll) => {
		if (!roll || typeof roll !== 'object') return;
		const d20 = roll?.d20 ?? (Array.isArray(roll?.dice) ? roll.dice.find((die) => Number(die?.faces) === 20) : null);
		if (!d20 || Number(d20?.faces) !== 20 || !Array.isArray(d20?.modifiers)) return;
		d20.modifiers = d20.modifiers.filter((modifier) => {
			const normalized = String(modifier ?? '').toLowerCase();
			return !(normalized.startsWith('adv') || normalized.startsWith('dis') || normalized === 'kh' || normalized === 'kl');
		});
		d20.modifiers.push(literalToken);
		d20.number = 1;
		roll.options ??= {};
		roll.options.advantage = netAdvantage > 0;
		roll.options.disadvantage = netAdvantage < 0;
		roll.options.configured = true;
		roll.resetFormula?.();
	};
	rewriteRollD20(rolls[0]);
	if (Array.isArray(config?.rolls) && config.rolls[0] && config.rolls[0] !== rolls[0]) rewriteRollD20(config.rolls[0]);
}

function syncRollReferencesToConfig(rolls, config) {
	if (!Array.isArray(config?.rolls) && Array.isArray(rolls)) {
		config.rolls = rolls;
	}
	if (!Array.isArray(rolls) || !Array.isArray(config?.rolls)) return;
	for (let index = 0; index < rolls.length; index++) {
		const rollOptions = rolls[index]?.options?.[Constants.MODULE_ID];
		if (!rollOptions) continue;
		const configRollOptions = getExistingRollOptions(config, index);
		if (!configRollOptions) continue;
		const existing = configRollOptions[Constants.MODULE_ID];
		configRollOptions[Constants.MODULE_ID] = chooseRicherAc5eCandidate(existing, rollOptions) ?? rollOptions;
	}
}

function scoreAc5eCandidate(candidate) {
	if (!candidate || typeof candidate !== 'object') return -1;
	const counts = candidate?.modeCounts;
	const hasModeCounts = counts && typeof counts === 'object' && (
		Number(counts?.advantages?.total ?? 0) > 0 ||
		Number(counts?.disadvantages?.total ?? 0) > 0 ||
		Number(counts?.noAdvantages?.total ?? 0) > 0 ||
		Number(counts?.noDisadvantages?.total ?? 0) > 0
	);
	const hasSides = Boolean(candidate?.subject || candidate?.opponent);
	const hasHook = typeof candidate?.hookType === 'string' && candidate.hookType.trim().length > 0;
	const hasTooltip = typeof candidate?.chatTooltip === 'string' || candidate?.tooltipObj;
	const hasOptions = candidate?.options && typeof candidate.options === 'object';
	const hasPending = Array.isArray(candidate?.pendingUses) || Array.isArray(candidate?.damageModifiers) || Array.isArray(candidate?.extraDice);
	return (hasModeCounts ? 16 : 0) + (hasSides ? 8 : 0) + (hasOptions ? 4 : 0) + (hasHook ? 2 : 0) + (hasTooltip ? 1 : 0) + (hasPending ? 1 : 0);
}

function chooseRicherAc5eCandidate(left, right) {
	if (!left || typeof left !== 'object') return right;
	if (!right || typeof right !== 'object') return left;
	return scoreAc5eCandidate(right) > scoreAc5eCandidate(left) ? right : left;
}

function getPostRollAc5eConfig(rolls, config, dialog) {
	const options = config?.options ?? {};
	const candidates = [
		config?.rolls?.[0]?.options?.[Constants.MODULE_ID],
		options[Constants.MODULE_ID],
		config?.[Constants.MODULE_ID],
		dialog?.config?.options?.[Constants.MODULE_ID],
		rolls?.[0]?.options?.[Constants.MODULE_ID],
	].filter((candidate) => candidate && typeof candidate === 'object');
	if (!candidates.length) return undefined;
	return candidates.reduce((best, candidate) => chooseRicherAc5eCandidate(best, candidate), candidates[0]);
}

function restoreStableModeCounts(ac5eConfig, config, rolls, stableModeCounts) {
	if (!stableModeCounts || typeof stableModeCounts !== 'object') return;
	if (ac5eConfig && typeof ac5eConfig === 'object') ac5eConfig.modeCounts = foundry.utils.duplicate(stableModeCounts);
	if (config?.options?.[Constants.MODULE_ID] && typeof config.options[Constants.MODULE_ID] === 'object') {
		config.options[Constants.MODULE_ID].modeCounts = foundry.utils.duplicate(stableModeCounts);
	}
	if (Array.isArray(config?.rolls)) {
		for (const roll of config.rolls) {
			if (!roll?.options?.[Constants.MODULE_ID] || typeof roll.options[Constants.MODULE_ID] !== 'object') continue;
			roll.options[Constants.MODULE_ID].modeCounts = foundry.utils.duplicate(stableModeCounts);
		}
	}
	if (Array.isArray(rolls)) {
		for (const roll of rolls) {
			if (!roll?.options?.[Constants.MODULE_ID] || typeof roll.options[Constants.MODULE_ID] !== 'object') continue;
			roll.options[Constants.MODULE_ID].modeCounts = foundry.utils.duplicate(stableModeCounts);
		}
	}
}

function reconcileResolvedD20Mode(ac5eConfig, config, rolls, message) {
	if (!['attack', 'check', 'save'].includes(ac5eConfig?.hookType) || !Array.isArray(rolls) || !rolls[0]?.options) return;
	const resolvedAction = getActionFromResolvedD20Mode(rolls[0].options.advantageMode);
	const proposedAction = getProposedModeOverrideAction(ac5eConfig) || 'normal';
	const configRoll0Options = getExistingRollOptions(config, 0);
	const existingExplicitOverride = getExplicitModeOverride(ac5eConfig);
	mirrorD20ModeState(ac5eConfig, config, { action: resolvedAction, rollOptions: rolls[0].options });
	if (resolvedAction !== proposedAction) {
		const overrideSource = existingExplicitOverride?.replacesCalculatedMode && existingExplicitOverride?.source === 'keypress' ? 'keypress' : 'dialog';
		const override = setExplicitModeOverride(ac5eConfig, { action: resolvedAction, source: overrideSource, force: true });
		if (configRoll0Options && typeof configRoll0Options === 'object') {
			configRoll0Options[Constants.MODULE_ID] ??= {};
			configRoll0Options[Constants.MODULE_ID].explicitModeOverride = override;
		}
		rolls[0].options[Constants.MODULE_ID] ??= {};
		rolls[0].options[Constants.MODULE_ID].explicitModeOverride = override;
	} else if (getExplicitModeOverride(ac5eConfig)?.source === 'dialog') {
		clearExplicitModeOverride(ac5eConfig);
	}
	_getTooltip(ac5eConfig);
	if (message && typeof message === 'object') _setMessageFlagScope(message, Constants.MODULE_ID, { tooltipObj: ac5eConfig.tooltipObj, hookType: ac5eConfig.hookType }, { merge: true });
}

function syncChatRollPayloads(rolls, message, ac5eConfig, deps) {
	if (!message || !Array.isArray(rolls)) return;
	for (const roll of rolls) {
		if (!roll?.options || typeof roll.options !== 'object') continue;
		const rollAc5eConfig = roll.options?.[Constants.MODULE_ID];
		if (!rollAc5eConfig || typeof rollAc5eConfig !== 'object') continue;
		const payload = deps.buildChatRollPayload(rollAc5eConfig, {
			roll,
			chatTooltip:
				typeof rollAc5eConfig?.chatTooltip === 'string' && rollAc5eConfig.chatTooltip.trim() ? rollAc5eConfig.chatTooltip
				: rollAc5eConfig?.hookType && ac5eConfig?.tooltipObj?.[rollAc5eConfig.hookType] ? ac5eConfig.tooltipObj[rollAc5eConfig.hookType]
				: typeof rollAc5eConfig?.hookType === 'string' && rollAc5eConfig.hookType && rollAc5eConfig !== ac5eConfig ? _getTooltip(rollAc5eConfig)
				: typeof ac5eConfig?.hookType === 'string' && ac5eConfig?.hookType === rollAc5eConfig?.hookType ? _getTooltip(ac5eConfig)
				: '',
		});
		if (payload) roll.options[Constants.MODULE_ID] = payload;
	}
}

export function buildChatRollPayload(ac5eConfig, { chatTooltip, roll } = {}) {
	const hookType = String(ac5eConfig?.hookType ?? '').trim();
	if (!hookType) return null;
	const modeCounts = ac5eConfig?.modeCounts ?? getRollModeCounts(ac5eConfig, { persist: false });
	const payload = {
		hookType,
		chatTooltip: typeof chatTooltip === 'string' ? chatTooltip : String(ac5eConfig?.chatTooltip ?? '').trim(),
	};
	const displayFormula =
		typeof ac5eConfig?.displayFormula === 'string' && ac5eConfig.displayFormula.trim().length ? ac5eConfig.displayFormula.trim()
		: typeof roll?.options?.[Constants.MODULE_ID]?.displayFormula === 'string' && roll.options[Constants.MODULE_ID].displayFormula.trim().length ? roll.options[Constants.MODULE_ID].displayFormula.trim()
		: typeof roll?.formula === 'string' && roll.formula.trim().length ? roll.formula.trim()
		: '';
	if (displayFormula) payload.displayFormula = displayFormula;
	if (modeCounts && typeof modeCounts === 'object') payload.modeCounts = foundry.utils.duplicate(modeCounts);
	if (ac5eConfig?.hasTransitAdvantage) payload.hasTransitAdvantage = true;
	if (ac5eConfig?.hasTransitDisadvantage) payload.hasTransitDisadvantage = true;
	if (hookType !== 'attack' && hookType !== 'damage' && !!ac5eConfig?.preAC5eConfig?.forceChatTooltip) payload.forceAc5eD20Tooltip = true;
	return payload;
}

function applyDamageExtremeModifiers(ac5eConfig, rolls) {
	if (ac5eConfig?.hookType !== 'damage' || !Array.isArray(rolls)) return;
	const preserved = ac5eConfig?.preservedInitialData ?? {};
	const maximizeByRoll = Array.isArray(preserved.activeMaximize) ? preserved.activeMaximize : [];
	const minimizeByRoll = Array.isArray(preserved.activeMinimize) ? preserved.activeMinimize : [];
	const modifiersByRoll = Array.isArray(preserved.activeModifiers) ? preserved.activeModifiers : [];
	const appended = Array.isArray(preserved.activeAppendedBonusRolls) ? preserved.activeAppendedBonusRolls : [];
	const baseCount = Array.isArray(preserved.formulas) ? preserved.formulas.length : rolls.length - appended.length;
	for (let index = 0; index < rolls.length; index++) {
		const roll = rolls[index];
		if (!roll || roll._evaluated) continue;
		const dieModifiers = String(modifiersByRoll[index] ?? '').match(/(?:min|max)\d+/gi) ?? [];
		if (dieModifiers.length) {
			for (const die of roll.dice ?? []) {
				if (!Array.isArray(die?.modifiers)) continue;
				for (const modifier of dieModifiers) if (!die.modifiers.includes(modifier)) die.modifiers.push(modifier);
			}
			roll.resetFormula?.();
		}
		const appendedEntry = index >= baseCount ? appended[index - baseCount] : null;
		const maximize = appendedEntry ? !!appendedEntry.maximize : !!maximizeByRoll[index];
		const minimize = !maximize && (appendedEntry ? !!appendedEntry.minimize : !!minimizeByRoll[index]);
		if (!maximize && !minimize) continue;
		for (const die of roll.dice ?? []) {
			if (!Array.isArray(die?.modifiers) || !Number.isFinite(die.faces) || die.faces < 1) continue;
			const modifier = maximize ? `min${die.faces}` : 'max1';
			if (!die.modifiers.includes(modifier)) die.modifiers.push(modifier);
			die.options ??= {};
			die.options[Constants.MODULE_ID] ??= {};
			die.options[Constants.MODULE_ID].extremeModifier = modifier;
		}
		roll.resetFormula?.();
	}
}

export function sanitizeChatMessageRolls(data, { hookDebugEnabled } = {}) {
	const rolls = data?.rolls;
	if (!Array.isArray(rolls)) return 0;
	let sanitized = 0;
	for (let index = 0; index < rolls.length; index++) {
		const serialized = typeof rolls[index] === 'string';
		let roll;
		try {
			roll = serialized ? JSON.parse(rolls[index]) : rolls[index];
		} catch (_) {
			continue;
		}
		const ac5eConfig = roll?.options?.[Constants.MODULE_ID];
		if (!ac5eConfig || typeof ac5eConfig !== 'object') continue;
		const payload = buildChatRollPayload(ac5eConfig, { roll });
		if (!payload) continue;
		roll.options[Constants.MODULE_ID] = payload;
		rolls[index] = serialized ? JSON.stringify(roll) : roll;
		sanitized++;
	}
	if (sanitized && hookDebugEnabled?.('chatRollPersistence')) {
		console.warn(`AC5E chat roll persistence scrub ${JSON.stringify({ sanitized, rolls: rolls.length })}`);
	}
	return sanitized;
}

function normalizeCollapsedMidiD20Mode(ac5eConfig, config, rolls, options, deps) {
	if (!_activeModule('midi-qol') || !['attack', 'check', 'save'].includes(ac5eConfig?.hookType) || !Array.isArray(rolls) || !rolls[0]?.options) return;
	const advModes = CONFIG?.Dice?.D20Roll?.ADV_MODE;
	const currentMode = rolls[0].options.advantageMode;
	const isNonNormalMode = advModes && (currentMode === advModes.ADVANTAGE || currentMode === advModes.DISADVANTAGE);
	if (!isNonNormalMode || getExplicitModeOverride(ac5eConfig)?.replacesCalculatedMode) return;
	if (isD20ModeSuppressed(ac5eConfig, 'advantage') || isD20ModeSuppressed(ac5eConfig, 'disadvantage')) return;
	const modeCounts = ac5eConfig?.modeCounts ?? getRollModeCounts(ac5eConfig, { persist: false });
	const hasAdvReasons = modeCounts?.advantages?.present;
	const hasDisReasons = modeCounts?.disadvantages?.present;
	const d20Dice = (Array.isArray(rolls[0].dice) ? rolls[0].dice : []).filter((die) => Number(die?.faces) === 20);
	const hasSingleD20Result = d20Dice.length && d20Dice.every((die) => !Array.isArray(die?.results) || die.results.length <= 1);
	if (!hasAdvReasons || !hasDisReasons || !hasSingleD20Result) return;
	mirrorD20ModeState(ac5eConfig, config, { action: 'normal', advantageMode: advModes.NORMAL, defaultButton: 'normal', rollOptions: rolls[0].options });
	if (options && typeof options === 'object') {
		options.advantage = config.advantage;
		options.disadvantage = config.disadvantage;
		options.advantageMode = advModes.NORMAL;
		options.defaultButton = 'normal';
	}
	if (deps.hookDebugEnabled('postRollConfigurationHook')) console.warn('AC5E postRollConfiguration normalized non-multi d20 advantageMode', { currentMode, roll: rolls[0] });
}

function syncPostRollTargets(ac5eConfig, config, rolls, message) {
	if (ac5eConfig?.hookType === 'attack') {
		const currentTargets = getPersistedTargetsForHook(ac5eConfig, config, message, {});
		const finiteAcs = currentTargets.map((target) => Number(target?.ac)).filter((value) => Number.isFinite(value));
		const nextTarget = finiteAcs.length ? Math.min(...finiteAcs) : undefined;
		if (nextTarget !== undefined) {
			if (Array.isArray(rolls)) {
				const roll0Options = rolls[0]?.options;
				if (roll0Options && typeof roll0Options === 'object') roll0Options.target = nextTarget;
			}
			const configRoll0Options = getExistingRollOptions(config, 0);
			if (configRoll0Options) configRoll0Options.target = nextTarget;
		}
		syncResolvedTargetsToMessage(message, foundry.utils.duplicate(currentTargets), { Constants, getMessageFlagScope: _getMessageFlagScope });
		return;
	}
	if (ac5eConfig?.hookType !== 'damage') return;
	const currentTargets = getPersistedTargetsForHook(ac5eConfig, config, message, {});
	if (Array.isArray(currentTargets)) syncResolvedTargetsToMessage(message, foundry.utils.duplicate(currentTargets), { Constants, getMessageFlagScope: _getMessageFlagScope });
}

function applyPendingUsesIfNeeded(ac5eConfig, rolls) {
	if (!ac5eConfig?.pendingUses?.length) return;
	if (ac5eConfig.pendingUsesApplied) return;
	if (Array.isArray(rolls) && !rolls.length) return;
	const optins = ac5eConfig.optinSelected ?? {};
	const selectedIds = new Set(Object.keys(optins).filter((key) => _isOptinSelectionActive(optins[key])));
	const explicitOverride = getExplicitModeOverride(ac5eConfig);
	const finalMode = ['attack', 'check', 'save', 'init', 'initiative'].includes(ac5eConfig.hookType)
		? rolls?.[0]?.options?.advantageMode ?? ac5eConfig.advantageMode : undefined;
	const pending = ac5eConfig.pendingUses
		.filter((entry) => !entry.optin || selectedIds.has(entry.id))
		.filter((entry) => isD20SuppressionNeeded(ac5eConfig, entry.modeKey))
		.filter((entry) => entry.modeKey !== 'noAdvantage' || finalMode !== CONFIG.Dice.D20Roll.ADV_MODE.ADVANTAGE)
		.filter((entry) => entry.modeKey !== 'noDisadvantage' || finalMode !== CONFIG.Dice.D20Roll.ADV_MODE.DISADVANTAGE)
		.filter((entry) => !isD20ModeSuppressed(ac5eConfig, entry.modeKey))
		.filter((entry) => entry?.modeFamily !== explicitOverride?.family || !explicitOverride?.replacesCalculatedMode);
	if (ac5e?.debug?.auraCadenceOptins) {
		const auraPending = ac5eConfig.pendingUses.filter((entry) => String(entry?.id ?? '').includes(':aura:'));
		if (auraPending.length) {
			console.warn('AC5E aura pending uses before post-roll apply', {
				selectedIds: [...selectedIds].filter((id) => String(id).includes(':aura:')),
				allAuraPending: auraPending.map((entry) => ({
					id: entry?.id,
					cadence: entry?.cadence,
					optin: entry?.optin,
					modeFamily: entry?.modeFamily,
				})),
				appliedAuraPending: pending
					.filter((entry) => String(entry?.id ?? '').includes(':aura:'))
					.map((entry) => ({
						id: entry?.id,
						cadence: entry?.cadence,
						optin: entry?.optin,
						modeFamily: entry?.modeFamily,
					})),
			});
		}
	}
	if (!pending.length) {
		ac5eConfig.pendingUsesApplied = true;
		return;
	}
	_applyPendingUses(pending);
	ac5eConfig.pendingUsesApplied = true;
}

export function getExplicitModeOverride(ac5eConfig) {
	return ac5eConfig?.explicitModeOverride && typeof ac5eConfig.explicitModeOverride === 'object' ? ac5eConfig.explicitModeOverride : null;
}

export function setExplicitModeOverride(ac5eConfig, { action, source, force = false } = {}) {
	if (!ac5eConfig || typeof ac5eConfig !== 'object') return null;
	const normalizedAction = String(action ?? '')
		.trim()
		.toLowerCase();
	const hookType = String(ac5eConfig?.hookType ?? '')
		.trim()
		.toLowerCase();
	const family = hookType === 'damage' ? 'damage' : 'd20';
	const allowedActions = family === 'damage' ? ['critical', 'normal'] : ['advantage', 'disadvantage', 'normal'];
	if (!allowedActions.includes(normalizedAction)) {
		clearExplicitModeOverride(ac5eConfig);
		return null;
	}
	const proposedAction = getProposedModeOverrideAction(ac5eConfig) || 'normal';
	const replacesCalculatedMode = force || normalizedAction !== proposedAction;
	if (!replacesCalculatedMode) {
		clearExplicitModeOverride(ac5eConfig);
		return null;
	}
	const override = {
		action: normalizedAction,
		source: source === 'dialog' ? 'dialog' : 'keypress',
		family,
		proposedAction,
		replacesCalculatedMode: true,
	};
	ac5eConfig.explicitModeOverride = override;
	ac5eConfig.explicitRollDialogAction = family === 'd20' ? normalizedAction : undefined;
	ac5eConfig.explicitRollDialogOverride = family === 'd20';
	clearTooltipCacheForHook(ac5eConfig);
	return override;
}

export function applyExplicitModeOverride(ac5eConfig, config) {
	const override = getExplicitModeOverride(ac5eConfig);
	if (!override?.replacesCalculatedMode || !config) return false;
	const { action, family } = override;
	const roll0 = getExistingRoll(config, 0);
	const roll0Options = getExistingRollOptions(config, 0);
	if (family === 'damage') {
		const isCritical = action === 'critical';
		config.isCritical = isCritical;
		ac5eConfig.isCritical = isCritical;
		ac5eConfig.defaultButton = action;
		if (config.midiOptions && typeof config.midiOptions === 'object') config.midiOptions.isCritical = isCritical;
		if (Array.isArray(config.rolls)) {
			for (const roll of config.rolls) {
				if (!roll?.options || typeof roll.options !== 'object') continue;
				roll.options.isCritical = isCritical;
				roll.options[Constants.MODULE_ID] ??= {};
				roll.options[Constants.MODULE_ID].defaultButton = action;
				roll.options[Constants.MODULE_ID].explicitModeOverride = override;
			}
		}
		return true;
	}
	const nextState = mirrorD20ModeState(ac5eConfig, config, { action, defaultButton: action, explicitOverride: override, rollOptions: roll0Options });
	if (!nextState) return false;
	if (roll0?.options?.[Constants.MODULE_ID] && typeof roll0.options[Constants.MODULE_ID] === 'object') {
		roll0.options[Constants.MODULE_ID].explicitRollDialogOverride = true;
		roll0.options[Constants.MODULE_ID].explicitModeOverride = override;
	}
	return true;
}

function getProposedModeOverrideAction(ac5eConfig) {
	return String(ac5eConfig?.proposedButton ?? ac5eConfig?.calculatedDefaultButton ?? ac5eConfig?.defaultButton ?? '')
		.trim()
		.toLowerCase();
}

function getActionFromResolvedD20Mode(mode) {
	const advModes = CONFIG?.Dice?.D20Roll?.ADV_MODE;
	if (!advModes) return 'normal';
	if (mode === advModes.ADVANTAGE) return 'advantage';
	if (mode === advModes.DISADVANTAGE) return 'disadvantage';
	return 'normal';
}

function clearTooltipCacheForHook(ac5eConfig) {
	const hookType = String(ac5eConfig?.hookType ?? '').trim();
	if (!hookType) return;
	if (ac5eConfig?.tooltipObj && typeof ac5eConfig.tooltipObj === 'object') delete ac5eConfig.tooltipObj[hookType];
}

export function mirrorD20ModeState(ac5eConfig, config, { action, advantageMode, defaultButton, explicitOverride, rollOptions } = {}) {
	if (!config) return null;
	const advModes = CONFIG?.Dice?.D20Roll?.ADV_MODE;
	if (!advModes) return null;
	const normalizedAction =
		typeof action === 'string' && action.trim() ? action.trim().toLowerCase()
		: typeof advantageMode === 'number' ? getActionFromResolvedD20Mode(advantageMode)
		: getActionFromResolvedD20Mode(ac5eConfig?.advantageMode);
	const resolvedMode =
		typeof advantageMode === 'number' ? advantageMode
		: normalizedAction === 'advantage' ? advModes.ADVANTAGE
		: normalizedAction === 'disadvantage' ? advModes.DISADVANTAGE
		: advModes.NORMAL;
	const nextDefaultButton =
		typeof defaultButton === 'string' && defaultButton.trim() ? defaultButton.trim().toLowerCase()
		: normalizedAction;
	const resolvedButtons = getResolvedD20BooleansFromMode(resolvedMode, {
		advantage: config?.advantage,
		disadvantage: config?.disadvantage,
	});
	if (resolvedButtons.advantage !== undefined) config.advantage = resolvedButtons.advantage;
	if (resolvedButtons.disadvantage !== undefined) config.disadvantage = resolvedButtons.disadvantage;
	config.options ??= {};
	config.options.advantage = config.advantage;
	config.options.disadvantage = config.disadvantage;
	config.options.advantageMode = resolvedMode;
	config.options.defaultButton = nextDefaultButton;
	config.options[Constants.MODULE_ID] ??= {};
	config.options[Constants.MODULE_ID].advantageMode = resolvedMode;
	config.options[Constants.MODULE_ID].defaultButton = nextDefaultButton;
	if (explicitOverride !== undefined) config.options[Constants.MODULE_ID].explicitModeOverride = foundry.utils.duplicate(explicitOverride);
	const targets = [];
	if (rollOptions && typeof rollOptions === 'object') targets.push(rollOptions);
	const configRoll0Options = getExistingRollOptions(config, 0);
	if (configRoll0Options && configRoll0Options !== rollOptions) targets.push(configRoll0Options);
	for (const target of targets) {
		target.advantage = config.advantage;
		target.disadvantage = config.disadvantage;
		target.advantageMode = resolvedMode;
		target.defaultButton = nextDefaultButton;
	}
	const roll0 = getExistingRoll(config, 0);
	if (roll0?.options?.[Constants.MODULE_ID] && typeof roll0.options[Constants.MODULE_ID] === 'object') {
		roll0.options[Constants.MODULE_ID].advantageMode = resolvedMode;
		roll0.options[Constants.MODULE_ID].defaultButton = nextDefaultButton;
		if (explicitOverride !== undefined) roll0.options[Constants.MODULE_ID].explicitModeOverride = explicitOverride;
	}
	if (ac5eConfig && typeof ac5eConfig === 'object') {
		ac5eConfig.advantageMode = resolvedMode;
		ac5eConfig.defaultButton = nextDefaultButton;
	}
	return {
		action: normalizedAction,
		advantage: config.advantage,
		disadvantage: config.disadvantage,
		advantageMode: resolvedMode,
		defaultButton: nextDefaultButton,
	};
}

function clearExplicitModeOverride(ac5eConfig) {
	if (!ac5eConfig || typeof ac5eConfig !== 'object') return;
	delete ac5eConfig.explicitModeOverride;
	delete ac5eConfig.explicitRollDialogAction;
	ac5eConfig.explicitRollDialogOverride = false;
	clearTooltipCacheForHook(ac5eConfig);
}

