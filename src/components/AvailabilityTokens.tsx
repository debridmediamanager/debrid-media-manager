import { hasAvailabilityToken, toggleAvailabilityToken } from '@/utils/availabilityTokens';
import { providerColors } from '@/utils/providerColors';
import { FC } from 'react';

interface AvailabilityTokensProps {
	query: string;
	onQueryChange: (query: string) => void;
	rdKey?: string | null;
	adKey?: string | null;
	torboxKey?: string | null;
	premiumizeKey?: string | null;
	offcloudKey?: string | null;
	debridLinkKey?: string | null;
	// How many results a query would show; each button shows the count it filters to
	countFor?: (query: string) => number;
}

const anyService = {
	active: 'border-gray-300 bg-gray-200 text-black',
	button: 'border-gray-500 bg-gray-700/40 text-gray-200 hover:bg-gray-600/50',
};

const AvailabilityTokens: FC<AvailabilityTokensProps> = ({
	query,
	onQueryChange,
	rdKey,
	adKey,
	torboxKey,
	premiumizeKey,
	offcloudKey,
	debridLinkKey,
	countFor,
}) => {
	// Availability is only ever checked for services the user has a key for, so a
	// button for an unconfigured one would always filter down to nothing
	const services = [
		{
			token: 'is:rd',
			label: 'RD',
			title: 'Show only results cached in Real-Debrid',
			style: providerColors.rd,
			key: rdKey,
		},
		{
			token: 'is:ad',
			label: 'AD',
			title: 'Show only results cached in AllDebrid',
			style: providerColors.ad,
			key: adKey,
		},
		{
			token: 'is:tb',
			label: 'TB',
			title: 'Show only results cached in TorBox',
			style: providerColors.tb,
			key: torboxKey,
		},
		{
			token: 'is:pm',
			label: 'PM',
			title: 'Show only results cached in Premiumize',
			style: providerColors.pm,
			key: premiumizeKey,
		},
		{
			token: 'is:oc',
			label: 'OC',
			title: 'Show only results cached in Offcloud',
			style: providerColors.oc,
			key: offcloudKey,
		},
		{
			token: 'is:dl',
			label: 'DL',
			title: 'Show only results cached in Debrid-Link',
			style: providerColors.dl,
			key: debridLinkKey,
		},
	].filter((service) => !!service.key);

	if (services.length === 0) return null;

	const tokens =
		services.length > 1
			? [
					...services,
					{
						token: 'is:cached',
						label: 'Any',
						title: 'Show only results cached in any of your debrid services',
						style: anyService,
						key: 'any',
					},
				]
			: services;

	return (
		<div className="flex shrink-0 flex-row flex-nowrap gap-1">
			{tokens.map(({ token, label, title, style }) => {
				const isActive = hasAvailabilityToken(query, token);
				const count = countFor?.(isActive ? query : toggleAvailabilityToken(query, token));
				if (!isActive && count === 0) return null;
				return (
					<button
						type="button"
						key={token}
						onClick={() => onQueryChange(toggleAvailabilityToken(query, token))}
						title={title}
						aria-pressed={isActive}
						className={`min-h-6 cursor-pointer rounded border px-2 py-0.5 text-xs whitespace-nowrap transition-colors ${
							isActive ? style.active : style.button
						}`}
					>
						{label} ✓
						{count !== undefined && <span className="ml-1 opacity-70">{count}</span>}
					</button>
				);
			})}
		</div>
	);
};

export default AvailabilityTokens;
