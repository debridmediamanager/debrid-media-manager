import { CastManageConfig, CastManagePage } from '@/components/CastManagePage';
import { useOffcloudApiKey } from '@/hooks/auth';
import { useOffcloudCastToken } from '@/hooks/offcloudCastToken';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastManageConfig = {
	name: 'Offcloud',
	label: 'Offcloud',
	service: 'oc',
	apiPrefix: 'stremio-oc',
	castPath: '/stremio-offcloud',
	logTag: 'OffcloudStremioManage',
};

export function OffcloudManagePage() {
	// Offcloud has one credential and no OAuth: the account-page API key.
	const apiKey = useOffcloudApiKey();
	useOffcloudCastToken({ enroll: true });
	return <CastManagePage config={config} apiKey={apiKey} />;
}

export default dynamic(() => Promise.resolve(withAuth(OffcloudManagePage)), { ssr: false });
