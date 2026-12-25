import { CastPage, CastPageConfig } from '@/components/CastPage';
import { useAllDebridCastToken } from '@/hooks/allDebridCastToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastPageConfig = {
	name: 'AllDebrid',
	service: 'ad',
	apiPrefix: 'stremio-ad',
	castPath: '/stremio-alldebrid',
	logo: CAST_LOGOS.ad,
	hasCredentials: () => !!localStorage.getItem('ad:apiKey'),
};

export function StremioAllDebridPage() {
	const dmmCastToken = useAllDebridCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioAllDebridPage)), { ssr: false });
