import type { ProgramFinding } from '@/utils/programFiles';
import { TriangleAlert } from 'lucide-react';

/** Names the program a provider's file list shows next to a release's video. */
export default function ProgramWarning({ program }: { program?: ProgramFinding }) {
	if (!program) return null;
	return (
		<div
			className="flex items-center gap-1 text-xs [overflow-wrap:anywhere] text-amber-300"
			title="This torrent has a program next to the video. Do not open it."
			data-testid="program-warning"
		>
			<TriangleAlert className="h-3 w-3 shrink-0" aria-hidden />
			Contains a program: {program.name}
		</div>
	);
}
