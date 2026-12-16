import Constants from './ac5e-constants.mjs';
import { scopeUser } from './ac5e-main.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class AC5ELinksMenu extends HandlebarsApplicationMixin(ApplicationV2) {
	static LINKS = [
		{ label: 'Wiki', icon: 'fa-solid fa-book', url: 'https://github.com/thatlonelybugbear/automated-conditions-5e/wiki' },
		{ label: 'README', icon: 'fa-brands fa-github', url: 'https://github.com/thatlonelybugbear/automated-conditions-5e/blob/main/README.md' },
		{ label: 'Issues', icon: 'fa-solid fa-circle-exclamation', url: 'https://github.com/thatlonelybugbear/automated-conditions-5e/issues' },
		{ label: 'Discord', icon: 'fa-brands fa-discord', url: 'https://discord.gg/twsvWuJJEN' },
		{ label: 'Ko-Fi', icon: 'fa-solid fa-mug-hot', url: 'https://ko-fi.com/thatlonelybugbear' },
		{ label: 'Patreon', icon: 'fa-brands fa-patreon', url: 'https://www.patreon.com/thatlonelybugbear' },
	];

	static DEFAULT_OPTIONS = {
		id: 'ac5e-links-menu',
		classes: ['ac5e-links-menu'],
		window: {
			title: 'AC5E.LinksMenu.Title',
			icon: 'fa-solid fa-link',
			resizable: false,
		},
		actions: {
			openLink: AC5ELinksMenu.#onOpenLink,
		},
		position: {
			width: 420,
			height: 'auto',
		},
	};

	static PARTS = {
		body: {
			template: 'modules/automated-conditions-5e/templates/apps/ac5e-links-menu.hbs',
		},
	};

	async _prepareContext(options) {
		const context = await super._prepareContext(options);
		context.primaryLinks = this.constructor.LINKS.slice(0, 3);
		context.secondaryLinks = this.constructor.LINKS.slice(3, 4);
		context.tertiaryLinks = this.constructor.LINKS.slice(4);

		return context;
	}

	static #onOpenLink(_event, target) {
		const url = target?.dataset?.url;
		if (!url) return;
		globalThis.open(url, '_blank', 'noopener,noreferrer');
	}
}

export default class Settings {
	// KEYS FOR WORLD CONFIG SETTINGS
	static SHOW_TOOLTIPS = 'showTooltips';
	static SHOW_MODULE_NAME_IN_TOOLTIPS = 'showNameTooltips';
	static SHOW_CHAT_TOOLTIPS = 'showChatTooltips';
	static AUTOMATE_EXPANDED_CONDITIONS = 'expandedConditions';
	static ADDITIONAL_AUTOMATIONS = 'additionalAutomations';
	static AUTOMATE_VISIBILITY_CHECKS = 'visibilityChecks';
	static AUTOMATE_WAVES_COVER = 'wavesCover';
	static AUTOMATE_ARMOR_PROF_SPELL_USE = 'autoArmorSpellUse';
	static AUTOMATE_RANGE_CHECKS = 'autoRangeChecks';
	static KEEP_FAST_FORWARD = 'keepFastForward';
	static AUTOMATE_EXHAUSTION = 'autoExhaustion';
	static AUTOMATE_ENCUMBRANCE = 'autoEncumbrance';
	static TARGETING = 'targeting';
	static TOKENLESSACTOR_WARN = 'tokenlessActorWarning';
	static DEBUG = 'debugging';
	static MIGRATION = 'lastMigratedPoint';
	static ColorPicker_Enabled = 'buttonColorEnabled';
	static ColorPicker_Background = 'buttonColorBackground';
	static ColorPicker_Border = 'buttonColorBorder';
	static ColorPicker_Text = 'buttonColorText';
	static AUTOMATE_ENVIRONMENTAL_HAZARDS = 'autoHazards';
	static AUTOMATE_HEAVY = 'automateHeavy';
	static AUTOMATE_STATUSES = 'automateStatuses';
	static REMOVE_NON5E_STATUSES = 'displayOnly5eStatuses';
	static CONTEXT_KEYWORDS_REGISTRY = 'contextKeywordsRegistry';
	static USAGE_RULES_REGISTRY = 'usageRulesRegistry';
	static STATUS_EFFECT_OVERRIDES_REGISTRY = 'statusEffectOverridesRegistry';
	static CONTEXT_KEYWORDS_ALLOW_PLAYER_PERSIST = 'contextKeywordsAllowPlayerPersist';
	static DEV_MODE_ENABLED = 'devModeEnabled';
	static ADVANTAGE_BEHAVIOR_OVERRIDE = 'advantageBehaviorOverride';
	static ADVANTAGE_BEHAVIOR_ADV_FORMULA = 'advantageBehaviorAdvantageFormula';
	static ADVANTAGE_BEHAVIOR_DIS_FORMULA = 'advantageBehaviorDisadvantageFormula';
	static DISABLE_AC5E_UI = 'disableAc5eUi';
	static LINKS_MENU = 'linksMenu';
	static FLAG_SELECTION = 'flagSelection';

	registerSettings() {
		this._registerWorldSettings();
	}

	_registerWorldSettings() {
		game.settings.register(Constants.MODULE_ID, Settings.FLAG_SELECTION, {
			name: 'AC5E.FlagPicker.SettingName',
			hint: 'AC5E.FlagPicker.SettingHint',
			scope: 'world', config: true, type: String, default: 'picker', requiresReload: true,
			choices: { legacy: 'AC5E.FlagPicker.Legacy', picker: 'AC5E.FlagPicker.Title' },
		});
		game.settings.registerMenu(Constants.MODULE_ID, Settings.LINKS_MENU, {
			name: 'AC5E.LinksMenu.Name',
			label: 'AC5E.LinksMenu.Label',
			hint: 'AC5E.LinksMenu.Hint',
			icon: 'fa-solid fa-link',
			type: AC5ELinksMenu,
			restricted: false,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_STATUSES, {
			name: 'AC5E.AutomateStatuses.Name',
			hint: 'AC5E.AutomateStatuses.Hint',
			scope: 'world',
			config: true,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.SHOW_TOOLTIPS, {
			name: 'AC5E.ShowTooltipsName',
			hint: 'AC5E.ShowTooltipsHint',
			scope: scopeUser,
			config: true,
			default: 'both',
			type: String,
			choices: {
				both: 'AC5E.ShowToolTipsChoicesBoth',
				dialog: 'AC5E.ShowToolTipsChoicesDialog',
				chat: 'AC5E.ShowToolTipsChoicesChat',
				none: 'AC5E.ShowToolTipsChoicesNone',
			},
		});
		game.settings.register(Constants.MODULE_ID, Settings.SHOW_MODULE_NAME_IN_TOOLTIPS, {
			name: 'AC5E.ShowModuleNameInTooltipsName',
			scope: scopeUser,
			config: true,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.SHOW_CHAT_TOOLTIPS, {
			name: 'AC5E.ShowTooltipChatVisibility.Name',
			hint: 'AC5E.ShowTooltipChatVisibility.Hint',
			scope: 'world',
			config: true,
			default: 'all',
			type: String,
			choices: {
				all: 'AC5E.ShowTooltipChatVisibility.All',
				players: 'AC5E.ShowTooltipChatVisibility.Players',
				owned: 'AC5E.ShowTooltipChatVisibility.Owned',
				none: 'AC5E.ShowTooltipChatVisibility.None',
			},
		});
		game.settings.register(Constants.MODULE_ID, Settings.ColorPicker_Enabled, {
			name: 'AC5E.ButtonColorPicker.Enabled.Name',
			hint: 'AC5E.ButtonColorPicker.Enabled.Hint',
			scope: scopeUser,
			config: true,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ColorPicker_Background, {
			name: 'AC5E.ButtonColorPicker.Background.Name',
			hint: 'AC5E.ButtonColorPicker.Background.Hint',
			scope: scopeUser,
			config: true,
			default: '#288bcc',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ColorPicker_Border, {
			name: 'AC5E.ButtonColorPicker.Border.Name',
			hint: 'AC5E.ButtonColorPicker.Border.Hint',
			scope: scopeUser,
			config: true,
			default: 'white',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ColorPicker_Text, {
			name: 'AC5E.ButtonColorPicker.Text.Name',
			hint: 'AC5E.ButtonColorPicker.Text.Hint',
			scope: scopeUser,
			config: true,
			default: 'white',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_EXPANDED_CONDITIONS, {
			name: 'AC5E.ExpandedConditionsName',
			hint: 'AC5E.ExpandedConditionsHint',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_HEAVY, {
			name: 'Heavy property',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ADDITIONAL_AUTOMATIONS, {
			name: 'AC5E.AdditionalAutomations.Name',
			hint: 'AC5E.AdditionalAutomations.Hint',
			type: new foundry.data.fields.SetField(
				new foundry.data.fields.StringField({
					choices: () => ({
						dodging: { label: 'EFFECT.DND5E.StatusDodging' },
						hiding: { label: 'EFFECT.DND5E.StatusHiding' },
						raging: { label: 'AC5E.Raging' },
						underwaterCombat: { label: 'AC5E.Statuses.UnderwaterCombat' },
						heavy: { label: 'DND5E.ITEM.Property.Heavy' },
					}),
				}),
			),
			scope: 'world',
			config: true,
			default: [],
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_VISIBILITY_CHECKS, {
			name: 'AC5E.VisibilityChecksSetting.Name',
			hint: 'AC5E.VisibilityChecksSetting.Hint',
			scope: 'world',
			config: true,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_WAVES_COVER, {
			name: 'AC5E.WavesCover.SettingName',
			hint: 'AC5E.WavesCover.SettingHint',
			scope: 'world',
			config: true,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_ENVIRONMENTAL_HAZARDS, {
			name: 'AC5E.EnvironmentalHazards.SettingsName',
			hint: 'AC5E.EnvironmentalHazards.SettingsHint',
			scope: 'world',
			config: true,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_ARMOR_PROF_SPELL_USE, {
			name: 'AC5E.ActivityUse.Name',
			hint: 'AC5E.ActivityUse.Hint',
			scope: 'world',
			config: true,
			default: 'off',
			type: String,
			choices: {
				off: 'AC5E.ActivityUse.Choices.Off',
				enforce: 'AC5E.ActivityUse.Choices.Enforce',
				warn: 'AC5E.ActivityUse.Choices.Warn',
			},
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_RANGE_CHECKS, {
			name: 'AC5E.AutoRangeChecks.Name',
			hint: 'AC5E.AutoRangeChecks.Hint',
			type: new foundry.data.fields.SetField(
				new foundry.data.fields.StringField({
					choices: () => ({
						meleeDiagonals: { label: 'AC5E.AutoRangeChecks.MeleeDiagonals' },
						meleeOoR: { label: 'AC5E.AutoRangeChecks.MeleeOutOfRange' },
						rangedLongDisadvantage: { label: 'AC5E.AutoRangeChecks.RangedLongDisadvantage' },
						rangedOoR: { label: 'AC5E.AutoRangeChecks.RangedOutOfRange' },
						rangedNearbyFoes: { label: 'AC5E.AutoRangeChecks.RangedNearbyFoes' },
					}),
				}),
			),
			scope: 'world',
			config: true,
			default: [],
		});
		game.settings.register(Constants.MODULE_ID, Settings.KEEP_FAST_FORWARD, {
			name: 'AC5E.KeepFastForward.Name',
			hint: 'AC5E.KeepFastForward.Hint',
			type: new foundry.data.fields.SetField(
				new foundry.data.fields.StringField({
					choices: () => ({
						cover: { label: 'AC5E.KeepFastForward.Cover' },
						visibility: { label: 'AC5E.KeepFastForward.Visibility' },
						dodge: { label: 'AC5E.KeepFastForward.Dodge' },
						outOfRange: { label: 'AC5E.OutOfRange' },
					}),
				}),
			),
			scope: 'world',
			config: true,
			default: [],
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_EXHAUSTION, {
			name: 'AC5E.AutoExhaustionName',
			hint: 'AC5E.AutoExhaustionHint',
			scope: 'world',
			config: !this.dnd5eModernRules,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.AUTOMATE_ENCUMBRANCE, {
			name: 'AC5E.AutoEncumbranceName',
			hint: 'AC5E.AutoEncumbranceHint',
			scope: 'world',
			config: true,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.TARGETING, {
			name: 'AC5E.Targeting.Name',
			hint: 'AC5E.Targeting.Hint',
			scope: 'world',
			config: true,
			default: 'source',
			type: String,
			choices: {
				source: 'AC5E.Targeting.Choices.Source',
				force: 'AC5E.Targeting.Choices.Enforce',
				warn: 'AC5E.Targeting.Choices.Warn',
			},
		});
		game.settings.register(Constants.MODULE_ID, Settings.TOKENLESSACTOR_WARN, {
			name: 'AC5E.TokenlessActorWarning.Name',
			hint: 'AC5E.TokenlessActorWarning.Hint',
			scope: 'world',
			config: true,
			default: true,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_OVERRIDE, {
			name: 'AC5E.advantageBehaviorOverride.Name',
			hint: 'AC5E.advantageBehaviorOverride.Hint',
			scope: 'world',
			config: true,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_ADV_FORMULA, {
			name: 'AC5E.advantageBehaviorAdvantageFormula.Name',
			hint: 'AC5E.advantageBehaviorAdvantageFormula.Hint',
			scope: 'world',
			config: true,
			default: '',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_DIS_FORMULA, {
			name: 'AC5E.advantageBehaviorDisadvantageFormula.Name',
			hint: 'AC5E.advantageBehaviorDisadvantageFormula.Hint',
			scope: 'world',
			config: true,
			default: '',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.DEBUG, {
			name: 'DEBUG',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.MIGRATION, {
			name: 'Migration',
			scope: 'world',
			config: false,
			default: '',
			type: String,
		});
		game.settings.register(Constants.MODULE_ID, Settings.REMOVE_NON5E_STATUSES, {
			name: 'Remove non 5e statuses',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.CONTEXT_KEYWORDS_REGISTRY, {
			name: 'Context keywords registry',
			scope: 'world',
			config: false,
			default: {},
			type: Object,
		});
		game.settings.register(Constants.MODULE_ID, Settings.USAGE_RULES_REGISTRY, {
			name: 'Usage rules registry',
			scope: 'world',
			config: false,
			default: {},
			type: Object,
		});
		game.settings.register(Constants.MODULE_ID, Settings.STATUS_EFFECT_OVERRIDES_REGISTRY, {
			name: 'Status effect overrides registry',
			scope: 'world',
			config: false,
			default: {},
			type: Object,
		});
		game.settings.register(Constants.MODULE_ID, Settings.CONTEXT_KEYWORDS_ALLOW_PLAYER_PERSIST, {
			name: 'Allow player context keyword persistence',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.DEV_MODE_ENABLED, {
			name: 'Development mode enabled',
			scope: 'world',
			config: false,
			default: false,
			type: Boolean,
		});
		game.settings.register(Constants.MODULE_ID, Settings.DISABLE_AC5E_UI, {
			name: 'AC5E.Ui.Name',
			hint: 'AC5E.Ui.Hint',
			scope: 'world',
			config: true,
			default: false,
			type: Boolean,
		});
	}
	get automateStatuses() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_STATUSES);
	}
	get dnd5eModernRules() {
		return game.settings.get('dnd5e', 'rulesVersion') === 'modern';
	}
	get dnd5eEncumbranceRules() {
		return game.settings.get('dnd5e', 'encumbrance');
	}
	get devModeEnabled() {
		return Boolean(game.settings.get(Constants.MODULE_ID, Settings.DEV_MODE_ENABLED));
	}
	get showTooltips() {
		return game.settings.get(Constants.MODULE_ID, Settings.SHOW_TOOLTIPS);
	}
	get showNameTooltips() {
		return game.settings.get(Constants.MODULE_ID, Settings.SHOW_MODULE_NAME_IN_TOOLTIPS);
	}
	get showChatTooltips() {
		if (['both', 'chat'].includes(this.showTooltips)) return game.settings.get(Constants.MODULE_ID, Settings.SHOW_CHAT_TOOLTIPS);
		else return 'none';
	}
	get expandedConditions() {
		return ['dodging', 'hiding', 'raging', 'underwaterCombat'].some((condition) => this.additionalAutomations.has(condition));
	}
	get additionalAutomations() {
		return game.settings.get(Constants.MODULE_ID, Settings.ADDITIONAL_AUTOMATIONS);
	}
	get visibilityChecks() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_VISIBILITY_CHECKS);
	}
	get wavesCover() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_WAVES_COVER);
	}
	get autoHazards() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_ENVIRONMENTAL_HAZARDS);
	}
	get autoArmorSpellUse() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_ARMOR_PROF_SPELL_USE);
	}
	get autoRangeChecks() {
		return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_RANGE_CHECKS);
	}
	get keepFastForward() {
		return game.settings.get(Constants.MODULE_ID, Settings.KEEP_FAST_FORWARD);
	}
	get autoExhaustion() {
		if (!this.dnd5eModernRules) return game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_EXHAUSTION);
		else return false;
	}
	get autoEncumbrance() {
		return game.settings.get('dnd5e', 'encumbrance') == 'variant' && game.settings.get(Constants.MODULE_ID, Settings.AUTOMATE_ENCUMBRANCE);
	}
	get needsTarget() {
		return game.settings.get(Constants.MODULE_ID, Settings.TARGETING);
	}
	get tokenlessActorWarn() {
		return game.settings.get(Constants.MODULE_ID, Settings.TOKENLESSACTOR_WARN);
	}
	get advantageBehavior() {
		const enabled = Boolean(game.settings.get(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_OVERRIDE));
		return {
			mode: enabled ? 'custom' : 'native',
			advantageFormula: enabled ? (game.settings.get(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_ADV_FORMULA) ?? '') : '',
			disadvantageFormula: enabled ? (game.settings.get(Constants.MODULE_ID, Settings.ADVANTAGE_BEHAVIOR_DIS_FORMULA) ?? '') : '',
		};
	}
	get enableAc5eUi() {
		return !Boolean(game.settings.get(Constants.MODULE_ID, Settings.DISABLE_AC5E_UI));
	}
	get buttonColorEnabled() {
		return game.settings.get(Constants.MODULE_ID, Settings.ColorPicker_Enabled);
	}
	get buttonColorBackground() {
		return game.settings.get(Constants.MODULE_ID, Settings.ColorPicker_Background);
	}
	get buttonColorBorder() {
		return game.settings.get(Constants.MODULE_ID, Settings.ColorPicker_Border);
	}
	get buttonColorText() {
		return game.settings.get(Constants.MODULE_ID, Settings.ColorPicker_Text);
	}
	get debug() {
		return game.settings.get(Constants.MODULE_ID, Settings.DEBUG);
	}
	get migrated() {
		return game.settings.get(Constants.MODULE_ID, Settings.MIGRATION);
	}
	get automateHeavy() {
		return this.additionalAutomations.has('heavy');
	}
	get displayOnly5eStatuses() {
		return game.settings.get(Constants.MODULE_ID, Settings.REMOVE_NON5E_STATUSES);
	}
	get contextKeywordsRegistry() {
		return game.settings.get(Constants.MODULE_ID, Settings.CONTEXT_KEYWORDS_REGISTRY);
	}
	get contextKeywordsAllowPlayerPersist() {
		return game.settings.get(Constants.MODULE_ID, Settings.CONTEXT_KEYWORDS_ALLOW_PLAYER_PERSIST);
	}
	get usageRulesRegistry() {
		return game.settings.get(Constants.MODULE_ID, Settings.USAGE_RULES_REGISTRY);
	}
}
