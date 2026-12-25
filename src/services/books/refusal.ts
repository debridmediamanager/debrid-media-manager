import { classifyCastError } from '@/utils/castAddonFailure';

/**
 * What to tell a reader whose own account is why a service would not serve a book, or null
 * when it failed for another reason. Every other copy on that service is refused alike.
 */
export function accountRefusal(error: unknown, service: string): string | null {
	switch (classifyCastError(error)) {
		case 'credential':
			return `${service} refused your login. Log in again.`;
		case 'account':
			return `${service} does not allow this on your account. Check your plan there.`;
		case 'confirm':
			return `${service} wants you to confirm this login. Check your email.`;
	}
	const status = (error as { response?: { status?: number } } | null)?.response?.status;
	return status === 403 ? `${service} refused your login. Log in again.` : null;
}
