import SearchControls from '@/components/SearchControls';
import dl from '@/test/fixtures/libraryAvailability/dl_movie.json';
import layout from '@/test/fixtures/search-card-layout.json';
import { toggleAvailabilityToken } from '@/utils/availabilityTokens';
import { quickSearch } from '@/utils/quickSearch';

import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
const rows = [
	{ hash: dl.hashString, title: dl.name, dlAvailable: dl.downloadPercent === 100 },
	layout.torbox[0],
] as any;
it('exposes the DL-only result that is:dl matches', () => {
	expect(quickSearch('is:dl', rows)).toHaveLength(1);
	render(
		<SearchControls
			query=""
			onQueryChange={vi.fn()}
			filteredCount={2}
			totalCount={2}
			rdKey={null}
			torboxKey="tb"
			debridLinkKey="dl"
			mediaType="movie"
			title="Inception"
			year="2010"
			countFor={(q) => quickSearch(q, rows).length}
		/>
	);
	expect(screen.getByTitle(/cached in Debrid-Link/i)).toHaveTextContent('DL ✓1');
	expect(screen.getByTitle(/cached in any/i)).toHaveTextContent('Any ✓2');
});
it('switching from typed is:dl to TB replaces the service', () => {
	const query = toggleAvailabilityToken('is:dl', 'is:tb');
	expect(query).toBe('is:tb');
});
