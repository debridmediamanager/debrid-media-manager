import Poster from '@/components/poster';
import RelatedMedia from '@/components/RelatedMedia';
import TrailerModal from '@/components/TrailerModal';
import { tmdbImageAt } from '@/utils/tmdbImage';
import { Info, Play } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import React, { useState } from 'react';

interface MediaHeaderProps {
	/**
	 * `anime` is an AniDB entry: its rating is not IMDb's, and the details and
	 * related-titles links are keyed by an IMDb id it may not have.
	 */
	mediaType: 'movie' | 'tv' | 'anime';
	imdbId: string;
	title: string;
	year?: string;
	seasonNum?: string;
	description: string;
	poster: string;
	backdrop?: string;
	imdbScore: number;
	descLimit: number;
	onDescToggle: () => void;
	actionButtons: React.ReactNode;
	additionalInfo?: React.ReactNode;
	/** A short chip beside the title and its icons, e.g. an upcoming digital release. */
	titleExtra?: React.ReactNode;
	/** Inline text after the rating, e.g. a show's "· Ended". */
	scoreSuffix?: React.ReactNode;
	trailer?: string;
	/** Where an anime entry's rating links to; its own page on AniDB. */
	ratingHref?: string;
}

const HEADER_SHADE =
	'linear-gradient(to bottom, hsl(0, 0%, 12%, var(--shade-edge, 0.5)) 0%, hsl(0, 0%, 12%, var(--shade-mid, 0)) 50%, hsl(0, 0%, 12%, var(--shade-edge, 0.5)) 100%)';

/**
 * The header's own backdrop, drawn here so it cannot fail to load. It is the
 * bottom layer under every backdrop: a title with no art shows it, and so does
 * one whose art URL is dead, since an image layer that fails to load is
 * transparent. Cinemeta hands out a metahub URL for every title whether or not
 * an image exists: of the 83 that production served across 400 shows and 400
 * movies on 2026-10-03, 69 answered 404, all for titles TMDB has no art for.
 */
export const FALLBACK_BACKDROP =
	'radial-gradient(120% 160% at 0% 0%, rgba(8, 145, 178, 0.35) 0%, rgba(8, 145, 178, 0) 60%), ' +
	'radial-gradient(120% 160% at 100% 100%, rgba(79, 70, 229, 0.3) 0%, rgba(79, 70, 229, 0) 60%), ' +
	'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)';

function headerBackgroundStyle(backdrop?: string): React.CSSProperties {
	const url = backdrop?.trim();
	return {
		// Quoted, so a URL with a space or parenthesis cannot void the whole list.
		backgroundImage: [HEADER_SHADE, url ? `url(${JSON.stringify(url)})` : '', FALLBACK_BACKDROP]
			.filter(Boolean)
			.join(', '),
		backgroundPosition: 'center',
	};
}

const MediaHeader: React.FC<MediaHeaderProps> = ({
	mediaType,
	imdbId,
	title,
	year,
	seasonNum,
	description,
	poster,
	backdrop,
	imdbScore,
	descLimit,
	onDescToggle,
	actionButtons,
	additionalInfo,
	titleExtra,
	scoreSuffix,
	trailer,
	ratingHref,
}) => {
	const isAnime = mediaType === 'anime';
	const [showSynopsis, setShowSynopsis] = useState(false);
	const [showTrailer, setShowTrailer] = useState(false);
	// A poster URL is no promise of an image: Cinemeta's metahub URLs and OMDb's
	// m.media-amazon.com ones can answer 404, which drew a broken-image icon. The
	// URL that failed hands over to the Poster component's own chain, which ends
	// on a placeholder; a different URL, as on moving to another title, is tried.
	const [failedPoster, setFailedPoster] = useState<string | null>(null);
	const posterUrl = poster && poster !== failedPoster ? poster : '';
	const backdropStyle = headerBackgroundStyle(backdrop);

	const cut = !showSynopsis && descLimit > 0 && description.length > descLimit;

	const displayTitle =
		mediaType === 'movie'
			? `${title} (${year})`
			: seasonNum
				? `${title} - Season ${seasonNum}`
				: title;

	return (
		<>
			{showTrailer && trailer && (
				<TrailerModal
					trailerUrl={trailer}
					onClose={() => setShowTrailer(false)}
					title={title}
				/>
			)}
			<div
				// Up to tablets the text and buttons cover most of the backdrop, so all of it is shaded.
				className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-start gap-2 max-lg:[--shade-edge:0.75] max-lg:[--shade-mid:0.65]"
				style={backdropStyle}
			>
				<div className="relative col-start-1 row-start-1 aspect-[2/3] w-[25vw] shrink-0 self-start shadow-lg sm:row-span-3 sm:w-[200px] min-[30rem]:short:row-span-3 min-[30rem]:short:w-[100px]">
					{posterUrl ? (
						<Image
							fill
							sizes="(max-width: 640px) 25vw, 200px"
							src={tmdbImageAt(posterUrl, 'w500')}
							alt={`${mediaType === 'movie' ? 'Movie' : isAnime ? 'Anime' : 'Show'} poster`}
							className="object-cover"
							onError={() => setFailedPoster(posterUrl)}
						/>
					) : (
						<Poster imdbId={imdbId} title={title} />
					)}
				</div>

				{/* A phone held sideways has about 300px of height: a smaller poster and
				    Go Home beside the title leave room for the first results. */}
				<div className="relative col-start-2 row-start-1 flex min-w-0 flex-col gap-2">
					<div className="flex justify-end pt-2 pr-2 sm:p-2 min-[30rem]:short:absolute min-[30rem]:short:top-0 min-[30rem]:short:right-0">
						<Link
							href="/"
							className="h-fit w-fit rounded border-2 border-cyan-500 bg-cyan-900/30 px-2 py-0.5 text-xs text-cyan-100 transition-colors hover:bg-cyan-800/50 sm:py-1 sm:text-sm"
						>
							Go Home
						</Link>
					</div>

					<div className="flex min-w-0 flex-wrap items-center gap-2 min-[30rem]:short:pt-2 min-[30rem]:short:pr-24">
						<h2 className="min-w-0 text-[1.05rem] leading-snug font-bold [overflow-wrap:anywhere] [text-shadow:_0_2px_0_rgb(0_0_0_/_80%)] sm:text-xl sm:leading-7">
							{displayTitle}
						</h2>
						{!isAnime && (
							<Link
								href={`/${mediaType === 'movie' ? 'movie' : 'show'}/${imdbId}/info`}
								className="rounded border border-indigo-500 bg-indigo-900/30 p-1 text-indigo-100 transition-colors hover:bg-indigo-800/50"
								title="View detailed information"
							>
								<Info size={18} />
							</Link>
						)}
						{trailer && (
							<button
								onClick={() => setShowTrailer(true)}
								className="rounded border border-red-500 bg-red-900/30 p-1 text-red-100 transition-colors hover:bg-red-800/50"
								title="Watch trailer"
							>
								<Play size={18} />
							</button>
						)}
						{!isAnime && (
							<RelatedMedia
								imdbId={imdbId}
								mediaType={mediaType === 'tv' ? 'show' : 'movie'}
							/>
						)}
						{titleExtra}
					</div>

					<div className="flex flex-wrap items-center gap-x-2 text-sm sm:block sm:text-base">
						{description && (
							<button
								type="button"
								className="min-h-9 rounded border border-gray-500 bg-slate-900/75 px-2 text-xs sm:hidden"
								aria-expanded={showSynopsis}
								onClick={() => setShowSynopsis(!showSynopsis)}
							>
								{showSynopsis ? 'Hide synopsis' : 'Synopsis'}
							</button>
						)}
						<div
							className="contents sm:block sm:bg-slate-900/75"
							data-testid="media-description"
						>
							<span
								className={
									showSynopsis
										? 'order-last w-full bg-slate-900/75 [overflow-wrap:anywhere] sm:inline'
										: 'hidden sm:inline'
								}
								onClick={cut ? onDescToggle : undefined}
							>
								{/* Only a description the limit cuts is marked as cut. An anime entry
						    with no metadata has none, and its header read a lone '..'. One opened
						    with the button was asked for by name, so it is whole. */}
								{cut
									? description.substring(0, descLimit) + '..'
									: description}{' '}
							</span>
							{imdbScore > 0 && isAnime && (
								<div className="inline text-yellow-100">
									{ratingHref ? (
										<Link href={ratingHref} target="_blank" className="py-1">
											Rating: {imdbScore}
										</Link>
									) : (
										<>Rating: {imdbScore}</>
									)}
								</div>
							)}
							{imdbScore > 0 && !isAnime && (
								<div className="inline text-yellow-100">
									<Link
										href={`https://www.imdb.com/title/${imdbId}/`}
										target="_blank"
										className="py-1"
									>
										IMDB Score: {imdbScore < 10 ? imdbScore : imdbScore / 10}
									</Link>
								</div>
							)}
							{scoreSuffix}
						</div>
					</div>
				</div>

				{additionalInfo && (
					<div className="col-span-2 flex min-w-0 flex-col gap-2 max-sm:px-2 sm:col-span-1 sm:col-start-2 min-[30rem]:short:col-span-1 min-[30rem]:short:col-start-2">
						{additionalInfo}
					</div>
				)}
				{/* Phones: the buttons wrap as one row set with 36px tap targets. The
				    show and anime pages wrap theirs in a div, which drops out here. */}
				<div className="col-span-2 flex flex-wrap items-center gap-2 max-sm:gap-1.5 max-sm:px-2 max-sm:pb-2 sm:col-span-1 sm:col-start-2 min-[30rem]:short:col-span-1 min-[30rem]:short:col-start-2 max-sm:[&_:is(button,a)]:m-0 max-sm:[&_:is(button,a)]:inline-flex max-sm:[&_:is(button,a)]:min-h-9 max-sm:[&_:is(button,a)]:items-center max-sm:[&_:is(button,a)]:px-2 max-sm:[&>[data-testid=media-header-actions]]:contents">
					{actionButtons}
				</div>
			</div>
		</>
	);
};

export default MediaHeader;
