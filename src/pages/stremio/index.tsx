import { CastPage, CastPageConfig } from '@/components/CastPage';
import { useCastToken } from '@/hooks/castToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastPageConfig = {
	name: 'Real-Debrid',
	service: 'rd',
	apiPrefix: 'stremio',
	castPath: '/stremio',
	logo: CAST_LOGOS.rd,
	hasCredentials: () =>
		// The access token alone, matching every other provider's cast page
		// and `withAuth`. Demanding the whole OAuth quad locked out anyone
		// who signed in with a pasted API key, which stores nothing else -
		// and the login they were sent to returned them home, so the page
		// asked for the key again, forever.
		!!localStorage.getItem('rd:accessToken'),
};

export function StremioPage() {
	const dmmCastToken = useCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioPage)), { ssr: false });
