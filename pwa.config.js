const { randomUUID } = require('node:crypto');
const offlineRevision = randomUUID();

module.exports = {
	swSrc: 'src/service-worker.ts',
	swDest: 'public/service-worker.js',
	swUrl: '/service-worker.js',
	register: true,
	disable: process.env.NODE_ENV === 'development',
	scope: '/',
	// The app router uses the guarded service-worker document cache bridge.
	cacheOnNavigation: false,
	// node-glob does not subtract "!path" patterns; exclude the root with an extglob.
	// Every visitor downloads what is listed here, so it holds what the app itself draws:
	// not the link-preview card, the Kodi repository or the API docs page.
	globPublicPatterns: ['!(noprecache|repo|social-card.png|api-docs.html){,/**}'],
	exclude: [
		// Setting exclude replaces the plugin's defaults, so restate them.
		/\.map$/,
		/^manifest.*\.js$/,
		/dynamic-css-manifest\.json$/,
		// Scripts a visitor may never run: polyfills browsers with modules skip (every
		// browser with a service worker), the admin pages, and the status pages' charts.
		/chunks\/polyfills-/,
		/chunks\/pages\/admin\//,
		/chunks\/charts[.-]/,
	],
	manifestTransforms: [
		async (entries) => ({
			// Serwist uses size: 0 for external entries without a compilation asset.
			manifest: [...entries, { url: '/_offline', revision: offlineRevision, size: 0 }],
			warnings: [],
		}),
	],
};
