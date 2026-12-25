import { CastManageConfig, CastManagePage } from '@/components/CastManagePage';
import { useRealDebridAccessToken } from '@/hooks/auth';
import { useCastToken } from '@/hooks/castToken';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastManageConfig = {
	name: 'Real-Debrid',
	label: '',
	service: 'rd',
	apiPrefix: 'stremio',
	castPath: '/stremio',
	logTag: 'StremioManage',
	legacyRdApi: true,
};

export function ManagePage() {
	const [apiKey, apiKeyLoading] = useRealDebridAccessToken();
	useCastToken({ enroll: true });
	return <CastManagePage config={config} apiKey={apiKey} apiKeyLoading={apiKeyLoading} />;
}

export default dynamic(() => Promise.resolve(withAuth(ManagePage)), { ssr: false });
