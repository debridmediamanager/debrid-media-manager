import { CastPage, CastPageConfig } from '@/components/CastPage';
import { useEasynewsCastToken } from '@/hooks/easynewsCastToken';
import { CAST_LOGOS } from '@/utils/castLogos';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const hasEasynewsLogin = () => {
	try {
		const account = JSON.parse(localStorage.getItem('en:account') || 'null');
		return !!(account?.username && account?.password);
	} catch {
		return false;
	}
};

const config: CastPageConfig = {
	name: 'Easynews',
	service: 'en',
	apiPrefix: 'stremio-en',
	castPath: '/stremio-easynews',
	logo: CAST_LOGOS.en,
	hasCredentials: hasEasynewsLogin,
};

export function StremioEasynewsPage() {
	const dmmCastToken = useEasynewsCastToken({ enroll: true });
	return <CastPage config={config} dmmCastToken={dmmCastToken} />;
}

export default dynamic(() => Promise.resolve(withAuth(StremioEasynewsPage)), { ssr: false });
