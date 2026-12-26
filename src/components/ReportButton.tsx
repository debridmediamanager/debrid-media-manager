import { generateTokenAndHash } from '@/utils/token';
import axios from 'axios';
import { AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';

type ReportButtonProps = {
	hash: string;
	imdbId: string;
	userId: string;
	isShow?: boolean;
};

export default function ReportButton({ hash, imdbId, userId, isShow }: ReportButtonProps) {
	const [showDialog, setShowDialog] = useState(false);

	// Escape closes this dialog alone: Report can be opened from the info dialog
	// underneath, which closes on the same key.
	useEffect(() => {
		if (!showDialog) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			event.stopImmediatePropagation();
			setShowDialog(false);
		};
		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	}, [showDialog]);

	const handleReport = async (type: string) => {
		try {
			// `/api/report` writes to the moderation table, so it now demands a
			// server-minted token. A failed mint throws into the same catch as a
			// failed post — the user is told either way rather than the click
			// silently doing nothing.
			const [dmmProblemKey, solution] = await generateTokenAndHash();
			await axios.post('/api/report', {
				hash,
				imdbId,
				userId,
				type,
				dmmProblemKey,
				solution,
			});
			toast.success('Report submitted.');
		} catch (error) {
			console.error('Report error:', error);
			toast.error('Report submission failed.');
		} finally {
			setShowDialog(false);
		}
	};

	return (
		<>
			<button
				onClick={() => setShowDialog(true)}
				className="haptic-sm inline rounded border-2 border-red-500 bg-red-900/30 px-1 text-xs text-red-100 transition-colors hover:bg-red-800/50"
			>
				<AlertTriangle className="mr-1 inline-block h-3 w-3 text-red-400" />
				Report
			</button>

			{/* On the page, not in the release card: cards draw only what is inside them
			    (`content-visibility` in globals.css), a full-screen dialog included. */}
			{showDialog &&
				createPortal(
					<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
						<div
							className="fixed inset-0 bg-black opacity-50"
							onClick={() => setShowDialog(false)}
						></div>
						<div className="relative z-50 max-h-full w-80 max-w-full overflow-y-auto rounded-lg bg-gray-800 p-4 shadow-xl">
							<h3 className="mb-4 text-lg font-bold text-gray-100">Report Content</h3>
							<div className="sibling-space-y-2">
								<button
									onClick={() => handleReport('porn')}
									className="haptic-sm block w-full rounded border-2 border-red-500 bg-red-900/30 px-4 py-2 text-left text-sm text-red-100 transition-colors hover:bg-red-800/50"
								>
									XXX / Porn Content
								</button>
								<button
									onClick={() => handleReport('wrong_imdb')}
									className="haptic-sm block w-full rounded border-2 border-red-500 bg-red-900/30 px-4 py-2 text-left text-sm text-red-100 transition-colors hover:bg-red-800/50"
								>
									Incorrect IMDB ID
								</button>
								<button
									onClick={() => handleReport('malware')}
									className="haptic-sm block w-full rounded border-2 border-red-500 bg-red-900/30 px-4 py-2 text-left text-sm text-red-100 transition-colors hover:bg-red-800/50"
								>
									Malware / Executable File
								</button>
								{isShow && (
									<button
										onClick={() => handleReport('wrong_season')}
										className="haptic-sm block w-full rounded border-2 border-red-500 bg-red-900/30 px-4 py-2 text-left text-sm text-red-100 transition-colors hover:bg-red-800/50"
									>
										Tagged for Wrong Season
									</button>
								)}
								<button
									onClick={() => setShowDialog(false)}
									className="haptic-sm mt-4 block w-full rounded border-2 border-gray-500 bg-gray-900/30 px-4 py-2 text-sm text-gray-100 transition-colors hover:bg-gray-800/50"
								>
									Cancel
								</button>
							</div>
						</div>
					</div>,
					document.body
				)}
		</>
	);
}
