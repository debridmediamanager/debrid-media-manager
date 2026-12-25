import { CastPage, CastPageConfig } from '@/components/CastPage';
import { usePremiumizeCastToken } from '@/hooks/premiumizeCastToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastPageConfig = {
	name: 'Premiumize',
	service: 'pm',
	apiPrefix: 'stremio-pm',
	castPath: '/stremio-premiumize',
	logo: CAST_LOGOS.pm,
	hasCredentials: () =>
		// Either credential works: the OAuth device-code token or the API key
		!!(localStorage.getItem('pm:accessToken') || localStorage.getItem('pm:apiKey')),
};

export function StremioPremiumizePage() {
	const dmmCastToken = usePremiumizeCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioPremiumizePage)), { ssr: false });
