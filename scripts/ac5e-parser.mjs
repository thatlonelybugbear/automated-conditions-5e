import Constants from './ac5e-constants.mjs';
import Settings from './ac5e-settings.mjs';

import { lazySandbox } from './ac5e-main.mjs';

const settings = new Settings();

const BLOCKED = new Set(['__proto__', 'prototype', 'constructor', 'eval', 'Function']);
const AURA_DISTANCE_IDENTIFIER = /^auraActorTo(?:Opponent|RollingActor)Distance$/;
const FORMULA_TOKENS = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[[^\]]*\]|[\w.@]+/g;

const MATH_PROXY = new Proxy(Math, {
	has: (t, k) => k in t && !BLOCKED.has(k), // only claim real Math members
	get: (t, k) => (k === Symbol.unscopables || BLOCKED.has(k) ? undefined : t[k]),
	set: () => undefined,
});

function mathSafeEval(code) {
	try {
		// eslint-disable-next-line no-new-func
		const evl = new Function('sandbox', `"use strict"; with (sandbox) { return (${code}); }`);
		const v = evl(MATH_PROXY);
		return Number.isFinite(v) ? v : undefined;
	} catch {
		return undefined;
	}
}

function createProxySandbox(sandbox, mode = 'formula') {
	const BLOCKED = new Set(['__proto__', 'prototype', 'constructor']);
	return new Proxy(sandbox, {
		get(target, prop) {
			if (BLOCKED.has(prop)) return undefined;
			if (target._evalConstants && prop in target._evalConstants) return target._evalConstants[prop];
			if (prop in target) return target[prop];
			if (prop === 'Math') return Math; // allow Math.*
			if (prop in Math) return Math[prop]; // allow bare max, PI, etc., esp. in conditions
			return mode === 'condition' ? false : undefined;
		},
		has(target, prop) {
			return !BLOCKED.has(prop); // We should always stop lookup at the proxy scope, allowing get() to decide the actual value.
			// has() no longer is being used to determine whether a variable exist, only whether the lookup may continue outward.
			// As such the following become redundant.
			// if (target._evalConstants && prop in target._evalConstants) return true;
			// return prop in target || prop in Math;
			// The issue came up when `scroll()` was leaking through scope resolution, by a user assigning "scroll" as a condition in an AC5E effect value.
		},
	});
}
/* -------------------------------------------------------------------- */
/* CONDITION EVALUATION                                                 */
/* -------------------------------------------------------------------- */
export function evaluateCondition(expression, sandbox, debug) {
	if (hasUnavailableDistance(expression, sandbox)) return false;
	const proxySandbox = createProxySandbox(sandbox, 'condition');

	try {
		// Older versions of the editor inserted the hyphenated attack mode as a dot path.
		const compatibleExpression = expression.replace(
			/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|(?<![\p{ID_Continue}$./])(attackMode\.thrown-offhand)(?![\p{ID_Continue}$./-])/gu,
			(match, legacy) => legacy ? 'attackMode["thrown-offhand"]' : match,
		);
		const result = new Function('sandbox', `with (sandbox) { return (${compatibleExpression}); }`)(proxySandbox);
		debug.log?.('AC5E._ac5eSafeEval [condition OK]', { expression, result, effectUuid: debug.effectUuid, proxySandbox, sandbox });
		return !!result;
	} catch (err) {
		let reason = 'unknown error';
		if (err.name === 'ReferenceError') reason = 'missing variable';
		else if (err.name === 'SyntaxError') reason = 'syntax error';
		else if (err.name === 'TypeError') reason = 'type error';
		else reason = `${err.name}: ${err.message}`;

		debug.log?.(`AC5E._ac5eSafeEval [condition fail to false]: ${reason}`, { expression, effect: debug.effectUuid, change: debug.changeKey, proxySandbox, sandbox });
		if (debug.throwErrors) throw err;
		return false; // always fail safe
	}
}

export function hasUnavailableDistance(expression, sandbox) {
	if (sandbox.distanceAvailable !== false) return false;
	const code = expression.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$]|\$(?!\{))*`|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ');
	return /(?:^|[^\p{ID_Continue}$.])distance(?![\p{ID_Continue}$])/u.test(code.replace(/\.\s+/g, '.'));
}

export function hasUnavailableAuraDistance(expression, sandbox) {
	return Array.from(expression.matchAll(FORMULA_TOKENS), ([token]) => token)
		.some(token => AURA_DISTANCE_IDENTIFIER.test(token) && !Number.isFinite(sandbox?.[token]));
}

/* -------------------------------------------------------------------- */
/* FORMULAS EVALUATION                                                 */
/* -------------------------------------------------------------------- */
/**
 * Prepare a Foundry roll formula string:
 * - strip leading assignment & trailing var noise
 * - reduce parenthesized ternaries (outer→inner, chosen branch only)
 * - resolve native formula data and explicit actor refs
 * - resolve whitelisted function calls (and property/index chains)
 * - pre-evaluate deterministic Math.* constants/calls
 * - inline simple identifiers from sandbox
 * - simplify deterministic sub-terms (dice/flavor intact)
 *
 * @param {string} expression Raw user/formula string
 * @param {object} sandbox Your evaluation sandbox (actors, helpers, constants, etc.)
 * @param {object} debug?: (...args)=>void
 * @returns {string}
 */
export function prepareRollFormula(expression, sandbox, debug) {
	if (hasUnavailableDistance(expression, sandbox)) return undefined;
	const proxySandbox = createProxySandbox(sandbox, 'formula');
	// 0) Normalize: strip leading assignment and trailing identifier (common macro typos)
	let resultExpr = normalizeExpr(expression, sandbox); // not safe to remove anymore, so being a bugbear helped... :)
	// Native references use system replacement data, independently of JS conditions.
	resultExpr = resultExpr.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[^"'`]+/g, (part) => {
		if (/^["'`]/.test(part) || !part.includes('@')) return part;
		return dnd5e.utils.replaceFormulaData(part, sandbox._formulaData ?? {});
	});
	// 1) Reduce only parens that contain a *top-level* ternary; dive only into chosen branch
	resultExpr = reduceTernaryParens(resultExpr, { evaluateCondition, sandbox: proxySandbox, debug });
	let missingAuraDistance = false;
	resultExpr = resultExpr.replace(FORMULA_TOKENS, (token) => {
		if (!AURA_DISTANCE_IDENTIFIER.test(token)) return token;
		const distance = proxySandbox[token];
		if (Number.isFinite(distance)) return String(distance);
		missingAuraDistance = true;
		return token;
	});
	if (missingAuraDistance) return undefined;
	// 2) Resolve explicit AC5e actor paths through their actor roll data
	const actorNames = ['rollingActor', 'opponentActor', 'targetActor', 'auraActor', 'effectActor', 'effectOriginActor'];
	resultExpr = resolveActorAtRefs(resultExpr, sandbox, actorNames, Roll, debug);
	// 3) Resolve whitelisted helper calls + property chains up-front
	resultExpr = resolveWhitelistedCalls(resultExpr, proxySandbox, debug);
	// 4) Pre-evaluate deterministic Math.* (constants & calls with pure-arith args)
	resultExpr = foldBareMath(resultExpr);
	// 5) Inline simple identifiers from sandbox (keep dice/@/actor refs intact)
	resultExpr = inlineSimpleIdentifiers(resultExpr, sandbox, proxySandbox, actorNames, debug);
	// 6) Strip remnant quotes around numeric literals (backwards compatibility)
	resultExpr = coerceQuotedNumbersAndFlavors(resultExpr);
	// Actor-derived denominations can resolve to forms such as 1d(4).
	resultExpr = resultExpr.replace(/\b(\d*)d\(\s*(\d+)\s*\)/gi, '$1d$2');
	// 7) Fold deterministic sub-terms using your simplify (dice & flavors preserved)
	// Preserve a resolved standalone signed die before Roll rewrites it as multiplication.
	if (/^[+-]\s*\d*d(?:\d+|%|c)(?:r[<>=]?\d+)?(?:x\d+)?(?:kh\d+|kl\d+|k\d+|dh\d+|dl\d+|d\d+|min\d+|max\d+)?(?:\s*\[[^\]]*\])*(?:\s*[*/]\s*\d+(?:\.\d+)?)?$/i.test(resultExpr.trim())) return resultExpr.trim();
	const finalExpr = simplifyFormula(resultExpr, /* removeFlavor */ false, debug);
	return finalExpr;
}

/* NORMALIZE */
function normalizeExpr(expr, sandbox) {
	expr = String(expr ?? '').trim();
	// strip leading assignment:  name = <expr>
	expr = expr.replace(/^[A-Za-z_]\w*\s*=\s*/, ''); //@to-do: probably not needed
	// strip trailing accidental identifier: "<expr>  bonus"
	expr = expr.replace(/\s+([A-Za-z_]\w*)\s*$/, (suffix, identifier, offset, source) =>
		Object.hasOwn(sandbox, identifier) || AURA_DISTANCE_IDENTIFIER.test(identifier) || /[+\-*/%]\s*$/.test(source.slice(0, offset)) ? suffix : '');
	return expr;
}

/* TERNARY REDUCER */
export function resolveModifierTernaries(expression, sandbox, debug = {}) {
	let result = reduceTernaryParens(`(${expression})`, { evaluateCondition, sandbox, debug }).trim();
	while (result.startsWith('(') && findMatchingParen(result, 0) === result.length - 1) result = result.slice(1, -1).trim();
	return result;
}

function reduceTernaryParens(expr, { evaluateCondition, sandbox, debug } = {}) {
	if (!(expr.includes('?') && expr.includes(':'))) return expr;

	let i = 0;
	while (i < expr.length) {
		if (expr[i] !== '(') {
			i++;
			continue;
		}

		const close = findMatchingParen(expr, i);
		if (close < 0) {
			debug.log?.("AC5E reduceTernaryParens: Unbalanced '(' at " + i, { effect: debug.effectUuid, change: debug.changeKey });
			return expr;
		}

		const inner = expr.slice(i + 1, close);

		// quick local gate for ternary existence; I think it's a good approximation... hopefully!
		if (!(inner.includes('?') && inner.includes(':'))) {
			i = close + 1;
			continue;
		}

		const qIndex = findTopLevelQuery(inner);
		if (qIndex === -1) {
			const reducedInner = reduceTernaryParens(inner, { evaluateCondition, sandbox, debug });
			expr = expr.slice(0, i + 1) + reducedInner + expr.slice(close);
			i += reducedInner.length + 2;
			continue;
		}

		const colonIndex = findMatchingColon(inner, qIndex);
		if (colonIndex === -1) {
			i = close + 1;
			continue;
		}

		const cond = inner.slice(0, qIndex).trim();
		const trueRaw = inner.slice(qIndex + 1, colonIndex).trim();
		const falseRaw = inner.slice(colonIndex + 1).trim();

		let condResult = false;
		try {
			condResult = !!evaluateCondition(cond, sandbox, debug);
		} catch (e) {
			debug.log?.(`AC5E reduceTernaryParens: Condition eval failed: ${cond}`, { effect: debug.effectUuid, change: debug.changeKey }, e?.message);
		}

		const chosen = condResult ? trueRaw : falseRaw;
		const reducedChosen = reduceTernaryParens(chosen, { evaluateCondition, sandbox, debug });

		expr = expr.slice(0, i) + reducedChosen + expr.slice(close + 1);
		i += String(reducedChosen).length;
	}
	return expr;
}

// Bracket/brace/quote scan
function findMatchingParen(str, pos) {
	let p = 0,
		b = 0,
		c = 0,
		inStr = false,
		q = null,
		esc = false;
	for (let i = pos; i < str.length; i++) {
		const ch = str[i];
		if (inStr) {
			if (esc) esc = false;
			else if (ch === '\\') esc = true;
			else if (ch === q) {
				inStr = false;
				q = null;
			}
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			inStr = true;
			q = ch;
			continue;
		}
		if (ch === '(') p++;
		else if (ch === ')') {
			p--;
			if (p === 0) return i;
		} else if (ch === '[') b++;
		else if (ch === ']') b = Math.max(0, b - 1);
		else if (ch === '{') c++;
		else if (ch === '}') c = Math.max(0, c - 1);
	}
	return -1;
}

function findTopLevelQuery(str) {
	let p = 0,
		b = 0,
		c = 0,
		inStr = false,
		q = null,
		esc = false;
	for (let i = 0; i < str.length; i++) {
		const ch = str[i];
		if (inStr) {
			if (esc) esc = false;
			else if (ch === '\\') esc = true;
			else if (ch === q) {
				inStr = false;
				q = null;
			}
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			inStr = true;
			q = ch;
			continue;
		}
		if (ch === '(') p++;
		else if (ch === ')') p = Math.max(0, p - 1);
		else if (ch === '[') b++;
		else if (ch === ']') b = Math.max(0, b - 1);
		else if (ch === '{') c++;
		else if (ch === '}') c = Math.max(0, c - 1);
		else if (ch === '?' && p === 0 && b === 0 && c === 0) return i;
	}
	return -1;
}

function findMatchingColon(str, qIndex) {
	let p = 0,
		b = 0,
		c = 0,
		inStr = false,
		q = null,
		esc = false,
		want = 1;
	for (let i = qIndex + 1; i < str.length; i++) {
		const ch = str[i];
		if (inStr) {
			if (esc) esc = false;
			else if (ch === '\\') esc = true;
			else if (ch === q) {
				inStr = false;
				q = null;
			}
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			inStr = true;
			q = ch;
			continue;
		}
		if (ch === '(') {
			p++;
			continue;
		}
		if (ch === ')') {
			p = Math.max(0, p - 1);
			continue;
		}
		if (ch === '[') {
			b++;
			continue;
		}
		if (ch === ']') {
			b = Math.max(0, b - 1);
			continue;
		}
		if (ch === '{') {
			c++;
			continue;
		}
		if (ch === '}') {
			c = Math.max(0, c - 1);
			continue;
		}

		if (p === 0 && b === 0 && c === 0) {
			if (ch === '?') want++;
			else if (ch === ':') {
				want--;
				if (want === 0) return i;
			}
		}
	}
	return -1;
}

/* @ ACTOR REFERENCES */
function resolveActorAtRefs(expr, sandbox, actorNames, Roll, debug) {
	let out = expr;
	for (const actorName of actorNames) {
		const quotedString = '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`';
		const helperRanges = [];
		const helperRegex = new RegExp(`${quotedString}|([A-Za-z_$][\\w$]*)\\(`, 'g');
		for (const match of out.matchAll(helperRegex)) {
			if (!match[1] || !lazySandbox[match[1]]) continue;
			const end = findMatchingParen(out, match.index + match[0].length - 1);
			if (end !== -1) helperRanges.push([match.index, end]);
		}
		const indexPattern = `\\[\\s*(?:"[\\w-]+"|'[\\w-]+'|\\d+|[A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)+)\\s*\\]`;
		const actorPath = `${actorName}\\.[\\w-]+(?:\\.[\\w-]+|${indexPattern})*`;
		const refRegex = new RegExp(`${quotedString}|((?:\\b|(?<=d))${actorPath})|(\\b\\d+)(${actorPath})`, 'g');
		out = out.replace(refRegex, (match, ref, diceCount, attachedRef, offset) => {
			ref ??= attachedRef;
			if (!ref) return match;
			const actor = sandbox[actorName];
			if (!actor) return match;
			try {
				const path = ref.slice(actorName.length + 1).replace(/\[\s*([^\]]+?)\s*\]/g, (_, index) => {
					if (index.split('.').some((key) => BLOCKED.has(key))) throw new Error('Blocked actor index');
					const key = /^["']/.test(index) ? index.slice(1, -1) : /^\d+$/.test(index) ? index : foundry.utils.getProperty(sandbox, index);
					if (typeof key !== 'string' && typeof key !== 'number') throw new Error('Unresolved actor index');
					if (!/^[\w-]+$/.test(String(key)) || BLOCKED.has(String(key))) throw new Error('Invalid actor index');
					return `.${key}`;
				});
				if (path.split('.').some((key) => BLOCKED.has(key))) throw new Error('Blocked actor reference');
				const value = foundry.utils.getProperty(actor, path);
				if (ref.includes('[') && value == null) return match;
				if (diceCount && (typeof value !== 'string' || !/^d\d+/i.test(value))) return match;
				if (typeof value === 'string' && helperRanges.some(([start, end]) => offset > start && offset < end)) return JSON.stringify(value);
				if (typeof value === 'string' && /^d\d+/i.test(value)) return `${diceCount ?? ''}${value}`;
				const atExpr = `@${path}`;
				const roll = new Roll(atExpr, actor);
				return `${diceCount ?? ''}${roll.formula ?? atExpr}`;
			} catch (e) {
				debug.log?.(`AC5E resolveActorAtRefs @ref parse failed for ${ref}`, { effect: debug.effectUuid, change: debug.changeKey }, e.message);
				return match;
			}
		});
	}
	return out;
}

/* WHITELISTED CALLS (in lazySandbox) */
function resolveWhitelistedCalls(expr, proxySandbox, debug) {
	let i = 0,
		out = '';
	while (i < expr.length) {
		if (/[A-Za-z_]/.test(expr[i])) {
			let j = i;
			while (j < expr.length && /[A-Za-z0-9_$]/.test(expr[j])) j++;
			const ident = expr.slice(i, j);

			if (lazySandbox[ident] && expr[j] === '(') {
				// balanced (...) with nested quotes/parens
				let k = j,
					depth = 0,
					inStr = false,
					q = null,
					esc = false;
				while (k < expr.length) {
					const ch = expr[k];
					if (inStr) {
						if (esc) esc = false;
						else if (ch === '\\') esc = true;
						else if (ch === q) {
							inStr = false;
							q = null;
						}
					} else {
						if (ch === "'" || ch === '"' || ch === '`') {
							inStr = true;
							q = ch;
						} else if (ch === '(') depth++;
						else if (ch === ')') {
							depth--;
							if (depth === 0) {
								k++;
								break;
							}
						}
					}
					k++;
				}
				const callPart = expr.slice(i, k);

				// trailing property/index chains: .a['b'][0].c
				let m = k;
				for (;;) {
					const rest = expr.slice(m);

					// dot-property (unchanged)
					const dot = rest.match(/^\s*\.\s*[A-Za-z_$][\w$]*/);
					if (dot) {
						m += dot[0].length;
						continue;
					}

					/* 
					bracket-index: allow quoted strings, numbers, expressions, but
					treat a single unquoted identifier (e.g. [fire]) as a *flavor tag*
					and stop here so the tag stays in the formula.
					*/
					const idx = rest.match(/^\s*\[\s*(?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|[^\]]+)\s*\]/);
					if (idx) {
						// extract inner content (without brackets and surrounding whitespace)
						const inner = idx[0].replace(/^\s*\[\s*/, '').replace(/\s*\]\s*$/, '');

						/*
						Is this an unquoted plain-word token like "fire" or "acid-cold"? If yes,
						treat it as a flavor tag and DO NOT include it in the snippet.
						Accept letters, digits, underscore and hyphen; must start with a letter/underscore. 
						*/
						const plainWord = inner.match(/^[A-Za-z_][\w-]*$/);
						if (plainWord) {
							// stop scanning: keep this [tag] out of the evaluated snippet
							break;
						}

						// Otherwise treat as a real indexer/expression and include it
						m += idx[0].length;
						continue;
					}

					break;
				}

				const snippet = expr.slice(i, m);

				try {
					const val = new Function('sandbox', `with (sandbox) { return (${snippet}); }`)(proxySandbox);
					let replacement;
					if (val && typeof val === 'object' && typeof val.formula === 'string') replacement = val.formula;
					else if (val && typeof val === 'object' && val.value != null) replacement = String(val.value);
					else if (typeof val === 'number' || typeof val === 'string') replacement = String(val);
					if (replacement != null) {
						out += replacement;
						i = m;
						continue;
					}
				} catch (e) {
					debug.log?.(`AC5E whitelisted call failed: ${snippet}`, { effect: debug.effectUuid, change: debug.changeKey }, e.message);
				}
			}
		}
		out += expr[i++];
	}
	return out;
}

/* PREFOLD MATH */
function foldBareMath(expr) {
	if (!expr || typeof expr !== 'string') return expr;

	expr = expr.replace(/\bMath\./g, ''); // Strip the namespace

	const CONST_NAMES = Object.getOwnPropertyNames(Math).filter((k) => typeof Math[k] !== 'function'); // For PI, E, ...
	if (CONST_NAMES.length) {
		const constRe = new RegExp(`\\b(${CONST_NAMES.join('|')})\\b(?!\\s*\\()`, 'g');
		expr = expr.replace(constRe, (_, c) => String(Math[c]));
	}

	// Only reduce fn(...) when args are pure arithmetic (no dice/@/idents except e/E)
	const FN_NAMES = Object.getOwnPropertyNames(Math).filter((k) => typeof Math[k] === 'function');
	if (FN_NAMES.length) {
		const bareFnRe = new RegExp(`\\b(${FN_NAMES.join('|')})\\s*\\(`, 'g');
		const argsAreSafe = (s) => {
			if (/\d+d\d+/i.test(s)) return false;
			if (/@/.test(s)) return false;
			if (/[A-Za-df-hj-z_]/i.test(s)) return false; // allow only e/E
			const safe = s.replace(/\*\*/g, '^');
			return /^[\s0-9eE+*\-/%.,()^]*$/.test(safe);
		};

		outer: for (;;) {
			bareFnRe.lastIndex = 0;
			let changed = false,
				m;
			while ((m = bareFnRe.exec(expr)) !== null) {
				const start = m.index;
				const head = m[0]; // e.g., "max("
				let i = start + head.length - 1; // at '('

				// find matching ')'
				let depth = 0,
					inStr = false,
					q = null,
					esc = false;
				for (; i < expr.length; i++) {
					const ch = expr[i];
					if (inStr) {
						if (esc) esc = false;
						else if (ch === '\\') esc = true;
						else if (ch === q) {
							inStr = false;
							q = null;
						}
						continue;
					}
					if (ch === "'" || ch === '"' || ch === '`') {
						inStr = true;
						q = ch;
						continue;
					}
					if (ch === '(') depth++;
					else if (ch === ')') {
						depth--;
						if (depth === 0) {
							i++;
							break;
						}
					}
				}
				if (depth !== 0) continue;

				const callText = expr.slice(start, i); // e.g., "max(5, 2)"
				const argsText = callText.replace(/^[^(]*\(/, '').slice(0, -1);
				if (!argsAreSafe(argsText)) continue;

				const value = mathSafeEval(callText);
				if (typeof value !== 'number') continue;

				expr = expr.slice(0, start) + String(value) + expr.slice(i);
				changed = true;
				continue outer;
			}
			if (!changed) break;
		}
	}

	return expr;
}

/* INLINING */
function inlineSimpleIdentifiers(expr, sandbox, proxySandbox, actorNames, debug) {
	const tokenRegex = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\[[^\]]*\]|@[\w.-]+|\b[a-zA-Z_][\w.']*\b/g;
	return expr.replace(tokenRegex, (match) => {
		if (/^["'`[@]/.test(match)) return match;
		if (/^\d*d\d+$/i.test(match)) return match; // dice literal like 3d8
		if (actorNames.some((n) => match.startsWith(n + '.'))) return match; // actor chain
		if (match === 'prof' || match === 'mod') {
			const value = sandbox[match];
			const term = value && typeof value === 'object' ? value.term : value;
			if ((typeof term === 'string' && term.trim()) || Number.isFinite(term)) return String(term);
		}
		if (Object.hasOwn(sandbox, match)) {
			const value = proxySandbox[match];
			return Number.isFinite(value) ? String(value) : match;
		}
		try {
			const val = new Function('sandbox', `with (sandbox) { return ${match} }`)(proxySandbox);
			if (val && typeof val === 'object' && typeof val.formula === 'string') return val.formula;
			if (val && typeof val === 'object' && val.value != null) return val.value;
			if (typeof val === 'string' || typeof val === 'number') return String(val);
		} catch {
			/* leave unresolved */
		}
		return match;
	});
}

// Function from @kgar's Tidy 5e Sheet. Thanks :)
function simplifyFormula(formula = '', removeFlavor = false, debug) {
	try {
		if (removeFlavor) {
			formula = formula?.replace(foundry.dice.terms.RollTerm.FLAVOR_REGEXP, '')?.replace(foundry.dice.terms.RollTerm.FLAVOR_REGEXP_STRING, '')?.trim();
		}

		if (formula?.trim() === '') {
			return '';
		}
		if (hasNativeAdvDisDiceSuffix(formula)) return formula;

		const roll = Roll.create(formula);
		formula = roll.formula;
		const simplifiedTerms = roll.terms.map((t, index) => {
			if (t.isIntermediate && t.isDeterministic) {
				const inter = new foundry.dice.terms.NumericTerm({
					number: t.evaluate({ allowInteractive: false }).total,
					options: t.options,
				});
				/*
				Preserve trailing flavor tags like "[fire]/[cold]" that may follow the term text.
				Split original term into baseTerm and trailingTags.
				*/
				const m = String(t.formula).match(/^([\s\S]*?)(\s*(\[[^\]]*\]\s*)*)$/);
				const baseTerm = (m && m[1]) || t.formula;
				const trailingTags = (m && m[2]) || '';

				/* 
				Replace the original term (base+tags) with numeric + tags.
				Use replace on the original exact t.formula to avoid accidental partial matches.
				*/
				formula = formula.replace(t.formula, String(inter.number) + trailingTags);
			} else if (t.number === 0 && index) {
				// should be > 0
				const operator = roll.terms[index - 1]?.operator; // be safe
				if (operator) formula = formula.replace(`${operator} ${t.formula}`, '');
			}
		});
		let simplifiedFormula = new Roll(formula).formula;
		return simplifiedFormula;
	} catch (e) {
		const changeValue = debug?.changeValue;
		const valueSnippet = changeValue === undefined ? undefined : `${changeValue}`;
		const valueSegment = valueSnippet === undefined ? '' : ` with value: ${valueSnippet}`;
		ui.notifications.warn(
			`AC5E: Unable to simplify formula due to an error, returning 0. In effect with UUID: ${debug.effectUuid} for change entry: ${debug.changeKey}${valueSegment}. Check your console or let your DM know.`,
		);
		console.warn('AC5E: Unable to simplify formula due to an error, returning 0.', { effect: debug.effectUuid, change: debug.changeKey, value: valueSnippet }, e);
		return 0;
	}
}

function hasNativeAdvDisDiceSuffix(formula = '') {
	return (
		typeof formula === 'string' &&
		/\b\d+d\d+[a-z0-9]*?(?:adv|dis|min\d+|max\d+)[a-z0-9]*\b/i.test(formula)
	);
}

// Unquote numeric string literals, optionally followed by one or more [flavor] tags.
// Matches '1', "-2", "3.14e2", '2[fire]', "+5[acid][cold]", etc.
function coerceQuotedNumbersAndFlavors(expr) {
	if (!expr || typeof expr !== 'string') return expr;

	// 1) numbers with optional flavors: '  +1.5e-2  [fire][cold]  '
	expr = expr.replace(/(['"])\s*([+\-]?\d+(?:\.\d+)?(?:[eE][+\-]?\d+)?)\s*((?:\[[^\]]*\])*)\s*\1/g, (_, __, num, flavors) => `${num}${flavors ?? ''}`);

	// 2) (optional) empty quotes with 0
	// expr = expr.replace(/(['"])\s*\1/g, "0");

	return expr;
}
