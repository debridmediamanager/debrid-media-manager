import { HomeLink, PageHeader } from '@/components/PageHeader';
import TrailerModal from '@/components/TrailerModal';
import { formatGenreForUrl, mapTmdbGenreToTrakt } from '@/utils/genreMapping';
import { movieMetaParts } from '@/utils/infoMeta';
import axios from 'axios';
import { ArrowLeft, Play, Popcorn } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useMemo, useState } from 'react';

type CastMember = {
	name: string;
	character: string;
	profilePath: string | null;
	slug: string | null;
};

type CrewMember = {
	name: string;
	job: string;
	department: string;
	slug: string | null;
};

type MovieDetails = {
	title: string;
	overview: string;
	releaseDate: string;
	digitalReleaseDate: string;
	expectedDigitalReleaseDate: string;
	expectedDigitalReleaseSource: 'tmdb' | 'estimated' | null;
	digitalReleaseAvailable: boolean;
	runtime: number;
	genres: Array<{ id: number; name: string }>;
	voteAverage: number;
	voteCount: number;
	posterPath: string | null;
	backdropPath: string | null;
	cast: CastMember[];
	director: CrewMember | null;
};

export default function MovieInfoPage() {
	const router = useRouter();
	const imdbId = useMemo(() => {
		const raw = router.query.imdbid;
		return typeof raw === 'string' ? raw : '';
	}, [router.query.imdbid]);

	const [movieDetails, setMovieDetails] = useState<MovieDetails | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [trailerUrl, setTrailerUrl] = useState<string>('');
	const [showTrailer, setShowTrailer] = useState(false);

	const fetchDetails = useCallback(async () => {
		if (!imdbId) return;
		console.info('Fetching movie details', { imdbId });
		setIsLoading(true);
		setStatusMessage(null);
		try {
			const [detailsResponse, infoResponse] = await Promise.all([
				axios.get<MovieDetails>(`/api/info/movie-details`, {
					params: { imdbId },
				}),
				axios.get<{ trailer: string }>(`/api/info/movie`, {
					params: { imdbid: imdbId },
				}),
			]);
			setMovieDetails(detailsResponse.data);
			setTrailerUrl(infoResponse.data.trailer || '');
		} catch (requestError) {
			console.error('Failed to load movie details', { imdbId, requestError });
			setStatusMessage('Failed to load movie details.');
		} finally {
			setIsLoading(false);
		}
	}, [imdbId]);

	useEffect(() => {
		if (!router.isReady) return;
		void fetchDetails();
	}, [fetchDetails, router.isReady]);

	return (
		<div className="dmm-page">
			<Head>
				<title>{movieDetails?.title || 'Movie Info'}</title>
			</Head>

			{movieDetails?.backdropPath && (
				<div
					className="h-24 bg-cover bg-center md:h-64"
					style={{
						backgroundImage: `linear-gradient(to bottom, rgba(17, 24, 39, 0.7), rgba(17, 24, 39, 1)), url(https://image.tmdb.org/t/p/w1280${movieDetails.backdropPath})`,
					}}
				/>
			)}

			{showTrailer && trailerUrl && (
				<TrailerModal
					trailerUrl={trailerUrl}
					onClose={() => setShowTrailer(false)}
					title={movieDetails?.title || ''}
				/>
			)}

			<main className="mx-auto max-w-6xl">
				<PageHeader
					title={movieDetails?.title || (isLoading ? 'Loading...' : 'Movie details')}
					className="mb-3"
					actions={
						<>
							{trailerUrl && (
								<button
									onClick={() => setShowTrailer(true)}
									className="rounded border border-red-500 bg-red-900/30 p-1 text-red-100 transition-colors hover:bg-red-800/50"
									title="Watch trailer"
									aria-label="Watch trailer"
								>
									<Play size={18} />
								</button>
							)}
							{imdbId && (
								<Link
									href={`/movie/${imdbId}/related`}
									className="rounded border border-purple-500 bg-purple-900/30 p-1 text-purple-100 transition-colors hover:bg-purple-800/50"
									title="Show related media"
									aria-label="Show related media"
								>
									<Popcorn size={18} />
								</Link>
							)}
						</>
					}
					navigation={
						<>
							{imdbId && (
								<Link
									href={`/movie/${imdbId}`}
									className="dmm-nav-link w-7 px-0"
									title="Back to movie"
									aria-label="Back to movie"
								>
									<ArrowLeft size={18} />
								</Link>
							)}
							<HomeLink compact />
						</>
					}
				/>

				{statusMessage && (
					<div className="mb-4 rounded border border-yellow-500 bg-yellow-900/30 px-4 py-2 text-sm text-yellow-100">
						{statusMessage}
					</div>
				)}

				{isLoading ? (
					<div>Loading movie information…</div>
				) : movieDetails ? (
					<div className="sibling-space-y-8">
						<div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-8">
							{/* Phones put the poster beside the facts instead of a full-width poster above them. */}
							<div className="flex items-start gap-3 md:block">
								{movieDetails.posterPath && (
									<img
										src={`https://image.tmdb.org/t/p/w500${movieDetails.posterPath}`}
										alt={movieDetails.title}
										className="w-[34vw] flex-none rounded-lg shadow-lg md:w-full"
									/>
								)}
								<div className="sibling-space-y-3 min-w-0 flex-1 md:mt-4">
									<div className="text-sm text-gray-300">
										{movieMetaParts(movieDetails).join(' · ')}
									</div>
									<div className="flex flex-wrap gap-2">
										{movieDetails.genres
											.filter(
												(genre) => mapTmdbGenreToTrakt(genre.name) !== null
											)
											.map((genre) => (
												<Link
													key={genre.id}
													href={`/browse/genre/${formatGenreForUrl(genre.name)}`}
													className="rounded bg-gray-800 px-3 py-1 text-sm transition-colors hover:bg-gray-700"
												>
													{genre.name}
												</Link>
											))}
									</div>
									{movieDetails.director && (
										<div className="text-sm">
											<span className="text-gray-400">Directed by </span>
											{movieDetails.director.slug ? (
												<Link
													href={`/person/${movieDetails.director.slug}/movies`}
													className="text-indigo-400 hover:text-indigo-300"
												>
													{movieDetails.director.name}
												</Link>
											) : (
												<span>{movieDetails.director.name}</span>
											)}
										</div>
									)}
								</div>
							</div>

							<div className="md:col-span-2">
								{movieDetails.overview && (
									<p className="mb-4 text-gray-300">{movieDetails.overview}</p>
								)}

								<div>
									<h2 className="mb-4 text-xl font-semibold">Cast</h2>
									<div className="grid grid-cols-3 gap-2 sm:gap-4 md:grid-cols-4 lg:grid-cols-5">
										{movieDetails.cast.map((member, index) => {
											const handleClick = (
												event: React.MouseEvent<HTMLButtonElement>
											) => {
												if (!member.slug) return;
												const destination = `/person/${member.slug}/movies`;
												if (event.metaKey || event.ctrlKey) {
													window.open(destination, '_blank');
													return;
												}
												router.push(destination);
											};

											return (
												<button
													key={index}
													onClick={handleClick}
													type="button"
													disabled={!member.slug}
													className={`min-w-0 rounded bg-gray-800/40 p-1 text-center transition-transform sm:p-2 ${
														member.slug
															? 'cursor-pointer hover:scale-105 hover:bg-gray-800/70'
															: 'cursor-default'
													}`}
												>
													<div className="mx-auto flex w-full max-w-[200px] min-w-0 flex-col items-center">
														<div className="relative mb-2 aspect-[2/3] w-full overflow-hidden rounded bg-gray-800">
															{member.profilePath ? (
																<img
																	src={`https://image.tmdb.org/t/p/w342${member.profilePath}`}
																	alt={member.name}
																	className="h-full w-full object-cover"
																	loading="lazy"
																/>
															) : (
																<div className="flex h-full items-center justify-center text-gray-400">
																	<div className="p-2 text-center text-sm">
																		No Photo
																	</div>
																</div>
															)}
														</div>
														<div className="w-full">
															<div
																className={`line-clamp-2 text-sm font-semibold break-words ${
																	member.slug
																		? 'text-indigo-400'
																		: 'text-gray-100'
																}`}
															>
																{member.name}
															</div>
															<div
																className="line-clamp-2 text-xs text-gray-400"
																title={member.character}
															>
																{member.character}
															</div>
														</div>
													</div>
												</button>
											);
										})}
									</div>
								</div>
							</div>
						</div>
					</div>
				) : (
					<div>No movie details found.</div>
				)}
			</main>
		</div>
	);
}
