import { MusicAlbum } from '@/pages/api/music/library';
import { Disc3, Ellipsis, Pause, Play } from 'lucide-react';
import { MouseEvent, useEffect, useRef, useState } from 'react';

interface AlbumCardProps {
	album: MusicAlbum;
	onSelect: (album: MusicAlbum) => void;
	onPlay: (album: MusicAlbum) => void;
	isNowPlaying?: boolean;
	isPlaying?: boolean;
	onCoverLoaded?: (album: MusicAlbum, coverUrl: string) => void;
	/** Opens the album's context menu, from a right-click or the "..." button. */
	onMenu?: (e: MouseEvent, album: MusicAlbum) => void;
}

export default function AlbumCard({
	album,
	onSelect,
	onPlay,
	isNowPlaying = false,
	isPlaying = false,
	onCoverLoaded,
	onMenu,
}: AlbumCardProps) {
	const cardRef = useRef<HTMLDivElement>(null);
	const [coverUrl, setCoverUrl] = useState(album.coverUrl);
	const [shouldFetchCover, setShouldFetchCover] = useState(false);

	useEffect(() => {
		setCoverUrl(album.coverUrl);
	}, [album.coverUrl]);

	useEffect(() => {
		if (album.coverUrl || !onCoverLoaded) return;
		const element = cardRef.current;
		if (!element || typeof IntersectionObserver === 'undefined') {
			setShouldFetchCover(true);
			return;
		}

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setShouldFetchCover(true);
					observer.disconnect();
				}
			},
			{ rootMargin: '360px' }
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [album.coverUrl, onCoverLoaded]);

	useEffect(() => {
		if (!shouldFetchCover || coverUrl || !onCoverLoaded) return;
		let isCancelled = false;
		const handleCoverLoaded = onCoverLoaded;

		async function fetchCover() {
			try {
				const response = await fetch('/api/music/cover', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						mbid: album.mbid,
						artist: album.artist,
						album: album.album,
					}),
				});

				if (!response.ok) return;
				const data = await response.json();
				if (!isCancelled && data.coverUrl) {
					setCoverUrl(data.coverUrl);
					handleCoverLoaded(album, data.coverUrl);
				}
			} catch (err) {
				console.error(`Failed to fetch cover for ${album.album}:`, err);
			}
		}

		fetchCover();
		return () => {
			isCancelled = true;
		};
	}, [album, coverUrl, onCoverLoaded, shouldFetchCover]);

	return (
		<div
			ref={cardRef}
			role="button"
			tabIndex={0}
			aria-label={`Open ${album.album} by ${album.artist}`}
			onClick={() => onSelect(album)}
			onContextMenu={onMenu && ((e) => onMenu(e, album))}
			onKeyDown={(e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					onSelect(album);
				}
			}}
			className={`group flex cursor-pointer flex-col rounded-xl p-3 text-left transition-all duration-300 hover:-translate-y-1.5 hover:shadow-music-lg sm:p-4 ${
				isNowPlaying
					? 'bg-green-500/10 ring-1 ring-green-500/30 hover:bg-green-500/15'
					: 'bg-gray-800/40 hover:bg-gray-800/70'
			}`}
		>
			<div className="relative mb-3 aspect-square w-full overflow-hidden rounded-lg bg-gradient-to-br from-gray-700 to-gray-800 shadow-lg sm:mb-4">
				{/* Fallback icon */}
				<div className="flex h-full w-full items-center justify-center">
					<Disc3 className="h-16 w-16 text-gray-500" />
				</div>
				{/* Album cover */}
				{coverUrl && (
					// oxlint-disable-next-line nextjs/no-img-element
					<img
						src={coverUrl}
						alt={album.album}
						loading="lazy"
						className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
						onError={(e) => {
							(e.target as HTMLImageElement).style.display = 'none';
						}}
					/>
				)}

				{/* Now Playing indicator */}
				{isNowPlaying && (
					<div className="absolute top-2 left-2 z-10 flex items-center gap-1 rounded-full bg-green-500 px-2 py-1 text-[10px] font-bold text-black shadow-lg">
						{isPlaying ? (
							<>
								<span className="flex h-3 items-end gap-0.5">
									<span className="h-2 w-0.5 animate-pulse bg-black" />
									<span
										className="h-3 w-0.5 animate-pulse bg-black"
										style={{ animationDelay: '0.15s' }}
									/>
									<span
										className="h-1.5 w-0.5 animate-pulse bg-black"
										style={{ animationDelay: '0.3s' }}
									/>
								</span>
								PLAYING
							</>
						) : (
							<>
								<Pause className="h-2.5 w-2.5" fill="currentColor" />
								PAUSED
							</>
						)}
					</div>
				)}

				{/* Track count on the cover, so the meta under it stays one line */}
				<span
					className={`absolute top-2 right-2 z-10 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-gray-100 ${isNowPlaying ? 'max-sm:hidden' : ''}`}
				>
					{album.trackCount} {album.trackCount === 1 ? 'track' : 'tracks'}
				</span>

				{/* Play button overlay; a touch screen has no hover to reveal it with */}
				<div className="absolute right-2 bottom-2 z-10 translate-y-3 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 pointer-coarse:translate-y-0 pointer-coarse:opacity-100">
					<button
						type="button"
						onClick={(e) => {
							e.stopPropagation();
							onPlay(album);
						}}
						aria-label={`Play ${album.album} by ${album.artist}`}
						title={`Play ${album.album}`}
						className="flex h-12 w-12 items-center justify-center rounded-full bg-green-500 text-gray-950 shadow-lg shadow-green-500/25 transition-transform duration-200 hover:scale-110 hover:bg-green-400 active:scale-95"
					>
						<Play className="h-6 w-6 text-black" fill="currentColor" />
					</button>
				</div>
			</div>

			<div className="flex items-start gap-1">
				<div className="min-w-0 flex-1">
					<h3 className="truncate font-semibold text-white">{album.album}</h3>
					<p className="truncate text-sm text-gray-400">
						{album.artist}
						{album.year && ` \u00b7 ${album.year}`}
					</p>
				</div>
				{onMenu && (
					<button
						type="button"
						onClick={(e) => onMenu(e, album)}
						onKeyDown={(e) => e.stopPropagation()}
						aria-label={`More options for ${album.album}`}
						title="More options"
						className="-mr-1 shrink-0 rounded-full p-1 text-gray-400 transition-colors hover:bg-white/10 hover:text-white"
					>
						<Ellipsis className="h-5 w-5" />
					</button>
				)}
			</div>
		</div>
	);
}
