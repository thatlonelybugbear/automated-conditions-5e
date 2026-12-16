import { _activeModule } from '../ac5e-helpers.mjs';
import Settings from '../ac5e-settings.mjs';
import { getDamageBonusEntries, getDamageNonBonusOptinEntries } from './ac5e-hooks-dialog-damage-state.mjs';
import { getAllOptinEntriesForHook, getRollNonBonusOptinEntries } from './ac5e-hooks-roll-selections.mjs';

const settings = new Settings();

function getSelectedDamageTypes(ac5eConfig, config) {
	const selectedFromConfig = Array.isArray(ac5eConfig?.options?.selectedDamageTypes) ? ac5eConfig.options.selectedDamageTypes.filter(Boolean) : [];
	if (selectedFromConfig.length) return selectedFromConfig;
	const selectedByIndex = Array.isArray(ac5eConfig?.options?.selectedDamageTypesByIndex) ? ac5eConfig.options.selectedDamageTypesByIndex.filter(Boolean) : [];
	if (selectedByIndex.length) return selectedByIndex;
	const selectedFromRolls = (Array.isArray(config?.rolls) ? config.rolls : [])
		.map((roll) => {
			const type = roll?.options?.type;
			return typeof type === 'string' && type.trim().length ? type.toLowerCase() : undefined;
		})
		.filter(Boolean);
	return selectedFromRolls.length ? selectedFromRolls : undefined;
}

export function getRelevantOptinEntriesForDialogConfigure(ac5eConfig, config, hookType = ac5eConfig?.hookType) {
	if (!ac5eConfig || !hookType) return [];
	let entries = [];
	if (hookType === 'damage') {
		const selectedDamageTypes = getSelectedDamageTypes(ac5eConfig, config);
		entries = [...getDamageBonusEntries(ac5eConfig, selectedDamageTypes), ...getDamageNonBonusOptinEntries(ac5eConfig, selectedDamageTypes)];
	} else {
		entries = [...getAllOptinEntriesForHook(ac5eConfig, hookType), ...getRollNonBonusOptinEntries(ac5eConfig, hookType)];
	}
	const deduped = new Map();
	for (const entry of entries) {
		if (!entry || typeof entry !== 'object') continue;
		if (!(entry.optin || entry.forceOptin)) continue;
		const id = String(entry.id ?? '');
		if (!id) continue;
		if (!deduped.has(id)) deduped.set(id, entry);
	}
	return [...deduped.values()];
}

function _isFastForwardingModuleActive() {
	return _activeModule('midi-qol') || _activeModule('rsreforged');
}

function _disableRsrQuickRollFastForward(message, config, hookType) {
	const shouldApply = _activeModule('rsreforged') && ['attack', 'damage'].includes(hookType);
	if (!shouldApply) return false;
	let changed = false;
	const targets = [message, config?.message].filter(Boolean);
	for (const target of targets) {
		const scope = target?.flags?.rsreforged;
		if (!scope || typeof scope !== 'object') continue;
		if (scope.quickRoll === false) continue;
		scope.quickRoll = false;
		changed = true;
	}
	return changed;
}

function hasMultiTypeDamageRoll(config, hookType) {
	if (hookType !== 'damage') return false;
	return (Array.isArray(config?.rolls) ? config.rolls : []).some((roll) => normalizeRollDamageTypes(roll).length > 1);
}

function hasMultiTypeDamageBonus(ac5eConfig, config, hookType) {
	if (hookType !== 'damage') return false;
	const selectedDamageTypes = getSelectedDamageTypes(ac5eConfig, config);
	return getDamageBonusEntries(ac5eConfig, selectedDamageTypes).some((entry) => (Array.isArray(entry?.values) ? entry.values : []).some(valueHasMultipleInlineDamageTypes));
}

function normalizeRollDamageTypes(roll) {
	const types = Array.isArray(roll?.options?.types) ? roll.options.types : [];
	return types.map((type) => String(type ?? '').trim().toLowerCase()).filter(Boolean);
}

function valueHasMultipleInlineDamageTypes(value) {
	const validBonusTypes = new Set([
		...Object.keys(CONFIG?.DND5E?.damageTypes ?? {}),
		...Object.keys(CONFIG?.DND5E?.healingTypes ?? {}),
	].map((key) => key.toLowerCase()));
	const detectedTypes = new Set();
	String(value ?? '').replace(/\[([^\]]+)\]/g, (_match, inner) => {
		for (const type of String(inner ?? '').split(',')) {
			const normalized = String(type ?? '').trim().toLowerCase();
			if (validBonusTypes.has(normalized)) detectedTypes.add(normalized);
		}
		return '';
	});
	return detectedTypes.size > 1;
}

export function forceDialogConfigureForOptins(ac5eConfig, config, dialog, hookType = ac5eConfig?.hookType, message = undefined) {
	const forceForAuthoredOptins = hookType === 'hitDie' || _isFastForwardingModuleActive();
	const { skipDialogNormal, skipDialogAdvantage, skipDialogDisadvantage } = ac5eConfig?.preAC5eConfig ?? {};
	const skipWithKeypress = skipDialogNormal || skipDialogAdvantage || skipDialogDisadvantage;
	const forceForAutomaticOptins = ['attack', 'save'].includes(hookType)
		&& (forceForAuthoredOptins || skipWithKeypress || dialog?.configure === false || config?.dialog?.configure === false);
	if (!forceForAuthoredOptins && !forceForAutomaticOptins) return false;
	const hasDialogObject = dialog && typeof dialog === 'object';
	const hasConfigDialogObject = config?.dialog && typeof config.dialog === 'object';
	if (!hasDialogObject && !hasConfigDialogObject) return false;
	const currentDialogConfigure = hasDialogObject ? dialog.configure : undefined;
	const currentConfigDialogConfigure = hasConfigDialogObject ? config.dialog.configure : undefined;
	const shouldForceConfigure =
		currentDialogConfigure !== true
		|| currentConfigDialogConfigure !== true;
	if (!shouldForceConfigure) return false;
	const keepFastForward = settings.keepFastForward;
	const explicitKeypressMode = skipDialogNormal && (skipDialogAdvantage || skipDialogDisadvantage);
	const relevantEntries = getRelevantOptinEntriesForDialogConfigure(ac5eConfig, config, hookType).filter(({ fastForwardCategory }) => {
		if (!fastForwardCategory) return forceForAuthoredOptins;
		if (!forceForAutomaticOptins || keepFastForward.has(fastForwardCategory)) return false;
		return !explicitKeypressMode || (fastForwardCategory !== 'visibility' && fastForwardCategory !== 'dodge');
	});
	// This also deals with multiple damage types that need a dialog selection.
	const hasMultiTypeDamage = forceForAuthoredOptins && (hasMultiTypeDamageRoll(config, hookType) || hasMultiTypeDamageBonus(ac5eConfig, config, hookType));
	if (globalThis.ac5e?.debug?.abilityOverrideTrace) {
		console.warn('AC5E TRACE dialogConfigure.forceForOptins.check', {
			hookType,
			dialogConfigure: currentDialogConfigure,
			configDialogConfigure: currentConfigDialogConfigure,
			relevantEntryCount: relevantEntries.length,
			hasMultiTypeDamage,
			entries: relevantEntries.map((entry) => ({ id: entry?.id, mode: entry?.mode, hook: entry?.hook, optin: !!entry?.optin, forceOptin: !!entry?.forceOptin, set: entry?.set, label: entry?.label ?? entry?.name })),
		});
	}
	if (!relevantEntries.length && !hasMultiTypeDamage) return false;
	if (hasDialogObject) {
		try {
			dialog.configure = true;
		} catch (_err) {}
	}
	if (hasConfigDialogObject) {
		try {
			config.dialog.configure = true;
		} catch (_err) {}
	}
	const rsrQuickRollDisabled = _disableRsrQuickRollFastForward(message, config, hookType);
	if (globalThis.ac5e?.debug?.abilityOverrideTrace) {
		console.warn('AC5E forced dialog.configure due to relevant optins', {
			hookType,
			optins: relevantEntries.map((entry) => ({ id: entry.id, label: entry.label ?? entry.name, mode: entry.mode })),
			hasMultiTypeDamage,
			dialogConfigure: hasDialogObject ? dialog.configure : undefined,
			configDialogConfigure: hasConfigDialogObject ? config.dialog.configure : undefined,
			rsrQuickRollDisabled,
			rsrQuickRollState: {
				message: message?.flags?.rsreforged?.quickRoll,
				configMessage: config?.message?.flags?.rsreforged?.quickRoll,
			},
		});
	}
	return true;
}
