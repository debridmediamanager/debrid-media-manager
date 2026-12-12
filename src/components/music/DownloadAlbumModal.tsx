import { MusicAlbum } from '@/pages/api/music/library';
import { Download, X } from 'lucide-react';
import { useEffect } from 'react';
import { formatSize } from './utils';

interface DownloadAlbumModalProps {
	album: MusicAlbum;
	onConfirm: () => void;
	onClose: () => void;
}

export default function DownloadAlbumModal({ album, onConfirm, onClose }: DownloadAlbumModalProps) {
	const trackCount = album.tracks.length;

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => window.removeEventListener('keydown', handleKeyDown);
	}, [onClose]);

	return (
		<div
			className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-labelledby="music-download-album-title"
		>
			<div
				className="relative mx-4 max-h-[95dvh] w-full max-w-md min-w-0 overflow-y-auto rounded-2xl border border-white/10 bg-gray-900 p-6 [overflow-wrap:anywhere] shadow-2xl max-sm:p-4"
				onClick={(e) => e.stopPropagation()}
			>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close download dialog"
					className="absolute top-2 right-2 p-2 text-gray-400 transition-colors hover:text-white"
				>
					<X className="h-5 w-5" />
				</button>

				<h2
					id="music-download-album-title"
					className="mb-1 pr-8 text-lg font-bold text-white"
				>
					Download this album?
				</h2>
				<p className="mb-5 text-sm text-gray-400">
					{album.album} &middot; {trackCount} {trackCount === 1 ? 'file' : 'files'}{' '}
					&middot; {formatSize(album.totalBytes)}
				</p>

				<div className="mb-5 space-y-3 text-sm text-gray-300">
					<p>
						If your browser asks to{' '}
						<strong className="text-white">download multiple files</strong>, choose{' '}
						<strong className="text-white">Allow</strong>. Otherwise you may only get
						the first track.
					</p>
					<p>
						Keep this tab open. Tracks save one at a time to your downloads folder
						without a separate album folder.
					</p>
				</div>
				<div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
					<button
						type="button"
						onClick={onClose}
						className="rounded-full border border-gray-600 bg-white/5 px-6 py-3 font-bold text-white transition-all duration-200 hover:border-white/30 hover:bg-white/10 active:scale-95"
					>
						Cancel
					</button>
					<button
						type="button"
						onClick={onConfirm}
						className="flex items-center justify-center gap-2 rounded-full bg-green-500 px-6 py-3 font-bold text-black shadow-lg shadow-green-500/25 transition-all duration-200 hover:scale-105 hover:bg-green-400 active:scale-95"
					>
						<Download className="h-5 w-5" />
						Download {trackCount} {trackCount === 1 ? 'track' : 'tracks'}
					</button>
				</div>
			</div>
		</div>
	);
}
