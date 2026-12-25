import type { DebridService } from '@/hooks/useAvailabilityCheck';
import { providerColors } from '@/utils/providerColors';
import { Loader2, Search } from 'lucide-react';

interface CheckAvailabilityButtonsProps {
	rdKey: string | null;
	adKey: string | null;
	debridLinkKey: string | null;
	isAnyChecking: boolean;
	onCheck: (services: DebridService[]) => void;
}

const DL_NOTE = 'Each Debrid-Link hit is added and removed again, which is why it is a button.';

const SINGLE = { RD: providerColors.rd, AD: providerColors.ad, DL: providerColors.dl };

/**
 * The header's on-demand cache checks. TorBox, Premiumize and Offcloud are
 * checked automatically, so only RD, AD and Debrid-Link get a button. Holding
 * two or more of them, one "Check all" asks each in turn; the hook runs one
 * check at a time anyway.
 */
export default function CheckAvailabilityButtons({
	rdKey,
	adKey,
	debridLinkKey,
	isAnyChecking,
	onCheck,
}: CheckAvailabilityButtonsProps) {
	const services = (
		[
			['RD', rdKey],
			['AD', adKey],
			['DL', debridLinkKey],
		] as const
	)
		.filter(([, key]) => key)
		.map(([service]) => service);
	if (services.length === 0) return null;

	const single = services.length === 1 ? SINGLE[services[0]] : null;
	const name = single ? services[0] : 'all';
	const title = single
		? name === 'DL'
			? `Asks Debrid-Link about every row shown. ${DL_NOTE}`
			: undefined
		: `Asks ${services.join(', ')} about every row shown.${services.includes('DL') ? ` ${DL_NOTE}` : ''}`;
	return (
		<button
			className={`mt-0 mr-2 mb-1 rounded border-2 p-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${single?.button ?? 'border-gray-500 bg-gray-700/40 text-gray-200 hover:bg-gray-600/50'}`}
			onClick={() => onCheck([...services])}
			disabled={isAnyChecking}
			title={title}
		>
			<b className="flex items-center justify-center">
				{isAnyChecking ? (
					<Loader2 className="mr-1 h-3 w-3 animate-spin" />
				) : (
					<Search className="mr-1 h-3 w-3" />
				)}
				{isAnyChecking ? `Checking ${name}...` : `Check ${name}`}
			</b>
		</button>
	);
}
