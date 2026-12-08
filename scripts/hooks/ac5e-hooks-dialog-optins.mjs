import { _ac5eSafeEval, _getOptinSelectionScale, _isOptinSelectionActive, _localize, _resolveEffectOriginContext, _safeFromUuidSync } from '../ac5e-helpers.mjs';
import { _ac5eActorRollData } from '../ac5e-runtimeLogic.mjs';
import { getTokenDocument } from '../helpers/ac5e-helpers-token.mjs';
import { syncDialogAc5eState } from './ac5e-hooks-dialog-state.mjs';
import { getAllOptinEntriesForHook, getRollNonBonusOptinEntries } from './ac5e-hooks-roll-selections.mjs';

export function renderOptionalBonusesRoll(dialog, elem, ac5eConfig, deps) {
	const entries = [...getAllOptinEntriesForHook(ac5eConfig, ac5eConfig.hookType), ...getRollNonBonusOptinEntries(ac5eConfig, ac5eConfig.hookType)]
		.filter((entry) => Boolean(entry?.optin || entry?.forceOptin));
	renderOptionalBonusesFieldset(dialog, elem, ac5eConfig, entries, deps);
}

export function renderHitDieOptins(dialog, elem, ac5eConfig, deps) {
	renderOptionalBonusesRoll(dialog, elem, ac5eConfig, deps);
	const previous = JSON.stringify(ac5eConfig.optinSelected ?? {});
	setOptinSelections(ac5eConfig, readOptinSelections(elem, ac5eConfig));
	syncDialogAc5eState(dialog, ac5eConfig);
	if (previous !== JSON.stringify(ac5eConfig.optinSelected)) refreshHitDieOptinState(dialog, ac5eConfig, deps);
}

function refreshHitDieOptinState(dialog, ac5eConfig, deps) {
	syncDialogAc5eState(dialog, ac5eConfig);
	const refreshed = deps.preRollHitDie?.(dialog.config, {}, dialog.message) ?? ac5eConfig;
	syncDialogAc5eState(dialog, refreshed);
	dialog.rebuild?.();
	dialog.render?.();
}

export function renderOptionalBonusesFieldset(dialog, elem, ac5eConfig, entries, deps) {
	const fieldsetExisting = elem.querySelector('.ac5e-optional-bonuses');
	const permissionFieldsetExisting = elem.querySelector('.ac5e-ask-permission-bonuses');
	const rollingActorId = getRollingActorIdForOptins(ac5eConfig);
	const visibleEntries = entries.filter((entry) => Boolean(entry?.optin || entry?.forceOptin));
	const mainEntries = [];
	const askPermissionEntries = [];
	for (const entry of visibleEntries) {
		if (shouldAskPermissionForOptinEntry(entry, ac5eConfig, rollingActorId)) askPermissionEntries.push(entry);
		else mainEntries.push(entry);
	}
	const fieldset = fieldsetExisting ?? document.createElement('fieldset');
	fieldset.className = 'ac5e-optional-bonuses';
	const permissionFieldset = permissionFieldsetExisting ?? document.createElement('fieldset');
	permissionFieldset.className = 'ac5e-ask-permission-bonuses';
	const optionalLegend = localizeWithFallback('AC5E.OptinLegend.Optional', 'AC5E');
	const askPermissionLegend = localizeWithFallback('AC5E.OptinLegend.FromOtherSources', 'AC5E From other sources (ask for permission)');
	prepareOptinFieldset(fieldset, dialog, elem, ac5eConfig, optionalLegend);
	prepareOptinFieldset(permissionFieldset, dialog, elem, ac5eConfig, askPermissionLegend);

	if (!fieldsetExisting) {
		attachOptinFieldsetChangeHandler(fieldset, dialog, elem, ac5eConfig, deps);
	}
	if (!permissionFieldsetExisting) {
		attachOptinFieldsetChangeHandler(permissionFieldset, dialog, elem, ac5eConfig, deps);
	}

	const configFieldset = elem.querySelector('fieldset[data-application-part="configuration"]');
	if (!fieldsetExisting) {
		if (configFieldset) configFieldset.before(fieldset);
		else elem.prepend(fieldset);
	}
	if (!permissionFieldsetExisting) {
		if (configFieldset) configFieldset.before(permissionFieldset);
		else elem.prepend(permissionFieldset);
	}

	if (!mainEntries.length) {
		fieldset.style.display = 'none';
		fieldset.setAttribute('aria-hidden', 'true');
	} else {
		fieldset.style.removeProperty('display');
		fieldset.removeAttribute('aria-hidden');
		renderOptinRows(fieldset, mainEntries, ac5eConfig, { askPermission: false });
	}

	if (!askPermissionEntries.length) {
		permissionFieldset.style.display = 'none';
		permissionFieldset.setAttribute('aria-hidden', 'true');
	} else {
		permissionFieldset.style.removeProperty('display');
		permissionFieldset.removeAttribute('aria-hidden');
		renderOptinRows(permissionFieldset, askPermissionEntries, ac5eConfig, { askPermission: true });
	}
}

export function readOptinSelections(elem, ac5eConfig) {
	const selected = { ...(ac5eConfig?.optinSelected ?? {}) };
	const inputs = elem.querySelectorAll('input[data-ac5e-optin="true"]');
	for (const input of inputs) {
		const id = input.dataset.ac5eOptinId;
		if (id) selected[id] = input.checked;
		const optinId = input.dataset.ac5eOptinSemanticId;
		if (optinId) selected[optinId] = input.checked;
	}
	const sliders = elem.querySelectorAll('[data-ac5e-optin-scale="true"]');
	for (const slider of sliders) {
		const id = slider.dataset.ac5eOptinId;
		if (id && slider.tagName === 'SELECT') {
			const option = slider.selectedOptions[0];
			const previous = selected[id];
			selected[id] = slider.value ? { enabled: true, scale: Number(option?.dataset.scale), slot: slider.value }
				: { ...(previous && typeof previous === 'object' ? previous : {}), enabled: false };
			if (slider.dataset.ac5eOptinSemanticId) selected[slider.dataset.ac5eOptinSemanticId] = selected[id];
			continue;
		}
		if (!id || !selected[id]) continue;
		const slotOption = slider.tagName === 'SELECT' ? slider.selectedOptions[0] : null;
		const scale = Number(slotOption?.dataset.scale ?? slider.value);
		if (!Number.isFinite(scale)) continue;
		selected[id] = { enabled: true, scale, ...(slotOption ? { slot: slider.value } : {}) };
		if (slider.dataset.ac5eOptinSemanticId) selected[slider.dataset.ac5eOptinSemanticId] = selected[id];
	}
	return selected;
}

export function setOptinSelections(ac5eConfig, nextSelections) {
	const previous = ac5eConfig?.optinSelected ?? {};
	const prevKeys = Object.keys(previous);
	const nextKeys = Object.keys(nextSelections ?? {});
	const changed = prevKeys.length !== nextKeys.length || prevKeys.some((key) => {
		const prevValue = previous[key];
		const nextValue = nextSelections?.[key];
		if (prevValue === nextValue) return false;
		const prevEnabled = _isOptinSelectionActive(prevValue);
		const nextEnabled = _isOptinSelectionActive(nextValue);
		if (prevEnabled !== nextEnabled) return true;
		const prevScale = _getOptinSelectionScale(prevValue);
		const nextScale = _getOptinSelectionScale(nextValue);
		return prevScale !== nextScale || prevValue?.slot !== nextValue?.slot;
	});
	if (changed) {
		if (ac5eConfig?.tooltipObj && ac5eConfig.hookType) delete ac5eConfig.tooltipObj[ac5eConfig.hookType];
		ac5eConfig.tooltipObj = ac5eConfig.tooltipObj ?? {};
		ac5eConfig.advantageMode = undefined;
		ac5eConfig.defaultButton = undefined;
	}
	ac5eConfig.optinSelected = nextSelections ?? {};
}

function updateSingleOptinSelection(ac5eConfig, optinId, checked, { scaleMin = null, semanticId = null } = {}) {
	if (!ac5eConfig || !optinId) return;
	const previous = ac5eConfig.optinSelected ?? {};
	const priorSelection = previous[optinId];
	const priorScale = _getOptinSelectionScale(priorSelection);
	const nextScale = Number.isFinite(priorScale) ? priorScale : Number(scaleMin);
	const nextSelections = {
		...previous,
		[optinId]: checked ? (Number.isFinite(nextScale) ? { enabled: true, scale: nextScale, ...(priorSelection?.slot ? { slot: priorSelection.slot } : {}) } : true) : false,
	};
	if (semanticId) nextSelections[semanticId] = nextSelections[optinId];
	setOptinSelections(ac5eConfig, nextSelections);
}

function updateSingleOptinScale(ac5eConfig, optinId, scale, semanticId) {
	if (!ac5eConfig || !optinId) return;
	const numericScale = Number(scale);
	if (!Number.isFinite(numericScale)) return;
	const previous = ac5eConfig.optinSelected ?? {};
	const enabled = _isOptinSelectionActive(previous[optinId]);
	const nextSelections = { ...previous, [optinId]: { enabled, scale: numericScale } };
	if (semanticId) nextSelections[semanticId] = nextSelections[optinId];
	setOptinSelections(ac5eConfig, nextSelections);
}

function normalizeOptinScaleSelection(entry, scaling, ac5eConfig) {
	const selection = ac5eConfig?.optinSelected?.[entry.id] ?? ac5eConfig?.optinSelected?.[entry.optinId];
	const selectedScale = _getOptinSelectionScale(selection);
	const boundedScale = Number.isFinite(selectedScale) ? Math.min(scaling.max, Math.max(scaling.min, selectedScale)) : scaling.min;
	const scale = scaling.min + Math.floor((boundedScale - scaling.min) / scaling.step) * scaling.step;
	if (Number.isFinite(selectedScale) && selectedScale !== scale) {
		const normalized = { enabled: _isOptinSelectionActive(selection), scale };
		setOptinSelections(ac5eConfig, {
			...ac5eConfig.optinSelected,
			[entry.id]: normalized,
			...(entry.optinId ? { [entry.optinId]: normalized } : {}),
		});
	}
	return scale;
}

function getUsesCountLabelSuffix(entry) {
	if (entry.spellSlotChoices) return _localize('AC5E.OptinSpellSlot.Cost');
	const updateSummary = getUpdateSummaryText(entry, { compact: true });
	if (updateSummary) return `(${updateSummary})`;
	const counterDisplay = getCounterDisplaySpec(entry);
	const parsed = counterDisplay.parsed;
	const hasRecover = !!entry?.recover;
	if (parsed.scaling) {
		const target = formatUsesCountType(counterDisplay.target);
		if (!target) return '';
		const selectedScale = Number(entry?.selectedScale);
		const displayScale = Number.isFinite(selectedScale) ? Math.abs(selectedScale) : selectedScale;
		const consumeText = Number.isFinite(displayScale) ? ` ${displayScale}` : '';
		const isRestore = parsed.scalingSign < 0 || hasRecover;
		return isRestore ? `(restores${consumeText} ${target})` : `(consumes${consumeText} ${target})`;
	}
	const rawAmount = counterDisplay.amount;
	if (typeof rawAmount !== 'string') return '';
	const amount = rawAmount.trim();
	if (!amount) return '';
	const numericAmount = Number(amount);
	const isRestore = hasRecover || (Number.isFinite(numericAmount) && numericAmount < 0);
	const displayAmount = isRestore ? `${Math.abs(numericAmount)}` : amount;
	if (isItemUsesCountTarget(counterDisplay.target)) {
		const unit = getUsesCountUnitLabel(displayAmount, 'use', 'uses');
		return isRestore ? `(restores ${displayAmount} ${unit})` : `(costs ${displayAmount} ${unit})`;
	}
	const target = formatUsesCountType(counterDisplay.target);
	if (!target) return '';
	return isRestore ? `(restores ${displayAmount} ${target})` : `(costs ${displayAmount} ${target})`;
}

function parseUsesCountSpec(rawValue) {
	if (typeof rawValue !== 'string' || !rawValue.trim()) return { target: '', consume: '', scaling: null, scalingSign: 1 };
	const parts = splitTopLevelCsv(rawValue);
	const [target = '', ...consumeParts] = parts;
	const consumeRaw = consumeParts.join(',').trim();
	const scalingData = parseScalingSpecFromUsesCountConsume(consumeRaw);
	if (scalingData?.scaling) {
		return {
			target: target.trim(),
			consume: '',
			scaling: scalingData.scaling,
			scalingSign: scalingData.scalingSign,
		};
	}
	return {
		target: target.trim(),
		consume: consumeRaw,
		scaling: null,
		scalingSign: 1,
	};
}

function parseScalingSpecFromUsesCountConsume(consumeRaw) {
	if (typeof consumeRaw !== 'string') return null;
	const trimmed = consumeRaw.trim();
	const match = trimmed.match(/^([+-])?\s*(\{[\s\S]*\})$/);
	if (!match) return null;
	const scaling = parseScalingObjectEntries(match[2]);
	if (!scaling) return null;
	return {
		scaling,
		scalingSign: match[1] === '-' ? -1 : 1,
	};
}

function parseScalingObjectEntries(scaling) {
	if (!scaling) return null;
	let source = scaling;
	if (typeof scaling === 'string') {
		const trimmed = scaling.trim();
		if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
		source = Object.fromEntries(
			splitTopLevelCsv(trimmed.slice(1, -1))
				.map((part) => part.trim())
				.filter(Boolean)
				.map((part) => {
					const match = part.match(/^([a-z]+)\s*[:=]\s*(.+)$/i);
					return match ? [match[1].toLowerCase(), match[2].trim()] : null;
				})
				.filter(Boolean),
		);
	}
	return typeof source === 'object' ? source : null;
}

function buildScalingEvaluationSandbox(context, ac5eConfig, entry) {
	const options = ac5eConfig?.options ?? {};
	const token = options.sourceTokenUuid ? getTokenDocument(options.sourceTokenUuid) : options.sourceActorUuid ? null : globalThis.canvas?.tokens?.get(ac5eConfig?.tokenId) ?? null;
	const targetToken = options._ac5eSourceOnly ? null : options.targetTokenUuid ? getTokenDocument(options.targetTokenUuid) : options.targetActorUuid ? null : globalThis.canvas?.tokens?.get(ac5eConfig?.targetId) ?? null;
	const effect = _safeFromUuidSync(entry?.effectUuid);
	const originContext = effect ? _resolveEffectOriginContext(effect, { relative: effect.parent ?? effect.target }) : null;
	return {
		usesAvailable: context.usesAvailable,
		usesMissing: context.usesMissing,
		usesMax: context.usesMax,
		rollingActor: _ac5eActorRollData(token, null, _safeFromUuidSync(ac5eConfig?.options?.sourceActorUuid)),
		opponentActor: _ac5eActorRollData(targetToken, null, _safeFromUuidSync(ac5eConfig?.options?.targetActorUuid)),
		actor: _ac5eActorRollData(token, null, _safeFromUuidSync(ac5eConfig?.options?.sourceActorUuid)),
		effectActor: _ac5eActorRollData(null, null, effect?.parent?.actor ?? effect?.parent ?? effect?.target),
		effectOriginActor: _ac5eActorRollData(null, null, originContext?.originActor),
	};
}

function evaluateScalingNumber(rawValue, context, ac5eConfig, fallback = null, entry = null) {
	if (rawValue === undefined || rawValue === null || rawValue === '') return fallback;
	if (typeof rawValue === 'number') return Number.isFinite(rawValue) ? rawValue : fallback;
	if (typeof rawValue !== 'string') return fallback;
	let expression = rawValue.trim();
	const direct = Number(expression);
	if (Number.isFinite(direct)) return direct;
	const sandbox = buildScalingEvaluationSandbox(context, ac5eConfig, entry);
	try {
		const evaluated = _ac5eSafeEval({ expression, sandbox, mode: 'formula' });
		const numericEvaluated = Number(evaluated);
		if (Number.isFinite(numericEvaluated)) return numericEvaluated;
		if (typeof evaluated === 'string' && evaluated.trim()) {
			const rolledEvaluated = Roll.create(evaluated).evaluateSync?.({ maximize: true })?.total;
			if (Number.isFinite(Number(rolledEvaluated))) return Number(rolledEvaluated);
		}
	} catch (_err) { /* no-op */ }
	for (const [key, value] of Object.entries(context)) {
		if (!Number.isFinite(value)) continue;
		expression = expression.replace(new RegExp(`\\b${key}\\b`, 'g'), String(value));
	}
	try {
		const roll = Roll.create(expression);
		const total = roll.evaluateSync?.({ maximize: true })?.total ?? roll.evaluate({ async: false, maximize: true })?.total;
		const numericTotal = Number(total);
		if (Number.isFinite(numericTotal)) return numericTotal;
	} catch (_err) { /* no-op */ }
	return fallback;
}

function resolveScalingConfigForEntry(scaling, entry, ac5eConfig) {
	const source = parseScalingObjectEntries(scaling);
	if (!source) return null;
	const usesAvailable = Number(entry?.usesCountAvailable);
	const usesMissing = Number(entry?.usesCountMissing);
	const finiteAvailable = Number.isFinite(usesAvailable) ? usesAvailable : null;
	const finiteMissing = Number.isFinite(usesMissing) ? usesMissing : null;
	const usesMax = finiteAvailable !== null && finiteMissing !== null ? finiteAvailable + finiteMissing : finiteAvailable;
	const context = { usesAvailable: finiteAvailable, usesMissing: finiteMissing, usesMax };
	const isRestore = !!entry?.recover || /,\s*-\s*\{/.test(String(entry?.usesCount ?? ''));
	const min = Math.floor(evaluateScalingNumber(source.min, context, ac5eConfig, 1, entry));
	let max = Math.floor(evaluateScalingNumber(source.max, context, ac5eConfig, usesMax ?? finiteAvailable, entry));
	const step = Math.floor(evaluateScalingNumber(source.step, context, ac5eConfig, 1, entry));
	const cap = isRestore ? finiteMissing : finiteAvailable;
	if (Number.isFinite(cap)) max = Math.min(max, cap);
	if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step)) return null;
	if (max < min || step <= 0) return null;
	return { min, max, step };
}

function splitTopLevelCsv(value) {
	const text = String(value ?? '');
	const parts = [];
	let depth = 0;
	let current = '';
	for (const char of text) {
		if (char === ',' && depth === 0) {
			parts.push(current);
			current = '';
			continue;
		}
		current += char;
		if (char === '(' || char === '[' || char === '{') depth += 1;
		else if ((char === ')' || char === ']' || char === '}') && depth > 0) depth -= 1;
	}
	parts.push(current);
	return parts;
}

function isItemUsesCountTarget(target) {
	if (typeof target !== 'string') return false;
	const rawTarget = target.trim();
	if (!rawTarget) return false;
	if (Number.isFinite(Number(rawTarget))) return true;
	if (/^(?:[a-z]+actor\.)?item\./i.test(rawTarget)) return true;
	if (rawTarget.toLowerCase() === 'origin') return true;
	const parsed = foundry?.utils?.parseUuid?.(rawTarget);
	if (!parsed) return false;
	if (parsed.type === 'Item') return true;
	if (parsed.type !== 'Activity') return false;
	return Array.isArray(parsed.embedded) && parsed.embedded.includes('Item');
}

function getUsesCountUnitLabel(amount, singular, plural) {
	const numericAmount = Number(amount);
	return Number.isFinite(numericAmount) && Math.abs(numericAmount) === 1 ? singular : plural;
}

function formatUsesCountType(target) {
	const rawTarget = String(target ?? '').trim();
	if (!rawTarget) return '';
	const normalized = rawTarget.toLowerCase();
	if (normalized === 'hp' || normalized.endsWith('.hp') || normalized.endsWith('attributes.hp.value') || normalized.endsWith('system.attributes.hp.value')) return 'HP';
	if (['deathsuccess', 'death.success', 'death_success', 'attributes.death.success'].includes(normalized)) return 'death success';
	if (['deathfail', 'deathfailure', 'death.failure', 'death_fail', 'attributes.death.failure'].includes(normalized)) return 'death fail';
	if (normalized === 'hd' || normalized === 'hitdice' || normalized === 'hit-dice' || normalized.endsWith('.hd')) return 'HD';
	return rawTarget.replace(/system\./gi, '').replace(/attributes\./gi, '').replace(/[._]+/g, ' ');
}

function getUsesCountDescriptionSuffix(entry) {
	if (entry.spellSlotChoices) return _localize('AC5E.OptinSpellSlot.Hint');
	const updateSummary = getUpdateSummaryText(entry, { compact: false });
	if (updateSummary) return `(${updateSummary})`;
	const counterDisplay = getCounterDisplaySpec(entry);
	const parsed = counterDisplay.parsed;
	const hasRecover = !!entry?.recover;
	if (parsed.scaling) {
		const target = formatUsesCountType(counterDisplay.target);
		if (!target) return '';
		const selectedScale = Number(entry?.selectedScale);
		const displayScale = Number.isFinite(selectedScale) ? Math.abs(selectedScale) : selectedScale;
		const consumeText = Number.isFinite(displayScale) ? ` ${displayScale}` : '';
		const availableValue = Number(entry?.usesCountAvailable);
		const missingValue = Number(entry?.usesCountMissing);
		const isRestore = parsed.scalingSign < 0 || hasRecover;
		const stateText =
			isRestore ?
				Number.isFinite(missingValue) ? ` - missing: ${missingValue}` : ''
			:	Number.isFinite(availableValue) ? ` - available: ${availableValue}` : '';
		return isRestore ? `(restores: ${consumeText.trim()} ${target}${stateText})` : `(cost: ${consumeText.trim()} ${target}${stateText})`;
	}
	const rawAmount = counterDisplay.amount;
	if (typeof rawAmount !== 'string') return '';
	const amount = rawAmount.trim();
	if (!amount) return '';
	const numericAmount = Number(amount);
	const isRestore = hasRecover || (Number.isFinite(numericAmount) && numericAmount < 0);
	const displayAmount = isRestore ? `${Math.abs(numericAmount)}` : amount;
	const rawTarget = typeof counterDisplay.target === 'string' ? counterDisplay.target.trim() : '';
	if (!rawTarget) return '';
	const targetLabel = isItemUsesCountTarget(rawTarget)
		? getUsesCountUnitLabel(displayAmount, 'use', 'uses')
		: formatUsesCountType(rawTarget);
	if (!targetLabel) return '';
	const availableValue = Number(entry?.usesCountAvailable);
	const missingValue = Number(entry?.usesCountMissing);
	const stateText =
		isRestore && Number.isFinite(missingValue) ? ` - missing: ${missingValue}`
		: !isRestore && Number.isFinite(availableValue) ? ` - available: ${availableValue}`
		: '';
	return isRestore ? `(restores: ${displayAmount} ${targetLabel}${stateText})` : `(cost: ${displayAmount} ${targetLabel}${stateText})`;
}

function getCounterDisplaySpec(entry) {
	const rawUsesCount = typeof entry?.usesCount === 'string' ? entry.usesCount.trim() : '';
	const parsedUsesCount = parseUsesCountSpec(rawUsesCount);
	const usesCountTarget =
		typeof parsedUsesCount.target === 'string' && parsedUsesCount.target.trim() ? parsedUsesCount.target.trim()
		: typeof entry?.usesCountTarget === 'string' ? entry.usesCountTarget.trim()
		: '';
	if (parsedUsesCount.scaling || rawUsesCount || usesCountTarget) {
		return {
			parsed: parsedUsesCount,
			target: usesCountTarget,
			amount: parsedUsesCount.consume || '1',
		};
	}

	const rawUpdateTarget =
		typeof entry?.updateTarget === 'string' && entry.updateTarget.trim() ? entry.updateTarget.trim()
		: typeof entry?.usesCountTarget === 'string' ? entry.usesCountTarget.trim()
		: '';
	const rawUpdateValue = typeof entry?.updateValue === 'string' ? entry.updateValue.trim() : '';
	const updateNumeric = Number(rawUpdateValue);
	const normalizedUpdateValue =
		entry?.updateOp === 'set' || !Number.isFinite(updateNumeric) ? rawUpdateValue
		: `${-updateNumeric}`;
	return {
		parsed: { target: rawUpdateTarget, consume: normalizedUpdateValue, scaling: null, scalingSign: 1 },
		target: rawUpdateTarget,
		amount: normalizedUpdateValue,
	};
}

function getStatusUpdateText(entry, { detailed = false } = {}) {
	const rawTarget = typeof entry?.updateTarget === 'string' ? entry.updateTarget.trim() : '';
	if (!rawTarget) return '';
	const statusMatch = rawTarget.match(/^(rollingactor|opponentactor)(?:\.[^.]+)*\.statuses\.([^.]+)$/i);
	if (!statusMatch) return '';
	const actorKey = statusMatch[1]?.toLowerCase();
	const statusId = `${statusMatch[2] ?? ''}`.trim();
	if (!statusId) return '';
	const rawUpdateValue = typeof entry?.updateValue === 'string' ? entry.updateValue.trim() : '';
	const numericValue = Number(rawUpdateValue);
	const active = Number.isFinite(numericValue) ? numericValue > 0 : rawUpdateValue !== '-1';
	const actorLabel = actorKey === 'opponentactor' ? 'opponent actor' : 'rolling actor';
	const statusLabel = getStatusEffectLabel(statusId);
	if (!detailed) return active ? `Apply ${statusLabel} to ${actorLabel}` : `Remove ${statusLabel} from ${actorLabel}`;
	return active ? `Apply ${statusLabel} (${statusId}) to ${actorLabel}` : `Remove ${statusLabel} (${statusId}) from ${actorLabel}`;
}

function getUpdateSummaryText(entry, { compact = false } = {}) {
	const rawTarget = typeof entry?.updateTarget === 'string' ? entry.updateTarget.trim() : '';
	if (!rawTarget) return '';
	const rawValue = typeof entry?.updateValue === 'string' ? entry.updateValue.trim() : '';
	const op = (entry?.updateOp ?? '').trim().toLowerCase();

	const statusText = getStatusUpdateText(entry, { detailed: false });
	if (statusText) return compact ? normalizeUpdateVerb(statusText) : normalizeUpdateVerb(statusText);

	if (isExhaustionPath(rawTarget)) {
		const normalized = describeUpdateAmount(rawValue, op);
		const exhaustionLabel = localizeWithFallback('AC5E.Optin.UpdateSummary.Exhaustion', 'Exhaustion');
		const levelLabel = localizeWithFallback('AC5E.Optin.UpdateSummary.ExhaustionLevel', 'level');
		const levelsLabel = localizeWithFallback('AC5E.Optin.UpdateSummary.ExhaustionLevels', 'levels');
		if (!normalized) {
			const updatesKey = compact ? 'AC5E.Optin.UpdateSummary.UpdatesCompact' : 'AC5E.Optin.UpdateSummary.Updates';
			const updatesTemplate = localizeWithFallback(updatesKey, compact ? 'Updates {target}' : 'Updates {target}');
			return updatesTemplate.replace('{target}', exhaustionLabel);
		}
		if (normalized.kind === 'set') return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.Sets', 'Sets {target} to {value}', exhaustionLabel, normalized.value);
		if (normalized.kind === 'add') {
			const count = Math.abs(Number(normalized.value));
			const unit = count === 1 ? levelLabel : levelsLabel;
			return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.AppliesWithUnit', 'Applies {value} {target} {unit}', exhaustionLabel, normalized.value, unit);
		}
		const count = Math.abs(Number(normalized.value));
		const unit = count === 1 ? levelLabel : levelsLabel;
		return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.RemovesWithUnit', 'Removes {value} {target} {unit}', exhaustionLabel, Math.abs(normalized.value), unit);
	}

	const target = formatUsesCountType(rawTarget) || rawTarget;
	const normalized = describeUpdateAmount(rawValue, op);
	if (!normalized) return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.Updates', 'Updates {target}', target);
	if (normalized.kind === 'set') return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.Sets', 'Sets {target} to {value}', target, normalized.value);
	if (normalized.kind === 'add') return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.AppliesTo', 'Applies {value} to {target}', target, normalized.value);
	return formatUpdateSummaryTemplate('AC5E.Optin.UpdateSummary.RemovesFrom', 'Removes {value} from {target}', target, Math.abs(normalized.value));
}

function normalizeUpdateVerb(text) {
	const value = (text ?? '').trim();
	if (!value) return '';
	return value
		.replace(/^Apply\b/i, 'Applies')
		.replace(/^Remove\b/i, 'Removes');
}

function isExhaustionPath(target) {
	const normalized = (target ?? '').trim().toLowerCase();
	if (!normalized) return false;
	return normalized.endsWith('.exhaustion') || normalized.endsWith('.attributes.exhaustion');
}

function describeUpdateAmount(rawValue, op) {
	const value = (rawValue ?? '').trim();
	if (!value) return null;
	if (op === 'set' || value.startsWith('=')) {
		const setRaw = value.startsWith('=') ? value.slice(1).trim() : value;
		const numericSet = Number(setRaw);
		if (!Number.isFinite(numericSet)) return { kind: 'set', value: setRaw };
		return { kind: 'set', value: numericSet };
	}
	const numeric = Number(value);
	if (!Number.isFinite(numeric)) return null;
	if (numeric >= 0) return { kind: 'add', value: numeric };
	return { kind: 'remove', value: numeric };
}

function formatUpdateSummaryTemplate(key, fallback, target, value = '', unit = '') {
	const template = localizeWithFallback(key, fallback);
	return template
		.replace('{target}', `${target ?? ''}`)
		.replace('{value}', `${value ?? ''}`)
		.replace('{unit}', `${unit ?? ''}`)
		.replace(/\s+/g, ' ')
		.trim();
}

function getStatusEffectLabel(statusId) {
	const normalizedId = `${statusId ?? ''}`.trim();
	if (!normalizedId) return 'status';
	const entries = Array.from(CONFIG?.statusEffects ?? []);
	const match = entries.find((entry) => `${entry?.id ?? ''}`.trim().toLowerCase() === normalizedId.toLowerCase());
	return `${match?.name ?? normalizedId}`.trim();
}

function resolveOptinScaleDescription(description, entry, ac5eConfig) {
	if (typeof description !== 'string' || !/(?:\(optinScale\)|\boptinScale\b|\(bonusScale\)|\bbonusScale\b)/i.test(description)) return description;
	const selection = ac5eConfig?.optinSelected?.[entry?.id];
	const selectedScale = _getOptinSelectionScale(selection);
	if (!Number.isFinite(selectedScale)) return description;
	return description
		.replace(/\(optinScale\)/gi, selectedScale)
		.replace(/\boptinScale\b/gi, selectedScale)
		.replace(/\(bonusScale\)/gi, selectedScale)
		.replace(/\bbonusScale\b/gi, selectedScale);
}
function getCadenceLabelSuffix(cadence) {
	const keyMap = {
		oncePerTurn: 'AC5E.OptinCadence.OncePerTurn',
		oncePerRound: 'AC5E.OptinCadence.OncePerRound',
		oncePerCombat: 'AC5E.OptinCadence.OncePerCombat',
		oncePerTurnPerTarget: 'AC5E.OptinCadence.OncePerTurnPerTarget',
		oncePerRoundPerTarget: 'AC5E.OptinCadence.OncePerRoundPerTarget',
		oncePerCombatPerTarget: 'AC5E.OptinCadence.OncePerCombatPerTarget',
	};
	const key = keyMap[cadence];
	if (!key) return '';
	const localized = _localize(key);
	if (localized && localized !== key) return localized;
	const fallback = {
		oncePerTurn: '(1/turn)',
		oncePerRound: '(1/round)',
		oncePerCombat: '(1/combat)',
		oncePerTurnPerTarget: '(1/turn/target)',
		oncePerRoundPerTarget: '(1/round/target)',
		oncePerCombatPerTarget: '(1/combat/target)',
	};
	return fallback[cadence] ?? '';
}

function localizeWithFallback(key, fallback) {
	const localized = _localize(key);
	return localized && localized !== key ? localized : fallback;
}

function hasEmbeddedDocumentReference(text) {
	return /@Embed\[[^\]]+\]/i.test(String(text ?? ''));
}

function stripHtmlToPlainText(html) {
	if (typeof html !== 'string' || !html.trim()) return '';
	const container = document.createElement('div');
	container.innerHTML = html;
	return String(container.textContent ?? '')
		.replace(/\s+/g, ' ')
		.trim();
}

async function resolveDescriptionTooltipText(description) {
	const raw = typeof description === 'string' ? description.trim() : '';
	if (!raw) return '';
	if (!hasEmbeddedDocumentReference(raw)) return raw;
	const enrichHTML = foundry?.applications?.ux?.TextEditor?.implementation?.enrichHTML;
	if (typeof enrichHTML !== 'function') return raw;
	try {
		const enriched = await enrichHTML(raw);
		return stripHtmlToPlainText(enriched) || raw;
	} catch {
		return raw;
	}
}

function applyDescriptionPillTooltip(descriptionPill, description) {
	if (!descriptionPill) return;
	void resolveDescriptionTooltipText(description).then((tooltipText) => {
		if (!tooltipText) return;
		descriptionPill.title = tooltipText;
		descriptionPill.setAttribute('aria-label', tooltipText);
	});
}

function prepareOptinFieldset(fieldset, dialog, elem, ac5eConfig, legendText) {
	fieldset._ac5eDialog = dialog;
	fieldset._ac5eConfig = ac5eConfig;
	fieldset._ac5eRootElement = elem;
	fieldset.innerHTML = '';
	const legend = document.createElement('legend');
	legend.textContent = legendText;
	fieldset.append(legend);
}

function attachOptinFieldsetChangeHandler(fieldset, dialog, elem, ac5eConfig, deps) {
	fieldset.addEventListener('change', (event) => {
		if (event.target?.dataset?.ac5eOptin !== 'true' && event.target?.dataset?.ac5eOptinScale !== 'true') return;
		const activeFieldset = event.currentTarget;
		const activeDialog = activeFieldset?._ac5eDialog ?? dialog;
		const activeConfig = activeFieldset?._ac5eConfig ?? ac5eConfig;
		const input = event.target;
		if (input?.tagName === 'SELECT' && input?.dataset?.ac5eOptinScale === 'true') setOptinSelections(activeConfig, readOptinSelections(elem, activeConfig));
		else if (input?.dataset?.ac5eOptinScale === 'true') updateSingleOptinScale(activeConfig, input?.dataset?.ac5eOptinId, input?.value, input?.dataset?.ac5eOptinSemanticId);
		else updateSingleOptinSelection(activeConfig, input?.dataset?.ac5eOptinId, input?.checked, {
			scaleMin: Number(input?.dataset?.ac5eOptinScaleMin),
			semanticId: input?.dataset?.ac5eOptinSemanticId,
		});
		const hookType = activeConfig?.hookType;
		if (hookType === 'hitDie') {
			refreshHitDieOptinState(activeDialog, activeConfig, deps);
			return;
		}
		if (['attack', 'save', 'check', 'init', 'initiative'].includes(hookType)) {
			deps.handleD20OptinSelectionsChanged?.(activeDialog, activeConfig, deps);
			return;
		}
		if (hookType === 'damage') {
			deps.handleDamageOptinSelectionsChanged?.(activeDialog, activeConfig, deps);
			return;
		}
	});
}

function renderOptinRows(fieldset, visibleEntries, ac5eConfig, { askPermission = false } = {}) {
	for (const row of fieldset.querySelectorAll('.form-group')) {
		row.ac5eClearTargetHover?.();
		row.remove();
	}
	fieldset.querySelector('.ac5e-cover-fieldset')?.remove();
	let coverFieldset;
	const shouldSuffixUnnamedOptins = visibleEntries.length > 1;
	const labelCounts = new Map();
	for (const entry of visibleEntries) {
		if (!entry?.optin && !entry?.forceOptin) continue;
		const label = String(entry?.label ?? entry?.name ?? entry?.id ?? '').trim();
		labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
	}
	visibleEntries.forEach((entry, index) => {
		const isOptinEntry = Boolean(entry?.optin || entry?.forceOptin);
		if (!isOptinEntry) return;
		const parsedUsesCount = parseUsesCountSpec(entry?.usesCount);
		const slotChoices = entry.spellSlotChoices;
		const scaling = slotChoices ? null : getOptinScaling(entry, parsedUsesCount, ac5eConfig);
		let selectedSlot;
		if (slotChoices) {
			const previous = ac5eConfig?.optinSelected?.[entry.id] ?? ac5eConfig?.optinSelected?.[entry.optinId];
			selectedSlot = slotChoices.find((choice) => choice.slot === previous?.slot) ?? slotChoices[0];
			entry.selectedScale = selectedSlot?.scale;
			if (selectedSlot) setOptinSelections(ac5eConfig, { ...ac5eConfig.optinSelected, [entry.id]: { enabled: previous === undefined ? !!entry.preselected : _isOptinSelectionActive(previous), scale: selectedSlot.scale, slot: selectedSlot.slot } });
		}
		if (scaling) entry.selectedScale = normalizeOptinScaleSelection(entry, scaling, ac5eConfig);
		else if (!slotChoices) delete entry.selectedScale;
		const row = document.createElement('div');
		row.className = 'form-group ac5e-optin-row';
		const label = document.createElement('label');
		label.className = 'ac5e-optin-label';
		label.style.flex = '1 1 0';
		const rawLabel = typeof entry?.label === 'string' ? entry.label.trim() : '';
		const rawName = typeof entry?.name === 'string' ? entry.name.trim() : '';
		const isUnnamedOptin = isOptinEntry && !rawLabel && !rawName;
		const baseLabel = rawLabel || rawName || String(entry?.id ?? '');
		const modeLabel = String(entry?.mode ?? '').replace(/([a-z])([A-Z])/g, '$1 $2');
		const isCoverEntry = Boolean(entry.targetUuid && entry.scaleOptionLabels);
		const indexedLabel =
			isCoverEntry ? entry.targetLabel
			: entry.scaleOptionLabels ? `Cover: ${entry.scaleOptionLabels[entry.selectedScale] ?? entry.selectedScale}`
			: labelCounts.get(baseLabel) > 1 && modeLabel ? `${baseLabel} (${modeLabel})`
			: isUnnamedOptin && shouldSuffixUnnamedOptins ? `${baseLabel} #${index + 1}`
			: baseLabel;
		const usesCountSuffix = isOptinEntry ? getUsesCountLabelSuffix(entry) : '';
		const cadenceSuffix = isOptinEntry ? getCadenceLabelSuffix(entry?.cadence) : '';
		const permissionSuffix = getAskPermissionSourceSuffix(entry, askPermission);
		const detailSuffixes = [usesCountSuffix, permissionSuffix ? `(${permissionSuffix})` : '', cadenceSuffix].filter(Boolean);
		const setLabelText = (text) => {
			if (!entry.targetUuid || !entry.targetLabel) {
				label.textContent = text;
				return;
			}
			const targetText = entry.targetLabel;
			const targetIndex = text.indexOf(targetText);
			if (targetIndex < 0) {
				label.textContent = text;
				return;
			}
			label.replaceChildren(document.createTextNode(text.slice(0, targetIndex)));
			const targetName = document.createElement('span');
			targetName.textContent = targetText;
			targetName.style.cursor = 'pointer';
			let hoveredToken;
			targetName.addEventListener('mouseenter', (event) => {
				const token = fromUuidSync(entry.targetUuid)?.object;
				if (!token?.isVisible || token.controlled) return;
				token._onHoverIn(event, { hoverOutOthers: true });
				hoveredToken = token;
			});
			const clearHover = (event) => {
				hoveredToken?._onHoverOut(event);
				hoveredToken = null;
			};
			targetName.addEventListener('mouseleave', clearHover);
			row.ac5eClearTargetHover = clearHover;
			label.append(targetName, document.createTextNode(text.slice(targetIndex + targetText.length)));
		};
		setLabelText(detailSuffixes.length ? `${indexedLabel} ${detailSuffixes.join(' ')}` : indexedLabel);
		label.title = label.textContent;
		const baseDescription =
			typeof entry.description === 'string' ? entry.description.trim()
			: typeof entry.autoDescription === 'string' ? entry.autoDescription.trim()
			: '';
		const hasStatusUpdateDescription = Boolean(getStatusUpdateText(entry, { detailed: false }));
		const usesCountDescription = isOptinEntry ? getUsesCountDescriptionSuffix(entry) : '';
		const scaledBaseDescription = resolveOptinScaleDescription(baseDescription, entry, ac5eConfig);
		const description =
			hasStatusUpdateDescription ? usesCountDescription
			: [scaledBaseDescription, usesCountDescription].filter(Boolean).join(scaledBaseDescription && usesCountDescription ? ' ' : '');
		let descriptionPill = null;
		if (description && !isCoverEntry) {
			descriptionPill = document.createElement('i');
			descriptionPill.className = 'ac5e-optin-description-pill';
			descriptionPill.classList.add('fa-solid', 'fa-circle-info');
			descriptionPill.title = description;
			descriptionPill.setAttribute('role', 'note');
			applyDescriptionPillTooltip(descriptionPill, description);
		}
		const refreshScaleText = () => {
			const nextUsesCountSuffix = isOptinEntry ? getUsesCountLabelSuffix(entry) : '';
			const nextDetailSuffixes = [nextUsesCountSuffix, permissionSuffix ? `(${permissionSuffix})` : '', cadenceSuffix].filter(Boolean);
			const nextIndexedLabel = isCoverEntry ? entry.targetLabel : entry.scaleOptionLabels ? `Cover: ${entry.scaleOptionLabels[entry.selectedScale] ?? entry.selectedScale}` : indexedLabel;
			row.ac5eClearTargetHover?.();
			setLabelText(nextDetailSuffixes.length ? `${nextIndexedLabel} ${nextDetailSuffixes.join(' ')}` : nextIndexedLabel);
			label.title = label.textContent;
			const nextUsesCountDescription = isOptinEntry ? getUsesCountDescriptionSuffix(entry) : '';
			const nextScaledBaseDescription = resolveOptinScaleDescription(baseDescription, entry, ac5eConfig);
			const nextDescription =
				hasStatusUpdateDescription ? nextUsesCountDescription
				: [nextScaledBaseDescription, nextUsesCountDescription].filter(Boolean).join(nextScaledBaseDescription && nextUsesCountDescription ? ' ' : '');
			if (descriptionPill && nextDescription) {
				descriptionPill.title = nextDescription;
				applyDescriptionPillTooltip(descriptionPill, nextDescription);
			}
		};
		const checkbox = document.createElement('input');
		checkbox.type = 'checkbox';
		checkbox.style.flex = '0 0 auto';
		checkbox.style.marginInlineStart = 'auto';
		checkbox.name = `ac5eOptins.${entry.id}`;
		checkbox.dataset.ac5eOptinId = entry.id;
		checkbox.dataset.ac5eOptin = 'true';
		if (entry.optinId) checkbox.dataset.ac5eOptinSemanticId = entry.optinId;
		const existingSelection = ac5eConfig?.optinSelected?.[entry.id] ?? ac5eConfig?.optinSelected?.[entry.optinId];
		checkbox.checked = existingSelection === undefined ? !!entry.preselected : _isOptinSelectionActive(existingSelection);
		if (slotChoices) {
			const select = document.createElement('select');
			select.name = `ac5eOptinSlot.${entry.id}`;
			select.dataset.ac5eOptinId = entry.id;
			select.dataset.ac5eOptinScale = 'true';
			if (entry.optinId) select.dataset.ac5eOptinSemanticId = entry.optinId;
			const prompt = `${game.i18n.format('DND5E.UseItem', { item: indexedLabel })}?`;
			select.setAttribute('aria-label', prompt);
			const unusedOption = document.createElement('option');
			unusedOption.value = '';
			unusedOption.textContent = prompt;
			select.append(unusedOption);
			for (const choice of slotChoices) {
				const option = document.createElement('option');
				option.value = choice.slot;
				option.dataset.scale = String(choice.scale);
				option.textContent = game.i18n.format(choice.slot === 'pact' ? 'AC5E.OptinSpellSlot.Pact' : 'AC5E.OptinSpellSlot.Spell', { level: choice.scale, available: choice.available });
				select.append(option);
			}
			select.value = checkbox.checked ? selectedSlot?.slot ?? '' : '';
			select.style.flex = '1 1 0';
			select.style.minWidth = '0';
			select.addEventListener('change', () => {
				setOptinSelections(ac5eConfig, readOptinSelections(fieldset, ac5eConfig));
				if (select.value) entry.selectedScale = Number(select.selectedOptions[0]?.dataset.scale);
				refreshScaleText();
			});
			row.append(select);
			if (descriptionPill) row.append(descriptionPill);
		} else if (scaling) {
			checkbox.dataset.ac5eOptinScaleMin = String(scaling.min);
			const slider = document.createElement('input');
			slider.type = 'range';
			slider.name = `ac5eOptinScale.${entry.id}`;
			slider.dataset.ac5eOptinId = entry.id;
			if (entry.optinId) slider.dataset.ac5eOptinSemanticId = entry.optinId;
			slider.dataset.ac5eOptinScale = 'true';
			slider.min = scaling.min;
			slider.max = scaling.max;
			slider.step = scaling.step;
			const initialScale = entry.selectedScale;
			entry.selectedScale = initialScale;
			slider.value = String(initialScale);
			slider.disabled = !checkbox.checked;
			slider.style.marginInlineStart = 'auto';
			slider.style.flex = '0 0 7.5rem';
			checkbox.addEventListener('change', () => {
				slider.disabled = !checkbox.checked;
			});
			const valueLabel = document.createElement('span');
			valueLabel.className = 'ac5e-optin-scale-value';
			const getScaleLabel = () => entry.scaleLabels?.[Number(slider.value)] ?? slider.value;
			valueLabel.textContent = getScaleLabel();
			valueLabel.style.flex = '0 0 3.5rem';
			slider.addEventListener('input', () => {
				valueLabel.textContent = getScaleLabel();
				updateSingleOptinScale(ac5eConfig, entry.id, slider.value, entry.optinId);
				entry.selectedScale = Number(slider.value);
				refreshScaleText();
			});
			if (descriptionPill) row.append(label, slider, valueLabel, checkbox, descriptionPill);
			else row.append(label, slider, valueLabel, checkbox);
		} else if (descriptionPill) row.append(label, checkbox, descriptionPill);
		else row.append(label, checkbox);
		if (isCoverEntry) {
			if (!coverFieldset) {
				coverFieldset = document.createElement('fieldset');
				coverFieldset.className = 'ac5e-cover-fieldset';
				const legend = document.createElement('legend');
				legend.append(document.createTextNode('Cover '));
				if (description) {
					const info = document.createElement('i');
					info.className = 'ac5e-optin-description-pill fa-solid fa-circle-info';
					info.title = description;
					info.setAttribute('role', 'note');
					applyDescriptionPillTooltip(info, description);
					legend.append(info);
				}
				coverFieldset.append(legend);
				fieldset.append(coverFieldset);
			}
			coverFieldset.append(row);
		} else fieldset.append(row);
	});
}

function getOptinScaling(entry, parsedUsesCount, ac5eConfig) {
	const mode = entry?.mode;
	const modeSupportsScaling =
		mode === 'bonus' ||
		mode === 'update' ||
		mode === 'extraDice' ||
		mode === 'targetADC' ||
		mode === 'criticalThreshold' ||
		mode === 'fumbleThreshold';
	if (!modeSupportsScaling) return null;
	return resolveScalingConfigForEntry(entry?.scaling ?? parsedUsesCount?.scaling, entry, ac5eConfig);
}

export function getRollingActorIdForOptins(ac5eConfig) {
	const tokenId = ac5eConfig?.tokenId;
	const token = canvas?.tokens?.get(tokenId);
	return token?.actor?.id ?? _safeFromUuidSync(ac5eConfig?.options?.sourceActorUuid)?.id ?? null;
}

export function shouldAskPermissionForOptinEntry(entry, ac5eConfig, rollingActorId) {
	if (!(entry?.optin || entry?.forceOptin)) return false;
	const sourceActorId = typeof entry?.sourceActorId === 'string' && entry.sourceActorId ? entry.sourceActorId : null;
	const permissionSourceActorId = typeof entry?.permissionSourceActorId === 'string' && entry.permissionSourceActorId ? entry.permissionSourceActorId : null;
	const key = String(entry?.changeKey ?? '').toLowerCase();
	const hookType = String(ac5eConfig?.hookType ?? '').toLowerCase();
	const isModifyAC = key.includes('.modifyac');
	const isGrants = key.includes('.grants.');
	const isAura = key.includes('.aura.') || Boolean(entry?.isAura);
	if (permissionSourceActorId !== null && permissionSourceActorId !== rollingActorId) return true;

	if (hookType === 'attack' && isModifyAC) {
		if (isGrants) return false;
		if (isAura) return sourceActorId !== null && sourceActorId !== rollingActorId;
		return true;
	}

	return sourceActorId !== null && sourceActorId !== rollingActorId;
}

export function getAskPermissionSourceSuffix(entry, askPermission) {
	if (!askPermission) return '';
	const permissionSourceName = typeof entry?.permissionSourceActorName === 'string' ? entry.permissionSourceActorName.trim() : '';
	if (permissionSourceName) return permissionSourceName;
	if (entry?.isAura) return '';
	const sourceName = typeof entry?.sourceActorName === 'string' ? entry.sourceActorName.trim() : '';
	return sourceName || '';
}
