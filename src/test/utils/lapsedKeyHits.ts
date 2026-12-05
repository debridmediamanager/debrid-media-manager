import { type LapsedKeyHitStore, setLapsedKeyHitStoreForTests } from '@/services/lapsedKeyHits';
import { afterEach, beforeEach, vi } from 'vitest';

/**
 * Swaps the lapsed-key store for a spy, so a route's test can see which
 * surface it recorded a refusal under. `recordLapsedKeyHit` itself stays real,
 * so its filter (a lapsed sponsorship, never an active one or an unknown key)
 * is part of what each test exercises.
 *
 * Call at the top level of a test file; the returned spy is reset per test.
 */
export function spyOnLapsedKeyHits() {
	const record = vi.fn(async () => true);
	beforeEach(() => {
		record.mockClear();
		setLapsedKeyHitStoreForTests({ record } as unknown as LapsedKeyHitStore);
	});
	afterEach(() => setLapsedKeyHitStoreForTests(null));
	return record;
}
