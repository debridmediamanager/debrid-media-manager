import { CastPage, CastPageConfig } from '@/components/CastPage';
import { useOffcloudCastToken } from '@/hooks/offcloudCastToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastPageConfig = {
	name: 'Offcloud',
	service: 'oc',
	apiPrefix: 'stremio-oc',
	castPath: '/stremio-offcloud',
	logo: CAST_LOGOS.oc,
	hasCredentials: () =>
		// Offcloud has one credential and no OAuth: the account-page API key.
		!!localStorage.getItem('oc:apiKey'),
};

export function StremioOffcloudPage() {
	const dmmCastToken = useOffcloudCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioOffcloudPage)), { ssr: false });
