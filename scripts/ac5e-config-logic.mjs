import Constants from './ac5e-constants.mjs';
import { captureRollTokenDocuments, getTokenDocument, getTokenPlaceable } from './helpers/ac5e-helpers-token.mjs';
import { getDistanceMeasurement } from './helpers/ac5e-helpers-distance.mjs';
import Settings from './ac5e-settings.mjs';
import { canSee } from './ac5e-systemRules.mjs';
import { _syncResolvedFastForwardD20Override } from './helpers/ac5e-helpers-fast-forward.mjs';
import {
	_activeModule,
	_autoArmor,
	_autoEncumbrance,
	_getD20TooltipOwnership,
	_getMessageScaling,
	_getMessageSpellLevel,
	_getMidiAbilityAttributionEntries,
	_getMidiAttackAttributionEntries,
	_cloneUseConfigShallow,
	_getUseConfigInflightCacheEntry,
	_hasItem,
	_i18nConditions,
	_localize,
	_midiOwnsAbilityTooltipPipeline,
	_resolveUseMessageContext,
	_safeFromUuidSync,
	getActorAbilityRollObject,
	getActorSkillRollObject,
	getActorToolRollObject,
	getConcOrDeathOrInitRollObject,
} from './ac5e-helpers.mjs';

const settings = new Settings();

function _debugFlagEnabled(flag, legacyRootFlag = null) {
	return Boolean(ac5e?.debug?.[flag] ?? (legacyRootFlag ? ac5e?.[legacyRootFlag] : false));
}

function _collectionCount(collection) {
	if (!collection) return 0;
	if (typeof collection.size === 'number') return collection.size;
	if (Array.isArray(collection) || typeof collection === 'string') return collection.length;
	return 0;
}

function _getResolvedAdvantageMode(config = {}) {
	const directMode = config?.advantageMode;
	if (typeof directMode === 'number') return directMode;
	const optionMode = config?.options?.advantageMode;
	if (typeof optionMode === 'number') return optionMode;
	const rollMode = config?.rolls?.[0]?.options?.advantageMode;
	if (typeof rollMode === 'number') return rollMode;
	const rollOptions = config?.rolls?.[0]?.options ?? {};
	const advantage = config?.advantage === true || rollOptions.advantage === true;
	const disadvantage = config?.disadvantage === true || rollOptions.disadvantage === true;
	if (advantage === true && disadvantage !== true) return CONFIG?.Dice?.D20Roll?.ADV_MODE?.ADVANTAGE ?? 1;
	if (disadvantage === true && advantage !== true) return CONFIG?.Dice?.D20Roll?.ADV_MODE?.DISADVANTAGE ?? -1;
	if (advantage === true || disadvantage === true) return CONFIG?.Dice?.D20Roll?.ADV_MODE?.NORMAL ?? 0;
	return null;
}

function _modeHasAdvantage(mode) {
	if (typeof mode !== 'number') return false;
	return mode > 0;
}

function _modeHasDisadvantage(mode) {
	if (typeof mode !== 'number') return false;
	return mode < 0;
}

function _getModeCountValue(bucket) {
	if (typeof bucket === 'number') return Math.max(0, bucket);
	if (Array.isArray(bucket)) return bucket.length;
	if (!bucket || typeof bucket !== 'object') return 0;
	if (typeof bucket.count === 'number') return Math.max(0, bucket.count);
	if (typeof bucket.active === 'number') return Math.max(0, bucket.active);
	if (bucket.active === true) return 1;
	if (Array.isArray(bucket.active)) return bucket.active.length;
	if (typeof bucket.value === 'number') return Math.max(0, bucket.value);
	if (bucket.value === true) return 1;
	return 0;
}

function _logMidiVisibilityDebug(payload) {
	try {
		console.warn(`AC5E MIDI VIS DEBUG ${JSON.stringify(payload)}`);
	} catch {
		console.warn('AC5E MIDI VIS DEBUG', payload);
	}
}

function _serializeSetEntries(value) {
	if (value instanceof Set) return [...value].map((entry) => entry?.id ?? entry?.document?.id ?? entry?.uuid ?? String(entry));
	return [];
}

function pickOptions(source, keys) {
	if (!source || !Array.isArray(keys)) return {};
	const picked = {};
	for (const key of keys) {
		if (source[key] !== undefined) picked[key] = source[key];
	}
	return picked;
}

const REEVAL_POLICY_BY_HOOK = {
	attack: {
		options: ['targets', 'distance', 'ability', 'attackMode', 'defaultDamageType', 'damageTypes', 'riderStatuses', 'mastery'],
		flagReEvalOn: ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'],
	},
	damage: {
		options: ['targets', 'distance', 'ability', 'attackMode', 'baseDamage', 'defaultDamageType', 'damageTypes', 'riderStatuses', 'mastery'],
		flagReEvalOn: ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'],
	},
	save: {
		options: ['targets', 'distance', 'ability', 'defaultDamageType', 'damageTypes', 'riderStatuses'],
		flagReEvalOn: ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'],
	},
	check: {
		options: ['targets', 'distance', 'ability', 'skill', 'tool'],
		flagReEvalOn: ['targeting', 'rollProfile', 'other'],
	},
	use: {
		options: ['targets', 'distance', 'ability', 'attackMode', 'skill', 'tool', 'defaultDamageType', 'damageTypes', 'riderStatuses', 'scaling', 'spellLevel'],
		flagReEvalOn: ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'],
	},
	default: {
		options: ['targets', 'distance', 'ability', 'attackMode', 'skill', 'tool', 'defaultDamageType', 'damageTypes', 'riderStatuses'],
		flagReEvalOn: ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'],
	},
};

function _getReEvalPolicy({ hookType, phase = 'hook' } = {}) {
	const base = REEVAL_POLICY_BY_HOOK[hookType] ?? REEVAL_POLICY_BY_HOOK.default;
	let options = [...base.options, 'distanceAvailable'];
	if (phase === 'dialog') options = options.filter((key) => key !== 'riderStatuses');
	return {
		policyName: hookType in REEVAL_POLICY_BY_HOOK ? hookType : 'default',
		phase,
		options: [...new Set(options)],
		flagReEvalOn: [...base.flagReEvalOn],
	};
}

function _categorizeChangedOptionKeys(changedKeys = []) {
	const keys = new Set(changedKeys);
	const known = new Set(['targets', 'distance', 'ability', 'attackMode', 'baseDamage', 'skill', 'tool', 'mastery', 'defaultDamageType', 'damageTypes', 'riderStatuses', 'spellLevel', 'scaling']);
	return {
		targeting: ['targets', 'distance', 'distanceAvailable'].some((key) => keys.has(key)),
		rollProfile: ['ability', 'attackMode', 'baseDamage', 'skill', 'tool', 'mastery'].some((key) => keys.has(key)),
		damageTyping: ['defaultDamageType', 'damageTypes', 'riderStatuses'].some((key) => keys.has(key)),
		scaling: ['spellLevel', 'scaling'].some((key) => keys.has(key)),
		other: changedKeys.some((key) => !known.has(key)),
	};
}

function collectRollMode({ actor, mode, max, min, hookType, typeLabel, ac5eConfig, systemMode, type, modeCounts }) {
	const capitalizeHook = hookType.capitalize();
	const resolvedTypeLabel = String(typeLabel ?? '').trim() ? String(typeLabel).trim() : _localize('AC5E.SystemMode');
	const advantageLabel = hookType === 'save' && ac5eConfig.options?.ability === 'dex' && actor.statuses.has('dodging') && actor.hasConditionEffect('dexteritySaveAdvantage') ? _i18nConditions('Dodging') : resolvedTypeLabel;
	if (modeCounts?.override === 0) {
		ac5eConfig.subject.noAdvantage = [_localize('AC5E.NoAdvantage')];
		ac5eConfig.subject.noDisadvantage = [_localize('AC5E.NoDisadvantage')];
		systemMode.override = 0;
	}
	if (mode === 0 && modeCounts?.override == null) {
		const advantageCount = _getModeCountValue(modeCounts?.advantages);
		const disadvantageCount = _getModeCountValue(modeCounts?.disadvantages);
		if (advantageCount > 0) {
			systemMode.adv += advantageCount;
			ac5eConfig.subject.advantageNames.add(advantageLabel);
		}
		if (disadvantageCount > 0) {
			systemMode.dis += disadvantageCount;
			ac5eConfig.subject.disadvantageNames.add(resolvedTypeLabel);
		}
	}
	if (mode > 0) {
		if (modeCounts?.override > 0) {
			ac5eConfig.subject.forcedAdvantage = [_localize('AC5E.ForcedAdvantage')];
			systemMode.override = modeCounts.override;
		} else if (modeCounts?.disadvantages.suppressed) {
			ac5eConfig.subject.noDisadvantage = [_localize('AC5E.NoDisadvantage')];
			systemMode.suppressed = 'noDis';
		} else {
			systemMode.adv++;
			if (!actor.hasConditionEffect(`ability${capitalizeHook}Advantage`)) ac5eConfig.subject.advantageNames.add(advantageLabel);
			if (type === 'init' && !actor.hasConditionEffect('initiativeAdvantage')) ac5eConfig.subject.advantageNames.add(resolvedTypeLabel);
		}
	}
	if (mode < 0) {
		if (modeCounts?.override < 0) {
			ac5eConfig.subject.forcedDisadvantage = [_localize('AC5E.ForcedDisadvantage')];
			systemMode.override = modeCounts.override;
		} else if (modeCounts?.advantages.suppressed) {
			ac5eConfig.subject.noAdvantage = [_localize('AC5E.NoAdvantage')];
			systemMode.suppressed = 'noAdv';
		} else {
			systemMode.dis++;
			if (!actor.hasConditionEffect(`ability${capitalizeHook}Disadvantage`) && ac5eConfig?.options?.skill !== 'ste') ac5eConfig.subject.disadvantageNames.add(resolvedTypeLabel);
			if (type === 'init' && !actor.hasConditionEffect('initiativeDisadvantage')) ac5eConfig.subject.disadvantageNames.add(resolvedTypeLabel);
		}
	}
	if (max) ac5eConfig.subject.modifiers.push(`${_localize('DND5E.ROLL.Range.Maximum')} (${max})`);
	if (min) ac5eConfig.subject.modifiers.push(`${_localize('DND5E.ROLL.Range.Minimum')} (${min})`);
	return systemMode;
}

function _resolveSystemModeLabel(baseKey, detail) {
	const base = _localize(baseKey);
	const rawDetail = String(detail ?? '').trim();
	if (!rawDetail) return base;
	const detailLabel = game.i18n?.has?.(rawDetail) ? _localize(rawDetail) : rawDetail;
	return `${base} (${detailLabel})`;
}

function collectNativeD20RollMode({ actor, options, hookType, ac5eConfig, config, midiTracker, dodgeVisibility }) {
	const { ability, skill, tool } = options;
	const initiative = hookType === 'init' || options.isInitiative;
	const type = initiative ? 'initiative' : config.hookNames?.includes('toolCheck') ? 'tool' : skill ? 'skill' : tool ? 'tool' : (config[`${hookType}Type`] ?? 'ability');
	const activity = hookType === 'attack' ? (options.activity?.getRollData ? options.activity : _safeFromUuidSync(options.activity?.uuid)) : null;
	const item = activity?.item ?? (hookType === 'attack' ? _safeFromUuidSync(options.item?.uuid) : null);
	const rollData = activity?.getRollData({ roll: { ability, attackMode: options.attackMode } }) ?? actor.getRollData({ roll: true });
	const proficiency = initiative ? actor.system.attributes?.init?.prof
		: skill || tool ? dnd5e.dataModels.actor.CommonTemplate.calculateSkillToolProficiency(actor, ability, { ...config, skill, tool })
		: actor.system.abilities?.[ability]?.[hookType]?.prof;
	if (hookType !== 'attack') rollData.roll = { ...rollData.roll, ability, type, proficient: (proficiency?.multiplier ?? 0) >= 1, ...(type === 'skill' ? { skill } : type === 'tool' ? { tool } : {}) };
	let category = hookType === 'attack' ? 'attack' : hookType === 'save' ? 'save' : 'check';
	let fields;
	if (hookType === 'attack') fields = [`abilities.${ability}.attack.roll`, 'rolls.attack', `rolls.attack.${options.actionType}`];
	else if (options.isConcentration || options.isDeathSave) {
		// These rolls merge their own mode options over the ordinary saving throw options.
		fields = [options.isConcentration ? 'attributes.concentration.roll' : 'attributes.death.roll'];
		category = null;
	} else if (initiative) fields = [`abilities.${ability}.check.roll`, 'attributes.init.roll', 'rolls.ability.check'];
	else if (skill || tool) fields = [`abilities.${ability}.check.roll`, 'rolls.ability.check', `rolls.ability.${type}`, `${type}s.${type === 'skill' ? skill : tool}.roll`];
	else fields = [`abilities.${ability}.${hookType}.roll`, `rolls.ability.${hookType}`];
	const matchedRules = new Set();
	// Midi's raw counts exclude system fields and rules, which are merged below.
	const midiCounts = midiTracker?.counts;
	if (midiCounts && !ac5eConfig.explicitModeOverride?.replacesCalculatedMode) {
		for (const [key, side] of [['advantage', 'advantages'], ['disadvantage', 'disadvantages']]) {
			if ((config[key] === true || config.midiOptions?.[key] === true) && !midiTracker.claims?.[key]) midiCounts[side].count++;
		}
	}
	const counts = category ? dnd5e.documents.AppliedRules.collect(`${category}:advantage`, actor, item).filterWith(rollData, { consumed: matchedRules }).toAdvantageCounts(midiCounts)
		: { override: null, advantages: { count: 0, suppressed: false }, disadvantages: { count: 0, suppressed: false } };
	if (skill || tool) {
		const relevant = type === 'skill' ? actor.system.skills?.[skill] : actor.system.tools?.[tool];
		const alternate = type === 'skill' ? actor.system.tools?.[tool] : actor.system.skills?.[skill];
		const pace = dnd5e.dataModels.actor.TravelField.getTravelPaceMode(config.pace, skill);
		counts.advantages.count += Number(!!relevant?.prof?.hasProficiency && !!alternate?.prof?.hasProficiency) + Number(pace.advantage);
		counts.disadvantages.count += Number(pace.disadvantage);
	}
	for (const field of fields) {
		const source = foundry.utils.getProperty(actor.system, field);
		const raw = foundry.utils.getProperty(actor.system._source, `${field}.mode`);
		if (source?.max) ac5eConfig.subject.modifiers.push(`${_localize('DND5E.ROLL.Range.Maximum')} (${source.max})`);
		if (source?.min) ac5eConfig.subject.modifiers.push(`${_localize('DND5E.ROLL.Range.Minimum')} (${source.min})`);
		if (source?.modeCounts?.override != null) counts.override = source.modeCounts.override;
		for (const [side, mode] of [['advantages', 1], ['disadvantages', -1]]) {
			counts[side].count += (source?.modeCounts?.[side]?.count ?? 0) + Number(raw === mode);
			counts[side].suppressed ||= !!source?.modeCounts?.[side]?.suppressed;
		}
	}
	for (const [side, key, suppressedKey] of [['advantages', 'advantage', 'noAdvantage'], ['disadvantages', 'disadvantage', 'noDisadvantage']]) {
		counts[side].count = Math.max(0, counts[side].count);
		const labels = midiTracker ? _getMidiAttackAttributionEntries(config.workflow, side === 'advantages' ? 'ADV' : 'DIS') : [];
		const gateDodge = side === 'advantages' && dodgeVisibility && counts.override == null && !counts[side].suppressed && counts[side].count > 0;
		if (gateDodge) {
			ac5eConfig.subject.advantage.push(dodgeVisibility);
			ac5eConfig.optinSelected ??= {};
			ac5eConfig.optinSelected[dodgeVisibility.id] ??= dodgeVisibility.preselected;
		}
		ac5eConfig.subject[key].push(...Array.from({ length: counts[side].count - Number(!!gateDodge) }, (_, index) => labels[index] ?? labels[0] ?? _localize('AC5E.SystemMode')));
		if (counts[side].suppressed) {
			const value = side === 'advantages' ? '<=0' : '>=0';
			const names = [...new Set([...matchedRules].filter((rule) => String(rule.value) === value).map((rule) => rule.effect?.name).filter(Boolean))];
			if (midiTracker) names.push(..._getMidiAttackAttributionEntries(config.workflow, side === 'advantages' ? 'NOADV' : 'NODIS'));
			ac5eConfig.subject[suppressedKey].push(...(names.length ? [...new Set(names)] : [_localize(side === 'advantages' ? 'AC5E.NoAdvantage' : 'AC5E.NoDisadvantage')]));
		}
	}
	if (counts.override != null) ac5eConfig.subject.modifiers.push(_localize(counts.override > 0 ? 'AC5E.ForcedAdvantage' : counts.override < 0 ? 'AC5E.ForcedDisadvantage' : 'AC5E.SystemMode'));
	return { adv: counts.advantages.count, dis: counts.disadvantages.count, override: counts.override };
}

function getDodgeSaveVisibilityOptin(actor, options, hookType) {
	if (hookType !== 'save' || options.ability !== 'dex' || options.isConcentration || options.isDeathSave) return null;
	if (!settings.automateStatuses || !settings.additionalAutomations.has('dodging') || !actor.statuses.has('dodging') || !actor.hasConditionEffect('dexteritySaveAdvantage')) return null;
	if (!(actor.system?.attributes?.movement?.max > 0) || options._ac5eSourceOnly) return null;
	const dodger = getTokenPlaceable(getTokenDocument(options.sourceTokenUuid));
	const source = getTokenPlaceable(getTokenDocument(options.targetTokenUuid));
	if (!dodger || !source || dodger === source) return null;
	if (!settings.additionalAutomations.has('hiding') || !source.actor?.statuses.has('hiding')) return null;
	const name = _i18nConditions('Dodging');
	return {
		id: `ac5e:visibility:${dodger.id}:${source.id}:save-source-hidden-from-dodger`,
		name, label: _localize('AC5E.SaveSourceHiddenFromDodger'), tooltipLabel: name,
		hook: 'save', mode: 'advantage', actorType: 'subject', target: 'subject',
		optin: true, invertOptin: true, preselected: !canSee(dodger, source, 'hiding'), evaluation: true,
		sourceActorId: actor.id,
		changeKey: 'ac5e.synthetic.dodging.save',
		fastForwardCategory: 'dodge',
	};
}

function getSystemRollConfig({ actor, options, hookType, ac5eConfig, config = {} }) {
	if (!actor || hookType === 'damage' || hookType === 'use') return {};
	const systemMode = { adv: 0, dis: 0 };
	const autoArmorChecks = _autoArmor(actor);
	const { ability, skill, tool } = options || {};
	const native = !_activeModule('midi-qol');
	const midiTracker = !native && hookType === 'attack' ? config.workflow?.attackRollModifierTracker : null;
	const dodgeVisibility = getDodgeSaveVisibilityOptin(actor, options, hookType);
	if (native || hookType === 'attack' || dodgeVisibility) {
		Object.assign(systemMode, collectNativeD20RollMode({ actor, options, hookType, ac5eConfig, config, midiTracker, dodgeVisibility }));
		if (!native && hookType === 'attack') systemMode.midiAttack = true;
		if (midiTracker?.counts) systemMode.midiSources = true;
		if (options.isConcentration && _hasItem(actor, _localize('AC5E.WarCaster'))) ac5eConfig.subject.advantage.push(_localize('AC5E.WarCaster'));
		if (skill === 'ste' && autoArmorChecks.hasStealthDisadvantage) {
			ac5eConfig.subject.disadvantageNames.add(`${_localize(autoArmorChecks.hasStealthDisadvantage)} (${_localize('ItemEquipmentStealthDisav')})`);
			systemMode.dis++;
		}
	}
	if (!native && (hookType === 'check' || hookType === 'init')) {
		if (skill) {
			if (skill === 'ste' && autoArmorChecks.hasStealthDisadvantage)
				ac5eConfig.subject.disadvantageNames.add(`${_localize(autoArmorChecks.hasStealthDisadvantage)} (${_localize('ItemEquipmentStealthDisav')})`);
			const { mode, max, min, modeCounts } = getActorSkillRollObject({ actor, skill }) || {};
			const skillLabel = actor?.system?.skills?.[skill]?.label ?? CONFIG?.DND5E?.skills?.[skill]?.label ?? skill;
			collectRollMode({ actor, mode, max, min, hookType, typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', skillLabel), ac5eConfig, systemMode, modeCounts });
		}
		if (tool) {
			const { mode, max, min, modeCounts } = getActorToolRollObject({ actor, tool }) || {};
			const toolLabel = actor?.system?.tools?.[tool]?.label ?? tool;
			collectRollMode({ actor, mode, max, min, hookType, typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', toolLabel), ac5eConfig, systemMode, modeCounts });
		}
		if (options.isInitiative || hookType === 'init') {
			const { mode, max, min, modeCounts } = getConcOrDeathOrInitRollObject({ actor, type: 'init' }) || {};
			collectRollMode({
				actor,
				mode,
				max,
				min,
				hookType: 'check',
				typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', _localize('DND5E.Initiative')),
				ac5eConfig,
				systemMode,
				type: 'init',
				modeCounts,
			});
		}
	}
	if (!native && !dodgeVisibility && ability && ['check', 'save'].includes(hookType)) {
		if (options.isConcentration) {
			if (_hasItem(actor, _localize('AC5E.WarCaster'))) ac5eConfig.subject.advantage.push(_localize('AC5E.WarCaster'));
			const { mode, max, min, modeCounts } = getConcOrDeathOrInitRollObject({ actor, type: 'concentration' }) || {};
			collectRollMode({ actor, mode, max, min, hookType, typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', _localize('DND5E.Concentration')), ac5eConfig, systemMode, modeCounts });
		} else {
			const { mode, max, min, modeCounts } = getActorAbilityRollObject({ actor, ability, hookType }) || {};
			const abilityLabel = CONFIG?.DND5E?.abilities?.[ability]?.label ?? CONFIG?.DND5E?.abilities?.[ability] ?? ability;
			collectRollMode({ actor, mode, max, min, hookType, typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', abilityLabel), ac5eConfig, systemMode, modeCounts });
		}
	}
	if (!native && options.isDeathSave && hookType === 'save') {
		const { mode, max, min, modeCounts } = getConcOrDeathOrInitRollObject({ actor, type: 'death' }) || {};
		collectRollMode({ actor, mode, max, min, hookType, typeLabel: _resolveSystemModeLabel('AC5E.SystemMode', _localize('DND5E.DeathSave')), ac5eConfig, systemMode, modeCounts });
	}

	if (autoArmorChecks.notProficient && ['dex', 'str'].includes(ability)) {
		ac5eConfig.subject.disadvantageNames.add(`${_localize(autoArmorChecks.notProficient)} (${_localize('NotProficient')})`);
		systemMode.dis++;
	}
	if (_autoEncumbrance(actor, ability)) {
		ac5eConfig.subject.disadvantage.push(_i18nConditions('HeavilyEncumbered'));
		systemMode.dis++;
	}
	ac5eConfig.systemRollMode = systemMode;
	if (settings.debug) console.warn('AC5E_getSystemRollConfig', { ac5eConfig });
	return systemMode;
}

function _buildBaseConfig(config, dialog, hookType, tokenId, targetId, options, reEval) {
	const areKeysPressed = game.system.utils.areKeysPressed;
	const event = config?.event ?? (hookType === 'attack' && _activeModule('midi-qol') ? config?.workflow?.rollOptions?.event : undefined);
	const getPersistedHookConfig = (source, desiredHookType) => {
		if (!source || typeof source !== 'object') return undefined;
		const direct = source?.options?.[Constants.MODULE_ID] ?? source?.[Constants.MODULE_ID];
		if (direct?.hookType === desiredHookType || !desiredHookType) return direct;
		const rollConfigs = Array.isArray(source?.rolls) ? source.rolls.map((roll) => roll?.options?.[Constants.MODULE_ID]).filter(Boolean) : [];
		return rollConfigs.find((entry) => entry?.hookType === desiredHookType) ?? rollConfigs[0];
	};
	const isPressed = (name) => {
		if (hookType === 'hitDie') return false;
		const viaSystem = areKeysPressed instanceof Function ? areKeysPressed(event, name) : false;
		if ((!_activeModule('midi-qol') || hookType === 'attack') && hookType !== 'damage' && hookType !== 'use' && areKeysPressed instanceof Function) return !!viaSystem;
		if (viaSystem) return true;
		switch (name) {
			case 'skipDialogAdvantage':
				return !!event?.altKey;
			case 'skipDialogDisadvantage':
				return !!event?.ctrlKey;
			case 'skipDialogNormal':
				return !!event?.shiftKey;
			default:
				return false;
		}
	};
	const explicitSource = getTokenDocument(options.sourceTokenUuid);
	const token = options.sourceTokenUuid ? getTokenPlaceable(explicitSource) : canvas?.tokens?.get(tokenId);
	const rollSubject = config?.subject;
	const actor = explicitSource?.actor ?? token?.actor ?? rollSubject?.actor ?? (rollSubject?.documentName === 'Actor' ? rollSubject : null) ?? _safeFromUuidSync(options.sourceActorUuid) ?? options.activity?.actor;
	const documents = captureRollTokenDocuments(options, actor, { subjectToken: token, opponentToken: targetId && (options.targets?.length || !options.targetTokenUuid) ? canvas?.tokens?.get(targetId) : null });
	options.sourceActorUuid = actor?.uuid;
	const targetToken = getTokenPlaceable(documents.target);
	const activityActor = options.activity?.actor;
	const targetActor = options._ac5eSourceOnly ? null : documents.target?.actor ?? _safeFromUuidSync(options.targetActorUuid) ?? (['save', 'check'].includes(hookType) && activityActor !== actor ? activityActor : null);
	options.targetActorUuid = targetActor?.uuid ?? (!options._ac5eSourceOnly && options.activity?.target?.affects?.type === 'self' && !['save', 'check'].includes(hookType) ? actor?.uuid : undefined);
	options.distanceMeasurement = getTokenPlaceable(documents.source) && targetToken && Number.isFinite(options.distance)
		? { status: 'measured', distance: options.distance }
		: getDistanceMeasurement(documents.source, documents.target);
	options.distanceAvailable = options.distanceMeasurement.status === 'measured';
	if (options.distanceAvailable) options.distance = options.distanceMeasurement.distance;
	else delete options.distance;
	const persistedAc5eConfig = getPersistedHookConfig(config, hookType) ?? getPersistedHookConfig(dialog?.config, hookType);
	const originatingUseConfig = options?.originatingUseConfig;
	const ac5eConfig = {
		hookType,
		tokenId,
		targetId,
		isOwner: token?.document.isOwner ?? actor?.isOwner,
		hasPlayerOwner: token?.document.hasPlayerOwner ?? actor?.hasPlayerOwner,
		ownership: actor?.ownership,
		subject: {
			advantage: [],
			advantageNames: new Set(),
			midiAdvantage: [],
			suppressedStatuses: [],
			noAdvantage: [],
			disadvantage: [],
			disadvantageNames: new Set(),
			midiDisadvantage: [],
			noDisadvantage: [],
			fail: [],
			info: [],
			midiFail: [],
			bonus: [],
			critical: [],
			noCritical: [],
			success: [],
			midiSuccess: [],
			fumble: [],
			modifiers: [],
			criticalThreshold: [],
			fumbleThreshold: [],
			targetADC: [],
			abilityOverride: [],
			extraDice: [],
			typeOverride: [],
			diceUpgrade: [],
			diceDowngrade: [],
			modifyDenomination: [],
			range: [],
			rangeNotes: [],
		},
		opponent: {
			advantage: [],
			advantageNames: new Set(),
			suppressedStatuses: [],
			noAdvantage: [],
			disadvantage: [],
			disadvantageNames: new Set(),
			noDisadvantage: [],
			fail: [],
			info: [],
			bonus: [],
			critical: [],
			noCritical: [],
			success: [],
			fumble: [],
			modifiers: [],
			criticalThreshold: [],
			fumbleThreshold: [],
			targetADC: [],
			abilityOverride: [],
			extraDice: [],
			typeOverride: [],
			diceUpgrade: [],
			diceDowngrade: [],
			modifyDenomination: [],
			range: [],
		},
		options,
		parts: [],
		targetADC: [],
		extraDice: [],
		threshold: [],
		fumbleThreshold: [],
		damageModifiers: [],
		modifiers: {},
		preAC5eConfig: { skipDialogAdvantage: isPressed('skipDialogAdvantage'), skipDialogDisadvantage: isPressed('skipDialogDisadvantage'), skipDialogNormal: isPressed('skipDialogNormal') },
		returnEarly: false,
	};
	if (Array.isArray(originatingUseConfig?.subject?.fail)) ac5eConfig.subject.fail.push(...foundry.utils.duplicate(originatingUseConfig.subject.fail));
	if (Array.isArray(originatingUseConfig?.subject?.info)) ac5eConfig.subject.info.push(...foundry.utils.duplicate(originatingUseConfig.subject.info));
	if (Array.isArray(originatingUseConfig?.subject?.rangeNotes)) ac5eConfig.subject.rangeNotes.push(...foundry.utils.duplicate(originatingUseConfig.subject.rangeNotes));
	if (Array.isArray(originatingUseConfig?.subject?.targetADC)) ac5eConfig.subject.targetADC.push(...foundry.utils.duplicate(originatingUseConfig.subject.targetADC));
	if (Array.isArray(originatingUseConfig?.opponent?.fail)) ac5eConfig.opponent.fail.push(...foundry.utils.duplicate(originatingUseConfig.opponent.fail));
	if (Array.isArray(originatingUseConfig?.opponent?.info)) ac5eConfig.opponent.info.push(...foundry.utils.duplicate(originatingUseConfig.opponent.info));
	if (Array.isArray(originatingUseConfig?.opponent?.targetADC)) ac5eConfig.opponent.targetADC.push(...foundry.utils.duplicate(originatingUseConfig.opponent.targetADC));
	if (Array.isArray(originatingUseConfig?.targetADC)) ac5eConfig.targetADC.push(...foundry.utils.duplicate(originatingUseConfig.targetADC));
	const persistedBaseRoll0Options = persistedAc5eConfig?.preAC5eConfig?.baseRoll0Options;
	if (persistedBaseRoll0Options && typeof persistedBaseRoll0Options === 'object') ac5eConfig.preAC5eConfig.baseRoll0Options = foundry.utils.duplicate(persistedBaseRoll0Options);
	const persistedOptinBaseTargetADC = persistedAc5eConfig?.optinBaseTargetADC;
	if (Array.isArray(persistedOptinBaseTargetADC)) ac5eConfig.optinBaseTargetADC = foundry.utils.duplicate(persistedOptinBaseTargetADC);
	if (persistedAc5eConfig?.optinBaseTargetADCValue !== undefined) ac5eConfig.optinBaseTargetADCValue = persistedAc5eConfig.optinBaseTargetADCValue;
	if (persistedAc5eConfig?.initialTargetADC !== undefined) ac5eConfig.initialTargetADC = persistedAc5eConfig.initialTargetADC;
	if (persistedAc5eConfig?.alteredTargetADC !== undefined) ac5eConfig.alteredTargetADC = persistedAc5eConfig.alteredTargetADC;
	const persistedOptins = Object.assign(
		{},
		originatingUseConfig?.options?.[Constants.MODULE_ID]?.optinSelected,
		originatingUseConfig?.optinSelected,
		getPersistedHookConfig(dialog?.config, hookType)?.optinSelected,
		getPersistedHookConfig(config, hookType)?.optinSelected,
	);
	const persistedChanceRolls = getPersistedHookConfig(config, hookType)?.chanceRolls ?? getPersistedHookConfig(dialog?.config, hookType)?.chanceRolls;
	const parseOptinsFromFormObject = (formObject = {}) => {
		if (!formObject || typeof formObject !== 'object') return null;
		const parsed = {};
		const setSelection = (id, value) => {
			const previous = persistedOptins[id];
			parsed[id] = previous && typeof previous === 'object' ? { ...previous, enabled: !!value } : !!value;
		};
		let sawOptinKey = false;
		const nested = formObject.ac5eOptins;
		if (nested && typeof nested === 'object') {
			sawOptinKey = true;
			for (const [id, value] of Object.entries(nested)) setSelection(id, value);
		}
		for (const [key, value] of Object.entries(formObject)) {
			if (!key.startsWith('ac5eOptins.')) continue;
			sawOptinKey = true;
			const id = key.slice('ac5eOptins.'.length);
			if (id) setSelection(id, value);
		}
		return sawOptinKey ? parsed : null;
	};
	const parsedFormOptins = [parseOptinsFromFormObject(config?.formData?.object), parseOptinsFromFormObject(config?.options?.formData?.object), parseOptinsFromFormObject(config?.options)];
	const hasFormOptins = parsedFormOptins.some((entry) => entry !== null);
	const formOptins = Object.assign({}, ...parsedFormOptins.filter((entry) => entry && typeof entry === 'object'));
	const resolvedOptins =
		hasFormOptins ? { ...persistedOptins, ...formOptins }
		: persistedOptins && typeof persistedOptins === 'object' ? foundry.utils.duplicate(persistedOptins)
		: null;
	if (resolvedOptins) ac5eConfig.optinSelected = resolvedOptins;
	if (persistedChanceRolls && typeof persistedChanceRolls === 'object') ac5eConfig.chanceRolls = foundry.utils.duplicate(persistedChanceRolls);
	ac5eConfig.originatingMessageId = options?.originatingMessageId;
	ac5eConfig.originatingUseConfig = undefined;
	if (reEval) ac5eConfig.reEval = reEval;
	ac5eConfig.preAC5eConfig.wasCritical = config.isCritical || ac5eConfig.preAC5eConfig.midiOptions?.isCritical || ac5eConfig.preAC5eConfig.critKey;
	if (options.skill || options.tool) ac5eConfig.title = dialog?.options?.window?.title;
	const midiRoller = _activeModule('midi-qol');
	const rsrRoller = _activeModule('ready-set-roll-5e');
	const roller =
		midiRoller ? 'MidiQOL'
		: rsrRoller ? 'RSR'
		: 'Core';
	ac5eConfig.preAC5eConfig.hasWorkflowOptions = false;
	ac5eConfig.preAC5eConfig.forceChatTooltip = false;
	if (midiRoller) {
		const midiOptions = config.midiOptions ?? {};
		const { workflow, ...safeMidiOptions } = midiOptions;
		ac5eConfig.preAC5eConfig.midiOptions = foundry.utils.duplicate(safeMidiOptions);
		const hasWorkflowOptions = !foundry.utils.isEmpty(config?.workflowOptions ?? {});
		const midiOwnsAbilityTooltip = _midiOwnsAbilityTooltipPipeline(ac5eConfig, config, dialog);
		const needsAbilityTooltipFallback = ['check', 'save'].includes(ac5eConfig?.hookType) && (foundry.utils.isEmpty(safeMidiOptions) || !midiOwnsAbilityTooltip);
		ac5eConfig.preAC5eConfig.hasWorkflowOptions = hasWorkflowOptions;
		ac5eConfig.preAC5eConfig.midiOwnsAbilityTooltip = midiOwnsAbilityTooltip;
		ac5eConfig.preAC5eConfig.forceChatTooltip = needsAbilityTooltipFallback;
	}
	ac5eConfig.roller = roller;
	const rollOptions = config?.rolls?.[0]?.options ?? {};
	ac5eConfig.preAC5eConfig.adv = config?.advantage === true || rollOptions.advantage === true;
	ac5eConfig.preAC5eConfig.dis = config?.disadvantage === true || rollOptions.disadvantage === true;
	ac5eConfig.preAC5eConfig.advantageMode = _getResolvedAdvantageMode(config);
	if (['attack', 'check', 'save', 'init', 'initiative'].includes(hookType) && ac5eConfig.preAC5eConfig.advantageMode != null) {
		options.advantageMode = ac5eConfig.preAC5eConfig.advantageMode;
	}
	return { ac5eConfig, actor, midiRoller, roller };
}

export function _getConfig(config, dialog, hookType, tokenId, targetId, options = {}, reEval = false) {
	if (settings.debug || ac5e.debug_getConfig) console.warn('AC5E._getConfig:', { config });
	if (settings.debug) console.error('AC5E._getConfig', { mergedOptions: options });
	const useConfig = _getUseConfig({ options, config });
	if (useConfig?.options) {
		_mergeUseOptions(options, useConfig.options);
		options.originatingUseConfig = _cloneUseConfigShallow(useConfig);
		if (_debugFlagEnabled('getConfigLayers', 'debugGetConfigLayers')) console.warn('AC5E getConfig use options', { hookType, merged: useConfig.options });
	}
	const { ac5eConfig, actor, midiRoller, roller } = _buildBaseConfig(config, dialog, hookType, tokenId, targetId, options, reEval);
	const hookContext = _getHookConfig({ hookType, useConfig });
	const dialogContext = _getDialogConfig({ hookType, useConfig, hookContext });
	ac5eConfig.useConfig = useConfig;
	ac5eConfig.useConfigBase = hookContext?.base ?? null;
	ac5eConfig.hookContext = hookContext;
	ac5eConfig.dialogContext = dialogContext;
	if (useConfig?.optionsSnapshot && hookContext?.reEval?.options?.length) {
		const snapshot = useConfig.optionsSnapshot;
		const currentOptions = pickOptions(options, hookContext.reEval.options);
		const changedKeys = hookContext.reEval.options.filter((key) => !foundry.utils.equals(currentOptions[key], snapshot[key]));
		const changed = _categorizeChangedOptionKeys(changedKeys);
		const flagReEvalOn = hookContext?.reEval?.flagReEvalOn ?? ['targeting', 'rollProfile', 'damageTyping', 'scaling', 'other'];
		const requiresFlagReEvaluation = changedKeys.length > 0 && flagReEvalOn.some((category) => changed?.[category]);
		ac5eConfig.reEval ??= {};
		ac5eConfig.reEval.useConfigSnapshot = snapshot;
		ac5eConfig.reEval.useConfigMatches = changedKeys.length === 0;
		ac5eConfig.reEval.useConfigChangedKeys = changedKeys;
		ac5eConfig.reEval.changed = changed;
		ac5eConfig.reEval.canReuseUseBaseline = !requiresFlagReEvaluation;
		ac5eConfig.reEval.requiresFlagReEvaluation = requiresFlagReEvaluation;
	}
	if (hookContext?.reEval?.options?.length) {
		const currentOptions = pickOptions(options, hookContext.reEval.options);
		ac5eConfig.reEval ??= {};
		ac5eConfig.reEval.currentOptions = currentOptions;
		ac5eConfig.reEval.optionKeys = hookContext.reEval.options;
		if (!foundry.utils.isEmpty(currentOptions)) {
			foundry.utils.mergeObject(options, currentOptions, { inplace: true });
			foundry.utils.mergeObject(ac5eConfig.options, currentOptions, { inplace: true });
		}
	}
	const { skipDialogAdvantage, skipDialogDisadvantage, skipDialogNormal } = ac5eConfig.preAC5eConfig;
	const { deferD20KeypressToMidi, useMidiD20Attribution } = _getD20TooltipOwnership(ac5eConfig, { midiRoller });
	ac5eConfig.preAC5eConfig.deferD20KeypressToMidi = deferD20KeypressToMidi;
	const d20RollerLabel = useMidiD20Attribution ? roller : 'Core';
	const useD20Keypress = !deferD20KeypressToMidi && !config?.rolls?.[0]?.options?.midiAutoResult;
	const returnEarly = useD20Keypress && skipDialogNormal && (skipDialogAdvantage || skipDialogDisadvantage);
	const keypressAdvantageSource = useD20Keypress && skipDialogAdvantage && !returnEarly;
	const keypressDisadvantageSource = useD20Keypress && skipDialogDisadvantage && !returnEarly;
	if (returnEarly) {
		const explicitKeypressAction =
			midiRoller && hookType === 'attack' && skipDialogAdvantage && skipDialogDisadvantage ? 'normal'
			: skipDialogAdvantage ?
				hookType === 'damage' ?
					'critical'
				:	'advantage'
			: skipDialogDisadvantage ?
				hookType === 'damage' ?
					'normal'
				:	'disadvantage'
			:	'';
		if (explicitKeypressAction) {
			ac5eConfig.explicitModeOverride = {
				action: explicitKeypressAction,
				source: 'keypress',
				family: hookType === 'damage' ? 'damage' : 'd20',
				proposedAction: String(ac5eConfig?.proposedButton ?? ac5eConfig?.defaultButton ?? '')
					.trim()
					.toLowerCase(),
				replacesCalculatedMode: true,
			};
		}
		ac5eConfig.returnEarly = hookType === 'damage' || hookType === 'use' || (midiRoller && hookType !== 'attack');
		if (skipDialogAdvantage) {
			if (hookType === 'damage') {
				config.isCritical = true;
				ac5eConfig.subject.critical.push('Override keypress');
			} else ac5eConfig.subject.advantage.push('Override keypress');
		}
		if (skipDialogDisadvantage) {
			if (hookType === 'damage') {
				config.isCritical = false;
				ac5eConfig.subject.noCritical.push('Override keypress');
			} else ac5eConfig.subject.disadvantage.push('Override keypress');
		}
		if (hookType !== 'damage' && explicitKeypressAction) _syncResolvedFastForwardD20Override(ac5eConfig, config, explicitKeypressAction);
		if (settings.debug && ac5eConfig.returnEarly) console.warn('AC5E_getConfig returning early', { ac5eConfig });
		if (ac5eConfig.returnEarly) return ac5eConfig;
	}
	if (keypressAdvantageSource) {
		if (hookType === 'damage') ac5eConfig.subject.critical.push('Keypress');
		else ac5eConfig.subject.advantage.push('Keypress');
	}
	if (keypressDisadvantageSource) {
		if (hookType === 'damage') ac5eConfig.subject.noCritical.push('Keypress');
		else ac5eConfig.subject.disadvantage.push('Keypress');
	}
	const { adv, dis } = getSystemRollConfig({ actor, options, hookType, ac5eConfig, config });
	const midiAttackAdvAttribution = midiRoller ? _getMidiAttackAttributionEntries(config?.workflow, 'ADV') : [];
	const midiAttackDisAttribution = midiRoller ? _getMidiAttackAttributionEntries(config?.workflow, 'DIS') : [];
	const midiAbilityAdvAttribution = midiRoller && ['check', 'save'].includes(hookType) ? _getMidiAbilityAttributionEntries(ac5eConfig, config, dialog, 'ADV') : [];
	const midiAbilityDisAttribution = midiRoller && ['check', 'save'].includes(hookType) ? _getMidiAbilityAttributionEntries(ac5eConfig, config, dialog, 'DIS') : [];
	const midiAbilityFailAttribution = midiRoller && ['check', 'save'].includes(hookType) ? _getMidiAbilityAttributionEntries(ac5eConfig, config, dialog, 'FAIL') : [];
	const midiAbilitySuccessAttribution = midiRoller && ['check', 'save'].includes(hookType) ? _getMidiAbilityAttributionEntries(ac5eConfig, config, dialog, 'SUCCESS') : [];
	const hasMidiAdvAttribution =
		hookType === 'attack' ? midiAttackAdvAttribution.length > 0
		: ['check', 'save'].includes(hookType) ? midiAbilityAdvAttribution.length > 0
		: false;
	const hasMidiDisAttribution =
		hookType === 'attack' ? midiAttackDisAttribution.length > 0
		: ['check', 'save'].includes(hookType) ? midiAbilityDisAttribution.length > 0
		: false;
	const midiAdvAttribution = [...new Set((hookType === 'attack' ? midiAttackAdvAttribution : midiAbilityAdvAttribution).map((entry) => String(entry ?? '').trim()).filter(Boolean))];
	const midiDisAttribution = [...new Set((hookType === 'attack' ? midiAttackDisAttribution : midiAbilityDisAttribution).map((entry) => String(entry ?? '').trim()).filter(Boolean))];
	ac5eConfig.subject.midiAdvantage = midiAdvAttribution;
	ac5eConfig.subject.midiDisadvantage = midiDisAttribution;
	ac5eConfig.subject.midiFail = midiAbilityFailAttribution;
	ac5eConfig.subject.midiSuccess = midiAbilitySuccessAttribution;
	const incomingAdvantageMode = ac5eConfig.preAC5eConfig?.advantageMode;
	const incomingAdvantage = _modeHasAdvantage(incomingAdvantageMode) || (incomingAdvantageMode === null && ac5eConfig.preAC5eConfig.adv === true && ac5eConfig.preAC5eConfig.dis !== true);
	const incomingDisadvantage = _modeHasDisadvantage(incomingAdvantageMode) || (incomingAdvantageMode === null && ac5eConfig.preAC5eConfig.dis === true && ac5eConfig.preAC5eConfig.adv !== true);
	if (hookType === 'attack' && globalThis.ac5e?.debug?.midiVisibilityImport) {
		const midiConfig = globalThis.MidiQOL?.configSettings?.();
		_logMidiVisibilityDebug({
			optionalRulesEnabled: midiConfig?.optionalRulesEnabled ?? null,
			invisAdvantage: midiConfig?.optionalRules?.invisAdvantage ?? null,
			hiddenAdvantage: midiConfig?.optionalRules?.hiddenAdvantage ?? null,
			invisVision: midiConfig?.optionalRules?.invisVision ?? null,
			workflowTokenId: config?.workflow?.token?.id ?? null,
			workflowFirstTargetId: config?.workflow?.targets?.first?.()?.id ?? [...(config?.workflow?.targets ?? [])][0]?.id ?? null,
			workflowTokenCanSee: _serializeSetEntries(config?.workflow?.tokenCanSee),
			workflowTargetsCanSee: _serializeSetEntries(config?.workflow?.targetsCanSee),
			workflowTokenCanSense: _serializeSetEntries(config?.workflow?.tokenCanSense),
			workflowTargetsCanSense: _serializeSetEntries(config?.workflow?.targetsCanSense),
			configAdvantageMode: config?.advantageMode ?? null,
			configOptionsAdvantageMode: config?.options?.advantageMode ?? null,
			configRoll0AdvantageMode: config?.rolls?.[0]?.options?.advantageMode ?? null,
			midiAttackAdvAttribution,
			midiAttackDisAttribution,
			configAdvantage: config?.advantage ?? null,
			configDisadvantage: config?.disadvantage ?? null,
			midiOptionsAdvantage: config?.midiOptions?.advantage ?? null,
			midiOptionsDisadvantage: config?.midiOptions?.disadvantage ?? null,
			incomingAdvantageMode,
			incomingAdvantage,
			incomingDisadvantage
		});
	}
	if (!options.preConfigInitiative) {
		if (
			hookType !== 'damage' &&
			!ac5eConfig.systemRollMode?.midiSources &&
			!returnEarly &&
			!adv &&
			((incomingAdvantage && !deferD20KeypressToMidi && (!keypressAdvantageSource || (midiRoller && hookType === 'attack'))) ||
				ac5eConfig.preAC5eConfig.midiOptions?.advantage ||
				hasMidiAdvAttribution)
		) {
			if (useMidiD20Attribution) {
				if (midiAdvAttribution.length) ac5eConfig.subject.advantage.push(...midiAdvAttribution);
				else ac5eConfig.subject.advantage.push(`${d20RollerLabel} ${_localize('AC5E.Flags')}`);
			} else ac5eConfig.subject.advantage.push(`${d20RollerLabel} ${_localize('AC5E.Flags')}`);
		}
		if (
			hookType !== 'damage' &&
			!ac5eConfig.systemRollMode?.midiSources &&
			!returnEarly &&
			!dis &&
			((incomingDisadvantage && !deferD20KeypressToMidi && (!keypressDisadvantageSource || (midiRoller && hookType === 'attack'))) ||
				ac5eConfig.preAC5eConfig.midiOptions?.disadvantage ||
				hasMidiDisAttribution)
		) {
			if (useMidiD20Attribution) {
				if (midiDisAttribution.length) ac5eConfig.subject.disadvantage.push(...midiDisAttribution);
				else ac5eConfig.subject.disadvantage.push(`${d20RollerLabel} ${_localize('AC5E.Flags')}`);
			} else ac5eConfig.subject.disadvantage.push(`${d20RollerLabel} ${_localize('AC5E.Flags')}`);
		}
		if (!returnEarly && ((config.isCritical && !keypressAdvantageSource) || ac5eConfig.preAC5eConfig.midiOptions?.isCritical)) ac5eConfig.subject.critical.push(`${roller} ${_localize('AC5E.Flags')}`);
	}
	if (settings.debug || ac5e.debug_getConfig) console.warn('AC5E_getConfig', { ac5eConfig });
	return ac5eConfig;
}

export function _getUseConfig({ options, config } = {}) {
	let useConfig = options?.originatingUseConfig ?? config?.options?.originatingUseConfig ?? null;
	let debugMeta = { source: useConfig ? 'options' : 'unknown' };
	const originatingMessageId = options?.originatingMessageId;
	const messageId = originatingMessageId ?? options?.messageId;
	const context = _resolveUseMessageContext({ messageId, originatingMessageId });
	const { triggerMessage, originatingMessageId: resolvedOriginatingMessageId, originatingMessage, usageMessage, registryMessages } = context;
	if (!useConfig) {
		useConfig = context.useConfig;
		debugMeta = {
			source: useConfig ? 'message' : 'none',
			messageId,
			originatingMessageId: resolvedOriginatingMessageId,
			hasMessage: !!triggerMessage,
			registryCount: _collectionCount(registryMessages),
		};
		if (!useConfig) {
			const cacheEntry = _getUseConfigInflightCacheEntry([resolvedOriginatingMessageId, messageId]);
			if (cacheEntry?.useConfig) {
				useConfig = _cloneUseConfigShallow(cacheEntry.useConfig);
				debugMeta = { ...debugMeta, source: 'inflight-cache', cacheExpiresAt: cacheEntry.expiresAt };
			}
		}
	}
	if (useConfig) {
		const messageData = usageMessage?.system ?? originatingMessage?.system;
		useConfig = _cloneUseConfigShallow(useConfig);
		if (messageData) {
			useConfig.options ??= {};
			const sourceMessage = usageMessage ?? originatingMessage;
			const spellLevel = _getMessageSpellLevel(sourceMessage, useConfig.options?.item);
			if (spellLevel !== undefined) useConfig.options.spellLevel = spellLevel;
			const scaling = _getMessageScaling(sourceMessage);
			if (scaling !== undefined) useConfig.options.scaling = scaling;
			if (Array.isArray(messageData.effects)) useConfig.options.useEffects ??= foundry.utils.duplicate(messageData.effects);
			if (Array.isArray(messageData.targets)) useConfig.options.targets ??= foundry.utils.duplicate(messageData.targets);
			if (messageData.activity) useConfig.options.activity ??= foundry.utils.duplicate(messageData.activity);
			if (messageData.item) useConfig.options.item ??= foundry.utils.duplicate(messageData.item);
		}
	}
	if (_debugFlagEnabled('getConfigLayers', 'debugGetConfigLayers')) console.warn('AC5E getUseConfig', { useConfig, debugMeta });
	return useConfig;
}

export function _getHookConfig({ hookType, useConfig }) {
	const base =
		useConfig ?
			{
				options: foundry.utils.duplicate(useConfig.options ?? {}),
				bonuses: foundry.utils.duplicate(useConfig.bonuses ?? {}),
				extraDice: foundry.utils.duplicate(useConfig.extraDice ?? []),
				damageModifiers: foundry.utils.duplicate(useConfig.damageModifiers ?? []),
				parts: foundry.utils.duplicate(useConfig.parts ?? []),
				threshold: foundry.utils.duplicate(useConfig.threshold ?? []),
				fumbleThreshold: foundry.utils.duplicate(useConfig.fumbleThreshold ?? []),
			}
		:	null;
	const reEval = _getReEvalPolicy({ hookType, phase: 'hook' });
	if (_debugFlagEnabled('getConfigLayers', 'debugGetConfigLayers')) console.warn('AC5E getHookConfig', { hookType, useConfig, base, reEval });
	return { hookType, useConfig, base, reEval };
}

export function _getDialogConfig({ hookType, useConfig, hookContext }) {
	const reEval = _getReEvalPolicy({ hookType, phase: 'dialog' });
	if (_debugFlagEnabled('getConfigLayers', 'debugGetConfigLayers')) console.warn('AC5E getDialogConfig', { hookType, useConfig, hookContext, reEval });
	return { hookType, useConfig, hookContext, reEval };
}

export function _getSafeUseConfig(ac5eConfig) {
	const options = foundry.utils.duplicate(ac5eConfig?.options ?? {});

	const toDocumentRef = (value) => {
		if (!value) return null;
		if (typeof value === 'string' && value.includes('.')) return { id: value.split('.').at(-1), type: undefined, uuid: value };
		const uuid = value?.uuid;
		if (!uuid || typeof uuid !== 'string') return null;
		return { id: value?.id ?? value?._id ?? uuid.split('.').at(-1), type: value?.type, uuid };
	};
	const activityRef = toDocumentRef(options.activity);
	const itemRef = toDocumentRef(options.item) ?? toDocumentRef(options.activity?.item);
	if (activityRef) options.activity = activityRef;
	else delete options.activity;
	if (itemRef) options.item = itemRef;
	else delete options.item;
	delete options.ammo;
	delete options.ammunition;
	delete options.originatingUseConfig;
	delete options._ac5eHookChecksCache;
	for (const key of Object.keys(options)) if (key.startsWith('_')) delete options[key];
	const optionsSnapshot = pickOptions(options, ['ability', 'activityAbilityResolved', 'attackMode', 'skill', 'tool', 'targets', 'distance', 'distanceAvailable', 'defaultDamageType', 'damageTypes', 'riderStatuses', 'scaling', 'spellLevel']);
	const sanitizeBonuses = (entries = []) =>
		Array.isArray(entries) ?
			entries.map((entry) => ({
				id: entry?.id,
				label: entry?.label ?? entry?.name,
				name: entry?.name,
				effectUuid: entry?.effectUuid,
				changeIndex: entry?.changeIndex,
				hook: entry?.hook,
				mode: entry?.mode,
				optin: !!entry?.optin,
				target: entry?.target,
				requiredDamageTypes: foundry.utils.duplicate(entry?.requiredDamageTypes ?? []),
				values: foundry.utils.duplicate(entry?.values ?? []),
			}))
		:	[];
	const sanitizeTargetADCEntries = (entries = []) =>
		Array.isArray(entries) ?
			entries.map((entry) => ({
				id: entry?.id,
				label: entry?.label ?? entry?.name,
				name: entry?.name,
				description: entry?.description,
				autoDescription: entry?.autoDescription,
				effectUuid: entry?.effectUuid,
				changeIndex: entry?.changeIndex,
				hook: entry?.hook,
				mode: entry?.mode,
				optin: !!entry?.optin,
				preselected: !!entry?.preselected,
				changeKey: entry?.changeKey,
				sourceActorId: entry?.sourceActorId ?? null,
				sourceActorName: entry?.sourceActorName ?? '',
				permissionSourceActorId: entry?.permissionSourceActorId ?? null,
				permissionSourceActorName: entry?.permissionSourceActorName ?? '',
				isAura: !!entry?.isAura,
				cadence: entry?.cadence ?? null,
				usesCount: entry?.usesCount,
				values: foundry.utils.duplicate(entry?.values ?? []),
			}))
		:	[];
	const sanitizeAbilityOverrideEntries = (entries = []) =>
		Array.isArray(entries) ?
			entries.map((entry) => ({
				id: entry?.id,
				label: entry?.label ?? entry?.name,
				name: entry?.name,
				description: entry?.description,
				autoDescription: entry?.autoDescription,
				effectUuid: entry?.effectUuid,
				changeIndex: entry?.changeIndex,
				hook: entry?.hook,
				mode: entry?.mode,
				optin: !!entry?.optin,
				preselected: !!entry?.preselected,
				changeKey: entry?.changeKey,
				sourceActorId: entry?.sourceActorId ?? null,
				sourceActorName: entry?.sourceActorName ?? '',
				permissionSourceActorId: entry?.permissionSourceActorId ?? null,
				permissionSourceActorName: entry?.permissionSourceActorName ?? '',
				isAura: !!entry?.isAura,
				cadence: entry?.cadence ?? null,
				usesCount: entry?.usesCount,
				set: entry?.set,
			}))
		:	[];
	return {
		hookType: ac5eConfig?.hookType,
		tokenId: ac5eConfig?.tokenId,
		targetId: ac5eConfig?.targetId,
		targetADCResolvedAtUse: !!ac5eConfig?.targetADCResolvedAtUse,
		initialTargetADC: ac5eConfig?.initialTargetADC,
		alteredTargetADC: ac5eConfig?.alteredTargetADC,
		advantageMode: ac5eConfig?.advantageMode ?? null,
		advantage: ac5eConfig?.advantageMode > 0,
		disadvantage: ac5eConfig?.advantageMode < 0,
		isCritical: ac5eConfig?.isCritical ?? false,
		isFumble: ac5eConfig?.isFumble ?? false,
		options,
		optionsSnapshot,
		subject: {
			fail: foundry.utils.duplicate(ac5eConfig?.subject?.fail ?? []),
			info: foundry.utils.duplicate(ac5eConfig?.subject?.info ?? []),
			rangeNotes: foundry.utils.duplicate(ac5eConfig?.subject?.rangeNotes ?? []),
			targetADC: sanitizeTargetADCEntries(ac5eConfig?.subject?.targetADC),
			abilityOverride: sanitizeAbilityOverrideEntries(ac5eConfig?.subject?.abilityOverride),
		},
		opponent: {
			fail: foundry.utils.duplicate(ac5eConfig?.opponent?.fail ?? []),
			info: foundry.utils.duplicate(ac5eConfig?.opponent?.info ?? []),
			targetADC: sanitizeTargetADCEntries(ac5eConfig?.opponent?.targetADC),
			abilityOverride: sanitizeAbilityOverrideEntries(ac5eConfig?.opponent?.abilityOverride),
		},
		targetADC: foundry.utils.duplicate(ac5eConfig?.targetADC ?? []),
		optinSelected: foundry.utils.duplicate(ac5eConfig?.optinSelected ?? {}),
		bonuses: { subject: sanitizeBonuses(ac5eConfig?.subject?.bonus), opponent: sanitizeBonuses(ac5eConfig?.opponent?.bonus) },
		parts: foundry.utils.duplicate(ac5eConfig?.parts ?? []),
		damageModifiers: foundry.utils.duplicate(ac5eConfig?.damageModifiers ?? []),
		extraDice: foundry.utils.duplicate(ac5eConfig?.extraDice ?? []),
		threshold: foundry.utils.duplicate(ac5eConfig?.threshold ?? []),
		fumbleThreshold: foundry.utils.duplicate(ac5eConfig?.fumbleThreshold ?? []),
		pendingUses: foundry.utils.duplicate(ac5eConfig?.pendingUses ?? []),
		pendingUsesApplied: !!ac5eConfig?.pendingUsesApplied,
		preAC5eConfig: { adv: ac5eConfig?.preAC5eConfig?.adv ?? null, dis: ac5eConfig?.preAC5eConfig?.dis ?? null, wasCritical: ac5eConfig?.preAC5eConfig?.wasCritical ?? null },
	};
}

function _getSafeDialogOptions(options = {}) {
	if (!options || typeof options !== 'object') return {};
	const safe = pickOptions(options, [
		'_ac5eBaselineAttackAbility',
		'ability',
		'attackMode',
		'baseDamage',
		'damageTypes',
		'defaultDamageType',
		'distance',
		'hook',
		'isInitiative',
		'mastery',
		'originatingMessageId',
		'riderStatuses',
		'scaling',
		'selectedDamageTypes',
		'selectedDamageTypesByIndex',
		'skill',
		'spellLevel',
		'sourceActorUuid',
		'sourceTokenUuid',
		'targetActorUuid',
		'targetTokenUuid',
		'targets',
		'tool',
	]);
	if (Array.isArray(options.targets)) {
		safe.targets = options.targets.map((target, index) => ({
			id: target?.id ?? target?._id ?? null,
			key: target?.key ?? index,
			uuid: target?.uuid ?? null,
			actorUuid: target?.actorUuid ?? target?.actor?.uuid ?? (typeof target?.actor === 'string' ? target.actor : null),
			tokenUuid: target?.tokenUuid ?? target?.token?.uuid ?? (typeof target?.token === 'string' ? target.token : null),
			name: target?.name ?? '',
			img: target?.img ?? null,
			ac: target?.ac,
		}));
	}
	const activityUuid = options.activity?.uuid ?? options.activityUuid ?? options.damageActivityUuid;
	if (activityUuid) safe.activityUuid = activityUuid;
	if (options.ammunition) safe.ammunition = _getSafeAmmunition(options.ammunition);
	if (options.item?.uuid) safe.item = { id: options.item.id ?? options.item._id ?? options.item.uuid.split('.').at(-1), type: options.item.type, uuid: options.item.uuid };
	return safe;
}

function _getSafeAmmunition(ammunition) {
	return JSON.parse(JSON.stringify(ammunition, (_key, value) => value instanceof Set ? [...value] : value));
}

function _duplicateDialogEntries(entries = []) {
	return Array.isArray(entries) ? foundry.utils.duplicate(entries) : [];
}

function _duplicateDialogCollection(entries = []) {
	if (Array.isArray(entries)) return foundry.utils.duplicate(entries);
	if (entries instanceof Set) return [...entries];
	return [];
}

function _getSafeDialogSide(side = {}) {
	if (!side || typeof side !== 'object') return {};
	const safe = {};
	for (const key of [
		'advantage',
		'advantageNames',
		'abilityOverride',
		'bonus',
		'critical',
		'criticalThreshold',
		'disadvantage',
		'disadvantageNames',
		'extraDice',
		'fail',
		'forcedAdvantage',
		'forcedDisadvantage',
		'fumbleThreshold',
		'fumble',
		'info',
		'max',
		'midiAdvantage',
		'midiDisadvantage',
		'midiFail',
		'midiSuccess',
		'modifiers',
		'noAdvantage',
		'noCritical',
		'noDisadvantage',
		'range',
		'rangeNotes',
		'suppressedStatuses',
		'success',
		'targetADC',
	]) {
		safe[key] = _duplicateDialogCollection(side[key]);
	}
	if (side.check && typeof side.check === 'object') safe.check = foundry.utils.duplicate(side.check);
	if (side.save && typeof side.save === 'object') safe.save = foundry.utils.duplicate(side.save);
	if (side.attack && typeof side.attack === 'object') safe.attack = foundry.utils.duplicate(side.attack);
	return safe;
}

function _getSafeDialogPreConfig(preConfig = {}) {
	if (!preConfig || typeof preConfig !== 'object') return {};
	const safe = {};
	for (const key of [
		'_ac5eBaselineAttackAbility',
		'activeDamageRollProfileKey',
		'activeRollProfileKey',
		'adv',
		'baseCritical',
		'baseRoll0Options',
		'baseTargetAcByKey',
		'deferD20KeypressToMidi',
		'dis',
		'forceChatTooltip',
		'frozenD20Baseline',
		'frozenD20BaselineByProfile',
		'frozenDamageBaseline',
		'frozenDamageBaselineByProfile',
		'hasWorkflowOptions',
		'midiOptions',
		'midiOwnsAbilityTooltip',
		'skipDialogAdvantage',
		'skipDialogDisadvantage',
		'skipDialogNormal',
		'wasCritical',
	]) {
		if (preConfig[key] !== undefined) safe[key] = foundry.utils.duplicate(preConfig[key]);
	}
	return safe;
}

function _getSafeDialogReEval(reEval = {}) {
	if (!reEval || typeof reEval !== 'object') return reEval;
	const safe = {};
	for (const key of [
		'canReuseUseBaseline',
		'changed',
		'flagReEvalOn',
		'initialDamages',
		'initialFormulas',
		'initialRolls',
		'optionKeys',
		'requiresFlagReEvaluation',
		'useConfigChangedKeys',
		'useConfigMatches',
	]) {
		if (reEval[key] !== undefined) safe[key] = foundry.utils.duplicate(reEval[key]);
	}
	return safe;
}

export function _getSafeDialogConfig(ac5eConfig) {
	if (ac5eConfig?.hookType === 'damage') {
		const safe = {
			...(ac5eConfig ?? {}),
			options: ac5eConfig?.options && typeof ac5eConfig.options === 'object' ? { ...ac5eConfig.options } : ac5eConfig?.options,
			reEval: ac5eConfig?.reEval && typeof ac5eConfig.reEval === 'object' ? { ...ac5eConfig.reEval } : ac5eConfig?.reEval,
		};
		if (safe?.options && typeof safe.options === 'object') {
			safe.options.damageActivityUuid = safe.options.activity?.uuid ?? safe.options.damageActivityUuid;
			delete safe.options.activity;
			delete safe.options.ammo;
			if (safe.options.ammunition) safe.options.ammunition = _getSafeAmmunition(safe.options.ammunition);
			delete safe.options.originatingUseConfig;
			delete safe.options._ac5eHookChecksCache;
			for (const key of Object.keys(safe.options)) if (key.startsWith('_')) delete safe.options[key];
		}
		delete safe.originatingUseConfig;
		delete safe.useConfig;
		delete safe.useConfigBase;
		delete safe.hookContext;
		delete safe.dialogContext;
		if (safe?.reEval && typeof safe.reEval === 'object') {
			delete safe.reEval.useConfigSnapshot;
			delete safe.reEval.currentOptions;
		}
		return safe;
	}
	return {
		hookType: ac5eConfig?.hookType,
		tokenId: ac5eConfig?.tokenId,
		targetId: ac5eConfig?.targetId,
		roller: ac5eConfig?.roller,
		hasPlayerOwner: ac5eConfig?.hasPlayerOwner,
		ownership: ac5eConfig?.ownership,
		systemRollMode: foundry.utils.duplicate(ac5eConfig?.systemRollMode ?? {}),
		advantageMode: ac5eConfig?.advantageMode ?? null,
		defaultButton: ac5eConfig?.defaultButton ?? null,
		hasTransitAdvantage: !!ac5eConfig?.hasTransitAdvantage,
		hasTransitDisadvantage: !!ac5eConfig?.hasTransitDisadvantage,
		isCritical: !!ac5eConfig?.isCritical,
		isFumble: !!ac5eConfig?.isFumble,
		options: _getSafeDialogOptions(ac5eConfig?.options),
		reEval: _getSafeDialogReEval(ac5eConfig?.reEval),
		subject: _getSafeDialogSide(ac5eConfig?.subject),
		opponent: _getSafeDialogSide(ac5eConfig?.opponent),
		parts: _duplicateDialogEntries(ac5eConfig?.parts),
		modifiers: foundry.utils.duplicate(ac5eConfig?.modifiers ?? {}),
		effectiveModifiers: foundry.utils.duplicate(ac5eConfig?.effectiveModifiers ?? {}),
		damageModifiers: _duplicateDialogEntries(ac5eConfig?.damageModifiers),
		extraDice: _duplicateDialogEntries(ac5eConfig?.extraDice),
		threshold: _duplicateDialogEntries(ac5eConfig?.threshold),
		fumbleThreshold: _duplicateDialogEntries(ac5eConfig?.fumbleThreshold),
		targetADC: _duplicateDialogEntries(ac5eConfig?.targetADC),
		optinBaseTargetADC: _duplicateDialogEntries(ac5eConfig?.optinBaseTargetADC),
		optinBaseTargetADCValue: ac5eConfig?.optinBaseTargetADCValue,
		initialTargetADC: ac5eConfig?.initialTargetADC,
		alteredTargetADC: ac5eConfig?.alteredTargetADC,
		alteredCritThreshold: ac5eConfig?.alteredCritThreshold,
		alteredFumbleThreshold: ac5eConfig?.alteredFumbleThreshold,
		optinSelected: foundry.utils.duplicate(ac5eConfig?.optinSelected ?? {}),
		tooltipObj: foundry.utils.duplicate(ac5eConfig?.tooltipObj ?? {}),
		wavesCover: ac5eConfig?.wavesCover ? foundry.utils.duplicate(ac5eConfig.wavesCover) : undefined,
		preAC5eConfig: _getSafeDialogPreConfig(ac5eConfig?.preAC5eConfig),
		frozenD20Baseline: ac5eConfig?.frozenD20Baseline ? foundry.utils.duplicate(ac5eConfig.frozenD20Baseline) : undefined,
		frozenDamageBaseline: ac5eConfig?.frozenDamageBaseline ? foundry.utils.duplicate(ac5eConfig.frozenDamageBaseline) : undefined,
		preservedInitialData: ac5eConfig?.preservedInitialData ? foundry.utils.duplicate(ac5eConfig.preservedInitialData) : undefined,
		_preservedInitialDataProfileKey: ac5eConfig?._preservedInitialDataProfileKey,
		damageRollCriticalByIndex: _duplicateDialogEntries(ac5eConfig?.damageRollCriticalByIndex),
		optinBaseCritical: ac5eConfig?.optinBaseCritical,
		pendingUses: _duplicateDialogEntries(ac5eConfig?.pendingUses),
		pendingUsesApplied: !!ac5eConfig?.pendingUsesApplied,
	};
}

export function _mergeUseOptions(targetOptions, useOptions) {
	if (!targetOptions || !useOptions) return;
	const allowlist = ['ability', 'activityAbilityResolved', 'attackMode', 'defaultDamageType', 'damageTypes', 'hook', 'mastery', 'riderStatuses', 'scaling', 'skill', 'spellLevel', 'tool', 'targets', 'useEffects'];
	const filtered = {};
	for (const key of allowlist) if (useOptions[key] !== undefined) filtered[key] = useOptions[key];
	if (!Object.keys(filtered).length) return;
	for (const [key, value] of Object.entries(filtered)) {
		if (!Array.isArray(value)) continue;
		const existing = targetOptions[key];
		if (!existing || (Array.isArray(existing) && existing.length === 0 && value.length)) targetOptions[key] = foundry.utils.duplicate(value);
	}
	for (const [key, value] of Object.entries(filtered)) {
		if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
		const existing = targetOptions[key];
		if (!existing || (typeof existing === 'object' && !Array.isArray(existing) && Object.keys(existing).length === 0 && Object.keys(value).length)) targetOptions[key] = foundry.utils.duplicate(value);
	}
	foundry.utils.mergeObject(targetOptions, filtered, { overwrite: false });
}
