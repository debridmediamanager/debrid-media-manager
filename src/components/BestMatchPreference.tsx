import { BEST_MATCH_SETTING } from '@/utils/bestMatch';
import { getLocalStorageItemOrDefault } from '@/utils/browserStorage';
import {
	chosenRelease,
	RELEASE_OPTIONS,
	withRelease,
	type ReleaseTermKind,
} from '@/utils/releaseTokens';
import { hasResolutionToken, RESOLUTIONS, toggleResolutionToken } from '@/utils/resolutionTokens';
import { useState } from 'react';
import toast from 'react-hot-toast';

const KINDS: [ReleaseTermKind, string][] = [
	['size', 'Size'],
	['quality', 'Quality'],
	['codec', 'Codec'],
	['hdr', 'HDR'],
];
const SELECT =
	'field-sizing-content max-w-40 cursor-pointer rounded bg-gray-800 px-2 py-1.5 text-gray-200';

/** Settings: what the results are ordered by, picked from lists or typed as filter terms. */
export default function BestMatchPreference() {
	const [value, setValue] = useState(() => getLocalStorageItemOrDefault(BEST_MATCH_SETTING, ''));
	const save = (next: string) => {
		try {
			localStorage.setItem(BEST_MATCH_SETTING, next);
		} catch {
			toast.error('Your browser did not save this setting.');
			return;
		}
		setValue(next);
	};
	const resolution = RESOLUTIONS.find((r) => hasResolutionToken(value, r)) ?? '';

	return (
		<div className="flex flex-col gap-1">
			<label className="font-semibold" htmlFor="dmm-best-match">
				Best match
			</label>
			<div className="flex flex-wrap gap-1.5 text-sm">
				<select
					className={SELECT}
					aria-label="Preferred resolution"
					value={resolution}
					onChange={(e) =>
						save(toggleResolutionToken(value, e.target.value || resolution))
					}
				>
					<option value="">Resolution</option>
					{RESOLUTIONS.map((r) => (
						<option key={r}>{r}</option>
					))}
				</select>
				{KINDS.map(([kind, label]) => {
					const chosen = chosenRelease(value, kind);
					const options = RELEASE_OPTIONS[kind];
					return (
						<select
							key={kind}
							className={SELECT}
							aria-label={`Preferred ${kind === 'hdr' ? 'HDR' : kind}`}
							value={chosen}
							onChange={(e) => save(withRelease(value, kind, e.target.value))}
						>
							<option value="">{label}</option>
							{chosen && !options.some((o) => o.value === chosen) && (
								<option value={chosen}>{`${label}: ${chosen}`}</option>
							)}
							{options.map((o) => (
								<option key={o.value} value={o.value}>
									{o.label}
								</option>
							))}
						</select>
					);
				})}
			</div>
			<input
				id="dmm-best-match"
				type="text"
				maxLength={200}
				className="w-full rounded bg-gray-800 px-2 py-2.5 text-gray-200"
				placeholder="res:1080p quality:bluray size:7-15"
				value={value}
				onChange={(e) => save(e.target.value.toLocaleLowerCase())}
			/>
			<p className="mt-1 text-xs text-gray-400">
				Lists results that fit more of these first, and hides nothing. Cached results still
				come before the rest, and between equal fits the earlier term counts more. Words and
				sizes in GB such as <code>size:7-15</code> work too.
			</p>
		</div>
	);
}
