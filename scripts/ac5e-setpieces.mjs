import { getActivityBaseType } from './helpers/ac5e-helpers-activity.mjs';
import { hasUnavailableAuraDistance, hasUnavailableDistance, resolveModifierTernaries } from './ac5e-parser.mjs';
import { captureRollTokenDocuments, getTokenDocument, getTokenPlaceable } from './helpers/ac5e-helpers-token.mjs';
import {
	_ac5eSafeEval,
	_activeModule,
	getNativeD20SourceState,
	isD20ModeSuppressed,
	_dispositionCheck,
	_entryMatchesTransientState,
	_filterOptinEntries,
	_getOptinSelectionBooleans,
	_getOptinSelectionScale,
	_getActivityEffectsStatusRiders,
	_getDistance,
	_getEffectOriginToken,
	_getItemOrActivity,
	_hasAppliedEffects,
	_hasStatuses,
	_localize,
	_isOptinSelectionActive,
	_i18nConditions,
	_autoArmor,
	_autoEncumbrance,
	_staticID,
	_sleep,
	_safeFromUuidSync,
	_resolveEffectOriginContext,
	normalizeCadence,
	normalizeLegacyCadenceAssignment,
} from './ac5e-helpers.mjs';
import { consumeSpellSlot, getMaxSpellSlotLevel, getSpellSlotChoices, parseSpellSlotTarget } from './ac5e-spell-slots.mjs';
import { _parseAddToSpec, _stringifyAddToSpec } from './ac5e-addTo.mjs';
import { _ac5eActorRollData, _calcAdvantageMode, _createEvaluationSandbox, _createEvaluationSandboxLogSnapshot, _defineAuraDistances, _raceOrType, getD20ConditionState } from './ac5e-runtimeLogic.mjs';
import { autoRanged, canSee } from './ac5e-systemRules.mjs';
import { _doQueries, _setCombatCadenceFlag, _setStatusEffectOverridesSetting } from './ac5e-queries.mjs';
import { ac5eQueue, statusEffectsTables } from './ac5e-main.mjs';
import Constants from './ac5e-constants.mjs';
import Settings from './ac5e-settings.mjs';

const settings = new Settings();
const statusEffectsOverrideState = {
	list: [],
	seq: 1,
};

function _buildStatusEffectOverridesState() {
	const entries = {};
	for (const entry of statusEffectsOverrideState.list) {
		if (!entry.persistent) continue;
		entries[entry.id] = {
			name: entry.name,
			priority: entry.priority,
			status: entry.status,
			hook: entry.hook,
			type: entry.type,
			when: entry.when === false ? false : undefined,
			condition: entry.condition,
			result: entry.result,
		};
	}
	return { schema: 1, updatedAt: Date.now(), entries };
}

function _persistStatusEffectOverrides() {
	return _setStatusEffectOverridesSetting({ state: _buildStatusEffectOverridesState() });
}

export function loadPersistentStatusEffectOverrides(state = null) {
	const source = state ?? game.settings.get(Constants.MODULE_ID, Settings.STATUS_EFFECT_OVERRIDES_REGISTRY) ?? {};
	const root = source?.entries && typeof source.entries === 'object' ? source.entries : source;
	const savedEntries = new Map();
	for (const [id, override] of Object.entries(root ?? {})) {
		if (!override || typeof override !== 'object') continue;
		savedEntries.set(id, {
			id,
			name: override.name ?? undefined,
			priority: Number.isFinite(override.priority) ? override.priority : 0,
			status: override.status ?? '*',
			hook: override.hook ?? '*',
			type: override.type ?? '*',
			when: override.when === false ? false : undefined,
			condition: typeof override.condition === 'string' ? override.condition.trim() : undefined,
			result: override.result,
			persistent: true,
		});
	}
	statusEffectsOverrideState.list = statusEffectsOverrideState.list.flatMap((entry) => {
		if (!entry.persistent) return [entry];
		const saved = savedEntries.get(entry.id);
		savedEntries.delete(entry.id);
		return saved ? [saved] : [];
	});
	statusEffectsOverrideState.list.push(...savedEntries.values());
	return statusEffectsOverrideState.list.filter((entry) => entry.persistent).length;
}
const CADENCE_FLAG_KEY = 'cadence';

function _preserveStandaloneSignedDiceFormula(expression) {
	if (typeof expression !== 'string') return null;
	const trimmed = expression.trim();
	if (!/^[+-]/.test(trimmed)) return null;
	if (/[()@]/.test(trimmed)) return null;
	const unsigned = trimmed.slice(1).trim();
	if (!unsigned) return null;
	const signedDicePattern = /^(?:(?:\d*)d(?:\d+|%|c)(?:r[<>=]?\d+)?(?:x\d+)?(?:kh\d+|kl\d+|k\d+|dh\d+|dl\d+|d\d+|min\d+|max\d+)?|(?:\d+))(?:\s*\[[^\]]*\])*(?:\s*[*/]\s*\d+(?:\.\d+)?)?$/i;
	return signedDicePattern.test(unsigned) ? `${trimmed[0]}${unsigned}` : null;
}

function _extractCadenceFromValue(value) {
	if (typeof value !== 'string') return null;
	const fragments = value
		.split(/[;|]/)
		.map((part) => part.trim())
		.filter(Boolean);
	for (const fragment of fragments) {
		const normalized = normalizeCadence(fragment);
		if (normalized) return normalized;
		const parsed = normalizeLegacyCadenceAssignment(fragment);
		if (parsed) return parsed;
	}
	return null;
}

function _getCadenceState(combat) {
	const state = foundry.utils.duplicate(combat?.getFlag(Constants.MODULE_ID, CADENCE_FLAG_KEY) ?? {});
	state.schema ??= 1;
	state.last ??= {};
	state.used ??= {};
	state.used.oncePerTurn ??= {};
	state.used.oncePerRound ??= {};
	state.used.oncePerCombat ??= {};
	return state;
}

function _toFiniteNumberOrNull(value) {
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

function _isMissingDocumentError(err) {
	const message = String(err?.message ?? err ?? '').toLowerCase();
	return message.includes('does not exist') || message.includes('not found');
}

function _createDeleteTraceTag(source, uuid) {
	const stamp = Date.now();
	return `ac5e-delete:${source}:${uuid}:${stamp}`;
}

function _logDeleteTrace(stage, payload = {}) {
	if (ac5e.debugQueries || settings.debug) console.warn('AC5E delete trace', { stage, ...payload });
}

function _usesCountDebugEnabled() {
	return !!(settings.debug || ac5e?.debug?.usesCount);
}

function _logUsesCount(stage, payload = {}) {
	if (!_usesCountDebugEnabled()) return;
	console.warn('AC5E usesCount', { stage, ...payload });
	if (stage === 'scale-selection' || stage === 'parsed') {
		try {
			console.warn(`AC5E usesCount.${stage}.json`, JSON.stringify(payload));
		} catch (_error) {
			// ignore logging serialization errors
		}
	}
}

function _getOriginRollData(document, rollDataKey) {
	if (!document) return {};
	const rollData = document.getRollData?.();
	const data = rollData?.[rollDataKey] ?? rollData ?? {};
	return {
		...data,
		id: data.id ?? document.id,
		uuid: data.uuid ?? document.uuid,
		name: data.name ?? document.name,
		type: data.type ?? document.type,
		identifier: data.identifier ?? document.identifier,
		flags: data.flags ?? document.flags,
	};
}

function _getOriginItemRollData(item) {
	const data = _getOriginRollData(item, 'item');
	if (!item) return data;
	data.flags ??= item.flags ?? {};
	data.flags['midi-qol'] ??= item.flags?.['midi-qol'] ?? {};
	data.midiFlags ??= data.flags['midi-qol'];
	data.classIdentifier ??= item.system?.classIdentifier;
	data.hasAttack ??= item.hasAttack;
	data.hasSave ??= item.system?.hasSave;
	data.hasSummoning ??= item.system?.hasSummoning;
	data.hasLimitedUses ??= item.system?.hasLimitedUses;
	data.isHealing ??= item.system?.isHealing;
	data.isEnchantment ??= item.system?.isEnchantment;
	data.transferredEffects ??= item.transferredEffects;
	return data;
}

function _getOriginActivityRollData(activity) {
	const data = _getOriginRollData(activity, 'activity');
	if (!activity) return data;
	data.ability ??= activity.ability;
	data.hasAttack ??= !foundry.utils.isEmpty(activity.attack);
	data.hasDamage ??= !foundry.utils.isEmpty(activity.damage?.parts);
	data.hasHealing ??= !foundry.utils.isEmpty(activity.healing);
	data.hasSave ??= !foundry.utils.isEmpty(activity.save);
	data.hasCheck ??= !foundry.utils.isEmpty(activity.check);
	data.isSpell ??= activity.isSpell;
	data.isAoE ??= activity.target?.template?.type in CONFIG.DND5E.areaTargetTypes;
	data.isScaledScroll ??= activity.isScaledScroll;
	data.requiresSpellSlot ??= activity.requiresSpellSlot;
	data.spellcastingAbility ??= activity.spellcastingAbility;
	data.messageFlags ??= activity.messageFlags;
	return data;
}

function _withEffectOriginEvaluationData(sandbox, effect) {
	const scopedSandbox = Object.defineProperties({}, Object.getOwnPropertyDescriptors(sandbox));
	let originContext;
	const getOriginContext = () => (originContext ??= _resolveEffectOriginContext(effect, { relative: effect?.parent ?? effect?.target }));
	const defineLazy = (key, prepare) => {
		let initialized = false;
		let value;
		Object.defineProperty(scopedSandbox, key, {
			configurable: true,
			enumerable: true,
			get() {
				if (!initialized) {
					value = prepare();
					initialized = true;
				}
				return value;
			},
			set(next) {
				value = next;
				initialized = true;
			},
		});
	};
	defineLazy('_formulaData', () => effect?.getReplacementData?.(sandbox._formulaData ?? {}) ?? sandbox._formulaData ?? {});
	defineLazy('effectOriginActor', () => _ac5eActorRollData(null, null, getOriginContext().originActor));
	defineLazy('originItem', () => {
		const item = getOriginContext().originItem;
		const data = _getOriginItemRollData(item);
		data.properties = _getItemPropertiesSet(item);
		return data;
	});
	defineLazy('originActivity', () => _getOriginActivityRollData(getOriginContext().originActivity));
	defineLazy('originItemType', () => getOriginContext().originItem?.type);
	defineLazy('originItemProperties', () => _getItemPropertiesMap(getOriginContext().originItem));
	return scopedSandbox;
}

function _getItemPropertiesMap(item) {
	const properties = {};
	if (item?.system?.properties instanceof Set) {
		for (const property of item.system.properties) properties[property] = true;
	}
	return properties;
}

function _getItemPropertiesSet(item) {
	return item?.system?.properties instanceof Set ? new Set(item.system.properties) : new Set();
}

function _getEffectOriginItemOrActivity(effect) {
	const originContext = _resolveEffectOriginContext(effect, { relative: effect?.parent ?? effect?.target });
	if (originContext.missingOriginActivity) return null;
	return originContext.originActivity ?? originContext.originItem ?? null;
}

async function _safeDeleteByUuid(uuid, { source = 'local' } = {}) {
	const doc = _safeFromUuidSync(uuid);
	const traceTag = _createDeleteTraceTag(source, uuid);
	if (!doc) {
		_logDeleteTrace('skip-missing-local-doc', { uuid, source, traceTag });
		return null;
	}
	try {
		_logDeleteTrace('dispatch-delete', { uuid, source, traceTag, docUuid: doc.uuid });
		const result = await doc.delete({ strict: false, ac5eDeleteTraceTag: traceTag, ac5eDeleteSource: source });
		_logDeleteTrace('delete-ok', { uuid, source, traceTag });
		return result;
	} catch (err) {
		if (_isMissingDocumentError(err)) {
			_logDeleteTrace('delete-noop-missing', { uuid, source, traceTag, message: err?.message });
			return null;
		}
		_logDeleteTrace('delete-error', { uuid, source, traceTag, message: err?.message, err });
		throw err;
	}
}

async function _waitForCadenceUpdate(combat, updatedAt, { timeoutMs = 1500, intervalMs = 75 } = {}) {
	if (!combat?.uuid) return false;
	const targetUpdatedAt = _toFiniteNumberOrNull(updatedAt);
	if (targetUpdatedAt === null) return false;
	const started = Date.now();
	while (Date.now() - started <= timeoutMs) {
		const currentUpdatedAt = _toFiniteNumberOrNull(combat.getFlag(Constants.MODULE_ID, CADENCE_FLAG_KEY)?.updatedAt);
		if (currentUpdatedAt !== null && currentUpdatedAt >= targetUpdatedAt) return true;
		await _sleep(intervalMs);
	}
	return false;
}

function _getCadenceBucketEntry(bucket, id) {
	if (!bucket || !id) return null;
	return bucket[id] ?? foundry.utils.getProperty(bucket, id) ?? null;
}

function _isOncePerRoundBlocked(entry, combat) {
	if (!entry || !combat) return false;
	const usedRound = _toFiniteNumberOrNull(entry.usedRound ?? entry.round);
	const usedAtTurn = _toFiniteNumberOrNull(entry.usedTurn);
	const currentRound = _toFiniteNumberOrNull(combat.round);
	const currentTurn = _toFiniteNumberOrNull(combat.turn);
	if (usedRound === null || currentRound === null) return !!entry;
	let unlockTurn = _toFiniteNumberOrNull(entry.turn);
	const unlockCombatantId = entry?.combatantId ?? null;
	if (unlockCombatantId) {
		const turns = Array.isArray(combat.turns) ? combat.turns : [];
		const combatantTurn = turns.findIndex((candidate) => candidate?.id === unlockCombatantId);
		if (combatantTurn >= 0) unlockTurn = combatantTurn;
	}
	const anchorTurn = unlockTurn;
	if (anchorTurn === null || currentTurn === null) return false;
	// oncePerRound refreshes on the owner's next turn:
	// - used before owner's turn => same round at owner's turn
	// - used on/after owner's turn => next round at owner's turn
	let unlockRound = usedRound + 1;
	if (usedAtTurn !== null && usedAtTurn < anchorTurn) unlockRound = usedRound;
	if (currentRound < unlockRound) return true;
	if (currentRound > unlockRound) return false;
	return currentTurn < anchorTurn;
}

function _resolveCadenceAnchor(combat, evalData = {}) {
	const fallbackTurn = _toFiniteNumberOrNull(combat?.turn);
	const fallbackCombatantId = combat?.combatant?.id ?? null;
	if (!combat) return { turn: fallbackTurn, combatantId: fallbackCombatantId };
	const turns = Array.isArray(combat.turns) ? combat.turns : [];
	const resolveBy = (predicate) => {
		const index = turns.findIndex(predicate);
		if (index < 0) return null;
		return { turn: index, combatantId: turns[index]?.id ?? null };
	};
	const tokenId = evalData?.tokenId ?? evalData?.rollingActor?.token?.id ?? null;
	const tokenSceneId = getTokenDocument(evalData?.tokenUuid ?? evalData?.rollingActor?.token)?.parent?.id;
	if (tokenId) {
		const byToken = resolveBy((combatant) => (combatant?.tokenId ?? combatant?.token?.id) === tokenId
			&& (!tokenSceneId || !combatant?.sceneId || combatant.sceneId === tokenSceneId));
		if (byToken) return byToken;
	}
	const actorUuid = evalData?.actorUuid ?? evalData?.rollingActor?.uuid;
	if (actorUuid) {
		const byActor = resolveBy((combatant) => combatant?.actor?.uuid === actorUuid);
		if (byActor) return byActor;
	}
	const actorId = evalData?.actorId ?? evalData?.rollingActor?.id ?? null;
	if (!actorUuid && actorId) {
		const byActor = resolveBy((combatant) => (combatant?.actor?.id ?? combatant?.actorId) === actorId);
		if (byActor) return byActor;
	}
	const explicitTurn = _toFiniteNumberOrNull(evalData?.rollingActor?.combatTurn);
	if (explicitTurn !== null) return { turn: explicitTurn, combatantId: turns[explicitTurn]?.id ?? null };
	return { turn: fallbackTurn, combatantId: fallbackCombatantId };
}

function _resolveNextCombatCadenceStep(combat, update = {}) {
	const currentRound = _toFiniteNumberOrNull(combat?.round);
	const currentTurn = _toFiniteNumberOrNull(combat?.turn);
	const hasRoundUpdate = Object.hasOwn(update ?? {}, 'round');
	const hasTurnUpdate = Object.hasOwn(update ?? {}, 'turn');
	const nextRound = hasRoundUpdate ? _toFiniteNumberOrNull(update.round) : currentRound;
	const nextTurn = hasTurnUpdate ? _toFiniteNumberOrNull(update.turn) : currentTurn;
	const turns = Array.isArray(combat?.turns) ? combat.turns : [];
	const nextCombatantId =
		nextTurn !== null && nextTurn >= 0 && nextTurn < turns.length ? (turns[nextTurn]?.id ?? null)
		: combat?.combatant?.id ?? null;
	return { nextRound, nextTurn, nextCombatantId, hasRoundUpdate, hasTurnUpdate };
}

function _getCadenceUseKey(cadence, id, targetActorUuid) {
	const cadenceKey = cadence ? cadence.replace(/PerTarget$/, '') : cadence;
	if (cadence === cadenceKey) return { cadenceKey, id };
	if (!targetActorUuid) return null;
	return { cadenceKey, id: `${id}:target:${targetActorUuid}` };
}

function _isCadenceUseBlocked({ combat, cadence, id, cadenceKey, cadenceId, pendingUses = [] }) {
	if (!cadenceKey || !id) return false;
	if (!combat?.active) return cadenceKey === 'oncePerCombat';
	const pendingBlocked = pendingUses.some((entry) =>
		entry.cadenceCombatUuid === combat.uuid && (entry.cadenceId ?? entry.id) === cadenceId && normalizeCadence(entry.cadence) === cadence,
	);
	if (pendingBlocked) {
		if (ac5e?.debug?.auraCadenceOptins && String(id).includes(':aura:')) {
			console.warn('AC5E aura cadence blocked by pending use', {
				id,
				cadence: cadenceKey,
				pendingUses: pendingUses
					.filter((entry) => String(entry?.id ?? '').includes(':aura:'))
					.map((entry) => ({ id: entry?.id, cadence: entry?.cadence, modeFamily: entry?.modeFamily, optin: entry?.optin })),
			});
		}
		return true;
	}
	const state = _getCadenceState(combat);
	const bucket = state?.used?.[cadenceKey];
	if (!bucket || typeof bucket !== 'object') return false;
	const entry = _getCadenceBucketEntry(bucket, cadenceId);
	if (!entry) return false;
	if (cadenceKey === 'oncePerTurn' && Object.hasOwn(entry, 'usedCombatantId')) {
		return entry.usedRound === combat.round && entry.usedTurn === combat.turn && entry.usedCombatantId === (combat.combatant?.id ?? null);
	}
	if (ac5e?.debug?.auraCadenceOptins && String(id).includes(':aura:')) {
		console.warn('AC5E aura cadence blocked by recorded state', {
			id,
			cadence: cadenceKey,
			entry,
		});
	}
	if (cadenceKey === 'oncePerRound') return _isOncePerRoundBlocked(entry, combat);
	return true;
}

async function _recordCadencePendingUses(pendingUses = []) {
	const byCombat = new Map();
	for (const pending of pendingUses) {
		const cadence = normalizeCadence(pending?.cadence)?.replace(/PerTarget$/, '');
		const combatUuid = pending?.cadenceCombatUuid;
		if (!cadence || !combatUuid || !pending.id) continue;
		const combat = _safeFromUuidSync(combatUuid);
		if (!combat?.active) continue;
		const { round, turn } = combat;
		const combatantId = combat.combatant?.id ?? null;
		const entry = {
			id: pending.cadenceId ?? pending.id,
			name: pending.name ?? pending.id,
			round,
			usedRound: round,
			usedTurn: turn,
			usedCombatantId: combatantId,
			turn: pending.cadenceTurn ?? turn,
			combatantId: pending.cadenceCombatantId ?? combatantId,
			timestamp: Date.now(),
		};
		if (!byCombat.has(combatUuid)) byCombat.set(combatUuid, []);
		byCombat.get(combatUuid).push({ cadence, entry });
	}
	await Promise.all([...byCombat].map(([combatUuid, uses]) => _setCombatCadenceFlag({ combatUuid, uses })));
}

export async function _syncCombatCadenceFlags(combat, _update, _options) {
	if (!combat) return true;
	if (!game.user?.isActiveGM) return true;
	if (_options?.ac5eCadenceSync) return true;
	const { nextRound, nextTurn, nextCombatantId, hasRoundUpdate, hasTurnUpdate } = _resolveNextCombatCadenceStep(combat, _update);
	if (!hasRoundUpdate && !hasTurnUpdate) return true;
	const previousRound = _toFiniteNumberOrNull(combat.round);
	const previousTurn = _toFiniteNumberOrNull(combat.turn);
	const previousCombatantId = combat.combatant?.id ?? null;
	const roundChanged = nextRound !== previousRound;
	const turnChanged = nextTurn !== previousTurn;
	const combatantChanged = nextCombatantId !== previousCombatantId;
	if (!roundChanged && !turnChanged && !combatantChanged) return true;
	const flagPath = `flags.${Constants.MODULE_ID}.${CADENCE_FLAG_KEY}`;
	foundry.utils.setProperty(_update, `${flagPath}.used.oncePerTurn`, foundry.data.operators.ForcedReplacement.create({}));
	foundry.utils.setProperty(_update, `${flagPath}.last`, { round: nextRound, turn: nextTurn, combatantId: nextCombatantId });
	return true;
}

function _resolveCadenceCombat({ combat, combatUuid } = {}) {
	const target = combatUuid ?? combat ?? game.combat;
	const resolved = typeof target === 'string' ? _safeFromUuidSync(target) : target;
	return resolved?.documentName === 'Combat' ? resolved : null;
}

export async function resetCadenceFlags(options) {
	const targetCombat = _resolveCadenceCombat(options);
	if (!targetCombat) return false;
	const updatedAt = await _setCombatCadenceFlag({ combatUuid: targetCombat.uuid, reset: true });
	return typeof updatedAt === 'number' && await _waitForCadenceUpdate(targetCombat, updatedAt);
}

export function inspectCadenceFlags(options) {
	const targetCombat = _resolveCadenceCombat(options);
	if (!targetCombat) return null;
	const cadence = foundry.utils.duplicate(targetCombat.getFlag(Constants.MODULE_ID, CADENCE_FLAG_KEY) ?? {});
	return {
		combatUuid: targetCombat.uuid,
		round: _toFiniteNumberOrNull(targetCombat.round),
		turn: _toFiniteNumberOrNull(targetCombat.turn),
		combatantId: targetCombat.combatant?.id ?? null,
		cadence,
	};
}

export function _initStatusEffectsTables() {
	return buildStatusEffectsTables();
}

export function registerStatusEffectOverride(override = {}, { persist = true } = {}) {
	// Example:
	// const id = ac5e.statusEffectsOverrides.register({
	//   name: "Minotaur ignores prone melee disadvantage",
	//   status: "prone",
	//   hook: "attack",
	//   type: "subject",
	//   priority: 10,
	//   when: ({ context }) => context.subject?.name === "Minotaur",
	//   apply: ({ result }) => (result === "disadvantage" ? "" : result),
	// });
	// ac5e.statusEffectsOverrides.remove(id);
	const requestedPersistent = Boolean(override.persistent);
	const hasRuntimeCallbacks = typeof override.when === 'function' || typeof override.apply === 'function';
	if (requestedPersistent && hasRuntimeCallbacks) console.warn('AC5E status effect override callbacks cannot be persisted; registering runtime only.');
	let id = override.id;
	if (id == null) {
		do id = `ac5e-status-override-${statusEffectsOverrideState.seq++}`;
		while (statusEffectsOverrideState.list.some((candidate) => candidate.id === id));
	}
	const entry = {
		id,
		name: override.name ?? undefined,
		priority: Number.isFinite(override.priority) ? override.priority : 0,
		status: override.status ?? '*',
		hook: override.hook ?? '*',
		type: override.type ?? '*',
		when: override.when,
		apply: override.apply,
		condition: typeof override.condition === 'string' ? override.condition.trim() : undefined,
		result: override.result,
		persistent: requestedPersistent && !hasRuntimeCallbacks,
	};
	const existing = statusEffectsOverrideState.list.findIndex((candidate) => candidate.id === entry.id);
	const replacedPersistent = existing >= 0 && statusEffectsOverrideState.list[existing].persistent;
	if (existing >= 0) statusEffectsOverrideState.list.splice(existing, 1);
	statusEffectsOverrideState.list.push(entry);
	if (persist && (entry.persistent || replacedPersistent)) _persistStatusEffectOverrides();
	return entry.id;
}

export async function _importStatusEffectOverrideDefinitions(definitions) {
	const previous = statusEffectsOverrideState.list.slice();
	const ids = new Set(definitions.map((entry) => entry.id));
	const needsSave = definitions.some((entry) => entry.persistent) || previous.some((entry) => ids.has(entry.id) && entry.persistent);
	try {
		for (const definition of definitions) registerStatusEffectOverride(definition, { persist: false });
		if (needsSave && !(await _persistStatusEffectOverrides())) throw new Error(game.i18n.localize('AC5E.RegistryImport.SaveFailed'));
	} catch (error) {
		statusEffectsOverrideState.list = previous;
		throw error;
	}
}

export function removeStatusEffectOverride(id) {
	const index = statusEffectsOverrideState.list.findIndex((entry) => entry.id === id);
	const persistent = index >= 0 && statusEffectsOverrideState.list[index].persistent;
	if (index >= 0) statusEffectsOverrideState.list.splice(index, 1);
	if (persistent) _persistStatusEffectOverrides();
	return index >= 0;
}

export function clearStatusEffectOverrides() {
	const hadPersistent = statusEffectsOverrideState.list.some((entry) => entry.persistent);
	statusEffectsOverrideState.list.length = 0;
	if (hadPersistent) _persistStatusEffectOverrides();
}

export function listStatusEffectOverrides() {
	return statusEffectsOverrideState.list.slice();
}

export function onStatusEffectOverridesRegistrySettingUpdate(setting) {
	if (setting?.key !== `${Constants.MODULE_ID}.${Settings.STATUS_EFFECT_OVERRIDES_REGISTRY}`) return;
	loadPersistentStatusEffectOverrides(setting?.value ?? setting?._source?.value ?? null);
}

export function _ac5eChecks({ ac5eConfig, subjectToken, opponentToken, updatesOnly = false }) {
	captureRollTokenDocuments(ac5eConfig.options, _safeFromUuidSync(ac5eConfig.options.sourceActorUuid), { subjectToken, opponentToken });
	subjectToken = getTokenPlaceable(getTokenDocument(ac5eConfig.options.sourceTokenUuid) ?? subjectToken);
	opponentToken = ac5eConfig.options._ac5eSourceOnly ? null : getTokenPlaceable(getTokenDocument(ac5eConfig.options.targetTokenUuid) ?? opponentToken);
	const timingStart = performance.now();
	//ac5eConfig.options {ability, activity, distance, hook, skill, tool, isConcentration, isDeathSave, isInitiative}
	const checksCache = ac5eConfig.options._ac5eHookChecksCache ?? (ac5eConfig.options._ac5eHookChecksCache = {});
	const cacheKey = updatesOnly ? null : getChecksCacheKey({ ac5eConfig, subjectToken, opponentToken });
	const canReuseChecks = !updatesOnly && ac5eConfig?.reEval?.requiresFlagReEvaluation === false;
	if (canReuseChecks && cacheKey && checksCache[cacheKey]) {
		recordChecksReuseStat('hit');
		applyChecksSnapshot(ac5eConfig, checksCache[cacheKey]);
		if (ac5e?.debug?.getConfigLayers || ac5e?.debug?.checksReuse) {
			console.warn('AC5E checks: reusing cached evaluation', {
				cacheKey,
				hookType: ac5eConfig?.hookType,
				subjectTokenId: subjectToken?.id,
				opponentTokenId: opponentToken?.id,
				stats: ac5e?._checksReuseStats,
			});
		}
		return ac5eConfig;
	}
	if (canReuseChecks) recordChecksReuseStat('miss');
	else recordChecksReuseStat('skip');
	if (ac5e?.debug?.checksReuse) {
		console.warn('AC5E checks: evaluating fresh', {
			cacheKey,
			hookType: ac5eConfig?.hookType,
			subjectTokenId: subjectToken?.id,
			opponentTokenId: opponentToken?.id,
			canReuseChecks,
			stats: ac5e?._checksReuseStats,
		});
	}
	if (!foundry.utils.isEmpty(ac5eConfig.subject.forcedAdvantage)) {
		ac5eConfig.subject.advantage = ac5eConfig.subject.forcedAdvantage;
		ac5eConfig.subject.disadvantage = [];
		ac5eConfig.subject.advantageNames = new Set();
		ac5eConfig.subject.disadvantageNames = new Set();
		return ac5eConfig;
	} else if (!foundry.utils.isEmpty(ac5eConfig.subject.forcedDisadvantage)) {
		ac5eConfig.subject.advantage = [];
		ac5eConfig.subject.disadvantage = ac5eConfig.subject.forcedDisadvantage;
		ac5eConfig.subject.advantageNames = new Set();
		ac5eConfig.subject.disadvantageNames = new Set();
		return ac5eConfig;
	}
	const { options } = ac5eConfig;
	const actorTokens = {
		subject: subjectToken?.actor ?? _safeFromUuidSync(options.sourceActorUuid),
		opponent: opponentToken?.actor ?? _safeFromUuidSync(options.targetActorUuid),
	};
	const setupCompletedAt = performance.now();
	let statusSandboxCompletedAt = setupCompletedAt;
	let statusEvaluationData;

	if (settings.automateStatuses) {
		const tables = statusEffectsTables;
		statusEvaluationData = _createEvaluationSandbox({ subjectToken, opponentToken, sourceActor: actorTokens.subject, targetActor: actorTokens.opponent, options });
		statusEvaluationData.ac5eConfig = ac5eConfig;
		statusSandboxCompletedAt = performance.now();
		if (!tables) {
			console.warn('AC5E status effects tables unavailable during check evaluation; skipping status automation for this roll.');
		}
		for (const [type, actor] of Object.entries(actorTokens)) {
			if (!tables) break;
			if (foundry.utils.isEmpty(actor)) continue;
			const isSubjectExhausted = settings.autoExhaustion && type === 'subject' && actor?.statuses.has('exhaustion');
			const exhaustionLvl = isSubjectExhausted && actor.system?.attributes.exhaustion >= 3 ? 3 : 1;
			const context = buildStatusEffectsContext({ ac5eConfig, subjectToken, opponentToken, exhaustionLvl, type, evaluationData: statusEvaluationData });
			let actorStatuses = Array.from(actor.statuses ?? []);
			const raging = actor.appliedEffects.some((effect) => {
				return ['rage', 'raging'].includes(effect.parent?.identifier) || [_localize('AC5E.Rage'), _localize('AC5E.Raging')].includes(effect.name);
			});
			if (raging) actorStatuses.push('raging');
			if (actor.appliedEffects.some((effect) => effect?.name.includes(_localize('AC5E.Statuses.UnderwaterCombat')))) actorStatuses.push('underwaterCombat');
			if (options.hook === 'attack') actorStatuses = filterAttackStatusesForMidiVisibility(actorStatuses);

			for (const status of actorStatuses) {
				const suppressedStatus = getSuppressedStatusData({ actor, statusId: status, type, subjectToken, opponentToken, evaluationData: statusEvaluationData });
				if (suppressedStatus.suppressed) {
					ac5eConfig[type].suppressedStatuses ??= [];
					ac5eConfig[type].suppressedStatuses.push(...suppressedStatus.labels);
					continue;
				}
				const statusOutcome = getStatusEffectResult({
					status,
					statusEntry: tables?.[status],
					hook: options.hook,
					type,
					context,
					evaluationData: statusEvaluationData,
					exhaustionLvl,
					isSubjectExhausted,
				});
				const test = statusOutcome?.result ?? '';
				if (statusOutcome?.suppressed) {
					ac5eConfig[type].suppressedStatuses ??= [];
					ac5eConfig[type].suppressedStatuses.push(withStatusOverrideLabel(tables?.[status]?.name, statusOutcome.overrideName));
				}

				if (!test) continue;
				if (settings.debug) console.log(type, test);
				const effectName = withStatusOverrideLabel(tables?.[status]?.name, statusOutcome?.overrideName);
				if (effectName) {
					if (status === 'dodging' && options.hook === 'attack' && type === 'opponent' && test === 'disadvantage' && context.subjectToken && context.opponentToken) {
						const attackerIsHiding = settings.additionalAutomations.has('hiding') && context.subject?.statuses.has('hiding');
						if (!attackerIsHiding) {
							if (canSee(context.opponentToken, context.subjectToken)) ac5eConfig.opponent.disadvantage.push(effectName);
							continue;
						}
						const id = `ac5e:visibility:${context.subjectToken.id}:${context.opponentToken.id}:attacker-hidden-from-dodger`;
						const preselected = !canSee(context.opponentToken, context.subjectToken, 'hiding');
						ac5eConfig.opponent.disadvantage.push({
							id, name: effectName, label: _localize('AC5E.AttackerHiddenFromDodger'), tooltipLabel: effectName,
							hook: 'attack', mode: 'disadvantage', actorType: 'opponent', target: 'opponent',
							optin: true, invertOptin: true, preselected, forceOptin: false, evaluation: true,
							sourceActorId: actor.id,
							changeKey: 'ac5e.synthetic.dodging.attack',
							fastForwardCategory: 'dodge',
						});
						addDefaultOptinSelection(ac5eConfig, id, preselected);
						continue;
					}
					if (status === 'charmed' && options.hook === 'use' && type === 'subject' && test === 'fail') {
						const id = `ac5e:charmed:${actorTokens.subject.uuid}:${actorTokens.opponent.uuid}:use`;
						const preselected = !!(context.hasAttack || context.hasDamage);
						ac5eConfig.subject.fail.push({
							id, name: effectName, label: _localize('AC5E.TargetIsYourCharmer'), tooltipLabel: effectName,
							hook: 'use', mode: 'fail', actorType: 'subject', target: 'subject',
							optin: true, preselected, forceOptin: false, evaluation: true,
							sourceActorId: actorTokens.subject.id, sourceActorName: actorTokens.subject.name,
							changeKey: 'ac5e.synthetic.charmed.use',
						});
						addDefaultOptinSelection(ac5eConfig, id, preselected);
						continue;
					}
					if (status === 'charmed' && options.hook === 'check' && type === 'opponent' && test === 'advantage') {
						const id = `ac5e:charmed:${actorTokens.subject.uuid}:${actorTokens.opponent.uuid}:check`;
						ac5eConfig.opponent.advantage.push({
							id, name: effectName, label: _localize('AC5E.TargetCharmedByYou'), tooltipLabel: effectName, hook: 'check', mode: 'advantage',
							description: _localize('AC5E.TargetCharmedByYouDescription'),
							actorType: 'opponent', target: 'opponent', optin: true, preselected: true,
							forceOptin: false, evaluation: true,
							sourceActorId: actorTokens.opponent.id, sourceActorName: actorTokens.opponent.name,
							changeKey: 'ac5e.synthetic.charmed.check',
						});
						addDefaultOptinSelection(ac5eConfig, id, true);
						continue;
					}
					if (test.includes('advantageNames')) ac5eConfig[type][test].add(effectName);
					else ac5eConfig[type][test].push(effectName);
				}
			}
		}
	}
	const statusesCompletedAt = performance.now();

	ac5eConfig = ac5eFlags({ ac5eConfig, subjectToken, opponentToken, evaluationData: statusEvaluationData, updatesOnly });
	const flagsCompletedAt = performance.now();
	if (settings.automateStatuses) addSyntheticVisibilityAttackOptins(ac5eConfig, subjectToken, opponentToken);
	const visibilityCompletedAt = performance.now();
	if (cacheKey) checksCache[cacheKey] = createChecksSnapshot(ac5eConfig);
	const completedAt = performance.now();
	if (ac5e?.debug?.timings && opponentToken && completedAt - timingStart >= 25) {
		console.warn(JSON.stringify({
			trace: 'AC5E checks timing',
			hook: options.hook,
			total: Math.round(completedAt - timingStart),
			setup: Math.round(setupCompletedAt - timingStart),
			statuses: Math.round(statusesCompletedAt - setupCompletedAt),
			statusSandbox: Math.round(statusSandboxCompletedAt - setupCompletedAt),
			statusRules: Math.round(statusesCompletedAt - statusSandboxCompletedAt),
			flags: Math.round(flagsCompletedAt - statusesCompletedAt),
			visibility: Math.round(visibilityCompletedAt - flagsCompletedAt),
			snapshot: Math.round(completedAt - visibilityCompletedAt),
			subjectEffects: subjectToken?.actor?.appliedEffects?.length ?? 0,
			opponentEffects: opponentToken?.actor?.appliedEffects?.length ?? 0,
		}));
	}
	if (settings.debug) console.log('AC5E._ac5eChecks:', { ac5eConfig });
	return ac5eConfig;
}

function recordChecksReuseStat(type) {
	if (!ac5e) return;
	ac5e._checksReuseStats ??= { hits: 0, misses: 0, skips: 0, last: null };
	if (type === 'hit') ac5e._checksReuseStats.hits++;
	if (type === 'miss') ac5e._checksReuseStats.misses++;
	if (type === 'skip') ac5e._checksReuseStats.skips++;
	ac5e._checksReuseStats.last = type;
}

function getChecksCacheKey({ ac5eConfig, subjectToken, opponentToken }) {
	const hookType = ac5eConfig?.hookType ?? ac5eConfig?.options?.hook;
	if (!hookType) return null;
	const subjectTokenId = ac5eConfig.options.sourceTokenUuid ?? subjectToken?.id ?? ac5eConfig?.tokenId ?? 'none';
	const opponentTokenId = ac5eConfig.options.targetTokenUuid ?? opponentToken?.id ?? ac5eConfig?.targetId ?? 'none';
	const subjectSignature = getActorContextSignature(subjectToken, ac5eConfig.options.sourceActorUuid);
	const opponentSignature = getActorContextSignature(opponentToken, ac5eConfig.options.targetActorUuid);
	const targetsSignature = getTargetsSignature(ac5eConfig?.options?.targets);
	const distance = `${ac5eConfig?.options?.distanceMeasurement?.status ?? 'unknown'}:${ac5eConfig?.options?.distance ?? 'none'}`;
	const rollProfileSignature = getRollProfileSignature(ac5eConfig?.options ?? {});
	const optinSignature = JSON.stringify(Object.entries(ac5eConfig?.optinSelected ?? {}).sort(([left], [right]) => left.localeCompare(right)));
	return `${hookType}:${subjectTokenId}:${opponentTokenId}:${distance}:${targetsSignature}:${subjectSignature}:${opponentSignature}:${rollProfileSignature}:${optinSignature}`;
}

function getActorContextSignature(token, actorUuid) {
	const actor = token?.actor ?? _safeFromUuidSync(actorUuid);
	if (!actor) return 'none';
	const statuses = Array.from(actor.statuses ?? [])
		.sort()
		.join('|');
	const hpValue = actor.system?.attributes?.hp?.value ?? 'na';
	const hpTemp = actor.system?.attributes?.hp?.temp ?? 'na';
	const hpTempMax = actor.system?.attributes?.hp?.tempmax ?? 'na';
	const effects = (actor.appliedEffects ?? [])
		.map(
			(effect) =>
				`${effect?.uuid ?? effect?.id ?? 'effect'}:${Array.from(effect?.statuses ?? [])
					.sort()
					.join(',')}`,
		)
		.sort()
		.join('|');
	return `${actor.uuid ?? actor.id}:${statuses}:${hpValue}:${hpTemp}:${hpTempMax}:${effects}`;
}

function getTargetsSignature(targets) {
	if (!Array.isArray(targets) || !targets.length) return 'none';
	return targets
		.map((target) => target?.tokenUuid ?? target?.uuid ?? target?.id ?? target?.name ?? 'target')
		.sort()
		.join('|');
}

function getRollProfileSignature(options = {}) {
	const profile = {
		ability: options.ability,
		skill: options.skill,
		tool: options.tool,
		attackMode: options.attackMode,
		d20Mode: getD20ConditionState(options),
		isCritical: options.isCritical,
		isConcentration: options.isConcentration,
		isDeathSave: options.isDeathSave,
		isInitiative: options.isInitiative,
		damageTypes: options.damageTypes,
		defaultDamageType: options.defaultDamageType,
	};
	try {
		return JSON.stringify(profile);
	} catch {
		return String(profile?.ability ?? '');
	}
}

function createChecksSnapshot(ac5eConfig) {
	return {
		subject: cloneCheckSide(ac5eConfig.subject),
		opponent: cloneCheckSide(ac5eConfig.opponent),
		parts: foundry.utils.duplicate(ac5eConfig.parts ?? []),
		targetADC: foundry.utils.duplicate(ac5eConfig.targetADC ?? []),
		extraDice: foundry.utils.duplicate(ac5eConfig.extraDice ?? []),
		diceUpgrade: foundry.utils.duplicate(ac5eConfig.diceUpgrade ?? []),
		diceDowngrade: foundry.utils.duplicate(ac5eConfig.diceDowngrade ?? []),
		modifyDenomination: foundry.utils.duplicate(ac5eConfig.modifyDenomination ?? []),
		threshold: foundry.utils.duplicate(ac5eConfig.threshold ?? []),
		fumbleThreshold: foundry.utils.duplicate(ac5eConfig.fumbleThreshold ?? []),
		damageModifiers: foundry.utils.duplicate(ac5eConfig.damageModifiers ?? []),
		modifiers: foundry.utils.duplicate(ac5eConfig.modifiers ?? {}),
		pendingUses: foundry.utils.duplicate(ac5eConfig.pendingUses ?? []),
	};
}

function applyChecksSnapshot(ac5eConfig, snapshot) {
	if (!snapshot) return;
	ac5eConfig.subject = cloneCheckSide(snapshot.subject ?? {});
	ac5eConfig.opponent = cloneCheckSide(snapshot.opponent ?? {});
	for (const entry of ac5eConfig.opponent.disadvantage ?? []) {
		if (entry?.changeKey === 'ac5e.synthetic.dodging.attack') addDefaultOptinSelection(ac5eConfig, entry.id, entry.preselected);
	}
	ac5eConfig.parts = foundry.utils.duplicate(snapshot.parts ?? []);
	ac5eConfig.targetADC = foundry.utils.duplicate(snapshot.targetADC ?? []);
	ac5eConfig.extraDice = foundry.utils.duplicate(snapshot.extraDice ?? []);
	ac5eConfig.diceUpgrade = foundry.utils.duplicate(snapshot.diceUpgrade ?? []);
	ac5eConfig.diceDowngrade = foundry.utils.duplicate(snapshot.diceDowngrade ?? []);
	ac5eConfig.modifyDenomination = foundry.utils.duplicate(snapshot.modifyDenomination ?? []);
	ac5eConfig.threshold = foundry.utils.duplicate(snapshot.threshold ?? []);
	ac5eConfig.fumbleThreshold = foundry.utils.duplicate(snapshot.fumbleThreshold ?? []);
	ac5eConfig.damageModifiers = foundry.utils.duplicate(snapshot.damageModifiers ?? []);
	ac5eConfig.modifiers = foundry.utils.duplicate(snapshot.modifiers ?? {});
	ac5eConfig.pendingUses = foundry.utils.duplicate(snapshot.pendingUses ?? []);
}

function cloneCheckSide(side = {}) {
	const clone = {};
	for (const [key, value] of Object.entries(side ?? {})) {
		if (value instanceof Set) clone[key] = new Set(value);
		else if (Array.isArray(value)) clone[key] = foundry.utils.duplicate(value);
		else if (value && typeof value === 'object') clone[key] = foundry.utils.duplicate(value);
		else clone[key] = value;
	}
	return clone;
}

function buildStatusEffectsContext({ ac5eConfig, subjectToken, opponentToken, exhaustionLvl, type, evaluationData } = {}) {
	const { ability, activity, attackMode, distance, hook, skill, isConcentration, isDeathSave, isInitiative } = ac5eConfig.options;
	const distanceUnit = getTokenDocument(ac5eConfig.options.sourceTokenUuid)?.parent?.grid?.distance ?? canvas?.grid?.distance;
	const subject = subjectToken?.actor ?? _safeFromUuidSync(ac5eConfig.options.sourceActorUuid);
	const opponent = opponentToken?.actor ?? _safeFromUuidSync(ac5eConfig.options.targetActorUuid);
	const modernRules = settings.dnd5eModernRules;
	const item = activity?.item;
	const subjectMove = (subject?.system?.attributes?.movement?.max ?? 0) > 0;
	const opponentMove = (opponent?.system?.attributes?.movement?.max ?? 0) > 0;
	const subjectAlert2014 = !modernRules && subject?.items.some((item) => item.name.includes(_localize('AC5E.Alert')));
	const opponentAlert2014 = !modernRules && opponent?.items.some((item) => item.name.includes(_localize('AC5E.Alert')));

	return {
		ability,
		activity,
		attackMode,
		distance,
		distanceUnit,
		exhaustionLvl,
		hook,
		hasAttack: evaluationData?.hasAttack,
		hasDamage: evaluationData?.hasDamage,
		isConcentration,
		isDeathSave,
		isInitiative,
		item,
		modernRules,
		opponent,
		opponentAlert2014,
		opponentMove,
		opponentToken,
		skill,
		subject,
		subjectAlert2014,
		subjectMove,
		subjectToken,
		type,
	};
}

function addDefaultOptinSelection(ac5eConfig, entryId, selected = true) {
	if (!ac5eConfig || !entryId) return;
	ac5eConfig.optinSelected ??= {};
	if (!(entryId in ac5eConfig.optinSelected)) ac5eConfig.optinSelected[entryId] = !!selected;
}

function midiHandlesInvisibilityAttackRules() {
	if (!_activeModule('midi-qol')) return false;
	const midiConfig = globalThis.MidiQOL?.configSettings?.();
	if (!midiConfig?.optionalRulesEnabled) return false;
	const optionalRules = midiConfig.optionalRules ?? {};
	const invisAdvantage = optionalRules.invisAdvantage ?? 'none';

	return invisAdvantage !== 'none';
}

function filterAttackStatusesForMidiVisibility(actorStatuses) {
	if (!Array.isArray(actorStatuses) || !actorStatuses.length) return actorStatuses;
	if (!_activeModule('midi-qol')) return actorStatuses;
	const midiConfig = globalThis.MidiQOL?.configSettings?.();
	if (!midiConfig?.optionalRulesEnabled) return actorStatuses;
	const optionalRules = midiConfig.optionalRules ?? {};
	const invisAdvantage = optionalRules.invisAdvantage ?? 'none';
	const hiddenAdvantage = optionalRules.hiddenAdvantage ?? 'none';
	const blockedStatuses = new Set();

	if (hiddenAdvantage !== 'none') blockedStatuses.add('hiding');
	if (invisAdvantage !== 'none') {
		blockedStatuses.add('blinded');
		blockedStatuses.add('invisible');
	}
	if (!blockedStatuses.size) return actorStatuses;

	return actorStatuses.filter((status) => !blockedStatuses.has(status));
}

function addSyntheticVisibilityAttackOptins(ac5eConfig, subjectToken, opponentToken) {
	if (ac5eConfig?.hookType !== 'attack' || !settings.visibilityChecks || !subjectToken || !opponentToken) return;
	if (midiHandlesInvisibilityAttackRules()) return;
	const subjectCannotSeeTarget = !canSee(subjectToken, opponentToken);
	const targetCannotSeeSubject = !canSee(opponentToken, subjectToken);
	const subject = subjectToken.actor;
	const modernRules = settings.dnd5eModernRules;
	const opponentAlert2014 = !modernRules && opponentToken.actor?.items.some((item) => item.name.includes(_localize('AC5E.Alert')));
	const hidingAlreadyGrantsAttackAdvantage = settings.additionalAutomations.has('hiding') && subject?.statuses.has('hiding') && !opponentAlert2014;
	const syntheticEntries = [];

	if (subjectCannotSeeTarget) {
		syntheticEntries.push({
			id: `ac5e:visibility:${subjectToken.id}:${opponentToken.id}:cannot-see-target`,
			name: _localize('AC5E.CannotSeeTarget'),
			label: _localize('AC5E.CannotSeeTarget'),
			hook: 'attack',
			mode: 'disadvantage',
			actorType: 'subject',
			target: 'subject',
			optin: true,
			forceOptin: false,
			evaluation: true,
			sourceActorId: subjectToken.actor?.id ?? null,
			sourceActorName: subjectToken.actor?.name ?? subjectToken.name ?? '',
			changeKey: 'ac5e.synthetic.visibility.cannotSeeTarget',
			fastForwardCategory: 'visibility',
		});
	}
	if (targetCannotSeeSubject && !hidingAlreadyGrantsAttackAdvantage) {
		syntheticEntries.push({
			id: `ac5e:visibility:${subjectToken.id}:${opponentToken.id}:target-cannot-see-attacker`,
			name: _localize('AC5E.TargetCannotSeeAttacker'),
			label: _localize('AC5E.TargetCannotSeeAttacker'),
			hook: 'attack',
			mode: 'advantage',
			actorType: 'subject',
			target: 'subject',
			optin: true,
			forceOptin: false,
			evaluation: true,
			sourceActorId: subjectToken.actor?.id ?? null,
			sourceActorName: subjectToken.actor?.name ?? subjectToken.name ?? '',
			changeKey: 'ac5e.synthetic.visibility.targetCannotSeeAttacker',
			fastForwardCategory: 'visibility',
		});
	}

	for (const entry of syntheticEntries) {
		const bucket = ac5eConfig?.[entry.actorType]?.[entry.mode];
		if (!Array.isArray(bucket) || bucket.some((existing) => existing?.id === entry.id)) continue;
		bucket.push(entry);
		addDefaultOptinSelection(ac5eConfig, entry.id, true);
	}
}

function buildStatusEffectsTables() {
	const mkStatus = (id, name, rules) => ({ _id: _staticID(id), name, rules });

	const tables = {
		blinded: mkStatus('blinded', _i18nConditions('Blinded'), {
			attack: {
				subject: (ctx) => (!settings.visibilityChecks && ctx.subjectToken && ctx.opponentToken && !canSee(ctx.subjectToken, ctx.opponentToken) ? 'disadvantage' : ''),
				opponent: (ctx) => (!settings.visibilityChecks && ctx.subjectToken && ctx.opponentToken && !canSee(ctx.opponentToken, ctx.subjectToken) && !ctx.subjectAlert2014 ? 'advantage' : ''),
			},
		}),

		charmed: mkStatus('charmed', _i18nConditions('Charmed'), {
			check: { opponent: (ctx) => ((ctx.ability === 'cha' || ['dec', 'per', 'prf', 'itm'].includes(ctx.skill)) && hasStatusFromOpponent(ctx.opponent, 'charmed', ctx.subject) ? 'advantage' : '') },
			use: { subject: (ctx) => (hasStatusFromOpponent(ctx.subject, 'charmed', ctx.opponent) ? 'fail' : '') },
		}),

		deafened: mkStatus('deafened', _i18nConditions('Deafened'), {}),

		exhaustion: mkStatus('exhaustion', _i18nConditions('Exhaustion'), {
			levels: {
				1: { check: { subject: () => 'disadvantageNames' } },
				3: {
					check: { subject: () => 'disadvantageNames' },
					save: { subject: () => 'disadvantageNames' },
					attack: { subject: () => 'disadvantage' },
				},
			},
		}),

		frightened: mkStatus('frightened', _i18nConditions('Frightened'), {
			attack: { subject: (ctx) => (isFrightenedByVisibleSource(ctx) ? 'disadvantage' : '') },
			check: { subject: (ctx) => (isFrightenedByVisibleSource(ctx) ? 'disadvantage' : '') },
		}),

		incapacitated: mkStatus('incapacitated', _i18nConditions('Incapacitated'), {
			use: { subject: (ctx) => (['action', 'bonus', 'reaction'].includes(ctx.activity?.activation?.type) ? 'fail' : '') },
			check: { subject: (ctx) => (ctx.modernRules && ctx.isInitiative ? 'disadvantage' : '') },
		}),

		invisible: mkStatus('invisible', _i18nConditions('Invisible'), {
			attack: {
				subject: (ctx) => (!settings.visibilityChecks && ctx.subjectToken && ctx.opponentToken && !ctx.opponentAlert2014 && !canSee(ctx.opponentToken, ctx.subjectToken) ? 'advantage' : ''),
				opponent: (ctx) => (!settings.visibilityChecks && ctx.subjectToken && ctx.opponentToken && !canSee(ctx.subjectToken, ctx.opponentToken) ? 'disadvantage' : ''),
			},
			check: { subject: (ctx) => (ctx.modernRules && ctx.isInitiative ? 'advantage' : '') },
		}),

		paralyzed: mkStatus('paralyzed', _i18nConditions('Paralyzed'), {
			save: { subject: (ctx) => (['str', 'dex'].includes(ctx.ability) ? 'fail' : '') },
			attack: { opponent: () => 'advantage' },
			damage: { opponent: (ctx) => (ctx.hasAttack && ctx.hasDamage && Number.isFinite(ctx.distance) && ctx.distance <= ctx.distanceUnit ? 'critical' : '') },
		}),

		petrified: mkStatus('petrified', _i18nConditions('Petrified'), {
			save: { subject: (ctx) => (['str', 'dex'].includes(ctx.ability) ? 'fail' : '') },
			attack: { opponent: () => 'advantage' },
		}),

		poisoned: mkStatus('poisoned', _i18nConditions('Poisoned'), {
			attack: { subject: () => 'disadvantage' },
			check: { subject: () => 'disadvantageNames' },
		}),

		prone: mkStatus('prone', _i18nConditions('Prone'), {
			attack: {
				subject: () => 'disadvantage',
				opponent: (ctx) => (Number.isFinite(ctx.distance) ? ctx.distance <= ctx.distanceUnit ? 'advantage' : 'disadvantage' : ''),
			},
		}),

		restrained: mkStatus('restrained', _i18nConditions('Restrained'), {
			attack: { subject: () => 'disadvantage', opponent: () => 'advantage' },
			save: { subject: (ctx) => (ctx.ability === 'dex' ? 'disadvantageNames' : '') },
		}),

		silenced: mkStatus('silenced', _i18nConditions('Silenced'), {
			use: { subject: (ctx) => (ctx.item?.system.properties.has('vocal') ? 'fail' : '') },
		}),

		stunned: mkStatus('stunned', _i18nConditions('Stunned'), {
			attack: { opponent: () => 'advantage' },
			save: { subject: (ctx) => (['dex', 'str'].includes(ctx.ability) ? 'fail' : '') },
		}),

		unconscious: mkStatus('unconscious', _i18nConditions('Unconscious'), {
			attack: { opponent: () => 'advantage' },
			damage: { opponent: (ctx) => (ctx.hasAttack && ctx.hasDamage && Number.isFinite(ctx.distance) && ctx.distance <= ctx.distanceUnit ? 'critical' : '') },
			save: { subject: (ctx) => (['dex', 'str'].includes(ctx.ability) ? 'fail' : '') },
		}),

		surprised: mkStatus('surprised', _i18nConditions('Surprised'), {
			check: { subject: (ctx) => (ctx.modernRules && ctx.isInitiative ? 'disadvantage' : '') },
		}),

		grappled: mkStatus('grappled', _i18nConditions('Grappled'), {
			attack: {
				subject: (ctx) => (ctx.modernRules && !isAttackingGrappler(ctx) ? 'disadvantage' : ''),
			},
		}),

		dodging: mkStatus('dodging', _i18nConditions('Dodging'), {
			attack: {
				opponent: (ctx) => {
					if (!settings.additionalAutomations.has('dodging') || !ctx.opponentToken || !ctx.subjectToken || !ctx.opponentMove) return '';
					if (!ctx.opponent?.hasConditionEffect('dexteritySaveAdvantage')) return '';
					return 'disadvantage';
				},
			},
		}),

		hiding: mkStatus('hiding', _i18nConditions('Hiding'), {
			attack: {
				subject: (ctx) =>
					!settings.additionalAutomations.has('hiding') ? ''
					: !ctx.opponentAlert2014 ? 'advantage'
					: '',
				opponent: () => (!settings.additionalAutomations.has('hiding') ? '' : 'disadvantage'),
			},
			check: { subject: (ctx) => (settings.additionalAutomations.has('hiding') && ctx.modernRules && ctx.isInitiative ? 'advantage' : '') },
		}),

		raging: mkStatus('raging', _localize('AC5E.Raging'), {
			// save: {
			// 	subject: (ctx) => (settings.expandedConditions && ctx.ability === 'str' && ctx.subject?.armor?.system.type.value !== 'heavy' ? 'advantage' : ''),
			// },
			// check: {
			// 	subject: (ctx) => (settings.expandedConditions && ctx.ability === 'str' && ctx.subject?.armor?.system.type.value !== 'heavy' ? 'advantage' : ''),
			// },
			use: { subject: (ctx) => (settings.additionalAutomations.has('raging') && ctx.item?.type === 'spell' ? 'fail' : '') },
		}),

		underwaterCombat: mkStatus('underwater', _localize('AC5E.Statuses.UnderwaterCombat'), {
			attack: {
				subject: (ctx) => {
					if (!settings.additionalAutomations.has('underwaterCombat')) return '';
					const isMelee =
						ctx.activity?.getActionType(ctx.attackMode) === 'mwak' &&
						!ctx.subject?.system.attributes.movement.swim &&
						!['dagger', 'javelin', 'shortsword', 'spear', 'trident'].includes(ctx.item?.system.type.baseItem);
					const isRanged =
						ctx.activity?.getActionType(ctx.attackMode) === 'rwak' &&
						!['lightcrossbow', 'handcrossbow', 'heavycrossbow', 'net'].includes(ctx.item?.system.type.baseItem) &&
						!ctx.item?.system.properties.has('thr') &&
						ctx.distance <= ctx.activity?.range.value;
					if (isMelee || isRanged) return 'disadvantage';
					if (ctx.activity?.getActionType(ctx.attackMode) === 'rwak' && ctx.distance > ctx.activity?.range.value) return 'fail';
					return '';
				},
			},
		}),
	};

	return tables;
}

function hasStatusFromOpponent(actor, status, origin) {
	if (!actor || !origin?.uuid) return false;
	return actor.appliedEffects.some((effect) => {
		if (!effect.statuses.has(status) || !effect.origin) return false;
		const originContext = _resolveEffectOriginContext(effect);
		const source = originContext.sourceDocument;
		const originActor = source instanceof CONFIG.Actor.documentClass ? source : source?.actor ?? originContext.originActor;
		return originActor?.uuid === origin.uuid;
	});
}

function isAttackingGrappler(ctx) {
	if (!ctx.opponentToken) return hasStatusFromOpponent(ctx.subject, 'grappled', ctx.opponent);
	return ctx.subject?.appliedEffects.some((effect) => effect.statuses.has('grappled') && effect.origin && _getEffectOriginToken(effect, 'token') === ctx.opponentToken);
}

function isFrightenedByVisibleSource(ctx) {
	if (ctx.type !== 'subject') return false;
	const frightenedEffects = ctx.subject?.appliedEffects.filter((effect) => effect.statuses.has('frightened') && effect.origin);
	if (ctx.subject?.statuses.has('frightened') && !frightenedEffects.length) return true; //if none of the effects that apply frightened status on the actor have an origin, force true
	return frightenedEffects.some((effect) => {
		const originToken = _getEffectOriginToken(effect, 'token'); //undefined if no effect.origin
		return ctx.subjectToken && originToken && canSee(ctx.subjectToken, originToken);
	});
}

function getStatusEffectResult({ status, statusEntry, hook, type, context, evaluationData, exhaustionLvl, isSubjectExhausted }) {
	if (!statusEntry) return { result: '', overrideName: undefined };
	if (status === 'exhaustion' && isSubjectExhausted) {
		const levelRules = statusEntry.rules?.levels?.[exhaustionLvl];
		const result = evaluateStatusRule(levelRules?.[hook]?.[type], context);
		return applyStatusEffectOverrides({ status, hook, type, context, evaluationData, result });
	}
	const result = evaluateStatusRule(statusEntry.rules?.[hook]?.[type], context);
	return applyStatusEffectOverrides({ status, hook, type, context, evaluationData, result });
}

function evaluateStatusRule(rule, context) {
	if (!rule) return '';
	return typeof rule === 'function' ? rule(context) : rule;
}

function withStatusOverrideLabel(baseName, overrideName) {
	if (!baseName && !overrideName) return '';
	const base = String(baseName ?? '').trim();
	const override = String(overrideName ?? '').trim();
	if (!override) return base;
	if (!base) return override;
	return `${base} (${override})`;
}

export function getHeavyWeaponStatusResult({ ac5eConfig, sourceActor, subjectToken, opponentToken, result }) {
	const baseName = _localize('AC5E.HeavyWeapon');
	if (!statusEffectsOverrideState.list.some((entry) => matchesStatusEffectOverride(entry, 'heavy', 'attack', 'subject'))) return { result, label: baseName };
	const evaluationData = _createEvaluationSandbox({ subjectToken, opponentToken, sourceActor, targetActor: opponentToken?.actor, options: ac5eConfig.options });
	evaluationData.ac5eConfig = ac5eConfig;
	const context = buildStatusEffectsContext({ ac5eConfig, subjectToken, opponentToken, type: 'subject', evaluationData });
	context.subject = sourceActor;
	const outcome = applyStatusEffectOverrides({ status: 'heavy', hook: 'attack', type: 'subject', context, evaluationData, result });
	return { ...outcome, label: withStatusOverrideLabel(baseName, outcome.overrideName) };
}

function applyStatusEffectOverrides({ status, hook, type, context, evaluationData, result }) {
	if (!statusEffectsOverrideState.list.length) return { result, overrideName: undefined };
	const matches = statusEffectsOverrideState.list.filter((entry) => matchesStatusEffectOverride(entry, status, hook, type)).sort((a, b) => (a.priority || 0) - (b.priority || 0));
	if (!matches.length) return { result, overrideName: undefined };
	let nextResult = result;
	let overrideName;
	for (const entry of matches) {
		try {
			if (entry.condition && !_ac5eSafeEval({ expression: entry.condition, sandbox: evaluationData, mode: 'condition', debug: { statusEffectOverrideId: entry.id, throwErrors: true } })) continue;
		} catch (error) {
			const message = game.i18n.format('AC5E.StatusEffectsOverrides.ConditionError', {
				name: entry.name ?? entry.id,
				id: entry.id,
				status, hook, type,
				condition: entry.condition,
				error: error.message ?? error,
				removeId: JSON.stringify(entry.id),
			});
			console.warn(message, { override: entry, status, hook, type, error });
			if (game.user?.isGM) ui.notifications.warn(message);
			continue;
		}
		if (typeof entry.when === 'function') {
			if (!entry.when({ status, hook, type, context, result: nextResult })) continue;
		} else if (entry.when === false) {
			continue;
		}
		const namedOverride = typeof entry.name === 'string' ? entry.name.trim() : '';
		if (namedOverride) overrideName = namedOverride;
		if (typeof entry.apply === 'function') {
			const updated = entry.apply({ status, hook, type, context, result: nextResult });
			if (updated !== undefined) nextResult = updated;
			continue;
		}
		if (entry.result !== undefined) nextResult = entry.result;
	}
	return { result: nextResult, overrideName, suppressed: Boolean(result) && !nextResult };
}

function matchesStatusEffectOverride(entry, status, hook, type) {
	const statusMatch = matchesOverrideField(entry.status, status);
	const hookMatch = matchesOverrideField(entry.hook, hook);
	const typeMatch = matchesOverrideField(entry.type, type);
	return statusMatch && hookMatch && typeMatch;
}

function matchesOverrideField(field, value) {
	if (!field || field === '*' || field === 'all') return true;
	if (Array.isArray(field)) return field.includes(value);
	return field === value;
}

function _parseFlagBoolean(value) {
	if (value === undefined || value === null) return false;
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value !== 0;
	if (typeof value === 'string') {
		const normalized = value.trim().toLowerCase();
		if (!normalized.length) return false;
		if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
		if (['false', '0', 'no', 'off'].includes(normalized)) return false;
	}
	return Boolean(value);
}

function _parseFlagBooleanStrict(value) {
	if (value === undefined || value === null) return undefined;
	if (typeof value === 'boolean') return value;
	if (typeof value === 'number') return value !== 0;
	if (typeof value !== 'string') return undefined;
	const normalized = value.trim().toLowerCase();
	if (!normalized.length) return undefined;
	if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
	if (['false', '0', 'no', 'off'].includes(normalized)) return false;
	const parts = normalized
		.split(';')
		.map((part) => part.trim())
		.filter(Boolean);
	for (const part of parts) {
		if (part.includes('=') || part.includes(':')) continue;
		if (['true', '1', 'yes', 'on'].includes(part)) return true;
		if (['false', '0', 'no', 'off'].includes(part)) return false;
	}
	return undefined;
}

function _passesFriendOrFoeFilter({ sourceToken, targetToken, rawValue }) {
	if (typeof rawValue !== 'string') return true;
	const normalized = rawValue.toLowerCase();
	const hasAllies = normalized.includes('allies');
	const hasEnemies = normalized.includes('enemies');
	if (!hasAllies && !hasEnemies) return true;
	if (!sourceToken || !targetToken) return true;
	const sameDisposition = _dispositionCheck(sourceToken, targetToken, 'same');
	if (hasAllies && !sameDisposition) return false;
	if (hasEnemies && sameDisposition) return false;
	return true;
}

function _evaluateSuppressedStatusFlagValue({ rawValue, scope, targetToken, sourceToken, auraToken, evaluationData, effect }) {
	const parsedBoolean = _parseFlagBooleanStrict(rawValue);
	const normalizedRaw = typeof rawValue === 'string' ? rawValue : '';
	const fragments = normalizedRaw
		.split(';')
		.map((entry) => entry.trim())
		.filter(Boolean);
	const standaloneKeywords = new Set(['allies', 'enemies', 'includeself', 'singleaura', 'wallsblock']);
	const keyedKeywords = new Set(['radius', 'priority']);
	const hasOnlyKeywordFragments = fragments.length > 0
		&& fragments.every((fragment) => {
			const lower = fragment.toLowerCase();
			if (standaloneKeywords.has(lower)) return true;
			const keyedMatch = lower.match(/^([a-z][a-z0-9_]*)\s*[:=]\s*(.*)$/i);
			if (!keyedMatch) return false;
			return keyedKeywords.has(keyedMatch[1]);
		});
	const expression = fragments
		.filter((fragment) => {
			const lower = fragment.toLowerCase();
			if (standaloneKeywords.has(lower)) return false;
			const keyedMatch = lower.match(/^([a-z][a-z0-9_]*)\s*[:=]\s*(.*)$/i);
			return !keyedMatch || !keyedKeywords.has(keyedMatch[1]);
		})
		.join(';');
	if (parsedBoolean === false) return false;
	if (parsedBoolean !== true && !hasOnlyKeywordFragments && !expression) return false;
	const radiusRaw = scope === 'aura' ? getBlacklistedKeysValue('radius', rawValue) : '';
	let radius;
	if (expression || radiusRaw) {
		try {
			const sandbox = _withEffectOriginEvaluationData(evaluationData, effect);
			if (scope === 'aura') {
				sandbox.auraActor = _ac5eActorRollData(auraToken);
				_defineAuraDistances(sandbox, getTokenDocument(auraToken), getTokenDocument(sandbox.tokenUuid), getTokenDocument(sandbox.opponentUuid));
			}
			if (expression) {
				const originTokenId = _getEffectOriginToken(effect, 'id');
				const evaluatedExpression = expression.replaceAll('effectOriginTokenId', JSON.stringify(originTokenId));
				if (!_ac5eSafeEval({ expression: evaluatedExpression, sandbox, mode: 'condition' })) return false;
			}
			if (radiusRaw) {
				if (hasUnavailableAuraDistance(radiusRaw, sandbox)) return false;
				const formula = bonusReplacements(radiusRaw, sandbox, true, effect ?? {});
				const resolved = _ac5eSafeEval({ expression: `(${formula})`, sandbox, mode: 'formula' });
				if (typeof resolved !== 'string' || !resolved.trim()) return false;
				radius = Number(resolved);
				if (!Number.isFinite(radius)) return false;
			}
		} catch {
			return false;
		}
	}
	if (scope === 'grants') return _passesFriendOrFoeFilter({ sourceToken, targetToken, rawValue });
	if (scope !== 'aura') return true;
	if (!targetToken) return false;
	if (!_passesFriendOrFoeFilter({ sourceToken: auraToken ?? sourceToken, targetToken, rawValue })) return false;
	const normalized = normalizedRaw.toLowerCase();
	if (auraToken?.id && targetToken?.id && auraToken.id === targetToken.id && !normalized.includes('includeself')) return false;
	if (typeof rawValue !== 'string') return true;
	if (radius === undefined) return true;
	const wallsBlock = normalized.includes('wallsblock') ? 'sight' : false;
	const distance = _getDistance(auraToken, targetToken, false, true, wallsBlock, true);
	return Number.isFinite(distance) && distance <= radius;
}

function getSuppressedStatusData({ actor, statusId, type, subjectToken, opponentToken, evaluationData }) {
	if (!actor || !statusId) return { suppressed: false, labels: [] };
	const statusKey = statusId.capitalize();
	const flagName = `no${statusKey}`;
	const targetToken = type === 'opponent' ? opponentToken : subjectToken;
	const relatedToken = type === 'opponent' ? subjectToken : opponentToken;
	const sourceFlagPaths = [`flags.${Constants.MODULE_ID}.${flagName}`, `flags.ac5e.${flagName}`];
	const grantsFlagPaths = [`flags.${Constants.MODULE_ID}.grants.${flagName}`, `flags.ac5e.grants.${flagName}`];
	const auraFlagPaths = [`flags.${Constants.MODULE_ID}.aura.${flagName}`, `flags.ac5e.aura.${flagName}`];
	const labels = new Set();
	let suppressed = false;

	const evaluateActorFlags = ({ actorDocument, flagPaths, scope, sourceToken, auraToken }) => {
		if (!actorDocument) return;
		for (const path of flagPaths) {
			const rawValue = foundry.utils.getProperty(actorDocument, path);
			if (_evaluateSuppressedStatusFlagValue({ rawValue, scope, targetToken, sourceToken, auraToken, evaluationData })) {
				suppressed = true;
				return;
			}
		}
	};

	const evaluateEffects = ({ effects, flagPaths, scope, sourceToken, auraToken, buildLabel }) => {
		for (const effect of effects ?? []) {
			const changes = Array.isArray(effect?.system?.changes) ? effect.system.changes : [];
			let matched = false;
			for (const change of changes) {
				if (!flagPaths.includes(change?.key)) continue;
				if (!_evaluateSuppressedStatusFlagValue({ rawValue: change?.value, scope, targetToken, sourceToken, auraToken, evaluationData, effect })) continue;
				matched = true;
				break;
			}
			if (!matched) continue;
			suppressed = true;
			if (!effect?.name) continue;
			const nextLabel = typeof buildLabel === 'function' ? buildLabel(effect) : `${effect.name} (${flagName})`;
			if (nextLabel) labels.add(nextLabel);
		}
	};

	evaluateActorFlags({ actorDocument: actor, flagPaths: sourceFlagPaths, scope: 'source', sourceToken: targetToken });
	evaluateEffects({ effects: actor.appliedEffects, flagPaths: sourceFlagPaths, scope: 'source', sourceToken: targetToken, buildLabel: (effect) => `${effect.name} (${flagName})` });

	const relatedActor = relatedToken?.actor ?? _safeFromUuidSync(type === 'opponent' ? evaluationData?.actorUuid : evaluationData?.opponentActorUuid);
	evaluateActorFlags({ actorDocument: relatedActor, flagPaths: grantsFlagPaths, scope: 'grants', sourceToken: relatedToken });
	evaluateEffects({ effects: relatedActor?.appliedEffects, flagPaths: grantsFlagPaths, scope: 'grants', sourceToken: relatedToken, buildLabel: (effect) => `${effect.name} (grants.${flagName})` });

	for (const auraToken of canvas?.tokens?.placeables ?? []) {
		const auraActor = auraToken?.actor;
		if (!auraActor) continue;
		evaluateActorFlags({ actorDocument: auraActor, flagPaths: auraFlagPaths, scope: 'aura', sourceToken: auraToken, auraToken });
		evaluateEffects({
			effects: auraActor.appliedEffects,
			flagPaths: auraFlagPaths,
			scope: 'aura',
			sourceToken: auraToken,
			auraToken,
			buildLabel: (effect) => (auraToken?.name ? `${effect.name} - Aura (${auraToken.name}) (${flagName})` : `${effect.name} (aura.${flagName})`),
		});
	}

	if (!suppressed) return { suppressed: false, labels: [] };
	if (!labels.size) labels.add(`${_i18nConditions(statusKey) || statusKey} (${flagName})`);
	return { suppressed: true, labels: [...labels] };
}

function automatedItemsTables({ ac5eConfig, subjectToken, opponentToken }) {
	const automatedItems = {};
	const { activity } = ac5eConfig.options;
	automatedItems[_localize('AC5E.Items.DwarvenResilience')] = {
		name: _localize('AC5E.Items.DwarvenResilience'),
		save: { subject: _getActivityEffectsStatusRiders(activity)['poisoned'] ? 'advantage' : '' },
	};
	return automatedItems;
}

// function ac5eAutoSettingsTables({ ac5eConfig, subjectToken, opponent, opponentToken, ac5eConfig, hook, ability, distance, activity, tool, skill, options }) {
// 	const ac5eAutoSettings = {};
// 	if (settings.autoRanged && ['rwak', 'rsak'].includes(item.system.actionType)) {
// 		const { nearbyFoe } = _autoRanged(item, subjectToken);
// 		if (nearbyFoe) {
// 			ac5eAutoSettings.nearbyFoe = {
// 				name: _localize('AC5E.NearbyFoe'),
// 				attack: { subject: 'disadvantage' },
// 			};
// 		}
// 	}
// }

function ac5eFlags({ ac5eConfig, subjectToken, opponentToken, evaluationData: existingEvaluationData, updatesOnly }) {
	const options = ac5eConfig.options;
	const { ability, activity, distance, hook, skill, tool, isConcentration, isDeathSave, isInitiative } = options;
	const subject = subjectToken?.actor ?? _safeFromUuidSync(ac5eConfig.options.sourceActorUuid);
	const opponent = opponentToken?.actor ?? _safeFromUuidSync(ac5eConfig.options.targetActorUuid);
	const item = activity?.item;

	//flags.ac5e.<actionType>.<mode>
	// actionType = all/d20/attack/damage/check/conc/death/init/save/skill/tool
	// in options there are options.isDeathSave options.isInitiative options.isConcentration

	if (settings.debug) console.error('AC5E._ac5eFlags:', { subject, subjectToken, opponent, opponentToken, ac5eConfig, hook, ability, distance, activity, tool, skill, options });

	const distanceToSource = (token, wallsBlock) => _getDistance(token, subjectToken, false, true, wallsBlock, true);
	const distanceToTarget = (token, wallsBlock) => _getDistance(token, opponentToken, false, true, wallsBlock, true);

	const evaluationData = existingEvaluationData ?? _createEvaluationSandbox({ subjectToken, opponentToken, sourceActor: subject, targetActor: opponent, options });
	evaluationData.ac5eConfig = ac5eConfig;
	evaluationData.optinSelected = _getOptinSelectionBooleans(ac5eConfig?.optinSelected);

	const getActorAndModeType = (el, includeAuras = false) => {
		const key = el.key?.toLowerCase() ?? '';
		const isAll = key.includes('all');

		const actorType =
			key.includes('grants') ? 'opponent'
			: (includeAuras && key.includes('aura')) || (!key.includes('aura') && !key.includes('grants')) ? 'subject'
			: undefined;

		const modeMap = [
			['noadv', 'noAdvantage'],
			['nocrit', 'noCritical'],
			['nodis', 'noDisadvantage'],
			['diceupgrade', 'diceUpgrade'],
			['dicedowngrade', 'diceDowngrade'],
			['modifydenomination', 'modifyDenomination'],
			['typeoverride', 'typeOverride'],
			['info', 'info'],
			['dis', 'disadvantage'],
			['adv', 'advantage'],
			['criticalthres', 'criticalThreshold'],
			['fumblethres', 'fumbleThreshold'],
			['crit', 'critical'],
			['modifyac', 'targetADC'], //we cleared the conflict with "mod" mode by going first
			['modifydc', 'targetADC'],
			['abilityoverride', 'abilityOverride'],
			['mod', 'modifiers'],
			['bonus', 'bonus'],
			['fail', 'fail'],
			['fumble', 'fumble'],
			['success', 'success'],
			['extradice', 'extraDice'],
			['range', 'range'],
		];

		// Range keys can contain substrings like "bonus" or "fail"; force range mode first.
		const mode = key.includes('.range.') ? 'range' : modeMap.find(([m]) => key.includes(m))?.[1];
		return { actorType, mode, isAll };
	};
	const isLegacyGrantsModifyDCKey = (key) => {
		const normalizedKey = String(key ?? '').toLowerCase();
		if (!normalizedKey.includes('.grants.') || !normalizedKey.includes('.modifydc')) return false;
		return ['.save.', '.concentration.', '.conc.', '.death.', '.check.', '.skill.', '.tool.'].some((token) => normalizedKey.includes(token));
	};
	const _negateLegacyBonusExpression = (expression) => {
		const trimmed = String(expression ?? '').trim();
		if (!trimmed) return trimmed;
		if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
			const number = Number(trimmed);
			if (Number.isFinite(number)) return `${-number}`;
		}
		return `-(${trimmed})`;
	};
	const _rewriteLegacyGrantsModifyDCChange = (change) => {
		if (!isLegacyGrantsModifyDCKey(change?.key)) return change;
		const rawValue = String(change?.value ?? '');
		const hasSet = /(?:^|;)\s*set\s*[:=]/i.test(rawValue);
		const hasBonus = /(?:^|;)\s*bonus\s*[:=]/i.test(rawValue);
		if (hasSet || !hasBonus) {
			foundry.utils.logCompatibilityWarning(
				'AC5E: grants.*.modifyDC is deprecated and will be removed for dnd5e v6 compatibility. Use save/check bonus flags directly.',
				{ since: '14.600.2', until: '15.0.0', once: true },
			);
			return change;
		}
		const rewrittenKey = String(change.key).replace(/\.grants\./i, '.').replace(/\.modifydc\b/i, '.bonus');
		const rewrittenValue = rawValue
			.split(';')
			.map((fragment) => fragment.trim())
			.filter(Boolean)
			.map((fragment) => {
				const match = fragment.match(/^bonus\s*[:=]\s*(.+)$/i);
				if (!match) return fragment;
				return `bonus=${_negateLegacyBonusExpression(match[1])}`;
			})
			.join(';');
		foundry.utils.logCompatibilityWarning(
			'AC5E: grants.*.modifyDC is deprecated without replacement. It currenly gets rewritten to local bonus handling; update effects before dnd5e v6.',
			{ since: '14.532.3', until: '14.600.1', once: true },
		);
		return { ...change, key: rewrittenKey, value: rewrittenValue };
	};
	const warnCompatibilityAlias = ({ effect, change, changeIndex, alias, canonical }) => {
		const normalizedAlias = String(alias ?? '').trim();
		if (!normalizedAlias) return;
		foundry.utils.logCompatibilityWarning(`AC5E legacy flag alias "${normalizedAlias}" was used. Prefer "${canonical}".`, {
			since: '13.5320.2',
			until: '14.600.1',
			details: `Effect: ${effect?.name ?? effect?.uuid ?? effect?.id ?? 'Unknown'} | Change: ${change?.key ?? normalizedAlias} | Index: ${changeIndex}`,
			once: true,
			stack: false,
		});
	};

	const validFlags = [];
	const pushUniqueValidFlag = (entry) => {
		// Midi's automatic result bypasses roll changes. Keep standalone updates and their costs.
		if (updatesOnly && !(entry?.mode === 'info' && entry.updateTarget && !entry.enforceMode && !entry.cancel)) return;
		if (!entry?.id) {
			validFlags.push(entry);
			return;
		}
		if (validFlags.some((existing) => existing?.id === entry.id)) {
			if (ac5e?.debug?.abilityOverrideTrace) console.warn('AC5E optins: duplicate entry id skipped', { id: entry.id, entry });
			return;
		}
		validFlags.push(entry);
	};

	//Will return false only in case of both tokens being available AND the value includes allies OR enemies and the test of dispositionCheck returns false;
	const friendOrFoe = (tokenA, tokenB, value) => {
		const normalizedValue = String(value ?? '').toLowerCase();
		const alliesOrEnemies =
			normalizedValue.includes('allies') ? 'allies'
			: normalizedValue.includes('enemies') ? 'enemies'
			: null;
		if (!alliesOrEnemies) return true;
		if (!tokenA || !tokenB) return false;
		return alliesOrEnemies === 'allies' ? _dispositionCheck(tokenA, tokenB, 'same') : !_dispositionCheck(tokenA, tokenB, 'same');
	};

	const blacklist = new Set([
		'addto',
		'ability',
		'allies',
		'bonus',
		'cadence',
		'cancel',
		'chance',
		'convertadvantage',
		'convertdisadvantage',
		'criticalstatic',
		'description',
		'enemies',
		'enforcemode',
		'fail',
		'hastransitadvantage',
		'hastransitdisadvantage',
		'includeself',
		'itemlimited',
		'long',
		'longdisadvantage',
		'modify',
		'modifier',
		'name',
		'noconc',
		'noconcentration',
		'noconcentrationcheck',
		'nearbyfoes',
		'nearbyfoedisadvantage',
		'nonearbyfoes',
		'nonearbyfoedisadvantage',
		'nofail',
		'nolongdisadvantage',
		'nooutofrangefail',
		'once',
		'onceperturn',
		'onceperround',
		'oncepercombat',
		'onceperturnpertarget',
		'onceperroundpertarget',
		'oncepercombatpertarget',
		'optin',
		'optinid',
		'preselected',
		'outofrangefail',
		'override',
		'partialconsume',
		'priority',
		'radius',
		'reach',
		'recover',
		'set',
		'short',
		'singleaura',
		'threshold',
		'typeoverride',
		'update',
		'usescount',
		'wallsblock',
	]);
	const knownKeyedKeywords = new Set([...blacklist, 'condition', 'priority']);
	const knownBooleanKeywords = new Set(['true', 'false', '0', '1']);
	const knownStandaloneKeywords = new Set([...blacklist, ...knownBooleanKeywords, 'turn', 'round', 'combat', 'encounter', 'recover']);
	const damageTypeKeys = Object.keys(CONFIG?.DND5E?.damageTypes ?? {}).map((k) => k.toLowerCase());
	const damageTypeSet = new Set(damageTypeKeys);
	const contextKeywordList = globalThis?.[Constants.MODULE_NAME_SHORT]?.contextKeywords?.list?.();
	const contextKeywords = Array.isArray(contextKeywordList) ? new Set(contextKeywordList.map((entry) => String(entry).trim().toLowerCase()).filter(Boolean)) : null;
	const keywordWarnings = new Set();
	const usageRuleEntries = globalThis?.[Constants.MODULE_NAME_SHORT]?.usageRules?.list?.();
	const usageRules = Array.isArray(usageRuleEntries) ? usageRuleEntries : [];
	const isTokenLikeKeyword = (token) => /^[a-z][a-z0-9_]*$/i.test(token);
	const parseKeywordFragment = (fragment) => {
		if (typeof fragment !== 'string') return null;
		const trimmed = fragment.trim();
		if (!trimmed) return null;
		const match = trimmed.match(/^([a-z][a-z0-9_]*)\s*([:=])\s*(.*)$/i);
		if (!match) return null;
		const keyword = match[1]?.trim().toLowerCase();
		const separator = match[2];
		const rawValue = match[3] ?? '';
		// Guard against treating comparison/assignment expressions as keyword fragments.
		if (separator === '=' && /^\s*[=<>!]/.test(rawValue)) return null;
		return { keyword, keywordValue: rawValue.trim() };
	};
	const warnKeywordIssue = ({ token, reason, actorName, effect, change, changeIndex }) => {
		const normalizedToken = String(token ?? '').trim();
		if (!normalizedToken) return;
		const warningKey = `${effect?.uuid ?? effect?.id}:${changeIndex}:${change?.key}:${normalizedToken.toLowerCase()}:${reason}`;
		if (keywordWarnings.has(warningKey)) return;
		keywordWarnings.add(warningKey);
		console.warn(`AC5E flag keyword warning: ${reason} "${normalizedToken}"`, {
			actorName: actorName ?? effect?.parent?.name ?? null,
			effectName: effect?.name ?? null,
			effectUuid: effect?.uuid ?? effect?.id ?? null,
			changeIndex,
			changeKey: change?.key ?? null,
		});
	};
	const validateFlagKeywords = ({ rawValue, actorName, effect, change, changeIndex, sandbox }) => {
		if (typeof rawValue !== 'string' || !rawValue.trim()) return;
		const sandboxIdentifierSet = new Set(
			Object.keys(sandbox ?? {})
				.map((entry) => String(entry).trim().toLowerCase())
				.filter(Boolean),
		);
		const sandboxFlatConstantSet = new Set(
			Object.keys(sandbox?._evalConstants ?? {})
				.map((entry) => String(entry).trim().toLowerCase())
				.filter(Boolean),
		);
		const fragments = rawValue
			.split(';')
			.map((part) => part.trim())
			.filter(Boolean);
		for (const fragment of fragments) {
			const parsedFragment = parseKeywordFragment(fragment);
			if (parsedFragment) {
				const { keyword, keywordValue } = parsedFragment;
				if (!keyword) continue;
				if (!knownKeyedKeywords.has(keyword) && isTokenLikeKeyword(keyword)) {
					if (contextKeywords?.has(keyword) || sandboxIdentifierSet.has(keyword) || sandboxFlatConstantSet.has(keyword)) continue;
					warnKeywordIssue({ token: keyword, reason: 'unknown keyword', actorName, effect, change, changeIndex });
					continue;
				}
				if (keyword === 'cadence') {
					const normalizedCadence = normalizeLegacyCadenceAssignment(fragment);
					if (!normalizedCadence) warnKeywordIssue({ token: keywordValue || keyword, reason: 'invalid cadence value', actorName, effect, change, changeIndex });
				}
				if (keyword === 'chance') {
					const chanceNumber = Number(keywordValue);
					if (Number.isFinite(chanceNumber) && (chanceNumber < 1 || chanceNumber > 100)) {
						warnKeywordIssue({ token: keywordValue, reason: 'chance outside 1-100', actorName, effect, change, changeIndex });
					}
				}
				continue;
			}
			const normalizedFragment = fragment.toLowerCase();
			if (contextKeywords?.has(normalizedFragment)) continue;
			if (sandboxIdentifierSet.has(normalizedFragment) || sandboxFlatConstantSet.has(normalizedFragment)) continue;
			if (knownStandaloneKeywords.has(normalizedFragment) || damageTypeSet.has(normalizedFragment)) continue;
			// Standalone camelCase / mixed-case tokens are usually sandbox identifiers (e.g. isSpell).
			if (fragment.trim() !== normalizedFragment) continue;
			if (!isTokenLikeKeyword(normalizedFragment)) continue;
			warnKeywordIssue({ token: fragment, reason: 'unknown keyword', actorName, effect, change, changeIndex });
		}
	};

	const effectChangesTest = ({ change, actorType, hook, effect, updateArrays, auraTokenEvaluationData, evaluationData, changeIndex, auraTokenUuid }) => {
		const evalData = auraTokenEvaluationData ?? evaluationData ?? {};
		const debug = { effectUuid: effect.uuid, changeKey: change.key, changeValue: change.value };
		const isAC5eFlag = ['ac5e', 'automated-conditions-5e'].some((scope) => change.key.includes(scope));
		if (!isAC5eFlag) return false;
		if (hook === 'hitDie' && !/\.(?:bonus|modifier|info|advantage|disadvantage|noAdvantage|noDisadvantage)$/i.test(change.key)) return false;
		const isAll = change.key.includes('all');
		const isSkill = skill && change.key.includes('skill');
		const isTool = tool && change.key.includes('tool');
		const isConc = isConcentration && hook === 'save' && change.key.includes('conc');
		const isInit = isInitiative && hook === 'check' && change.key.includes('init');
		const isDeath = isDeathSave && hook === 'save' && change.key.includes('death');
		const isD20 = ['attack', 'check', 'save', 'initiative'].includes(hook) && change.key.includes('d20');
		const isModifyAC = change.key.includes('modifyAC') && hook === 'attack';
		const isUseSaveOrCheck = hook === 'use' && ['save', 'check'].includes(getActivityBaseType(activity));
		const isUseActivity = hook === 'use' && !!activity?.type;
		const isModifyDC = change.key.includes('modifyDC') && (hook === 'check' || hook === 'save' || isUseSaveOrCheck || isSkill || isTool);
		const isAbilityOverride = change.key.toLowerCase().includes('abilityoverride') && (hook === 'attack' || hook === 'damage' || hook === 'check' || hook === 'save' || isUseActivity || isSkill || isTool);
		if (ac5e?.debug?.abilityOverrideTrace && change.key.toLowerCase().includes('abilityoverride')) {
			console.warn('AC5E TRACE setpieces.effectChangesTest.abilityOverrideGate', {
				hook,
				activityType: activity?.type ?? null,
				changeKey: change.key,
				changeValue: change.value,
				isUseActivity,
				isSkill,
				isTool,
				isAbilityOverride,
			});
		}
		const modifyHooks = isModifyAC || isModifyDC || isAbilityOverride;
		const isRange = change.key.toLowerCase().includes('.range');
		const isAttackRangeHook = isRange && (hook === 'attack' || (hook === 'use' && getActivityBaseType(activity) === 'attack'));
		const normalizedChangeValue = String(change.value ?? '').toLowerCase();
		const isGrantsKey = change.key.includes('grants');
		const dcActivityType = change.key.match(/\.(save|check)\.modifyDC$/)?.[1];
		if (dcActivityType) {
			if (hook !== 'use' || getActivityBaseType(activity) !== dcActivityType) return false;
			if (!change.key.includes('aura') && (isGrantsKey || actorType !== 'subject')) return false;
		}
		const hasHook = change.key.includes(hook) || isAll || isD20 || isConc || isDeath || isInit || isSkill || isTool || modifyHooks || isAttackRangeHook;
		if (!hasHook) return false;
		validateFlagKeywords({ rawValue: change.value, actorName: evalData?.effectActor?.name ?? evalData?.rollingActor?.name, effect, change, changeIndex, sandbox: evalData });
		const { actorType: resolvedActorType } = getActorAndModeType(change, !!auraTokenEvaluationData);
		const cadenceActorType = auraTokenEvaluationData ? 'aura' : (resolvedActorType ?? actorType);
		if (isAbilityOverride && !isGrantsKey && actorType !== 'subject') {
			if (ac5e?.debug?.abilityOverrideTrace) {
				console.warn('AC5E TRACE setpieces.effectChangesTest.abilityOverrideRejected', {
					reason: 'non-grants abilityOverride only allowed from subject effects',
					hook,
					changeKey: change.key,
					changeValue: change.value,
					actorType,
					resolvedActorType,
				});
			}
			return false;
		}
		if (normalizedChangeValue.includes('itemlimited')) {
			const limitedItem = effect.transfer && effect.parent instanceof Item ? effect.parent : evalData.originItem;
			const rollingItem = evalData.item;
			const matchesItem = limitedItem?.uuid && rollingItem?.uuid
				? limitedItem.uuid === rollingItem.uuid
				: !!limitedItem?.id && limitedItem.id === rollingItem?.id;
			if (!matchesItem) return false;
		}
		if (change.key.includes('aura') && auraTokenEvaluationData) {
			//isAura
			if (!(isModifyAC ? opponentToken : subjectToken)) return false;
			const auraToken = canvas.tokens.get(auraTokenEvaluationData.auraTokenId);
			if (auraTokenEvaluationData.auraTokenId === (isModifyAC ? opponentToken.id : subjectToken.id) && !normalizedChangeValue.includes('includeself')) return false;
			if (!friendOrFoe(auraToken, isModifyAC ? opponentToken : subjectToken, change.value)) return false;
			let radius = getBlacklistedKeysValue('radius', change.value);
			if (radius) {
				radius = bonusReplacements(radius, auraTokenEvaluationData, true, effect);
				if (!radius) return false;
				radius = Number(_ac5eSafeEval({ expression: `(${radius})`, sandbox: auraTokenEvaluationData, mode: 'formula', debug }));
				if (!Number.isFinite(radius) || !radius) return false;
			}
			const wallsBlock = normalizedChangeValue.includes('wallsblock') && 'sight';
			if (radius || wallsBlock) {
				const distanceTokenToAuraSource =
					!isModifyAC ?
						distanceToSource(auraToken, wallsBlock)
					:	distanceToTarget(auraToken, wallsBlock);
				if (!Number.isFinite(distanceTokenToAuraSource) || (radius && distanceTokenToAuraSource > radius)) return false;
				auraTokenEvaluationData.distanceTokenToAuraSource = distanceTokenToAuraSource;
			}
		} else if (change.key.includes('grants')) {
			//isGrants
			if (actorType === 'aura') return false;
			if (isModifyAC && actorType !== 'subject') return false;
			else if (actorType === 'subject' && !(isModifyAC || isModifyDC || isAbilityOverride)) return false;
			else if (actorType === 'opponent' && (isModifyDC || isAbilityOverride)) return false;
			if (!friendOrFoe(opponentToken, subjectToken, change.value)) return false;
		} else {
			//isSelf
			if (actorType === 'aura') return false;
			else if (actorType === 'opponent' && !(isModifyAC || isModifyDC)) return false;
			else if (actorType === 'subject' && isModifyAC) return false;
			if (!friendOrFoe(opponentToken, subjectToken, change.value)) return false;
		}
		const shouldProceedUses = handleUses({ actorType: cadenceActorType, change, effect, evalData, updateArrays, debug, hook, changeIndex, auraTokenUuid });
		if (!shouldProceedUses) return false;
		return true;
	};
	const getRequiredDamageTypes = (value) => {
		if (!value) return [];
		const requiredTypes = new Set();
		for (const rawPart of String(value).split(';')) {
			const part = String(rawPart ?? '').trim().toLowerCase();
			if (!part) continue;
			if (part.includes('=') || part.includes(':')) continue;
			const pathMatch = part.match(/^damagetypes\.(.+)$/i);
			if (pathMatch?.[1]) {
				const type = pathMatch[1].trim();
				if (damageTypeSet.has(type)) requiredTypes.add(type);
				continue;
			}
			if (!blacklist.has(part) && damageTypeSet.has(part)) requiredTypes.add(part);
		}
		return [...requiredTypes];
	};
	const getCustomName = (value) => {
		if (!value) return undefined;
		const match = String(value).match(/(?:^|;)\s*name\s*[:=]\s*([^;]+)/i);
		const name = match?.[1]?.trim();
		return name || undefined;
	};
	const getOptinId = (value) => getBlacklistedKeysValue('optinid', value).toLowerCase() || undefined;
	const getAddTo = (value) => {
		if (!value) return undefined;
		const match = String(value).match(/(?:^|;)\s*addto\s*[:=]\s*([^;]+)/i);
		return _parseAddToSpec(match?.[1]);
	};
	const getDescription = (value) => {
		if (!value) return undefined;
		const match = String(value).match(/(?:^|;)\s*description\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^;]*))/i);
		const raw = match?.[1] ?? match?.[2] ?? match?.[3];
		const description = raw?.trim();
		return description || undefined;
	};
	const getUsesCountTarget = (value) => {
		const usesRaw = getBlacklistedKeysValue('usescount', value);
		if (usesRaw) {
			const { target } = _parseUsesCountSpec(usesRaw);
			return _normalizeUsesCountTarget(target)?.toLowerCase() || undefined;
		}
		const updateRaw = getBlacklistedKeysValue('update', value);
		if (!updateRaw) return undefined;
		const { target } = _parseUpdateSpec(updateRaw);
		return _normalizeUsesCountTarget(target)?.toLowerCase() || undefined;
	};
	const getUsesCountAvailability = ({ usesCount, effect, evaluationData, debug }) => _getUsesCountAvailabilityData({ rawUsesCount: usesCount, effect, evalData: evaluationData, debug });
	const hasTransitAdvantageKeyword = (value) => {
		if (!value) return false;
		return /(?:^|;)\s*(?:hastransitadvantage|convertadvantage)\s*(?:;|$)/i.test(String(value));
	};
	const hasTransitDisadvantageKeyword = (value) => {
		if (!value) return false;
		return /(?:^|;)\s*(?:hastransitdisadvantage|convertdisadvantage)\s*(?:;|$)/i.test(String(value));
	};
	const hasCriticalStaticKeyword = (value) => {
		if (!value) return false;
		return /(?:^|;)\s*criticalstatic\s*(?:;|$)/i.test(String(value));
	};
	const normalizeEnforceMode = (value) => {
		if (value == null) return undefined;
		const normalized = String(value).trim().toLowerCase();
		if (!normalized) return undefined;
		if (normalized === 'adv' || normalized === 'advantage') return 'advantage';
		if (normalized === 'dis' || normalized === 'disadvantage') return 'disadvantage';
		if (normalized === 'normal' || normalized === 'norm') return 'normal';
		return undefined;
	};
	const getEnforceMode = (value) => normalizeEnforceMode(getBlacklistedKeysValue('enforcemode', value));
	const getPriorityValue = (value) => {
		const rawPriority = getBlacklistedKeysValue('priority', value);
		if (!rawPriority) return 0;
		const parsedPriority = Number(rawPriority);
		return Number.isFinite(parsedPriority) ? parsedPriority : 0;
	};
	const isHpUsesTarget = (target) => {
		if (!target) return false;
		return target === 'hp' || target.endsWith('.hp') || target.endsWith('attributes.hp.value') || target.endsWith('system.attributes.hp.value');
	};
	ac5eConfig.chanceRolls ??= {};
	const chanceRollCache = ac5eConfig.chanceRolls;
	const localizeText = (key, fallback) => {
		const localized = _localize(key);
		return localized === key ? fallback : localized;
	};
	const localizeTemplate = (key, data, fallback) => {
		if (game?.i18n?.has?.(key)) return game.i18n.format(key, data ?? {});
		return fallback;
	};
	const hookLabel = (hookType) => {
		if (hookType === 'attack') return localizeText('AC5E.OptinDescription.Roll.Attack', 'attack rolls');
		if (hookType === 'hitDie') return localizeText('AC5E.OptinDescription.Roll.HitDie', 'Hit Dice rolls');
		if (hookType === 'damage') return localizeText('AC5E.OptinDescription.Roll.Damage', 'damage rolls');
		if (hookType === 'check') return localizeText('AC5E.OptinDescription.Roll.Check', 'checks');
		if (hookType === 'save') return localizeText('AC5E.OptinDescription.Roll.Save', 'saving throws');
		return localizeText('AC5E.OptinDescription.Roll.Generic', 'rolls');
	};
	const formatSignedNumber = (value) => {
		const num = Number(value);
		if (Number.isFinite(num)) return num >= 0 ? `+${num}` : `${num}`;
		return String(value ?? '').trim();
	};
	const buildAutoDescription = ({ mode, hook, bonus, modifier, set, threshold, enforceMode }) => {
		const roll = hookLabel(hook);
		switch (mode) {
			case 'advantage':
				return localizeTemplate('AC5E.OptinDescription.GrantsAdvantage', { roll }, `Grants advantage on ${roll}`);
			case 'disadvantage':
				return localizeTemplate('AC5E.OptinDescription.ImposesDisadvantage', { roll }, `Imposes disadvantage on ${roll}`);
			case 'noAdvantage':
				return localizeTemplate('AC5E.OptinDescription.RemovesAdvantage', { roll }, `Removes advantage on ${roll}`);
			case 'noDisadvantage':
				return localizeTemplate('AC5E.OptinDescription.RemovesDisadvantage', { roll }, `Removes disadvantage on ${roll}`);
			case 'critical':
				return localizeText('AC5E.OptinDescription.ForcesCritical', 'Forces a critical hit');
			case 'noCritical':
				return localizeText('AC5E.OptinDescription.PreventsCritical', 'Prevents critical hits');
			case 'fail':
				return localizeTemplate('AC5E.OptinDescription.ForcesFailure', { roll }, `Forces automatic failure on ${roll}`);
			case 'fumble':
				return localizeText('AC5E.OptinDescription.ForcesFumble', 'Forces a fumble');
			case 'success':
				return localizeTemplate('AC5E.OptinDescription.ForcesSuccess', { roll }, `Forces automatic success on ${roll}`);
			case 'info':
				if (enforceMode === 'advantage') return localizeTemplate('AC5E.OptinDescription.ForcesAdvantage', { roll }, `Forces advantage on ${roll}`);
				if (enforceMode === 'disadvantage') return localizeTemplate('AC5E.OptinDescription.ForcesDisadvantage', { roll }, `Forces disadvantage on ${roll}`);
				if (enforceMode === 'normal') return localizeTemplate('AC5E.OptinDescription.ForcesNormal', { roll }, `Forces a normal roll on ${roll}`);
				return localizeTemplate('AC5E.OptinDescription.AppliesNonRollEffect', { roll }, `Applies a non-roll effect on ${roll}`);
			case 'bonus':
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsRollBonus', { roll, value: set }, `Sets ${roll} bonus to ${set}`);
				if (bonus !== undefined && bonus !== '')
					return localizeTemplate('AC5E.OptinDescription.AppliesRollBonus', { roll, value: formatSignedNumber(bonus) }, `Applies ${formatSignedNumber(bonus)} to ${roll}`);
				return localizeTemplate('AC5E.OptinDescription.ModifiesRollBonus', { roll }, `Modifies ${roll} bonus`);
			case 'targetADC':
				if (['save', 'check'].includes(hook)) {
					const dcLabel =
						hook === 'save' ? localizeText('AC5E.OptinDescription.DCLabel.Save', 'save DC')
						: localizeText('AC5E.OptinDescription.DCLabel.Check', 'check DC');
					if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsTargetSpecificDC', { dcLabel, value: set }, `Sets ${dcLabel} to ${set}`);
					if (bonus !== undefined && bonus !== '')
						return localizeTemplate('AC5E.OptinDescription.ModifiesTargetSpecificDCBy', { dcLabel, value: formatSignedNumber(bonus) }, `Modifies ${dcLabel} by ${formatSignedNumber(bonus)}`);
					return localizeTemplate('AC5E.OptinDescription.ModifiesTargetSpecificDC', { dcLabel }, `Modifies ${dcLabel}`);
				}
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsTargetAC', { value: set }, `Sets target AC to ${set}`);
				if (bonus !== undefined && bonus !== '')
					return localizeTemplate('AC5E.OptinDescription.ModifiesTargetACBy', { value: formatSignedNumber(bonus) }, `Modifies target AC by ${formatSignedNumber(bonus)}`);
				return localizeText('AC5E.OptinDescription.ModifiesTargetAC', 'Modifies target AC');
			case 'modifiers':
				if (typeof modifier === 'string') {
					const minMatch = modifier.match(/^min\s*(-?\d+(?:\.\d+)?)$/i);
					if (minMatch)
						return localizeTemplate('AC5E.OptinDescription.SetsMinimumDiceRoll', { value: minMatch[1] }, `Sets minimum dice roll result to ${minMatch[1]}`);
					const maxMatch = modifier.match(/^max\s*(-?\d+(?:\.\d+)?)$/i);
					if (maxMatch)
						return localizeTemplate('AC5E.OptinDescription.SetsMaximumDiceRoll', { value: maxMatch[1] }, `Sets maximum dice roll result to ${maxMatch[1]}`);
					return localizeTemplate('AC5E.OptinDescription.AppliesDiceRollModifierWithValue', { value: modifier }, `Applies dice roll modifier (${modifier})`);
				}
				return localizeText('AC5E.OptinDescription.AppliesDiceRollModifier', 'Applies dice roll modifier');
			case 'criticalThreshold':
				if (threshold !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsCriticalThreshold', { value: threshold }, `Sets critical threshold to ${threshold}`);
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsCriticalThreshold', { value: set }, `Sets critical threshold to ${set}`);
				return localizeText('AC5E.OptinDescription.ModifiesCriticalThreshold', 'Modifies critical threshold');
			case 'fumbleThreshold':
				if (threshold !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsFumbleThreshold', { value: threshold }, `Sets fumble threshold to ${threshold}`);
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.SetsFumbleThreshold', { value: set }, `Sets fumble threshold to ${set}`);
				return localizeText('AC5E.OptinDescription.ModifiesFumbleThreshold', 'Modifies fumble threshold');
			case 'extraDice':
				if (bonus !== undefined && bonus !== '') return localizeTemplate('AC5E.OptinDescription.AddsExtraDamageDiceWithValue', { value: bonus }, `Adds extra damage dice (${bonus})`);
				return localizeText('AC5E.OptinDescription.AddsExtraDamageDice', 'Adds extra damage dice');
			case 'typeOverride':
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.OverridesDamageTypeWithValue', { value: set }, `Overrides damage type (${set})`);
				return localizeText('AC5E.OptinDescription.OverridesDamageType', 'Overrides damage type');
			case 'abilityOverride':
				if (hook === 'attack' || hook === 'damage') {
					if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.OverridesAttackAbility', { value: set }, `Overrides attack ability (${String(set).toUpperCase()})`);
					return localizeText('AC5E.OptinDescription.OverridesAttackAbilityGeneric', 'Overrides attack ability');
				}
				if (hook === 'save' || hook === 'check') {
					if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.OverridesDcAbility', { value: set }, `Overrides Save/Check DC ability (${String(set).toUpperCase()})`);
					return localizeText('AC5E.OptinDescription.OverridesDcAbilityGeneric', 'Overrides Save/Check DC ability');
				}
				if (set !== undefined) return localizeTemplate('AC5E.OptinDescription.OverridesRollAbility', { value: set }, `Overrides roll ability (${String(set).toUpperCase()})`);
				return localizeText('AC5E.OptinDescription.OverridesRollAbilityGeneric', 'Overrides roll ability');
			case 'diceUpgrade':
				if (bonus !== undefined && bonus !== '') return localizeTemplate('AC5E.OptinDescription.UpgradesDamageDiceWithValue', { value: bonus }, `Upgrades damage dice (${bonus})`);
				return localizeText('AC5E.OptinDescription.UpgradesDamageDice', 'Upgrades damage dice');
			case 'diceDowngrade':
				if (bonus !== undefined && bonus !== '') return localizeTemplate('AC5E.OptinDescription.DowngradesDamageDiceWithValue', { value: bonus }, `Downgrades damage dice (${bonus})`);
				return localizeText('AC5E.OptinDescription.DowngradesDamageDice', 'Downgrades damage dice');
			case 'modifyDenomination':
				if (typeof bonus === 'string' && /^d\d+$/i.test(bonus)) return `Sets damage dice to ${bonus}`;
				if (bonus !== undefined && bonus !== '') return `Modifies damage dice (${bonus})`;
				return 'Modifies damage dice';
			case 'range':
				return localizeText('AC5E.OptinDescription.ModifiesAttackRange', 'Modifies attack range behavior');
			default:
				return undefined;
		}
	};
	const parseBooleanValue = (raw) => {
		if (raw === undefined || raw === null) return undefined;
		const normalized = String(raw).trim().toLowerCase();
		if (!normalized.length) return true;
		if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
		if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
		return undefined;
	};
	const parseRangeComponent = ({ expression, evaluationData, effect, isAura, debug }) => {
		if (expression === undefined || expression === null) return undefined;
		const raw = String(expression).trim();
		if (!raw.length) return undefined;
		const operation = /^[+-]/.test(raw) ? 'delta' : 'set';
		const replacement = bonusReplacements(raw, evaluationData, isAura, effect);
		let evaluated = _ac5eSafeEval({ expression: `(${replacement})`, sandbox: evaluationData, mode: 'formula', debug });
		if (!Number.isFinite(Number(evaluated))) evaluated = evalDiceExpression(evaluated);
		const value = Number(evaluated);
		if (!Number.isFinite(value)) return undefined;
		return { operation, value };
	};
	const parseRangeToggle = ({ expression, evaluationData, effect, isAura, debug }) => {
		if (expression === undefined || expression === null) return undefined;
		const raw = String(expression).trim();
		if (!raw.length) return undefined;
		const direct = parseBooleanValue(raw);
		if (direct !== undefined) return direct;
		const replacement = bonusReplacements(raw, evaluationData, isAura, effect);
		let evaluated = _ac5eSafeEval({ expression: replacement, sandbox: evaluationData, mode: 'condition', debug });
		const conditionBoolean = parseBooleanValue(evaluated);
		if (conditionBoolean !== undefined) return conditionBoolean;
		const conditionNumeric = Number(evaluated);
		if (Number.isFinite(conditionNumeric)) return conditionNumeric !== 0;
		evaluated = _ac5eSafeEval({ expression: replacement, sandbox: evaluationData, mode: 'formula', debug });
		if (!Number.isFinite(Number(evaluated))) evaluated = evalDiceExpression(evaluated);
		const numeric = Number(evaluated);
		if (Number.isFinite(numeric)) return numeric !== 0;
		return parseBooleanValue(evaluated);
	};
	const getRangeKeyedValue = (value, ...keys) => {
		for (const key of keys) {
			const match = getBlacklistedKeysValue(key, value);
			if (match) return match;
		}
		return '';
	};
	const hasStandaloneRangeKeyword = (value, keyword) => new RegExp(`(?:^|;)\\s*${keyword}\\s*(?:;|$)`, 'i').test(String(value ?? ''));
	const parseRangeData = ({ key, value, evaluationData, effect, isAura, debug }) => {
		const lowerKey = String(key ?? '').toLowerCase();
		const explicitMatch = lowerKey.match(
			/\.range\.(short|long|reach|bonus|longdisadvantage|nolongdisadvantage|nearbyfoes|nonearbyfoes|nearbyfoedisadvantage|nonearbyfoedisadvantage|fail|outofrangefail|nofail|nooutofrangefail)$/i,
		);
		const explicitValue =
			String(value ?? '')
				.split(';')
				.map((v) => v.trim())
				.find((v) => v && !v.includes('=') && !v.includes(':')) ??
			String(value ?? '')
				.split(';')[0]
				?.trim() ??
			'';
		const rangeData = {};
		const explicitKey = explicitMatch?.[1] ?? '';
		const shortRaw = explicitKey === 'short' ? explicitValue : getRangeKeyedValue(value, 'short');
		const longRaw = explicitKey === 'long' ? explicitValue : getRangeKeyedValue(value, 'long');
		const reachRaw = explicitKey === 'reach' ? explicitValue : getRangeKeyedValue(value, 'reach');
		const bonusRaw = explicitKey === 'bonus' ? explicitValue : getRangeKeyedValue(value, 'bonus');
		const longDisRaw = explicitKey === 'longdisadvantage' ? explicitValue : getRangeKeyedValue(value, 'longDisadvantage');
		const noLongRaw = explicitKey === 'nolongdisadvantage' ? explicitValue : getRangeKeyedValue(value, 'noLongDisadvantage');
		const nearbyDisRaw = explicitKey === 'nearbyfoedisadvantage' || explicitKey === 'nearbyfoes' ? explicitValue : getRangeKeyedValue(value, 'nearbyFoeDisadvantage', 'nearbyFoes');
		const noNearbyDisRaw = explicitKey === 'nonearbyfoedisadvantage' || explicitKey === 'nonearbyfoes' ? explicitValue : getRangeKeyedValue(value, 'noNearbyFoeDisadvantage', 'noNearbyFoes');
		const failRaw = explicitKey === 'fail' || explicitKey === 'outofrangefail' ? explicitValue : getRangeKeyedValue(value, 'fail', 'outOfRangeFail');
		const noFailRaw = explicitKey === 'nofail' || explicitKey === 'nooutofrangefail' ? explicitValue : getRangeKeyedValue(value, 'noFail', 'noOutOfRangeFail');
		if (shortRaw) rangeData.short = parseRangeComponent({ expression: shortRaw, evaluationData, effect, isAura, debug });
		if (longRaw) rangeData.long = parseRangeComponent({ expression: longRaw, evaluationData, effect, isAura, debug });
		if (reachRaw) rangeData.reach = parseRangeComponent({ expression: reachRaw, evaluationData, effect, isAura, debug });
		if (bonusRaw) rangeData.bonus = parseRangeComponent({ expression: bonusRaw, evaluationData, effect, isAura, debug });
		let longDisadvantage = parseRangeToggle({ expression: longDisRaw, evaluationData, effect, isAura, debug });
		let noLongDisadvantage = parseRangeToggle({ expression: noLongRaw, evaluationData, effect, isAura, debug });
		if (longDisadvantage === undefined && explicitKey === 'longdisadvantage') longDisadvantage = true;
		if (noLongDisadvantage === undefined && explicitKey === 'nolongdisadvantage') noLongDisadvantage = true;
		if (longDisadvantage === undefined && hasStandaloneRangeKeyword(value, 'longdisadvantage')) longDisadvantage = true;
		if (noLongDisadvantage === undefined && hasStandaloneRangeKeyword(value, 'nolongdisadvantage')) noLongDisadvantage = true;
		if (longDisadvantage === undefined && typeof noLongDisadvantage === 'boolean') longDisadvantage = !noLongDisadvantage;
		if (typeof noLongDisadvantage === 'boolean') rangeData.noLongDisadvantage = noLongDisadvantage;
		if (typeof longDisadvantage === 'boolean') rangeData.longDisadvantage = longDisadvantage;

		let nearbyFoeDisadvantage = parseRangeToggle({ expression: nearbyDisRaw, evaluationData, effect, isAura, debug });
		let noNearbyFoeDisadvantage = parseRangeToggle({ expression: noNearbyDisRaw, evaluationData, effect, isAura, debug });
		if (nearbyFoeDisadvantage === undefined && (explicitKey === 'nearbyfoedisadvantage' || explicitKey === 'nearbyfoes')) nearbyFoeDisadvantage = true;
		if (noNearbyFoeDisadvantage === undefined && (explicitKey === 'nonearbyfoedisadvantage' || explicitKey === 'nonearbyfoes')) noNearbyFoeDisadvantage = true;
		if (nearbyFoeDisadvantage === undefined && (hasStandaloneRangeKeyword(value, 'nearbyfoedisadvantage') || hasStandaloneRangeKeyword(value, 'nearbyfoes'))) nearbyFoeDisadvantage = true;
		if (noNearbyFoeDisadvantage === undefined && (hasStandaloneRangeKeyword(value, 'nonearbyfoedisadvantage') || hasStandaloneRangeKeyword(value, 'nonearbyfoes'))) noNearbyFoeDisadvantage = true;
		if (nearbyFoeDisadvantage === undefined && typeof noNearbyFoeDisadvantage === 'boolean') nearbyFoeDisadvantage = !noNearbyFoeDisadvantage;
		if (typeof nearbyFoeDisadvantage === 'boolean') rangeData.nearbyFoeDisadvantage = nearbyFoeDisadvantage;
		if (typeof noNearbyFoeDisadvantage === 'boolean') rangeData.noNearbyFoeDisadvantage = noNearbyFoeDisadvantage;

		let fail = parseRangeToggle({ expression: failRaw, evaluationData, effect, isAura, debug });
		let noFail = parseRangeToggle({ expression: noFailRaw, evaluationData, effect, isAura, debug });
		if (fail === undefined && (explicitKey === 'fail' || explicitKey === 'outofrangefail')) fail = true;
		if (noFail === undefined && (explicitKey === 'nofail' || explicitKey === 'nooutofrangefail')) noFail = true;
		if (fail === undefined && (hasStandaloneRangeKeyword(value, 'fail') || hasStandaloneRangeKeyword(value, 'outofrangefail'))) fail = true;
		if (noFail === undefined && (hasStandaloneRangeKeyword(value, 'nofail') || hasStandaloneRangeKeyword(value, 'nooutofrangefail'))) noFail = true;
		if (fail === undefined && typeof noFail === 'boolean') fail = !noFail;
		if (typeof fail === 'boolean') rangeData.outOfRangeFail = fail;
		if (typeof noFail === 'boolean') rangeData.noOutOfRangeFail = noFail;
		if (ac5e?.debug?.range && Object.keys(rangeData).length) {
			console.log(
				'AC5E range.parse',
				JSON.stringify({
					key,
					value,
					effect: effect?.name ?? effect?.id ?? effect?.uuid,
					rangeData,
				}),
			);
		}
		return rangeData;
	};
	const buildResolvedEntryLabel = ({ effectName, customName, usesOverride, auraName } = {}) => {
		const overrideLabelName = typeof usesOverride?.labelName === 'string' ? usesOverride.labelName.trim() : '';
		const baseName = customName || overrideLabelName || effectName;
		const auraBase = auraName ? `${baseName} - Aura (${auraName})` : baseName;
		return appendLabelSuffix(auraBase, usesOverride?.labelSuffix);
	};
	const applyIndexLabels = (entry, existing) => {
		if (entry.customName) return;
		const sameUnnamed = existing.filter((e) => !e.customName);
		if (!sameUnnamed.length) return;
		const updateIndexLabel = (target) => {
			if (target.customName) return;
			if (target.label?.includes('#')) return;
			const indexValue = Number.isInteger(target.changeIndex) ? target.changeIndex : undefined;
			if (indexValue === undefined) return;
			target.label = `${target.label} #${indexValue}`;
			target.index = indexValue;
		};
		sameUnnamed.forEach((e) => updateIndexLabel(e));
		updateIndexLabel(entry);
	};
	const resolveForcedD20Mode = (entries = []) => {
		const normalizedEntries = Array.isArray(entries) ? entries : [];
		let winner = null;
		for (const entry of normalizedEntries) {
			const enforceMode = entry?.enforceMode;
			if (!enforceMode) continue;
			const priority = Number(entry?.priority);
			const sortPriority = Number.isFinite(priority) ? priority : 0;
			if (!winner || sortPriority >= winner.priority) winner = { mode: enforceMode, priority: sortPriority };
		}
		return winner?.mode ?? null;
	};
	const countEntries = (entries) => entries?.length ?? 0;
	const getValidFlagsBySideAndMode = (actorType, mode) =>
		_filterOptinEntries(
			validFlags.filter((entry) => entry?.actorType === actorType && entry?.mode === mode),
			ac5eConfig?.optinSelected,
		);
	const getTransientRollStateFromValidFlags = () => {
		const subjectAdvantage = [..._filterOptinEntries(ac5eConfig?.subject?.advantage ?? [], ac5eConfig?.optinSelected), ...getValidFlagsBySideAndMode('subject', 'advantage')];
		const opponentAdvantage = [..._filterOptinEntries(ac5eConfig?.opponent?.advantage ?? [], ac5eConfig?.optinSelected), ...getValidFlagsBySideAndMode('opponent', 'advantage')];
		const subjectDisadvantage = [
			..._filterOptinEntries(ac5eConfig?.subject?.disadvantage ?? [], ac5eConfig?.optinSelected),
			...getValidFlagsBySideAndMode('subject', 'disadvantage'),
		];
		const opponentDisadvantage = [
			..._filterOptinEntries(ac5eConfig?.opponent?.disadvantage ?? [], ac5eConfig?.optinSelected),
			...getValidFlagsBySideAndMode('opponent', 'disadvantage'),
		];
		const hasAdvantageSources =
			(subjectAdvantage.length || opponentAdvantage.length) ||
			countEntries(ac5eConfig?.subject?.advantageNames) || countEntries(ac5eConfig?.opponent?.advantageNames);
		const hasDisadvantageSources =
			(subjectDisadvantage.length || opponentDisadvantage.length) ||
			countEntries(ac5eConfig?.subject?.disadvantageNames) || countEntries(ac5eConfig?.opponent?.disadvantageNames);
		return getNativeD20SourceState(ac5eConfig, {
			hasTransitAdvantage: hasAdvantageSources,
			hasTransitDisadvantage: hasDisadvantageSources,
		});
	};
	const getEnforcedD20ModeFromValidFlags = () => {
		if (hook === 'damage') return null;
		const transientRollState = getTransientRollStateFromValidFlags();
		const infoEntries = _filterOptinEntries(
			[
				..._filterOptinEntries(ac5eConfig?.subject?.info ?? [], ac5eConfig?.optinSelected),
				..._filterOptinEntries(ac5eConfig?.opponent?.info ?? [], ac5eConfig?.optinSelected),
				...getValidFlagsBySideAndMode('subject', 'info'),
				...getValidFlagsBySideAndMode('opponent', 'info'),
			],
			ac5eConfig?.optinSelected,
		).filter((entry) => entry && typeof entry === 'object' && _entryMatchesTransientState(entry, ac5eConfig, transientRollState));
		return resolveForcedD20Mode(infoEntries);
	};
	const isSuppressedByEnforcedD20Mode = (entry, enforcedD20Mode) => {
		if (!enforcedD20Mode || hook === 'damage') return false;
		return ['advantage', 'disadvantage', 'noAdvantage', 'noDisadvantage'].includes(String(entry?.mode ?? ''));
	};

	const updateArrays = {
		activityUpdates: [],
		activityUpdatesGM: [],
		actorUpdates: [],
		actorUpdatesGM: [],
		effectDeletions: [],
		effectDeletionsGM: [],
		effectUpdates: [],
		effectUpdatesGM: [],
		itemUpdates: [],
		itemUpdatesGM: [],
		pendingUses: [],
		usesOverrides: {},
	};
	const getEffectDescriptionFallback = (effect) => {
		const text = typeof effect?.description === 'string' ? effect.description.trim() : '';
		return text || undefined;
	};
	const normalizeDescriptionValue = (value, fallbackDescription) => {
		if (typeof value !== 'string') return undefined;
		const trimmed = value.trim();
		if (!trimmed) return undefined;
		if (trimmed.toLowerCase() === 'effectdescription') return fallbackDescription;
		return trimmed;
	};
	const resolveDescription = (baseDescription, overrideDescription, fallbackDescription) => {
		const normalizedBase = normalizeDescriptionValue(baseDescription, fallbackDescription);
		if (normalizedBase) return normalizedBase;
		const normalizedOverride = normalizeDescriptionValue(overrideDescription, fallbackDescription);
		if (normalizedOverride) return normalizedOverride;
		return fallbackDescription;
	};
	const appendLabelSuffix = (baseLabel, suffix) => {
		if (typeof suffix !== 'string') return baseLabel;
		const trimmed = suffix.trim();
		if (!trimmed) return baseLabel;
		return `${baseLabel}: ${trimmed}`;
	};
	const getUsesOverride = ({ entryId, effect, changeIndex, hookType }) => {
		const overrides = updateArrays.usesOverrides ?? {};
		const baseId = `${effect.uuid ?? effect.id}:${changeIndex}:${hookType}`;
		return overrides[entryId] ?? overrides[baseId] ?? null;
	};
	const getValuesToEvaluate = ({ value, mode, bonus, effect }) => {
		let valuesToEvaluate = String(value ?? '')
			.split(';')
			.map((v) => v.trim())
			.map((v) => {
				if (!v) return '';
				const [key] = v.split(/[:=]/).map((s) => s.trim());
				const normalizedKey = key.toLowerCase();
				return blacklist.has(normalizedKey) ? '' : v;
			})
			.filter(Boolean)
			.join(';');
		if (!valuesToEvaluate) valuesToEvaluate = mode === 'bonus' && !bonus ? 'false' : 'true';
		if (valuesToEvaluate.includes('effectOriginTokenId')) valuesToEvaluate = valuesToEvaluate.replaceAll('effectOriginTokenId', `"${_getEffectOriginToken(effect, 'id')}"`);
		return valuesToEvaluate;
	};
	const getNumericCandidates = (...values) =>
		values
			.map((value) => Number(value))
			.filter((value) => Number.isFinite(value));
	const getStableBaseValueForEntry = ({ mode, hook, sandbox }) => {
		const ac5eConfig = sandbox?.ac5eConfig ?? {};
		const preConfig = ac5eConfig?.preAC5eConfig ?? {};
		const frozenTarget = preConfig?.frozenD20Baseline?.target ?? {};
		if (mode === 'targetADC') {
			if (hook === 'attack' || hook === 'damage') {
				const targetAcs = Array.isArray(ac5eConfig?.options?.targets) ? ac5eConfig.options.targets.map((target) => target?.ac) : [];
				const candidates = getNumericCandidates(
					ac5eConfig?.optinBaseTargetADCValue,
					ac5eConfig?.initialTargetADC,
					preConfig?.baseRoll0Options?.target,
					preConfig?.baseConfigTarget,
					frozenTarget?.value,
					...targetAcs,
				);
				return candidates.length ? Math.min(...candidates) : 10;
			}
			const candidates = getNumericCandidates(
				ac5eConfig?.optinBaseTargetADCValue,
				ac5eConfig?.initialTargetADC,
				ac5eConfig?.useConfig?.initialTargetADC,
				preConfig?.baseRoll0Options?.target,
				preConfig?.baseConfigTarget,
				frozenTarget?.value,
			);
			return candidates.length ? candidates[0] : 10;
		}
		if (mode === 'criticalThreshold') {
			const candidates = getNumericCandidates(
				frozenTarget?.criticalSuccess,
				preConfig?.baseRoll0Options?.criticalSuccess,
				ac5eConfig?.initialCritThreshold,
			);
			return candidates.length ? candidates[0] : 20;
		}
		if (mode === 'fumbleThreshold') {
			const candidates = getNumericCandidates(
				frozenTarget?.criticalFailure,
				preConfig?.baseRoll0Options?.criticalFailure,
				ac5eConfig?.initialFumbleThreshold,
			);
			return candidates.length ? candidates[0] : 1;
		}
		return undefined;
	};
	const buildValidFlagEntry = ({ change, changeIndex, effect, hook, sandbox, isAura = false, auraToken = null, sourceActor = null, sourceNameFallback = '' }) => {
		const { actorType, mode } = getActorAndModeType(change, isAura);
		if (!actorType || !mode) return null;
		if (mode === 'range' && /\.attack\.range$/i.test(String(change?.key ?? ''))) {
			const canonicalKey = String(change.key).replace(/\.attack\.range$/i, '.range.overrides');
			warnCompatibilityAlias({
				effect,
				change,
				changeIndex,
				alias: change.key,
				canonical: canonicalKey,
			});
		}
		const debug = { effectUuid: effect.uuid, changeKey: change.key, changeValue: change.value };
		const entryId =
			isAura && auraToken?.document?.uuid ? `${effect.uuid ?? effect.id}:${changeIndex}:${hook}:aura:${auraToken.document.uuid}` : `${effect.uuid ?? effect.id}:${changeIndex}:${hook}:${actorType}`;
		const optinId = getOptinId(change.value);
		if (optinId) {
			const selection = _getOptinSelectionValueById(sandbox, entryId, optinId);
			sandbox.optinSelected ??= {};
			sandbox.optinSelected[optinId] = _isOptinSelectionActive(selection);
			if (selection !== null && sandbox.ac5eConfig?.optinSelected) sandbox.ac5eConfig.optinSelected[optinId] = selection;
		}
		const usesOverride = getUsesOverride({ entryId, effect, changeIndex, hookType: hook });
		const scopedSandbox = sandbox && typeof sandbox === 'object' ? Object.defineProperties({}, Object.getOwnPropertyDescriptors(sandbox)) : sandbox;
		const baseValue = getStableBaseValueForEntry({ mode, hook, sandbox });
		if (scopedSandbox && typeof scopedSandbox === 'object') scopedSandbox.baseValue = baseValue === undefined ? 0 : baseValue;
		if (settings.debug || ac5e.logEvaluationData) {
			console.log(`AC5E logging evaluation data for effect change "${change.key}" on hook "${hook}":`, {
				effectUuid: effect.uuid,
				changeIndex,
				actorType,
				evaluationData: _createEvaluationSandboxLogSnapshot(scopedSandbox),
			});
		}
		const { bonus, modifier, set, threshold, chance } = preEvaluateExpression({
			value: change.value,
			mode,
			hook,
			effect,
			evaluationData: scopedSandbox,
			isAura,
			debug,
			chanceCache: chanceRollCache,
			chanceKey: entryId,
		});
		const forceOptin = !!usesOverride?.forceOptin;
		const normalizedChangeValue = String(change.value ?? '').toLowerCase();
		const optin = /(?:^|[;|])\s*optin\s*(?:$|[;|])/i.test(normalizedChangeValue) || forceOptin;
		const preselected = optin && /(?:^|[;|])\s*preselected\s*(?:$|[;|])/i.test(normalizedChangeValue);
		const cadence = _extractCadenceFromValue(change.value);
		const priority = getPriorityValue(change.value);
		const customName = getCustomName(change.value);
		const requiredDamageTypes = getRequiredDamageTypes(change.value);
		const addTo = getAddTo(change.value);
		const usesCountTarget = getUsesCountTarget(change.value);
		const requiresTransitAdvantage = hasTransitAdvantageKeyword(change.value);
		const requiresTransitDisadvantage = hasTransitDisadvantageKeyword(change.value);
		const criticalStatic = (mode === 'extraDice' || mode === 'bonus') && hasCriticalStaticKeyword(change.value);
		const enforceMode = mode === 'info' ? getEnforceMode(change.value) : undefined;
		const autoDescriptionHook = hook === 'use' && ['attack', 'check', 'damage', 'save'].includes(getActivityBaseType(activity)) ? getActivityBaseType(activity) : hook;
		const description = resolveDescription(getDescription(change.value), usesOverride?.description, getEffectDescriptionFallback(effect));
		const autoDescription =
			!description && (optin || usesOverride?.forceDescription) ?
				buildAutoDescription({ mode, hook: autoDescriptionHook, bonus, modifier, set, threshold, enforceMode })
			:	undefined;
		const valuesToEvaluate = getValuesToEvaluate({ value: change.value, mode, bonus, effect });
		const evaluation = getMode({ value: valuesToEvaluate, sandbox: scopedSandbox, debug }) && (!chance?.enabled || chance.triggered);
		const label = buildResolvedEntryLabel({ effectName: effect.name, customName, usesOverride, auraName: isAura ? auraToken?.name : undefined });
		const usesCount = getBlacklistedKeysValue('usescount', change.value);
		const rawUpdate = getBlacklistedKeysValue('update', change.value);
		const parsedUpdate = rawUpdate ? _parseUpdateSpec(rawUpdate) : null;
		const parsedUsesCount = _parseUsesCountSpec(usesCount);
		const scaling = parsedUsesCount.scaling;
		const usesCountAvailability = getUsesCountAvailability({ usesCount, effect, evaluationData: sandbox, debug });
		const entry = {
			id: entryId,
			name: effect.name,
			label,
			customName,
			description,
			autoDescription,
			actorType,
			target: actorType,
			hook,
			mode,
			bonus,
			modifier,
			set,
			threshold,
			baseValue,
			chance,
			evaluation,
			optin,
			preselected,
			optinId,
			forceOptin,
			cadence,
			priority,
			criticalStatic,
			enforceMode,
			cancel: mode === 'info' && /(?:^|[;|])\s*cancel\s*(?:$|[;|])/i.test(change.value),
			requiredDamageTypes,
			addTo,
			usesCount,
			recover: normalizedChangeValue.includes('recover'),
			scaling,
			usesCountTarget,
			updateTarget: parsedUpdate?.target?.trim() || undefined,
			updateValue: parsedUpdate?.value?.trim() || undefined,
			updateOp: parsedUpdate?.op || undefined,
			usesCountHp: isHpUsesTarget(usesCountTarget),
			usesCountAvailable: usesCountAvailability.available,
			usesCountMissing: usesCountAvailability.missing,
			spellSlotChoices: usesCountAvailability.spellSlotChoices,
			requiresTransitAdvantage,
			requiresTransitDisadvantage,
			changeIndex,
			effectUuid: effect.uuid,
			changeKey: change.key,
			sourceActorId: sourceActor?.id ?? null,
			sourceActorName: sourceActor?.name ?? sourceNameFallback,
			permissionSourceActorId: typeof usesOverride?.permissionSourceActorId === 'string' ? usesOverride.permissionSourceActorId : null,
			permissionSourceActorName: typeof usesOverride?.permissionSourceActorName === 'string' ? usesOverride.permissionSourceActorName : '',
		};
		if (isAura) {
			entry.isAura = true;
			entry.auraUuid = effect.uuid;
			entry.auraTokenUuid = auraToken?.document?.uuid;
			entry.distance = _getDistance(auraToken, subjectToken);
		}
		if (mode === 'range') entry.range = parseRangeData({ key: change.key, value: change.value, evaluationData: sandbox, effect, isAura, debug });
		return entry;
	};
	const processEffectChange = ({ change, changeIndex, effect, hook, sandbox, actorType, token = null, isAura = false, auraToken = null, sourceActor = null, sourceNameFallback = '' }) => {
		const normalizedChange = _rewriteLegacyGrantsModifyDCChange(change);
		if (/\.damage\.(?:diceupgrade|dicedowngrade)\b/i.test(normalizedChange?.key ?? '')) {
			foundry.utils.logCompatibilityWarning('AC5E: damage.diceUpgrade and damage.diceDowngrade are deprecated. Use damage.modifyDenomination instead.', {
				since: '14.533.13',
				until: '6.1',
				once: true,
			});
		}
		const effectSandbox = _withEffectOriginEvaluationData(sandbox, effect);
		globalThis?.[Constants.MODULE_NAME_SHORT]?.contextKeywords?.applyToSandbox?.(effectSandbox);
		globalThis?.[Constants.MODULE_NAME_SHORT]?.usageRules?.applyToSandbox?.(effectSandbox);
		try {
			Hooks.callAll(`ac5e.sandboxReady.${effect.id}`, {
				effectSandbox,
				context: {
					hook,
					changeIndex,
					effect: effect.uuid,
					isAura,
					user: game.user.id,
					changeKey: normalizedChange?.key ?? null,
					expression: normalizedChange?.value,
				},
			});
		} catch (err) {
			if (settings.debug || ac5e?.debug?.sandboxReadyTrace) console.warn('AC5E sandboxReady hook failed', err);
		}
		if (hasUnavailableDistanceFields(normalizedChange.value, effectSandbox)) return;
		if (
			!effectChangesTest({
				token,
				change: normalizedChange,
				actorType,
				hook,
				effect,
				updateArrays,
				evaluationData: isAura ? undefined : effectSandbox,
				auraTokenEvaluationData: isAura ? effectSandbox : undefined,
				changeIndex,
				auraTokenUuid: auraToken?.document?.uuid,
			})
		)
			return;
		const entry = buildValidFlagEntry({ change: normalizedChange, changeIndex, effect, hook, sandbox: effectSandbox, isAura, auraToken, sourceActor, sourceNameFallback });
		if (!entry?.evaluation) return;
		const normalizedChangeValue = String(normalizedChange.value ?? '').toLowerCase();
		if (isAura && normalizedChangeValue.includes('singleaura')) {
			const wallsBlock = normalizedChangeValue.includes('wallsblock') && 'sight';
			const sameAuras = validFlags.filter((existing) => existing.isAura && existing.name === effect.name);
			if (sameAuras.length) {
				const distance = _getDistance(auraToken, subjectToken, false, true, wallsBlock);
				const bonus = Number(entry.bonus);
				for (const aura of sameAuras) {
					const auraBonus = Number(aura.bonus);
					const comparableBonuses = Number.isFinite(auraBonus) && Number.isFinite(bonus);
					const replaceAura = comparableBonuses && auraBonus !== bonus
						? bonus > auraBonus
						: (Number.isFinite(auraBonus) || Number.isFinite(bonus)) && distance < aura.distance;
					if (!replaceAura) return;
				}
				for (const aura of sameAuras) validFlags.splice(validFlags.indexOf(aura), 1);
			}
		}
		const sameType = validFlags.filter((existing) => existing.effectUuid === effect.uuid && existing.hook === hook && existing.mode === entry.mode);
		applyIndexLabels(entry, sameType);
		pushUniqueValidFlag(entry);
	};
	const processAppliedEffects = ({ effects, hook, sandbox, actorType, token = null, isAura = false, auraToken = null, sourceActor = null, sourceNameFallback = '' }) => {
		effects?.forEach((effect) => {
			effect.system.changes.forEach((change, changeIndex) => {
				processEffectChange({ change, changeIndex, effect, hook, sandbox, actorType, token, isAura, auraToken, sourceActor, sourceNameFallback });
			});
		});
	};
	// const placeablesWithRelevantAuras = {};
	const sourceTokenDocument = getTokenDocument(evaluationData.tokenUuid);
	const targetTokenDocument = getTokenDocument(evaluationData.opponentUuid);
	(canvas?.tokens?.placeables ?? []).filter((token) => {
		if (!token.actor) return false;
		// if (token.actor.items.getName(_localize('AC5E.Items.AuraOfProtection'))) {
		// }
		//const distanceTokenToAuraSource = distanceToSource(token, false);
		const currentCombatant = game.combat?.active ? game.combat.combatant?.tokenId : null;
		const auraTokenEvaluationData = Object.assign(Object.defineProperties({}, Object.getOwnPropertyDescriptors(evaluationData)), {
			auraActor: _ac5eActorRollData(token),
			isAuraSourceTurn: currentCombatant === token?.id,
			auraTokenId: token.id,
		});
		_defineAuraDistances(auraTokenEvaluationData, token.document, sourceTokenDocument, targetTokenDocument);
		auraTokenEvaluationData.effectActor = auraTokenEvaluationData.auraActor;
		processAppliedEffects({
			effects: token.actor.appliedEffects,
			hook,
			sandbox: auraTokenEvaluationData,
			actorType: 'aura',
			isAura: true,
			auraToken: token,
			sourceActor: token.actor,
			sourceNameFallback: token?.name ?? '',
		});
	});
	if (evaluationData.auraActor) delete evaluationData.distanceTokenToAuraSource; //might be added in the data and we want it gone if not needed
	if (evaluationData.effectActor) delete evaluationData.effectActor;
	evaluationData.effectActor = evaluationData.rollingActor;
	evaluationData.nonEffectActor = evaluationData.opponentActor;
	processAppliedEffects({
		effects: subject?.appliedEffects,
		hook,
		sandbox: evaluationData,
		actorType: 'subject',
		token: subjectToken,
		sourceActor: subject,
	});
	if (evaluationData.effectActor) delete evaluationData.effectActor;
	if (evaluationData.nonEffectActor) delete evaluationData.nonEffectActor;
	if (opponent) {
		evaluationData.effectActor = evaluationData.opponentActor;
		evaluationData.nonEffectActor = evaluationData.rollingActor;
		processAppliedEffects({
			effects: opponent.appliedEffects,
			hook,
			sandbox: evaluationData,
			actorType: 'opponent',
			token: opponentToken,
			sourceActor: opponent,
		});
	}

	for (const rule of usageRules) {
		const ruleScope = typeof rule?.scope === 'string'
			? rule.scope.trim().toLowerCase()
			: 'effect';
		if (!['universal', 'item', 'actor', 'effect'].includes(ruleScope)) continue;
		const scopedName = typeof rule?.scopedName === 'string' ? rule.scopedName.trim() : '';
		if (ruleScope !== 'universal') {
			const scopedNameLower = scopedName.toLowerCase();
			if (!scopedNameLower) continue;
			const itemNames = [
				activity?.item?.name,
				item?.name,
				evaluationData?.item?.name,
				evaluationData?.originItem?.name,
			]
				.filter((value) => typeof value === 'string' && value.trim())
				.map((value) => value.trim().toLowerCase());
			const actorNames = [
				subject?.name,
				opponent?.name,
				evaluationData?.rollingActor?.name,
				evaluationData?.opponentActor?.name,
				evaluationData?.auraActor?.name,
				evaluationData?.effectActor?.name,
				evaluationData?.nonEffectActor?.name,
				evaluationData?.effectOriginActor?.name,
			]
				.filter((value) => typeof value === 'string' && value.trim())
				.map((value) => value.trim().toLowerCase());
			const effectNames = [
				...(Array.isArray(subject?.appliedEffects) ? subject.appliedEffects : []),
				...(Array.isArray(opponent?.appliedEffects) ? opponent.appliedEffects : []),
			]
				.map((entry) => (typeof entry?.name === 'string' ? entry.name.trim().toLowerCase() : ''))
				.filter(Boolean);
			const matchesScopedName =
				ruleScope === 'item' ? itemNames.includes(scopedNameLower)
				: ruleScope === 'actor' ? actorNames.includes(scopedNameLower)
				: effectNames.includes(scopedNameLower);
			if (!matchesScopedName) continue;
		}
		const sourceUuid =
			typeof rule?.effectUuid === 'string' ? rule.effectUuid.trim()
			: typeof rule?.sourceUuid === 'string' ? rule.sourceUuid.trim()
			: '';
		const sourceDoc = sourceUuid ? _safeFromUuidSync(sourceUuid) : null;
		if (sourceDoc?.documentName === 'Scene') {
			const currentSceneId = subjectToken?.scene?.id ?? opponentToken?.scene?.id ?? game?.combat?.scene?.id ?? canvas?.scene?.id ?? null;
			if (!currentSceneId || sourceDoc.id !== currentSceneId) continue;
		}
		const ruleHook = String(rule?.hook ?? '*')
			.trim()
			.toLowerCase();
		const hookMatches = (() => {
			if (!ruleHook || ruleHook === '*' || ruleHook === 'all') return true;
			if (ruleHook === hook) return true;
			if (ruleHook === 'd20') return ['attack', 'check', 'save', 'initiative'].includes(hook);
			if (ruleHook === 'checks' || ruleHook === 'check') return hook === 'check';
			if (ruleHook === 'saves' || ruleHook === 'save') return hook === 'save';
			if (ruleHook === 'skills' || ruleHook === 'skill') return hook === 'check' && !!skill;
			if (ruleHook === 'tools' || ruleHook === 'tool') return hook === 'check' && Boolean(tool);
			if (ruleHook === 'concentration' || ruleHook === 'conc') return hook === 'save' && Boolean(isConcentration);
			if (ruleHook === 'death' || ruleHook === 'deathsave' || ruleHook === 'death-save') return hook === 'save' && Boolean(isDeathSave);
			if (ruleHook === 'initiative' || ruleHook === 'init') return hook === 'check' && Boolean(isInitiative);
			if (ruleHook === 'bonus') {
				const activationType = String(activity?.activation?.type ?? activity?.system?.activation?.type ?? '')
					.trim()
					.toLowerCase();
				return activationType === 'bonus';
			}
			return false;
		})();
		if (!hookMatches) continue;
		const mode = String(rule?.mode ?? '').trim();
		if (!mode) continue;
		const targetType = String(rule?.target ?? 'subject')
			.trim()
			.toLowerCase();
		const cadenceActorType =
			targetType === 'aura' ? 'aura'
			: targetType === 'opponent' ? 'opponent'
			: 'subject';
		const actorType = cadenceActorType === 'aura' ? 'subject' : cadenceActorType;
		const ruleFallbackName = (() => {
			const directEffectName = typeof rule?.effectName === 'string' ? rule.effectName.trim() : '';
			if (directEffectName) return directEffectName;
			const sourceName = typeof sourceDoc?.name === 'string' ? sourceDoc.name.trim() : '';
			if (sourceName) return sourceName;
			const keyName = typeof rule?.key === 'string' ? rule.key.trim() : '';
			return keyName || 'Usage Rule';
		})();
		const registeredName = typeof rule?.name === 'string' ? rule.name.trim() : '';
		const rulePrimaryName = registeredName || ruleFallbackName;
		const fragments = [];
		const standaloneRangeKeywords = new Set([
			'longdisadvantage',
			'nolongdisadvantage',
			'nearbyfoes',
			'nonearbyfoes',
			'nearbyfoedisadvantage',
			'nonearbyfoedisadvantage',
			'fail',
			'outofrangefail',
			'nofail',
			'nooutofrangefail',
		]);
		if (rule?.bonus !== undefined && rule?.bonus !== null && String(rule.bonus).trim() !== '') {
			const trimmedBonus = String(rule.bonus).trim();
			if (mode === 'range' && standaloneRangeKeywords.has(trimmedBonus.toLowerCase())) fragments.push(trimmedBonus);
			else fragments.push(`bonus=${rule.bonus}`);
		}
		if (rule?.set !== undefined && rule?.set !== null && String(rule.set).trim() !== '') {
			if (mode === 'typeOverride') fragments.push(`override=${rule.set}`);
			else fragments.push(`set=${rule.set}`);
		}
		if (rule?.modifier !== undefined && rule?.modifier !== null && String(rule.modifier).trim() !== '') fragments.push(`modifier=${rule.modifier}`);
		if (rule?.threshold !== undefined && rule?.threshold !== null && String(rule.threshold).trim() !== '') fragments.push(`threshold=${rule.threshold}`);
		if (rule?.chance !== undefined && rule?.chance !== null && String(rule.chance).trim() !== '') fragments.push(`chance=${rule.chance}`);
		if (rule?.addTo !== undefined && rule?.addTo !== null) {
			const addTo = _stringifyAddToSpec(rule.addTo);
			if (addTo) fragments.push(`addTo=${addTo}`);
		}
		if (rule?.usesCount !== undefined && rule?.usesCount !== null && String(rule.usesCount).trim() !== '') fragments.push(`usesCount=${rule.usesCount}`);
		if (rule?.update !== undefined && rule?.update !== null && String(rule.update).trim() !== '') fragments.push(`update=${rule.update}`);
		if (rule?.enforceMode !== undefined && rule?.enforceMode !== null && String(rule.enforceMode).trim() !== '') fragments.push(`enforceMode=${rule.enforceMode}`);
		if (rule?.priority !== undefined && rule?.priority !== null && String(rule.priority).trim() !== '') fragments.push(`priority=${rule.priority}`);
		if (rule?.itemLimited) fragments.push('itemLimited');
		if (rule?.description) fragments.push(`description=${rule.description}`);
		if (rule?.optin) fragments.push('optin');
		if (rule?.optinId) fragments.push(`optinId=${rule.optinId}`);
		if (rule?.convertAdvantage || rule?.hasTransitAdvantage) fragments.push('convertAdvantage');
		if (rule?.convertDisadvantage || rule?.hasTransitDisadvantage) fragments.push('convertDisadvantage');
		if (rule?.criticalStatic) fragments.push('criticalStatic');
		if (rule?.partialConsume) fragments.push('partialConsume');
		if (rule?.cadence) fragments.push(rule.cadence);

		let runtimeConditionOk = true;
		if (typeof rule?.evaluate === 'function') {
			try {
				runtimeConditionOk = !!rule.evaluate(evaluationData, { ac5eConfig, rule, subjectToken, opponentToken });
			} catch (err) {
				runtimeConditionOk = false;
				console.warn(`AC5E usage rule "${rule?.key ?? rulePrimaryName}" evaluate() failed`, err);
			}
		}
		if (!runtimeConditionOk) continue;
		if (typeof rule?.condition === 'string' && rule.condition.trim()) {
			try {
				runtimeConditionOk = !!_ac5eSafeEval({ expression: rule.condition.trim(), sandbox: evaluationData, mode: 'condition', debug: { usageRuleKey: rule.key } });
			} catch (err) {
				runtimeConditionOk = false;
				console.warn(`AC5E usage rule "${rule?.key ?? rulePrimaryName}" condition failed`, err);
			}
		}
		if (!runtimeConditionOk) continue;

		const ruleValue = fragments.join(';');
		if (hasUnavailableDistanceFields(ruleValue, evaluationData)) continue;
		const pseudoEffect = {
			id: `usage-rule-${rule.key}`,
			uuid: `UsageRule.${rule.key}`,
			name: rulePrimaryName,
			isOwner: true,
			transfer: false,
			target:
				cadenceActorType === 'opponent' ? opponent
				: cadenceActorType === 'aura' ? (evaluationData?.auraActor ?? subject)
				: subject,
			changes: [
				{
					key: `flags.${Constants.MODULE_ID}.${hook}.${mode}`,
					value: ruleValue,
				},
			],
		};
		const pseudoChange = pseudoEffect.changes[0];
		// Keep usage-rule entry ids aligned with handleUses cadence ids.
		const ruleId = `${pseudoEffect.uuid}:0:${hook}:${cadenceActorType}`;
		if (!handleUses({ actorType: cadenceActorType, change: pseudoChange, effect: pseudoEffect, evalData: evaluationData, updateArrays, debug: { usageRuleKey: rule.key }, hook, changeIndex: 0 }))
			continue;

		const { bonus, modifier, set, threshold, chance } = preEvaluateExpression({
			value: ruleValue,
			mode,
			hook,
			effect: pseudoEffect,
			evaluationData,
			debug: { usageRuleKey: rule.key },
			chanceCache: chanceRollCache,
			chanceKey: ruleId,
		});
		const optin = !!rule?.optin;
		const optinId = getOptinId(ruleValue);
		const cadence = _extractCadenceFromValue(ruleValue);
		const priority = getPriorityValue(ruleValue);
		const valueCustomName = getCustomName(ruleValue);
		const customName = valueCustomName;
		const resolvedCustomName = customName && customName !== rulePrimaryName ? customName : undefined;
		const requiredDamageTypes = getRequiredDamageTypes(ruleValue);
		const addTo = getAddTo(ruleValue);
		const usesCountTarget = getUsesCountTarget(ruleValue);
		const requiresTransitAdvantage = hasTransitAdvantageKeyword(ruleValue);
		const requiresTransitDisadvantage = hasTransitDisadvantageKeyword(ruleValue);
		const criticalStatic = (mode === 'extraDice' || mode === 'bonus') && hasCriticalStaticKeyword(ruleValue);
		const enforceMode = mode === 'info' ? getEnforceMode(ruleValue) : undefined;
		const description = getDescription(ruleValue);
		const autoDescription = !description && optin ? buildAutoDescription({ mode, hook, bonus, modifier, set, threshold, enforceMode }) : undefined;
		let valuesToEvaluate = String(ruleValue ?? '')
			.split(';')
			.map((v) => v.trim())
			.map((v) => {
				if (!v) return '';
				const [key] = v.split(/[:=]/).map((s) => s.trim());
				const normalizedKey = key.toLowerCase();
				return blacklist.has(normalizedKey) ? '' : v;
			})
			.filter(Boolean)
			.join(';');
		if (!valuesToEvaluate) valuesToEvaluate = mode === 'bonus' && !bonus ? 'false' : 'true';
		const evaluation = getMode({ value: valuesToEvaluate, sandbox: evaluationData, debug: { usageRuleKey: rule.key } }) && (!chance?.enabled || chance.triggered);
		const label = buildResolvedEntryLabel({ effectName: rulePrimaryName, customName: resolvedCustomName, usesOverride: null });
		const usesCount = getBlacklistedKeysValue('usescount', ruleValue);
		const rawUpdate = getBlacklistedKeysValue('update', ruleValue);
		const parsedUpdate = rawUpdate ? _parseUpdateSpec(rawUpdate) : null;
		const parsedUsesCount = _parseUsesCountSpec(usesCount);
		const scaling = parsedUsesCount.scaling;
		const usesCountAvailability = getUsesCountAvailability({ usesCount, effect: pseudoEffect, evaluationData, debug: { usageRuleKey: rule.key } });
		const entry = {
			id: ruleId,
			name: rulePrimaryName,
			label,
			customName: resolvedCustomName,
			description,
			autoDescription,
			actorType,
			target: actorType,
			hook,
			mode,
			bonus,
			modifier,
			set,
			threshold,
			chance,
			evaluation,
			optin,
			optinId,
			forceOptin: false,
			cadence,
			priority,
			criticalStatic,
			enforceMode,
			cancel: mode === 'info' && /(?:^|[;|])\s*cancel\s*(?:$|[;|])/i.test(ruleValue),
			requiredDamageTypes,
			addTo,
			usesCount,
			recover: String(ruleValue ?? '').toLowerCase().includes('recover'),
			scaling,
			usesCountTarget,
			updateTarget: parsedUpdate?.target?.trim() || undefined,
			updateValue: parsedUpdate?.value?.trim() || undefined,
			updateOp: parsedUpdate?.op || undefined,
			usesCountHp: isHpUsesTarget(usesCountTarget),
			usesCountAvailable: usesCountAvailability.available,
			usesCountMissing: usesCountAvailability.missing,
			spellSlotChoices: usesCountAvailability.spellSlotChoices,
			requiresTransitAdvantage,
			requiresTransitDisadvantage,
			changeIndex: 0,
			effectUuid: pseudoEffect.uuid,
			changeKey: pseudoChange.key,
			sourceActorId: null,
			sourceActorName: '',
		};
		if (mode === 'range') entry.range = parseRangeData({ key: pseudoChange.key, value: ruleValue, evaluationData, effect: pseudoEffect, isAura: false, debug: { usageRuleKey: rule.key } });
		pushUniqueValidFlag(entry);
	}
	if (foundry.utils.isEmpty(validFlags)) return ac5eConfig;

	const validActivityUpdates = [];
	const validActivityUpdatesGM = [];
	const validActorUpdates = [];
	const validActorUpdatesGM = [];
	const validEffectDeletions = [];
	const validEffectDeletionsGM = [];
	const validEffectUpdates = [];
	const validEffectUpdatesGM = [];
	const validItemUpdates = [];
	const validItemUpdatesGM = [];
	const enforcedD20Mode = getEnforcedD20ModeFromValidFlags();
	const suppressionConfig = {
		...ac5eConfig,
		subject: {
			...ac5eConfig.subject,
			noAdvantage: [...(ac5eConfig.subject.noAdvantage ?? []), ...getValidFlagsBySideAndMode('subject', 'noAdvantage')],
			noDisadvantage: [...(ac5eConfig.subject.noDisadvantage ?? []), ...getValidFlagsBySideAndMode('subject', 'noDisadvantage')],
		},
		opponent: {
			...ac5eConfig.opponent,
			noAdvantage: [...(ac5eConfig.opponent.noAdvantage ?? []), ...getValidFlagsBySideAndMode('opponent', 'noAdvantage')],
			noDisadvantage: [...(ac5eConfig.opponent.noDisadvantage ?? []), ...getValidFlagsBySideAndMode('opponent', 'noDisadvantage')],
		},
	};

	for (const entry of validFlags) {
		let { actorType, evaluation, mode, name, bonus, modifier, set, threshold, isAura, optin } = entry;
		if (mode.includes('skill') || mode.includes('tool')) mode = 'check';
		if (evaluation) {
			const suppressQueuedUses = isSuppressedByEnforcedD20Mode(entry, enforcedD20Mode);
			const entryBaseId = `${entry.effectUuid ?? ''}:${entry.changeIndex}:${hook}`;
			const matchesQueuedUpdate = (queued) => {
				if (!queued) return false;
				if (queued.id === entry.id) return true;
				if (!queued?.baseId || queued.baseId !== entryBaseId) return false;
				if (!entry?.isAura && !entry?.auraTokenUuid) return true;
				const queuedId = String(queued.id ?? '');
				const auraSuffix = entry?.auraTokenUuid ? `:aura:${entry.auraTokenUuid}` : '';
				return !!auraSuffix && queuedId.endsWith(auraSuffix);
			};
			const pendingForEntry = updateArrays.pendingUses?.filter(matchesQueuedUpdate);
			const pendingModeFamily = _getPendingUseModeFamily(mode, hook);
			if (!suppressQueuedUses && pendingForEntry?.length) {
				if (ac5e?.debug?.auraCadenceOptins && entry?.isAura && entry?.optin) {
					console.warn('AC5E aura pending uses matched to entry', {
						entryId: entry.id,
						entryLabel: entry.label ?? entry.name,
						mode,
						hook,
						pendingForEntry: pendingForEntry.map((pending) => ({
							id: pending?.id,
							baseId: pending?.baseId,
							cadence: pending?.cadence,
							optin: pending?.optin,
							modeFamily: pending?.modeFamily,
						})),
					});
				}
				ac5eConfig.pendingUses ??= [];
				for (const pending of pendingForEntry) {
					ac5eConfig.pendingUses.push({
						...pending,
						id: entry.id,
						modeFamily: pendingModeFamily || pending?.modeFamily,
						modeKey: mode ?? pending?.modeKey,
					});
				}
			}
			if (!suppressQueuedUses && !isD20ModeSuppressed(suppressionConfig, mode)) {
				for (const queued of updateArrays.activityUpdates.filter(matchesQueuedUpdate)) validActivityUpdates.push(queued.context ?? queued);
				for (const queued of updateArrays.activityUpdatesGM.filter(matchesQueuedUpdate)) validActivityUpdatesGM.push(queued.context ?? queued);
				for (const queued of updateArrays.actorUpdates.filter(matchesQueuedUpdate)) validActorUpdates.push(queued.context ?? queued);
				for (const queued of updateArrays.actorUpdatesGM.filter(matchesQueuedUpdate)) validActorUpdatesGM.push(queued.context ?? queued);
				for (const queued of updateArrays.effectDeletions.filter(matchesQueuedUpdate)) {
					const uuid = queued?.uuid ?? queued?.context?.uuid;
					if (typeof uuid === 'string' && uuid.length) validEffectDeletions.push(uuid);
				}
				for (const queued of updateArrays.effectDeletionsGM.filter(matchesQueuedUpdate)) {
					const uuid = queued?.uuid ?? queued?.context?.uuid;
					if (typeof uuid === 'string' && uuid.length) validEffectDeletionsGM.push(uuid);
				}
				for (const queued of updateArrays.effectUpdates.filter(matchesQueuedUpdate)) validEffectUpdates.push(queued.context ?? queued);
				for (const queued of updateArrays.effectUpdatesGM.filter(matchesQueuedUpdate)) validEffectUpdatesGM.push(queued.context ?? queued);
				for (const queued of updateArrays.itemUpdates.filter(matchesQueuedUpdate)) validItemUpdates.push(queued.context ?? queued);
				for (const queued of updateArrays.itemUpdatesGM.filter(matchesQueuedUpdate)) validItemUpdatesGM.push(queued.context ?? queued);
			}
		if (['bonus', 'targetADC', 'extraDice', 'typeOverride', 'abilityOverride', 'diceUpgrade', 'diceDowngrade', 'modifyDenomination', 'range'].includes(mode)) ac5eConfig[actorType][mode].push(entry);
			else if (optin) ac5eConfig[actorType][mode].push(entry);
			else {
				const hasDecoratedLabel = !!(entry?.label && entry.label !== name);
				const preserveEntryObject =
					(hook === 'damage' && mode === 'critical' && Boolean(entry?.addTo)) ||
					(mode === 'fail' && Boolean(entry?.description)) ||
					(mode === 'info' && Boolean(entry?.enforceMode || entry?.cancel)) ||
					(hook === 'damage' && ['advantage', 'disadvantage'].includes(mode)) ||
					!!entry?.chance?.enabled;
				ac5eConfig[actorType][mode].push(
					preserveEntryObject ? entry
					: isAura || hasDecoratedLabel ? entry.label
					: name,
				); // preserve index/custom labels
			}
			if (ac5e?.debug?.abilityOverrideTrace && hook === 'attack' && mode === 'advantage') {
				console.warn('AC5E TRACE attackAdvantage.entryPushed', {
					entryId: entry?.id,
					entryMode: mode,
					actorType,
					optin: !!optin,
					storedAs: optin || ['bonus', 'targetADC', 'extraDice', 'typeOverride', 'abilityOverride', 'diceUpgrade', 'diceDowngrade', 'modifyDenomination', 'range'].includes(mode) ? 'entry' : 'labelOrName',
					changeKey: entry?.changeKey,
					label: entry?.label,
				});
			}
			if (mode === 'bonus' || mode === 'targetADC' || mode === 'extraDice' || mode === 'diceUpgrade' || mode === 'diceDowngrade' || mode === 'modifyDenomination') {
				const configMode =
					mode === 'bonus' ? 'parts'
					: mode === 'targetADC' ? 'targetADC'
					: mode === 'extraDice' ? 'extraDice'
					: null;
				const entryValues = [];
				if (bonus) {
					if (bonus === 'info') continue; // special case for alterNERDtive
					if (hook === 'damage' && bonus.includes?.('[random]')) {
						const damageTypes = Object.keys(CONFIG.DND5E.damageTypes);
						const randomDamageType = damageTypes[Math.floor(Math.random() * damageTypes.length)];
						bonus = bonus.replaceAll('[random]', `[${randomDamageType}]`);
					}
					if (bonus.constructor?.metadata) bonus = String(bonus); // special case for rollingActor.scale.rogue['sneak-attack'] for example; returns the .formula
					if (typeof bonus === 'string') {
						const trimmedBonus = bonus.trim();
						const isDiceMultiplier = /^\+?\s*(?:x|\^)\s*-?\d+\s*$/i.test(trimmedBonus);
						if (hook !== 'damage' && mode !== 'modifyDenomination' && !isDiceMultiplier && !(trimmedBonus.includes('+') || trimmedBonus.includes('-'))) bonus = `+${bonus}`;
					}
					entryValues.push(bonus);
				}
				if (set) entryValues.push(`${set}`);
				entry.values = entryValues;
				const deferTransitBonus = mode === 'bonus' && !optin && (entry.requiresTransitAdvantage || entry.requiresTransitDisadvantage);
				const shouldDeferDamageBonusToDamagePipeline = hook === 'damage' && mode === 'bonus';
				if (!deferTransitBonus && !optin && configMode && !shouldDeferDamageBonusToDamagePipeline) ac5eConfig[configMode].push(...entryValues);
			}
			if (modifier) {
				if (hook === 'damage' || hook === 'hitDie') {
					ac5eConfig.damageModifiers.push({
						id: entry.id,
						value: modifier,
						optin: !!entry.optin,
						addTo: entry.addTo ? foundry.utils.duplicate(entry.addTo) : undefined,
						requiredDamageTypes: foundry.utils.duplicate(entry.requiredDamageTypes ?? []),
					});
				} else if (!optin) {
					const normalizedModifier = _normalizeLiteralModifierSyntax(String(modifier));
					const maxMatch = normalizedModifier.match(/^max(-?\d+)$/i);
					if (maxMatch) {
						const mod = Number(maxMatch[1]);
						const inplaceMod = ac5eConfig.modifiers.maximum;
						if (Number.isFinite(mod)) ac5eConfig.modifiers.maximum = !Number.isFinite(inplaceMod) || inplaceMod > mod ? mod : inplaceMod;
					} else {
						const minMatch = normalizedModifier.match(/^min(-?\d+)$/i);
						if (minMatch) {
							const mod = Number(minMatch[1]);
							const inplaceMod = ac5eConfig.modifiers.minimum;
							if (Number.isFinite(mod)) ac5eConfig.modifiers.minimum = !Number.isFinite(inplaceMod) || inplaceMod < mod ? mod : inplaceMod;
						} else if (/^maximize$/i.test(normalizedModifier)) ac5eConfig.modifiers.maximize = true;
						else if (/^minimize$/i.test(normalizedModifier)) ac5eConfig.modifiers.minimize = true;
						else if (_isLiteralModifierSyntax(normalizedModifier, hook)) {
							ac5eConfig.modifiers.literals ??= [];
							if (!ac5eConfig.modifiers.literals.includes(normalizedModifier)) ac5eConfig.modifiers.literals.push(normalizedModifier);
						}
					}
				}
			}
			if (mode === 'criticalThreshold' && !optin) {
				if (threshold) {
					if (typeof threshold === 'string' && !(threshold.includes('+') || threshold.includes('-'))) threshold = `+${threshold}`;
					ac5eConfig.threshold.push(threshold);
				}
				if (set) ac5eConfig.threshold.push(`${set}`);
			}
			if (mode === 'fumbleThreshold' && !optin) {
				if (threshold) {
					if (typeof threshold === 'string' && !(threshold.includes('+') || threshold.includes('-'))) threshold = `+${threshold}`;
					ac5eConfig.fumbleThreshold.push(threshold);
				}
				if (set) ac5eConfig.fumbleThreshold.push(`${set}`);
			}
		}
	}
	ac5eQueue
		.add(async () => {
			try {
				const allPromises = [];
				const uniqueEffectDeletionUuids = Array.from(new Set(validEffectDeletions.filter((uuid) => typeof uuid === 'string' && uuid.length)));

				allPromises.push(...uniqueEffectDeletionUuids.map((uuid) => _safeDeleteByUuid(uuid, { source: 'queue-validFlags' })));
				allPromises.push(
					...validEffectUpdates.map((v) => {
						const doc = _safeFromUuidSync(v.uuid);
						return doc ? doc.update(v.updates) : Promise.resolve(null);
					}),
				);
				allPromises.push(
					..._applyUsesCountUpdates(validItemUpdates),
				);
				allPromises.push(
					...validActorUpdates.map((v) => {
						const doc = _safeFromUuidSync(v.uuid);
						return doc ? doc.update(v.updates, v.options) : Promise.resolve(null);
					}),
				);
				allPromises.push(
					..._applyUsesCountUpdates(validActivityUpdates),
				);
				const settled = await Promise.allSettled(allPromises);

				const errors = settled
					.map((r, i) => ({ r, i }))
					.filter((x) => x.r.status === 'rejected')
					.map((x) => ({ index: x.i, reason: x.r.reason }));

				if (errors.length) {
					console.error('Some queued updates failed:', errors);
				}
			} catch (err) {
				console.error('Queued job error:', err);
				throw err; // rethrow so the queue's catch handler sees it
			}
		})
		.catch((err) => console.error('Queued job failed', err));

	const uniqueEffectDeletionsGM = Array.from(new Set(validEffectDeletionsGM.filter((uuid) => typeof uuid === 'string' && uuid.length)));
	_doQueries({ validActivityUpdatesGM, validActorUpdatesGM, validEffectDeletionsGM: uniqueEffectDeletionsGM, validEffectUpdatesGM, validItemUpdatesGM });

	return ac5eConfig;

	//special functions\\
	function getMode({ value, sandbox, debug }) {
		const rawValue = typeof value === 'string' ? value : String(value ?? '');
		if (sandbox?.isHeal && sandbox?.hook === 'damage' && !/\bisHeal\b/.test(rawValue)) return false;
		const normalizedLiteral = rawValue.trim().toLowerCase();
		if (['1', 'true'].includes(normalizedLiteral)) return true;
		if (['0', 'false'].includes(normalizedLiteral)) return false;
		const clauses = rawValue
			.split(';')
			.map((v) => v.trim())
			.filter(Boolean);
		if (settings.debug) console.log('AC5E._getMode:', { clauses });
		const statuses = sandbox?.effectActor?.statuses;
		const statusConstants = Object.fromEntries(Object.keys(statuses ?? {}).map((status) => [status, true]));
		const baseConstants = sandbox?._evalConstants ?? {};
		const mergedConstants = { ...baseConstants, ...statusConstants };

		return clauses.some((clause) => {
			if (hasUnavailableDistance(clause, sandbox)) return false;
			let mult = null;
			if (clause.startsWith('!') && !clause.includes('&') && !clause.includes('?') && !clause.includes('|')) {
				clause = clause.slice(1).trim();
				mult = '!';
			}
			const normalizedClause = clause.trim().toLowerCase();
			if (Object.hasOwn(CONFIG?.DND5E?.abilities ?? {}, normalizedClause)) {
				const abilityBucket = sandbox?.ability;
				const abilityMatch =
					(typeof abilityBucket === 'string' && abilityBucket === normalizedClause) ||
					(typeof abilityBucket === 'object' && abilityBucket && abilityBucket[normalizedClause] === true) ||
					(sandbox?._evalConstants?.[normalizedClause] === true);
				return mult ? !abilityMatch : abilityMatch;
			}
			const clauseSandbox = Object.assign(Object.defineProperties({}, Object.getOwnPropertyDescriptors(sandbox)), { _evalConstants: { ...mergedConstants } });
			const result = _ac5eSafeEval({ expression: clause, sandbox: clauseSandbox, mode: 'condition', debug });
			return mult ? !result : result;
		});
	}
}

function _buildFinalStandDescription(finalValue) {
	const numeric = Number(finalValue);
	const value = Number.isFinite(numeric) ? numeric : finalValue;
	if (game?.i18n?.has?.('AC5E.OptinDescription.FinalStandDropsTo')) return game.i18n.format('AC5E.OptinDescription.FinalStandDropsTo', { value });
	return `Final stand (drops to ${value})`;
}

function _extractCustomNameFromValue(value) {
	if (!value) return undefined;
	const match = String(value).match(/(?:^|;)\s*name\s*[:=]\s*([^;]+)/i);
	const parsed = match?.[1]?.trim();
	return parsed || undefined;
}

function _registerUsesOverride(updateArrays, id, baseId, override = {}) {
	if (!updateArrays) return;
	updateArrays.usesOverrides ??= {};
	const currentId = updateArrays.usesOverrides[id] ?? {};
	updateArrays.usesOverrides[id] = { ...currentId, ...override };
	if (!baseId) return;
	const currentBase = updateArrays.usesOverrides[baseId] ?? {};
	updateArrays.usesOverrides[baseId] = { ...currentBase, ...override };
}

function _splitTopLevelCsv(input) {
	if (typeof input !== 'string') return [];
	const parts = [];
	let current = '';
	let depth = 0;
	let quote = null;
	let escaped = false;
	for (const char of input) {
		if (escaped) {
			current += char;
			escaped = false;
			continue;
		}
		if (quote) {
			current += char;
			if (char === '\\') escaped = true;
			else if (char === quote) quote = null;
			continue;
		}
		if (char === "'" || char === '"' || char === '`') {
			quote = char;
			current += char;
			continue;
		}
		if (char === '(' || char === '[' || char === '{') {
			depth += 1;
			current += char;
			continue;
		}
		if (char === ')' || char === ']' || char === '}') {
			depth = Math.max(0, depth - 1);
			current += char;
			continue;
		}
		if (char === ',' && depth === 0) {
			parts.push(current.trim());
			current = '';
			continue;
		}
		current += char;
	}
	parts.push(current.trim());
	return parts;
}

function _parseUsesCountSpec(rawValue) {
	const [target = '', ...consumeParts] = _splitTopLevelCsv(rawValue ?? '');
	const consumeRaw = consumeParts.join(',').trim();
	const repairedConsume = _repairLegacyUsesCountConsume(consumeRaw);
	const parsedOperation = _parseCounterOperationSpec(repairedConsume, { defaultValue: '1' });
	let consume = parsedOperation.value;
	let scaling = null;
	let scalingSign = 1;
	const scalingMatch = parsedOperation.op === 'delta' ? consume.match(/^([+-])?\s*(\{[\s\S]*\})$/) : null;
	if (scalingMatch) {
		scalingSign = scalingMatch[1] === '-' ? -1 : 1;
		scaling = _parseScalingSpec(scalingMatch[2]);
		consume = '';
	}
	return {
		target: target.trim(),
		op: parsedOperation.op,
		consume,
		scaling,
		scalingSign,
	};
}

function _parseScalingSpec(rawValue) {
	if (typeof rawValue !== 'string') return null;
	const trimmed = rawValue.trim();
	if (!trimmed) return null;
	const cleaned = trimmed.startsWith('{') && trimmed.endsWith('}') ? trimmed.slice(1, -1) : trimmed;
	const parts = _splitTopLevelCsv(cleaned).map((part) => part.trim()).filter(Boolean);
	const values = {};
	for (const part of parts) {
		const match = part.match(/^([a-z]+)\s*[:=]\s*(.+)$/i);
		if (!match) continue;
		values[match[1].toLowerCase()] = match[2].trim();
	}
	if (values.min === undefined && values.max === undefined && values.step === undefined) return null;
	return values;
}

function _parseUpdateSpec(rawValue) {
	const [target = '', ...valueParts] = _splitTopLevelCsv(String(rawValue ?? ''));
	const parsedOperation = _parseCounterOperationSpec(valueParts.join(',').trim());
	return { target: target.trim(), op: parsedOperation.op, value: parsedOperation.value };
}

function _parseCounterOperationSpec(rawValue, { defaultValue = '' } = {}) {
	const trimmed = String(rawValue ?? '').trim();
	if (!trimmed) return { op: 'delta', value: defaultValue };
	if (trimmed.startsWith('=')) return { op: 'set', value: trimmed.slice(1).trim() };
	return { op: 'delta', value: trimmed };
}

function _repairLegacyUsesCountConsume(consume) {
	if (typeof consume !== 'string') return consume;
	const trimmed = consume.trim();
	if (!trimmed) return '';
	const openCount = (trimmed.match(/[\(\[\{]/g) ?? []).length;
	const closeCount = (trimmed.match(/[\)\]\}]/g) ?? []).length;
	if (closeCount <= openCount) return trimmed;
	const parts = _splitTopLevelCsv(trimmed).filter(Boolean);
	if (parts.length <= 1) return trimmed;
	const candidate = parts[parts.length - 1]?.trim();
	return Number.isFinite(Number(candidate)) ? candidate : trimmed;
}

function _normalizeUsesCountTarget(target) {
	if (target == null) return '';
	const raw = String(target).trim();
	if (!raw) return '';
	const lower = raw.toLowerCase();
	if (['deathsuccess', 'death.success', 'death_success', 'attributes.death.success'].includes(lower)) return 'death.success';
	if (['deathfail', 'deathfailure', 'death.failure', 'death_fail', 'attributes.death.failure'].includes(lower)) return 'death.fail';
	return raw;
}

function _looksLikeFormulaExpression(value) {
	if (typeof value !== 'string') return false;
	return /[@0-9()+\-*/]/.test(value);
}

function _evaluateCounterExpression(rawValue, evalData, debug, fallback = null) {
	const trimmed = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
	const directNumber = Number(trimmed);
	if (Number.isFinite(directNumber)) return directNumber;
	let evaluated = evalDiceExpression(String(trimmed ?? ''), { retryWithSandbox: true });
	if (!isNaN(evaluated)) return evaluated;
	evaluated = _ac5eSafeEval({ expression: trimmed, sandbox: evalData, mode: 'formula', debug });
	const evaluatedNumber = Number(evaluated);
	if (Number.isFinite(evaluatedNumber)) return evaluatedNumber;
	evaluated = evalDiceExpression(String(evaluated ?? ''));
	return !isNaN(evaluated) ? evaluated : fallback;
}

function _applyUpdateOperation(currentValue, amount, mode = 'delta') {
	if (!Number.isFinite(Number(currentValue)) || !Number.isFinite(Number(amount))) return null;
	const current = Number(currentValue);
	const numericAmount = Number(amount);
	return mode === 'set' ? numericAmount : current + numericAmount;
}

function _applyUsesCountOperation(currentValue, consume, mode = 'delta') {
	if (!Number.isFinite(Number(currentValue)) || !Number.isFinite(Number(consume))) return null;
	if (mode === 'set') return Number(consume);
	return Number(currentValue) - Number(consume);
}

function _parseUsesCountItemTarget(target) {
	if (typeof target !== 'string') return null;
	const match = target.trim().match(/^(?:([a-z]+actor)\.)?item\.(.+)$/i);
	if (!match) return null;
	const str = match[2].replace(/[\s,]+$/, '');
	const activitySeparatorMatch = str.match(/^(.*?)\.activity\.(.+)$/i);
	const itemID = (activitySeparatorMatch ? activitySeparatorMatch[1] : str).trim();
	const activityID = activitySeparatorMatch ? activitySeparatorMatch[2].trim() || null : null;
	if (!itemID) return null;
	return { itemID, activityID, actorScope: match[1]?.toLowerCase() ?? null };
}

function _parseUsesCountActorTarget(target) {
	const raw = String(target ?? '').trim();
	const match = /^([a-z]+actor)\.(.*)$/i.exec(raw);
	return { actorScope: match?.[1]?.toLowerCase() ?? null, target: match ? match[2].trim() : raw };
}

function _resolveUsesCountActor(actorScope, effect, evalData) {
	let actor = effect?.target;
	if (actorScope) {
		const scopes = {
			rollingactor: 'rollingActor',
			opponentactor: 'opponentActor',
			targetactor: 'opponentActor',
			effectactor: 'effectActor',
			noneffectactor: 'nonEffectActor',
			effectoriginactor: 'effectOriginActor',
			auraactor: 'auraActor',
		};
		const actorData = evalData?.[scopes[actorScope]];
		actor = actorData instanceof Actor ? actorData : _safeFromUuidSync(actorData?.uuid ?? actorData?.actorUuid);
	}
	return actor instanceof Actor ? actor : null;
}

function _resolveUsesCountItemDocument(itemTarget, effect, evalData) {
	const { itemID, activityID, actorScope } = itemTarget;
	const actor = _resolveUsesCountActor(actorScope, effect, evalData);
	if (!actor) return null;
	const document = _getItemOrActivity(itemID, activityID, actor);
	return document instanceof Item || document?.item instanceof Item ? document : null;
}

function _resolveUpdateTargetPropertyPath(target = '') {
	const raw = String(target ?? '').trim();
	if (!raw) return '';
	return raw
		.replace(/^(?:rollingactor|opponentactor|targetactor|auraactor|effectactor|noneffectactor|effectoriginactor)\./i, '')
		.replace(/^(?:system\.)?flags\./i, 'flags.');
}

function _getPendingUseModeFamily(mode, hook = '') {
	const normalizedMode = String(mode ?? '')
		.trim()
		.toLowerCase();
	if (['advantage', 'disadvantage', 'noadvantage', 'nodisadvantage'].includes(normalizedMode)) return hook === 'damage' ? 'damage' : 'd20';
	if (['critical', 'nocritical'].includes(normalizedMode)) return 'damage';
	return '';
}

function _getOptinSelectionValueById(evalData, entryId, baseId) {
	const optins =
		evalData?.ac5eConfig?.optinSelected
		?? evalData?.options?.[Constants.MODULE_ID]?.optinSelected
		?? evalData?.rollConfig?.[Constants.MODULE_ID]?.optinSelected
		?? evalData?.config?.[Constants.MODULE_ID]?.optinSelected
		?? evalData?.roll?.options?.[Constants.MODULE_ID]?.optinSelected
		?? evalData?.optinSelected
		?? null;
	if (!optins || typeof optins !== 'object') return null;
	if (entryId in optins) return optins[entryId];
	if (baseId && baseId in optins) return optins[baseId];
	const entryIdParts = typeof entryId === 'string' ? entryId.split(':') : [];
	if (entryIdParts.length >= 4) {
		const effectKey = entryIdParts[0];
		const changeIndex = entryIdParts[1];
		const actorType = entryIdParts[3];
		for (const [optinId, optinValue] of Object.entries(optins)) {
			if (typeof optinId !== 'string') continue;
			const optinParts = optinId.split(':');
			if (optinParts.length < 4) continue;
			if (optinParts[0] !== effectKey) continue;
			if (optinParts[1] !== changeIndex) continue;
			if (optinParts[3] !== actorType) continue;
			return optinValue;
		}
	}
	return null;
}

function handleUses({ actorType, change, effect, evalData, updateArrays, debug, hook, changeIndex, auraTokenUuid }) {
	const pendingUpdates = {
		activityUpdates: [],
		activityUpdatesGM: [],
		actorUpdates: [],
		actorUpdatesGM: [],
		statusToggles: [],
		statusTogglesGM: [],
		effectDeletions: [],
		effectDeletionsGM: [],
		effectUpdates: [],
		effectUpdatesGM: [],
		itemUpdates: [],
		itemUpdatesGM: [],
	};
	const { activityUpdates, activityUpdatesGM, actorUpdates, actorUpdatesGM, statusToggles, statusTogglesGM, effectDeletions, effectDeletionsGM, effectUpdates, effectUpdatesGM, itemUpdates, itemUpdatesGM } = pendingUpdates;
	const isOwner = effect.isOwner;
	const rawValues = String(change.value ?? '')
		.split(';')
		.filter(Boolean)
		.map((v) => v.trim());
	const keywordValues = rawValues.map((v) => v.toLowerCase());
	const hasCount = getBlacklistedKeysValue('usescount', change.value);
	const hasUpdate = getBlacklistedKeysValue('update', change.value);
	const cadence = _extractCadenceFromValue(change.value);
	const hasCadence = !!cadence;
	const isOnce = keywordValues.some((use) => use === 'once');
	let isOptin = keywordValues.some((use) => use === 'optin');
	const partialConsume = keywordValues.some((use) => use === 'partialconsume');
	const recover = keywordValues.some((use) => use === 'recover');
	if (!hasCount && !hasUpdate && !isOnce && !hasCadence) {
		return true;
	}
	const effectId = effect.uuid ?? effect.id;
	const baseId = `${effectId}:${changeIndex}:${hook}`;
	const id = actorType === 'aura' && auraTokenUuid ? `${effectId}:${changeIndex}:${hook}:aura:${auraTokenUuid}` : `${effectId}:${changeIndex}:${hook}:${actorType}`;
	const targetActorUuid = evalData.ac5eConfig?.options?._ac5eSourceOnly
		? undefined
		: evalData.opponentActor?.actorUuid ?? evalData.opponentActorUuid;
	const cadenceUse = _getCadenceUseKey(cadence, id, targetActorUuid);
	const combat = hasCadence ? game.combat : null;
	if (!cadenceUse || _isCadenceUseBlocked({
		combat, cadence, id, cadenceKey: cadenceUse.cadenceKey, cadenceId: cadenceUse.id, pendingUses: updateArrays?.pendingUses,
	})) return false;
	const isTransfer = effect.transfer;
	if (isOnce && !isTransfer) {
		if (isOwner) effectDeletions.push({ name: effect.name, uuid: effect.uuid });
		else effectDeletionsGM.push({ name: effect.name, uuid: effect.uuid });
	} else if (isOnce && isTransfer) {
		if (isOwner) effectUpdates.push({ name: effect.name, context: { uuid: effect.uuid, updates: { disabled: true } } });
		else effectUpdatesGM.push({ name: effect.name, context: { uuid: effect.uuid, updates: { disabled: true } } });
	} else if (hasUpdate) {
		const resolvedUpdateValue = bonusReplacements(hasUpdate, evalData, false, effect, id);
		const parsedUpdate = _parseUpdateSpec(resolvedUpdateValue);
		const consumptionTarget = _normalizeUsesCountTarget(parsedUpdate.target);
		if (!consumptionTarget) return false;
		const lowerConsumptionTarget = consumptionTarget.toLowerCase();
		if (lowerConsumptionTarget.startsWith('item.') || lowerConsumptionTarget === 'origin' || lowerConsumptionTarget.startsWith('origin.')) return false;
		const actor = effect.target;
		if (!(actor instanceof Actor)) return false;
		const consumptionActor =
			lowerConsumptionTarget.startsWith('opponentactor') || lowerConsumptionTarget.startsWith('targetactor') ? evalData.opponentActor
				: lowerConsumptionTarget.startsWith('auraactor') ? evalData.auraActor
					: lowerConsumptionTarget.startsWith('rollingactor') ? evalData.rollingActor
						: lowerConsumptionTarget.startsWith('noneffectactor') ? evalData.nonEffectActor
							: lowerConsumptionTarget.startsWith('effectoriginactor') ? evalData.effectOriginActor
								: lowerConsumptionTarget.startsWith('effectactor') ? (evalData.effectActor ?? _ac5eActorRollData(null, null, actor))
									: _ac5eActorRollData(null, null, actor);
		const uuid = consumptionActor?.uuid ?? actor.uuid;
		const attr = consumptionTarget.toLowerCase();
		const consume = _evaluateCounterExpression(parsedUpdate.value, evalData, debug, null);
		if (consume === null && !(attr.includes('flag') && parsedUpdate.op === 'set')) return false;
		const customName = _extractCustomNameFromValue(change.value);
		const applyFinalStandOverride = (finalStandLabel) => {
			if (!finalStandLabel) return;
			_registerUsesOverride(updateArrays, id, baseId, {
				forceOptin: true,
				forceDescription: true,
				labelSuffix: finalStandLabel,
				labelName: customName ?? undefined,
				preferCustomName: !!customName,
			});
			isOptin = true;
		};
		const canUpdateConsumptionActor = !!consumptionActor?.isOwner;
		const queueActorUpdate = (updates, options) => {
			const context = options ? { uuid, updates, options } : { uuid, updates };
			if (canUpdateConsumptionActor) actorUpdates.push({ name: effect.name, context });
			else actorUpdatesGM.push({ name: effect.name, context });
		};
		const queueStatusToggle = ({ statusId, active }) => {
			if (!statusId) return;
			const context = { uuid, statusId, active: !!active };
			if (canUpdateConsumptionActor) statusToggles.push({ name: effect.name, context });
			else statusTogglesGM.push({ name: effect.name, context });
		};
		_logUsesCount('parsed', {
			effect: effect?.name,
			hook,
			actorType,
			id,
			target: consumptionTarget,
			consume,
			raw: hasUpdate,
			resolvedRaw: resolvedUpdateValue,
			kind: 'update',
			updateMode: parsedUpdate.op,
		});

		if (attr.includes('flag')) {
			const flagPath = _resolveUpdateTargetPropertyPath(consumptionTarget);
			if (!flagPath.startsWith('flags.')) return false;
			if (parsedUpdate.op === 'set') {
				const rawValue = typeof parsedUpdate.value === 'string' ? parsedUpdate.value.trim() : parsedUpdate.value;
				let nextValue;
				if (rawValue === '') return false;
				if (typeof rawValue === 'string' && /^(?:true|false)$/i.test(rawValue)) nextValue = rawValue.toLowerCase() === 'true';
				else if (rawValue === 'null') nextValue = null;
				else if (rawValue === 'undefined') nextValue = undefined;
				else if (Number.isFinite(Number(rawValue))) nextValue = Number(rawValue);
				else if (typeof rawValue === 'string' && ((rawValue.startsWith('"') && rawValue.endsWith('"')) || (rawValue.startsWith("'") && rawValue.endsWith("'"))))
					nextValue = rawValue.slice(1, -1);
				else nextValue = rawValue;
				queueActorUpdate({ [flagPath]: nextValue });
			} else {
				if (!Number.isFinite(Number(consume))) return false;
				const currentRaw = foundry.utils.getProperty(consumptionActor, flagPath);
				const current = Number(currentRaw);
				const newValue = _applyUpdateOperation(current, consume, parsedUpdate.op);
				if (!Number.isFinite(newValue)) return false;
				queueActorUpdate({ [flagPath]: newValue });
			}
		} else if (attr.includes('death')) {
			if (!Number.isFinite(Number(consume))) return false;
			const type = attr.includes('fail') ? 'attributes.death.failure' : 'attributes.death.success';
			const valueRaw = foundry.utils.getProperty(consumptionActor, `system.${type}`) ?? foundry.utils.getProperty(consumptionActor, type);
			const value = Number(valueRaw);
			const newValue = _applyUpdateOperation(value, consume, parsedUpdate.op);
			if (!Number.isFinite(newValue) || newValue < 0 || newValue > 3) return false;
			queueActorUpdate({ [`system.${type}`]: newValue });
		} else if (attr.includes('hpmax')) {
			if (!Number.isFinite(Number(consume))) return false;
			const { tempmax, max, value } = consumptionActor?.attributes?.hp ?? {};
			if (![tempmax, max, value].every((v) => Number.isFinite(Number(v)))) return false;
			const effectiveMax = Number(max) + Number(tempmax);
			const newMax = _applyUpdateOperation(effectiveMax, consume, parsedUpdate.op);
			if (!Number.isFinite(newMax) || newMax < 0) return false;
			const newTempmax = newMax - Number(max);
			if ((parsedUpdate.op === 'set' || Number(consume) < 0) && newMax <= 0) applyFinalStandOverride(_buildFinalStandDescription(newMax));
			const noConcentration = !(newMax >= Number(value) || String(change.value ?? '').toLowerCase().includes('noconc'));
			queueActorUpdate({ 'system.attributes.hp.tempmax': newTempmax }, { dnd5e: { concentrationCheck: noConcentration } });
		} else if (attr.includes('hptemp')) {
			if (!Number.isFinite(Number(consume))) return false;
			const current = Number(consumptionActor?.attributes?.hp?.temp);
			const newTemp = _applyUpdateOperation(current, consume, parsedUpdate.op);
			if (!Number.isFinite(newTemp) || newTemp < 0) return false;
			const noConcentration = !(newTemp >= current || String(change.value ?? '').toLowerCase().includes('noconc'));
			queueActorUpdate({ 'system.attributes.hp.temp': newTemp }, { dnd5e: { concentrationCheck: noConcentration } });
		} else if (attr.includes('hp')) {
			if (!Number.isFinite(Number(consume))) return false;
			const current = Number(consumptionActor?.attributes?.hp?.value);
			const newValue = _applyUpdateOperation(current, consume, parsedUpdate.op);
			if (!Number.isFinite(newValue)) return false;
			if ((parsedUpdate.op === 'set' || Number(consume) < 0) && newValue <= 0) applyFinalStandOverride(_buildFinalStandDescription(newValue));
			const noConcentration = !(newValue >= current || String(change.value ?? '').toLowerCase().includes('noconc'));
			queueActorUpdate({ 'system.attributes.hp.value': newValue }, { dnd5e: { concentrationCheck: noConcentration } });
		} else if (attr.includes('exhaustion')) {
			if (!Number.isFinite(Number(consume))) return false;
			const current = Number(consumptionActor?.attributes?.exhaustion);
			const max = CONFIG?.DND5E?.conditionTypes?.exhaustion?.levels ?? 6;
			const newValue = _applyUpdateOperation(current, consume, parsedUpdate.op);
			if (!Number.isFinite(newValue) || newValue < 0 || newValue > max) return false;
			if ((parsedUpdate.op === 'set' || Number(consume) > 0) && Number.isFinite(max) && newValue >= max) applyFinalStandOverride(_buildFinalStandDescription(newValue));
			queueActorUpdate({ 'system.attributes.exhaustion': newValue });
		} else if (attr.includes('inspiration')) {
			if (!Number.isFinite(Number(consume))) return false;
			const current = consumptionActor?.attributes?.inspiration ? 1 : 0;
			const newValue = _applyUpdateOperation(current, consume, parsedUpdate.op);
			if (!Number.isFinite(newValue) || newValue < 0 || newValue > 1) return false;
			queueActorUpdate({ 'system.attributes.inspiration': !!newValue });
		} else if (attr.includes('abilities.') && attr.endsWith('.value')) {
			if (!Number.isFinite(Number(consume))) return false;
			const abilityMatch = attr.match(/(?:^|\.)(?:system\.)?abilities\.([a-z0-9]+)\.value$/);
			const abilityId = abilityMatch?.[1];
			if (!abilityId) return false;
			const valueRaw = foundry.utils.getProperty(consumptionActor, `abilities.${abilityId}.value`) ?? foundry.utils.getProperty(consumptionActor, `system.abilities.${abilityId}.value`);
			const value = Number(valueRaw);
			const newValue = _applyUpdateOperation(value, consume, parsedUpdate.op);
			if (!Number.isFinite(newValue) || newValue < 0) return false;
			if ((parsedUpdate.op === 'set' || Number(consume) < 0) && newValue <= 0) applyFinalStandOverride(_buildFinalStandDescription(newValue));
			queueActorUpdate({ [`system.abilities.${abilityId}.value`]: newValue });
		} else if (attr.includes('.statuses.') || attr.startsWith('statuses.')) {
			if (!Number.isFinite(Number(consume))) return false;
			const statusMatch = consumptionTarget.match(/(?:^|\.)(?:statuses)\.([^.]+)$/i);
			const statusId = `${statusMatch?.[1] ?? ''}`.trim();
			if (!statusId) return false;
			const active = Number(consume) > 0;
			queueStatusToggle({ statusId, active });
		} else {
			return false;
		}
	}
	if (!isOnce && hasCount && parseSpellSlotTarget(_parseUsesCountActorTarget(_parseUsesCountSpec(hasCount).target).target)) {
		const parsedCount = _parseUsesCountSpec(hasCount);
		const actorTarget = _parseUsesCountActorTarget(parsedCount.target);
		if (!isOptin || recover || parsedCount.op !== 'delta' || parsedCount.scalingSign < 0) return false;
		if (!parsedCount.scaling && Number(parsedCount.consume) !== 1) return false;
		const actor = _resolveUsesCountActor(actorTarget.actorScope, effect, evalData);
		if (!(actor instanceof Actor)) return false;
		if (actorTarget.actorScope) _registerOriginUsesPermissionOverride({ updateArrays, id, baseId, ownerActor: actor, evalData });
		const availability = _getUsesCountAvailabilityData({ rawUsesCount: hasCount, effect, evalData, debug });
		const selection = _getOptinSelectionValueById(evalData, id, baseId);
		const choice = selection?.slot ? availability.spellSlotChoices.find((choice) => choice.slot === selection.slot) : availability.spellSlotChoices[0];
		if (!choice || (selection?.slot && _getOptinSelectionScale(selection) !== choice.scale)) return false;
		const updates = { [`system.spells.${choice.slot}.value`]: choice.available - 1 };
		const entry = { name: effect.name, context: { uuid: actor.uuid, updates, spellSlot: { slot: choice.slot, scale: choice.scale } } };
		if (actor.isOwner) actorUpdates.push(entry);
		else actorUpdatesGM.push(entry);
	} else if (!isOnce && hasCount) {
		const parsedCount = _parseUsesCountSpec(hasCount);
		const actorTarget = _parseUsesCountActorTarget(parsedCount.target);
		const consumptionTarget = _normalizeUsesCountTarget(actorTarget.target);
		const scopedActor = actorTarget.actorScope ? _resolveUsesCountActor(actorTarget.actorScope, effect, evalData) : null;
		if (actorTarget.actorScope && (!scopedActor || !consumptionTarget || consumptionTarget.toLowerCase() === 'origin' || Number.isFinite(Number(consumptionTarget)))) return false;
		const isOwner = actorTarget.actorScope ? scopedActor.isOwner : effect.isOwner;
		const consumptionValue = parsedCount.consume;
		const usesCountOp = parsedCount.op === 'set' ? 'set' : 'delta';
		if (usesCountOp === 'set' && !String(consumptionValue ?? '').trim()) return false;
		const lowerConsumptionTarget = consumptionTarget.toLowerCase();
		const hasOrigin = lowerConsumptionTarget === 'origin';
		let isNumber;
		if (!hasOrigin && !actorTarget.actorScope) {
			const numericTarget = _resolveUsesCountNumericTarget(consumptionTarget, evalData, debug);
			if (Number.isFinite(numericTarget)) isNumber = numericTarget;
		}
		let consume = _resolveUsesCountConsumeValue(consumptionValue, evalData, debug); //consume Integer or 1; usage: usesCount=5,2 meaning consume 2 uses per activation. Can be negative, giving back.
		if (recover && Number.isFinite(Number(consume))) consume = -Math.abs(Number(consume));
		const usesCountAvailability = _getUsesCountAvailabilityData({ rawUsesCount: hasCount, effect, evalData, debug });
		const resolvedScaling = _resolveUsesCountScalingSpec(parsedCount, usesCountAvailability, evalData, debug, { recover });
		const shouldResolveScaledConsume = !!resolvedScaling || isOptin;
		if (shouldResolveScaledConsume) {
			const optinSelection = _getOptinSelectionValueById(evalData, id, baseId);
			let selectedScale = null;
			const scaleSign = Number(parsedCount?.scalingSign) < 0 ? -1 : 1;
			if (_isOptinSelectionActive(optinSelection)) {
				selectedScale = _getOptinSelectionScale(optinSelection);
				if (Number.isFinite(selectedScale)) consume = selectedScale * scaleSign;
			}
			_logUsesCount('scale-selection', {
				effect: effect?.name,
				hook,
				actorType,
				id,
				baseId,
				isOptin,
				hasScaling: !!resolvedScaling,
				scalingSign: scaleSign,
				optinSelection: JSON.stringify(optinSelection ?? null),
				selectedScale,
				consumeAfterScale: consume,
			});
		}
		if (recover && Number.isFinite(Number(consume))) consume = -Math.abs(Number(consume));
		_logUsesCount('parsed', {
			effect: effect?.name,
			hook,
			actorType,
			id,
			target: consumptionTarget,
			consume,
			partialConsume,
			raw: hasCount,
			mode: usesCountOp,
		});

		if (!isNaN(isNumber)) {
			if (isNumber === 0 && consume >= 0) {
				_logUsesCount('blocked', { effect: effect?.name, id, reason: 'counter-is-zero', target: consumptionTarget });
				return false;
			}

			const appliedConsume = usesCountOp === 'delta' && partialConsume && consume > 0 ? Math.min(consume, isNumber) : consume;
			const newUses = _applyUsesCountOperation(isNumber, appliedConsume, usesCountOp);

			if (!Number.isFinite(newUses) || newUses < 0) {
				_logUsesCount('blocked', {
					effect: effect?.name,
					id,
					reason: 'counter-below-zero',
					target: consumptionTarget,
					current: isNumber,
					consume,
					appliedConsume,
					next: newUses,
				});
				return false; //if you need to consume more uses than available (can only happen if moreUses exists)
			}

			if (newUses === 0 && !isTransfer) {
				if (isOwner) effectDeletions.push({ name: effect.name, uuid: effect.uuid });
				else effectDeletionsGM.push({ name: effect.name, uuid: effect.uuid });
			} else {
				let changes = foundry.utils.duplicate(effect.system.changes);
				const index = changeIndex >= 0 && changeIndex < changes.length && changes[changeIndex]?.key === change.key ? changeIndex : changes.findIndex((c) => c.key === change.key);

				if (index >= 0) {
					changes[index].value = _replaceUsesCountLiteral(changes[index].value, newUses);

					if (!isTransfer) {
						if (isOwner) effectUpdates.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes } } });
						else effectUpdatesGM.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes } } });
					} else {
						const hasInitialUsesFlag = effect.getFlag('automated-conditions-5e', 'initialUses')?.[effect.id]?.initialUses;
						if (newUses === 0) {
							if (!hasInitialUsesFlag) {
								if (isOwner) effectUpdates.push({ name: effect.name, context: { uuid: effect.uuid, updates: { disabled: true } } });
								else effectUpdatesGM.push({ name: effect.name, context: { uuid: effect.uuid, updates: { disabled: true } } });
							} else {
								changes[index].value = _replaceUsesCountLiteral(changes[index].value, hasInitialUsesFlag);
								if (isOwner) effectUpdates.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes, disabled: true } } });
								else effectUpdatesGM.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes, disabled: true } } });
							}
						} else {
							if (!hasInitialUsesFlag) {
								if (isOwner)
									effectUpdates.push({
										name: effect.name,
										context: { uuid: effect.uuid, updates: { 'system.changes': changes, 'flags.automated-conditions-5e': { initialUses: { [effect.id]: { initialUses: isNumber } } } } },
									});
								else
									effectUpdatesGM.push({
										name: effect.name,
										context: { uuid: effect.uuid, updates: { 'system.changes': changes, 'flags.automated-conditions-5e': { initialUses: { [effect.id]: { initialUses: isNumber } } } } },
									});
							} else {
								if (isOwner) effectUpdates.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes } } });
								else effectUpdatesGM.push({ name: effect.name, context: { uuid: effect.uuid, updates: { 'system.changes': changes } } });
							}
						}
					}
				}
			}
		} else {
			let itemActivityfromUuid = actorTarget.actorScope && _parseUsesCountItemTarget(parsedCount.target) ? null : _safeFromUuidSync(consumptionTarget);
			if (hasOrigin) {
				itemActivityfromUuid = _getEffectOriginItemOrActivity(effect);
				if (!itemActivityfromUuid) {
					ui.notifications.error(
						`AC5E could not resolve the item or activity for usesCount=origin in ${effect.name}.`,
					);
					return false;
				}
			}
			if (itemActivityfromUuid) {
				const item = itemActivityfromUuid instanceof Item && itemActivityfromUuid;
				const activity = !item && itemActivityfromUuid.type !== 'undefined' && itemActivityfromUuid;
				_logUsesCount('resolve-document', {
					effect: effect?.name,
					id,
					target: consumptionTarget,
					documentType:
						activity ? 'activity'
						: item ? 'item'
						: 'unknown',
					documentUuid: activity?.uuid ?? item?.uuid ?? null,
				});
				if (hasOrigin) {
					const ownerActor = _resolveUsesCountOwnerActor(itemActivityfromUuid);
					_registerOriginUsesPermissionOverride({ updateArrays, id, baseId, ownerActor, evalData });
				}
				const { currentUses, currentQuantity, usesMax, usesSource } = _getUsesState({ item, activity });
				if (currentUses === false && currentQuantity === false) return false;
				const updated = updateUsesCount({
					effect,
					item,
					activity,
					currentUses,
					currentQuantity,
					usesMax,
					usesSource,
					consume,
					mode: usesCountOp,
					partialConsume,
					id,
					baseId,
					activityUpdates,
					activityUpdatesGM,
					itemUpdates,
					itemUpdatesGM,
				});
				if (!updated) return false;
			} else {
				const actor = scopedActor ?? effect.target;
				const itemTarget = _parseUsesCountItemTarget(parsedCount.target);
				if (itemTarget) {
					const document = _resolveUsesCountItemDocument(itemTarget, effect, evalData);
					if (!document) return false;
					if (itemTarget.actorScope) {
						_registerOriginUsesPermissionOverride({ updateArrays, id, baseId, ownerActor: _resolveUsesCountOwnerActor(document), evalData });
					}
					let item, activity;
					if (document instanceof Item) item = document;
					else {
						activity = document;
						item = activity.item;
					}
					const { currentUses, currentQuantity, usesMax, usesSource } = _getUsesState({ item, activity });
					if (currentUses === false && currentQuantity === false) return false;
					const updated = updateUsesCount({
						effect,
						item,
						activity,
						currentUses,
						currentQuantity,
						usesMax,
						usesSource,
						consume,
						mode: usesCountOp,
						partialConsume,
						id,
						baseId,
						activityUpdates,
						activityUpdatesGM,
						itemUpdates,
						itemUpdatesGM,
					});
					if (!updated) return false;
				} else {
					if (!(actor instanceof Actor)) return false;
					if (actorTarget.actorScope) _registerOriginUsesPermissionOverride({ updateArrays, id, baseId, ownerActor: actor, evalData });
					/*if (['hp', 'hd', 'exhaustion', 'inspiration', 'death', 'currency', 'spell', 'resources', 'walk'].includes(commaSeparated[0].toLowerCase()))*/
					const consumptionActor = actorTarget.actorScope ? _ac5eActorRollData(null, null, actor) : actor.getRollData();
					const uuid = consumptionActor?.uuid ?? actor.uuid;
					_logUsesCount('resolve-actor-attr', {
						effect: effect?.name,
						id,
						target: consumptionTarget,
						actorUuid: uuid,
					});
					if (lowerConsumptionTarget.includes('flag')) {
						const flagPath = _resolveUpdateTargetPropertyPath(consumptionTarget);
						if (!flagPath.startsWith('flags.')) return false;
						let value = foundry.utils.getProperty(consumptionActor, flagPath);
						if (!Number(value)) value = 0;
						const newValue = _applyUsesCountOperation(value, consume, usesCountOp);
						if (!Number.isFinite(newValue) || newValue < 0) return false;
						if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { [flagPath]: newValue } } });
						else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { [flagPath]: newValue } } });
					} else {
						const attr = consumptionTarget.toLowerCase();
						const numericConsume = Number(consume);
						const hasNumericConsume = Number.isFinite(numericConsume);
						const customName = _extractCustomNameFromValue(change.value);
						const applyFinalStandOverride = (finalStandLabel) => {
							if (!finalStandLabel) return;
							_registerUsesOverride(updateArrays, id, baseId, {
								forceOptin: true,
								forceDescription: true,
								labelSuffix: finalStandLabel,
								labelName: customName ?? undefined,
								preferCustomName: !!customName,
							});
							isOptin = true;
						};
						if (attr.includes('death')) {
							if (!hasNumericConsume) return false;
							const type = attr.includes('fail') ? 'attributes.death.failure' : 'attributes.death.success';
							const valueRaw = foundry.utils.getProperty(actor, `system.${type}`) ?? foundry.utils.getProperty(actor, type);
							const value = Number(valueRaw);
							if (!Number.isFinite(value)) return false;
							let appliedConsume = numericConsume;
							if (usesCountOp === 'delta' && partialConsume && numericConsume > 0) {
								const remaining = Math.max(0, 3 - value);
								if (remaining <= 0) return false;
								appliedConsume = Math.min(numericConsume, remaining);
							}
							const newValue = _applyUpdateOperation(value, appliedConsume, usesCountOp === 'set' ? 'set' : 'delta');
							if (newValue < 0 || newValue > 3) return false;
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { [`system.${type}`]: newValue } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { [`system.${type}`]: newValue } } });
						} else if (attr.includes('hpmax')) {
							const { tempmax, max, value } = consumptionActor?.attributes?.hp ?? {};
							if (![tempmax, max, value].every((v) => Number.isFinite(Number(v)))) return false;
							const hpTempmax = Number(tempmax);
							const hpMax = Number(max);
							const hpValue = Number(value);
							const newTempmax = _applyUsesCountOperation(hpTempmax, consume, usesCountOp);
							const newMax = hpMax + newTempmax;
							if (newMax < 0) return false;
							if (hasNumericConsume && numericConsume > 0 && newMax <= 0) applyFinalStandOverride(_buildFinalStandDescription(newMax));
							const noConcentration = !(newMax >= hpValue || String(change.value ?? '').toLowerCase().includes('noconc')); //shouldn't trigger concentration check if it wouldn't lead to hp drop or user indicated
							if (isOwner)
								actorUpdates.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.tempmax': newTempmax }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.tempmax': newTempmax }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
						} else if (attr.includes('hptemp')) {
							const { temp } = consumptionActor?.attributes?.hp ?? {};
							if (!Number.isFinite(Number(temp))) return false;
							const hpTemp = Number(temp);
							const newTemp = _applyUsesCountOperation(hpTemp, consume, usesCountOp);
							if (newTemp < 0) return false;
							const noConcentration = !(newTemp >= hpTemp || String(change.value ?? '').toLowerCase().includes('noconc')); //shouldn't trigger concentration check if it wouldn't lead to temphp drop or user indicated
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.temp': newTemp }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.temp': newTemp }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
						} else if (attr.includes('hp')) {
							const { value } = consumptionActor?.attributes?.hp ?? {};
							if (!Number.isFinite(Number(value))) return false;
							const hpValue = Number(value);
							const newValue = _applyUsesCountOperation(hpValue, consume, usesCountOp);
							if (hasNumericConsume && numericConsume > 0 && newValue <= 0) applyFinalStandOverride(_buildFinalStandDescription(newValue));
							const noConcentration = !(newValue >= hpValue || String(change.value ?? '').toLowerCase().includes('noconc')); //shouldn't trigger concentration check if it wouldn't lead to hp drop or user indicated
							if (isOwner)
								actorUpdates.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.value': newValue }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.hp.value': newValue }, options: { dnd5e: { concentrationCheck: noConcentration } } } });
						} else if (attr.includes('exhaustion')) {
							const value = Number(consumptionActor?.attributes?.exhaustion);
							if (!Number.isFinite(value)) return false;
							const newValue = _applyUsesCountOperation(value, consume, usesCountOp);
							const max = CONFIG?.DND5E?.conditionTypes?.exhaustion?.levels ?? 6;
							if (newValue < 0 || newValue > max) return false; //@to-do, allow when opt-ins are implemented (with an asterisk that it would drop the user unconscious if used)!
							if (hasNumericConsume && numericConsume < 0 && Number.isFinite(max) && newValue >= max) applyFinalStandOverride(_buildFinalStandDescription(newValue));
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.exhaustion': newValue } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.exhaustion': newValue } } });
						} else if (attr.includes('inspiration')) {
							const value = consumptionActor?.attributes?.inspiration ? 1 : 0;
							const newValue = _applyUsesCountOperation(value, consume, usesCountOp);
							if (newValue < 0 || newValue > 1) return false; //@to-do: double check logic
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.inspiration': !!newValue } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { 'system.attributes.inspiration': !!newValue } } });
						} else if (attr.includes('abilities.') && attr.endsWith('.value')) {
							const abilityMatch = attr.match(/(?:^|\.)(?:system\.)?abilities\.([a-z0-9]+)\.value$/);
							const abilityId = abilityMatch?.[1];
							if (!abilityId) return false;
							const valueRaw = foundry.utils.getProperty(consumptionActor, `abilities.${abilityId}.value`) ?? foundry.utils.getProperty(consumptionActor, `system.abilities.${abilityId}.value`);
							const value = Number(valueRaw);
							if (!Number.isFinite(value)) return false;
							const newValue = _applyUsesCountOperation(value, consume, usesCountOp);
							if (newValue < 0) return false;
							if (hasNumericConsume && numericConsume > 0 && newValue <= 0) applyFinalStandOverride(_buildFinalStandDescription(newValue));
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { [`system.abilities.${abilityId}.value`]: newValue } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { [`system.abilities.${abilityId}.value`]: newValue } } });
						} else if (attr.includes('hd')) {
							const hdActor =
								consumptionActor instanceof Actor ? consumptionActor
								: actor;
							const hdData = hdActor?.system?.attributes?.hd ?? hdActor?.attributes?.hd;
							const { max, value, classes } = hdData ?? {};
							if (!(hdActor instanceof Actor) || !hdData?.classes) return false;
							const nextHdValue = _applyUsesCountOperation(value, consume, usesCountOp);
							if (!Number.isFinite(nextHdValue) || nextHdValue < 0 || nextHdValue > max) return false;

							const hdClasses = Array.from(classes)
								.sort((a, b) => Number(a.system.hd.denomination.split('d')[1]) - Number(b.system.hd.denomination.split('d')[1]))
								.map((item) => ({ uuid: item.uuid, hd: item.system.hd }));

							const consumeLargest = attr.includes('large');
							const consumeSmallest = attr.includes('small');

							const type =
								consumeSmallest ? 'smallest'
								: consumeLargest ? 'largest'
								: consume > 0 ? 'smallest'
								: 'largest';
							let remaining = consume; // positive = consume, negative = give back

							const pushUpdate = (uuid, newSpent) => {
								const entry = { id, baseId, name: effect.name, context: { uuid, updates: { 'system.hd.spent': newSpent } } };
								if (isOwner) itemUpdates.push(entry);
								else itemUpdatesGM.push(entry);
							};

							if (type === 'smallest') {
								if (remaining > 0) {
									// consume from available value
									let toConsume = remaining;
									for (let i = 0; i < hdClasses.length && toConsume > 0; i++) {
										const {
											uuid,
											hd: { max, value: val, spent },
										} = hdClasses[i];
										if (!val) continue;
										const take = Math.min(toConsume, val);
										const newSpent = spent + take;
										pushUpdate(uuid, newSpent);
										toConsume -= take;
									}
									remaining = toConsume;
								} else if (remaining < 0) {
									// give back (restore spent)
									let toRestore = Math.abs(remaining);
									for (let i = 0; i < hdClasses.length && toRestore > 0; i++) {
										const {
											uuid,
											hd: { spent },
										} = hdClasses[i];
										if (!spent) continue;
										const give = Math.min(toRestore, spent);
										const newSpent = spent - give;
										pushUpdate(uuid, newSpent);
										toRestore -= give;
									}
									remaining = -toRestore; // remaining negative if still need to restore
								}
							} else if (type === 'largest') {
								if (remaining > 0) {
									let toConsume = remaining;
									for (let i = hdClasses.length - 1; i >= 0 && toConsume > 0; i--) {
										const {
											uuid,
											hd: { max, value: val, spent },
										} = hdClasses[i];
										if (!val) continue;
										const take = Math.min(toConsume, val);
										const newSpent = spent + take;
										pushUpdate(uuid, newSpent);
										toConsume -= take;
									}
									remaining = toConsume;
								} else if (remaining < 0) {
									let toRestore = Math.abs(remaining);
									for (let i = hdClasses.length - 1; i >= 0 && toRestore > 0; i--) {
										const {
											uuid,
											hd: { spent },
										} = hdClasses[i];
										if (!spent) continue;
										const give = Math.min(toRestore, spent);
										const newSpent = spent - give;
										pushUpdate(uuid, newSpent);
										toRestore -= give;
									}
									remaining = -toRestore;
								}
							} else return false;
						} else {
							const availableResources = CONFIG.DND5E.consumableResources;
							const type = availableResources.find((r) => r.includes(attr));
							if (!type) return false;
							const resource = foundry.utils.getProperty(consumptionActor, type);
							let newValue;
							if (!resource && resource !== 0) return false;
							else if (resource instanceof Object) {
								const { max, value } = resource;
								newValue = _applyUsesCountOperation(value, consume, usesCountOp);
								if (newValue < 0 || newValue > max) return false;
							} else if (typeof resource === 'number') {
								newValue = _applyUsesCountOperation(resource, consume, usesCountOp);
								if (newValue < 0) return false;
							}
							if (isOwner) actorUpdates.push({ name: effect.name, context: { uuid, updates: { [`system.${type}`]: newValue } } });
							else actorUpdatesGM.push({ name: effect.name, context: { uuid, updates: { [`system.${type}`]: newValue } } });
						}
					}
				}
			}
		}
	}
	const annotatePendingEntry = (entry) => {
		if (!entry || typeof entry !== 'object') return entry;
		entry.id ??= id;
		entry.baseId ??= baseId;
		return entry;
	};
	for (const updates of Object.values(pendingUpdates)) {
		if (!Array.isArray(updates)) continue;
		for (const updateEntry of updates) annotatePendingEntry(updateEntry);
	}
	const hasPendingUpdates = Object.values(pendingUpdates).some((updates) => updates.length);
	if (hasPendingUpdates || hasCadence) {
		const cadenceAnchor = _resolveCadenceAnchor(combat, evalData);
		updateArrays.pendingUses.push({
			id,
			baseId,
			name: effect.name,
			cadence,
			cadenceId: cadence?.endsWith('PerTarget') ? cadenceUse.id : undefined,
			cadenceCombatUuid: combat?.active ? combat.uuid : undefined,
			cadenceTurn: cadenceAnchor.turn,
			cadenceCombatantId: cadenceAnchor.combatantId,
			optin: isOptin,
			...pendingUpdates,
		});
	}
	return true;
}

export function _applyPendingUses(pendingUses = []) {
	if (!pendingUses?.length) return Promise.resolve();
	const validActivityUpdates = [];
	const validActivityUpdatesGM = [];
	const validActorUpdates = [];
	const validActorUpdatesGM = [];
	const validStatusToggles = [];
	const validStatusTogglesGM = [];
	const validEffectDeletions = [];
	const validEffectDeletionsGM = [];
	const validEffectUpdates = [];
	const validEffectUpdatesGM = [];
	const validItemUpdates = [];
	const validItemUpdatesGM = [];
	const getUuid = (entry) => {
		if (typeof entry === 'string') return entry;
		if (entry && typeof entry === 'object') return entry.uuid ?? entry.context?.uuid;
		return undefined;
	};
	const getUpdates = (entry) => entry?.updates ?? entry?.context?.updates;
	const getOptions = (entry) => entry?.options ?? entry?.context?.options;
	const pushContexts = (entries, target) => {
		for (const entry of entries ?? []) {
			const context = entry?.context ?? entry;
			if (!context) continue;
			if (Array.isArray(context)) {
				for (const nested of context) {
					if (nested) target.push(nested);
				}
				continue;
			}
			target.push(context);
		}
	};

	for (const pending of pendingUses) {
		pushContexts(pending.activityUpdates, validActivityUpdates);
		pushContexts(pending.activityUpdatesGM, validActivityUpdatesGM);
		pushContexts(pending.actorUpdates, validActorUpdates);
		pushContexts(pending.actorUpdatesGM, validActorUpdatesGM);
		pushContexts(pending.statusToggles, validStatusToggles);
		pushContexts(pending.statusTogglesGM, validStatusTogglesGM);
		for (const entry of pending.effectDeletions ?? []) {
			const uuid = getUuid(entry);
			if (typeof uuid === 'string' && uuid.length) validEffectDeletions.push(uuid);
		}
		for (const entry of pending.effectDeletionsGM ?? []) {
			const uuid = getUuid(entry);
			if (typeof uuid === 'string' && uuid.length) validEffectDeletionsGM.push(uuid);
		}
		pushContexts(pending.effectUpdates, validEffectUpdates);
		pushContexts(pending.effectUpdatesGM, validEffectUpdatesGM);
		pushContexts(pending.itemUpdates, validItemUpdates);
		pushContexts(pending.itemUpdatesGM, validItemUpdatesGM);
	}
	const cadencePromise = _recordCadencePendingUses(pendingUses).catch((err) => console.warn('AC5E cadence tracking failed', err));

	const queuePromise = ac5eQueue
		.add(async () => {
			try {
				const allPromises = [];
				const uniqueEffectDeletionUuids = Array.from(new Set(validEffectDeletions.filter((uuid) => typeof uuid === 'string' && uuid.length)));

				allPromises.push(...uniqueEffectDeletionUuids.map((uuid) => _safeDeleteByUuid(uuid, { source: 'queue-pendingUses' })));
				allPromises.push(
					...validEffectUpdates.map((v) => {
						const uuid = getUuid(v);
						const updates = getUpdates(v);
						if (typeof uuid !== 'string' || !updates) return Promise.resolve(null);
						const doc = _safeFromUuidSync(uuid);
						return doc ? doc.update(updates) : Promise.resolve(null);
					}),
				);
				allPromises.push(
					..._applyUsesCountUpdates(validItemUpdates),
				);
				allPromises.push(
					...validActorUpdates.map((v) => {
						const uuid = getUuid(v);
						const updates = getUpdates(v);
						if (typeof uuid !== 'string' || !updates) return Promise.resolve(null);
						const doc = _safeFromUuidSync(uuid);
						return doc ? (v.spellSlot ? consumeSpellSlot(doc, v.spellSlot) : doc.update(updates, getOptions(v))) : Promise.resolve(null);
					}),
				);
				allPromises.push(
					...validStatusToggles.map((v) => {
						const uuid = getUuid(v);
						const statusId = `${v?.statusId ?? ''}`.trim();
						if (typeof uuid !== 'string' || !statusId) return Promise.resolve(null);
						const doc = _safeFromUuidSync(uuid);
						if (!(doc instanceof Actor) || typeof doc.toggleStatusEffect !== 'function') return Promise.resolve(null);
						return doc.toggleStatusEffect(statusId, { active: !!v?.active });
					}),
				);
				allPromises.push(
					..._applyUsesCountUpdates(validActivityUpdates),
				);
				const settled = await Promise.allSettled(allPromises);

				const errors = settled
					.map((r, i) => ({ r, i }))
					.filter((x) => x.r.status === 'rejected')
					.map((x) => ({ index: x.i, reason: x.r.reason }));

				if (errors.length) {
					console.error('Some queued updates failed:', errors);
				}
			} catch (err) {
				console.error('Queued job error:', err);
				throw err;
			}
		})
		.catch((err) => console.error('Queued job failed', err));

	const uniqueEffectDeletionsGM = Array.from(new Set(validEffectDeletionsGM.filter((uuid) => typeof uuid === 'string' && uuid.length)));
	_doQueries({ validActivityUpdatesGM, validActorUpdatesGM, validStatusTogglesGM, validEffectDeletionsGM: uniqueEffectDeletionsGM, validEffectUpdatesGM, validItemUpdatesGM });
	return Promise.all([queuePromise, cadencePromise]).then(() => undefined);
}

function _asFiniteNumber(value) {
	const numeric = Number(value);
	return Number.isFinite(numeric) ? numeric : null;
}

function _resolveUsesCountConsumeValue(consumptionValue, evalData, debug) {
	if (!consumptionValue) return 1;
	const trimmedConsumption = typeof consumptionValue === 'string' ? consumptionValue.trim() : consumptionValue;
	const directNumber = Number(trimmedConsumption);
	if (Number.isFinite(directNumber)) return directNumber;
	if (_looksLikeFormulaExpression(String(trimmedConsumption ?? ''))) {
		let evaluated = evalDiceExpression(consumptionValue);
		if (!isNaN(evaluated)) return evaluated;
		evaluated = _ac5eSafeEval({ expression: consumptionValue, sandbox: evalData, mode: 'formula', debug });
		if (!isNaN(evaluated)) return evaluated;
		evaluated = evalDiceExpression(evaluated);
		if (!isNaN(evaluated)) return evaluated;
	}
	return 1;
}

function _resolveUsesCountNumericTarget(consumptionTarget, evalData, debug) {
	if (_parseUsesCountItemTarget(consumptionTarget)) return null;
	const directTargetNumber = Number(consumptionTarget);
	if (Number.isFinite(directTargetNumber)) return directTargetNumber;
	if (/^(?:Actor|Scene|Compendium)\.|^flags?\./i.test(consumptionTarget)) return null;
	if ((CONFIG?.DND5E?.consumableResources ?? []).some((path) => path.toLowerCase().includes(consumptionTarget.toLowerCase()))) return null;
	if (_looksLikeFormulaExpression(consumptionTarget)) {
		let evaluatedTarget = evalDiceExpression(consumptionTarget);
		if (!isNaN(evaluatedTarget)) return evaluatedTarget;
		evaluatedTarget = _ac5eSafeEval({ expression: consumptionTarget, sandbox: evalData, mode: 'formula', debug });
		const evaluatedTargetNumber = Number(evaluatedTarget);
		if (Number.isFinite(evaluatedTargetNumber)) return evaluatedTargetNumber;
		evaluatedTarget = evalDiceExpression(String(evaluatedTarget ?? ''));
		if (!isNaN(evaluatedTarget)) return evaluatedTarget;
	}
	return null;
}

function _buildUsesCountScalingContext(availability) {
	const usesAvailable = _asFiniteNumber(availability?.available);
	const usesMissing = _asFiniteNumber(availability?.missing);
	const usesMax = usesAvailable !== null && usesMissing !== null ? usesAvailable + usesMissing : usesAvailable;
	return { usesAvailable, usesMissing, usesMax };
}

function _resolveUsesCountScalingNumber(rawValue, context, evalData, debug, fallback = null) {
	if (rawValue === undefined || rawValue === null || rawValue === '') return fallback;
	if (typeof rawValue === 'number') return Number.isFinite(rawValue) ? rawValue : fallback;
	if (typeof rawValue !== 'string') return fallback;
	const expression = String(rawValue).trim();
	const direct = Number(expression);
	if (Number.isFinite(direct)) return direct;
	const scalingSandbox = {
		...evalData,
		usesAvailable: context.usesAvailable,
		usesMissing: context.usesMissing,
		usesMax: context.usesMax,
	};
	let evaluated = _ac5eSafeEval({ expression, sandbox: scalingSandbox, mode: 'formula', debug });
	const numericEvaluated = Number(evaluated);
	if (Number.isFinite(numericEvaluated)) return numericEvaluated;
	if (typeof evaluated !== 'string' && typeof evaluated !== 'number') return fallback;
	evaluated = evalDiceExpression(evaluated);
	return !isNaN(evaluated) ? evaluated : fallback;
}

function _resolveUsesCountScalingSpec(parsedCount, availability, evalData, debug, { recover = false } = {}) {
	if (!parsedCount?.scaling) return null;
	const context = _buildUsesCountScalingContext(availability);
	const min = Math.floor(_resolveUsesCountScalingNumber(parsedCount.scaling.min, context, evalData, debug, 1));
	const defaultMax = context.usesMax ?? context.usesAvailable;
	let max = Math.floor(_resolveUsesCountScalingNumber(parsedCount.scaling.max, context, evalData, debug, defaultMax));
	const step = Math.floor(_resolveUsesCountScalingNumber(parsedCount.scaling.step, context, evalData, debug, 1));
	const cap = recover || Number(parsedCount?.scalingSign) < 0 ? context.usesMissing : context.usesAvailable;
	if (Number.isFinite(cap)) max = Math.min(max, cap);
	if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step)) return null;
	if (max < min || step <= 0) return null;
	return { min, max, step };
}

function _getUsesCountAvailabilityData({ rawUsesCount, effect, evalData, debug }) {
	const result = (available = null, missing = null) => ({ available, missing });
	if (typeof rawUsesCount !== 'string' || !rawUsesCount.trim()) return result();
	const parsedCount = _parseUsesCountSpec(rawUsesCount);
	const actorTarget = _parseUsesCountActorTarget(parsedCount.target);
	const consumptionTarget = _normalizeUsesCountTarget(actorTarget.target);
	if (!consumptionTarget) return result();
	const actor = _resolveUsesCountActor(actorTarget.actorScope, effect, evalData);
	if (actorTarget.actorScope && (!actor || consumptionTarget.toLowerCase() === 'origin' || Number.isFinite(Number(consumptionTarget)))) return result();
	if (parseSpellSlotTarget(consumptionTarget)) {
		const bound = (value, fallback) => {
			const level = String(value ?? '').match(/^spell([1-9]\d*)$/i);
			return level ? Number(level[1]) : _resolveUsesCountScalingNumber(value, {}, evalData, debug, fallback);
		};
		const spellSlotChoices = getSpellSlotChoices(consumptionTarget, actor?.system?.spells, {
			min: bound(parsedCount.scaling?.min, 1),
			max: bound(parsedCount.scaling?.max, getMaxSpellSlotLevel()),
			step: bound(parsedCount.scaling?.step, 1),
		});
		return { available: spellSlotChoices.length, missing: null, spellSlotChoices };
	}
	const lowerConsumptionTarget = consumptionTarget.toLowerCase();
	const hasOrigin = lowerConsumptionTarget === 'origin';
	const consume = _resolveUsesCountConsumeValue(parsedCount.consume, evalData, debug);
	if (!hasOrigin && !actorTarget.actorScope) {
		const numericTarget = _resolveUsesCountNumericTarget(consumptionTarget, evalData, debug);
		if (Number.isFinite(numericTarget)) return result(numericTarget, null);
	}
	let itemActivityfromUuid = actorTarget.actorScope && _parseUsesCountItemTarget(parsedCount.target) ? null : _safeFromUuidSync(consumptionTarget);
	if (hasOrigin) {
		itemActivityfromUuid = _getEffectOriginItemOrActivity(effect);
		if (!itemActivityfromUuid) return result();
	}
	if (itemActivityfromUuid) {
		const item = itemActivityfromUuid instanceof Item && itemActivityfromUuid;
		const activity = !item && itemActivityfromUuid?.type !== 'undefined' && itemActivityfromUuid;
		const { currentUses, currentQuantity, usesMax } = _getUsesState({ item, activity });
		if (currentUses !== false) return result(currentUses, Number.isFinite(Number(usesMax)) ? Math.max(0, Number(usesMax) - Number(currentUses)) : null);
		if (currentQuantity !== false) return result(currentQuantity, null);
		return result();
	}
	const itemTarget = _parseUsesCountItemTarget(parsedCount.target);
	if (itemTarget) {
		const document = _resolveUsesCountItemDocument(itemTarget, effect, evalData);
		if (!document) return result();
		let item;
		let activity;
		if (document instanceof Item) item = document;
		else {
			activity = document;
			item = activity.item;
		}
		const { currentUses, currentQuantity, usesMax } = _getUsesState({ item, activity });
		if (currentUses !== false) return result(currentUses, Number.isFinite(Number(usesMax)) ? Math.max(0, Number(usesMax) - Number(currentUses)) : null);
		if (currentQuantity !== false) return result(currentQuantity, null);
		return result();
	}
	if (!(actor instanceof Actor)) return result();
	const consumptionActor = actorTarget.actorScope ? _ac5eActorRollData(null, null, actor) : actor.getRollData();
	if (!consumptionActor) return result();
	if (lowerConsumptionTarget.includes('flag')) {
		const value = lowerConsumptionTarget.startsWith('flag') ? foundry.utils.getProperty(consumptionActor, consumptionTarget) : foundry.utils.getProperty(evalData, consumptionTarget);
		const numericValue = Number(value);
		return result(Number.isFinite(numericValue) ? numericValue : null, null);
	}
	const attr = consumptionTarget.toLowerCase();
	if (attr.includes('death')) {
		const type = attr.includes('fail') ? 'attributes.death.failure' : 'attributes.death.success';
		const valueRaw = foundry.utils.getProperty(consumptionActor, `system.${type}`) ?? foundry.utils.getProperty(consumptionActor, type);
		const value = Number(valueRaw);
		if (!Number.isFinite(value)) return result();
		return result(Number(consume) < 0 ? value : Math.max(0, 3 - value), Number(consume) < 0 ? Math.max(0, 3 - value) : value);
	}
	if (attr.includes('hpmax')) {
		const { tempmax, max, value } = consumptionActor?.attributes?.hp ?? {};
		if (![tempmax, max, value].every((v) => Number.isFinite(Number(v)))) return result();
		const totalMax = Number(max) + Number(tempmax);
		return result(totalMax, Math.max(0, totalMax - Number(value)));
	}
	if (attr.includes('hptemp')) {
		const { temp } = consumptionActor?.attributes?.hp ?? {};
		const numericTemp = Number(temp);
		return result(Number.isFinite(numericTemp) ? numericTemp : null, null);
	}
	if (attr.includes('hp')) {
		const { value, max, tempmax } = consumptionActor?.attributes?.hp ?? {};
		const numericValue = Number(value);
		const numericMax = Number(max);
		const numericTempmax = Number(tempmax);
		return result(Number.isFinite(numericValue) ? numericValue : null, Number.isFinite(numericValue) && Number.isFinite(numericMax) && Number.isFinite(numericTempmax) ? Math.max(0, numericMax + numericTempmax - numericValue) : null);
	}
	if (attr.includes('exhaustion')) {
		const current = Number(consumptionActor?.attributes?.exhaustion);
		const max = Number(CONFIG?.DND5E?.conditionTypes?.exhaustion?.levels ?? 6);
		return result(Number.isFinite(current) ? current : null, Number.isFinite(current) && Number.isFinite(max) ? Math.max(0, max - current) : null);
	}
	if (attr.includes('inspiration')) {
		const current = consumptionActor?.attributes?.inspiration ? 1 : 0;
		return result(current, Math.max(0, 1 - current));
	}
	if (attr.includes('abilities.') && attr.endsWith('.value')) {
		const abilityMatch = attr.match(/(?:^|\.)(?:system\.)?abilities\.([a-z0-9]+)\.value$/);
		const abilityId = abilityMatch?.[1];
		if (!abilityId) return result();
		const valueRaw = foundry.utils.getProperty(consumptionActor, `abilities.${abilityId}.value`) ?? foundry.utils.getProperty(consumptionActor, `system.abilities.${abilityId}.value`);
		const current = Number(valueRaw);
		return result(Number.isFinite(current) ? current : null, null);
	}
	if (attr.includes('hd')) {
		const { value, max } = consumptionActor?.attributes?.hd ?? {};
		const current = Number(value);
		const numericMax = Number(max);
		return result(Number.isFinite(current) ? current : null, Number.isFinite(current) && Number.isFinite(numericMax) ? Math.max(0, numericMax - current) : null);
	}
	const availableResources = CONFIG.DND5E.consumableResources;
	const type = availableResources.find((resourcePath) => resourcePath.includes(attr));
	if (!type) return result();
	const resource = foundry.utils.getProperty(consumptionActor, type);
	if (resource === null || resource === undefined) return result();
	const isResourceObject = typeof resource === 'object';
	const current = Number(isResourceObject ? resource.value : resource);
	const numericMax = Number(isResourceObject ? resource.max : type.endsWith('.value') ? foundry.utils.getProperty(consumptionActor, `${type.slice(0, -6)}.max`) : undefined);
	return result(Number.isFinite(current) ? current : null, Number.isFinite(current) && Number.isFinite(numericMax) ? Math.max(0, numericMax - current) : null);
}

function _getUsesState({ item, activity }) {
	const itemUsesMax = item ? _asFiniteNumber(item?.system?.uses?.max) : null;
	const activityUsesMax = activity ? _asFiniteNumber(activity?.uses?.max) : null;
	const hasItemUses = !!item && itemUsesMax !== null && itemUsesMax > 0;
	const hasActivityUses = !!activity && activityUsesMax !== null && activityUsesMax > 0;
	let currentUses = false;
	let usesSource = null;
	if (hasActivityUses) {
		const value = _asFiniteNumber(activity?.uses?.value);
		if (value !== null) currentUses = value;
		else {
			const spent = _asFiniteNumber(activity?.uses?.spent) ?? 0;
			currentUses = Math.max(0, activityUsesMax - spent);
		}
		usesSource = 'activity';
	} else if (hasItemUses) {
		const value = _asFiniteNumber(item?.system?.uses?.value);
		if (value !== null) currentUses = value;
		else {
			const spent = _asFiniteNumber(item?.system?.uses?.spent) ?? 0;
			currentUses = Math.max(0, itemUsesMax - spent);
		}
		usesSource = 'item';
	}
	let currentQuantity = false;
	if (item && !hasActivityUses && !hasItemUses) {
		const quantity = _asFiniteNumber(item?.system?.quantity);
		if (quantity !== null) currentQuantity = quantity;
	}
	return {
		currentUses,
		currentQuantity,
		usesMax:
			hasActivityUses ? activityUsesMax
			: hasItemUses ? itemUsesMax
			: null,
		usesSource,
	};
}

function _replaceUsesCountLiteral(changeValue, nextUses) {
	if (typeof changeValue !== 'string') return changeValue;
	let replaced = false;
	const nextValue = String(nextUses);
	const nextParts = changeValue.split(';').map((part) => {
		if (replaced) return part;
		const match = part.match(/^(\s*usescount\s*[:=]\s*)(.+?)(\s*)$/i);
		if (!match) return part;
		const rhs = match[2]?.trim() ?? '';
		const parsed = _parseUsesCountSpec(rhs);
		const consumeToken = parsed.op === 'set' ? `=${parsed.consume}` : parsed.consume;
		const suffix = consumeToken ? `,${consumeToken}` : '';
		replaced = true;
		return `${match[1]}${nextValue}${suffix}${match[3] ?? ''}`;
	});
	if (replaced) return nextParts.join(';');
	return changeValue.replace(/\busesCount\s*[:=]\s*[^;]+/i, `usesCount=${nextValue}`);
}

function _resolveUsesCountOwnerActor(document) {
	if (!document) return null;
	if (document instanceof Item) return document.actor ?? null;
	const activityActor = document?.actor ?? document?.item?.actor ?? document?.parent?.actor;
	if (activityActor instanceof Actor) return activityActor;
	if (document?.parent instanceof Actor) return document.parent;
	return null;
}

function _registerOriginUsesPermissionOverride({ updateArrays, id, baseId, ownerActor, evalData }) {
	if (!(ownerActor instanceof Actor)) return;
	const rollingActorId = evalData?.rollingActor?.id ?? evalData?.effectActor?.id ?? null;
	if (rollingActorId && ownerActor.id === rollingActorId) return;
	_registerUsesOverride(updateArrays, id, baseId, {
		permissionSourceActorId: ownerActor.id ?? null,
		permissionSourceActorName: ownerActor.name ?? '',
	});
}

// Accumulate resource operations per document before issuing a single update.
function _applyUsesCountUpdates(entries) {
	const grouped = new Map();
	for (const entry of entries) {
		const context = entry?.context ?? entry;
		const { uuid, updates } = context ?? {};
		if (typeof uuid !== 'string' || !updates) continue;
		if (!grouped.has(uuid)) grouped.set(uuid, []);
		grouped.get(uuid).push(context);
	}
	return [...grouped].map(async ([uuid, contexts]) => {
		const doc = _safeFromUuidSync(uuid);
		if (!doc) return null;
		const accumulated = {};
		for (const { updates, usesCount } of contexts) {
			if (!usesCount) {
				Object.assign(accumulated, updates);
				continue;
			}
			const { path, max, consume, mode, partialConsume } = usesCount;
			const spent = Number(accumulated[path] ?? foundry.utils.getProperty(doc, path));
			if (!Number.isFinite(spent) || max === null) {
				Object.assign(accumulated, updates);
				continue;
			}
			const current = Math.max(0, max - spent);
			if (mode === 'delta' && partialConsume && consume > 0 && current <= 0) continue;
			const amount = mode === 'delta' && partialConsume && consume > 0 ? Math.min(consume, current) : consume;
			const next = _applyUsesCountOperation(current, amount, mode);
			if (next < 0) continue;
			Object.assign(accumulated, updates, { [path]: Math.max(0, max - Math.min(next, max)) });
		}
		return Object.keys(accumulated).length ? doc.update(accumulated) : null;
	});
}

function updateUsesCount({
	effect,
	item,
	activity,
	currentUses,
	currentQuantity,
	usesMax,
	usesSource,
	consume,
	mode = 'delta',
	partialConsume = false,
	id,
	baseId,
	activityUpdates,
	activityUpdatesGM,
	itemUpdates,
	itemUpdatesGM,
}) {
	const hasUses = currentUses !== false;
	const hasQuantity = currentQuantity !== false;
	if (mode === 'delta' && partialConsume && consume > 0 && ((hasUses && currentUses <= 0) || (hasQuantity && currentQuantity <= 0))) {
		_logUsesCount('blocked', { effect: effect?.name, id, reason: 'resource-is-zero', usesSource, currentUses, currentQuantity, consume });
		return false;
	}
	const usesDocumentOwner =
		usesSource === 'activity' ? !!activity?.isOwner
		: usesSource === 'item' ? !!item?.isOwner
		: false;
	const quantityDocumentOwner = !!item?.isOwner;
	const appliedUsesConsume = hasUses && mode === 'delta' && partialConsume && consume > 0 ? Math.min(consume, currentUses) : consume;
	const appliedQuantityConsume = hasQuantity && mode === 'delta' && partialConsume && consume > 0 ? Math.min(consume, currentQuantity) : consume;
	const newUses = hasUses ? _applyUsesCountOperation(currentUses, appliedUsesConsume, mode) : null;
	const newQuantity = hasQuantity ? _applyUsesCountOperation(currentQuantity, appliedQuantityConsume, mode) : null;
	_logUsesCount('evaluate-update', {
		effect: effect?.name,
		id,
		usesSource,
		targetUuid: activity?.uuid ?? item?.uuid ?? null,
		currentUses: hasUses ? currentUses : null,
		currentQuantity: hasQuantity ? currentQuantity : null,
		consume,
		mode,
		partialConsume,
		appliedUsesConsume: hasUses ? appliedUsesConsume : null,
		appliedQuantityConsume: hasQuantity ? appliedQuantityConsume : null,
		newUses,
		newQuantity,
	});
	if (hasUses && newUses < 0) {
		_logUsesCount('blocked', { effect: effect?.name, id, reason: 'uses-below-zero', usesSource, currentUses, consume, newUses });
		return false;
	}
	if (hasQuantity && newQuantity < 0) {
		_logUsesCount('blocked', { effect: effect?.name, id, reason: 'quantity-below-zero', currentQuantity, consume, newQuantity });
		return false;
	}
	if (newUses !== null) {
		const max = _asFiniteNumber(usesMax);
		const boundedUses = max !== null ? Math.min(newUses, max) : newUses;
		const spent = max !== null ? Math.max(0, max - boundedUses) : 0;
		if (usesSource === 'activity' && activity) {
			_logUsesCount('queue-update', { effect: effect?.name, id, usesSource: 'activity', targetUuid: activity.uuid, spent, max, boundedUses, owner: usesDocumentOwner });
			if (usesDocumentOwner) activityUpdates.push({ id, baseId, name: effect.name, context: { uuid: activity.uuid, updates: { 'uses.spent': spent }, usesCount: { path: 'uses.spent', max, consume, mode, partialConsume } } });
			else activityUpdatesGM.push({ id, baseId, name: effect.name, context: { uuid: activity.uuid, updates: { 'uses.spent': spent }, usesCount: { path: 'uses.spent', max, consume, mode, partialConsume } } });
		} else if (usesSource === 'item' && item) {
			_logUsesCount('queue-update', { effect: effect?.name, id, usesSource: 'item', targetUuid: item.uuid, spent, max, boundedUses, owner: usesDocumentOwner });
			if (usesDocumentOwner) itemUpdates.push({ id, baseId, name: effect.name, context: { uuid: item.uuid, updates: { 'system.uses.spent': spent }, usesCount: { path: 'system.uses.spent', max, consume, mode, partialConsume } } });
			else itemUpdatesGM.push({ id, baseId, name: effect.name, context: { uuid: item.uuid, updates: { 'system.uses.spent': spent }, usesCount: { path: 'system.uses.spent', max, consume, mode, partialConsume } } });
		} else {
			_logUsesCount('blocked', { effect: effect?.name, id, reason: 'missing-uses-document', usesSource });
			return false;
		}
	} else if (newQuantity !== null) {
		if (!item) return false;
		_logUsesCount('queue-update', { effect: effect?.name, id, usesSource: 'quantity', targetUuid: item.uuid, newQuantity, owner: quantityDocumentOwner });
		if (quantityDocumentOwner) itemUpdates.push({ id, baseId, name: effect.name, context: { uuid: item.uuid, updates: { 'system.quantity': newQuantity } } });
		else itemUpdatesGM.push({ id, baseId, name: effect.name, context: { uuid: item.uuid, updates: { 'system.quantity': newQuantity } } });
	}
	return true;
}

function getBlacklistedKeysValue(key, values) {
	if (typeof values !== 'string') return '';
	const regex = new RegExp(`^\\s*${key}\\s*[:=]\\s*(.+)$`, 'i'); //matching usesCOunT: 6 or usesCount=6 and returning the value after the :=
	const parts = values
		.split(';')
		.map((e) => e.trim())
		.map((e) => regex.exec(e))
		.find(Boolean);
	return parts ? parts[1].trim() : '';
}

function bonusReplacements(expression, evalData, isAura, effect, entryId = null) {
	if (typeof expression !== 'string') return expression;
	// Short-circuit: skip if formula is just plain dice + numbers + brackets (no dynamic content)
	const isStaticFormula = /^[\d\s+\-*/().\[\]d]+$/i.test(expression) && !expression.includes('@') && !expression.includes('Actor') && !expression.includes('##');

	if (isStaticFormula) return expression;
	const effectSpellLevel = Number(foundry.utils.getProperty(effect, 'flags.dnd5e.spellLevel'));
	const spellLevel = Number.isFinite(effectSpellLevel) ? effectSpellLevel : (evalData.castingLevel ?? 0);
	const effectScaling = foundry.utils.getProperty(effect, 'flags.dnd5e.scaling');
	const scalingSource = effectScaling !== undefined ? effectScaling : evalData.scaling;
	const scalingIncrease =
		Number.isFinite(scalingSource?.increase) ? Number(scalingSource.increase)
		: Number.isFinite(scalingSource) ? Number(scalingSource)
		: 0;
	const scalingValue =
		Number.isFinite(scalingSource?.value) ? Number(scalingSource.value)
		: scalingIncrease + 1;
	
	const staticMap = {
		spellLevel,
		castingLevel: spellLevel,
		baseSpellLevel: evalData.baseSpellLevel ?? 0,
		effectStacks: effect?.flags?.dae?.stacks ?? effect?.flags?.statuscounter?.value ?? 1,
		stackCount: effect?.flags?.dae?.stacks ?? effect?.flags?.statuscounter?.value ?? 1,
	};
	if (Number.isFinite(Number(evalData?.baseValue))) {
		const baseValue = Number(evalData.baseValue);
		staticMap.baseValue = baseValue;
	}

	let selectedOptinScaling = null;
	if (entryId) {
		const optinSelection = _getOptinSelectionValueById(evalData, entryId);
		const optinScale = _getOptinSelectionScale(optinSelection);
		if (Number.isFinite(optinScale)) selectedOptinScaling = optinScale;
	}
	const resolvedBonusScale = selectedOptinScaling ?? scalingValue;
	staticMap.bonusScale = resolvedBonusScale;
	if (selectedOptinScaling !== null) staticMap.optinScale = selectedOptinScaling;
	staticMap['scaling.increase'] = scalingIncrease;
	staticMap.scaling = scalingValue;
	// Consume entire tokens so bare keywords cannot rewrite native or explicit paths.
	return expression.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|@[\w.-]+|(?<![\w.@#])##([\w-]+(?:\.[\w-]+)*)|[A-Za-z_$][\w$]*(?:\.[\w$-]+)*/g, (token, actorPath) => {
		if (actorPath) return `${isAura ? 'rollingActor' : 'opponentActor'}.${actorPath}`;
		if (/^bonusScale$/i.test(token)) token = 'bonusScale';
		if (/^optinScale$/i.test(token)) token = 'optinScale';
		return Object.hasOwn(staticMap, token) ? String(staticMap[token]) : token;
	});
}

function _normalizeLiteralModifierSyntax(value) {
	if (typeof value !== 'string') return '';
	const normalized = value.trim().replace(/\s+/g, '');
	if (/^max$/i.test(normalized)) return 'maximize';
	if (/^min$/i.test(normalized)) return 'minimize';
	return normalized;
}

function _isLiteralModifierSyntax(value, hook) {
	const normalized = _normalizeLiteralModifierSyntax(value);
	if (!normalized) return false;
	if (/^[*/%]/.test(normalized)) return true;
	if (/^(?:maximize|minimize)$/i.test(normalized)) return true;
	if (/^(?:adv|dis)\d*$/i.test(normalized)) return true;
	if (globalThis.dnd5e?.utils?.isValidDieModifier?.(normalized)) return true;
	if (/^(?:min|max)-?\d+$/i.test(normalized)) return true;
	return false;
}

// Return null for invalid expressions so permissive literal validation cannot accept them.
function _resolveExplodeModifierExpressions(value, evaluationData, debug) {
	const match = /^(xo?)(.*)$/i.exec(value);
	if (!match || !/[().+\-*/%]/.test(match[2])) return undefined;
	const [, prefix, argumentsValue] = match;
	let depth = 0;
	let separator = -1;
	for (let index = 0; index < argumentsValue.length; index++) {
		const character = argumentsValue[index];
		if (character === '(' || character === '[') depth++;
		else if (character === ')' || character === ']') depth--;
		else if (!depth && separator < 0 && /[<>=]/.test(character)) separator = index;
		if (depth < 0) return null;
	}
	if (depth) return null;
	const capExpression = separator < 0 ? '' : argumentsValue.slice(0, separator).trim();
	const triggerMatch = separator < 0 ? null : /^(<=|>=|=|<|>)([\s\S]*)$/.exec(argumentsValue.slice(separator));
	if (separator >= 0 && !triggerMatch) return null;
	const comparison = triggerMatch?.[1] ?? '';
	const triggerExpression = (triggerMatch?.[2] ?? argumentsValue).trim();
	const resolveInteger = (expression, minimum) => {
		if (!expression) return '';
		const formula = _ac5eSafeEval({ expression, sandbox: evaluationData, mode: 'formula', debug });
		// Formula preparation returns the number 0 on failure, rather than a formula string.
		if (typeof formula !== 'string' || !formula.trim()) return null;
		const result = evalNumericFormulaExpression(formula, { debug });
		return Number.isSafeInteger(result) && result >= minimum ? String(result) : null;
	};
	try {
		const cap = resolveInteger(capExpression, 0);
		const trigger = resolveInteger(triggerExpression, 1);
		if (cap === null || trigger === null) return null;
		return `${prefix}${cap}${comparison}${trigger}`;
	} catch {
		return null;
	}
}

function hasUnavailableDistanceFields(value, sandbox) {
	if (sandbox?.distanceAvailable !== false && !String(value ?? '').includes('auraActorTo')) return false;
	return ['bonus', 'modifier', 'threshold', 'chance', 'set', 'modify', 'override', 'usescount', 'update', 'radius'].some((key) => {
		const expression = getBlacklistedKeysValue(key, value);
		return expression && (hasUnavailableDistance(expression, sandbox) || hasUnavailableAuraDistance(expression, sandbox));
	});
}

function preEvaluateExpression({ value, mode, hook, effect, evaluationData, isAura, debug, chanceCache, chanceKey }) {
	let bonus, set, modifier, threshold, chance;
	const rawValue = String(value ?? '');
	const lowerValue = rawValue.toLowerCase();
	const isBonus =
		lowerValue.includes('bonus') && (mode === 'bonus' || mode === 'targetADC' || mode === 'extraDice' || mode === 'diceUpgrade' || mode === 'diceDowngrade' || mode === 'range') ?
			getBlacklistedKeysValue('bonus', rawValue)
		:	false;
	if (isBonus) {
		const replacementBonus = bonusReplacements(isBonus, evaluationData, isAura, effect, chanceKey);
		const preservedSignedDiceBonus = _preserveStandaloneSignedDiceFormula(replacementBonus);
		bonus =
			preservedSignedDiceBonus ??
			_ac5eSafeEval({
				expression: replacementBonus,
				sandbox: evaluationData,
				mode: 'formula',
				debug,
			});
	}
	const isModifyDenomination = mode === 'modifyDenomination' ? getBlacklistedKeysValue('modify', rawValue) : false;
	if (isModifyDenomination) {
		const replacementModify = bonusReplacements(isModifyDenomination, evaluationData, isAura, effect, chanceKey);
		const trimmedModify = replacementModify.trim();
		bonus = /^d\d+$/i.test(trimmedModify) ? trimmedModify : _ac5eSafeEval({ expression: replacementModify, sandbox: evaluationData, mode: 'formula', debug });
	}
	const isSet =
		lowerValue.includes('set') && (mode === 'bonus' || mode === 'targetADC' || mode === 'typeOverride' || mode === 'abilityOverride' || (['criticalThreshold', 'fumbleThreshold'].includes(mode) && hook === 'attack')) ?
			getBlacklistedKeysValue('set', rawValue)
		:	false;
	if (isSet) {
		const replacementBonus = bonusReplacements(isSet, evaluationData, isAura, effect, chanceKey);
		if (mode === 'typeOverride') set = typeof replacementBonus === 'string' ? replacementBonus.trim() : '';
		else if (mode === 'abilityOverride') set = typeof replacementBonus === 'string' ? replacementBonus.trim() : '';
		else set = _ac5eSafeEval({ expression: replacementBonus, sandbox: evaluationData, mode: 'formula', debug });
	}
	const isOverride = lowerValue.includes('override') && (mode === 'typeOverride' || mode === 'abilityOverride') ? getBlacklistedKeysValue('override', rawValue) : false;
	if (isOverride) {
		const replacementOverride = bonusReplacements(isOverride, evaluationData, isAura, effect, chanceKey);
		if (mode === 'typeOverride') set = typeof replacementOverride === 'string' ? replacementOverride.trim() : '';
		else set = typeof replacementOverride === 'string' ? replacementOverride.trim() : '';
	}
	const isModifier = lowerValue.includes('modifier') && mode === 'modifiers' ? getBlacklistedKeysValue('modifier', rawValue) : false;
	if (isModifier) {
		const rawModifier = bonusReplacements(isModifier, evaluationData, isAura, effect, chanceKey);
		const replacementModifier = typeof rawModifier === 'string' && rawModifier.includes('?') ?
			resolveModifierTernaries(rawModifier, evaluationData, debug ?? {}) : rawModifier;
		const trimmedModifier = typeof replacementModifier === 'string' ? replacementModifier.trim() : replacementModifier;
		if (typeof trimmedModifier === 'string') {
			modifier = _resolveExplodeModifierExpressions(trimmedModifier, evaluationData, debug);
			const extremeMatch = trimmedModifier.match(/^(min|max)\s*(.+)$/i);
			if (extremeMatch && !/^(?:max|min|maximize|minimize)$/i.test(trimmedModifier.trim().replace(/\s+/g, ''))) {
				let extremeValue = _ac5eSafeEval({ expression: extremeMatch[2], sandbox: evaluationData, mode: 'formula', debug });
				if (!Number.isFinite(Number(extremeValue))) extremeValue = evalNumericFormulaExpression(extremeValue, { debug });
				const numericExtremeValue = Number(extremeValue);
				if (Number.isFinite(numericExtremeValue)) modifier = `${extremeMatch[1].toLowerCase()}${numericExtremeValue}`;
			}
			if (modifier === undefined && _isLiteralModifierSyntax(trimmedModifier, hook)) modifier = _normalizeLiteralModifierSyntax(trimmedModifier);
		}
		if (modifier === undefined) modifier = _ac5eSafeEval({ expression: replacementModifier, sandbox: evaluationData, mode: 'formula', debug });
	}
	const isThreshold = lowerValue.includes('threshold') && hook === 'attack' ? getBlacklistedKeysValue('threshold', rawValue) : false;
	if (isThreshold) {
		const replacementThreshold = bonusReplacements(isThreshold, evaluationData, isAura, effect, chanceKey);
		threshold = _ac5eSafeEval({ expression: replacementThreshold, sandbox: evaluationData, mode: 'formula', debug });
	}
	const isChance = lowerValue.includes('chance') ? getBlacklistedKeysValue('chance', rawValue) : false;
	if (isChance !== false && isChance !== '') {
		const replacementChance = bonusReplacements(isChance, evaluationData, isAura, effect, chanceKey);
		let evaluatedChance = _ac5eSafeEval({ expression: replacementChance, sandbox: evaluationData, mode: 'formula', debug });
		if (!Number.isFinite(Number(evaluatedChance))) evaluatedChance = evalNumericFormulaExpression(evaluatedChance, { debug });
		const thresholdChance = Number(evaluatedChance);
		if (Number.isFinite(thresholdChance)) {
			const cachedChance = chanceKey && chanceCache && typeof chanceCache === 'object' ? chanceCache[chanceKey] : undefined;
			if (cachedChance && Number(cachedChance.threshold) === thresholdChance && Number.isFinite(Number(cachedChance.rolled))) {
				chance = {
					enabled: true,
					threshold: thresholdChance,
					rolled: Number(cachedChance.rolled),
					triggered: !!cachedChance.triggered,
				};
			} else {
				const rolled = Math.floor(Math.random() * 100) + 1;
				chance = { enabled: true, threshold: thresholdChance, rolled, triggered: rolled >= thresholdChance };
				if (chanceKey && chanceCache && typeof chanceCache === 'object') chanceCache[chanceKey] = foundry.utils.duplicate(chance);
			}
		}
	}
	if (threshold !== undefined && threshold !== '') threshold = Number(evalNumericFormulaExpression(threshold, { debug })); // we need Integers to differentiate from set
	const isDenominationReplacement = mode === 'modifyDenomination' && typeof bonus === 'string' && /^d\d+$/i.test(bonus);
	if (bonus && mode !== 'bonus' && !isDenominationReplacement) {
		// Preserve extraDice multiplier literals (x2/^2) so they can be parsed downstream.
		const isExtraDiceMultiplierLiteral = mode === 'extraDice' && typeof bonus === 'string' && /^\+?\s*(?:x|\^)\s*-?\d+\s*$/i.test(bonus.trim());
		if (isExtraDiceMultiplierLiteral) bonus = bonus.trim();
		else {
			let normalizedBonus = bonus;
			if (mode === 'extraDice' && typeof normalizedBonus === 'string') {
				const trimmedBonus = normalizedBonus.trim();
				if (/^\+\s*(?:\d+|\d*d(?:\d+|%)(?:r[<>=]?\d+)?(?:x\d+)?(?:kh\d+|kl\d+|k\d+|dh\d+|dl\d+|d\d+|min\d+|max\d+)?)\s*$/i.test(trimmedBonus)) {
					normalizedBonus = trimmedBonus.replace(/^\+\s*/, '');
				}
			}
			bonus = Number(evalDiceExpression(normalizedBonus)); // non-bonus modes should resolve to numeric values
		}
	}
	if (set !== undefined && set !== '') {
		if (['criticalThreshold', 'fumbleThreshold'].includes(mode) && hook === 'attack') set = String(evalNumericFormulaExpression(set, { debug }));
		else if (!['typeOverride', 'abilityOverride'].includes(mode)) set = String(evalDiceExpression(set)); // we need Strings for set
	}
	if (ac5e?.debugTargetADC && mode === 'targetADC') console.warn('AC5E targetADC: preEvaluate', { hook, value, bonus, set, threshold, effect: effect?.name });
	return { bonus, set, modifier, threshold, chance };
}

function evalDiceExpression(expr, { maxDice = 100, maxSides = 1000, debug = ac5e.debug.evaluations, retryWithSandbox = false } = {}) {
	// expanded logic for unary minus: `((1d4) - 1)` returns from formulas like -1d4
	if (typeof expr === 'number') return expr;
	if (typeof expr !== 'string') return NaN;

	const allowed = /^[0-9dc+\-*\s()]+$/i; // added 1dc for coin flips
	if (!allowed.test(expr)) {
		if (debug) console.warn(`${Constants.MODULE_ID} - evalDiceExpression: ${retryWithSandbox ? 'Not a simple dice expression; retrying with the sandbox evaluator' : 'Invalid characters in expression'}: "${expr}"`);
		return NaN;
	}

	const diceRe = /(\d*)d(\d+|c)/gi; // added 1dc for coin flips
	const diceLogs = [];

	const replaced = expr.replace(diceRe, (match, cStr, sStr) => {
		const count = Math.min(Math.max(parseInt(cStr || '1'), 0), maxDice);
		const isCoin = sStr.toLowerCase() === 'c';
		const sides = Math.min(Math.max(parseInt(sStr), 1), maxSides);

		let sum = 0;
		const rolls = [];
		for (let i = 0; i < count; i++) {
			let r;
			if (isCoin) {
				r = Math.random() < 0.5 ? 1 : 0;
				rolls.push(r ? 'H' : 'T');
			} else {
				r = Math.floor(Math.random() * sides) + 1;
				rolls.push(r);
			}
			sum += r;
		}

		if (debug) diceLogs.push(`${Constants.MODULE_ID} - evalDiceExpression: ${match} -> [${rolls.join(', ')}] = ${sum}`);
		return String(sum);
	});

	function evaluateMath(input) {
		// Tokenize
		const tokens = [];
		const re = /\s*([0-9]+|\S)\s*/g;
		let m;
		let lastWasOp = true;

		while ((m = re.exec(input)) !== null) {
			const t = m[1];

			if (/^[0-9]+$/.test(t)) {
				tokens.push({ type: 'num', value: Number(t) });
				lastWasOp = false;
			} else if ('+-*()'.includes(t)) {
				if (t === '-' && lastWasOp) {
					tokens.push({ type: 'op', value: 'u-' }); // unary minus
				} else {
					tokens.push({ type: 'op', value: t });
					lastWasOp = t !== ')';
				}
				if (t === '(') lastWasOp = true;
			} else {
				return NaN;
			}
		}

		const prec = { 'u-': 3, '*': 2, '+': 1, '-': 1 };
		const assoc = { 'u-': 'right', '*': 'left', '+': 'left', '-': 'left' };

		const out = [];
		const ops = [];

		for (const tk of tokens) {
			if (tk.type === 'num') out.push(tk);
			else if (tk.value === '(') ops.push(tk);
			else if (tk.value === ')') {
				while (ops.length && ops[ops.length - 1].value !== '(') out.push(ops.pop());
				ops.pop(); // remove '('
			} else {
				const o1 = tk.value;
				while (ops.length) {
					const o2 = ops[ops.length - 1].value;
					if (o2 === '(') break;
					if (prec[o2] > prec[o1] || (prec[o2] === prec[o1] && assoc[o1] === 'left')) out.push(ops.pop());
					else break;
				}
				ops.push(tk);
			}
		}

		while (ops.length) out.push(ops.pop());

		// Evaluate RPN
		const stack = [];
		for (const tk of out) {
			if (tk.type === 'num') stack.push(tk.value);
			else {
				if (tk.value === 'u-') {
					stack.push(-stack.pop());
					continue;
				}
				const b = stack.pop();
				const a = stack.pop();
				if (tk.value === '+') stack.push(a + b);
				else if (tk.value === '-') stack.push(a - b);
				else if (tk.value === '*') stack.push(a * b);
			}
		}

		return stack.length === 1 ? stack[0] : NaN;
	}

	const result = evaluateMath(replaced);

	if (debug) {
		console.warn(`${Constants.MODULE_ID} - evalDiceExpression("${expr}") = ${result}`);
		console.warn(`${Constants.MODULE_ID} - evalDiceExpression Dice:`, diceLogs);
	}

	return result;
}

function evalNumericFormulaExpression(expr, { maxDice = 100, maxSides = 1000, debug = ac5e.debug.evaluations } = {}) {
	if (typeof expr === 'number') return expr;
	if (typeof expr !== 'string') return NaN;

	const trimmed = expr.trim();
	if (!trimmed.length) return NaN;

	const arithmeticResult = evalDiceExpression(trimmed, { maxDice, maxSides, debug: false });
	if (Number.isFinite(arithmeticResult)) return arithmeticResult;

	const strippedFunctions = trimmed.replace(/\b(?:min|max|round|floor|ceil|abs)\b/gi, '');
	const allowed = /^[0-9dc+\-*/%\s(),.]+$/i;
	if (!allowed.test(strippedFunctions)) return NaN;

	const diceRe = /(\d*)d(\d+|c)/gi;
	const replaced = trimmed.replace(diceRe, (match, cStr, sStr) => {
		const count = Math.min(Math.max(parseInt(cStr || '1', 10), 0), maxDice);
		const isCoin = sStr.toLowerCase() === 'c';
		const sides = isCoin ? 2 : Math.min(Math.max(parseInt(sStr, 10), 1), maxSides);

		let sum = 0;
		for (let i = 0; i < count; i++) {
			sum +=
				isCoin ?
					Math.random() < 0.5 ?
						1
					:	0
				:	Math.floor(Math.random() * sides) + 1;
		}
		return String(sum);
	});

	try {
		// Limit evaluation to arithmetic and a small Math helper subset after dice have been resolved.
		// eslint-disable-next-line no-new-func
		const evaluator = new Function('Math', `"use strict"; const { min, max, round, floor, ceil, abs } = Math; return (${replaced});`);
		const result = evaluator(Math);
		return Number.isFinite(Number(result)) ? Number(result) : NaN;
	} catch {
		return NaN;
	}
}
