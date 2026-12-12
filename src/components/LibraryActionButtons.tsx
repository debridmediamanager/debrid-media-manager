import { Check, Link2, RefreshCw, Save, Share2, Sparkles, Trash2, Wrench, X } from 'lucide-react';
import { useState } from 'react';
import LibraryButton from './LibraryButton';

interface LibraryActionButtonsProps {
	onSelectShown: () => void;
	onResetSelection: () => void;
	onReinsertTorrents: () => void;
	onGenerateHashlist: () => void;
	onDeleteShownTorrents: () => void;
	onAddMagnet: (service: string) => void;
	onLocalRestore: (service: 'rd' | 'ad' | 'tb' | 'pm' | 'oc' | 'dl') => Promise<void>;
	onLocalBackup: () => Promise<void>;
	onDedupeBySize: () => void;
	onDedupeByRecency: () => void;
	onCombineSameHash: () => void;
	selectedTorrentsSize: number;
	rdKey: string | null;
	adKey: string | null;
	tbKey?: string | null;
	pmKey?: string | null;
	ocKey?: string | null;
	dlKey?: string | null;
	ptKey?: string | null;
	showDedupe: boolean;
	showHashCombine: boolean;
}

export default function LibraryActionButtons({
	onSelectShown,
	onResetSelection,
	onReinsertTorrents,
	onGenerateHashlist,
	onDeleteShownTorrents,
	onAddMagnet,
	onLocalRestore,
	onLocalBackup,
	onDedupeBySize,
	onDedupeByRecency,
	onCombineSameHash,
	selectedTorrentsSize,
	rdKey,
	adKey,
	tbKey,
	pmKey,
	ocKey,
	dlKey,
	ptKey,
	showDedupe,
	showHashCombine,
}: LibraryActionButtonsProps) {
	const [expanded, setExpanded] = useState(false);
	const providers = {
		rd: rdKey,
		ad: adKey,
		tb: tbKey,
		pm: pmKey,
		oc: ocKey,
		dl: dlKey,
		pt: ptKey,
	};
	const connected = (Object.keys(providers) as (keyof typeof providers)[]).filter(
		(key) => providers[key]
	);
	return (
		<div className="flex flex-wrap">
			<LibraryButton variant="orange" onClick={onSelectShown}>
				<Check className="mr-1 inline-block h-4 w-4 text-green-500" />
				Select Shown
			</LibraryButton>

			{connected.map((service) => (
				<LibraryButton key={service} variant="teal" onClick={() => onAddMagnet(service)}>
					<Link2 className="mr-1 inline-block h-4 w-4 text-teal-500" />
					{service.toUpperCase()}&nbsp;Add
				</LibraryButton>
			))}
			<LibraryButton
				variant="slate"
				className="sm:hidden"
				aria-expanded={expanded}
				onClick={() => setExpanded(!expanded)}
			>
				{expanded ? 'Less' : 'More'}
			</LibraryButton>
			<div className={expanded || selectedTorrentsSize ? 'contents' : 'hidden sm:contents'}>
				<LibraryButton variant="orange" onClick={onResetSelection}>
					<X className="mr-1 inline-block h-4 w-4 text-red-500" />
					Unselect All
				</LibraryButton>

				<LibraryButton variant="green" onClick={onReinsertTorrents}>
					<RefreshCw className="mr-1 inline-block h-4 w-4 text-cyan-500" />
					Reinsert{selectedTorrentsSize ? ` (${selectedTorrentsSize})` : ' List'}
				</LibraryButton>

				<LibraryButton variant="indigo" onClick={onGenerateHashlist}>
					<Share2 className="mr-1 inline-block h-4 w-4 text-purple-500" />
					Share{selectedTorrentsSize ? ` (${selectedTorrentsSize})` : ' List'}
				</LibraryButton>

				<LibraryButton variant="red" onClick={onDeleteShownTorrents}>
					<Trash2 className="mr-1 inline-block h-4 w-4 text-red-500" />
					Delete{selectedTorrentsSize ? ` (${selectedTorrentsSize})` : ' List'}
				</LibraryButton>
			</div>
			<div className={expanded ? 'contents' : 'hidden sm:contents'}>
				{/* Restoring into put.io would download every row into account storage. */}
				{connected.map(
					(service) =>
						service !== 'pt' && (
							<LibraryButton
								key={service}
								variant="indigo"
								onClick={() => onLocalRestore(service)}
							>
								<Wrench className="mr-1 inline-block h-4 w-4 text-indigo-500" />
								{service.toUpperCase()} Restore
							</LibraryButton>
						)
				)}
				<LibraryButton variant="indigo" onClick={onLocalBackup}>
					<Save className="mr-1 inline-block h-4 w-4 text-blue-500" />
					Backup
				</LibraryButton>

				{showDedupe && (
					<>
						<LibraryButton variant="green" onClick={onDedupeBySize}>
							Size <Sparkles className="ml-1 inline-block h-4 w-4 text-green-500" />
						</LibraryButton>
						<LibraryButton variant="green" onClick={onDedupeByRecency}>
							Date <Sparkles className="ml-1 inline-block h-4 w-4 text-green-500" />
						</LibraryButton>
					</>
				)}

				{showHashCombine && (
					<LibraryButton variant="green" onClick={onCombineSameHash}>
						Hash <Sparkles className="ml-1 inline-block h-4 w-4 text-green-500" />
					</LibraryButton>
				)}
			</div>
		</div>
	);
}
