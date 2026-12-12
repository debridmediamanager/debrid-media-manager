import { isAllDebridLockedLink } from '@/utils/allDebridLockedLink';
import { exclude4k } from '@/utils/castResolution';
import { cachedRecordCutoff } from '@/utils/rdLinkRot';
import { isFilmFile } from '@/utils/selectable';
import { AD_EVICTED_PREFIX } from './availability';
import { parseImdbId } from './cast';
import { DatabaseClient } from './client';
import { offerable } from './misfiledReleases';

const AD_LOCKED_LINK_PREFIX = 'https://alldebrid.com/f/';
/** Below this a file is a sample, a .txt or a .nfo, not the release. */
const MIN_FILE_BYTES = BigInt(10 * 1024 * 1024);

interface LatestCast {
	url: string;
	link: string;
}

export class AllDebridCastService extends DatabaseClient {
	public async saveCastProfile(
		userId: string,
		apiKey: string,
		movieMaxSize?: number,
		episodeMaxSize?: number,
		otherStreamsLimit?: number,
		hideCastOption?: boolean,
		hide4k?: boolean
	) {
		return this.prisma.allDebridCastProfile.upsert({
			where: {
				userId: userId,
			},
			update: {
				apiKey,
				...(movieMaxSize !== undefined && { movieMaxSize }),
				...(episodeMaxSize !== undefined && { episodeMaxSize }),
				...(otherStreamsLimit !== undefined && { otherStreamsLimit }),
				...(hideCastOption !== undefined && { hideCastOption }),
				...(hide4k !== undefined && { hide4k }),
				updatedAt: new Date(),
			},
			create: {
				userId: userId,
				apiKey,
				movieMaxSize: movieMaxSize ?? 0,
				episodeMaxSize: episodeMaxSize ?? 0,
				otherStreamsLimit: otherStreamsLimit ?? 5,
				hideCastOption: hideCastOption ?? false,
				hide4k: hide4k ?? false,
				updatedAt: new Date(),
			},
		});
	}

	/**
	 * Settings-only update for a profile that already exists, keyed by the cast
	 * user id the client already holds. Never touches apiKey, so callers do not
	 * need the key in hand and no AllDebrid call is required to resync settings.
	 *
	 * Returns false when there is no such profile, so callers can answer 404 and
	 * let the client fall back to a full save.
	 */
	public async updateCastSettings(
		userId: string,
		movieMaxSize?: number,
		episodeMaxSize?: number,
		otherStreamsLimit?: number,
		hideCastOption?: boolean,
		hide4k?: boolean
	): Promise<boolean> {
		const { count } = await this.prisma.allDebridCastProfile.updateMany({
			where: { userId },
			data: {
				...(movieMaxSize !== undefined && { movieMaxSize }),
				...(episodeMaxSize !== undefined && { episodeMaxSize }),
				...(otherStreamsLimit !== undefined && { otherStreamsLimit }),
				...(hideCastOption !== undefined && { hideCastOption }),
				...(hide4k !== undefined && { hide4k }),
				updatedAt: new Date(),
			},
		});
		return count > 0;
	}

	public async getLatestCast(imdbId: string, userId: string): Promise<LatestCast | null> {
		const castItem = await this.prisma.allDebridCast.findFirst({
			where: {
				imdbId: imdbId,
				userId: userId,
			},
			orderBy: {
				updatedAt: 'desc',
			},
			select: {
				url: true,
				link: true,
			},
		});
		return castItem && castItem.url && castItem.link
			? { url: castItem.url, link: castItem.link }
			: null;
	}

	public async getCastURLs(
		imdbId: string,
		userId: string
	): Promise<{ url: string; link: string | null; size: number }[]> {
		const castItems = await this.prisma.allDebridCast.findMany({
			where: {
				imdbId: imdbId,
				userId: userId,
				updatedAt: {
					gt: new Date(new Date().getTime() - 30 * 24 * 60 * 60 * 1000), // 30 days
				},
			},
			orderBy: {
				updatedAt: 'desc',
			},
			select: {
				url: true,
				size: true,
				link: true,
			},
		});
		return castItems
			.filter(
				(item): item is { url: string; link: string; size: bigint } => item.link !== null
			)
			.map((item) => ({
				url: item.url,
				link: item.link,
				size: Number(item.size),
			}));
	}

	public async getCastProfile(userId: string): Promise<{
		apiKey: string;
		movieMaxSize: number;
		episodeMaxSize: number;
		otherStreamsLimit?: number;
		hideCastOption?: boolean;
		hide4k?: boolean;
	} | null> {
		const profile = await this.prisma.allDebridCastProfile.findUnique({
			where: { userId },
			select: {
				apiKey: true,
				movieMaxSize: true,
				episodeMaxSize: true,
				otherStreamsLimit: true,
				hideCastOption: true,
				hide4k: true,
			},
		});
		return profile;
	}

	public async saveCast(
		imdbId: string,
		userId: string,
		hash: string,
		url: string,
		adLink: string,
		fileSize: number,
		magnetId?: number,
		fileIndex?: number
	): Promise<void> {
		await this.prisma.allDebridCast.upsert({
			where: {
				imdbId_userId_hash: {
					imdbId: imdbId,
					userId: userId,
					hash: hash,
				},
			},
			update: {
				imdbId: imdbId,
				link: adLink,
				url: url,
				size: BigInt(fileSize),
				magnetId: magnetId,
				fileIndex: fileIndex,
			},
			create: {
				imdbId: imdbId,
				userId: userId,
				hash: hash,
				link: adLink,
				url: url,
				size: BigInt(fileSize),
				magnetId: magnetId,
				fileIndex: fileIndex,
			},
		});
	}

	public async fetchCastedMovies(userId: string): Promise<string[]> {
		const movies = await this.prisma.allDebridCast.findMany({
			where: {
				userId: userId,
				imdbId: {
					not: {
						contains: ':', // Excludes shows
					},
				},
			},
			orderBy: {
				updatedAt: 'desc',
			},
			distinct: ['imdbId'],
			select: {
				imdbId: true,
			},
		});

		return movies.map((movie) => movie.imdbId);
	}

	public async fetchCastedShows(userId: string): Promise<string[]> {
		const showsWithDuplicates = await this.prisma.allDebridCast.findMany({
			where: {
				userId: userId,
				imdbId: {
					contains: ':', // Includes only shows
				},
			},
			orderBy: {
				updatedAt: 'desc',
			},
			select: {
				imdbId: true,
			},
		});

		const uniqueShows = showsWithDuplicates
			.map((show) => show.imdbId.split(':')[0]) // Extracts the base imdbId of the show
			.filter((value, index, self) => self.indexOf(value) === index); // Ensures uniqueness

		return uniqueShows;
	}

	public async fetchAllCastedLinks(userId: string): Promise<
		{
			imdbId: string;
			url: string;
			hash: string;
			size: number;
			updatedAt: Date;
		}[]
	> {
		const castItems = await this.prisma.allDebridCast.findMany({
			where: {
				userId: userId,
			},
			select: {
				imdbId: true,
				url: true,
				hash: true,
				size: true,
				updatedAt: true,
			},
			orderBy: {
				updatedAt: 'desc',
			},
		});

		return castItems.map((item) => ({
			...item,
			size: Number(item.size),
		}));
	}

	// Returns false when there was no matching link, so callers can answer 404
	// instead of reporting a server error for something that simply isn't there.
	public async deleteCastedLink(imdbId: string, userId: string, hash: string): Promise<boolean> {
		try {
			const { count } = await this.prisma.allDebridCast.deleteMany({
				where: {
					imdbId,
					userId,
					hash,
				},
			});
			return count > 0;
		} catch (error: any) {
			throw new Error(`Failed to delete casted link: ${error.message}`);
		}
	}

	public async getAllUserCasts(userId: string): Promise<
		{
			imdbId: string;
			hash: string;
			url: string;
			link: string | null;
			size: number;
		}[]
	> {
		const casts = await this.prisma.allDebridCast.findMany({
			where: {
				userId: userId,
			},
			select: {
				imdbId: true,
				hash: true,
				url: true,
				link: true,
				size: true,
			},
		});
		return casts.map((cast) => ({
			imdbId: cast.imdbId,
			hash: cast.hash,
			url: cast.url,
			link: cast.link,
			size: Number(cast.size),
		}));
	}

	/**
	 * The `/f/` link stored for a cast, looked up by the (magnetId, fileIndex)
	 * pair the play URL carries.
	 *
	 * A magnet id only means something inside the account that created it -
	 * AllDebrid answers `MAGNET_INVALID_ID` for anyone else - so resolving a cast
	 * through the id can only ever work for its own caster, and stops working
	 * for them too once they delete the magnet. The `/f/` token is the opposite:
	 * any premium key can unlock it, and it outlives the magnet entry. AllDebrid
	 * allocates magnet ids from a global counter, so the pair identifies one
	 * file regardless of which user's row we find it on.
	 */
	public async getCastLink(magnetId: number, fileIndex: number): Promise<string | null> {
		const cast = await this.prisma.allDebridCast.findFirst({
			where: {
				magnetId,
				fileIndex,
				link: { not: null },
			},
			orderBy: { updatedAt: 'desc' },
			select: { link: true },
		});
		return isAllDebridLockedLink(cast?.link) ? cast.link : null;
	}

	/** Invalidate one proven-dead token, not its release or anyone's provider library. */
	public async removeDeadLink(link: string): Promise<void> {
		if (!/^https:\/\/alldebrid\.com\/f\/[A-Za-z0-9_-]{43}$/.test(link)) return;
		const dead = await this.prisma.availableAdFile.findFirst({
			where: { link },
			select: { hash: true },
		});
		await this.prisma.$transaction([
			this.prisma.availableAdFile.deleteMany({ where: { link } }),
			this.prisma.allDebridCast.deleteMany({ where: { link } }),
		]);
		// the last dead file takes its release with it, and a tombstone, as on Real-Debrid
		if (
			dead &&
			(await this.prisma.availableAdFile.count({ where: { hash: dead.hash } })) === 0
		) {
			const key = `${AD_EVICTED_PREFIX}${dead.hash.toLowerCase()}`;
			const value = { at: Date.now() };
			await this.prisma.$transaction([
				this.prisma.availableAd.deleteMany({ where: { hash: dead.hash } }),
				this.prisma.cache.upsert({
					where: { key },
					update: { value },
					create: { key, value },
				}),
			]);
		}
	}

	public async getUserCastStreams(
		imdbId: string,
		userId: string,
		limit: number = 5
	): Promise<
		{
			url: string;
			link: string;
			size: number;
			filename: string;
			hash: string;
			magnetId: number | null;
			fileIndex: number | null;
		}[]
	> {
		const castItems = await this.prisma.allDebridCast.findMany({
			where: {
				imdbId: imdbId,
				userId: userId,
				link: {
					not: null,
				},
				updatedAt: {
					gt: new Date(new Date().getTime() - 30 * 24 * 60 * 60 * 1000),
				},
			},
			orderBy: {
				updatedAt: 'desc',
			},
			select: {
				url: true,
				link: true,
				size: true,
				hash: true,
				magnetId: true,
				fileIndex: true,
			},
			take: limit,
		});

		return castItems
			.filter(
				(
					item
				): item is {
					url: string;
					link: string;
					size: bigint;
					hash: string;
					magnetId: number | null;
					fileIndex: number | null;
				} => item.link !== null
			)
			.map((item) => ({
				url: item.url,
				link: item.link,
				size: Number(item.size),
				filename: item.url.split('/').pop() || 'Unknown',
				hash: item.hash,
				magnetId: item.magnetId,
				fileIndex: item.fileIndex,
			}));
	}

	public async getOtherStreams(
		imdbId: string,
		userId: string,
		limit: number = 5,
		maxSize?: number,
		hide4k?: boolean
	): Promise<
		{
			url: string;
			link: string;
			size: number;
			filename: string;
			hash: string;
			magnetId: number | null;
			fileIndex: number | null;
			/** The `/f/` link of a release DMM has seen cached, which any premium key unlocks. */
			savedLink?: string;
		}[]
	> {
		if (limit <= 0) {
			return [];
		}

		const cached = await this.getCachedReleaseStreams(imdbId, limit, maxSize, hide4k);
		if (cached.length >= limit) {
			return cached;
		}
		const offered = new Set(cached.map((item) => item.hash));
		limit -= cached.length;

		const hasMaxSize = typeof maxSize === 'number' && maxSize > 0;
		const normalizedMaxSizeMb = hasMaxSize ? Math.round(maxSize * 1024) : undefined;
		const maxSizeCastLimit =
			normalizedMaxSizeMb !== undefined ? BigInt(normalizedMaxSizeMb) : undefined;

		const where = {
			...(hide4k && { NOT: exclude4k.url }),
			imdbId: imdbId,
			link: {
				not: null,
			},
			size: {
				gt: 10,
				...(maxSizeCastLimit !== undefined && { lte: maxSizeCastLimit }),
			},
			userId: {
				not: userId,
			},
		};

		// For AllDebrid, we only get streams from other AllDebrid Cast users
		//
		// Deduplicate by size in SQL rather than with Prisma's `distinct`: `distinct`
		// makes Prisma drop the SQL LIMIT and pull every row for the title just to
		// keep `limit` of them. groupBy returns only the distinct sizes, then one
		// bounded lookup per size fetches the actual rows.
		const sizeGroups = await this.prisma.allDebridCast.groupBy({
			by: ['size'],
			where,
			orderBy: {
				size: 'desc',
			},
			take: limit,
		});

		const otherCastItems = (
			await Promise.all(
				sizeGroups.map((group) =>
					this.prisma.allDebridCast.findFirst({
						where: { ...where, size: group.size },
						select: {
							url: true,
							link: true,
							size: true,
							hash: true,
							magnetId: true,
							fileIndex: true,
						},
					})
				)
			)
		).filter((item): item is NonNullable<typeof item> => item !== null);

		const castStreams = otherCastItems
			.filter(
				(
					item
				): item is {
					url: string;
					link: string;
					size: bigint;
					hash: string;
					magnetId: number | null;
					fileIndex: number | null;
				} => item.link !== null
			)
			.map((item) => ({
				url: item.url,
				link: item.link,
				size: Number(item.size),
				filename: item.url.split('/').pop() || 'Unknown',
				hash: item.hash,
				magnetId: item.magnetId,
				fileIndex: item.fileIndex,
			}));

		const freshCasts = castStreams.filter((item) => !offered.has(item.hash));
		console.log('[AllDebridCastService] Stream sources breakdown:', {
			imdbId,
			total: cached.length + freshCasts.length,
			fromAvailable: cached.length,
			fromCast: freshCasts.length,
		});

		return [...cached, ...freshCasts];
	}

	/**
	 * Releases DMM has seen cached on AllDebrid (`AvailableAd`, recorded from members' libraries),
	 * offered the way Real-Debrid's cast offers `Available`: nobody has to cast them first. Their
	 * `/f/` links are not bound to the account that recorded them, and any premium key unlocks them
	 * (measured 12/12 on links up to 19 days old, 2026-10-31). Biggest file of each release first,
	 * held to 30 days without a fresh sighting (`cachedRecordCutoff`); `debridio:` markers carry no link and are skipped.
	 */
	private async getCachedReleaseStreams(
		imdbId: string,
		limit: number,
		maxSize?: number,
		hide4k?: boolean
	) {
		const { baseImdbId, season, episode } = parseImdbId(imdbId);
		const maxBytes =
			typeof maxSize === 'number' && maxSize > 0
				? BigInt(Math.round(maxSize * 1024)) * BigInt(1024 * 1024)
				: undefined;
		const files = await this.prisma.availableAdFile.findMany({
			where: {
				...(hide4k && { NOT: exclude4k.path }),
				availableAd: {
					imdbId: baseImdbId,
					status: 'Ready',
					updatedAt: { gt: cachedRecordCutoff() },
				},
				link: { startsWith: AD_LOCKED_LINK_PREFIX },
				bytes: { gt: MIN_FILE_BYTES, ...(maxBytes !== undefined && { lte: maxBytes }) },
				season,
				episode,
			},
			select: { hash: true, link: true, path: true, bytes: true },
			orderBy: { bytes: 'desc' },
			// several files of one release can lead the list; a few spare rows keep `limit` releases
			take: limit * 3,
		});
		const seen = new Set<string>();
		// never another film's release filed under this title (`misfiledReleases`)
		const filed = await offerable(this.prisma, baseImdbId, files, (file) => file.path);
		return filed
			.filter((file) => isFilmFile(file.path))
			.filter((file) => !seen.has(file.hash) && seen.add(file.hash))
			.slice(0, limit)
			.map((file) => ({
				url: file.link,
				link: file.link,
				size: Number(file.bytes) / 1024 / 1024,
				filename: file.path.split('/').pop() || file.path,
				hash: file.hash,
				magnetId: null,
				fileIndex: null,
				savedLink: file.link,
			}));
	}
}
