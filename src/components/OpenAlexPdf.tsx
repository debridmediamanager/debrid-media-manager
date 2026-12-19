import { findOpenPdf } from '@/services/books/doi';
import { useState } from 'react';

export default function OpenAlexPdf({ doi }: { doi: string }) {
	const [result, setResult] = useState<URL | 'idle' | 'pending' | 'failed' | null>('idle');

	async function lookup() {
		setResult('pending');
		try {
			setResult(await findOpenPdf(doi));
		} catch {
			setResult('failed');
		}
	}

	const style = 'self-start break-all text-sm text-sky-300 underline hover:text-sky-200';
	if (result instanceof URL) {
		return (
			<a href={result.href} target="_blank" rel="noopener noreferrer" className={style}>
				Open PDF on {result.hostname} ↗
			</a>
		);
	}
	if (result === null) {
		return <p className="text-sm text-gray-400">OpenAlex has no open PDF for this DOI.</p>;
	}
	return (
		<button type="button" className={style} onClick={lookup} disabled={result === 'pending'}>
			{result === 'pending'
				? 'Checking OpenAlex…'
				: result === 'failed'
					? 'OpenAlex unavailable. Try again'
					: 'Find open PDF via OpenAlex'}
		</button>
	);
}
