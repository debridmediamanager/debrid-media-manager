import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { serverOnly } = require('../../../server-only-guard.js');

const SRC = path.resolve(__dirname, '../..');

const resolveImport = (from: string, name: string): string | null => {
	const base = name.startsWith('@/')
		? path.join(SRC, name.slice(2))
		: name.startsWith('.')
			? path.resolve(path.dirname(from), name)
			: null;
	if (!base) return null;
	return (
		[base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
			(file) => existsSync(file) && statSync(file).isFile()
		) ?? null
	);
};

/** Static imports of a file that survive compilation; `import type` and types alone do not. */
const importsOf = (file: string): string[] => {
	const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
		compilerOptions: {
			module: ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ESNext,
			jsx: ts.JsxEmit.ReactJSX,
		},
		fileName: file,
	});
	return Array.from(outputText.matchAll(/^(?:import|export)\b[^;]*?from\s+["']([^"']+)["']/gm))
		.concat(Array.from(outputText.matchAll(/^import\s+["']([^"']+)["']/gm)))
		.map((match) => match[1]);
};

const pagesUnder = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) return entry.name === 'api' ? [] : pagesUnder(file);
		return /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name) ? [file] : [];
	});

describe('server code stays out of the browser bundle', () => {
	it('names what must not ship', () => {
		expect(serverOnly('/app/src/services/repository.ts')).toBe('the database repository');
		expect(serverOnly('/app/src/services/database/cast.ts')).toBe('a database service');
		expect(serverOnly('/app/node_modules/.prisma/client/index-browser.js')).toBe('Prisma');
		expect(serverOnly('/app/node_modules/moment/moment.js')).toContain('moment');
		expect(serverOnly('/app/src/services/realDebrid.ts')).toBeNull();
		expect(serverOnly(undefined)).toBeNull();
	});

	// The build's guard sees the real bundle, but only when somebody builds. This walks
	// what _app and the signed-in pages import, which is how it all got in before.
	it('finds no path from _app to the database or to node crypto', () => {
		const cameFrom = new Map<string, string | null>([[path.join(SRC, 'pages/_app.tsx'), null]]);
		const reached: string[] = [];
		for (const [file] of cameFrom) {
			for (const name of importsOf(file)) {
				const target = resolveImport(file, name);
				if (/^(node:)?crypto$/.test(name) || (target && serverOnly(target))) {
					const trail = [name];
					for (let at: string | null = file; at; at = cameFrom.get(at) ?? null)
						trail.unshift(path.relative(SRC, at));
					reached.push(trail.join(' > '));
				} else if (target && !cameFrom.has(target)) {
					cameFrom.set(target, file);
				}
			}
		}
		expect(cameFrom.size).toBeGreaterThan(50);
		expect(reached).toEqual([]);
	});

	it('finds no page component importing the database through a hook', () => {
		const hooks = readdirSync(path.join(SRC, 'hooks'))
			.filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
			.map((name) => path.join(SRC, 'hooks', name));
		const offenders = [...hooks, ...pagesUnder(path.join(SRC, 'pages'))].filter((file) =>
			importsOf(file).some((name) => {
				const target = resolveImport(file, name);
				return target && serverOnly(target);
			})
		);
		// getServerSideProps and getStaticProps imports are dropped from the browser build
		const serverRendered = offenders.filter(
			(file) => !/getServerSideProps|getStaticProps/.test(readFileSync(file, 'utf8'))
		);
		expect(serverRendered).toEqual([]);
	});
});
