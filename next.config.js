/** @type {import('next').NextConfig} */
const pwaConfig = require('./pwa.config.js');
const { LookbehindFallbackPlugin } = require('./lookbehind-fallback.js');
const { ServerOnlyGuardPlugin } = require('./server-only-guard.js');

// Every path except / and image, icon and manifest files (see headers() below).
const NOINDEX_SOURCE = '/:path((?!.*\\.(?:png|ico|svg|webmanifest|jpg|jpeg|webp)$).+)';

const nextConfig = {
	output: 'standalone',
	// npm's required prebuild runs full ESLint + Oxlint before Next's type/build workers.
	// Avoid running a second, incomplete ESLint pass concurrently with type checking.
	eslint: { ignoreDuringBuilds: true },
	transpilePackages: ['recharts', '@reduxjs/toolkit'],
	webpack: (config, { isServer, dev }) => {
		config.cache = {
			type: 'filesystem',
			buildDependencies: {
				config: [
					__filename,
					require.resolve('./lookbehind-fallback.js'),
					require.resolve('./server-only-guard.js'),
				],
			},
		};
		if (!isServer) config.resolve.alias.moment$ = require.resolve('./browser-moment.js');
		if (!isServer && !dev) {
			config.plugins.push(new LookbehindFallbackPlugin());
			config.plugins.push(new ServerOnlyGuardPlugin());
		}
		return config;
	},
	async rewrites() {
		return {
			beforeFiles: [
				// The MCP server (docs/mcp.md) and its page share /mcp: a browser asks for
				// HTML and gets src/pages/mcp.tsx; an MCP client never does and reaches the API.
				// `has: accept` keeps Next's client router, which sees no Accept header, from
				// taking the page for this rewrite. MCP clients must send Accept.
				{
					source: '/mcp',
					has: [{ type: 'header', key: 'accept' }],
					missing: [{ type: 'header', key: 'accept', value: '.*text/html.*' }],
					destination: '/api/mcp',
				},
			],
			afterFiles: [
				{ source: '/anticors', destination: '/api/anticors' },
				{ source: '/api-docs', destination: '/api-docs.html' },
				// The Kodi repository (scripts/build-kodi-repo.py): Kodi browses it as a file source.
				{ source: '/repo', destination: '/repo/index.html' },
			],
			fallback: [
				{
					source: '/api/stremio/:userid/no-catalog/:path*',
					destination: '/api/stremio/:userid/:path*',
				},
				{
					source: '/api/stremio-tb/:userid/no-catalog/:path*',
					destination: '/api/stremio-tb/:userid/:path*',
				},
				{
					source: '/api/stremio-ad/:userid/no-catalog/:path*',
					destination: '/api/stremio-ad/:userid/:path*',
				},
				{
					source: '/api/stremio-pm/:userid/no-catalog/:path*',
					destination: '/api/stremio-pm/:userid/:path*',
				},
				{
					source: '/api/stremio-oc/:userid/no-catalog/:path*',
					destination: '/api/stremio-oc/:userid/:path*',
				},
				{
					source: '/api/stremio-dl/:userid/no-catalog/:path*',
					destination: '/api/stremio-dl/:userid/:path*',
				},
				{
					source: '/api/stremio-en/:userid/no-catalog/:path*',
					destination: '/api/stremio-en/:userid/:path*',
				},
			],
		};
	},
	async headers() {
		// Only the home page goes into search engines. Everything under it - title pages, search,
		// the library and API responses - stays out. Images and icons are left alone: Google will
		// not use a noindexed file as the favicon or the link preview image.
		return [
			{
				source: NOINDEX_SOURCE,
				headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
			},
			{
				// No other site may frame the admin pages and click their buttons.
				source: '/admin/:path*',
				headers: [
					{ key: 'X-Frame-Options', value: 'DENY' },
					{ key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
					{ key: 'Referrer-Policy', value: 'no-referrer' },
				],
			},
		];
	},
	async redirects() {
		return [
			// Admin pages moved under /admin on 2026-11-11.
			{ source: '/copyright/admin', destination: '/admin/copyright', permanent: false },
			{ source: '/newznab/admin', destination: '/admin/newznab', permanent: false },
			{
				source: '/albums',
				destination: '/music',
				permanent: false,
			},
			{
				source: '/albums/:path*',
				destination: '/music/:path*',
				permanent: false,
			},
			{
				// Removed 2026-10-03: the Patreon post is the one complete copy.
				source: '/rd-filename-filters.html',
				destination:
					'https://www.patreon.com/debridmediamanager/posts/complete-list-of-158388927',
				permanent: true,
			},
		];
	},
	images: {
		unoptimized: true,
		minimumCacheTTL: 60 * 60 * 24 * 30, // 30 days
		remotePatterns: [
			{
				protocol: 'https',
				hostname: 'image.tmdb.org',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'm.media-amazon.com',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'static.debridmediamanager.com',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'images.metahub.space',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'live.metahub.space',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'media.kitsu.app',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'cdn.myanimelist.net',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'cdn-eu.anidb.net',
				port: '',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'posters.debridmediamanager.com',
				port: '',
				pathname: '/**',
			},
		],
	},
	reactStrictMode: false,
	publicRuntimeConfig: {
		// Will be available on both server and client
		externalSearchApiHostname: process.env.EXTERNAL_SEARCH_API_HOSTNAME,
		// Cloudflare Worker anticors proxy (unauthenticated RD endpoints)
		proxy: 'https://anticors.debridmediamanager.com/anticors?url=',
		// Self-hosted anticors for authenticated RD endpoints (no rate limiting with API key)
		authProxy: 'https://#num#.cors.debridmediamanager.com/api/anticors?url=',
		realDebridHostname: 'https://app.real-debrid.com',
		realDebridClientId: 'X245A4XAIBGVM',
		allDebridHostname: 'https://api.alldebrid.com',
		allDebridAgent: 'debridMediaManager',
		traktClientId: '8a7455d06804b07fa25e27454706c6f2107b6fe5ed2ad805eff3b456a17e79f0',
		// Simkl AUTH V2. A public PKCE client, so this is meant to be published -
		// but it is registered against one redirect URI, so an instance served
		// from another origin has to register its own and set SIMKL_V2_CLIENT_ID.
		// Not interchangeable with SIMKL_CLIENT_ID, which is a V1 key.
		simklClientId:
			process.env.SIMKL_V2_CLIENT_ID ||
			'ee604693523d56749368fc703b2467b60a2ee2531af258f689c8b9666a5d3c5b',
		torboxHostname: 'https://api.torbox.app',
		patreonClientId: process.env.PATREON_CLIENT_ID,
		githubClientId: process.env.GITHUB_CLIENT_ID,
		discordClientId: process.env.DISCORD_CLIENT_ID,
	},
};

module.exports = async (phase) => {
	// Type checking needs ~3.5 GB of heap, more than Node's default on an 8 GB machine, and
	// Next's build workers take theirs from NODE_OPTIONS. The Dockerfile sets the same.
	const nodeOptions = process.env.NODE_OPTIONS ?? '';
	if (phase === 'phase-production-build' && !/max[-_]old[-_]space[-_]size/.test(nodeOptions)) {
		process.env.NODE_OPTIONS = `${nodeOptions} --max-old-space-size=6144`.trim();
	}
	// Serwist is ESM-only; this Next configuration is loaded as CommonJS.
	const { default: withSerwist } = await import('@serwist/next');
	return withSerwist(pwaConfig)(nextConfig);
};
