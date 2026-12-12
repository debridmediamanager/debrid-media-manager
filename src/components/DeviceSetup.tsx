import {
	deviceSetups,
	WATCH_DEVICES,
	WATCH_GOALS,
	type WatchDevice,
	type WatchGoal,
} from '@/utils/setupQuestionnaire';
import { useState } from 'react';

const choice =
	'min-h-11 rounded border px-3 py-2 text-sm font-medium border-gray-600 hover:bg-gray-700 aria-pressed:border-cyan-400 aria-pressed:bg-cyan-900/40';

export function DeviceSetup() {
	const [device, setDevice] = useState<WatchDevice>();
	const [goal, setGoal] = useState<WatchGoal>();
	return (
		<section
			aria-label="Device setup"
			className="space-y-4 rounded border border-gray-600 bg-gray-800/30 p-4 sm:p-5"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-lg font-semibold text-white">
					{device ?? 'Which device do you watch on?'}
				</h2>
				{device && (
					<button
						type="button"
						className="min-h-9 text-sm text-cyan-200 underline"
						onClick={() => {
							setDevice(undefined);
							setGoal(undefined);
						}}
					>
						Change device
					</button>
				)}
			</div>
			{!device ? (
				<div className="grid gap-2 sm:grid-cols-2">
					{WATCH_DEVICES.map((d) => (
						<button
							type="button"
							key={d}
							className={choice}
							onClick={() => setDevice(d)}
						>
							{d}
						</button>
					))}
				</div>
			) : (
				<>
					<div className="grid gap-2 sm:grid-cols-3">
						{WATCH_GOALS.map((g) => (
							<button
								type="button"
								key={g}
								aria-pressed={goal === g}
								className={choice}
								onClick={() => setGoal(g)}
							>
								{g}
							</button>
						))}
					</div>
					<div aria-live="polite">
						{goal &&
							deviceSetups(device, goal).map((route) => (
								<article
									key={route.title}
									className="space-y-2 border-t border-gray-700 py-4 text-sm leading-6 text-gray-300"
								>
									<h3 className="font-semibold text-white">{route.title}</h3>
									<dl className="grid gap-x-3 sm:grid-cols-[6rem_1fr]">
										<dt className="text-cyan-200">Plays here</dt>
										<dd>{route.client}</dd>
										<dt className="text-cyan-200">Serves it</dt>
										<dd>{route.host}</dd>
									</dl>
									<p>{route.requirements}</p>
									<a
										className="inline-block text-cyan-200 underline underline-offset-2"
										href={route.next.href}
									>
										{route.next.label}
									</a>
								</article>
							))}
					</div>
				</>
			)}
			<p className="text-sm text-gray-400">
				Missing an app or store? Use the player questions below to check another route.{' '}
				<a
					className="text-cyan-200 underline"
					href="https://notes.debridmediamanager.com/guides/glossary/"
				>
					Glossary
				</a>
			</p>
		</section>
	);
}
