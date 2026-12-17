import { getActivityBaseType } from './helpers/ac5e-helpers-activity.mjs';
import { getDistanceMeasurement, resolveDistanceDocuments } from './helpers/ac5e-helpers-distance.mjs';
import Constants from './ac5e-constants.mjs';
import { getTokenDocument, getTokenPlaceable } from './helpers/ac5e-helpers-token.mjs';
import { _activeModule, _dispositionCheck, _filterOptinEntries, _getDistance, _hasItem, _hasStatuses, _localize, _safeFromUuidSync } from './ac5e-helpers.mjs';
import Settings from './ac5e-settings.mjs';

const settings = new Settings();
const _canSeeDebugEnabled = () => Boolean(settings.debug || globalThis?.[Constants.MODULE_NAME_SHORT]?.debug?.canSee);

function _matchesCreatureType(actor, creatureTypes) {
	if (!creatureTypes.size) return true;
	const details = actor?.system?.details;
	const type = details?.type;
	const values = [type?.value, type?.subtype, type?.custom, details?.race?.identifier]
		.flatMap((value) => String(value ?? '').toLowerCase().split(/[;,]/))
		.map((value) => value.trim())
		.filter(Boolean);
	return values.some((value) => creatureTypes.has(value));
}

export function findNearby({ token, disposition = 'all', radius = 5, lengthTest = false, hasEffects = [], hasItems = [], itemOptions = {}, hasStatuses = [], includeToken = false, includeIncapacitated = false, includeHidden = false, partyMember = false, canSee: requireCanSee = false, creatureTypes = [] }) {
	const emptyResult = () => lengthTest === true ? 0 : typeof lengthTest === 'number' ? false : [];
	token = getTokenDocument(token) ?? (typeof token === 'string' ? globalThis.canvas?.scene?.tokens?.get(token) : null);
	if (!token?.parent?.tokens) return emptyResult();
	if (requireCanSee && !getTokenPlaceable(token)) return emptyResult();
	const requiredCreatureTypes = new Set((Array.isArray(creatureTypes) ? creatureTypes : []).map((value) => String(value).trim().toLowerCase()).filter(Boolean));
	let mult;
	const foundryDispositionCONST = CONST.TOKEN_DISPOSITIONS;
	const usableUserProvidedDispositions = ['all', 'ally', 'different', 'enemy', 'friendly', 'neutral', 'opposite', 'same', 'secret'];
	if (typeof disposition === 'number') {
		if (!Object.values(foundryDispositionCONST).includes(disposition)) {
			ui.notifications.error(`AC5e disposition check error. User provided disposition: ${disposition} but Foundry available ones are -2, -1, 0, 1; returning all tokens instead`);
			disposition = 'all';
		}
	} else if (typeof disposition === 'string') {
		disposition = disposition.toLowerCase();
		if (disposition.startsWith('!')) {
			mult = true;
			disposition = disposition.slice(1);
		}
		if (!usableUserProvidedDispositions.includes(disposition)) {
			ui.notifications.error(`AC5e disposition check error. User provided disposition: "${disposition}". Use one of: "${usableUserProvidedDispositions.join('"/"')}"; returning all tokens instead`);
			disposition = 'all';
		}
	} else disposition = 'all';

	const nearbyTokens = token.parent.tokens.filter((target) => {
		if (!includeToken && target.uuid === token.uuid) return false;
		if (!includeHidden && target.hidden) return false;
		if (partyMember && game.actors.party) {
			const {
				members: { ids },
			} = game.actors.party.system;
			if (!ids.has(target.actor?.id)) return false;
		}
		if (!includeIncapacitated && _hasStatuses(target.actor, ['dead', 'incapacitated'], true)) return false;
		if (includeIncapacitated === 'only' && !_hasStatuses(target.actor, ['dead', 'incapacitated'], true)) return false;
		if (!_dispositionCheck(token, target, disposition, mult)) return false;
		if (hasEffects.length && !target.actor?.appliedEffects.some((e) => hasEffects.includes(e.name))) return false;
		if (hasItems.length && !_hasItem(target, hasItems, itemOptions)) return false;
		if (hasStatuses.length && !_hasStatuses(target.actor, hasStatuses, true)) return false;
		if (!_matchesCreatureType(target.actor, requiredCreatureTypes)) return false;
		if (radius !== 0) {
			const distance = _getDistance(token, target);
			if (!Number.isFinite(distance) || distance > radius) return false;
		}
		if (requireCanSee && !canSee(token, target)) return false;
		return true;
	}).map((target) => getTokenPlaceable(target) ?? target);
	if (settings.debug) console.log('AC5E - findNearby():', nearbyTokens);
	if (lengthTest === true) return nearbyTokens.length;
	if (typeof lengthTest === 'number') return nearbyTokens.length >= lengthTest;
	return nearbyTokens;
}

export function checkNearby(token, disposition, radius, { count = false, includeToken = false, includeIncapacitated = false, includeHidden = false, hasEffects = [], hasItems = [], itemOptions = {}, hasStatuses = [], partyMember = false, canSee = false, creatureTypes = [] } = {}) {
	return findNearby({ token, disposition, radius, hasEffects, hasItems, itemOptions, hasStatuses, includeToken, includeIncapacitated, includeHidden, lengthTest: count, partyMember, canSee, creatureTypes });
}

export function autoRanged(activity, token, target, options = {}) {
	if (typeof activity === 'string') activity = fromUuidSync(activity);
	const strict = options.strict === true;
	const grid = strict ? getTokenDocument(token)?.parent?.grid : canvas.grid;
	if (strict && (!activity || !grid || !Number.isFinite(options.distance))) return { status: 'unavailable', inRange: false, range: false, distance: null };
	const distanceUnit = grid.distance;
	const distanceLabelUnit = grid.units?.trim() || '';
	const isSpell = activity.isSpell;
	const isAttack = getActivityBaseType(activity) === 'attack';
	const hookType = options.ac5eConfig?.hookType ?? options?.hook;
	const isRangeProfileContext = hookType === 'attack' || hookType === 'use' || !hookType;
	const isAttackRangeContext = isAttack && isRangeProfileContext;
	const { checkRange: midiCheckRange, nearbyFoe: midiNearbyFoe } = !strict && _activeModule('midi-qol') && MidiQOL.configSettings().optionalRulesEnabled ? MidiQOL.configSettings().optionalRules : {};
	const allowMidiRangeOverride = options?.allowMidiRangeOverride !== false;
	const midiChecks = allowMidiRangeOverride && midiCheckRange && midiCheckRange !== 'none';
	const { attackMode } = options;
	const modeActionType = attackMode ? activity?.getActionType?.(attackMode) : undefined;
	const actionType = modeActionType ?? options.actionType ?? activity?.getActionType?.() ?? activity?.actionType;
	const isMeleeAttack = isAttackRangeContext && ['mwak', 'msak'].includes(actionType);
	const item =
		activity?.item ??
		(typeof options?.item === 'string' ? fromUuidSync(options.item)
		: options?.item instanceof Item ? options.item
		: null);
	if (!token) return {};
	const convertRangeLength = (value, from, to) => foundry.utils.isNewerVersion(game.system.version, '6.1')
		? dnd5e.utils.convertLength(value, from, { to, strict: false, legacy: false }).value
		: dnd5e.utils.convertLength(value, from, to, { strict: false });
	const itemRange = item?.system?.range;
	// Native weapon attacks display item reach for melee and the activity override for ranged modes.
	const usesWeaponRange = isAttack && item?.type === 'weapon' && itemRange && !activity.isRider
		&& (isMeleeAttack || !activity.range?.override);
	const resolveBaseRange = () => {
		const activityRange = activity?.range;
		const properties = item?.system?.properties;
		const nativeThrown = properties?.has?.('thr') ?? properties?.includes?.('thr') ?? false;
		const improvisedThrow = isAttack && !isSpell && item?.type === 'weapon'
			&& ((item.system.type?.value === 'improv' && actionType === 'rwak') || (options.attackMode?.includes('thrown') && !nativeThrown));
		if (improvisedThrow && usesWeaponRange) return { value: 20, long: 60, units: 'ft' };
		// Weapon range has separate melee reach and ranged bands. Other activities
		// expose a prepared range, including evaluated spell formulas and inherited values.
		if (usesWeaponRange) return itemRange;
		return activityRange ?? (!activity.isRider ? itemRange : undefined);
	};
	const range = resolveBaseRange();
	if (!range) return strict ? { status: 'unavailable', inRange: false, range: false, distance: options.distance } : {};
	// A unitless grid counts spaces. Convert native attack lengths to the scene's distance per space.
	const unitlessGrid = (strict || isAttackRangeContext) && !distanceLabelUnit && !grid.isGridless;
	const movementUnits = CONFIG.DND5E.movementUnits ?? {};
	const sceneUnit = distanceLabelUnit.toLowerCase();
	const toSceneRange = (value, units = range.units) => {
		if (value == null || value === '') return undefined;
		const length = Number(value);
		if (!Number.isFinite(length)) return undefined;
		if (!unitlessGrid) {
			if (units !== sceneUnit && Object.hasOwn(movementUnits, sceneUnit) && Object.hasOwn(movementUnits, units)) {
				return convertRangeLength(length, units, sceneUnit);
			}
			return length;
		}
		const feet = units !== 'ft' && Object.hasOwn(movementUnits, units) ? convertRangeLength(length, units, 'ft') : length;
		return (Number.isFinite(feet) ? feet : length) * distanceUnit / 5;
	};
	const activityDistance = toSceneRange(range.value);
	const nativeReach = toSceneRange(range.reach);
	const usesActivityDistanceForReach = !usesWeaponRange && nativeReach === undefined && activityDistance !== undefined;
	const baseShort = isMeleeAttack ? undefined : activityDistance;
	const baseLong = isMeleeAttack ? undefined : toSceneRange(range.long);
	const defaultReach = !distanceLabelUnit || Object.hasOwn(movementUnits, sceneUnit) ? toSceneRange(5, 'ft') : distanceUnit;
	const baseReach = isMeleeAttack ? nativeReach ?? (usesActivityDistanceForReach ? activityDistance : defaultReach) : undefined;
	const distance = options?.distance ?? (target ? _getDistance(token, target) : undefined);
	if (strict) {
		if (isMeleeAttack) {
			const inRange = distance <= baseReach;
			return { status: 'measured', inRange, range: inRange ? 'normal' : false, distance };
		}
		if (baseShort === undefined && baseLong === undefined) return { status: 'unavailable', inRange: false, range: false, distance };
		const band = distance <= baseShort ? 'short' : distance <= baseLong ? 'long' : false;
		return { status: 'measured', inRange: !!band, range: band, distance };
	}
	const modernRules = settings.dnd5eModernRules;
	let short = baseShort;
	let long = baseLong;
	let reach = baseReach;
	const normalizedDamageTypes =
		Array.isArray(options?.damageTypes) ? options.damageTypes
		: options?.damageTypes ? [options.damageTypes]
		: [];
	const selectedDamageTypes = new Set([options?.defaultDamageType ?? '', ...normalizedDamageTypes].map((t) => String(t ?? '').toLowerCase()).filter(Boolean));
	const rangeEntries = (() => {
		if (midiChecks) return [];
		const ac5eConfig = options?.ac5eConfig;
		if (!ac5eConfig) return [];
		const subjectEntries = Array.isArray(ac5eConfig?.subject?.range) ? ac5eConfig.subject.range : [];
		const opponentEntries = Array.isArray(ac5eConfig?.opponent?.range) ? ac5eConfig.opponent.range : [];
		return _filterOptinEntries(subjectEntries.concat(opponentEntries), ac5eConfig?.optinSelected).filter((entry) => {
			if (!entry || typeof entry !== 'object' || entry.mode !== 'range') return false;
			if (!isRangeProfileContext) return false;
			if (entry.hook) {
				const allowedHooks =
					hookType === 'use' ? new Set(['use'])
					: hookType === 'attack' ? new Set(['attack'])
					: new Set(['attack', 'use']);
				if (!allowedHooks.has(entry.hook)) return false;
			}
			const required = Array.isArray(entry.requiredDamageTypes) ? entry.requiredDamageTypes.map((t) => String(t).toLowerCase()) : [];
			if (!required.length) return true;
			return required.some((t) => selectedDamageTypes.has(t));
		});
	})();
	const applyRangeComponent = (base, component) => {
		if (!component || typeof component !== 'object') return base;
		const value = Number(component.value);
		if (!Number.isFinite(value)) return base;
		const next = component.operation === 'delta' ? Number(base ?? 0) + value : value;
		return Math.max(0, next);
	};
	const getRangeEntryLabel = (entry) => {
		const label = entry?.label ?? entry?.name ?? entry?.id;
		const normalized = String(label ?? '').trim();
		return normalized || undefined;
	};
	const formatDistance = (value) => {
		const numericValue = Number(value);
		if (!Number.isFinite(numericValue)) return null;
		return distanceLabelUnit ? `${numericValue} ${distanceLabelUnit}` : String(numericValue);
	};
	const formatRangeProfile = ({ short: shortValue, long: longValue, reach: reachValue }) => {
		const parts = [];
		const formattedShort = formatDistance(shortValue);
		const formattedLong = formatDistance(longValue);
		const formattedReach = formatDistance(reachValue);
		if (formattedShort && formattedLong) parts.push(`${formattedShort}/${formattedLong}`);
		else if (formattedShort) parts.push(formattedShort);
		else if (formattedLong) parts.push(`long ${formattedLong}`);
		if (formattedReach) parts.push(`reach ${formattedReach}`);
		return parts.join(', ');
	};
	const buildRangeNotes = () => {
		const notes = [];
		const baseProfile = formatRangeProfile({ short: baseShort, long: baseLong, reach: baseReach });
		const resolvedProfile = formatRangeProfile({ short, long, reach });
		if (resolvedProfile && resolvedProfile !== baseProfile) {
			const rangeOverrideLabel = profileSourceLabels.size ? [...profileSourceLabels].join(', ') : 'Override';
			notes.push(baseProfile ? `${rangeOverrideLabel} ${resolvedProfile} (${baseProfile})` : `${rangeOverrideLabel} ${resolvedProfile}`);
		}
		if (noLongDisadvantageSourceLabel) notes.push(`Long-range disadvantage disabled: ${noLongDisadvantageSourceLabel}`);
		if (outOfRangeFailSourceLabel) {
			if (outOfRangeFail) notes.push(`Out-of-range fail enabled: ${outOfRangeFailSourceLabel}`);
			else notes.push(`Out-of-range fail disabled: ${outOfRangeFailSourceLabel}`);
		}
		return [...new Set(notes)];
	};
	let longDisadvantage = midiChecks ? false : settings.autoRangeChecks.has('rangedLongDisadvantage');
	let nearbyFoeDisadvantage = settings.autoRangeChecks.has('rangedNearbyFoes');
	let outOfRangeFail = !midiChecks && settings.autoRangeChecks.has(isMeleeAttack ? 'meleeOoR' : 'rangedOoR');
	let noLongDisadvantageSourceLabel;
	let noLongDisadvantageSourceMode;
	let outOfRangeFailSourceLabel;
	let outOfRangeFailSourceMode;
	const profileSourceLabels = new Set();
	const supportsAttackOnlyRangeEffects = isAttackRangeContext && ['mwak', 'msak', 'rwak', 'rsak'].includes(actionType);
	for (const entry of rangeEntries) {
		const rangeConfig = entry?.range ?? {};
		const entryLabel = getRangeEntryLabel(entry);
		if ((rangeConfig.short || rangeConfig.long || rangeConfig.reach || rangeConfig.bonus) && entryLabel) profileSourceLabels.add(entryLabel);
		if (isMeleeAttack) {
			if (usesActivityDistanceForReach) reach = applyRangeComponent(reach, rangeConfig.short);
			reach = applyRangeComponent(reach, rangeConfig.reach);
			reach = applyRangeComponent(reach, rangeConfig.bonus);
		} else {
			short = applyRangeComponent(short, rangeConfig.short);
			long = applyRangeComponent(long, rangeConfig.long);
			if (short !== undefined) short = applyRangeComponent(short, rangeConfig.bonus);
			if (long !== undefined) long = applyRangeComponent(long, rangeConfig.bonus);
		}
		if (supportsAttackOnlyRangeEffects) {
			if (typeof rangeConfig.longDisadvantage === 'boolean') longDisadvantage = rangeConfig.longDisadvantage;
			if (typeof rangeConfig.noLongDisadvantage === 'boolean') {
				longDisadvantage = !rangeConfig.noLongDisadvantage;
				noLongDisadvantageSourceLabel = entryLabel;
				noLongDisadvantageSourceMode = 'noLongDisadvantage';
			}
			if (typeof rangeConfig.nearbyFoeDisadvantage === 'boolean') nearbyFoeDisadvantage = rangeConfig.nearbyFoeDisadvantage;
			if (typeof rangeConfig.nearbyFoes === 'boolean') nearbyFoeDisadvantage = rangeConfig.nearbyFoes;
			if (typeof rangeConfig.noNearbyFoeDisadvantage === 'boolean') nearbyFoeDisadvantage = !rangeConfig.noNearbyFoeDisadvantage;
			if (typeof rangeConfig.noNearbyFoes === 'boolean') nearbyFoeDisadvantage = !rangeConfig.noNearbyFoes;
		}
		if (typeof rangeConfig.fail === 'boolean') {
			outOfRangeFail = rangeConfig.fail;
			outOfRangeFailSourceLabel = entryLabel;
			outOfRangeFailSourceMode = 'fail';
		}
		if (typeof rangeConfig.outOfRangeFail === 'boolean') {
			outOfRangeFail = rangeConfig.outOfRangeFail;
			outOfRangeFailSourceLabel = entryLabel;
			outOfRangeFailSourceMode = 'outOfRangeFail';
		}
		if (typeof rangeConfig.noFail === 'boolean') {
			outOfRangeFail = !rangeConfig.noFail;
			outOfRangeFailSourceLabel = entryLabel;
			outOfRangeFailSourceMode = 'noFail';
		}
		if (typeof rangeConfig.noOutOfRangeFail === 'boolean') {
			outOfRangeFail = !rangeConfig.noOutOfRangeFail;
			outOfRangeFailSourceLabel = entryLabel;
			outOfRangeFailSourceMode = 'noOutOfRangeFail';
		}
	}
	if (ac5e?.debug?.range && rangeEntries.length) {
		console.log(
			'AC5E range.autoRanged',
			JSON.stringify({
				activity: activity?.name ?? item?.name ?? activity?.id,
				actionType,
				attackMode: options?.attackMode,
				hookType,
				distance,
				baseRange: {
					short: baseShort,
					long: baseLong,
					reach: baseReach,
				},
				entries: rangeEntries.map((entry) => ({
					label: getRangeEntryLabel(entry),
					hook: entry?.hook,
					range: entry?.range ?? {},
				})),
				resolvedRange: {
					short,
					long,
					reach,
					noLongDisadvantageSourceLabel,
					noLongDisadvantageSourceMode,
					longDisadvantage,
					nearbyFoeDisadvantage,
					outOfRangeFail,
					outOfRangeFailSourceLabel,
					outOfRangeFailSourceMode,
				},
			}),
		);
	}
	const noLongDisadvantage = !longDisadvantage;
	const flags = token.actor?.flags?.[Constants.MODULE_ID];
	const spellSniper = flags?.spellSniper || _hasItem(token.actor, 'AC5E.Feats.SpellSniper');
	if (spellSniper && isSpell && isAttack) {
		const extendRange = (value) => modernRules && value >= 2 * distanceUnit ? value + 12 * distanceUnit : value * 2;
		if (short) short = extendRange(short);
		if (isMeleeAttack && usesActivityDistanceForReach && reach) reach = extendRange(reach);
	}
	if (isMeleeAttack) {
		const inReach = distance <= reach;
		const meleeOutOfRangeFail = inReach ? false : outOfRangeFail;
		return {
			nearbyFoe: false,
			inRange: inReach,
			range: 'normal',
			longDisadvantage: false,
			outOfRangeFail: meleeOutOfRangeFail,
			outOfRangeFailSourceLabel: !inReach && outOfRangeFailSourceLabel ? outOfRangeFailSourceLabel : 'meleeOoR',
			outOfRangeFailSourceMode: !inReach && outOfRangeFailSourceMode ? outOfRangeFailSourceMode : 'meleeOoR',
			distance,
			rangeNotes: buildRangeNotes(),
		};
	}
	const sharpShooter = actionType === 'rwak' && (flags?.sharpShooter
		|| ((!modernRules || item?.system?.attackType === 'ranged') && _hasItem(token.actor, 'AC5E.Feats.Sharpshooter')));
	if (sharpShooter && long) short = long;
	const crossbowExpert = flags?.crossbowExpert || _hasItem(token.actor, 'AC5E.Feats.CrossbowExpert');

	const nearbyFoe =
		supportsAttackOnlyRangeEffects &&
		!midiNearbyFoe &&
		!['mwak', 'msak'].includes(actionType) &&
		nearbyFoeDisadvantage &&
		findNearby({ token, disposition: 'opposite', radius: distanceUnit, lengthTest: 1 }) &&
		!crossbowExpert &&
		!(modernRules && ((isSpell && spellSniper) || (!isSpell && sharpShooter)));
	let isShort, isLong;
	if (midiChecks || (!outOfRangeFail && !longDisadvantage) || (short === undefined && long === undefined) || distance <= short) isShort = true;
	if (!isShort) {
		if (longDisadvantage || outOfRangeFail) isLong = distance <= long;
		if (!isLong && !outOfRangeFail) isLong = true;
	}
	const inRange =
		isShort ? 'short'
		: isLong ? 'long'
		: false;
	if (ac5e?.debug?.range && rangeEntries.length) {
		console.log(
			'AC5E range.result',
			JSON.stringify({
				activity: activity?.name ?? item?.name ?? activity?.id,
				actionType,
				attackMode: options?.attackMode,
				distance,
				short,
				long,
				reach,
				inRange,
				nearbyFoe,
				noLongDisadvantageSourceLabel,
				noLongDisadvantageSourceMode,
				longDisadvantage,
				outOfRangeFail,
				outOfRangeFailSourceLabel,
				outOfRangeFailSourceMode,
			}),
		);
	}
	return {
		inRange: !!inRange,
		range: inRange,
		distance,
		nearbyFoe,
		noLongDisadvantage,
		noLongDisadvantageSourceLabel,
		noLongDisadvantageSourceMode,
		longDisadvantage,
		outOfRangeFail,
		outOfRangeFailSourceLabel,
		outOfRangeFailSourceMode,
		rangeNotes: buildRangeNotes(),
	};
}

export function checkRanged(activity, token, target, options = {}) {
	if (options.strict === true) {
		const [source, recipient] = resolveDistanceDocuments(token, target);
		const measurement = getDistanceMeasurement(source, recipient, { includeHeight: options.includeHeight, applyRangeRules: false });
		if (measurement.status !== 'measured') return { ...measurement, inRange: false, range: false };
		return autoRanged(activity, source, recipient, { ...options, distance: measurement.distance, allowMidiRangeOverride: false });
	}
	return autoRanged(activity, token, target, { ...options, allowMidiRangeOverride: false });
}

export function canSee(source, target, status) {
	const resolvedSource = _resolveVisibilityToken(source);
	const resolvedTarget = _resolveVisibilityToken(target);
	source = resolvedSource;
	target = resolvedTarget;
	if (!source || !target) {
		if (_canSeeDebugEnabled()) console.warn('AC5e: No valid tokens for canSee check');
		return false;
	}
	if (source.document?.sight?.enabled === false && _canSeeDebugEnabled()) {
		console.debug('AC5e: Observer token vision is disabled. The canSee result may differ from a check with token vision enabled.', {
			observer: source.document.uuid ?? source.id,
			target: target.document?.uuid ?? target.id,
		});
	}
	const detectionModes = CONFIG.Canvas?.detectionModes ?? {};
	const matchedModes = new Set();
	const { visionSource, temporaryVision, detectionModes: tokenDetectionModes } = _getVisionSourceForCanSee(source);
	if (!visionSource) {
		if (_canSeeDebugEnabled()) console.warn('AC5e: No valid vision source for canSee check', { source: source?.id, target: target?.id });
		return false;
	}
	const availableModeIds = new Set(tokenDetectionModes.map((mode) => mode?.id).filter(Boolean));
	let validModes = ['basicSight', 'lightPerception', 'blindsight', 'seeAll', 'seeInvisibility'];

	const sourceBlinded = source.actor?.statuses.has('blinded');
	const targetInvisible = target.actor?.statuses.has('invisible');
	const sourceEthereal = source.actor?.statuses.has('ethereal');
	const targetEthereal = target.actor?.statuses.has('ethereal');
	const crossPlanarEthereal = (status === 'ethereal' || sourceEthereal || targetEthereal) && !(sourceEthereal && targetEthereal);
	if (status === 'blinded' || sourceBlinded) validModes = ['blindsight'];
	else if (crossPlanarEthereal) validModes = ['seeAll'];
	else if (status === 'hiding') validModes = ['blindsight', 'seeAll'];
	else if (status === 'invisible' || targetInvisible) validModes = ['blindsight', 'seeAll', 'seeInvisibility'];
	validModes = new Set(availableModeIds.size ? validModes.filter((mode) => availableModeIds.has(mode)) : validModes);
	try {
		const { tests, level } = _createVisibilityTests(target);
		const config = { tests, object: target, level };
		let wavesVisibility;
		try {
			wavesVisibility = game.modules.get('waves')?.api?.measureVisibility?.(source, target, {
				type: 'sight',
				includeSurfaces: true,
				ignoreHidden: false,
				showTestSamples: false,
			});
		} catch (error) {
			if (_canSeeDebugEnabled()) console.warn('AC5e: WAVES visibility check failed', { source: source?.id, target: target?.id, error });
		}
		for (const detectionMode of tokenDetectionModes) {
			if (!detectionMode?.enabled || (!detectionMode?.range && detectionMode?.range !== 0)) continue;
			if (!validModes.has(detectionMode.id)) continue;
			const mode = detectionModes[detectionMode.id];
			const result = mode ? mode.testVisibility(visionSource, detectionMode, config) : false;
			if (result === true && wavesVisibility?.visible === false && (mode.id === 'basicSight' || mode.id === 'lightPerception')) continue;
			if (result === true && mode?.id) matchedModes.add(mode.id);
		}
		if (_canSeeDebugEnabled()) {
			console.warn(`${Constants.MODULE_NAME_SHORT}.canSee()`, {
				source: source?.id,
				target: target?.id,
				status,
				validModes: Array.from(validModes),
				result: matchedModes,
				tests: tests.map((test) => ({ x: test.point.x, y: test.point.y, elevation: test.point.elevation })),
				temporaryVision,
				sourceId: source.sourceId,
			});
		}
		return matchedModes.size > 0;
	} finally {
		_destroyTemporaryVisionSource(visionSource, temporaryVision);
	}
}

function normalizeDetectionModes(modes) {
	if (!modes) return [];
	if (!Array.isArray(modes)) {
		return Object.entries(modes).map(([id, data]) => ({
			id,
			...data,
		}));
	}
	return modes;
}

function _resolveVisibilityToken(token) {
	if (typeof token === 'string' && !token.includes('.')) token = canvas?.tokens?.get?.(token);
	return getTokenPlaceable(token);
}

function _createVisibilityTests(target) {
	const document = target.document;
	const level = canvas.scene?.levels?.get(document.level) ?? canvas.level;
	const points = document.getVisibilityTestPoints();
	const tests = points.map((point) => ({ point, level, los: new Map() }));
	return { tests, level };
}

function _getVisionSourceForCanSee(token) {
	const detectionModes = _getEffectiveVisibilityDetectionModes(token);
	if (token.hasSight && token.vision?.los) return { visionSource: token.vision, temporaryVision: false, detectionModes };

	const data = token._getVisionSourceData();
	const basicSight = detectionModes.find((mode) => mode.id === 'basicSight');
	const lightPerception = detectionModes.find((mode) => mode.id === 'lightPerception');
	const sourceId = `${token.sourceId ?? token.id}-ac5e-cansee`;
	const visionSource = new CONFIG.Canvas.visionSourceClass({ sourceId, object: token });
	try {
		Object.assign(visionSource.blinded, token._getVisionBlindedStates());
		visionSource.initialize({
			...data,
			radius: basicSight?.enabled ? Math.max(data.radius, token.getLightRadius(basicSight.range)) : data.radius,
			lightRadius: lightPerception?.enabled ? token.getLightRadius(lightPerception.range ?? Infinity) : 0,
			preview: false,
			disabled: false,
		});
		return { visionSource, temporaryVision: true, detectionModes };
	} catch (error) {
		_destroyTemporaryVisionSource(visionSource, true);
		throw error;
	}
}

function _getEffectiveVisibilityDetectionModes(token) {
	const tokenDetectionModes = normalizeDetectionModes(token?.document?.detectionModes ?? token?.detectionModes);
	const actorSenseRanges = _getActorSenseRanges(token?.actor);
	const mergedModes = new Map();

	for (const mode of tokenDetectionModes) {
		if (!mode?.id) continue;
		mergedModes.set(mode.id, { ...mode });
	}

	const senseModeRanges = new Map([
		['basicSight', Math.max(actorSenseRanges.darkvision ?? 0, actorSenseRanges.truesight ?? 0)],
		['blindsight', actorSenseRanges.blindsight ?? 0],
		['feelTremor', actorSenseRanges.tremorsense ?? 0],
		['seeInvisibility', Math.max(actorSenseRanges.seeInvisibility ?? 0, actorSenseRanges.truesight ?? 0)],
		['seeAll', actorSenseRanges.truesight ?? 0],
	]);

	for (const [id, range] of senseModeRanges) {
		if (!(range > 0)) continue;
		const existing = mergedModes.get(id);
		mergedModes.set(id, {
			...(existing ?? {}),
			id,
			enabled: existing?.enabled ?? true,
			range: Math.max(Number(existing?.range) || 0, range),
		});
	}

	if (!token.hasSight) {
		if (!mergedModes.has('basicSight')) mergedModes.set('basicSight', { id: 'basicSight', enabled: true, range: token.document.sight.range });
		if (!mergedModes.has('lightPerception')) mergedModes.set('lightPerception', { id: 'lightPerception', enabled: true, range: Infinity });
	}

	return Array.from(mergedModes.values());
}

function _getActorSenseRanges(actor) {
	const senses = actor?.system?.attributes?.senses;
	const ranges = senses?.ranges ?? senses ?? {};
	const readRange = (...keys) => {
		for (const key of keys) {
			const value = ranges?.[key] ?? senses?.[key];
			if (Number.isFinite(Number(value))) return Number(value);
		}
		return 0;
	};

	return {
		blindsight: readRange('blindsight'),
		darkvision: readRange('darkvision'),
		tremorsense: readRange('tremorsense'),
		truesight: readRange('truesight'),
		seeInvisibility: readRange('seeInvisibility', 'seeinvisibility'),
	};
}

function _destroyTemporaryVisionSource(visionSource, temporaryVision) {
	if (!temporaryVision || !visionSource) return;
	visionSource.visionMode?.deactivate?.(visionSource);
	visionSource.destroy?.();
}

export async function overtimeHazards(combat, update, options, user) {
	if (!settings.autoHazards || !game.user?.isActiveGM) return true;
	const advancedTurn = Object.hasOwn(update ?? {}, 'round') || Object.hasOwn(update ?? {}, 'turn');
	const forwardTurnAdvance = options?.direction === 1;
	if (options?.ac5eCadenceSync || !advancedTurn || !forwardTurnAdvance) return true;
	const currentCombatantId = combat.combatant?.id;
	if (!currentCombatantId) return true;

	const hasPHB = game.modules.get('dnd-players-handbook')?.active;
	const token = combat.combatant?.token?.object;
	const actor = combat.combatant?.token?.actor;
	const previousCombatantId = combat.previous?.tokenId;
	const previousToken = previousCombatantId ? canvas.tokens.get(previousCombatantId) : null;
	const previousActor = previousToken?.actor;

	const SUFFOCATION_UUID = 'Compendium.dnd-players-handbook.content.JournalEntry.phbAppendixCRule.JournalEntryPage.gAvV8TLyS8UGq00x';
	const BURNING_UUID = 'Compendium.dnd-players-handbook.content.JournalEntry.phbAppendixCRule.JournalEntryPage.mPBGM1vguT5IPzxT';
	const PRONE_UUID = 'Compendium.dnd5e.rules.JournalEntry.w7eitkpD7QQTB6j0.JournalEntryPage.y0TkcdyoZlOTmAFT';

	const TextEditorFn = foundry.applications.ux.TextEditor.implementation;

	if (previousActor?.statuses.has('suffocation')) {
		const maxExhaustion = CONFIG.DND5E.conditionTypes?.exhaustion?.levels ?? 0;
		const exhaustionLevel = previousActor.system.attributes.exhaustion ?? 0;
		if (maxExhaustion && exhaustionLevel < maxExhaustion) {
			await previousActor.update({
				'system.attributes.exhaustion': exhaustionLevel + 1,
			});

			let flavor = _localize('AC5E.EnvironmentalHazards.Suffocating');
			if (hasPHB) {
				const suffocationEntry = await fromUuid(SUFFOCATION_UUID);
				flavor = `<div align-text="center">${_localize('AC5E.EnvironmentalHazards.SettingsName')}</div>${suffocationEntry?.text?.content ?? flavor}`;
			}

			const enrichedHTML = (await TextEditorFn.enrichHTML(flavor)).replace(/<a[^>]*data-action="apply"[^>]*>.*?<\/a>/g, '');

			await ChatMessage.create({
				content: enrichedHTML,
				speaker: ChatMessage.getSpeaker({ token: previousToken }),
			});
		}
	}

	if (actor?.statuses.has('burning')) {
		let flavor = _localize('AC5E.EnvironmentalHazards.BurningHazard');
		if (hasPHB) {
			const burningEntry = await fromUuid(BURNING_UUID);
			flavor = `<div align-text="center">${_localize('AC5E.EnvironmentalHazards.SettingsName')}</div>${burningEntry?.text?.content ?? flavor}`;
		}

		flavor = flavor.replace(/@UUID\[\.QxCrRcgMdUd3gfzz\]\{Prone\}/g, `@UUID[${PRONE_UUID}]{Prone}`);

		const enrichedHTML = await TextEditorFn.enrichHTML(flavor);
		const type = 'fire';
		const rollData = actor?.getRollData();

		if (!_activeModule('midi-qol')) {
			token.control();
			return new CONFIG.Dice.DamageRoll('1d4', rollData, {
				type,
				appearance: { colorset: type },
			}).toMessage({ flavor: enrichedHTML });
		}

		const damageRoll = await new Roll('1d4', rollData, {
			type,
			appearance: { colorset: type },
		}).toMessage({ flavor: enrichedHTML });
		const damage = damageRoll.rolls[0].total;

		const forceApply = MidiQOL.configSettings()?.autoApplyDamage?.includes('yes') ?? false;

		return MidiQOL.applyTokenDamage([{ type, damage }], damage, new Set([token]), null, null, { forceApply });
	}

	return true;
}
