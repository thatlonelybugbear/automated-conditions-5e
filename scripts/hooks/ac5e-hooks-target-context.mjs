import { _safeFromUuidSync } from '../ac5e-helpers.mjs';
import { getSpeakerTokenDocument } from '../helpers/ac5e-helpers-token.mjs';

export function getMessageTargets(messageLike) {
	return normalizeMessageTargets(messageLike?.system?.targets ?? messageLike?.data?.system?.targets);
}

export function getTargets({ message } = {}, deps) {
	const explicitMessage = message?.document ?? message;
	const nativeTargets = getMessageTargets(explicitMessage);
	if (nativeTargets.length) return nativeTargets;
	const preTargets = deps.getMessageFlagScope(explicitMessage, deps.Constants.MODULE_ID)?.optionsSnapshot?.targets;
	if (Array.isArray(preTargets) && preTargets.length) return preTargets;
	return [];
}

export function hydrateTargetACs(targets = [], { allowLiveFallback = true } = {}) {
	if (!Array.isArray(targets)) return [];
	return targets.map((target) => {
		if (!target || typeof target !== 'object') return target;
		if (isForcedSentinelAC(target.ac)) return { ...target, ac: null };
		const snapshotAC = Number(target.ac);
		if (Number.isFinite(snapshotAC)) return { ...target, ac: snapshotAC };
		if (!allowLiveFallback) return target;
		const liveAC = getLiveTargetAC(target);
		if (liveAC !== null) return { ...target, ac: liveAC };
		return target;
	});
}

export function resolveTargets(message, messageTargets, { hook, activity } = {}, deps) {
	const freshTargets = getTargets({ message }, deps);
	if (Array.isArray(freshTargets) && freshTargets.length) return hydrateTargetACs(captureTargetTokenUuids(freshTargets), { allowLiveFallback: false });
	if (Array.isArray(messageTargets) && messageTargets.length) return hydrateTargetACs(captureTargetTokenUuids(messageTargets), { allowLiveFallback: false });
	if (hook === 'save' && activity?.target?.affects?.type === 'self') {
		const explicitMessage = message?.document ?? message;
		const speakerToken = getSpeakerTokenDocument(explicitMessage?.speaker);
		if (speakerToken?.actor) {
			return [
				{
					ac: speakerToken.actor.system?.attributes?.ac?.value ?? null,
					uuid: speakerToken.actor.uuid,
					tokenUuid: speakerToken.uuid,
					name: speakerToken.name,
					img: speakerToken.texture?.src,
				},
			];
		}
	}
	if (!game.user?.targets?.size) return [];
	const userTargets = [...game.user.targets].map((target) => ({
		ac: target.actor?.system?.attributes?.ac?.value ?? null,
		uuid: target.actor?.uuid,
		tokenUuid: target.document.uuid,
		name: target.name,
		img: target.document.texture.src,
	}));
	if (Array.isArray(userTargets) && userTargets.length) return hydrateTargetACs(userTargets, { allowLiveFallback: true });
	return [];
}

export function syncResolvedTargetsToMessage(message, targets, deps) {
	if (!message || !Array.isArray(targets)) return;
	const nextTargets = foundry.utils.duplicate(targets);
	const currentAc5eFlags = deps.getMessageFlagScope(message, deps.Constants.MODULE_ID);
	const nextAc5eFlags =
		currentAc5eFlags && typeof currentAc5eFlags === 'object' ?
			foundry.utils.mergeObject(foundry.utils.duplicate(currentAc5eFlags), { optionsSnapshot: { targets: foundry.utils.duplicate(nextTargets) } }, { inplace: false })
		:	{ optionsSnapshot: { targets: foundry.utils.duplicate(nextTargets) } };
	try {
		foundry.utils.setProperty(message, `data.flags.${deps.Constants.MODULE_ID}`, nextAc5eFlags);
	} catch (_err) {
		// ignore immutable message-like payloads
	}
}

function captureTargetTokenUuids(targets) {
	if (!game.user?.targets?.size) return targets;
	const selectedByActorUuid = new Map();
	for (const token of game.user.targets) {
		const uuid = token?.actor?.uuid;
		if (!uuid) continue;
		const selected = selectedByActorUuid.get(uuid) ?? [];
		selected.push(token);
		selectedByActorUuid.set(uuid, selected);
	}
	const targetCountByActorUuid = new Map();
	for (const target of targets) {
		if (!target?.uuid) continue;
		targetCountByActorUuid.set(target.uuid, (targetCountByActorUuid.get(target.uuid) ?? 0) + 1);
	}
	return targets.map((target) => {
		if (!target?.uuid || target?.tokenUuid || targetCountByActorUuid.get(target.uuid) !== 1) return target;
		const selected = selectedByActorUuid.get(target.uuid);
		if (selected?.length !== 1) return target;
		return { ...target, tokenUuid: selected[0].document?.uuid };
	});
}

export function getAssociatedRollTargets(originatingMessageId, activityType, messageLike, deps) {
	const explicitMessage = messageLike?.document ?? messageLike;
	const directTargets = explicitMessage ? getMessageTargets(explicitMessage) : undefined;
	if (Array.isArray(directTargets) && directTargets.length) return directTargets;
	if (!originatingMessageId || !activityType) return undefined;
	return getMessageTargets(dnd5e.registry?.messages?.get(originatingMessageId, activityType)?.pop());
}

export function getPersistedTargetsForHook(ac5eConfig, config, message, deps) {
	const hookType = ac5eConfig?.hookType;
	if (hookType === 'damage') {
		const damageActivityType = ac5eConfig?.options?.activity?.type ?? config?.subject?.type;
		const originatingMessageId = ac5eConfig?.options?.originatingMessageId ?? config?.options?.originatingMessageId;
		const associatedTargets = getAssociatedRollTargets(originatingMessageId, damageActivityType, message, deps);
		if (Array.isArray(associatedTargets) && associatedTargets.length) return associatedTargets;
	}
	const messageTargets = getMessageTargets(message);
	if (Array.isArray(messageTargets) && messageTargets.length) return messageTargets;
	return Array.isArray(ac5eConfig?.options?.targets) ? ac5eConfig.options.targets : [];
}

export function syncTargetsToConfigAndMessage(ac5eConfig, targets, message, deps, { preferTargets = false } = {}) {
	const explicitTargets = preferTargets ? [] : getTargets({ message }, deps);
	const resolvedTargets =
		explicitTargets.length ? explicitTargets
		: Array.isArray(targets) ? targets
		: Array.isArray(ac5eConfig?.options?.targets) ? ac5eConfig.options.targets
		: null;
	if (!resolvedTargets) return;
	if (ac5eConfig && typeof ac5eConfig === 'object' && ac5eConfig.hookType === 'attack') {
		ac5eConfig.options ??= {};
		if (Object.isExtensible(ac5eConfig.options)) ac5eConfig.options.targets = foundry.utils.duplicate(resolvedTargets);
	}
	if (ac5eConfig?.hookType !== 'attack') return;
	if (message) {
		const path = message.system ? 'system.targets' : 'data.system.targets';
		foundry.utils.setProperty(message, path, toMessageTargets(resolvedTargets));
	}
	const snapshotTargets = foundry.utils.duplicate(resolvedTargets);
	const baseTargetAcByKey = ac5eConfig?.preAC5eConfig?.baseTargetAcByKey;
	if (baseTargetAcByKey && !preferTargets) {
		for (const [index, target] of snapshotTargets.entries()) {
			const tokenUuid = target?.tokenUuid ?? target?.token?.uuid;
			const key = tokenUuid ? `token:${tokenUuid}` : target?.uuid ? `actor:${target.uuid}:index:${index}` : `index:${index}`;
			const baseTarget = baseTargetAcByKey[key];
			if (baseTarget?.hasAC) target.ac = baseTarget.ac;
		}
	}
	syncResolvedTargetsToMessage(message, snapshotTargets, deps);
}

function isForcedSentinelAC(value) {
	const numeric = Number(value);
	return Number.isFinite(numeric) && Math.abs(numeric) === 999;
}

function getLiveTargetAC(target = {}) {
	const tokenUuid = target?.tokenUuid ?? target?.token?.uuid;
	if (tokenUuid) {
		const tokenDoc = _safeFromUuidSync(tokenUuid);
		const tokenActor = tokenDoc?.actor ?? tokenDoc?.object?.actor;
		const tokenAC = tokenActor?.system?.attributes?.ac?.value;
		if (Number.isFinite(Number(tokenAC))) return Number(tokenAC);
	}
	const actorUuid = target?.uuid;
	if (actorUuid) {
		const actor = _safeFromUuidSync(actorUuid);
		const actorAC = actor?.system?.attributes?.ac?.value;
		if (Number.isFinite(Number(actorAC))) return Number(actorAC);
	}
	return null;
}

function normalizeMessageTargets(targets) {
	if (!Array.isArray(targets)) return [];
	return targets.map((target) => ({
		...target,
		uuid: target?.actor ?? target?.uuid,
		tokenUuid: target?.token ?? target?.tokenUuid,
	}));
}

function toMessageTargets(targets) {
	return targets.map((target) => ({
		ac: target?.ac,
		actor: target?.uuid ?? target?.actor,
		img: target?.img,
		name: target?.name,
		token: target?.tokenUuid ?? target?.token,
	}));
}
