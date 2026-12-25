import { CastManageConfig, CastManagePage } from '@/components/CastManagePage';
import useLocalStorage from '@/hooks/localStorage';
import { useTorBoxCastToken } from '@/hooks/torboxCastToken';
import { withAuth } from '@/utils/withAuth';
import dynamic from 'next/dynamic';

const config: CastManageConfig = {
	name: 'TorBox',
	label: 'TorBox',
	service: 'tb',
	apiPrefix: 'stremio-tb',
	castPath: '/stremio-torbox',
	logTag: 'TorBoxStremioManage',
	bearerLinks: true,
};

export function TorBoxManagePage() {
	const [apiKey] = useLocalStorage<string>('tb:apiKey');
	useTorBoxCastToken({ enroll: true });
	return <CastManagePage config={config} apiKey={apiKey} />;
}

export default dynamic(() => Promise.resolve(withAuth(TorBoxManagePage)), { ssr: false });
