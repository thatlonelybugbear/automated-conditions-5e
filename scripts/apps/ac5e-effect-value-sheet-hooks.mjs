import { AC5EEffectValueEditor } from './ac5e-effect-value-editor.mjs';
import { buildEffectKeyAutocompleteEntries, configureAc5eAutocompleteMenu, getAutocompletePrefix, isAc5eAutocompleteDebugEnabled, isAc5eChangeKey, normalizeEffectKeyAutocompletePrefix, shouldTriggerAc5eKeyAutocomplete } from './ac5e-effect-value-autocomplete.mjs';
import { registerAc5eActiveEffectChangeType } from '../ac5e-active-effect-change-type.mjs';
import Constants from '../ac5e-constants.mjs';
import Settings from '../ac5e-settings.mjs';

const CORE_CHANGE_TYPES = new Set(['custom', 'multiply', 'add', 'subtract', 'downgrade', 'upgrade', 'override']);

function logEffectKeyAutocomplete(stage, data = {}) {
	if (!isAc5eAutocompleteDebugEnabled('effectKeys')) return;
	console.warn(JSON.stringify({ trace: 'AC5E effect key autocomplete', stage, ...data }));
}

export function registerEffectValueEditorHooks() {
	registerDnd5eEffectChangeConfigHook();
	registerDnd5eActiveEffectSheetHook();
	const hooks = [
		Hooks.on('renderActiveEffectConfig', enhanceActiveEffectConfig),
		Hooks.on('renderEffectChangeConfig', enhanceActiveEffectConfig),
		Hooks.on('dnd5e.getUnknownAttributeLabel', labelAc5eAttribute),
	];
	return hooks.join(', ');
}

function labelAc5eAttribute(attribute, options) {
	if (!isAc5eChangeKey(attribute)) return;
	const path = String(attribute).replace(/^flags\.(?:ac5e|automated-conditions-5e)\./i, '');
	options.label = path
		.split('.')
		.filter(Boolean)
		.map((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (character) => character.toUpperCase()))
		.join(' ');
}

function registerDnd5eActiveEffectSheetHook() {
	const ActiveEffectSheet5e = globalThis.dnd5e?.applications?.activeEffect?.ActiveEffectSheet5e;
	const original = ActiveEffectSheet5e?.prototype?._onRender;
	if (!original || original.ac5eEffectValueEditorHook) return;
	async function onRender(context, options) {
		await original.call(this, context, options);
		initializeDnd5eEffectValueEditors(this, this.element);
		for (const label of this.element?.querySelectorAll('.change .effect-type .condensed') ?? []) {
			if (label.textContent.trim() === 'Automated Conditions 5e') label.textContent = 'AC5E';
		}
	}
	onRender.ac5eEffectValueEditorHook = true;
	ActiveEffectSheet5e.prototype._onRender = onRender;
}

function initializeDnd5eEffectValueEditors(app, element) {
	for (const row of element?.querySelectorAll('.change[data-change-id]') ?? []) {
		const change = app.document?.system?.changes?.find((entry) => entry?._id === row.dataset.changeId);
		if (change?.type !== Constants.ACTIVE_EFFECT_CHANGE_TYPE) continue;
		const icon = row.querySelector('.effect-value .fa-database');
		if (!icon || icon.dataset.ac5eEditorReady) continue;
		icon.dataset.ac5eEditorReady = 'true';
		icon.classList.add('ac5e-effect-value-editor-icon');
		icon.addEventListener('click', () => {
			const currentChange = app.document?.system?.changes?.find((entry) => entry?._id === row.dataset.changeId);
			if (!currentChange) return;
			AC5EEffectValueEditor.open({
				activeEffectSheet: app,
				effect: app.document,
				changeIndex: Number(row.dataset.index),
				changeId: currentChange._id,
				keyInput: createVirtualInput(currentChange.key),
				valueInput: createVirtualInput(currentChange.value),
			});
		});
	}
}

function createVirtualInput(value) {
	return { ac5eVirtual: true, value, dispatchEvent: () => {} };
}

function registerDnd5eEffectChangeConfigHook() {
	const EffectChangeConfig = globalThis.dnd5e?.applications?.activeEffect?.EffectChangeConfig;
	const original = EffectChangeConfig?.prototype?._onRender;
	if (!original || original.ac5eEffectValueEditorHook) return;
	async function onRender(context, options) {
		await original.call(this, context, options);
		enhanceActiveEffectConfig(this, this.element);
	}
	onRender.ac5eEffectValueEditorHook = true;
	EffectChangeConfig.prototype._onRender = onRender;
}

function enhanceActiveEffectConfig(app, element) {
	const root = normalizeElement(element);
	if (!root) return;
	registerAc5eActiveEffectChangeType();
	abbreviateAc5eChangeTypeOption(root);
	if (!foundry.utils.isNewerVersion(game.system.version, 6)) {
		ensureAc5eChangeTypeOptions(root);
		moveAc5eChangeTypeOptionsAfterCore(root);
	}
	restoreAc5eChangeTypeSelections(root);
	toggleDnd5eChangeConditions(root);
	if (game.settings.get(Constants.MODULE_ID, Settings.FLAG_SELECTION) === 'legacy' && !isDaeActiveEffectSheet(app, root)) initializeKeyAutocomplete(app, root);
	initializeEditorButtonSync(app, root);
	if (!new Settings().enableAc5eUi) return;

	refreshEditorButtons(app, root);
}

function abbreviateAc5eChangeTypeOption(root) {
	for (const option of root.querySelectorAll(`option[value="${Constants.ACTIVE_EFFECT_CHANGE_TYPE}"]`)) option.textContent = 'AC5E';
}

function ensureAc5eChangeTypeOptions(root) {
	for (const select of root.querySelectorAll('select[name$=".type"]')) {
		if (select.querySelector(`option[value="${Constants.ACTIVE_EFFECT_CHANGE_TYPE}"]`)) continue;
		const option = document.createElement('option');
		option.value = Constants.ACTIVE_EFFECT_CHANGE_TYPE;
		option.textContent = 'AC5E';
		select.append(option);
	}
}

function moveAc5eChangeTypeOptionsAfterCore(root) {
	for (const select of root.querySelectorAll('select[name$=".type"]')) {
		const option = select.querySelector(`option[value="${Constants.ACTIVE_EFFECT_CHANGE_TYPE}"]`);
		const coreOptions = [...select.options].filter((entry) => CORE_CHANGE_TYPES.has(entry.value));
		const lastCoreOption = coreOptions[coreOptions.length - 1];
		if (option && lastCoreOption) lastCoreOption.after(option);
	}
}

function initializeKeyAutocomplete(app, root) {
	const Autocomplete = foundry.applications?.ux?.Autocomplete?.implementation ?? foundry.applications?.ux?.Autocomplete;
	if (!Autocomplete) return;

	for (const keyInput of root.querySelectorAll('input[name="key"], textarea[name="key"], input[name$=".key"], textarea[name$=".key"]')) {
		if (keyInput.dataset.ac5eKeyAutocompleteReady) continue;
		keyInput.dataset.ac5eKeyAutocompleteReady = 'true';
		const row = keyInput.closest('li, .form-group, tr, fieldset') ?? keyInput.parentElement;
		logEffectKeyAutocomplete('bind', {
			app: app?.constructor?.name,
			name: keyInput.name,
			type: findTypeInput(row, keyInput)?.value,
			value: keyInput.value ?? '',
			raveBound: !!keyInput.dataset.rave5eKeyAutocompleteReady,
			bm5eBound: !!keyInput.dataset.bm5eKeyAutocompleteReady,
		});
		const autocomplete = new Autocomplete({
			onSelect: (identifier, _label, { prefix } = {}) => {
				void prefix;
				keyInput.blur();
				keyInput.value = identifier;
				keyInput.dispatchEvent(new Event('input', { bubbles: true }));
				keyInput.dispatchEvent(new Event('change', { bubbles: true }));
				refreshEditorButtons(app, root);
			},
		});
		const dismissAutocomplete = () => {
			if (ui.autocomplete === autocomplete) autocomplete.dismiss();
		};
		const activateAutocomplete = () => {
			const ac5eRow = isAc5eChangeRow(row, keyInput);
			const valueTrigger = shouldTriggerAc5eKeyAutocomplete(keyInput.value);
			if (!ac5eRow && (game.modules.get('dae')?.active || !valueTrigger)) {
				logEffectKeyAutocomplete('dismiss', { reason: 'trigger', type: findTypeInput(row, keyInput)?.value, value: keyInput.value ?? '' });
				dismissAutocomplete();
				return;
			}
			const prefix = getAutocompletePrefix(keyInput);
			const normalizedPrefix = normalizeEffectKeyAutocompletePrefix(prefix).toLowerCase();
			const entries = buildEffectKeyAutocompleteEntries(keyInput.value);
			const filteredEntries = prefix
				? entries.filter((entry) => entry.identifier.toLowerCase().includes(normalizedPrefix)).slice(0, 40)
				: entries.slice(0, 40);
			if (!filteredEntries.length) {
				logEffectKeyAutocomplete('dismiss', { reason: 'entries', prefix, totalEntries: entries.length, value: keyInput.value ?? '' });
				dismissAutocomplete();
				return;
			}
			logEffectKeyAutocomplete('activate', { ac5eRow, valueTrigger, prefix, value: keyInput.value ?? '', totalEntries: entries.length, candidates: filteredEntries.length });
			autocomplete.activate(keyInput, filteredEntries, { prefix });
			configureAc5eAutocompleteMenu(autocomplete);
			setTimeout(() => logEffectKeyAutocomplete('settled', {
				focused: keyInput.ownerDocument.activeElement === keyInput,
				owned: ui.autocomplete === autocomplete,
				menuConnected: !!autocomplete.element?.isConnected,
				menuItems: autocomplete.element?.querySelectorAll?.('li')?.length ?? 0,
			}), 0);
		};
		const scheduleAutocomplete = (event) => {
			logEffectKeyAutocomplete('event', { event: event?.type, focused: keyInput.ownerDocument.activeElement === keyInput, value: keyInput.value ?? '' });
			window.setTimeout(() => {
				if (keyInput.isConnected && keyInput.ownerDocument.activeElement === keyInput) activateAutocomplete();
			}, 0);
		};
		keyInput.addEventListener('focus', scheduleAutocomplete);
		keyInput.addEventListener('input', scheduleAutocomplete);
		keyInput.addEventListener('blur', () => window.setTimeout(dismissAutocomplete, 100));
		app.addEventListener?.('close', dismissAutocomplete, { once: true });
	}
}

function initializeEditorButtonSync(app, root) {
	for (const input of root.querySelectorAll('input[name="key"], textarea[name="key"], select[name="type"], input[name$=".key"], textarea[name$=".key"], select[name$=".type"]')) {
		if (input.dataset.ac5eEditorButtonSyncReady) continue;
		input.dataset.ac5eEditorButtonSyncReady = 'true';
		const refresh = () => {
			refreshEditorButtons(app, root);
			toggleDnd5eChangeConditions(root);
		};
		input.addEventListener('input', refresh);
		input.addEventListener('change', refresh);
	}
}

function toggleDnd5eChangeConditions(root) {
	const typeInput = root.querySelector('select[name="type"]');
	const conditions = root.querySelector('[name="conditions"]');
	if (!typeInput || !conditions) return;
	conditions.closest('.form-group').hidden = `${typeInput.value ?? ''}`.trim().toLowerCase() === Constants.ACTIVE_EFFECT_CHANGE_TYPE;
}

function refreshEditorButtons(app, root) {
	for (const valueInput of root.querySelectorAll('input[name="value"], textarea[name="value"], input[name$=".value"], textarea[name$=".value"]')) {
		const row = valueInput.closest('li, .form-group, tr, fieldset') ?? valueInput.parentElement;
		if (!row) continue;
		const keyInput = findKeyInput(row, valueInput);
		if (!keyInput) continue;
		const existingButton = row.querySelector('.ac5e-effect-value-editor-button');
		if (!new Settings().enableAc5eUi || (!isAc5eChangeRow(row, valueInput) && !isAc5eChangeKey(keyInput.value))) {
			existingButton?.remove();
			cleanupValueEditorWrapper(valueInput);
			continue;
		}
		if (existingButton) continue;
		addEditorButton({ app, row, valueInput });
	}
}

function addEditorButton({ app, row, valueInput }) {
	const wrapper = ensureValueEditorWrapper(valueInput);
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'ac5e-effect-value-editor-button icon fa-solid fa-wand-magic-sparkles';
	button.dataset.tooltip = 'AC5E Effect Value Editor';
	button.setAttribute('aria-label', 'AC5E Effect Value Editor');
	button.addEventListener('click', (event) => {
		event.preventDefault();
		const currentValueInput = wrapper.querySelector('input, textarea');
		if (!currentValueInput) return;
		const keyInput = findKeyInput(row, currentValueInput);
		if (!keyInput || (!isAc5eChangeRow(row, currentValueInput) && !isAc5eChangeKey(keyInput.value))) return;
		AC5EEffectValueEditor.open({
			activeEffectSheet: app,
			effect: app.document,
			changeIndex: getChangeIndex(app, row, currentValueInput),
			keyInput,
			valueInput: currentValueInput,
		});
	});
	wrapper.append(button);
}

function cleanupValueEditorWrapper(valueInput) {
	const wrapper = valueInput.parentElement;
	if (!wrapper?.classList.contains('ac5e-effect-value-editor-control')) return;
	if (wrapper.querySelector('.ac5e-effect-value-editor-button')) return;
	wrapper.replaceWith(valueInput);
}

function ensureValueEditorWrapper(valueInput) {
	if (valueInput.parentElement?.classList.contains('ac5e-effect-value-editor-control')) return valueInput.parentElement;
	const wrapper = document.createElement('div');
	wrapper.className = 'ac5e-effect-value-editor-control';
	valueInput.insertAdjacentElement('beforebegin', wrapper);
	wrapper.append(valueInput);
	return wrapper;
}

function findKeyInput(row, valueInput) {
	const root = valueInput.form ?? valueInput.closest('form, .application');
	if (['key', 'type', 'value'].includes(valueInput.name)) return root?.querySelector('[name="key"]');
	const keyName = valueInput.name.replace(/\.(?:type|value)$/, '.key');
	const escapedKeyName = globalThis.CSS?.escape?.(keyName) ?? keyName.replaceAll('"', '\\"');
	return row?.querySelector(`[name="${escapedKeyName}"]`) ?? root?.querySelector(`[name="${escapedKeyName}"]`) ?? row?.querySelector('input[name$=".key"], textarea[name$=".key"]');
}

function findTypeInput(row, input) {
	const root = input.form ?? input.closest('form, .application');
	if (['key', 'type', 'value'].includes(input.name)) return root?.querySelector('[name="type"]');
	const typeName = input.name.replace(/\.(?:key|value)$/, '.type');
	const escapedTypeName = globalThis.CSS?.escape?.(typeName) ?? typeName.replaceAll('"', '\\"');
	return row?.querySelector(`[name="${escapedTypeName}"]`) ?? root?.querySelector(`[name="${escapedTypeName}"]`) ?? row?.querySelector('select[name$=".type"], input[name$=".type"]');
}

function isAc5eChangeRow(row, input) {
	const typeInput = findTypeInput(row, input);
	return `${typeInput?.value ?? ''}`.trim().toLowerCase() === Constants.ACTIVE_EFFECT_CHANGE_TYPE;
}

function restoreAc5eChangeTypeSelections(root) {
	for (const select of root.querySelectorAll('select[name="type"], select[name$=".type"]')) {
		if (`${select.value ?? ''}`.trim().toLowerCase() !== 'custom') continue;
		const row = select.closest('li, .form-group, tr, fieldset') ?? select.parentElement;
		const keyInput = findKeyInput(row, select);
		if (!isAc5eChangeKey(keyInput?.value)) continue;
		select.value = Constants.ACTIVE_EFFECT_CHANGE_TYPE;
	}
}

function isDaeActiveEffectSheet(app, root) {
	return app?.constructor?.name === 'DAEActiveEffectConfig' || root?.classList?.contains('dae');
}

function getChangeIndex(app, row, input) {
	const changeId = app?.options?.changeId;
	if (changeId) {
		const index = app.document?.system?.changes?.findIndex?.((change) => change?._id === changeId);
		if (Number.isInteger(index) && index >= 0) return index;
	}
	const rowIndex = Number(row?.dataset?.index);
	if (Number.isInteger(rowIndex)) return rowIndex;
	const match = input.name.match(/(?:^|\.)changes\.(\d+)\.(?:key|type|value)$/);
	if (match) return Number(match[1]);
	const rows = Array.from(row?.parentElement?.children ?? []).filter((element) => element.querySelector?.('input[name="value"], textarea[name="value"], input[name$=".value"], textarea[name$=".value"]'));
	const index = rows.indexOf(row);
	return index >= 0 ? index : null;
}

function normalizeElement(element) {
	if (element instanceof HTMLElement) return element;
	if (element?.[0] instanceof HTMLElement) return element[0];
	if (element?.element instanceof HTMLElement) return element.element;
	return null;
}
