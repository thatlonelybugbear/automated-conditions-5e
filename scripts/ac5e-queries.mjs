import { ac5eQueue } from './ac5e-main.mjs';
import Constants from './ac5e-constants.mjs';
import { _safeFromUuidSync } from './ac5e-helpers.mjs';
import Settings from './ac5e-settings.mjs';
import { consumeSpellSlot } from './ac5e-spell-slots.mjs';
const CADENCE_FLAG_KEY = 'cadence';

function _isMissingDocumentError(err) {
	const message = String(err?.message ?? err ?? '').toLowerCase();
	return message.includes('does not exist') || message.includes('not found');
}

function _createDeleteTraceTag(source, uuid) {
	const stamp = Date.now();
	return `ac5e-delete:${source}:${uuid}:${stamp}`;
}

function _logDeleteTrace(stage, payload = {}) {
	const settings = game.settings.get(Constants.MODULE_ID, Settings.DEBUG);
	if (globalThis?.[Constants.MODULE_NAME_SHORT]?.debugQueries || settings) console.warn('AC5E delete trace', { stage, ...payload });
}

export async function _doQueries({
	validActivityUpdatesGM = [],
	validActorUpdatesGM = [],
	validStatusTogglesGM = [],
	validEffectDeletionsGM = [],
	validEffectUpdatesGM = [],
	validItemUpdatesGM = [],
} = {}) {
	const activeGM = game.users.activeGM;
	if (!activeGM) return false;
	try {
		if (validEffectDeletionsGM.length) {
			_logDeleteTrace('dispatch-gm-query-delete-batch', {
				count: validEffectDeletionsGM.length,
				uuids: validEffectDeletionsGM,
				activeGmId: activeGM.id,
			});
			await activeGM.query(Constants.GM_EFFECT_DELETIONS, { validEffectDeletionsGM });
		}
		if (validActivityUpdatesGM.length || validActorUpdatesGM.length || validEffectUpdatesGM.length || validItemUpdatesGM.length) {
			await activeGM.query(Constants.GM_DOCUMENT_UPDATES, { validActivityUpdatesGM, validActorUpdatesGM, validEffectUpdatesGM, validItemUpdatesGM });
		}
		if (validStatusTogglesGM.length) {
			await activeGM.query(Constants.GM_STATUS_TOGGLES, { validStatusTogglesGM });
		}
		return true;
	} catch (err) {
		console.error('doQueries failed:', err);
		return false;
	}
}

export async function _setCombatCadenceFlag({ combatUuid, reset = false, uses = [] } = {}) {
	if (!combatUuid) return false;
	const activeGM = game.users.activeGM;
	if (!activeGM) return false;
	try {
		const request = { combatUuid, reset, uses };
		if (activeGM.id === game.user?.id) return await _gmCombatCadenceUpdate(request);
		return await activeGM.query(Constants.GM_COMBAT_CADENCE_UPDATE, request);
	} catch (err) {
		console.error('setCombatCadenceFlag failed:', err);
		return false;
	}
}

export async function _setContextKeywordsSetting({ state } = {}) {
	if (!state || typeof state !== 'object') return false;
	const activeGM = game.users.activeGM;
	if (!activeGM) return false;
	try {
		if (activeGM.id === game.user?.id) {
			await game.settings.set(Constants.MODULE_ID, 'contextKeywordsRegistry', state);
			return true;
		}
		await activeGM.query(Constants.GM_CONTEXT_KEYWORDS_UPDATE, { state });
		return true;
	} catch (err) {
		console.error('setContextKeywordsSetting failed:', err);
		return false;
	}
}

export async function _setUsageRulesSetting({ state } = {}) {
	if (!state || typeof state !== 'object') return false;
	const activeGM = game.users.activeGM;
	if (!activeGM) return false;
	try {
		if (activeGM.id === game.user?.id) {
			await game.settings.set(Constants.MODULE_ID, Settings.USAGE_RULES_REGISTRY, state);
			return true;
		}
		await activeGM.query(Constants.GM_USAGE_RULES_UPDATE, { state });
		return true;
	} catch (err) {
		console.error('setUsageRulesSetting failed:', err);
		return false;
	}
}

export async function _setStatusEffectOverridesSetting({ state } = {}) {
	if (!state || typeof state !== 'object') return false;
	const activeGM = game.users.activeGM;
	if (!activeGM) return false;
	try {
		if (activeGM.id === game.user?.id) {
			await game.settings.set(Constants.MODULE_ID, Settings.STATUS_EFFECT_OVERRIDES_REGISTRY, state);
			return true;
		}
		await activeGM.query(Constants.GM_STATUS_EFFECT_OVERRIDES_UPDATE, { state });
		return true;
	} catch (err) {
		console.error('setStatusEffectOverridesSetting failed:', err);
		return false;
	}
}

export function _gmEffectDeletions({ validEffectDeletionsGM = [] } = {}) {
	const uuids = Array.from(new Set(validEffectDeletionsGM || []));
	if (!uuids.length) return;
	ac5eQueue.add(() => deletions(uuids));
}

async function deletions(uuids = []) {
	const retrieved = uuids.map((uuid) => ({ uuid, doc: _safeFromUuidSync(uuid) }));

	await Promise.all(
		retrieved.map(async ({ uuid, doc }) => {
			const source = 'gm-query-handler';
			const traceTag = _createDeleteTraceTag(source, uuid);
			if (!doc) {
				_logDeleteTrace('skip-missing-local-doc', { uuid, source, traceTag });
				return;
			}
			try {
				_logDeleteTrace('dispatch-delete', { uuid, source, traceTag, docUuid: doc.uuid });
				await doc.delete({ strict: false, ac5eDeleteTraceTag: traceTag, ac5eDeleteSource: source });
				_logDeleteTrace('delete-ok', { uuid, source, traceTag });
			} catch (err) {
				if (_isMissingDocumentError(err)) {
					_logDeleteTrace('delete-noop-missing', { uuid, source, traceTag, message: err?.message });
					return;
				}
				_logDeleteTrace('delete-error', { uuid, source, traceTag, message: err?.message, err });
				console.error(`${Constants.GM_EFFECT_DELETIONS} failed to delete ${uuid}:`, err);
			}
		}),
	);
}

export function _gmDocumentUpdates({ validActivityUpdatesGM, validActorUpdatesGM, validEffectUpdatesGM, validItemUpdatesGM }) {
	const merged = [...(validActivityUpdatesGM || []), ...(validActorUpdatesGM || []), ...(validEffectUpdatesGM || []), ...(validItemUpdatesGM || [])];
	const byUuid = new Map();
	const spellSlotEntries = [];
	for (const entry of merged) {
		if (!entry || !entry.uuid) continue;
		if (entry.spellSlot) {
			spellSlotEntries.push(entry);
			continue;
		}
		byUuid.set(entry.uuid, entry);
	}
	const entries = [...byUuid.values(), ...spellSlotEntries];
	if (!entries.length) return;
	return ac5eQueue.add(() => documentUpdates(entries));
}

export function _gmStatusToggles({ validStatusTogglesGM = [] } = {}) {
	const entries = [];
	const seen = new Set();
	for (const entry of validStatusTogglesGM ?? []) {
		const uuid = `${entry?.uuid ?? ''}`.trim();
		const statusId = `${entry?.statusId ?? ''}`.trim();
		if (!uuid || !statusId) continue;
		const key = `${uuid}::${statusId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({ uuid, statusId, active: !!entry?.active });
	}
	if (!entries.length) return;
	return ac5eQueue.add(() => statusToggles(entries));
}

export async function _gmCombatCadenceUpdate({ combatUuid, reset = false, uses = [] } = {}) {
	if (!game.user?.isGM) return false;
	try {
		return await ac5eQueue.add(async () => {
			const combat = _safeFromUuidSync(combatUuid);
			if (combat?.documentName !== 'Combat') return false;
			const current = combat.getFlag(Constants.MODULE_ID, CADENCE_FLAG_KEY);
			const updatedAt = Math.max(Date.now(), (Number(current?.updatedAt) || 0) + 1);
			const last = { round: combat.round, turn: combat.turn, combatantId: combat.combatant?.id ?? null };
			const flagPath = `flags.${Constants.MODULE_ID}.${CADENCE_FLAG_KEY}`;
			const update = {};
			if (reset) {
				update[flagPath] = foundry.data.operators.ForcedReplacement.create({
					schema: 1,
					used: { oncePerTurn: {}, oncePerRound: {}, oncePerCombat: {} },
					last,
					updatedAt,
				});
			} else {
				if (!combat.active) return false;
				for (const { cadence, entry } of uses) {
					if (!['oncePerTurn', 'oncePerRound', 'oncePerCombat'].includes(cadence) || !entry?.id) continue;
					if (cadence === 'oncePerTurn' && (entry.usedRound !== last.round || entry.usedTurn !== last.turn || entry.usedCombatantId !== last.combatantId)) continue;
					const path = `${flagPath}.used.${cadence}.${entry.id}`;
					if (cadence === 'oncePerRound') {
						const bucket = current?.used?.oncePerRound;
						const previous = update[path] ?? bucket?.[entry.id] ?? (bucket && foundry.utils.getProperty(bucket, entry.id));
						const previousRound = previous?.usedRound ?? previous?.round;
						if (previousRound > entry.usedRound || (previousRound === entry.usedRound && previous?.usedTurn > entry.usedTurn)) continue;
					}
					update[path] = entry;
				}
				if (!Object.keys(update).length) return false;
				update[`${flagPath}.schema`] = 1;
				update[`${flagPath}.updatedAt`] = updatedAt;
			}
			const applied = await combat.update(update, { ac5eCadenceSync: true, diff: false });
			return applied ? updatedAt : false;
		});
	} catch (err) {
		console.error(`${Constants.GM_COMBAT_CADENCE_UPDATE} failed for ${combatUuid}:`, err);
		return false;
	}
}

export async function _gmContextKeywordsUpdate({ state } = {}) {
	if (!game.user?.isGM) return false;
	if (!state || typeof state !== 'object') return false;
	try {
		await game.settings.set(Constants.MODULE_ID, 'contextKeywordsRegistry', state);
		return true;
	} catch (err) {
		console.error(`${Constants.GM_CONTEXT_KEYWORDS_UPDATE} failed:`, err);
		return false;
	}
}

export async function _gmUsageRulesUpdate({ state } = {}) {
	if (!game.user?.isGM) return false;
	if (!state || typeof state !== 'object') return false;
	try {
		await game.settings.set(Constants.MODULE_ID, Settings.USAGE_RULES_REGISTRY, state);
		return true;
	} catch (err) {
		console.error(`${Constants.GM_USAGE_RULES_UPDATE} failed:`, err);
		return false;
	}
}

export async function _gmStatusEffectOverridesUpdate({ state } = {}) {
	if (!game.user?.isGM) return false;
	if (!state || typeof state !== 'object') return false;
	try {
		await game.settings.set(Constants.MODULE_ID, Settings.STATUS_EFFECT_OVERRIDES_REGISTRY, state);
		return true;
	} catch (err) {
		console.error(`${Constants.GM_STATUS_EFFECT_OVERRIDES_UPDATE} failed:`, err);
		return false;
	}
}

async function documentUpdates(entries) {
	const mapped = entries.map(({ uuid, updates, options, spellSlot }) => ({ uuid, doc: _safeFromUuidSync(uuid), updates, options, spellSlot }));
	await Promise.all(
		mapped.map(async ({ uuid, doc, updates, options, spellSlot }) => {
			if (!doc) {
				return { uuid, status: 'error', error: 'Document not found' };
			}
			try {
				if (spellSlot) await consumeSpellSlot(doc, spellSlot);
				else if (options) await doc.update(updates, options);
				else await doc.update(updates);
			} catch (err) {
				console.error(`${Constants.GM_DOCUMENT_UPDATES} failed to update ${uuid}:`, err);
			}
		}),
	);
}

async function statusToggles(entries) {
	const mapped = entries.map(({ uuid, statusId, active }) => ({ uuid, statusId, active: !!active, doc: _safeFromUuidSync(uuid) }));
	await Promise.all(
		mapped.map(async ({ uuid, statusId, active, doc }) => {
			if (!(doc instanceof Actor) || typeof doc.toggleStatusEffect !== 'function') {
				return { uuid, status: 'error', error: 'Actor not found' };
			}
			try {
				await doc.toggleStatusEffect(statusId, { active });
			} catch (err) {
				console.error(`${Constants.GM_STATUS_TOGGLES} failed to toggle ${statusId} on ${uuid}:`, err);
			}
		}),
	);
}
