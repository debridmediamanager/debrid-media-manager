import { CastPage, CastPageConfig } from '@/components/CastPage';
import { useTorBoxCastToken } from '@/hooks/torboxCastToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastPageConfig = {
	name: 'TorBox',
	service: 'tb',
	apiPrefix: 'stremio-tb',
	castPath: '/stremio-torbox',
	logo: CAST_LOGOS.tb,
	hasCredentials: () => !!localStorage.getItem('tb:apiKey'),
};

export function StremioTorBoxPage() {
	const dmmCastToken = useTorBoxCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioTorBoxPage)), { ssr: false });
