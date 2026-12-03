import {
	_activeModule,
	_collectActivityDamageTypes,
	_collectRollDamageTypes,
	_getDistance,
	_getMessageFlagScope,
	_getActivityEffectsStatusRiders,
	_getTokenFromActor,
	_getTooltip,
	_getD20TooltipOwnership,
	_captureFrozenD20Baseline,
	_captureFrozenDamageBaseline,
	_restoreD20ConfigFromFrozenBaseline,
	_restoreDamageConfigFromFrozenBaseline,
	_ac5eSafeEval,
	_hasValidTargets,
	_resolveEffectOriginContext,
	_safeFromUuidSync,
	_setMessageFlagScope,
} from './ac5e-helpers.mjs';
import { _getConfig } from './ac5e-config-logic.mjs';
import { repairCopiedItemEffectOrigins } from './ac5e-effect-origins.mjs';
import { _calcAdvantageMode, _createEvaluationSandbox, _setAC5eProperties } from './ac5e-runtimeLogic.mjs';
import Constants from './ac5e-constants.mjs';
import Settings from './ac5e-settings.mjs';
import { _ac5eChecks } from './ac5e-setpieces.mjs';
import {
	applyOptinCriticalToDamageConfig,
	applyDamageFormulaStateToConfig,
	handleDamageOptinSelectionsChanged,
} from './hooks/ac5e-hooks-dialog-damage-state.mjs';
import {
	readOptinSelections,
	renderOptionalBonusesFieldset,
	renderOptionalBonusesRoll,
	renderHitDieOptins,
	setOptinSelections,
} from './hooks/ac5e-hooks-dialog-optins.mjs';
import {
	handleD20OptinSelectionsChanged,
} from './hooks/ac5e-hooks-dialog-d20-state.mjs';
import {
	getHookMessageData,
	getOpponentTokenForSave,
	getSingleTargetToken,
	getSubjectTokenForHook,
	logResolvedTargets,
	prepareHookTargetsAndDamage,
} from './hooks/ac5e-hooks-roll-context.mjs';
import {
	getAssociatedRollTargets,
	resolveTargets,
	syncTargetsToConfigAndMessage,
} from './hooks/ac5e-hooks-target-context.mjs';
import { buildRollConfig } from './hooks/ac5e-hooks-roll-build.mjs';
import { preRollAttack } from './hooks/ac5e-hooks-roll-attack.mjs';
import { preRollHitDie } from './hooks/ac5e-hooks-roll-hit-die.mjs';
import { preRollDamage } from './hooks/ac5e-hooks-roll-damage.mjs';
import { preRollAbilityCheck, preRollSavingThrow } from './hooks/ac5e-hooks-roll-d20.mjs';
import { preConfigureInitiative } from './hooks/ac5e-hooks-roll-initiative.mjs';
import { postBuildRollConfig } from './hooks/ac5e-hooks-roll-post-build.mjs';
import { applyExplicitModeOverride, buildChatRollPayload, postRollConfiguration, sanitizeChatMessageRolls, setExplicitModeOverride } from './hooks/ac5e-hooks-roll-post.mjs';
import { enforceDefaultButtonFocus, getExistingRoll, getExistingRollOptions } from './hooks/ac5e-hooks-ui-utils.mjs';
import { postUseActivity, preActivityConsumption, preUseActivity } from './hooks/ac5e-hooks-use-activity.mjs';
import { renderRollConfigDialogHijack } from './hooks/ac5e-hooks-render-dialog.mjs';
import { renderActivityUsageDialogHijack } from './hooks/ac5e-hooks-render-usage-activity-dialog.mjs';
import { getDialogAc5eConfig } from './hooks/ac5e-hooks-dialog-state.mjs';
import { renderChatMessageHijack } from './hooks/ac5e-hooks-render-chat.mjs';
import { renderSettings } from './settings/ac5e-settings-render.mjs';
import { getAllowEffectApplicationRoll, hydrateAllowEffectApplicationRollResult, hydrateDamageSaveRollResult } from './ac5e-allow-effect-application.mjs';

const settings = new Settings();
const _hookDebugEnabled = (flag) => Boolean(settings.debug || globalThis?.[Constants.MODULE_NAME_SHORT]?.debug?.[flag]);

const rollFunctionDispatch = {
	use: (hook, [activity, config, dialog, message]) => _preUseActivity(activity, config, dialog, message, hook),
	postUse: (hook, [, usageConfig, results]) => _postUseActivity(usageConfig, results, hook),
	preActivityConsumption: (hook, [activity, usageConfig, messageConfig]) => _preActivityConsumption(activity, usageConfig, messageConfig, hook),
	buildRoll: (hook, [app, config, formData, index]) => _buildRollConfig(app, config, formData, index, hook),
	postBuildRoll: (hook, [processConfig, config, index, context]) => _postBuildRollConfig(processConfig, config, index, context),
	postRollConfig: (hook, [rolls, config, dialog, message]) => _postRollConfiguration(rolls, config, dialog, message, hook),
	save: (hook, [config, dialog, message]) => _preRollSavingThrow(config, dialog, message, hook),
	attack: (hook, [config, dialog, message]) => _preRollAttack(config, dialog, message, hook),
	hitDie: (_hook, [config, dialog, message]) => preRollHitDie(config, dialog, message, {
		getTokenFromActor: _getTokenFromActor,
		getConfig: _getConfig,
		ac5eChecks: _ac5eChecks,
		setAC5eProperties: _setAC5eProperties,
	}),
	damage: (hook, [config, dialog, message]) => _preRollDamage(config, dialog, message, hook),
	check: (hook, [config, dialog, message]) => _preRollAbilityCheck(config, dialog, message, hook),
	init: (hook, [actor, rollConfig]) => _preConfigureInitiative(actor, rollConfig, hook),
	initiative: (hook, [actor, rollConfig]) => _preConfigureInitiative(actor, rollConfig, hook),
	preCreateItem: (hook, [item, updates]) => _preCreateItem(item, updates),
	preCreateChatMessage: (hook, [message, data]) => _preCreateChatMessage(message, data),
	preCreateActiveEffect: (hook, [effect, updates, options, userId]) => _preCreateActiveEffect(effect, updates, options, userId),
};

export function _rollFunctions(hook, ...args) {
	const handler = rollFunctionDispatch[hook];
	if (!handler) return;
	return handler(hook, args);
}
function _postBuildRollConfig(processConfig, config, index, context) {
	return postBuildRollConfig(processConfig, config, index, context);
}

export function _preCreateItem(item, updates) {
	repairCopiedItemEffectOrigins(item, updates, _safeFromUuidSync);
}

export function _preCreateChatMessage(message, data) {
	sanitizeChatMessageRolls(data, { hookDebugEnabled: _hookDebugEnabled });
	return true;
}

function _extractAllowEffectApplicationExpression(effect, data) {
	const scopedFlag =
		effect?.flags?.[Constants.MODULE_ID]?.allowEffectApplication ??
		effect?._source?.flags?.[Constants.MODULE_ID]?.allowEffectApplication ??
		data?.flags?.[Constants.MODULE_ID]?.allowEffectApplication;
	if (typeof scopedFlag === 'string' && scopedFlag.trim()) return scopedFlag.trim();
	const changeSets = [effect?.system?.changes, effect?._source?.system?.changes, data?.system?.changes];
	for (const changes of changeSets) {
		for (const change of changes ?? []) {
			const key = change?.key;
			if (key !== `flags.${Constants.MODULE_ID}.allowEffectApplication` && key !== 'flags.ac5e.allowEffectApplication') continue;
			if (typeof change.value !== 'string') continue;
			const value = change.value.trim();
			if (value) return value;
		}
	}
	return null;
}

function _formatAllowEffectApplicationBypassKeys(bindings) {
	if (!Array.isArray(bindings) || !bindings.length) return '';
	const labels = bindings
		.map((binding) => {
			const parts = [];
			const keyLabel = binding?.key === 'ShiftLeft' ? 'Left Shift' : binding?.key === 'ShiftRight' ? 'Right Shift' : binding?.key ?? '';
			for (const modifier of binding?.modifiers ?? []) {
				if (foundry.helpers.interaction.KeyboardManager.MODIFIER_CODES[modifier]?.includes(binding.key)) continue;
				parts.push(modifier === 'Control' ? 'Ctrl' : modifier);
			}
			if (keyLabel) parts.push(keyLabel);
			return parts.join('+').trim();
		})
		.filter(Boolean);
	return labels.join(' or ');
}

export function _preCreateActiveEffect(effect, updates, options, userId) {
	if (_activeModule('dae')) return true;
	try {
		const trace = _hookDebugEnabled('allowEffectApplicationTrace');
		const traceSkip = (reason, extra = {}) => {
			if (!trace) return;
			console.warn('AC5E allowEffectApplication.skip', {
				reason,
				effect: effect?.uuid ?? effect?.id ?? null,
				...extra,
			});
		};
		if (effect?.parent?.documentName === 'Item') {
			traceSkip('item-parent');
			return true;
		}
		if (updates?.disabled ?? effect?.disabled) {
			traceSkip('disabled-effect');
			return true;
		}
		const isEnchantment = updates?.type === 'enchantment';
		const isTransfer = updates?.transfer;
		if (isTransfer) {
			traceSkip('transfer-effect');
			return true;
		}
		if (isEnchantment) {
			traceSkip('enchantment-effect');
			return true;
		}
		const expression = _extractAllowEffectApplicationExpression(effect, updates);
		if (!expression) {
			traceSkip('no-expression', {
				changeCount: (effect?.system?.changes?.length ?? 0) + (effect?._source?.system?.changes?.length ?? 0) + (updates?.system?.changes?.length ?? 0),
			});
			return true;
		}
		const bindings = game.keybindings?.get?.(Constants.MODULE_ID, 'allowEffectApplicationBypassModifier');
		const downKeys = game.keyboard?.downKeys;
		const keybindingActive = Array.isArray(bindings) && downKeys?.has ? bindings.some((binding) =>
			downKeys.has(binding?.key) && Object.entries(foundry.helpers.interaction.KeyboardManager.MODIFIER_CODES).every(([modifier, codes]) =>
				codes.includes(binding.key) || game.keyboard.isModifierActive(modifier) === (binding.modifiers ?? []).includes(modifier)
			)
		) : false;
		if (game.user?.isGM && keybindingActive) {
			traceSkip('gm-keypress-bypass', {
				effect: effect?.uuid ?? effect?.id ?? null,
				keybindingActive,
			});
			return true;
		}
		const originContext = _resolveEffectOriginContext(effect, { relative: effect?.parent ?? effect?.target ?? null });
		const originActivity = originContext?.originActivity;
		const originItem = originContext?.originItem;
		if (!originItem) {
			traceSkip('missing-origin-item', {
				hasOriginItem: Boolean(originItem),
				hasOriginActivity: Boolean(originActivity),
				origin: effect?.origin ?? effect?._source?.origin ?? updates?.origin ?? null,
			});
			return true;
		}
		const rollingActor = originContext?.originActor ?? originItem?.actor ?? originActivity?.item?.actor ?? null;
		if (!(rollingActor instanceof CONFIG.Actor.documentClass)) {
			traceSkip('missing-rolling-actor', { originItem: originItem?.uuid ?? originItem?.id ?? null, originActivity: originActivity?.uuid ?? originActivity?.id ?? null });
			return true;
		}
		const targetActor = effect?.parent instanceof CONFIG.Actor.documentClass ? effect.parent : null;
		const targetsCount = game.user?.targets?.size ?? 0;
		const hasSingleTarget = targetsCount === 1;
		const subjectToken = rollingActor.token?.object ?? rollingActor.getActiveTokens?.()?.[0] ?? null;
		const opponentToken = targetActor?.token?.object ?? targetActor?.getActiveTokens?.()?.[0] ?? null;
		const rollContext = { targetActor, originActivity, messageId: effect?.system?.origin?.message ?? updates?.system?.origin?.message };
		const sandbox = _createEvaluationSandbox({
			subjectToken,
			opponentToken,
			sourceActor: rollingActor,
			targetActor,
			options: { activity: originActivity, item: originItem, hook: 'effectApplication',
				riderStatuses: _getActivityEffectsStatusRiders(originActivity), roll: getAllowEffectApplicationRoll(rollContext) },
		});
		if (!originActivity) sandbox.activity = null;
		sandbox.hasSingleTarget = hasSingleTarget;
		sandbox.singleTarget = hasSingleTarget;
		sandbox.targetsCount = targetsCount;
		hydrateAllowEffectApplicationRollResult(sandbox, rollContext);
		const result = _ac5eSafeEval({ expression, sandbox, mode: 'condition' });
		if (trace) {
			console.warn('AC5E allowEffectApplication', {
				expression,
				result,
				effect: effect?.uuid ?? effect?.id,
				rollingActor: rollingActor?.uuid ?? rollingActor?.id,
				opponentActor: targetActor?.uuid ?? targetActor?.id,
				hasSingleTarget,
				targetsCount,
			});
		}
		if (result === false || result === 0 || result === '0' || result === 'false') {
			if (ui?.notifications) {
				const effectName = effect?.name ?? updates?.name ?? game.i18n?.localize?.('DOCUMENT.ActiveEffect') ?? 'Effect';
				const bypassHint = _formatAllowEffectApplicationBypassKeys(bindings);
				const gmHint = bypassHint ? ` GM override: hold ${bypassHint} while clicking Apply Effect.` : '';
				ui.notifications.info(`AC5E: "${effectName}" was not applied because allowEffectApplication evaluated to false.${gmHint}`);
			}
			if (trace || settings.debug) {
				console.warn('AC5E allowEffectApplication.block', {
					reason: 'expression-evaluated-false',
					expression,
					result,
					effect: effect?.uuid ?? effect?.id ?? null,
					originItem: originItem?.uuid ?? originItem?.id ?? null,
					originActivity: originActivity?.uuid ?? originActivity?.id ?? null,
					rollingActor: rollingActor?.uuid ?? rollingActor?.id ?? null,
					opponentActor: targetActor?.uuid ?? targetActor?.id ?? null,
					hasSingleTarget,
					targetsCount,
				});
			}
			return false;
		}
		return true;
	} catch (err) {
		if (_hookDebugEnabled('allowEffectApplicationTrace') || settings.debug) {
			console.warn('AC5E allowEffectApplication evaluation failed; allowing effect application by default.', {
				effect: effect?.uuid ?? effect?.id,
				error: err,
			});
		}
		return true;
	}
}

function _getEffectChanges(effect) {
	return foundry.utils.getProperty(effect, 'system.changes') ?? foundry.utils.getProperty(effect, '_source.system.changes') ?? [];
}

function _isAc5eChangeKey(changeKey) {
	const normalized = `${changeKey ?? ''}`.trim().toLowerCase();
	return normalized.startsWith(`flags.${Constants.MODULE_NAME_SHORT}`) || normalized.startsWith(`flags.${Constants.MODULE_ID}.`);
}

export function _preUseActivity(activity, usageConfig, dialogConfig, messageConfig, hook) {
	return preUseActivity(activity, usageConfig, dialogConfig, messageConfig, hook, {
		settings,
		hookDebugEnabled: _hookDebugEnabled,
	});
}
export function _buildRollConfig(app, rollConfig, formData, index, hook) {
	return buildRollConfig(app, rollConfig, formData, index, hook, {
		buildDebug: ac5e.buildDebug,
		hookDebugEnabled: _hookDebugEnabled,
		calcAdvantageMode: _calcAdvantageMode,
	});
}

export function _postRollConfiguration(rolls, config, dialog, message, hook) {
	return postRollConfiguration(rolls, config, dialog, message, hook, {
		buildDebug: ac5e.buildDebug,
		hookDebugEnabled: _hookDebugEnabled,
		buildChatRollPayload,
		calcAdvantageMode: _calcAdvantageMode,
	});
}

export async function _postUseActivity(usageConfig, results, hook) {
	return postUseActivity(usageConfig, results, hook);
}

export function _preActivityConsumption(activity, usageConfig, messageConfig, hook) {
	return preActivityConsumption(activity, usageConfig, messageConfig, hook, {
		hookDebugEnabled: _hookDebugEnabled,
	});
}

// export function _postConsumptionHook(activity, config, dialog, message) {
// 	const ac5eConfig = config[Constants.MODULE_ID] || {};
// 	if (settings.debug) console.warn('AC5E._postConsumptionHook', { activity, config, dialog, message, ac5eConfig });
// 	if (activity.isSpell) foundry.utils.mergeObject(ac5eConfig, { options: { spellLevel: dialog?.data?.flags?.use?.spellLevel || activity.item.system.level } });
// 	_setAC5eProperties(ac5eConfig, config, dialog, message);
// }

export function _preRollSavingThrow(config, dialog, message, hook) {
	return preRollSavingThrow(config, dialog, message, hook, {
		Constants,
		hookDebugEnabled: _hookDebugEnabled,
		getHookMessageData,
		prepareHookTargetsAndDamage,
		getSubjectTokenForHook,
		getOpponentTokenForSave,
		logResolvedTargets,
		resolveTargets,
		collectRollDamageTypes: _collectRollDamageTypes,
		collectActivityDamageTypes: _collectActivityDamageTypes,
		getTokenFromActor: _getTokenFromActor,
		getDistance: _getDistance,
		getConfig: _getConfig,
		ac5eChecks: _ac5eChecks,
		captureFrozenD20Baseline: _captureFrozenD20Baseline,
		calcAdvantageMode: _calcAdvantageMode,
		applyExplicitModeOverride,
		setAC5eProperties: _setAC5eProperties,
		getMessageFlagScope: _getMessageFlagScope,
	});
}

export function _preRollAbilityCheck(config, dialog, message, hook, reEval) {
	return preRollAbilityCheck(config, dialog, message, hook, reEval, {
		Constants,
		hookDebugEnabled: _hookDebugEnabled,
		getHookMessageData,
		prepareHookTargetsAndDamage,
		getSubjectTokenForHook,
		getOpponentTokenForSave,
		logResolvedTargets,
		resolveTargets,
		collectRollDamageTypes: _collectRollDamageTypes,
		collectActivityDamageTypes: _collectActivityDamageTypes,
		getTokenFromActor: _getTokenFromActor,
		getDistance: _getDistance,
		getConfig: _getConfig,
		ac5eChecks: _ac5eChecks,
		captureFrozenD20Baseline: _captureFrozenD20Baseline,
		calcAdvantageMode: _calcAdvantageMode,
		applyExplicitModeOverride,
		setAC5eProperties: _setAC5eProperties,
		getMessageFlagScope: _getMessageFlagScope,
	});
}

export function _preRollAttack(config, dialog, message, hook, reEval) {
	return preRollAttack(config, dialog, message, hook, reEval, {
		Constants,
		settings,
		hookDebugEnabled: _hookDebugEnabled,
		getHookMessageData,
		prepareHookTargetsAndDamage,
		getSubjectTokenForHook,
		getSingleTargetToken,
		logResolvedTargets,
		getTokenFromActor: _getTokenFromActor,
		resolveTargets,
		collectRollDamageTypes: _collectRollDamageTypes,
		collectActivityDamageTypes: _collectActivityDamageTypes,
		getConfig: _getConfig,
		ac5eChecks: _ac5eChecks,
		captureFrozenD20Baseline: _captureFrozenD20Baseline,
		calcAdvantageMode: _calcAdvantageMode,
		applyExplicitModeOverride,
		setAC5eProperties: _setAC5eProperties,
		syncTargetsToConfigAndMessage,
		getMessageFlagScope: _getMessageFlagScope,
	});
}

export function _preRollDamage(config, dialog, message, hook, reEval) {
	return preRollDamage(config, dialog, message, hook, reEval, {
		Constants,
		settings,
		hookDebugEnabled: _hookDebugEnabled,
		getHookMessageData,
		prepareHookTargetsAndDamage,
		getSubjectTokenForHook,
		getSingleTargetToken,
		logResolvedTargets,
		resolveTargets,
		collectRollDamageTypes: _collectRollDamageTypes,
		collectActivityDamageTypes: _collectActivityDamageTypes,
		getTokenFromActor: _getTokenFromActor,
		getDistance: _getDistance,
		hasValidTargets: _hasValidTargets,
		getAssociatedRollTargets,
		hydrateDamageSaveRollResult,
		activeModule: _activeModule,
		getConfig: _getConfig,
		ac5eChecks: _ac5eChecks,
		calcAdvantageMode: _calcAdvantageMode,
		applyExplicitModeOverride,
		applyOptinCriticalToDamageConfig,
		applyDamageFormulaStateToConfig,
		captureFrozenDamageBaseline: _captureFrozenDamageBaseline,
		setAC5eProperties: _setAC5eProperties,
		syncTargetsToConfigAndMessage,
		getMessageFlagScope: _getMessageFlagScope,
	});
}

export function _renderHijack(hook, render, elem, ...extraArgs) {
	const sourceHookId = extraArgs.at(-1);
	const sourceExtraArgs = sourceHookId ? extraArgs.slice(0, -1) : extraArgs;
	const [rawRsrType, rawRsrSection] = sourceExtraArgs;
	const isRsrHook = sourceHookId === 'rsreforged.renderChatMessageContent' || sourceHookId === 'rsreforged.renderRoll';
	const rsrType = isRsrHook && typeof rawRsrType === 'string' ? rawRsrType : undefined;
	const rsrSection = isRsrHook ? rawRsrSection : undefined;
	const getConfigAC5E =
		hook === 'chat' ?
			(render.rolls?.[0]?.options?.[Constants.MODULE_ID] ?? render.flags?.[Constants.MODULE_ID])
		:	getDialogAc5eConfig(render, undefined);
	if (_hookDebugEnabled('renderHijackHook')) console.warn('AC5E._renderHijack:', { hook, render, elem });
	if (!getConfigAC5E && hook !== 'chat') return;
	if (hook === 'hitDieDialog') {
		if (getConfigAC5E?.hookType !== 'hitDie') return;
		return renderHitDieOptins(render, elem, getConfigAC5E, {
			preRollHitDie: (config, dialog, message) => preRollHitDie(config, dialog, message, {
				getTokenFromActor: _getTokenFromActor,
				getConfig: _getConfig,
				ac5eChecks: _ac5eChecks,
				setAC5eProperties: _setAC5eProperties,
			}),
		});
	}
	if (hook === 'd20Dialog' || hook === 'damageDialog') {
		return renderRollConfigDialogHijack(hook, render, elem, getConfigAC5E, {
			Constants,
			settings,
			hookDebugEnabled: _hookDebugEnabled,
			getTooltip: _getTooltip,
			setMessageFlagScope: _setMessageFlagScope,
			enforceDefaultButtonFocus,
			setExplicitModeOverride,
			renderOptionalBonusesFieldset,
			renderOptionalBonusesRoll,
			readOptinSelections,
			setOptinSelections,
			handleD20OptinSelectionsChanged,
			handleDamageOptinSelectionsChanged,
			restoreD20ConfigFromFrozenBaseline: _restoreD20ConfigFromFrozenBaseline,
			restoreDamageConfigFromFrozenBaseline: _restoreDamageConfigFromFrozenBaseline,
			calcAdvantageMode: _calcAdvantageMode,
			applyExplicitModeOverride,
			getExistingRoll,
			getExistingRollOptions,
			preRollAttack: _preRollAttack,
			preRollSavingThrow: _preRollSavingThrow,
			preRollAbilityCheck: _preRollAbilityCheck,
			preRollDamage: _preRollDamage,
			rerenderHijack: _renderHijack,
		});
	}
	if (hook === 'chat') {
		return renderChatMessageHijack(render, elem, getConfigAC5E, {
			Constants,
			settings,
			hookDebugEnabled: _hookDebugEnabled,
			activeModule: _activeModule,
			getD20TooltipOwnership: _getD20TooltipOwnership,
			rsrType,
			rsrSection,
		});
	}
	if (hook === 'usageDialog') {
		return renderActivityUsageDialogHijack(render, elem, {
			Constants,
			settings,
		});
	}
	return true;
}

export function _renderSettings(app, html, data) {
	return renderSettings(app, html, data);
}

export function _preConfigureInitiative(subject, rollConfig, hook) {
	return preConfigureInitiative(subject, rollConfig, hook, {
		Constants,
		ac5eChecks: _ac5eChecks,
		hookDebugEnabled: _hookDebugEnabled,
	});
}


