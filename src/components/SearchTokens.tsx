import { FC, useMemo } from 'react';

interface SearchTokensProps {
	title: string;
	year: string;
	isShow?: boolean;
	onTokenClick: (token: string) => void;
}

/**
 * Make non-alphanumeric characters optional in the regex filter value
 * e.g. "spider-man" → "spider-?man", "re:coded" → "re:?coded"
 */
function makeSymbolsOptional(word: string): string {
	return word.replace(/([^a-z0-9])/g, '$1?');
}

interface Token {
	display: string;
	filter: string;
}

const SearchTokens: FC<SearchTokensProps> = ({ title, year, isShow = false, onTokenClick }) => {
	const tokens: Token[] = useMemo(() => {
		// Split title into words and filter out empty strings
		const titleWords = title
			.toLowerCase()
			.replace(/:/g, '')
			.split(/\s+/)
			.filter((word) => word.length > 0);

		// Format season number as s01, s02, etc. if it's a show
		const formattedYear = isShow ? `s${year.padStart(2, '0')}` : year.toString();

		// Deduplicate. An anime entry has no year or season token to offer.
		const unique = [...new Set([...titleWords, formattedYear])].filter((word) => word !== '');

		return unique.map((word) => ({
			display: word,
			filter: makeSymbolsOptional(word),
		}));
	}, [title, year, isShow]);

	return (
		<div className="flex shrink-0 flex-row gap-1">
			{tokens.map((token, index) => (
				<button
					type="button"
					key={index}
					onClick={() => onTokenClick(token.filter)}
					className="min-h-8 rounded-md bg-gray-800 px-2 text-xs whitespace-nowrap text-gray-200 hover:bg-gray-700"
				>
					{token.display}
				</button>
			))}
		</div>
	);
};

export default SearchTokens;
