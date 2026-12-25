// Shared by badges, filters and account controls. Use the lighter ink on the dark
// page, and a contrasting foreground on solid badges. Tailwind scans literal classes.
function palette(badge: string, border: string, tint: string, hover: string, accent: string) {
	return {
		badge,
		accent,
		active: `${border} ${badge}`,
		button: `${border} ${tint} ${accent} ${hover}`,
		// Season pickers sit on top of artwork, including very light backdrops.
		overArtwork: `${border} bg-gray-900/80 ${accent} hover:bg-gray-800`,
		secondary: `border-current/30 ${accent} ${hover}`,
		panel: `${border} ${tint}`,
	};
}

export const providerColors = {
	rd: palette(
		'bg-[#b5d496] text-black',
		'border-[#b5d496]',
		'bg-[#b5d496]/10',
		'hover:bg-[#b5d496]/20',
		'text-[#cde9b2]'
	),
	ad: palette(
		'bg-[#fbc730] text-black',
		'border-[#fbc730]',
		'bg-[#fbc730]/10',
		'hover:bg-[#fbc730]/20',
		'text-[#ffda69]'
	),
	tb: palette(
		'bg-[#4f46e5] text-white',
		'border-[#4f46e5]',
		'bg-[#4f46e5]/25',
		'hover:bg-[#4f46e5]/40',
		'text-[#c1c6ff]'
	),
	pm: palette(
		'bg-[#aa0000] text-white',
		'border-[#aa0000]',
		'bg-[#aa0000]/25',
		'hover:bg-[#aa0000]/40',
		'text-[#ffadad]'
	),
	oc: palette(
		'bg-[#f97316] text-black',
		'border-[#f97316]',
		'bg-[#f97316]/10',
		'hover:bg-[#f97316]/20',
		'text-[#ffb47d]'
	),
	dl: palette(
		'bg-[#38bdf8] text-black',
		'border-[#38bdf8]',
		'bg-[#38bdf8]/10',
		'hover:bg-[#38bdf8]/20',
		'text-[#85d9ff]'
	),
	pt: palette(
		'bg-[#d946ef] text-black',
		'border-[#d946ef]',
		'bg-[#d946ef]/10',
		'hover:bg-[#d946ef]/20',
		'text-[#f4abff]'
	),
	en: palette(
		'bg-[#2563eb] text-white',
		'border-[#2563eb]',
		'bg-[#2563eb]/25',
		'hover:bg-[#2563eb]/40',
		'text-[#a6cfff]'
	),
	dmm: palette(
		'bg-[#22d3ee] text-black',
		'border-[#22d3ee]',
		'bg-[#22d3ee]/10',
		'hover:bg-[#22d3ee]/20',
		'text-[#a5f3fc]'
	),
} as const;

export type ProviderColor = keyof typeof providerColors;
