import { PrismaClient } from '@prisma/client';

// Prevent multiple instances in development due to hot reloading
const globalForPrisma = globalThis as unknown as {
	prisma: PrismaClient | undefined;
};

export class DatabaseClient {
	private static instance: PrismaClient;
	protected prisma: PrismaClient;

	constructor() {
		this.prisma = DatabaseClient.getInstance();
	}

	private static getInstance(): PrismaClient {
		if (!DatabaseClient.instance) {
			// Use global instance in development to survive hot reloads
			if (globalForPrisma.prisma) {
				DatabaseClient.instance = globalForPrisma.prisma;
			} else {
				DatabaseClient.instance = new PrismaClient({
					log: ['warn', 'error'],
				});

				// Store in global in development mode
				if (process.env.NODE_ENV !== 'production') {
					globalForPrisma.prisma = DatabaseClient.instance;
				}

				// Skipped in the test environment
				if (process.env.NODE_ENV !== 'test') {
					// Disconnects once nothing is left to run, never on SIGTERM: Next answers the
					// requests in flight first, up to 30 s, and each of them failed on a closed
					// engine at every deploy (2026-12-24)
					const release = async () => {
						await DatabaseClient.instance?.$disconnect();
					};
					process.on('beforeExit', release);
					// a script has no such handler: with one of its own it finishes what it is writing
					if (!process.env.NEXT_RUNTIME) {
						process.on('SIGINT', release);
						process.on('SIGTERM', release);
					}
				}
			}
		}
		return DatabaseClient.instance;
	}

	// Ensure connection is properly closed when client is no longer needed
	public async disconnect(): Promise<void> {
		if (DatabaseClient.instance) {
			await DatabaseClient.instance.$disconnect();
		}
	}
}
