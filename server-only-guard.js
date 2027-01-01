// Fails the browser build when server code gets into it. On 2026-12-24 every page of DMM
// carried Prisma, all the database services and a crypto polyfill, 340 KB compressed,
// because realDebrid.ts counts its calls in the database when it runs on the server.
// Nothing looked wrong: it all still worked.
const SERVER_ONLY = [
	[/[\\/]src[\\/]services[\\/]repository\.ts$/, 'the database repository'],
	[/[\\/]src[\\/]services[\\/]database[\\/]/, 'a database service'],
	[/[\\/]node_modules[\\/](?:@prisma|\.prisma)[\\/]/, 'Prisma'],
	[/[\\/]crypto-browserify[\\/]/, "a polyfill of node's crypto"],
	[/[\\/]stream-browserify[\\/]/, "a polyfill of node's stream"],
	[
		/[\\/]src[\\/]services[\\/]books[\\/]language\.ts$/,
		"a list of language names Chromium's Intl lacks",
	],
	[/[\\/]node_modules[\\/]moment[\\/]/, 'moment (see browser-moment.js)'],
];

/** What `resource` is, when it must not reach the browser; otherwise null. */
function serverOnly(resource) {
	const path = (resource ?? '').split('?')[0];
	return SERVER_ONLY.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}

class ServerOnlyGuardPlugin {
	apply(compiler) {
		compiler.hooks.thisCompilation.tap('ServerOnlyGuardPlugin', (compilation) => {
			compilation.hooks.afterOptimizeChunkModules.tap('ServerOnlyGuardPlugin', () => {
				const { moduleGraph, chunkGraph } = compilation;
				for (const built of compilation.modules) {
					// A concatenated module hides the files it was built from.
					for (const part of built.modules ?? [built]) {
						const what = serverOnly(part.resource);
						if (!what || chunkGraph.getNumberOfModuleChunks(built) === 0) continue;
						const importer = moduleGraph.getIssuer(part)?.resource ?? 'an entry point';
						compilation.errors.push(
							new Error(
								`${part.resource} is ${what} and would ship to every browser. ` +
									`Imported by ${importer}.`
							)
						);
					}
				}
			});
		});
	}
}

module.exports = { ServerOnlyGuardPlugin, serverOnly };
