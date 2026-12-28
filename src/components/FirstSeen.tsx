import { timeAgo } from '@/utils/timeAgo';

/** A release's age after its size; nothing when DMM has no date that means anything. */
export default function FirstSeen({ at }: { at?: string }) {
	if (!at) return null;
	return (
		<span
			className="text-gray-400"
			title={`First seen by DMM ${new Date(at).toLocaleString()}. The upload can be older.`}
		>
			{' '}
			• {timeAgo(at)}
		</span>
	);
}
