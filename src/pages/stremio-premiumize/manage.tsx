import { CastManageConfig, CastManagePage } from '@/components/CastManagePage';
import { usePremiumizeCredential } from '@/hooks/auth';
import { usePremiumizeCastToken } from '@/hooks/premiumizeCastToken';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastManageConfig = {
	name: 'Premiumize',
	label: 'Premiumize',
	service: 'pm',
	apiPrefix: 'stremio-pm',
	castPath: '/stremio-premiumize',
	logTag: 'PremiumizeStremioManage',
};

export function PremiumizeManagePage() {
	// Either credential works: the OAuth device-code token or the API key
	const apiKey = usePremiumizeCredential();
	usePremiumizeCastToken({ enroll: true });
	return <CastManagePage config={config} apiKey={apiKey} />;
}

export default dynamic(() => Promise.resolve(withAuth(PremiumizeManagePage)), { ssr: false });
