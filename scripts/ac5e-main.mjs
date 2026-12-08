import {
	_autoArmor,
	_activeModule,
	_buildFlagRegistry,
	_generateAC5eFlags,
	_getDistance,
	_getItems,
	_getItem,
	_getItemOrActivity,
	_getLightLevel,
	_hasItem,
	_reindexFlagRegistryActor,
	checkDisposition,
	isEffectApplicationFlagDisabled,
} from './ac5e-helpers.mjs';
import { _createEvaluationSandbox, _raceOrType } from './ac5e-runtimeLogic.mjs';
import { _renderHijack, _renderSettings, _rollFunctions } from './ac5e-hooks.mjs';
import { _migrate } from './ac5e-migrations.mjs';
import { _gmCombatCadenceUpdate, _gmContextKeywordsUpdate, _gmDocumentUpdates, _gmEffectDeletions, _gmStatusEffectOverridesUpdate, _gmStatusToggles, _gmUsageRulesUpdate } from './ac5e-queries.mjs';
import { _initStatusEffectsTables, _syncCombatCadenceFlags, loadPersistentStatusEffectOverrides, onStatusEffectOverridesRegistrySettingUpdate } from './ac5e-setpieces.mjs';
import { autoRanged, canSee, checkNearby, checkRanged, overtimeHazards } from './ac5e-systemRules.mjs';
import { registerEffectValueEditorHooks } from './apps/ac5e-effect-value-sheet-hooks.mjs';
import {
	configureAc5eApiRuntime,
	createAc5eGlobalSpace,
	loadPersistentContextKeywords,
	loadPersistentUsageRules,
	onContextKeywordsRegistrySettingUpdate,
	onUsageRulesRegistrySettingUpdate,
} from './ac5e-api.mjs';
import { registerAc5eActiveEffectChangeType } from './ac5e-active-effect-change-type.mjs';
import { captureAllowEffectApplicationD20Result } from './ac5e-allow-effect-application.mjs';
import { prepareDiceSoNiceDamageRoll } from './integrations/ac5e-dice-so-nice.mjs';
import Constants from './ac5e-constants.mjs';
import Settings from './ac5e-settings.mjs';

export let scopeUser, lazySandbox, ac5eQueue, statusEffectsTables;
export { createTroubleshooterSnapshot, exportTroubleshooterSnapshot, importTroubleshooterSnapshot, lintAc5eFlags } from './ac5e-api.mjs';

let daeFlags;
const AC5E_LOCAL_BUILD_ID = 'v14.360.15042026';

registerAc5eActiveEffectChangeType();

Hooks.once('init', ac5eRegisterOnInit);
Hooks.once('i18nInit', ac5ei18nInit);
Hooks.once('ready', ac5eReady);

function ac5eRegisterOnInit() {
	registerAc5eActiveEffectChangeType();
	registerQueries();
	registerKeybindings();
	daeFlags = _generateAC5eFlags().filter(key => !isEffectApplicationFlagDisabled(key));
	Hooks.on('dae.setFieldData', (fieldData) => {
		if (game.settings.get(Constants.MODULE_ID, Settings.FLAG_SELECTION) === 'legacy') fieldData.AC5E = daeFlags;
	});
	scopeUser = 'user';
	return new Settings().registerSettings();
}

function registerKeybindings() {
	game.keybindings.register(Constants.MODULE_ID, 'allowEffectApplicationBypassModifier', {
		name: 'AC5E.Keybinding.AllowEffectApplicationBypassModifier.Name',
		hint: 'AC5E.Keybinding.AllowEffectApplicationBypassModifier.Hint',
		editable: [{ key: 'ShiftLeft' }],
		restricted: true,
	});
}

function ac5ei18nInit() {
	const settings = new Settings();
	if (settings.displayOnly5eStatuses) {
		const basic = Object.values(CONFIG.DND5E.conditionTypes)
			.filter((e) => !e.pseudo)
			.map((e) => e.name.toLowerCase())
			.concat(['burning', 'suffocation', 'concentrating']);
		Object.values(CONFIG.statusEffects).forEach((effect) => {
			if (!basic.includes(effect.id)) effect.hud = false;
		});
	}
}

function ac5eReady() {
	registerAc5eActiveEffectChangeType();
	ac5eQueue = new foundry.utils.Semaphore();
	const settings = new Settings();
	const moduleVersion = game.modules?.get(Constants.MODULE_ID)?.version ?? 'unknown';
	const systemVersion = game.system?.version ?? 'unknown';
	const foundryVersion = game.version ?? game.release?.version ?? 'unknown';
	const devModeEnabled = settings.devModeEnabled;
	const readyStamp = Date.now();
	const readyStateId = `${AC5E_LOCAL_BUILD_ID}:${readyStamp}`;
	console.warn(`AC5E LOADED | v${moduleVersion} | dnd5e ${systemVersion} | foundry ${foundryVersion}`);
	if (devModeEnabled) {
		console.warn('AC5E READY DEV STATE', {
			buildId: AC5E_LOCAL_BUILD_ID,
			readyStateId,
			moduleVersion,
			systemVersion,
			foundryVersion,
			userId: game.user?.id ?? null,
			isGM: Boolean(game.user?.isGM),
			isActiveGM: Boolean(game.user?.isActiveGM),
		});
	}
	if (_activeModule('midi-qol')) Hooks.once('midi-qol.midiReady', ac5eSetup);
	else ac5eSetup();
	if (_activeModule('dae') && game.settings.get(Constants.MODULE_ID, Settings.FLAG_SELECTION) === 'legacy') DAE.addAutoFields(daeFlags);
	_migrate();
}

function ac5eSetup() {
	const settings = new Settings();
	initializeSandbox();
	configureAc5eApiRuntime({
		getLazySandbox: () => lazySandbox,
		getStatusEffectsTables: () => statusEffectsTables,
		buildId: AC5E_LOCAL_BUILD_ID,
	});
	loadPersistentContextKeywords();
	loadPersistentUsageRules();
	loadPersistentStatusEffectOverrides();
	statusEffectsTables = _initStatusEffectsTables();
	const hooksRegistered = registerHooks(settings);
	setTimeout(rehydrateVisibleChatTooltips);
	createAc5eGlobalSpace({ hooksRegistered, buildId: AC5E_LOCAL_BUILD_ID });
}

function rehydrateVisibleChatTooltips() {
	_incrementChatDomStat('rehydratePasses');
	for (const element of document.querySelectorAll('.chat-message[data-message-id]')) {
		const message = game.messages.get(element.dataset.messageId);
		const hasAc5eRoll = message?.rolls?.some((roll) => roll?.options?.[Constants.MODULE_ID]) || message?.flags?.[Constants.MODULE_ID];
		if (hasAc5eRoll) {
			_incrementChatDomStat('rehydrateMessages');
			_renderHijack('chat', message, element, 'renderChatMessageHTML');
		}
	}
}

function _incrementChatDomStat(key, amount = 1) {
	const debug = globalThis.ac5e?.debug;
	if (!debug?.chatDomCounters) return;
	debug.chatDomStats ??= {};
	debug.chatDomStats[key] = (debug.chatDomStats[key] ?? 0) + amount;
}

function registerHooks(settings) {
	const hooksRegistered = {};
	// Midi finalizes its save and check configuration in the first pre-roll hook.
	const abilityRollHookSuffix = _activeModule('midi-qol') ? 'V2' : '';
	const actionHooks = [
		{ id: 'dnd5e.preConfigureInitiative', type: 'init' },
		{ id: `dnd5e.preRollAbilityCheck${abilityRollHookSuffix}`, type: 'check' },
		{ id: 'dnd5e.preRollAttack', type: 'attack' },
		{ id: 'dnd5e.preRollDamage', type: 'damage' },
		{ id: 'dnd5e.preRollHitDie', type: 'hitDie' },
		{ id: `dnd5e.preRollSavingThrow${abilityRollHookSuffix}`, type: 'save' },
		{ id: 'dnd5e.preUseActivity', type: 'use' },
		{ id: 'dnd5e.preActivityConsumption', type: 'preActivityConsumption' },
		{ id: 'dnd5e.postUseActivity', type: 'postUse' },
	];
	const buildHooks = [
		{ id: 'dnd5e.buildRollConfig', type: 'buildRoll' },
		{ id: 'dnd5e.postBuildRollConfig', type: 'postBuildRoll' },
		{ id: 'dnd5e.postRollConfiguration', type: 'postRollConfig' },
	];
	const resultHooks = [
		{ id: 'diceSoNiceRollStart', handler: prepareDiceSoNiceDamageRoll },
		{ id: 'dnd5e.rollSavingThrow', handler: (...args) => captureAllowEffectApplicationD20Result(...args, 'save') },
		{ id: 'dnd5e.rollAbilityCheck', handler: (...args) => captureAllowEffectApplicationD20Result(...args, 'check') },
		{ id: 'dnd5e.rollSkill', handler: (...args) => captureAllowEffectApplicationD20Result(...args, 'check') },
		{ id: 'dnd5e.rollToolCheck', handler: (...args) => captureAllowEffectApplicationD20Result(...args, 'check') },
		{ id: 'dnd5e.rollAttack', handler: (...args) => captureAllowEffectApplicationD20Result(...args, 'attack') },
	];
	const foundryHooks = [
		{ id: 'preCreateItem', type: 'preCreateItem' },
		{ id: 'preCreateChatMessage', type: 'preCreateChatMessage' },
		{ id: 'preCreateActiveEffect', type: 'preCreateActiveEffect' },
	];
	const renderHooks = [
		{ id: 'renderChatMessageHTML', type: 'chat' },
		// { id: 'dnd5e.renderChatMessage', type: 'chat' },
		{ id: 'rsreforged.renderChatMessageContent', type: 'chat' },
		{ id: 'rsreforged.renderRoll', type: 'chat' },
		{ id: 'renderD20RollConfigurationDialog', type: 'd20Dialog' },
		{ id: 'renderDamageRollConfigurationDialog', type: 'damageDialog' },
		{ id: 'renderRollConfigurationDialog', type: 'hitDieDialog' },
		{ id: 'renderActivityUsageDialog', type: 'usageDialog' },
		{ id: 'renderDialog5e', type: 'usageDialog' },
	];

	for (const hook of actionHooks.concat(renderHooks).concat(foundryHooks).concat(buildHooks)) {
		const hookId = Hooks.on(hook.id, (...args) => {
			if (renderHooks.some((candidate) => candidate.id === hook.id)) {
				const [render, element] = args;
				if (settings.debug) console.warn(hook.id, { render, element });
				if (hook.type === 'chat')
					return setTimeout(() => {
						_incrementChatDomStat('renderHookPasses');
						_renderHijack(hook.type, render, element, hook.id);
					});
				return _renderHijack(hook.type, ...args, hook.id);
			}
			if (hook.id === 'dnd5e.preUseActivity') {
				const [activity, config, dialog, message] = args;
				if (settings.debug) console.warn(hook.id, { activity, config, dialog, message });
			} else if (hook.id === 'dnd5e.postUseActivity') {
				const [activity, usageConfig, results] = args;
				if (settings.debug) console.warn(hook.id, { activity, usageConfig, results });
			} else if (hook.id === 'dnd5e.preConfigureInitiative') {
				const [actor, rollConfig] = args;
				if (settings.debug) console.warn(hook.id, { actor, rollConfig });
			} else if (hook.id === 'dnd5e.postRollConfiguration') {
				const [rolls, config, dialog, message] = args;
				if (settings.debug) console.warn(hook.id, { rolls, config, dialog, message });
			} else if (hook.id.startsWith('dnd5e.build')) {
				const [app, config, formData, index] = args;
				if (settings.debug) console.warn(hook.id, { app, config, formData, index });
			} else if (hook.id === 'preCreateItem') {
				const [item, updates] = args;
				if (settings.debug) console.warn(hook.id, { item, updates });
			} else if (hook.id === 'preCreateActiveEffect') {
				const [effect, updates, options, userId] = args;
				if (settings.debug) console.warn(hook.id, { effect, updates, options, userId });
			} else {
				const [config, dialog, message] = args;
				if (settings.debug) console.warn(hook.id, { config, dialog, message });
			}
			return _rollFunctions(hook.type, ...args);
		});
		hooksRegistered[hook.id] = hookId;
	}
	for (const hook of resultHooks) {
		hooksRegistered[hook.id] = Hooks.on(hook.id, hook.handler);
	}

	hooksRegistered.renderSettingsConfig = Hooks.on('renderSettingsConfig', _renderSettings);
	hooksRegistered['preUpdateCombat.cadence'] = Hooks.on('preUpdateCombat', _syncCombatCadenceFlags);
	hooksRegistered['updateCombat.hazards'] = Hooks.on('updateCombat', overtimeHazards);
	hooksRegistered['updateSetting.contextKeywords'] = Hooks.on('updateSetting', onContextKeywordsRegistrySettingUpdate);
	hooksRegistered['updateSetting.usageRules'] = Hooks.on('updateSetting', onUsageRulesRegistrySettingUpdate);
	hooksRegistered['updateSetting.statusEffectOverrides'] = Hooks.on('updateSetting', onStatusEffectOverridesRegistrySettingUpdate);
	hooksRegistered.renderActiveEffectConfig = registerEffectValueEditorHooks();
	for (const hookName of ['createActor', 'updateActor', 'deleteActor', 'createItem', 'updateItem', 'deleteItem', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect']) {
		hooksRegistered[hookName] = Hooks.on(hookName, (document, changes) => {
			if (hookName === 'updateActor' && changes) {
				const paths = Object.keys(foundry.utils.flattenObject(changes)).filter((path) => path !== '_id' && path !== '_stats' && !path.startsWith('_stats.'));
				if (paths.length === 1 && paths[0] === 'flags.dnd5e.lastMovedToken') return;
			}
			return _reindexFlagRegistryActor(document);
		});
	}
	_buildFlagRegistry();
	console.warn('Automated Conditions 5e added the following (mainly) dnd5e hooks:', hooksRegistered);
	return hooksRegistered;
}

function initializeSandbox() {
	const { DND5E } = CONFIG;
	const safeConstants = foundry.utils.deepFreeze({
		abilities: Object.fromEntries(Object.keys(DND5E.abilities).map((k) => [k, false])),
		abilityConsumptionTypes: Object.fromEntries(Object.keys(DND5E.abilityConsumptionTypes).map((k) => [k, false])),
		activityActivationTypes: Object.fromEntries(Object.keys(DND5E.activityActivationTypes).map((k) => [k, false])),
		activityConsumptionTypes: Object.fromEntries(Object.keys(DND5E.activityConsumptionTypes).map((k) => [k, false])),
		activityTypes: Object.fromEntries(Object.keys(DND5E.activityTypes).map((k) => [k, false])),
		actorSizes: Object.fromEntries(Object.keys(DND5E.actorSizes).map((k) => [k, false])),
		alignments: Object.fromEntries(Object.keys(DND5E.alignments).map((k) => [k, false])),
		ammoIds: Object.fromEntries(Object.keys(DND5E.ammoIds).map((k) => [k, false])),
		areaTargetTypes: Object.fromEntries(Object.keys(DND5E.areaTargetTypes).map((k) => [k, false])),
		armorIds: Object.fromEntries(Object.keys(DND5E.armorIds).map((k) => [k, false])),
		armorProficiencies: Object.fromEntries(Object.keys(DND5E.armorProficiencies).map((k) => [k, false])),
		armorTypes: Object.fromEntries(Object.keys(DND5E.armorTypes).map((k) => [k, false])),
		attackClassifications: Object.fromEntries(Object.keys(DND5E.attackClassifications).map((k) => [k, false])),
		attackModes: Object.fromEntries(Object.keys(DND5E.attackModes).map((k) => [k, false])),
		attackTypes: Object.fromEntries(Object.keys(DND5E.attackTypes).map((k) => [k, false])),
		conditionTypes: Object.fromEntries(
			Object.keys(DND5E.conditionTypes)
				.concat('bloodied')
				.map((k) => [k, false]),
		),
		creatureTypes: Object.fromEntries(Object.keys(DND5E.creatureTypes).map((k) => [k, false])),
		damageTypes: Object.fromEntries(Object.keys(DND5E.damageTypes).map((k) => [k, false])),
		healingTypes: Object.fromEntries(Object.keys(DND5E.healingTypes).map((k) => [k, false])),
		itemActionTypes: Object.fromEntries(Object.keys(DND5E.itemActionTypes).map((k) => [k, false])),
		itemProperties: Object.fromEntries(Object.keys(DND5E.itemProperties).map((k) => [k, false])),
		skills: Object.fromEntries(Object.keys(DND5E.skills).map((k) => [k, false])),
		toolIds: Object.fromEntries(Object.keys(DND5E.toolIds).map((k) => [k, false])),
		toolProficiencies: Object.fromEntries(Object.keys(DND5E.toolProficiencies).map((k) => [k, false])),
		tools: Object.fromEntries(Object.keys(DND5E.tools).map((k) => [k, false])),
		spellSchools: Object.fromEntries(Object.keys(DND5E.spellSchools).map((k) => [k, false])),
		statusEffects: Object.fromEntries(Object.keys(DND5E.statusEffects).map((k) => [k, false])),
		weaponMasteries: Object.fromEntries(Object.keys(DND5E.weaponMasteries).map((k) => [k, false])),
		weaponIds: Object.fromEntries(Object.keys(DND5E.weaponIds).map((k) => [k, false])),
		weaponTypes: Object.fromEntries(Object.keys(DND5E.weaponTypes).map((k) => [k, false])),
	});
	const flatConstants = Object.assign({}, ...Object.values(safeConstants).filter((v) => typeof v === 'object'));
	foundry.utils.deepFreeze(flatConstants);
	const safeHelpers = Object.freeze({
		checkNearby,
		checkVisibility: canSee,
		checkDistance: _getDistance,
		checkDisposition,
		getLightLevel: _getLightLevel,
		checkCreatureType: _raceOrType,
		getItemOrActivity: _getItemOrActivity,
		getItems: _getItems,
		getItem: _getItem,
		checkArmor: _autoArmor,
		checkRanged,
		hasItem: _hasItem,
	});
	lazySandbox = foundry.utils.deepFreeze({
		CONSTANTS: safeConstants,
		_evalConstants: flatConstants,
		...safeHelpers,
		Math,
		Number,
		String,
		Boolean,
		Array,
		Object,
		JSON,
		Date,
	});
	console.log('AC5E Base sandbox initialized', lazySandbox);
}

function registerQueries() {
	CONFIG.queries[Constants.MODULE_ID] = {};
	CONFIG.queries[Constants.GM_DOCUMENT_UPDATES] = _gmDocumentUpdates;
	CONFIG.queries[Constants.GM_STATUS_TOGGLES] = _gmStatusToggles;
	CONFIG.queries[Constants.GM_EFFECT_DELETIONS] = _gmEffectDeletions;
	CONFIG.queries[Constants.GM_COMBAT_CADENCE_UPDATE] = _gmCombatCadenceUpdate;
	CONFIG.queries[Constants.GM_CONTEXT_KEYWORDS_UPDATE] = _gmContextKeywordsUpdate;
	CONFIG.queries[Constants.GM_USAGE_RULES_UPDATE] = _gmUsageRulesUpdate;
	CONFIG.queries[Constants.GM_STATUS_EFFECT_OVERRIDES_UPDATE] = _gmStatusEffectOverridesUpdate;
}
